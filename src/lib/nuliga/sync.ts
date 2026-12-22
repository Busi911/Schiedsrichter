import { isDeepStrictEqual } from "node:util";
import { bereinigeSpielplan } from "../spielplan-schutz";
import { and, desc, eq, gte, inArray, isNotNull, lte, notInArray, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";
import {
  ligaGruppen,
  ligaMannschaften,
  ligaSpiele,
  ligaSyncLaeufe,
  ligaTabellenzeilen,
  ligaTeilnahmen,
  ligaVereine,
  ligaVereinZusatzquellen,
} from "@/db/schema";
import { tagKey } from "@/lib/kalender";
import { parseClubTeams } from "./parsers/club-teams";
import { parseFreundschaftsGruppe } from "./parsers/freundschaft";
import { beschreibeZusatzVerein, getrennteZusatzMannschaft, parseMannschaftsAuswahl, passtZumZusatzFilter, schluesselLabel } from "./zusatzquellen";
import { parseGroupPage } from "./parsers/group-page";
import { parseTeamPortrait } from "./parsers/team-portrait";
import { parseSpielTabellen } from "./parsers/spielzeilen";
import { normalisiereMannschaft, nummerZuRoemisch, parseLigaName, slugify } from "./normalisierung";
import { baueNuligaUrl } from "./verbaende";
import {
  baueNamensIndex,
  eigenerNameImPortrait,
  ergebnisGeaendert,
  ermittleTeamtable,
  mitHarterFrist,
  sortiereNachDringlichkeit,
  nummerAusPortraitName,
  spielGeaendert,
  spielZuFeldern,
  waehleSaison,
  type SpielFelder,
} from "./sync-hilfen";
import type { TabellenZeile } from "./types";

// Synchronisation nuLiga -> Handballerpate-DB. Idempotent (Upserts auf den
// nuLiga-Schlüsseln, nur geänderte Zeilen werden geschrieben) und
// fehlertolerant (ein fehlgeschlagener Abruf/eine Gruppe bricht den Lauf
// nicht ab; bei unlesbarer Seite werden KEINE Daten gelöscht).
// DB und HTTP sind injiziert (Tests: lokales Postgres + Fixture-HTML).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LigaDb = PgDatabase<any, typeof schema>;
export type HoleHtml = (url: string) => Promise<string>;

export type SyncOptionen = {
  db: LigaDb;
  holeHtml: HoleHtml;
  jetzt?: Date;
  // Absolute Frist (Date.now()-Millisekunden): danach werden keine neuen
  // nuLiga-Seiten mehr geladen, der Lauf endet ordentlich als "teilweise"
  // und setzt beim nächsten Aufruf fort — statt vom Serverless-Zeitlimit
  // hart abgebrochen zu werden (siehe maxDuration der aufrufenden Route).
  frist?: number;
  // Von Hand (Systemadmin): die 30-Minuten-Sperre für frisch geladene Spielpläne übergehen.
  erzwingen?: boolean;
  // Nur diese Teilnahmen laden (Live-Fenster-Cron, siehe live-fenster.ts). Dann wird weder der Verein als "Spiele
  // synchronisiert" gestempelt noch ein Protokoll geschrieben: der reguläre Sync soll den Rest weiter als fällig sehen.
  nurTeilnahmeIds?: string[];
};

// Gruppentabellen/Spielpläne, die jünger sind, werden bei einem
// Folgeaufruf nicht erneut geladen — so setzt ein zweiter Klick auf
// "Jetzt aktualisieren" nach einem Zeitlimit genau dort fort.
const FRISCH_MS = 30 * 60 * 1000;
export type SyncErgebnis = {
  status: "erfolgreich" | "teilweise" | "fehler";
  anfragen: number;
  neu: number;
  aktualisiert: number;
  meldungen: string[];
  // true, wenn der Lauf wegen der Frist (Zeitlimit) Teile NICHT geladen hat —
  // ein weiterer Aufruf setzt fort (Gegenstück zu "teilweise" wegen Fehlern).
  unvollstaendig: boolean;
};

// Drizzle verpackt Datenbankfehler ("Failed query: <SQL> params: …"); die
// eigentliche Ursache steckt in err.cause (z.B. verletzter Schlüssel). Für die
// Meldung im Admin nur die Ursache (und ggf. Constraint) nehmen, nicht die
// lange SQL-Abfrage mit allen Parametern.
export function fehlertext(err: unknown): string {
  const ursache = err instanceof Error ? (err as Error & { cause?: unknown }).cause : undefined;
  if (ursache instanceof Error || (ursache && typeof ursache === "object")) {
    const u = ursache as { message?: string; constraint?: string; detail?: string };
    const teile = [u.message, u.constraint && `Constraint ${u.constraint}`, u.detail].filter(Boolean);
    if (teile.length) return teile.join(" – ").slice(0, 300);
  }
  const text = err instanceof Error ? err.message : String(err);
  return text.replace(/\s+params:[\s\S]*$/, "").slice(0, 300);
}

class Lauf {
  anfragen = 0;
  neu = 0;
  aktualisiert = 0;
  meldungen: string[] = [];
  hatFehler = false;
  unvollstaendig = false;
  constructor(
    private holeHtml: HoleHtml,
    private frist?: number
  ) {}
  fristAbgelaufen(): boolean {
    if (this.frist !== undefined && Date.now() > this.frist) {
      if (!this.unvollstaendig) {
        this.meldungen.push("Zeitlimit erreicht – Rest wird beim nächsten Lauf geladen");
      }
      this.unvollstaendig = true;
      return true;
    }
    return false;
  }
  async hole(url: string): Promise<string> {
    this.anfragen++;
    return mitHarterFrist(this.frist, () => this.holeHtml(url), () => {
      this.unvollstaendig = true;
    });
  }
  warn(text: string) {
    this.meldungen.push(text);
  }
  fehler(text: string) {
    this.hatFehler = true;
    this.meldungen.push(text);
  }
}

// Ergebnis eines Teil-Laufs (nurTeilnahmeIds): ohne Protokoll und ohne Stempel am Verein.
function ergebnisOhneProtokoll(lauf: Lauf): SyncErgebnis {
  return {
    status: lauf.hatFehler || lauf.unvollstaendig ? "teilweise" : "erfolgreich",
    anfragen: lauf.anfragen,
    neu: lauf.neu,
    aktualisiert: lauf.aktualisiert,
    meldungen: lauf.meldungen,
    unvollstaendig: lauf.unvollstaendig,
  };
}

async function protokolliere(
  db: LigaDb,
  ligaVereinId: string,
  art: "struktur" | "spiele" | "freundschaft",
  start: number,
  lauf: Lauf,
  fatal: boolean
): Promise<SyncErgebnis> {
  const status: SyncErgebnis["status"] = fatal
    ? "fehler"
    : lauf.hatFehler || lauf.unvollstaendig
      ? "teilweise"
      : "erfolgreich";
  await db.insert(ligaSyncLaeufe).values({
    ligaVereinId,
    art,
    dauerMs: Date.now() - start,
    anfragen: lauf.anfragen,
    neu: lauf.neu,
    aktualisiert: lauf.aktualisiert,
    status,
    meldungen: lauf.meldungen.slice(0, 50),
  });
  // Alte Protokolle begrenzen.
  await db
    .delete(ligaSyncLaeufe)
    .where(
      and(
        eq(ligaSyncLaeufe.ligaVereinId, ligaVereinId),
        sql`${ligaSyncLaeufe.gestartetAm} < now() - interval '30 days'`
      )
    );
  // Bei unvollständigem Lauf (Zeitlimit) den Zeitstempel NICHT setzen: der
  // Verein bleibt "fällig", der nächste Aufruf (Cron oder "Jetzt
  // aktualisieren") macht weiter.
  const stempel =
    art === "struktur"
      ? { strukturSynchronisiertAm: lauf.unvollstaendig || status === "fehler" ? undefined : new Date(), syncStatus: status }
      : { spieleSynchronisiertAm: status !== "erfolgreich" ? undefined : new Date(), syncStatus: status };
  await db.update(ligaVereine).set(stempel).where(eq(ligaVereine.id, ligaVereinId));
  return {
    status,
    anfragen: lauf.anfragen,
    neu: lauf.neu,
    aktualisiert: lauf.aktualisiert,
    meldungen: lauf.meldungen,
    unvollstaendig: lauf.unvollstaendig,
  };
}

// Legt die öffentliche Seite für einen registrierten Verein an (idempotent).
// Quellen: nuLiga-Vereins-ID und/oder handball.net-Vereins-ID (mindestens eine).
export async function legeLigaVereinAn(
  db: LigaDb,
  eingabe: {
    vereinId: string;
    nuligaClubId?: string | null;
    handballNetClubId?: string | null;
    handballNetTeamIds?: string | null;
    name: string;
    verband?: string;
  }
): Promise<{ id: string; slug: string }> {
  const nuligaClubId = eingabe.nuligaClubId || null;
  const handballNetClubId = eingabe.handballNetClubId || null;
  if (!nuligaClubId && !handballNetClubId && !eingabe.handballNetTeamIds) {
    throw new Error("Mindestens eine Vereins-ID (nuLiga oder handball.net) ist nötig.");
  }
  const bestehend = await db.query.ligaVereine.findFirst({
    where: eq(ligaVereine.vereinId, eingabe.vereinId),
  });
  if (bestehend) {
    // Slug bleibt stabil (URLs sollen nicht brechen), nur die IDs ändern sich.
    await db
      .update(ligaVereine)
      .set({
        nuligaClubId,
        handballNetClubId,
        handballNetTeamIds: eingabe.handballNetTeamIds || null,
        ...(bestehend.nuligaClubId !== nuligaClubId && { strukturSynchronisiertAm: null }),
        ...(bestehend.handballNetClubId !== handballNetClubId && { handballNetSynchronisiertAm: null }),
      })
      .where(eq(ligaVereine.id, bestehend.id));
    return { id: bestehend.id, slug: bestehend.slug };
  }

  const basis = slugify(eingabe.name) || "verein";
  let slug = basis;
  for (let i = 2; await db.query.ligaVereine.findFirst({ where: eq(ligaVereine.slug, slug) }); i++) {
    slug = `${basis}-${i}`;
  }
  const [neu] = await db
    .insert(ligaVereine)
    .values({
      vereinId: eingabe.vereinId,
      slug,
      name: eingabe.name,
      verband: eingabe.verband ?? "HHV",
      nuligaClubId,
      handballNetClubId,
      handballNetTeamIds: eingabe.handballNetTeamIds || null,
    })
    .returning({ id: ligaVereine.id });
  return { id: neu.id, slug };
}

type GruppeKopf = { championship: string; ligaName: string; saison: string | null };

async function upsertGruppe(
  db: LigaDb,
  verband: string,
  gruppenId: string,
  kopf: GruppeKopf,
  lauf: Lauf
): Promise<string> {
  const liga = parseLigaName(kopf.ligaName);
  const werte = {
    championship: kopf.championship,
    saison: kopf.saison,
    ligaName: liga.name,
    geschlecht: liga.geschlecht,
    altersklasse: liga.altersklasse,
    spielklasse: liga.spielklasse,
    gruppe: liga.gruppe,
    istMeldeliste: liga.istMeldeliste,
  };
  const vorher = await db.query.ligaGruppen.findFirst({
    where: and(eq(ligaGruppen.verband, verband), eq(ligaGruppen.nuligaGroupId, gruppenId)),
  });
  if (vorher) {
    await db.update(ligaGruppen).set(werte).where(eq(ligaGruppen.id, vorher.id));
    return vorher.id;
  }
  const [neu] = await db
    .insert(ligaGruppen)
    .values({ verband, nuligaGroupId: gruppenId, ...werte })
    .returning({ id: ligaGruppen.id });
  lauf.neu++;
  return neu.id;
}

// Lädt die groupPage und ersetzt die Tabellenzeilen der Gruppe. Gibt die
// aktuellen Zeilen zurück (bei Fehler: die bereits gespeicherten).
async function aktualisiereGruppentabelle(
  db: LigaDb,
  lauf: Lauf,
  verband: string,
  gruppeId: string,
  gruppenId: string,
  championship: string
): Promise<TabellenZeile[] | null> {
  try {
    const html = await lauf.hole(
      baueNuligaUrl(verband, "groupPage", { championship, group: gruppenId })
    );
    const { daten, warnungen } = parseGroupPage(html);
    for (const w of warnungen) lauf.warn(`Gruppe ${gruppenId}: ${w}`);
    const zeilen = daten.tabelle.filter((z) => z.teamtableId);
    if (zeilen.length === 0 && daten.teilnehmer.length > 0) {
      // Staffel ohne Tabelle (E-Jugend): nichts speichern (es gibt keine Wertung), aber die Mannschaft über die
      // Teilnehmerliste (Name -> teamtable-ID) zuordnen. rang 0 = "ohne Platz", passt nie auf Rang/Punkte der Vereinsliste.
      return daten.teilnehmer.map((t) => ({
        rang: 0,
        mannschaft: t.name,
        teamtableId: t.teamtableId,
        spiele: null,
        siege: null,
        unentschieden: null,
        niederlagen: null,
        tore: null,
        punkte: null,
      }));
    }
    if (zeilen.length === 0) {
      // Diagnose ohne Inhalte: Was steht auf der Seite? (Köpfe, Zeilen, Spielplan) — leere Tabelle oder nur nicht lesbar?
      const d = parseSpielTabellen(html).diagnose;
      lauf.fehler(
        `Gruppe ${gruppenId}: keine Tabelle lesbar, bestehender Stand bleibt ` +
          `(${d.tabellen} Tabellen im HTML, Köpfe ${JSON.stringify(d.koepfe)}, ${daten.tabelle.length} Tabellenzeilen ohne teamtable-ID, ${daten.teilnehmer.length} Teilnehmer mit teamtable-ID, ` +
          `Spielplan: ${d.kandidaten} Zeilen, Spielnummer ${d.mitSpielnummer} ok)`
      );
      return null;
    }
    await db
      .update(ligaGruppen)
      .set({
        ...(daten.liga && {
          ligaName: daten.liga.name,
          geschlecht: daten.liga.geschlecht,
          altersklasse: daten.liga.altersklasse,
          spielklasse: daten.liga.spielklasse,
          gruppe: daten.liga.gruppe,
          istMeldeliste: daten.liga.istMeldeliste,
        }),
        tabelleSynchronisiertAm: new Date(),
      })
      .where(eq(ligaGruppen.id, gruppeId));
    for (const z of zeilen) {
      const werte = {
        name: z.mannschaft,
        rang: z.rang,
        spiele: z.spiele,
        siege: z.siege,
        unentschieden: z.unentschieden,
        niederlagen: z.niederlagen,
        torePlus: z.tore?.plus ?? null,
        toreMinus: z.tore?.minus ?? null,
        punktePlus: z.punkte?.plus ?? null,
        punkteMinus: z.punkte?.minus ?? null,
        zurueckgezogen: z.zurueckgezogen === true,
      };
      await db
        .insert(ligaTabellenzeilen)
        .values({ gruppeId, nuligaTeamtableId: z.teamtableId!, ...werte })
        .onConflictDoUpdate({
          target: [ligaTabellenzeilen.gruppeId, ligaTabellenzeilen.nuligaTeamtableId],
          set: werte,
        });
    }
    await db.delete(ligaTabellenzeilen).where(
      and(
        eq(ligaTabellenzeilen.gruppeId, gruppeId),
        notInArray(
          ligaTabellenzeilen.nuligaTeamtableId,
          zeilen.map((z) => z.teamtableId!)
        )
      )
    );
    return daten.tabelle;
  } catch (err) {
    lauf.fehler(`Gruppe ${gruppenId}: ${fehlertext(err)}`);
    return null;
  }
}

async function gespeicherteTabelle(db: LigaDb, gruppeId: string): Promise<TabellenZeile[]> {
  const zeilen = await db.query.ligaTabellenzeilen.findMany({
    where: eq(ligaTabellenzeilen.gruppeId, gruppeId),
  });
  return zeilen.map((z) => ({
    rang: z.rang,
    mannschaft: z.name,
    teamtableId: z.nuligaTeamtableId,
    spiele: z.spiele,
    siege: z.siege,
    unentschieden: z.unentschieden,
    niederlagen: z.niederlagen,
    tore: z.torePlus === null ? null : { plus: z.torePlus, minus: z.toreMinus ?? 0 },
    punkte: z.punktePlus === null ? null : { plus: z.punktePlus, minus: z.punkteMinus ?? 0 },
    zurueckgezogen: z.zurueckgezogen,
  }));
}

export async function synchronisiereStruktur(
  ligaVereinId: string,
  { db, holeHtml, jetzt = new Date(), frist }: SyncOptionen
): Promise<SyncErgebnis> {
  const start = Date.now();
  const lauf = new Lauf(holeHtml, frist);
  const verein = await db.query.ligaVereine.findFirst({ where: eq(ligaVereine.id, ligaVereinId) });
  if (!verein) throw new Error("Liga-Verein nicht gefunden");
  if (!verein.nuligaClubId) {
    lauf.warn("Keine nuLiga-Vereins-ID hinterlegt – nuLiga wird übersprungen");
    return protokolliere(db, ligaVereinId, "struktur", start, lauf, false);
  }

  let club;
  try {
    const html = await lauf.hole(
      baueNuligaUrl(verein.verband, "clubTeams", { club: verein.nuligaClubId })
    );
    club = parseClubTeams(html);
  } catch (err) {
    lauf.fehler(`clubTeams: ${fehlertext(err)}`);
    return protokolliere(db, ligaVereinId, "struktur", start, lauf, true);
  }
  for (const w of club.warnungen) lauf.warn(`clubTeams: ${w}`);

  const saison = waehleSaison(club.daten.teams, jetzt);
  if (!saison) {
    lauf.fehler("Keine reguläre Saison gefunden — bestehende Daten bleiben unverändert");
    return protokolliere(db, ligaVereinId, "struktur", start, lauf, true);
  }
  const vereinsname = club.daten.vereinsname ?? verein.name;
  if (vereinsname !== verein.name) {
    await db.update(ligaVereine).set({ name: vereinsname }).where(eq(ligaVereine.id, ligaVereinId));
  }

  // Eintraege: Mannschaften des eigenen Vereins plus die gefilterten
  // Mannschaften der Zusatzquellen (z.B. Spielgemeinschaft unter dem
  // Partnerverein). vereinsname dient dem Abgleich mit der Gruppentabelle.
  type Eintrag = {
    team: (typeof club.daten.teams)[number];
    vereinsname: string;
    // Nur Zusatzquellen: Namensteil, der erst gegen den Namen in der
    // Gruppentabelle geprüft wird (dort steht der Spielgemeinschaftsname, in
    // der Vereinsliste des Partnervereins oft nicht), und die Quelle für die Meldung.
    pruefeName?: string;
    quelle?: string;
    // Nur Zusatzquellen: Vereins-ID des Partnervereins (trennt gleich heißende Mannschaften, s.u.).
    quelleClubId?: string;
  };
  const eintraege: Eintrag[] = club.daten.teams
    .filter((t) => t.regulaer && t.saison === saison)
    .map((team) => ({ team, vereinsname }));
  // Je Zusatzquelle: Bezeichnung -> übernommene Mannschaftsnamen (für die Meldung)
  const zusatzUebernommen = new Map<string, string[]>();
  const zusatzMitAuswahl = new Set<string>();
  let zusatzFehler = false;
  const zusatzquellen = (
    await db.query.ligaVereinZusatzquellen.findMany({
      where: and(eq(ligaVereinZusatzquellen.ligaVereinId, ligaVereinId), isNotNull(ligaVereinZusatzquellen.nuligaClubId)),
    })
  ).flatMap((z) => (z.nuligaClubId ? [{ ...z, nuligaClubId: z.nuligaClubId }] : []));
  for (const z of zusatzquellen) {
    const bezeichnung = z.bezeichnung || z.nuligaClubId;
    if (lauf.fristAbgelaufen()) {
      zusatzFehler = true;
      break;
    }
    try {
      const zHtml = await lauf.hole(baueNuligaUrl(verein.verband, "clubTeams", { club: z.nuligaClubId }));
      const zClub = parseClubTeams(zHtml);
      for (const w of zClub.warnungen) lauf.warn(`Zusatzquelle ${bezeichnung}: ${w}`);
      const saisonTeams = zClub.daten.teams.filter((t) => t.regulaer && t.saison === saison);
      // Kategorie (und Namensteil in der Vereinsliste) sofort; der Namensteil
      // wird sonst später gegen den Namen in der Gruppentabelle geprüft.
      // Angehakte Mannschaften (z.mannschaften) gehen vor: genau diese, ohne Namensprüfung in der Gruppentabelle.
      const auswahl = parseMannschaftsAuswahl(z.mannschaften);
      const kategorieTreffer = auswahl.length
        ? saisonTeams.filter((t) => passtZumZusatzFilter(t, z))
        : saisonTeams.filter((t) => passtZumZusatzFilter(t, { kategorien: z.kategorien, nameEnthaelt: null }));
      const zName = zClub.daten.vereinsname ?? bezeichnung;
      zusatzUebernommen.set(bezeichnung, []);
      if (auswahl.length > 0) zusatzMitAuswahl.add(bezeichnung);
      for (const team of kategorieTreffer) {
        const inListe = auswahl.length > 0 || passtZumZusatzFilter(team, z);
        eintraege.push({
          team,
          vereinsname: zName,
          quelle: bezeichnung,
          quelleClubId: z.nuligaClubId,
          pruefeName: !inListe && z.nameEnthaelt ? z.nameEnthaelt : undefined,
        });
      }
      if (auswahl.length > 0) {
        const gefunden = new Set(kategorieTreffer.map((t) => normalisiereMannschaft(t.mannschaftsname, t.ligaName).schluessel));
        const fehlend = auswahl.filter((k) => !gefunden.has(k));
        if (fehlend.length > 0) {
          lauf.warn(
            `Zusatzquelle ${bezeichnung}: ${fehlend.length} angehakte Mannschaft(en) in Saison ${saison} nicht mehr gefunden ` +
              `(${fehlend.map(schluesselLabel).join(", ")}) – bitte in den Einstellungen neu auswählen`
          );
        }
      } else if (kategorieTreffer.length === 0) {
        lauf.warn(
          `Zusatzquelle ${bezeichnung}: 0 Mannschaft(en) übernommen – Filter prüfen: ` +
            beschreibeZusatzVerein(zClub.daten.teams, saison, z)
        );
      }
    } catch (err) {
      zusatzFehler = true;
      lauf.fehler(`Zusatzquelle ${bezeichnung}: ${fehlertext(err)}`);
    }
  }

  // Gruppen (je eine Abfrage pro Gruppe, Meldelisten nur aus clubTeams).
  const gruppen = new Map<string, { gruppeId: string; tabelle: TabellenZeile[] }>();
  for (const { team } of eintraege) {
    if (gruppen.has(team.gruppenId)) continue;
    if (normalisiereMannschaft(team.mannschaftsname).entfaellt) continue;
    const gruppeId = await upsertGruppe(
      db,
      verein.verband,
      team.gruppenId,
      { championship: team.championship, ligaName: team.ligaName, saison },
      lauf
    );
    let tabelle: TabellenZeile[] = [];
    if (!parseLigaName(team.ligaName).istMeldeliste) {
      const gespeichert = await gespeicherteTabelle(db, gruppeId);
      const gruppeZeile = await db.query.ligaGruppen.findFirst({
        where: eq(ligaGruppen.id, gruppeId),
        columns: { tabelleSynchronisiertAm: true },
      });
      const frisch =
        gespeichert.length > 0 &&
        !!gruppeZeile?.tabelleSynchronisiertAm &&
        jetzt.getTime() - gruppeZeile.tabelleSynchronisiertAm.getTime() < FRISCH_MS;
      // Frische Tabelle bzw. abgelaufenes Zeitlimit: gespeicherten Stand
      // nutzen, die Mannschaften werden trotzdem angelegt.
      tabelle =
        frisch || lauf.fristAbgelaufen()
          ? gespeichert
          : ((await aktualisiereGruppentabelle(
              db,
              lauf,
              verein.verband,
              gruppeId,
              team.gruppenId,
              team.championship
            )) ?? gespeichert);
    }
    gruppen.set(team.gruppenId, { gruppeId, tabelle });
  }

  // Mannschaften + Teilnahmen
  const gesehen: string[] = [];
  // Schlüssel -> Herkunft ("" = eigener Verein, sonst Vereins-ID der Zusatzquelle).
  const belegteSchluessel = new Map<string, string>();
  for (const { team, vereinsname: quellenName, pruefeName, quelle, quelleClubId } of eintraege) {
    const norm = normalisiereMannschaft(team.mannschaftsname, team.ligaName);
    if (norm.entfaellt) continue;
    if (pruefeName) {
      const g = gruppen.get(team.gruppenId)!;
      const tt = ermittleTeamtable(
        { rang: team.rang, punkte: team.punkte, nummer: norm.nummer },
        g.tabelle,
        quellenName
      );
      const tabellenName = g.tabelle.find((z) => z.teamtableId === tt)?.mannschaft ?? "";
      if (!tabellenName.toLowerCase().includes(pruefeName.trim().toLowerCase())) continue;
    }
    // Gleicher Schlüssel aus einem ANDEREN Verein (Kooperation: in den jungen Jahrgängen melden beide Vereine eigene
    // Mannschaften, die sogar gegeneinander spielen, Betreiber 06.12.2026): getrennt führen statt überspringen.
    let schluessel = norm.schluessel;
    let slugBasis = norm.slug;
    let anzeigename = norm.anzeigename;
    const herkunft = quelleClubId ?? "";
    const belegtVon = belegteSchluessel.get(schluessel);
    if (belegtVon !== undefined && belegtVon !== herkunft && quelleClubId) {
      const zusatzName = quelle && quelle !== quelleClubId ? quelle : quellenName;
      ({ schluessel, slugBasis, anzeigename } = getrennteZusatzMannschaft(norm, quelleClubId, zusatzName));
    }
    if (belegteSchluessel.has(schluessel)) {
      lauf.warn(`Doppelte Mannschaft "${team.mannschaftsname}" übersprungen`);
      continue;
    }
    belegteSchluessel.set(schluessel, herkunft);
    if (quelle) zusatzUebernommen.get(quelle)?.push(team.mannschaftsname);
    const gruppe = gruppen.get(team.gruppenId)!;

    let mannschaft = await db.query.ligaMannschaften.findFirst({
      where: and(
        eq(ligaMannschaften.ligaVereinId, ligaVereinId),
        eq(ligaMannschaften.schluessel, schluessel)
      ),
    });
    const stammdaten = {
      name: anzeigename,
      kategorie: norm.kategorie,
      geschlecht: norm.geschlecht,
      altersklasse: norm.altersklasse,
      untergruppe: norm.untergruppe,
      nummer: norm.nummer,
      aktiv: true,
    };
    if (mannschaft) {
      await db.update(ligaMannschaften).set(stammdaten).where(eq(ligaMannschaften.id, mannschaft.id));
    } else {
      let slug = slugBasis;
      for (
        let i = 2;
        await db.query.ligaMannschaften.findFirst({
          where: and(eq(ligaMannschaften.ligaVereinId, ligaVereinId), eq(ligaMannschaften.slug, slug)),
        });
        i++
      ) {
        slug = `${slugBasis}-${i}`;
      }
      [mannschaft] = await db
        .insert(ligaMannschaften)
        .values({ ligaVereinId, slug, schluessel, ...stammdaten })
        .returning();
      lauf.neu++;
    }

    const teamtable = ermittleTeamtable(
      { rang: team.rang, punkte: team.punkte, nummer: norm.nummer },
      gruppe.tabelle,
      quellenName
    );
    if (!teamtable && gruppe.tabelle.length === 0 && !parseLigaName(team.ligaName).istMeldeliste) {
      lauf.warn(`"${team.mannschaftsname}" (Gruppe ${team.gruppenId}): Gruppentabelle leer oder nicht lesbar, keine Zuordnung möglich`);
    }
    if (!teamtable && gruppe.tabelle.length > 0) {
      // Mit Kontext, damit die Ursache direkt aus der Meldung ersichtlich
      // ist (Stand laut Vereinsliste und die Namen der Gruppentabelle).
      const namen = gruppe.tabelle
        .slice(0, 8)
        .map((z) => `${z.rang}. ${z.mannschaft}`)
        .join("; ");
      lauf.warn(
        `"${team.mannschaftsname}" (Gruppe ${team.gruppenId}): Tabellenzeile nicht zuordenbar ` +
          `(Vereinsliste: Platz ${team.rang ?? "?"}, ${team.punkte ? `${team.punkte.plus}:${team.punkte.minus}` : "?"} Punkte; ` +
          `Tabelle: ${namen})`
      );
    }

    const zurueckgezogen = !!teamtable && gruppe.tabelle.some((z) => z.teamtableId === teamtable && z.zurueckgezogen);
    if (zurueckgezogen) {
      lauf.warn(`"${team.mannschaftsname}" (Gruppe ${team.gruppenId}): zurückgezogen – wird nicht angezeigt`);
    }

    const vorher = await db.query.ligaTeilnahmen.findFirst({
      where: and(
        eq(ligaTeilnahmen.mannschaftId, mannschaft.id),
        eq(ligaTeilnahmen.gruppeId, gruppe.gruppeId)
      ),
    });
    const werte = {
      saison,
      nuligaName: team.mannschaftsname,
      rang: team.rang,
      punktePlus: team.punkte?.plus ?? null,
      punkteMinus: team.punkte?.minus ?? null,
      nuligaTeamtableId: teamtable ?? vorher?.nuligaTeamtableId ?? null,
      aktiv: !zurueckgezogen,
      synchronisiertAm: new Date(),
    };
    if (vorher) {
      await db.update(ligaTeilnahmen).set(werte).where(eq(ligaTeilnahmen.id, vorher.id));
      if (
        vorher.rang !== werte.rang ||
        vorher.punktePlus !== werte.punktePlus ||
        vorher.nuligaTeamtableId !== werte.nuligaTeamtableId
      ) {
        lauf.aktualisiert++;
      }
      gesehen.push(vorher.id);
    } else {
      const [neu] = await db
        .insert(ligaTeilnahmen)
        .values({ mannschaftId: mannschaft.id, gruppeId: gruppe.gruppeId, ...werte })
        .returning({ id: ligaTeilnahmen.id });
      lauf.neu++;
      gesehen.push(neu.id);
    }
  }

  for (const [quelleName, namen] of zusatzUebernommen) {
    if (namen.length > 0) {
      lauf.warn(`Zusatzquelle ${quelleName}: ${namen.length} Mannschaft(en) übernommen (${namen.join(", ")})`);
    } else if (!lauf.meldungen.some((m) => m.startsWith(`Zusatzquelle ${quelleName}: 0 Mannschaft`))) {
      lauf.warn(
        zusatzMitAuswahl.has(quelleName)
          ? `Zusatzquelle ${quelleName}: 0 Mannschaft(en) übernommen – keine der angehakten Mannschaften ist in dieser Saison gemeldet`
          : `Zusatzquelle ${quelleName}: 0 Mannschaft(en) übernommen – die Kategorie passt, aber kein Name in der Gruppentabelle enthält den Namensteil`
      );
    }
  }

  // Nicht mehr aufgeführte Teilnahmen/Mannschaften deaktivieren (nie löschen:
  // Historie und Favoriten bleiben erhalten).
  const alleMannschaften = await db.query.ligaMannschaften.findMany({
    where: eq(ligaMannschaften.ligaVereinId, ligaVereinId),
    columns: { id: true },
  });
  const mannschaftIds = alleMannschaften.map((m) => m.id);
  if (zusatzFehler) {
    lauf.warn("Eine Zusatzquelle war nicht lesbar – bestehende Mannschaften wurden nicht deaktiviert");
  }
  if (!zusatzFehler && gesehen.length > 0 && mannschaftIds.length > 0) {
    await db
      .update(ligaTeilnahmen)
      .set({ aktiv: false })
      .where(
        and(
          inArray(ligaTeilnahmen.mannschaftId, mannschaftIds),
          notInArray(ligaTeilnahmen.id, gesehen),
          // Teilnahmen aus handball.net verwaltet deren eigener Sync.
          inArray(
            ligaTeilnahmen.gruppeId,
            db
              .select({ id: ligaGruppen.id })
              .from(ligaGruppen)
              // Freundschaftsspiele verwaltet synchronisiereFreundschaftsspiele.
              .where(and(eq(ligaGruppen.quelle, "nuliga"), eq(ligaGruppen.istFreundschaft, false)))
          )
        )
      );
    const aktive = await db
      .selectDistinct({ id: ligaTeilnahmen.mannschaftId })
      .from(ligaTeilnahmen)
      .innerJoin(ligaGruppen, eq(ligaGruppen.id, ligaTeilnahmen.gruppeId))
      .where(
        and(
          inArray(ligaTeilnahmen.mannschaftId, mannschaftIds),
          eq(ligaTeilnahmen.aktiv, true),
          // Eine Mannschaft nur mit Freundschaftsspielen bleibt nicht aktiv.
          eq(ligaGruppen.istFreundschaft, false)
        )
      );
    const aktivIds = aktive.map((a) => a.id);
    await db
      .update(ligaMannschaften)
      .set({ aktiv: false })
      .where(
        and(
          eq(ligaMannschaften.ligaVereinId, ligaVereinId),
          aktivIds.length > 0 ? notInArray(ligaMannschaften.id, aktivIds) : sql`true`
        )
      );
  }

  return protokolliere(db, ligaVereinId, "struktur", start, lauf, false);
}

export async function synchronisiereSpiele(
  ligaVereinId: string,
  { db, holeHtml, jetzt = new Date(), frist, erzwingen, nurTeilnahmeIds }: SyncOptionen
): Promise<SyncErgebnis> {
  const start = Date.now();
  const lauf = new Lauf(holeHtml, frist);
  const verein = await db.query.ligaVereine.findFirst({ where: eq(ligaVereine.id, ligaVereinId) });
  if (!verein) throw new Error("Liga-Verein nicht gefunden");
  if (!verein.nuligaClubId) {
    return protokolliere(db, ligaVereinId, "spiele", start, lauf, false);
  }

  const mannschaften = await db.query.ligaMannschaften.findMany({
    where: and(eq(ligaMannschaften.ligaVereinId, ligaVereinId), eq(ligaMannschaften.aktiv, true)),
    columns: { id: true },
  });
  const teilnahmenAlle = mannschaften.length
    ? await db
        .select({ t: ligaTeilnahmen, g: ligaGruppen })
        .from(ligaTeilnahmen)
        .innerJoin(ligaGruppen, eq(ligaTeilnahmen.gruppeId, ligaGruppen.id))
        .where(
          and(
            inArray(
              ligaTeilnahmen.mannschaftId,
              mannschaften.map((m) => m.id)
            ),
            eq(ligaTeilnahmen.aktiv, true),
            eq(ligaGruppen.quelle, "nuliga"),
            eq(ligaGruppen.istMeldeliste, false),
            eq(ligaGruppen.istFreundschaft, false)
          )
        )
    : [];
  const teilnahmen = nurTeilnahmeIds
    ? teilnahmenAlle.filter((x) => nurTeilnahmeIds.includes(x.t.id))
    : teilnahmenAlle;

  const zusatzClubIds = new Set(
    (
      await db.query.ligaVereinZusatzquellen.findMany({
        where: and(eq(ligaVereinZusatzquellen.ligaVereinId, ligaVereinId), isNotNull(ligaVereinZusatzquellen.nuligaClubId)),
        columns: { nuligaClubId: true },
      })
    ).flatMap((z) => (z.nuligaClubId ? [z.nuligaClubId] : []))
  );
  const heute = tagKey(jetzt);
  const gruppenMitNeuemErgebnis = new Set<string>();

  // Älteste zuerst (nie geladene vorn), damit nach einem Zeitlimit die
  // übrigen beim nächsten Lauf drankommen.
  // Davor aber alles, was Ergebnisse braucht: Mannschaften mit einem Spiel heute oder einem Spiel
  // von gestern, dessen Ergebnis noch fehlt oder nur vorläufig ist. So sind bei knapper Zeit die
  // aktuellen Ergebnisse zuerst da, und ein spät eingetragenes oder noch berichtigtes Ergebnis vom
  // Vortag wird am nächsten Tag sicher nachgeladen (abgeschlossene Spiele von gestern nicht mehr).
  const gestern = tagKey(new Date(jetzt.getTime() - 24 * 60 * 60 * 1000));
  const dringend = new Set<string>();
  if (teilnahmen.length > 0) {
    const nahe = await db
      .select({
        heim: ligaSpiele.heimTeamtableId,
        gast: ligaSpiele.gastTeamtableId,
        datum: ligaSpiele.datum,
        tore: ligaSpiele.toreHeim,
        bestaetigt: ligaSpiele.ergebnisBestaetigt,
      })
      .from(ligaSpiele)
      .where(
        and(
          inArray(ligaSpiele.gruppeId, [...new Set(teilnahmen.map((x) => x.g.id))]),
          gte(ligaSpiele.datum, gestern),
          lte(ligaSpiele.datum, heute)
        )
      );
    for (const r of nahe) {
      if (r.datum !== heute && r.tore !== null && r.bestaetigt) continue;
      if (r.heim) dringend.add(r.heim);
      if (r.gast) dringend.add(r.gast);
    }
  }
  const sortiert = sortiereNachDringlichkeit(
    teilnahmen,
    (x) => (x.t.nuligaTeamtableId && dringend.has(x.t.nuligaTeamtableId) ? 1 : 0),
    (x) => x.t.spieleSynchronisiertAm
  );
  teilnahmen.splice(0, teilnahmen.length, ...sortiert);

  for (const { t, g } of teilnahmen) {
    if (!t.nuligaTeamtableId) {
      // Ohne Tabellenzeile (z.B. Gruppentabelle noch leer oder Team dort
      // nicht auffindbar) gibt es keinen Spielplan-Abruf — nicht stillschweigend.
      // Ursache sichtbar machen: leere Gruppentabelle (z.B. Spielfeste ohne Tabelle) oder nur ein Namens-/Stand-Mismatch.
      const tab = await gespeicherteTabelle(db, g.id);
      const mitId = tab.filter((z) => z.teamtableId).length;
      const namen = tab
        .slice(0, 8)
        .map((z) => `${z.rang}. ${z.mannschaft}${z.teamtableId ? "" : " (ohne teamtable)"}`)
        .join("; ");
      lauf.warn(
        `${t.nuligaName} (Gruppe ${g.nuligaGroupId}): keine Tabellenzeile zugeordnet, Spielplan wird nicht geladen ` +
          `(gespeicherte Gruppentabelle: ${tab.length} Zeilen, ${mitId} mit teamtable-ID${namen ? `; ${namen}` : ""})`
      );
      continue;
    }
    if (
      !erzwingen &&
      t.spieleSynchronisiertAm &&
      jetzt.getTime() - t.spieleSynchronisiertAm.getTime() < FRISCH_MS
    ) {
      continue;
    }
    if (lauf.fristAbgelaufen()) break;
    try {
      const html = await lauf.hole(
        baueNuligaUrl(verein.verband, "teamPortrait", {
          teamtable: t.nuligaTeamtableId,
          pageState: "vorrunde",
          championship: g.championship,
          group: g.nuligaGroupId,
        })
      );
      const { daten, warnungen } = parseTeamPortrait(html);
      for (const w of warnungen) lauf.warn(`${t.nuligaName}: ${w}`);
      if (daten.teamtableId !== t.nuligaTeamtableId) {
        lauf.fehler(`${t.nuligaName}: teamtable der Seite passt nicht, übersprungen`);
        continue;
      }
      if (daten.clubId && daten.clubId !== verein.nuligaClubId && !zusatzClubIds.has(daten.clubId)) {
        lauf.warn(`${t.nuligaName}: Portrait gehört zu Verein ${daten.clubId} (Spielgemeinschaft?)`);
      }
      const d = daten.diagnose;
      if (d.kandidaten === 0 || d.kandidaten > d.mitSpielnummer) {
        // Diagnose ohne Inhalte: Quelle, IDs, Spaltenköpfe und Zählwerte (keine Personendaten).
        lauf.warn(
          `${t.nuligaName} (championship ${g.championship}, group ${g.nuligaGroupId}, teamtable ${t.nuligaTeamtableId}): ` +
            `${d.tabellen} Tabellen, ${d.erkannteTabellen} als Spielplan erkannt, Köpfe ${JSON.stringify(d.koepfe)}, ` +
            `${d.kandidaten} Zeilen, Spielnummer: ${d.mitSpielnummer} ok / ${d.ohneSpielnummer} leer / ` +
            `${d.ungueltigeSpielnummer} nicht numerisch, Meeting-ID: ${d.mitMeetingId}, verworfen: ${JSON.stringify(d.verworfen)}`
        );
      }
      const mitNummer = daten.spiele.filter((s) => s.spielnummer !== null);
      if (mitNummer.length < daten.spiele.length) {
        lauf.warn(`${t.nuligaName}: ${daten.spiele.length - mitNummer.length} Spiele ohne Spielnummer ignoriert`);
      }
      // Nur identische Duplikate zusammenführen. Eine widersprüchliche
      // Nummer darf auch bei einem dritten Treffer nicht überschrieben werden.
      const eindeutig = new Map(mitNummer.map(s => [s.spielnummer!, s]));
      const konflikte = new Set<number>();
      for (const s of mitNummer) {
        if (!isDeepStrictEqual(s, eindeutig.get(s.spielnummer!))) konflikte.add(s.spielnummer!);
      }
      if (eindeutig.size < mitNummer.length) {
        lauf.warn(`${t.nuligaName}: ${mitNummer.length - eindeutig.size} doppelte Spielnummern, ${konflikte.size} widersprüchliche Nummern übersprungen`);
      }
      const spiele = [...eindeutig.values()].filter(s => !konflikte.has(s.spielnummer!));
      if (spiele.length === 0) {
        // nichts löschen, wenn Seite leer wirkt — aber sichtbar machen
        lauf.warn(`${t.nuligaName} (Gruppe ${g.nuligaGroupId}): Spielplan enthält keine Spiele`);
        continue;
      }

      const tabelle = await gespeicherteTabelle(db, g.id);
      const namen = baueNamensIndex(
        tabelle.filter((z) => z.teamtableId).map((z) => ({ name: z.mannschaft, teamtableId: z.teamtableId! }))
      );

      // Eigene Mannschaft sicher zuordnen (siehe eigenerNameImPortrait).
      const eigenerName = eigenerNameImPortrait(spiele);
      if (eigenerName) namen.set(eigenerName, t.nuligaTeamtableId);

      const nummern = spiele.map((s) => s.spielnummer!);
      const bestehende = await db.query.ligaSpiele.findMany({
        where: and(eq(ligaSpiele.gruppeId, g.id), inArray(ligaSpiele.spielnummer, nummern)),
      });
      const nachNummer = new Map(bestehende.map((b) => [b.spielnummer, b]));

      for (const s of spiele) {
        const felder = spielZuFeldern(s, namen);
        const alt = nachNummer.get(s.spielnummer!);
        if (!alt) {
          // Upsert statt Insert: ein Spiel, das ein anderer (gleichzeitiger)
          // Lauf oder das Portrait einer zweiten Mannschaft derselben Gruppe
          // inzwischen angelegt hat, wird aktualisiert statt zu scheitern.
          await db
            .insert(ligaSpiele)
            .values({ gruppeId: g.id, spielnummer: s.spielnummer!, ...felder })
            .onConflictDoUpdate({
              target: [ligaSpiele.gruppeId, ligaSpiele.spielnummer],
              set: { ...felder, synchronisiertAm: new Date() },
            });
          lauf.neu++;
          if (felder.toreHeim !== null) gruppenMitNeuemErgebnis.add(g.id);
        } else {
          const altFelder: SpielFelder = { ...alt };
          if (spielGeaendert(altFelder, felder)) {
            await db
              .update(ligaSpiele)
              .set({ ...felder, synchronisiertAm: new Date() })
              .where(eq(ligaSpiele.id, alt.id));
            lauf.aktualisiert++;
            if (ergebnisGeaendert(altFelder, felder)) gruppenMitNeuemErgebnis.add(g.id);
          }
        }
      }

      await bereinigeSpielplan(db, and(
        eq(ligaSpiele.gruppeId, g.id), eq(ligaSpiele.quelle, "nuliga"),
        gte(ligaSpiele.datum, heute),
        sql`(${ligaSpiele.heimTeamtableId} = ${t.nuligaTeamtableId} or ${ligaSpiele.gastTeamtableId} = ${t.nuligaTeamtableId})`
      ), notInArray(ligaSpiele.spielnummer, nummern),
      !warnungen.length && d.kandidaten === spiele.length && mitNummer.length === spiele.length,
      meldung => lauf.warn(meldung));
      await db
        .update(ligaTeilnahmen)
        .set({ spieleSynchronisiertAm: new Date() })
        .where(eq(ligaTeilnahmen.id, t.id));
    } catch (err) {
      lauf.fehler(`${t.nuligaName}: ${fehlertext(err)}`);
    }
  }

  // Neues Ergebnis -> Tabelle der Gruppe frisch holen (eine Abfrage je Gruppe).
  for (const gruppeId of gruppenMitNeuemErgebnis) {
    if (lauf.fristAbgelaufen()) break;
    const g = teilnahmen.find((x) => x.g.id === gruppeId)!.g;
    await aktualisiereGruppentabelle(db, lauf, verein.verband, g.id, g.nuligaGroupId, g.championship);
  }

  if (nurTeilnahmeIds) return ergebnisOhneProtokoll(lauf);
  return protokolliere(db, ligaVereinId, "spiele", start, lauf, false);
}

// Freundschaftsspiele/Turniere der Vereinsliste ("… FS 26/27"): jedes Spiel ist
// eine eigene Mini-Gruppe (Spielnummer 0, eine Tabelle ohne Aussage). Sie
// werden bei der passenden Mannschaft als Spiele geführt, erscheinen aber nie
// in Tabelle/Platz (liga_gruppe.ist_freundschaft).
//
// Die eigene Seite der Gruppe wird über das Mannschaftsportrait (Vereins-ID)
// erkannt, die Mannschaft über Kategorie (Vereinsliste) + Nummer (Portrait).
// In den Spielzeilen steht bei der EIGENEN Seite die Teamtable der regulären
// Teilnahme der Mannschaft — so funktionieren alle bestehenden Vergleiche
// (eigene Seite hervorheben, "gegen"/"bei") unverändert. Fertige, ältere
// Spiele werden nicht erneut geladen.
export async function synchronisiereFreundschaftsspiele(
  ligaVereinId: string,
  { db, holeHtml, jetzt = new Date(), frist }: SyncOptionen
): Promise<SyncErgebnis> {
  const start = Date.now();
  const lauf = new Lauf(holeHtml, frist);
  const verein = await db.query.ligaVereine.findFirst({ where: eq(ligaVereine.id, ligaVereinId) });
  if (!verein) throw new Error("Liga-Verein nicht gefunden");
  if (!verein.nuligaClubId) return protokolliere(db, ligaVereinId, "freundschaft", start, lauf, false);

  let club;
  try {
    club = parseClubTeams(
      await lauf.hole(baueNuligaUrl(verein.verband, "clubTeams", { club: verein.nuligaClubId }))
    );
  } catch (err) {
    lauf.fehler(`clubTeams: ${fehlertext(err)}`);
    return protokolliere(db, ligaVereinId, "freundschaft", start, lauf, true);
  }
  const saison = waehleSaison(club.daten.teams, jetzt);
  if (!saison) return protokolliere(db, ligaVereinId, "freundschaft", start, lauf, false);

  const eintraege = new Map<string, (typeof club.daten.teams)[number]>();
  for (const t of club.daten.teams) {
    if (!t.regulaer && t.saison === saison && /\b(FS|FrSp)\b/i.test(t.championship)) {
      eintraege.set(t.gruppenId, t);
    }
  }

  const gruppenBestand = eintraege.size
    ? await db.query.ligaGruppen.findMany({
        where: and(
          eq(ligaGruppen.verband, verein.verband),
          eq(ligaGruppen.istFreundschaft, true),
          inArray(ligaGruppen.nuligaGroupId, [...eintraege.keys()])
        ),
      })
    : [];
  const gruppeNachNuligaId = new Map(gruppenBestand.map((g) => [g.nuligaGroupId, g]));
  const mannschaften = await db.query.ligaMannschaften.findMany({
    where: eq(ligaMannschaften.ligaVereinId, ligaVereinId),
    columns: { id: true, kategorie: true, altersklasse: true, untergruppe: true, aktiv: true },
  });
  const mannschaftIds = mannschaften.map((m) => m.id);
  const teilnahmenBestand = mannschaftIds.length
    ? await db
        .select({ t: ligaTeilnahmen })
        .from(ligaTeilnahmen)
        .innerJoin(ligaGruppen, eq(ligaGruppen.id, ligaTeilnahmen.gruppeId))
        .where(and(inArray(ligaTeilnahmen.mannschaftId, mannschaftIds), eq(ligaGruppen.istFreundschaft, true)))
    : [];
  const teilnahmeNachGruppe = new Map(teilnahmenBestand.map((b) => [b.t.gruppeId, b.t]));

  const vorDreiTagen = tagKey(new Date(jetzt.getTime() - 3 * 86_400_000));
  const gesehen = new Set<string>();
  const ohneMannschaft: string[] = [];
  let abgebrochen = false;

  for (const eintrag of eintraege.values()) {
    const gruppe = gruppeNachNuligaId.get(eintrag.gruppenId);
    const vorher = gruppe ? teilnahmeNachGruppe.get(gruppe.id) : undefined;
    if (vorher && gruppe) {
      const spielAlt = await db.query.ligaSpiele.findFirst({ where: eq(ligaSpiele.gruppeId, gruppe.id) });
      const fertig = !!spielAlt && spielAlt.toreHeim !== null && spielAlt.datum < vorDreiTagen;
      const frisch =
        !!vorher.spieleSynchronisiertAm && jetzt.getTime() - vorher.spieleSynchronisiertAm.getTime() < FRISCH_MS;
      if (vorher.aktiv && (fertig || frisch)) {
        gesehen.add(vorher.id);
        continue;
      }
    }
    // Gruppe ohne bereits bekannte Teilnahme: gibt es im Verein überhaupt eine
    // aktive Mannschaft dieser Kategorie/Altersklasse? Sonst spart das die
    // Abrufe (Gruppenseite + Portraits), die sonst bei JEDEM Lauf erneut
    // anfielen und das Zeitbudget der übrigen Quellen aufbrauchten.
    if (!vorher) {
      const vorab = normalisiereMannschaft(eintrag.mannschaftsname, eintrag.ligaName);
      const passt = mannschaften.some(
        (m) =>
          m.aktiv &&
          m.kategorie === vorab.kategorie &&
          (m.altersklasse ?? "") === (vorab.altersklasse ?? "") &&
          (m.untergruppe ?? "") === (vorab.untergruppe ?? "")
      );
      if (!passt) {
        ohneMannschaft.push(vorab.anzeigename);
        continue;
      }
    }
    if (lauf.fristAbgelaufen()) {
      abgebrochen = true;
      break;
    }
    try {
      const { daten, warnungen } = parseFreundschaftsGruppe(
        await lauf.hole(
          baueNuligaUrl(verein.verband, "groupPage", { championship: eintrag.championship, group: eintrag.gruppenId })
        )
      );
      for (const w of warnungen) lauf.warn(`${eintrag.ligaName}: ${w}`);
      if (daten.spiele.length === 0 || daten.teams.length === 0) continue;

      // Eigene Seite + Mannschaft (nur beim ersten Mal über das Portrait)
      let eigenTt = vorher?.nuligaTeamtableId ?? null;
      let mannschaftId = vorher?.mannschaftId ?? null;
      if (!eigenTt || !mannschaftId) {
        let portraitName: string | null = null;
        for (const t of daten.teams) {
          if (lauf.fristAbgelaufen()) break;
          const portrait = parseTeamPortrait(
            await lauf.hole(
              baueNuligaUrl(verein.verband, "teamPortrait", {
                teamtable: t.teamtableId,
                pageState: "vorrunde",
                championship: eintrag.championship,
                group: eintrag.gruppenId,
              })
            )
          ).daten;
          if (portrait.clubId && portrait.clubId === verein.nuligaClubId) {
            eigenTt = t.teamtableId;
            portraitName = portrait.mannschaftsname;
            break;
          }
        }
        if (!eigenTt) {
          if (!lauf.fristAbgelaufen()) lauf.warn(`${eintrag.ligaName}: eigene Mannschaft nicht erkennbar, übersprungen`);
          continue;
        }
        const nummer = nummerAusPortraitName(portraitName) ?? 1;
        let norm = normalisiereMannschaft(eintrag.mannschaftsname, eintrag.ligaName);
        if (norm.nummer === 1 && nummer > 1) {
          norm = normalisiereMannschaft(`${eintrag.mannschaftsname} ${nummerZuRoemisch(nummer)}`, eintrag.ligaName);
        }
        const m = await db.query.ligaMannschaften.findFirst({
          where: and(
            eq(ligaMannschaften.ligaVereinId, ligaVereinId),
            eq(ligaMannschaften.schluessel, norm.schluessel),
            eq(ligaMannschaften.aktiv, true)
          ),
        });
        if (!m) {
          ohneMannschaft.push(norm.anzeigename);
          continue;
        }
        mannschaftId = m.id;
      }

      // Teamtable der regulären Teilnahme (siehe Kommentar oben)
      const [regulaer] = await db
        .select({ tt: ligaTeilnahmen.nuligaTeamtableId })
        .from(ligaTeilnahmen)
        .innerJoin(ligaGruppen, eq(ligaGruppen.id, ligaTeilnahmen.gruppeId))
        .where(
          and(
            eq(ligaTeilnahmen.mannschaftId, mannschaftId),
            eq(ligaTeilnahmen.aktiv, true),
            eq(ligaGruppen.istFreundschaft, false),
            isNotNull(ligaTeilnahmen.nuligaTeamtableId)
          )
        )
        .orderBy(desc(ligaTeilnahmen.saison))
        .limit(1);
      if (!regulaer?.tt) {
        lauf.warn(`${eintrag.ligaName}: Mannschaft ohne Tabellenzuordnung, übersprungen`);
        continue;
      }

      const gruppeId = await upsertGruppe(
        db,
        verein.verband,
        eintrag.gruppenId,
        { championship: eintrag.championship, ligaName: daten.titel ?? eintrag.ligaName, saison },
        lauf
      );
      await db.update(ligaGruppen).set({ istFreundschaft: true }).where(eq(ligaGruppen.id, gruppeId));

      const werte = {
        saison,
        nuligaName: daten.titel ?? eintrag.ligaName,
        rang: null,
        punktePlus: null,
        punkteMinus: null,
        nuligaTeamtableId: eigenTt,
        aktiv: true,
        synchronisiertAm: new Date(),
        spieleSynchronisiertAm: new Date(),
      };
      const vorhandene = await db.query.ligaTeilnahmen.findFirst({
        where: and(eq(ligaTeilnahmen.mannschaftId, mannschaftId), eq(ligaTeilnahmen.gruppeId, gruppeId)),
      });
      let teilnahmeId: string;
      if (vorhandene) {
        await db.update(ligaTeilnahmen).set(werte).where(eq(ligaTeilnahmen.id, vorhandene.id));
        teilnahmeId = vorhandene.id;
      } else {
        const [neu] = await db
          .insert(ligaTeilnahmen)
          .values({ mannschaftId, gruppeId, ...werte })
          .returning({ id: ligaTeilnahmen.id });
        teilnahmeId = neu.id;
        lauf.neu++;
      }
      gesehen.add(teilnahmeId);

      const namen = new Map<string, string | null>(
        daten.teams.map((t) => [t.name, t.teamtableId === eigenTt ? regulaer.tt : t.teamtableId])
      );
      for (const s of daten.spiele) {
        const felder = spielZuFeldern(s, namen);
        const nummer = s.spielnummer ?? 0;
        const alt = await db.query.ligaSpiele.findFirst({
          where: and(eq(ligaSpiele.gruppeId, gruppeId), eq(ligaSpiele.spielnummer, nummer)),
        });
        if (!alt) {
          await db
            .insert(ligaSpiele)
            .values({ gruppeId, spielnummer: nummer, istFreundschaft: true, ...felder })
            .onConflictDoUpdate({
              target: [ligaSpiele.gruppeId, ligaSpiele.spielnummer],
              set: { ...felder, istFreundschaft: true, synchronisiertAm: new Date() },
            });
          lauf.neu++;
        } else if (spielGeaendert({ ...alt }, felder) || !alt.istFreundschaft) {
          await db
            .update(ligaSpiele)
            .set({ ...felder, istFreundschaft: true, synchronisiertAm: new Date() })
            .where(eq(ligaSpiele.id, alt.id));
          lauf.aktualisiert++;
        }
      }
    } catch (err) {
      lauf.fehler(`${eintrag.ligaName}: ${fehlertext(err)}`);
    }
  }

  if (ohneMannschaft.length) {
    lauf.warn(
      `Freundschaftsspiele ohne passende Mannschaft übersprungen: ${[...new Set(ohneMannschaft)].join(", ")}`
    );
  }

  // Nicht mehr gelistete Freundschaftsspiele ausblenden (nie löschen) — nur
  // nach vollständigem Lauf, sonst würden noch nicht geladene verschwinden.
  if (!abgebrochen && !lauf.unvollstaendig && !lauf.hatFehler) {
    const veraltet = teilnahmenBestand.filter((b) => b.t.aktiv && !gesehen.has(b.t.id)).map((b) => b.t.id);
    if (veraltet.length) {
      await db.update(ligaTeilnahmen).set({ aktiv: false }).where(inArray(ligaTeilnahmen.id, veraltet));
    }
  }
  if (abgebrochen) lauf.unvollstaendig = true;
  return protokolliere(db, ligaVereinId, "freundschaft", start, lauf, false);
}

// ZUKÜNFTIGES FEATURE: Der automatische Abruf der Freundschaftsspiele/Turniere
// ist vorerst abgeschaltet (zu aufwendig im Verhältnis zum Nutzen, siehe
// CLAUDE.md). Bereits geladene Daten bleiben unverändert bestehen; der Code
// ist vollständig vorhanden — zum Aktivieren auf true setzen.
export const FREUNDSCHAFTSSPIELE_AKTIV = false;

// Freundschaftsspiele hängen an den (eben aktualisierten) Mannschaften; ein
// Fehler hier lässt alles andere unberührt.
export async function synchronisiereFreundschaftsspieleSicher(
  ligaVereinId: string,
  opt: SyncOptionen
): Promise<SyncErgebnis> {
  if (!FREUNDSCHAFTSSPIELE_AKTIV) {
    return { status: "erfolgreich", anfragen: 0, neu: 0, aktualisiert: 0, meldungen: [], unvollstaendig: false };
  }
  try {
    return await synchronisiereFreundschaftsspiele(ligaVereinId, opt);
  } catch (err) {
    return {
      status: "fehler",
      anfragen: 0,
      neu: 0,
      aktualisiert: 0,
      meldungen: [`Freundschaftsspiele: ${fehlertext(err)}`],
      unvollstaendig: false,
    };
  }
}

// `ohneFreundschaft`: Der Aufrufer synchronisiert sie selbst NACH den übrigen
// Quellen (sie sind am wenigsten wichtig und fressen sonst das Zeitbudget).
export async function synchronisiereVollstaendig(
  ligaVereinId: string,
  opt: SyncOptionen & { ohneFreundschaft?: boolean }
) {
  const struktur = await synchronisiereStruktur(ligaVereinId, opt);
  if (struktur.status === "fehler") return { struktur, spiele: null, freundschaft: null };
  const spiele = await synchronisiereSpiele(ligaVereinId, opt);
  const freundschaft = opt.ohneFreundschaft ? null : await synchronisiereFreundschaftsspieleSicher(ligaVereinId, opt);
  return { struktur, spiele, freundschaft };
}
