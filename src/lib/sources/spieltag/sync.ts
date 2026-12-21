import { bereinigeSpielplan } from "../../spielplan-schutz";
import { and, eq, gte, inArray, like, notInArray, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  ligaExterneIdentitaeten,
  ligaGruppen,
  ligaMannschaften,
  ligaQuellenAbrufe,
  ligaSpiele,
  ligaTabellenzeilen,
  ligaTeilnahmen,
} from "@/db/schema";
import { tagKey } from "@/lib/kalender";
import { normalisiereMannschaft } from "@/lib/nuliga/normalisierung";
import type { LigaDb, SyncErgebnis } from "@/lib/nuliga/sync";
import { teamIdAusNamen } from "./urls";
import { spielGeaendert, type SpielFelder } from "@/lib/nuliga/sync-hilfen";
import type { SpielStatus } from "@/lib/nuliga/types";
import { BUNDESLIGEN, type MatchStatus, type BundesLiga } from "../match";
import type { HoleSeite, QuellSpiel, QuellTabellenzeile, QuellTeam } from "./types";

// Synchronisation einer Spieltagsseiten-Quelle (ndr.de, 1./2. Handball-Bundesliga) -> liga_*-Tabellen. Je LIGA und Saison (nicht je Verein): die Tabelle
// enthält alle Teams, Spiele und Teilnahmen aber nur die der Teams, die über `liga_externe_identitaet` einem BESTEHENDEN Verein zugeordnet
// sind (nie ein automatisch neuer Verein). Idempotent und fehlertolerant: eine unlesbare Seite ändert nichts (nur der Abruf-Status in
// `liga_quelle_abruf`), vorhandene Daten werden nie gelöscht, nur weil eine Seite einmal ausfällt. Schonend: nur FÄLLIGE Spieltagsseiten
// werden geholt (siehe `rundeFaellig`), nicht alle 34 bei jedem Lauf. Unabhängig von nuLiga/handball.net.

// Der Sync ist für alle Spieltagsseiten-Quellen derselbe (derzeit nur ndr.de); das Profil legt fest, wie die Quelle heißt, wie ihre
// Seiten adressiert und gelesen werden. Gruppen, Abruf-Status und Team-Zuordnungen sind je `quelle` getrennt.
export type SyncProfil = {
  quelle: string; // liga_gruppe.quelle, liga_spiel.quelle, liga_externe_identitaet.quelle, liga_quelle_abruf.quelle
  verband: string; // liga_gruppe.verband
  spieltagPfad: (liga: BundesLiga, spieltag: number) => string;
  vollUrl: (pfad: string) => string;
  parse: (html: string, k: { liga: BundesLiga; saison: string; spieltag: number }) => { spiele: QuellSpiel[]; tabelle: QuellTabellenzeile[]; teams: QuellTeam[]; warnungen: string[] };
};

// zuordnung = Stand der Team-Zuordnungen beim Abruf: wird ein Team später zugeordnet, müssen bereits geholte Seiten erneut gelesen werden, damit seine
// Spiele nachgeladen werden (sonst fehlten sie bis zum nächsten Auffrischen).
export type RundenMeta = { spieltage?: string[]; erstes: string | null; letztes: string | null; begonnen: number; beendet: number; gesamt: number; zuordnung?: string };

const BEGONNEN: MatchStatus[] = ["finished", "live", "halftime", "interrupted"];

export function berechneRundenMeta(spiele: QuellSpiel[]): RundenMeta {
  const daten = spiele.map((s) => s.datum).filter((d): d is string => !!d).sort();
  return {
    spieltage: [...new Set(daten)],
    erstes: daten[0] ?? null,
    letztes: daten.at(-1) ?? null,
    begonnen: spiele.filter((s) => (s.status && BEGONNEN.includes(s.status)) || (s.homeScore !== null && s.status !== null)).length,
    beendet: spiele.filter((s) => s.status === "finished").length,
    gesamt: spiele.length,
  };
}

export function leseRundenMeta(roh: unknown): RundenMeta | null {
  if (typeof roh !== "object" || roh === null) return null;
  const m = roh as Record<string, unknown>;
  const zahl = (x: unknown) => (typeof x === "number" ? x : 0);
  return { spieltage: Array.isArray(m.spieltage) && m.spieltage.every(d => typeof d === "string") ? m.spieltage : undefined,
    erstes: typeof m.erstes === "string" ? m.erstes : null, letztes: typeof m.letztes === "string" ? m.letztes : null, begonnen: zahl(m.begonnen), beendet: zahl(m.beendet), gesamt: zahl(m.gesamt), zuordnung: typeof m.zuordnung === "string" ? m.zuordnung : "" };
}

const MIN = 60_000;
const STUNDE = 60 * MIN;
const TAG = 24 * STUNDE;

// Wann ist eine Spieltagsseite wieder fällig? "nie" = noch nie erfolgreich geholt (Erstimport, nach und nach); "heiss" = Spieltag steht an oder läuft
// (alle 10 Minuten); "offen" = noch nicht alle Spiele gespielt, z.B. Verlegungen weit voraus (alle 6 Stunden); "ruhig" = alles gespielt (alle 7 Tage).
export type FaelligGrund = "nie" | "voll" | "heiss" | "offen" | "ruhig";

export function rundeFaellig(a: { letzterErfolgAm: Date | null; meta: RundenMeta | null } | undefined, jetzt: Date, voll: boolean, zuordnung?: string): FaelligGrund | null {
  if (!a || !a.letzterErfolgAm) return "nie";
  if (zuordnung !== undefined && (a.meta?.zuordnung ?? "") !== zuordnung) return "nie"; // Zuordnung hat sich seit dem Abruf geändert
  if (voll) return "voll";
  const alter = jetzt.getTime() - a.letzterErfolgAm.getTime();
  const m = a.meta;
  if (!m || m.gesamt === 0) return alter >= 6 * STUNDE ? "offen" : null;
  const laeuft = m.begonnen > m.beendet;
  const von = m.erstes ? Date.parse(`${m.erstes}T00:00:00Z`) - 6 * STUNDE : null;
  const bis = (m.letztes ?? m.erstes) ? Date.parse(`${m.letztes ?? m.erstes}T00:00:00Z`) + 30 * STUNDE : null;
  // Nachholspiele erzeugen oft wochenlange Lücken innerhalb einer Runde.
  const nah = m.spieltage?.length ? m.spieltage.some(d => {
    const abstand = jetzt.getTime() - Date.parse(d + "T00:00:00Z");
    return abstand >= -6 * STUNDE && abstand <= 30 * STUNDE;
  }) : von !== null && bis !== null && jetzt.getTime() >= von && jetzt.getTime() <= bis;
  if (laeuft || (nah && m.beendet < m.gesamt)) return alter >= 10 * MIN ? "heiss" : null;
  if (m.beendet < m.gesamt) return alter >= 6 * STUNDE ? "offen" : null;
  return alter >= 7 * TAG ? "ruhig" : null;
}

const RANG: Record<FaelligGrund, number> = { heiss: 0, nie: 1, voll: 1, offen: 2, ruhig: 3 };

export type SpieltagSyncOptionen = {
  db: LigaDb;
  hole: HoleSeite;
  liga: BundesLiga;
  saison: string; // "2025/26"
  jetzt?: Date;
  frist?: number; // Zeitpunkt (ms), bis zu dem neue Seiten angefangen werden dürfen
  voll?: boolean; // alle Spieltagsseiten neu holen
  nurTabelle?: boolean; // nur die Tabellenseite (z.B. zum Auflisten der Teams vor der Zuordnung)
  maxSeiten?: number;
  profil: SyncProfil;
};

const excluded = (spalte: AnyPgColumn) => sql`excluded.${sql.identifier(spalte.name)}`;

export function ligaStatus(status: MatchStatus): SpielStatus {
  if (status === "finished") return "gespielt";
  if (status === "postponed") return "verlegt";
  if (status === "cancelled") return "abgesagt";
  return "geplant"; // geplant, läuft, Pause, unterbrochen: Zwischenstände zeigt die Anzeige nie als Ergebnis
}

export function quellSpielFelder(s: QuellSpiel): SpielFelder & { spieltag: number | null } {
  const status: MatchStatus = s.status ?? "scheduled";
  const hatStand = s.homeScore !== null && s.awayScore !== null;
  // Vor dem Anwurf ist ein "0:0" nur der Platzhalter — dann kein Ergebnis speichern.
  const mitStand = hatStand && status !== "scheduled" && status !== "postponed" && status !== "cancelled";
  return {
    datum: s.datum ?? "",
    uhrzeit: s.uhrzeit,
    beginn: s.startTime,
    urspruenglicherBeginn: null,
    halleName: s.venue,
    halleNummer: null,
    halleNuligaId: null,
    heimName: s.home.name,
    gastName: s.away.name,
    heimTeamtableId: s.home.externalId,
    gastTeamtableId: s.away.externalId,
    meetingId: null,
    // Verzeichnis der Spielseiten (ohne Domain): daraus entstehen Spielübersicht und Liveticker.
    berichtUrl: s.matchPfad,
    toreHeim: mitStand ? s.homeScore : null,
    toreGast: mitStand ? s.awayScore : null,
    halbzeitHeim: mitStand ? s.halftimeHomeScore : null,
    halbzeitGast: mitStand ? s.halftimeAwayScore : null,
    ergebnisBestaetigt: status === "finished",
    status: ligaStatus(status),
    spieltag: s.spieltag,
  };
}

// Mannschaft des Vereins zum Bundesliga-Team: die erste Männermannschaft. Hat der Verein unter diesem Schlüssel schon eine aktive Teilnahme einer
// anderen Quelle in derselben Saison, ist es vermutlich eine andere Mannschaft: getrennt führen ("… (1. HBL)") und melden, nie still vermischen.
async function sorgeFuerMannschaft(db: LigaDb, ligaVereinId: string, saison: string, ligaKurz: string, quelle: string, neu: () => void, warn: (t: string) => void) {
  const norm = normalisiereMannschaft("Männer");
  let schluessel = norm.schluessel;
  let slugBasis = norm.slug;
  let name = norm.anzeigename;
  const mit = await db.query.ligaMannschaften.findFirst({ where: and(eq(ligaMannschaften.ligaVereinId, ligaVereinId), eq(ligaMannschaften.schluessel, schluessel)) });
  if (mit) {
    const fremd = await db
      .select({ id: ligaTeilnahmen.id })
      .from(ligaTeilnahmen)
      .innerJoin(ligaGruppen, eq(ligaGruppen.id, ligaTeilnahmen.gruppeId))
      .where(and(eq(ligaTeilnahmen.mannschaftId, mit.id), eq(ligaTeilnahmen.aktiv, true), eq(ligaTeilnahmen.saison, saison), sql`${ligaGruppen.quelle} <> ${quelle}`))
      .limit(1);
    if (fremd.length > 0) {
      warn(`Bundesliga-Mannschaft kollidiert mit "${mit.name}" aus einer anderen Quelle – getrennt geführt (${ligaKurz})`);
      schluessel = `${schluessel}:${quelle}`;
      slugBasis = `${slugBasis}-${slugKurz(ligaKurz)}`;
      name = `${name} (${ligaKurz})`;
    }
  }
  const stammdaten = { name, kategorie: norm.kategorie, geschlecht: norm.geschlecht, altersklasse: norm.altersklasse, untergruppe: norm.untergruppe, nummer: norm.nummer, aktiv: true };
  const vorhanden =
    schluessel === norm.schluessel ? mit : await db.query.ligaMannschaften.findFirst({ where: and(eq(ligaMannschaften.ligaVereinId, ligaVereinId), eq(ligaMannschaften.schluessel, schluessel)) });
  if (vorhanden) {
    await db.update(ligaMannschaften).set({ aktiv: true }).where(eq(ligaMannschaften.id, vorhanden.id));
    return vorhanden;
  }
  let slug = slugBasis;
  for (let i = 2; await db.query.ligaMannschaften.findFirst({ where: and(eq(ligaMannschaften.ligaVereinId, ligaVereinId), eq(ligaMannschaften.slug, slug)) }); i++) slug = `${slugBasis}-${i}`;
  const [angelegt] = await db.insert(ligaMannschaften).values({ ligaVereinId, slug, schluessel, ...stammdaten }).returning();
  neu();
  return angelegt;
}
const slugKurz = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

type GeholteRunde = { runde: number; spiele: QuellSpiel[]; tabelle: QuellTabellenzeile[]; teams: QuellTeam[] };

export async function synchronisiereSpieltage(opt: SpieltagSyncOptionen): Promise<SyncErgebnis> {
  const { db, hole, liga, saison, jetzt = new Date(), voll = false, nurTabelle = false } = opt;
  const pf = opt.profil;
  const frist = opt.frist ?? Date.now() + 45_000;
  const maxSeiten = opt.maxSeiten ?? 40;
  const meta = BUNDESLIGEN[liga];
  let anfragen = 0;
  let neu = 0;
  let aktualisiert = 0;
  let problem = false;
  let unvollstaendig = false;
  const meldungen: string[] = [];
  const warn = (t: string) => meldungen.push(t);
  const fehlertext = (err: unknown) => (err instanceof Error ? err.message : String(err));
  const ergebnis = (status: SyncErgebnis["status"]): SyncErgebnis => ({ status, anfragen, neu, aktualisiert, meldungen, unvollstaendig });
  const schluessel = (r: number) => `${liga}:${saison}:md${r}`;

  // Gruppe (je Liga und Saison)
  const gruppenWerte = { quelle: pf.quelle, championship: meta.name, saison, ligaName: meta.name, geschlecht: "m", altersklasse: null, spielklasse: meta.kurz, gruppe: null, istMeldeliste: false };
  const gruppenKey = `${liga}:${saison}`;
  let gruppe = await db.query.ligaGruppen.findFirst({ where: and(eq(ligaGruppen.verband, pf.verband), eq(ligaGruppen.nuligaGroupId, gruppenKey)) });
  if (gruppe) await db.update(ligaGruppen).set(gruppenWerte).where(eq(ligaGruppen.id, gruppe.id));
  else {
    [gruppe] = await db.insert(ligaGruppen).values({ verband: pf.verband, nuligaGroupId: gruppenKey, ...gruppenWerte }).returning();
    neu++;
  }
  const gruppeId = gruppe.id;

  // Zuordnung Team -> bestehender Verein (nur diese bekommen Mannschaft, Teilnahme und Spiele)
  const identitaeten = await db.query.ligaExterneIdentitaeten.findMany({ where: eq(ligaExterneIdentitaeten.quelle, pf.quelle) });
  const vereinJeTeam = new Map(identitaeten.map((i) => [i.externeId, i.ligaVereinId]));
  const zuordnungsStand = [...vereinJeTeam.keys()].sort().join(",");

  // Abruf-Status aller Spieltagsseiten dieser Liga/Saison
  const abrufZeilen = await db.select().from(ligaQuellenAbrufe).where(and(eq(ligaQuellenAbrufe.quelle, pf.quelle), like(ligaQuellenAbrufe.schluessel, `${gruppenKey}:md%`)));
  const abrufe = new Map<number, { letzterErfolgAm: Date | null; meta: RundenMeta | null }>();
  for (const a of abrufZeilen) {
    const r = Number(a.schluessel.split(":md")[1]);
    if (r) abrufe.set(r, { letzterErfolgAm: a.letzterErfolgAm, meta: leseRundenMeta(a.meta) });
  }
  const metaJeRunde = new Map<number, RundenMeta>([...abrufe].filter(([, a]) => a.meta).map(([r, a]) => [r, a.meta!]));
  const hoechsteBegonnene = () => [...metaJeRunde].filter(([, m]) => m.begonnen > 0).map(([r]) => r).sort((a, b) => b - a)[0] ?? 1;

  const speichereAbruf = async (r: number, ok: boolean, fehler: string | null, m: RundenMeta | null) => {
    const jetztDb = new Date();
    const werte = { quelle: pf.quelle, schluessel: schluessel(r), letzterVersuchAm: jetztDb, status: ok ? "ok" : "fehler", letzterFehler: ok ? null : fehler, quellUrl: pf.vollUrl(pf.spieltagPfad(liga, r)) };
    await db
      .insert(ligaQuellenAbrufe)
      .values({ ...werte, letzterErfolgAm: ok ? jetztDb : null, meta: m })
      .onConflictDoUpdate({
        target: [ligaQuellenAbrufe.quelle, ligaQuellenAbrufe.schluessel],
        set: ok ? { ...werte, letzterErfolgAm: jetztDb, meta: m } : { ...werte }, // ein Fehler lässt letzten Erfolg und Kennzahlen unberührt
      });
  };

  // Welche Seiten sind fällig? (Erstimport nach und nach, dann nur heiße/offene/ruhige Spieltage)
  const alleRunden = Array.from({ length: meta.spieltage }, (_, i) => i + 1);
  let kandidaten: number[];
  if (nurTabelle) kandidaten = [hoechsteBegonnene()];
  else {
    kandidaten = alleRunden
      .map((r) => ({ r, grund: rundeFaellig(abrufe.get(r), jetzt, voll, zuordnungsStand) }))
      .filter((x): x is { r: number; grund: FaelligGrund } => x.grund !== null)
      // Gleicher Rang: die am längsten nicht geholte Seite zuerst (bei knappem Zeitbudget kommen so alle nacheinander dran)
      .sort((a, b) => RANG[a.grund] - RANG[b.grund] || (abrufe.get(a.r)?.letzterErfolgAm?.getTime() ?? 0) - (abrufe.get(b.r)?.letzterErfolgAm?.getTime() ?? 0) || a.r - b.r)
      .map((x) => x.r);
  }

  const bestand = await db.select({ id: ligaTabellenzeilen.nuligaTeamtableId })
    .from(ligaTabellenzeilen).where(eq(ligaTabellenzeilen.gruppeId, gruppeId));
  const geholt = new Map<number, GeholteRunde>();
  const ladeRunde = async (r: number): Promise<boolean> => {
    if (geholt.has(r)) return true;
    if (Date.now() > frist - 2_500 || anfragen >= maxSeiten) {
      unvollstaendig = true;
      return false;
    }
    try {
      anfragen++;
      const html = await hole(pf.spieltagPfad(liga, r));
      const p = pf.parse(html, { liga, saison, spieltag: r });
      // Kein fixes Soll für Nachholspiele oder den Saisonbeginn.
      const ids = new Set(p.tabelle.map(z => z.teamId));
      const vorher = abrufe.get(r);
      const luecke = (nurTabelle && !ids.size) ||
        (ids.size > 0 && bestand.some(z => !ids.has(z.id))) ||
        ids.size !== p.tabelle.length || p.spiele.length < (vorher?.meta?.gesamt ?? 0);
      const unsicher = luecke || p.warnungen.length > 0 || !p.spiele.length;
      if (luecke || (unsicher && (nurTabelle || vorher?.letzterErfolgAm))) {
        throw new Error(p.warnungen[0] ?? "Spieltag oder Tabelle unvollständig, bisheriger Stand erhalten");
      }
      if (unsicher) problem = true;
      const m = { ...berechneRundenMeta(p.spiele), zuordnung: zuordnungsStand };
      if (!unsicher) metaJeRunde.set(r, m);
      geholt.set(r, { runde: r, spiele: p.spiele, tabelle: unsicher ? [] : p.tabelle, teams: p.teams });
      for (const w of p.warnungen.slice(0, 3)) warn(`${meta.kurz} Spieltag ${r}: ${w}`);
      if (unsicher) await speichereAbruf(r, false, "Spieltag unvollständig, Stand möglicherweise veraltet", null);
      else if (!nurTabelle) await speichereAbruf(r, true, null, m);
      return true;
    } catch (err) {
      problem = true;
      warn(`${meta.kurz} Spieltag ${r}: ${fehlertext(err)}`);
      await speichereAbruf(r, false, fehlertext(err), null).catch(() => undefined);
      return false;
    }
  };
  for (const r of kandidaten) await ladeRunde(r);

  // Tabelle: die Seite des aktuellsten begonnenen Spieltags (nicht 34-mal importieren)
  const tabellenRunde = hoechsteBegonnene();
  let tabelle: QuellTabellenzeile[] | null = geholt.get(tabellenRunde)?.tabelle ?? null;
  if (!tabelle || tabelle.length === 0) {
    const frisch = gruppe.tabelleSynchronisiertAm !== null && jetzt.getTime() - gruppe.tabelleSynchronisiertAm.getTime() < 15 * MIN;
    if (!frisch && !geholt.has(tabellenRunde) && (await ladeRunde(tabellenRunde))) tabelle = geholt.get(tabellenRunde)?.tabelle ?? null;
  }
  if (tabelle && tabelle.length === 0) tabelle = null;

  if (geholt.size === 0) {
    if (!problem && kandidaten.length === 0) return ergebnis("erfolgreich"); // nichts fällig
    return ergebnis("fehler"); // alle fälligen Seiten fehlgeschlagen: nichts geändert
  }

  // Teams (aus allen gelesenen Seiten; die Tabellenseite liefert alle Teams der Liga)
  const teams = new Map<string, QuellTeam>();
  for (const g of geholt.values()) for (const t of g.teams) teams.set(t.externalId, { ...(teams.get(t.externalId) ?? t), ...t, logoUrl: t.logoUrl ?? teams.get(t.externalId)?.logoUrl ?? null });

  // Ältere Zuordnungen über den Namen ("name:<slug>") auf die stabile Team-ID der Quelle umstellen, sobald das Team mit ID gelesen wurde.
  // Der alte Schlüssel kann durch Zusatztexte der Tabelle verunreinigt sein (z.B. "name:champions-league-thw-kiel-thw"): dann zählt der
  // eindeutige Treffer, bei dem der saubere Teamname im alten Schlüssel steckt (der längste Name gewinnt; bei Gleichstand wird nichts umgestellt).
  const alteSchluessel = [...vereinJeTeam.keys()].filter((id) => id.startsWith("name:") && !teams.has(id));
  for (const alt of alteSchluessel) {
    const slug = alt.slice("name:".length);
    const treffer = [...teams.values()]
      .filter((t) => !vereinJeTeam.has(t.externalId) && !t.externalId.startsWith("name:"))
      .map((t) => ({ t, name: teamIdAusNamen(t.name).slice("name:".length) }))
      .filter((x) => x.name.length >= 4 && (slug === x.name || slug.startsWith(`${x.name}-`) || slug.endsWith(`-${x.name}`) || slug.includes(`-${x.name}-`)))
      .sort((a, b) => b.name.length - a.name.length);
    if (treffer.length === 0 || (treffer.length > 1 && treffer[0].name.length === treffer[1].name.length)) continue;
    const t = treffer[0].t;
    await db
      .update(ligaExterneIdentitaeten)
      .set({ externeId: t.externalId, name: t.name, aktualisiertAm: new Date() })
      .where(and(eq(ligaExterneIdentitaeten.quelle, pf.quelle), eq(ligaExterneIdentitaeten.externeId, alt)));
    vereinJeTeam.set(t.externalId, vereinJeTeam.get(alt)!);
    vereinJeTeam.delete(alt);
    warn(`Zuordnung von "${t.name}" auf die Team-ID ${t.externalId} umgestellt`);
  }

  // Tabelle speichern
  if (tabelle) {
    await db
      .insert(ligaTabellenzeilen)
      .values(tabelle.map((z) => ({ gruppeId, nuligaTeamtableId: z.teamId, name: z.name, rang: z.rang, spiele: z.spiele, siege: z.siege, unentschieden: z.unentschieden, niederlagen: z.niederlagen, torePlus: z.torePlus, toreMinus: z.toreMinus, punktePlus: z.punktePlus, punkteMinus: z.punkteMinus })))
      .onConflictDoUpdate({
        target: [ligaTabellenzeilen.gruppeId, ligaTabellenzeilen.nuligaTeamtableId],
        set: {
          name: excluded(ligaTabellenzeilen.name),
          rang: excluded(ligaTabellenzeilen.rang),
          spiele: excluded(ligaTabellenzeilen.spiele),
          siege: excluded(ligaTabellenzeilen.siege),
          unentschieden: excluded(ligaTabellenzeilen.unentschieden),
          niederlagen: excluded(ligaTabellenzeilen.niederlagen),
          torePlus: excluded(ligaTabellenzeilen.torePlus),
          toreMinus: excluded(ligaTabellenzeilen.toreMinus),
          punktePlus: excluded(ligaTabellenzeilen.punktePlus),
          punkteMinus: excluded(ligaTabellenzeilen.punkteMinus),
        },
      });
    await db.update(ligaGruppen).set({ tabelleSynchronisiertAm: new Date() }).where(eq(ligaGruppen.id, gruppeId));
  }

  const alleSpiele = [...geholt.values()].flatMap((g) => g.spiele);
  const bekannteTeams = new Set([...teams.keys(), ...alleSpiele.flatMap((s) => [s.home.externalId, s.away.externalId])]);
  const ohneVerein = [...teams.keys()].filter((id) => !vereinJeTeam.has(id));
  if (ohneVerein.length > 0) warn(`${meta.kurz}: ${ohneVerein.length} Team(s) keinem Verein zugeordnet (kein neuer Verein angelegt)`);
  const zugeordnet = [...vereinJeTeam.keys()].filter((id) => bekannteTeams.has(id));
  const nameVon = (id: string) => teams.get(id)?.name ?? tabelle?.find((z) => z.teamId === id)?.name ?? alleSpiele.map((s) => (s.home.externalId === id ? s.home.name : s.away.externalId === id ? s.away.name : null)).find(Boolean) ?? id;

  for (const teamId of zugeordnet) {
    const ligaVereinId = vereinJeTeam.get(teamId)!;
    const team = teams.get(teamId);
    const zeile = tabelle?.find((z) => z.teamId === teamId);
    const name = nameVon(teamId);
    try {
      if (team) {
        await db
          .update(ligaExterneIdentitaeten)
          .set({ externerCode: team.slug, name: team.name, ...(team.logoUrl ? { logoUrl: team.logoUrl } : {}), aktualisiertAm: new Date() })
          .where(and(eq(ligaExterneIdentitaeten.quelle, pf.quelle), eq(ligaExterneIdentitaeten.externeId, teamId)));
      }
      const mannschaft = await sorgeFuerMannschaft(db, ligaVereinId, saison, meta.kurz, pf.quelle, () => neu++, warn);
      const vorher = await db.query.ligaTeilnahmen.findFirst({ where: and(eq(ligaTeilnahmen.mannschaftId, mannschaft.id), eq(ligaTeilnahmen.gruppeId, gruppeId)) });
      const werte = {
        saison,
        nuligaTeamtableId: teamId,
        nuligaName: name,
        rang: zeile?.rang ?? vorher?.rang ?? null,
        punktePlus: zeile?.punktePlus ?? vorher?.punktePlus ?? null,
        punkteMinus: zeile?.punkteMinus ?? vorher?.punkteMinus ?? null,
        aktiv: true,
        synchronisiertAm: new Date(),
      };
      if (vorher) await db.update(ligaTeilnahmen).set(werte).where(eq(ligaTeilnahmen.id, vorher.id));
      else {
        await db.insert(ligaTeilnahmen).values({ mannschaftId: mannschaft.id, gruppeId, ...werte });
        neu++;
      }
    } catch (err) {
      warn(`Team ${name}: ${fehlertext(err)}`);
    }
  }

  // Spiele der zugeordneten Teams (Schlüssel: Gruppe + Spiel-Schlüssel als spielcode)
  const meine = new Set(zugeordnet);
  const gueltig = alleSpiele.filter((s) => s.datum);
  const eigene = gueltig.filter((s) => meine.has(s.home.externalId) || meine.has(s.away.externalId));
  const status = () => ergebnis(problem || meldungen.some((m) => m.startsWith("Team ")) ? "teilweise" : "erfolgreich");
  if (eigene.length === 0) {
    if (zugeordnet.length > 0) warn(`${meta.kurz}: keine Spiele der zugeordneten Teams auf den geholten Seiten`);
    return status();
  }
  const codes = eigene.map((s) => s.externalMatchId);
  const bestehende = await db.query.ligaSpiele.findMany({ where: and(eq(ligaSpiele.gruppeId, gruppeId), inArray(ligaSpiele.spielcode, codes)) });
  const nachCode = new Map(bestehende.map((b) => [b.spielcode, b]));
  const zuSchreiben: (typeof ligaSpiele.$inferInsert)[] = [];
  for (const s of eigene) {
    const felder = quellSpielFelder(s);
    const alt = nachCode.get(s.externalMatchId);
    const { spieltag, ...ohneSpieltag } = felder;
    if (alt && !spielGeaendert({ ...alt } as SpielFelder, ohneSpieltag) && alt.spieltag === spieltag) continue;
    zuSchreiben.push({ gruppeId, spielcode: s.externalMatchId, quelle: pf.quelle, externeId: s.externalMatchId, ...felder });
    if (alt) aktualisiert++;
    else neu++;
  }
  if (zuSchreiben.length > 0) {
    const spalten = Object.keys(zuSchreiben[0]).filter((c) => c !== "gruppeId" && c !== "spielcode") as (keyof typeof ligaSpiele.$inferInsert)[];
    await db
      .insert(ligaSpiele)
      .values(zuSchreiben)
      .onConflictDoUpdate({
        target: [ligaSpiele.gruppeId, ligaSpiele.spielcode],
        set: { ...Object.fromEntries(spalten.map((c) => [c, excluded(ligaSpiele[c as keyof typeof ligaSpiele] as never)])), synchronisiertAm: new Date() },
      });
  }
  // Künftige Spiele der zugeordneten Teams aus den JETZT gelesenen Spieltagen, die die Quelle dort nicht mehr führt, entfernen (andere Spieltage
  // und ein ausgefallener Abruf lassen die vorhandenen Daten unberührt).
  const gelesenRunden = [...geholt.keys()];
  const alleCodes = gueltig.map((s) => s.externalMatchId);
  await bereinigeSpielplan(db, and(
    eq(ligaSpiele.gruppeId, gruppeId), eq(ligaSpiele.quelle, pf.quelle),
    inArray(ligaSpiele.spieltag, gelesenRunden), gte(ligaSpiele.datum, tagKey(jetzt)),
    or(inArray(ligaSpiele.heimTeamtableId, [...meine]), inArray(ligaSpiele.gastTeamtableId, [...meine]))
  ), notInArray(ligaSpiele.spielcode, alleCodes),
  !problem && !unvollstaendig && alleSpiele.length === new Set(alleCodes).size, warn);
  return status();
}
