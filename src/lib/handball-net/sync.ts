import { isDeepStrictEqual } from "node:util";
import { bereinigeSpielplan } from "../spielplan-schutz";
import { and, eq, gte, inArray, isNotNull, lte, notInArray, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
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
import { saisonLabel as saisonLabelFuerDatum } from "@/lib/saison";
import type { LigaDb, SyncErgebnis } from "@/lib/nuliga/sync";
import { mitHarterFrist, spielGeaendert, type SpielFelder } from "@/lib/nuliga/sync-hilfen";
import type { HoleJson } from "./client";
import { dringendeTeamIds } from "./team-dringlichkeit";
import {
  berechneTabelle,
  parseOffizielleTabelle,
  normalisiereHnetTeam,
  parsePhasen,
  parseSaisons,
  parseSpiele,
  parseTeam,
  passtZumHnetFilter,
  schoenerTeamname,
  teamUebernehmen,
  type HnetPhase,
  type HnetSaison,
  type HnetSpiel,
  type HnetTeam,
} from "./modell";

// Synchronisation handball.net -> Handballerpate-DB (zweite Datenquelle neben
// nuLiga, siehe lib/nuliga/sync.ts). Gleiche Prinzipien: idempotent, nur
// geänderte Zeilen werden geschrieben, fehlertolerant (eine fehlgeschlagene
// Mannschaft/Phase bricht den Lauf nicht ab, bei leerer Antwort wird nichts
// gelöscht) und unabhängig von nuLiga (ein Ausfall einer Quelle betrifft die
// andere nicht). Einstieg ist die handball.net-Vereins-ID; optional manuell
// hinterlegte Team-IDs ergänzen die Teamliste.

export type HandballNetSyncOptionen = {
  db: LigaDb;
  holeJson: HoleJson;
  jetzt?: Date;
  frist?: number;
};

const VERBAND = "DHB";
const QUELLE = "handball_net";
const FRISCH_MS = 30 * 60 * 1000;
const SEITENGROESSE = 100;
const MAX_SEITEN = 15;

// Wert der neuen Zeile in einem INSERT … ON CONFLICT DO UPDATE (Mehrzeilen-Upsert).
const excluded = (spalte: AnyPgColumn) => sql`excluded.${sql.identifier(spalte.name)}`;

type Roh = Record<string, unknown>;
const alsObj = (x: unknown): Roh | null =>
  typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Roh) : null;

// Seitenweise Abruf einer paginierten Liste ({ data: [...], pagination }).
export async function holeAlleSeiten(holeJson: HoleJson, pfad: string): Promise<unknown[]> {
  const alle: unknown[] = [];
  let letzte = 1;
  const gesehen = new Map<string, unknown>();
  for (let seite = 1; seite <= Math.min(letzte, MAX_SEITEN); seite++) {
    const antwort = alsObj(
      await holeJson(`${pfad}${pfad.includes("?") ? "&" : "?"}per_page=${SEITENGROESSE}&page=${seite}`)
    );
    if (!antwort || !Array.isArray(antwort.data)) {
      throw new Error("Unerwartetes Antwortformat (kein data-Array)");
    }
    const meta = alsObj(antwort.pagination);
    const endseite = Number(meta?.last_page ?? 1);
    if (antwort.success === false || !Number.isSafeInteger(endseite) || endseite < 1 ||
        endseite > MAX_SEITEN || (seite > 1 && endseite !== letzte) ||
        (meta?.current_page != null && Number(meta.current_page) !== seite) ||
        (meta?.last_page == null && antwort.data.length >= SEITENGROESSE) ||
        (endseite > 1 && !antwort.data.length)) {
      throw new Error("handball.net: Seitenfolge unvollständig");
    }
    letzte = endseite;
    const vorher = alle.length;
    for (const datensatz of antwort.data) {
      const id = alsObj(datensatz)?.id;
      if (typeof id === "number" || (typeof id === "string" && id.trim())) {
        const key = String(id);
        if (gesehen.has(key)) {
          if (!isDeepStrictEqual(gesehen.get(key), datensatz)) {
            throw new Error("handball.net: widersprüchliche Datensätze");
          }
          continue;
        }
        gesehen.set(key, datensatz);
      }
      alle.push(datensatz);
    }
    if (seite > 1 && vorher === alle.length) throw new Error("handball.net: wiederholte Seite");
  }
  return alle;
}

function datenArray(antwort: unknown): unknown[] {
  if (Array.isArray(antwort)) return antwort;
  const d = alsObj(antwort)?.data;
  return Array.isArray(d) ? d : [];
}

// Nur der auf der Website belegte Listen-Endpunkt; keine geratenen Fallbacks.
export async function holeTeamsDesVereins(
  holeJson: HoleJson,
  clubId: string,
  saisonId: string | null
): Promise<{ teams: HnetTeam[] | null; fehler: string[] }> {
  const season = saisonId ? `season_id=${encodeURIComponent(saisonId)}` : "";
  const pfad = `/api/new/teams?club_id=${encodeURIComponent(clubId)}${season ? `&${season}` : ""}`;
  const fehler: string[] = [];
  try {
    const liste = await holeAlleSeiten(holeJson, pfad);
    const treffer = liste.map(parseTeam).filter((t): t is HnetTeam => t !== null && (t.clubId === null || t.clubId === clubId));
    if (treffer.length > 0) return { teams: treffer, fehler };
    fehler.push(`${pfad.split("?")[0]}: keine lesbaren Teams`);
  } catch (err) {
    fehler.push(`${pfad.split("?")[0]}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { teams: null, fehler };
}

async function ermittleTeamIds(
  holeJson: HoleJson,
  clubId: string | null,
  manuell: string[],
  saisonId: string | null,
  meldung: (t: string) => void
): Promise<string[]> {
  const ids = new Set(manuell);
  if (clubId) {
    const { teams, fehler } = await holeTeamsDesVereins(holeJson, clubId, saisonId);
    if (teams) {
      teams.forEach((t) => ids.add(t.id));
    } else if (manuell.length === 0) {
      meldung(
        `handball.net: Teamliste zu Verein ${clubId} nicht abrufbar (${fehler.join("; ")}) – ` +
          `bitte Team-IDs manuell hinterlegen`
      );
    }
  }
  return [...ids];
}

export function waehleSaison(saisons: HnetSaison[], jetzt: Date): HnetSaison | null {
  if (saisons.length === 0) return null;
  const heute = tagKey(jetzt);
  return (
    saisons.find((s) => s.start <= heute && heute <= s.ende) ??
    [...saisons].sort((a, b) => a.start.localeCompare(b.start)).at(-1)!
  );
}

function spielFelder(s: HnetSpiel, teamId: string): SpielFelder {
  void teamId;
  return {
    datum: s.datum,
    uhrzeit: s.uhrzeit,
    beginn: s.beginn,
    urspruenglicherBeginn: null,
    halleName: s.halle?.name ?? null,
    halleNummer: null,
    halleNuligaId: s.halle?.id ?? null,
    heimName: schoenerTeamname(s.heim.name, s.heim.clubName),
    gastName: schoenerTeamname(s.gast.name, s.gast.clubName),
    heimTeamtableId: s.heim.id,
    gastTeamtableId: s.gast.id,
    meetingId: null,
    // Bekannte Limitierung: handball.net hat keine stabilen Spielbericht-URLs
    // (Angular-SPA, /spiele/{code} liefert 404). Siehe match-provider.ts.
    berichtUrl: null,
    toreHeim: s.toreHeim,
    toreGast: s.toreGast,
    halbzeitHeim: null,
    halbzeitGast: null,
    ergebnisBestaetigt: s.beendet,
    status: s.status,
  };
}

// Hat der Verein eine handball.net-Quelle (Vereins-ID, Team-IDs oder eine
// handball.net-Zusatzquelle)? Entscheidet, ob der Sync läuft.
export async function hatHandballNetQuelle(
  db: LigaDb,
  verein: { id: string; handballNetClubId: string | null; handballNetTeamIds: string | null }
): Promise<boolean> {
  if (verein.handballNetClubId || verein.handballNetTeamIds) return true;
  const zusatz = await db.query.ligaVereinZusatzquellen.findFirst({
    where: and(
      eq(ligaVereinZusatzquellen.ligaVereinId, verein.id),
      isNotNull(ligaVereinZusatzquellen.handballNetClubId)
    ),
    columns: { id: true },
  });
  return !!zusatz;
}

export async function synchronisiereHandballNet(
  ligaVereinId: string,
  { db, holeJson, jetzt = new Date(), frist }: HandballNetSyncOptionen
): Promise<SyncErgebnis> {
  const start = Date.now();
  let anfragen = 0;
  let neu = 0;
  let aktualisiert = 0;
  let hatFehler = false;
  let unvollstaendig = false;
  const meldungen: string[] = [];
  const warn = (t: string) => meldungen.push(t);
  const fehler = (t: string) => {
    hatFehler = true;
    meldungen.push(t);
  };
  const hole: HoleJson = async (pfad) => {
    anfragen++;
    return mitHarterFrist(frist, () => holeJson(pfad), () => {
      unvollstaendig = true;
    });
  };
  const fristAbgelaufen = () => {
    if (frist !== undefined && Date.now() > frist) {
      if (!unvollstaendig) warn("handball.net: Zeitlimit erreicht – Rest wird beim nächsten Lauf geladen");
      unvollstaendig = true;
      return true;
    }
    return false;
  };

  const verein = await db.query.ligaVereine.findFirst({ where: eq(ligaVereine.id, ligaVereinId) });
  if (!verein) throw new Error("Liga-Verein nicht gefunden");

  const protokoll = async (fatal: boolean): Promise<SyncErgebnis> => {
    const status: SyncErgebnis["status"] = fatal ? "fehler" : hatFehler || unvollstaendig ? "teilweise" : "erfolgreich";
    await db.insert(ligaSyncLaeufe).values({
      ligaVereinId,
      art: "handball_net",
      dauerMs: Date.now() - start,
      anfragen,
      neu,
      aktualisiert,
      status,
      meldungen: meldungen.slice(0, 50),
    });
    if (status === "erfolgreich") {
      await db
        .update(ligaVereine)
        .set({ handballNetSynchronisiertAm: jetzt })
        .where(eq(ligaVereine.id, ligaVereinId));
    }
    return { status, anfragen, neu, aktualisiert, meldungen, unvollstaendig };
  };

  const manuellEigene = (verein.handballNetTeamIds ?? "")
    .split(/[\s,;]+/)
    .filter((x) => /^\d+$/.test(x));
  const zusatzHnet = (
    await db.query.ligaVereinZusatzquellen.findMany({
      where: and(
        eq(ligaVereinZusatzquellen.ligaVereinId, ligaVereinId),
        isNotNull(ligaVereinZusatzquellen.handballNetClubId)
      ),
    })
  ).flatMap((z) => (z.handballNetClubId ? [{ ...z, handballNetClubId: z.handballNetClubId }] : []));
  if (!verein.handballNetClubId && manuellEigene.length === 0 && zusatzHnet.length === 0) {
    fehler("handball.net: weder Vereins-ID noch Team-IDs hinterlegt");
    return protokoll(true);
  }

  // Saison (Datumsfenster der Spielabfragen und Saison-Label)
  let saison: HnetSaison | null = null;
  try {
    saison = waehleSaison(parseSaisons(alsObj(await hole("/api/new/seasons"))?.data), jetzt);
  } catch (err) {
    warn(`handball.net: Saisonliste: ${err instanceof Error ? err.message : String(err)}`);
  }
  const label = saison?.label ?? saisonLabelFuerDatum(jetzt);
  const von = saison?.start ?? `${jetzt.getMonth() >= 6 ? jetzt.getFullYear() : jetzt.getFullYear() - 1}-07-01`;
  const bis = saison?.ende ?? `${Number(von.slice(0, 4)) + 1}-06-30`;

  // Zusatzquellen (Partnerverein + Filter): nur passende Teams, die immer
  // übernommen werden, auch wenn sie zu einem anderen Verein gehören.
  const zusatzIds = new Set<string>();
  for (const z of zusatzHnet) {
    if (fristAbgelaufen()) break;
    const name = z.bezeichnung || z.handballNetClubId;
    const { teams, fehler: f } = await holeTeamsDesVereins(hole, z.handballNetClubId, saison?.id ?? null);
    if (!teams) {
      fehler(`Zusatzquelle ${name}: Teamliste nicht abrufbar (${f.join("; ")})`);
      continue;
    }
    const gewaehlt = teams.filter((t) => passtZumHnetFilter(t, z));
    gewaehlt.forEach((t) => zusatzIds.add(t.id));
    warn(
      `Zusatzquelle ${name}: ${gewaehlt.length} Team(s) übernommen` +
        (gewaehlt.length
          ? ` (${gewaehlt.map((t) => t.name).join(", ")})`
          : ` – Filter prüfen (${teams.length} Teams im Verein, z.B. ${teams.slice(0, 4).map((t) => t.name).join(", ")})`)
    );
  }
  const manuell = [...manuellEigene, ...zusatzIds];

  const teamIds = await ermittleTeamIds(hole, verein.handballNetClubId, manuell, saison?.id ?? null, (t) =>
    fehler(t)
  );
  if (teamIds.length === 0) return protokoll(true);

  // Bestehende Teilnahmen (Frische/Reihenfolge)
  const bekannte = await db
    .select({ t: ligaTeilnahmen })
    .from(ligaTeilnahmen)
    .innerJoin(ligaMannschaften, eq(ligaMannschaften.id, ligaTeilnahmen.mannschaftId))
    .innerJoin(ligaGruppen, eq(ligaGruppen.id, ligaTeilnahmen.gruppeId))
    .where(and(eq(ligaMannschaften.ligaVereinId, ligaVereinId), eq(ligaGruppen.quelle, QUELLE)));
  const letzterSync = (teamId: string) => {
    const zeiten = bekannte
      .filter((b) => b.t.nuligaTeamtableId === teamId)
      .map((b) => b.t.spieleSynchronisiertAm?.getTime() ?? 0);
    return zeiten.length ? Math.min(...zeiten) : 0;
  };
  // Mannschaften mit Spiel heute oder gespieltem Spiel ohne Ergebnis zuerst, dann die am längsten nicht geladene: bei knapper Zeit
  // (große Vereine schaffen nicht alle Mannschaften in einem Lauf) sind die aktuellen Ergebnisse sicher dran.
  const gruppenIds = [...new Set(bekannte.map((b) => b.t.gruppeId))];
  const heute = tagKey(jetzt);
  const jungeSpiele = gruppenIds.length
    ? await db
        .select({
          heimTeamId: ligaSpiele.heimTeamtableId,
          gastTeamId: ligaSpiele.gastTeamtableId,
          datum: ligaSpiele.datum,
          status: ligaSpiele.status,
          toreHeim: ligaSpiele.toreHeim,
        })
        .from(ligaSpiele)
        .where(
          and(
            inArray(ligaSpiele.gruppeId, gruppenIds),
            eq(ligaSpiele.quelle, QUELLE),
            gte(ligaSpiele.datum, tagKey(new Date(jetzt.getTime() - 7 * 24 * 60 * 60 * 1000))),
            lte(ligaSpiele.datum, heute)
          )
        )
    : [];
  const dringend = dringendeTeamIds(jungeSpiele, heute);
  teamIds.sort(
    (a, b) => Number(dringend.has(b)) - Number(dringend.has(a)) || letzterSync(a) - letzterSync(b)
  );

  const tabellenDieserLauf = new Set<string>(); // Phasen, deren Tabelle schon geladen wurde
  const gesehen: string[] = [];
  const gesehenTeams = new Set<string>();
  let ohneWettbewerb = 0;

  for (const teamId of teamIds) {
    gesehenTeams.add(teamId);
    if (jetzt.getTime() - letzterSync(teamId) < FRISCH_MS && letzterSync(teamId) > 0) {
      for (const b of bekannte) if (b.t.nuligaTeamtableId === teamId) gesehen.push(b.t.id);
      continue;
    }
    if (fristAbgelaufen()) break;
    try {
      const team = parseTeam(alsObj(await hole(`/api/new/teams/${encodeURIComponent(teamId)}`))?.data);
      if (!team) throw new Error("Team nicht lesbar");
      if (!teamUebernehmen(team.clubId, verein.handballNetClubId, manuell, teamId)) {
        warn(`Team ${teamId} (${team.name}) gehört zu Verein ${team.clubId}, übersprungen`);
        continue;
      }
      const wettbewerbe = parsePhasen(
        datenArray(
          await hole(
            `/api/new/teams/${encodeURIComponent(teamId)}/competitions` +
              (saison ? `?season_id=${encodeURIComponent(saison.id)}` : "")
          )
        )
      );
      if (wettbewerbe.length === 0) {
        // Z.B. Mannschaften, die nur in nuLiga (Landesverband) spielen, aber
        // bei handball.net geführt werden — kein Fehler, nur eine Sammelmeldung.
        ohneWettbewerb++;
        continue;
      }

      const norm = normalisiereHnetTeam(team);
      const mannschaft = await sorgeFuerMannschaft(db, ligaVereinId, team, norm, label, () => neu++, warn);

      for (const phase of wettbewerbe) {
        if (fristAbgelaufen()) break;
        const ergebnis = await verarbeitePhase({
          db,
          hole,
          verein: { id: ligaVereinId },
          team,
          mannschaftId: mannschaft.id,
          phase,
          label,
          von,
          bis,
          jetzt,
          tabellenDieserLauf,
          zaehler: {
            neu: () => neu++,
            aktualisiert: () => aktualisiert++,
          },
          warn,
        });
        if (ergebnis) gesehen.push(ergebnis);
      }
    } catch (err) {
      fehler(`Team ${teamId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (ohneWettbewerb > 0) {
    warn(`handball.net: ${ohneWettbewerb} Mannschaft(en) ohne DHB-Wettbewerb in Saison ${label} übersprungen (spielen im Landesverband)`);
  }

  // Teilnahmen von Teams, die nicht mehr aufgeführt sind, deaktivieren (nie
  // löschen). Nur bei vollständigem Lauf mit erfolgreicher Teamliste.
  if (!unvollstaendig && !hatFehler && verein.handballNetClubId) {
    const veraltet = bekannte.filter(
      (b) => b.t.nuligaTeamtableId && !gesehenTeams.has(b.t.nuligaTeamtableId) && b.t.aktiv
    );
    if (veraltet.length > 0) {
      await db
        .update(ligaTeilnahmen)
        .set({ aktiv: false })
        .where(inArray(ligaTeilnahmen.id, veraltet.map((b) => b.t.id)));
      await aktualisiereMannschaftAktiv(db, ligaVereinId);
    }
  }

  return protokoll(false);
}

type Norm = ReturnType<typeof normalisiereHnetTeam>;

// Mannschaft des Vereins zum Team finden/anlegen. Gleicher Schlüssel =
// dieselbe Mannschaft. Hat die Mannschaft mit diesem Schlüssel aber bereits
// eine aktive nuLiga-Teilnahme in derselben Saison, ist das mit hoher
// Wahrscheinlichkeit eine ANDERE Mannschaft desselben Vereins (z.B. zweite
// Mannschaft in der 3. Liga neben einer Bezirksliga-Mannschaft gleichen
// Namens): sie wird getrennt geführt und gemeldet, nicht still vermischt.
async function sorgeFuerMannschaft(
  db: LigaDb,
  ligaVereinId: string,
  team: HnetTeam,
  norm: Norm,
  saison: string,
  neuZaehlen: () => void,
  warn: (t: string) => void
) {
  let schluessel = norm.schluessel;
  let slugBasis = norm.slug;
  let name = norm.anzeigename;
  const mit = await db.query.ligaMannschaften.findFirst({
    where: and(eq(ligaMannschaften.ligaVereinId, ligaVereinId), eq(ligaMannschaften.schluessel, schluessel)),
  });
  if (mit) {
    const fremd = await db
      .select({ id: ligaTeilnahmen.id })
      .from(ligaTeilnahmen)
      .innerJoin(ligaGruppen, eq(ligaGruppen.id, ligaTeilnahmen.gruppeId))
      .where(
        and(
          eq(ligaTeilnahmen.mannschaftId, mit.id),
          eq(ligaTeilnahmen.aktiv, true),
          eq(ligaTeilnahmen.saison, saison),
          eq(ligaGruppen.quelle, "nuliga")
        )
      )
      .limit(1);
    if (fremd.length > 0) {
      warn(
        `"${team.name}" (handball.net) kollidiert mit Mannschaft "${mit.name}" aus nuLiga – getrennt geführt (DHB)`
      );
      schluessel = `${schluessel}:dhb`;
      slugBasis = `${slugBasis}-dhb`;
      name = `${name} (DHB)`;
    }
  }
  const stammdaten = {
    name,
    kategorie: norm.kategorie,
    geschlecht: norm.geschlecht,
    altersklasse: norm.altersklasse,
    untergruppe: norm.untergruppe,
    nummer: norm.nummer,
    aktiv: true,
  };
  const vorhanden =
    schluessel === norm.schluessel
      ? mit
      : await db.query.ligaMannschaften.findFirst({
          where: and(eq(ligaMannschaften.ligaVereinId, ligaVereinId), eq(ligaMannschaften.schluessel, schluessel)),
        });
  if (vorhanden) {
    await db.update(ligaMannschaften).set(stammdaten).where(eq(ligaMannschaften.id, vorhanden.id));
    return vorhanden;
  }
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
  const [angelegt] = await db
    .insert(ligaMannschaften)
    .values({ ligaVereinId, slug, schluessel, ...stammdaten })
    .returning();
  neuZaehlen();
  return angelegt;
}

async function aktualisiereMannschaftAktiv(db: LigaDb, ligaVereinId: string) {
  const alle = await db.query.ligaMannschaften.findMany({
    where: eq(ligaMannschaften.ligaVereinId, ligaVereinId),
    columns: { id: true },
  });
  const ids = alle.map((m) => m.id);
  if (ids.length === 0) return;
  const aktive = await db
    .selectDistinct({ id: ligaTeilnahmen.mannschaftId })
    .from(ligaTeilnahmen)
    .where(and(inArray(ligaTeilnahmen.mannschaftId, ids), eq(ligaTeilnahmen.aktiv, true)));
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

type PhaseKontext = {
  db: LigaDb;
  hole: HoleJson;
  verein: { id: string };
  team: HnetTeam;
  mannschaftId: string;
  phase: HnetPhase;
  label: string;
  von: string;
  bis: string;
  jetzt: Date;
  tabellenDieserLauf: Set<string>;
  zaehler: { neu: () => void; aktualisiert: () => void };
  warn: (t: string) => void;
};

// Eine Phase (Wettbewerb/Staffel) eines Teams: Gruppe, Teilnahme, Spiele,
// Tabelle. Gibt die ID der Teilnahme zurück.
async function verarbeitePhase(k: PhaseKontext): Promise<string | null> {
  const { db, hole, team, phase, label, von, bis, jetzt, warn } = k;
  const ligaName = phase.name ? `${phase.competitionName} - ${phase.name}` : phase.competitionName;
  const gruppenWerte = {
    quelle: QUELLE,
    championship: phase.competitionName,
    saison: label,
    ligaName,
    geschlecht: team.gender,
    altersklasse: normalisiereHnetTeam(team).altersklasse,
    spielklasse: phase.competitionName,
    gruppe: phase.name || null,
    istMeldeliste: false,
  };
  let gruppe = await db.query.ligaGruppen.findFirst({
    where: and(eq(ligaGruppen.verband, VERBAND), eq(ligaGruppen.nuligaGroupId, phase.id)),
  });
  if (gruppe) {
    await db.update(ligaGruppen).set(gruppenWerte).where(eq(ligaGruppen.id, gruppe.id));
  } else {
    [gruppe] = await db
      .insert(ligaGruppen)
      .values({ verband: VERBAND, nuligaGroupId: phase.id, ...gruppenWerte })
      .returning();
    k.zaehler.neu();
  }

  // Spiele des Teams in der Phase
  const spielPfad =
    `/api/new/matches?team_id=${encodeURIComponent(team.id)}&phase_id=${encodeURIComponent(phase.id)}` +
    `&date_from=${von}&date_to=${bis}`;
  const rohspiele = await holeAlleSeiten(hole, spielPfad);
  const spiele = parseSpiele(rohspiele).filter(
    (s) => s.heim.id === team.id || s.gast.id === team.id
  );

  // Tabelle der Phase aus allen Spielen der Phase (einmal je Lauf und Phase)
  let tabelle = null as ReturnType<typeof berechneTabelle> | null;
  const tabelleFrisch =
    gruppe.tabelleSynchronisiertAm !== null &&
    jetzt.getTime() - gruppe.tabelleSynchronisiertAm.getTime() < FRISCH_MS;
  if (phase.hatTabelle && !k.tabellenDieserLauf.has(phase.id) && !tabelleFrisch) {
    k.tabellenDieserLauf.add(phase.id);
    try {
      // Erst die offizielle Tabelle (inkl. direktem Vergleich), sonst berechnen.
      try {
        tabelle = parseOffizielleTabelle(
          await hole(`/api/new/standings?phase_id=${encodeURIComponent(phase.id)}`)
        );
      } catch {
        tabelle = null;
      }
      if (!tabelle) {
        const alle = parseSpiele(
          await holeAlleSeiten(hole, `/api/new/matches?phase_id=${encodeURIComponent(phase.id)}&date_from=${von}&date_to=${bis}`)
        );
        if (alle.length === 0) {
          warn(`${ligaName}: keine Phasenspiele für die Tabelle gefunden`);
        } else {
          tabelle = berechneTabelle(alle);
          warn(`${ligaName}: Tabelle aus Spielergebnissen berechnet (ohne direkten Vergleich)`);
        }
      }
    } catch (err) {
      warn(`${ligaName}: Tabelle nicht berechenbar (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  if (tabelle && tabelle.length > 0) {
    // Eine Anweisung statt einer je Zeile: jede Datenbankabfrage kostet Laufzeit (Funktion und
    // Datenbank liegen nicht im selben Rechenzentrum), der Lauf hat nur ein knappes Zeitlimit.
    await db
      .insert(ligaTabellenzeilen)
      .values(
        [...new Map(tabelle.map((z) => [z.teamId, z])).values()].map((z) => ({
          gruppeId: gruppe.id,
          nuligaTeamtableId: z.teamId,
          name: z.name,
          rang: z.rang,
          spiele: z.spiele,
          siege: z.siege,
          unentschieden: z.unentschieden,
          niederlagen: z.niederlagen,
          torePlus: z.torePlus,
          toreMinus: z.toreMinus,
          punktePlus: z.punktePlus,
          punkteMinus: z.punkteMinus,
        }))
      )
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
    await db.delete(ligaTabellenzeilen).where(
      and(
        eq(ligaTabellenzeilen.gruppeId, gruppe.id),
        notInArray(ligaTabellenzeilen.nuligaTeamtableId, tabelle.map((z) => z.teamId))
      )
    );
    await db.update(ligaGruppen).set({ tabelleSynchronisiertAm: jetzt }).where(eq(ligaGruppen.id, gruppe.id));
  }
  const eigeneZeile = tabelle?.find((z) => z.teamId === team.id);

  // Teilnahme
  const vorher = await db.query.ligaTeilnahmen.findFirst({
    where: and(eq(ligaTeilnahmen.mannschaftId, k.mannschaftId), eq(ligaTeilnahmen.gruppeId, gruppe.id)),
  });
  const teilnahmeWerte = {
    saison: label,
    nuligaTeamtableId: team.id,
    nuligaName: team.name,
    rang: eigeneZeile?.rang ?? vorher?.rang ?? null,
    punktePlus: eigeneZeile?.punktePlus ?? vorher?.punktePlus ?? null,
    punkteMinus: eigeneZeile?.punkteMinus ?? vorher?.punkteMinus ?? null,
    aktiv: true,
    synchronisiertAm: jetzt,
  };
  let teilnahmeId: string;
  if (vorher) {
    await db.update(ligaTeilnahmen).set(teilnahmeWerte).where(eq(ligaTeilnahmen.id, vorher.id));
    teilnahmeId = vorher.id;
  } else {
    const [angelegt] = await db
      .insert(ligaTeilnahmen)
      .values({ mannschaftId: k.mannschaftId, gruppeId: gruppe.id, ...teilnahmeWerte })
      .returning({ id: ligaTeilnahmen.id });
    teilnahmeId = angelegt.id;
    k.zaehler.neu();
  }

  if (spiele.length === 0) {
    warn(`${team.name} (${ligaName}): Spielplan enthält keine Spiele`);
    return teilnahmeId;
  }

  // Spiele upserten (Schlüssel: Gruppe + offizielle Spielnummer, sonst API-ID)
  const mitCode = spiele.map((s) => ({ s, code: s.code ?? `id:${s.id}` }));
  const codes = mitCode.map((x) => x.code);
  const bestehende = await db.query.ligaSpiele.findMany({
    where: and(eq(ligaSpiele.gruppeId, gruppe.id), inArray(ligaSpiele.spielcode, codes)),
  });
  const nachCode = new Map(bestehende.map((b) => [b.spielcode, b]));
  // Nur Neues/Geändertes schreiben, und zwar in EINER Anweisung (weniger Datenbank-Umläufe).
  const zuSchreiben: (typeof ligaSpiele.$inferInsert)[] = [];
  for (const { s, code } of mitCode) {
    const felder = spielFelder(s, team.id);
    const alt = nachCode.get(code);
    if (alt && !spielGeaendert({ ...alt } as SpielFelder, felder)) continue;
    zuSchreiben.push({ gruppeId: gruppe.id, spielcode: code, quelle: QUELLE, externeId: s.id, ...felder });
    if (alt) k.zaehler.aktualisiert();
    else k.zaehler.neu();
  }
  // Doppelte Spielcodes in einer Anweisung wären ein Fehler ("row a second time"): der letzte gilt.
  const eindeutig = [...new Map(zuSchreiben.map((z) => [z.spielcode, z])).values()];
  if (eindeutig.length > 0) {
    const spalten = Object.keys(eindeutig[0]).filter((c) => c !== "gruppeId" && c !== "spielcode") as (keyof typeof ligaSpiele.$inferInsert)[];
    await db
      .insert(ligaSpiele)
      .values(eindeutig)
      .onConflictDoUpdate({
        target: [ligaSpiele.gruppeId, ligaSpiele.spielcode],
        set: {
          ...Object.fromEntries(spalten.map((c) => [c, excluded(ligaSpiele[c as keyof typeof ligaSpiele] as never)])),
          synchronisiertAm: jetzt,
        },
      });
  }

  await bereinigeSpielplan(db, and(
    eq(ligaSpiele.gruppeId, gruppe.id), eq(ligaSpiele.quelle, QUELLE),
    gte(ligaSpiele.datum, tagKey(jetzt)), gte(ligaSpiele.datum, von), lte(ligaSpiele.datum, bis),
    sql`(${ligaSpiele.heimTeamtableId} = ${team.id} or ${ligaSpiele.gastTeamtableId} = ${team.id})`
  ), notInArray(ligaSpiele.spielcode, codes), rohspiele.length === new Set(codes).size, warn);
  await db.update(ligaTeilnahmen).set({ spieleSynchronisiertAm: jetzt }).where(eq(ligaTeilnahmen.id, teilnahmeId));
  return teilnahmeId;
}
