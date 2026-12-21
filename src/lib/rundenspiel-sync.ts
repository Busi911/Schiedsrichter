import { tagKey } from "./kalender";
import { pruefeBestand } from "./termin-schutz";
import "server-only";
import { holeSyncBerechtigteVereinIds } from "@/lib/sync-berechtigung";
import { and, asc, eq, gte, isNull, ne, notInArray } from "drizzle-orm";
import { withTenant } from "@/db";
import { adminDb } from "@/db/admin";
import { mannschaften, termine, terminZuordnungen, vereine, ligaVereine } from "@/db/schema";
import {
  findeMannschaft,
  parseRundenspielJson,
  type RundenspielEreignis,
} from "./rundenspiel-import";
import { holeNuligaJson, type NuligaDiagnose } from "./nuliga-scraper";
import {
  sendeRundenspielAenderungenBenachrichtigung,
  sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen,
  sendeEinteilungsHinweiseBeiVerlegung,
} from "./rundenspiel-benachrichtigung";
import { sendeDuplikatBenachrichtigungen } from "./duplikat-benachrichtigung";

// DB-Import-Logik für bereits geparste Rundenspiel-Ereignisse — geteilt
// zwischen dem manuellen JSON-Upload (/admin/termine (Hallenspielplan-Tab), siehe
// rundenspieleImportieren in admin/actions.ts) und dem automatischen
// nuLiga-Sync unten, damit beide Wege exakt dasselbe Update-/Dedup-
// Verhalten haben (Match über termin.ics_uid, siehe bildeUid in
// rundenspiel-import.ts).
// Reiner Vergleich (ohne DB-Zugriff), damit er ohne Testdatenbank getestet
// werden kann — siehe rundenspiel-sync.test.ts. Entscheidet, ob ein bereits
// importiertes Rundenspiel ein UPDATE braucht: nur wenn sich tatsächlich
// etwas geändert hat, sonst würde jeder Sync-Lauf (per Cron täglich) jedes
// unveränderte Spiel erneut als "aktualisiert" ausweisen.
// Bei einem mit den öffentlichen Liga-Daten VERKNÜPFTEN Termin (liga_spiel_id) pflegt die
// automatische Ansetzungs-Übernahme (lib/liga-ansetzung.ts) das nuLiga-Schiedsrichter-Kürzel —
// dort ist es aktueller als im täglichen Hallenplan-Import. Der Hallenplan-Import füllt es dann
// nur, wenn es noch leer ist, und überschreibt nie einen vorhandenen Wert (kein Hin und Her).
export function kuerzelFuerUpdate(
  bestehend: { ligaSpielId: string | null; nuligaSchiedsrichterKuerzel: string | null },
  ereignisKuerzel: string | null
): string | null {
  return bestehend.ligaSpielId && bestehend.nuligaSchiedsrichterKuerzel
    ? bestehend.nuligaSchiedsrichterKuerzel
    : ereignisKuerzel;
}

export function terminBenoetigtUpdate(
  bestehend: {
    start: Date;
    ort: string | null;
    beschreibung: string | null;
    mannschaftId: string | null;
    heimMannschaftName: string | null;
    auswaertsMannschaftName: string | null;
    kategorie: string | null;
    pflichtspiel: boolean | null;
    freundschaftsTyp: string | null;
    ergebnisHeim: number | null;
    ergebnisAuswaerts: number | null;
    nuligaSchiedsrichterKuerzel: string | null;
    handballNetSchiedsrichter: string | null;
    handballNetZeitnehmer: string | null;
  },
  ereignis: RundenspielEreignis,
  mannschaftId: string | null
): boolean {
  return (
    bestehend.start.getTime() !== ereignis.start.getTime() ||
    bestehend.ort !== ereignis.ort ||
    bestehend.beschreibung !== ereignis.beschreibung ||
    bestehend.mannschaftId !== mannschaftId ||
    bestehend.heimMannschaftName !== ereignis.heimMannschaft ||
    bestehend.auswaertsMannschaftName !== ereignis.auswaertsMannschaft ||
    bestehend.kategorie !== ereignis.kategorie ||
    bestehend.pflichtspiel !== ereignis.pflichtspiel ||
    bestehend.freundschaftsTyp !== ereignis.freundschaftsTyp ||
    bestehend.ergebnisHeim !== ereignis.ergebnisHeim ||
    bestehend.ergebnisAuswaerts !== ereignis.ergebnisAuswaerts ||
    bestehend.nuligaSchiedsrichterKuerzel !== ereignis.schiedsrichterKuerzel ||
    bestehend.handballNetSchiedsrichter !== ereignis.angesetzterSchiedsrichter ||
    bestehend.handballNetZeitnehmer !== ereignis.angesetzterZeitnehmer
  );
}

// Ein bereits importiertes Rundenspiel, das sich beim Sync geändert hat UND
// für den Admin relevant ist (siehe Vereinsadmin-Opt-in in
// rundenspiel-benachrichtigung.ts) — bewusst nur die beiden vom Nutzer
// genannten Fälle "Spiel verlegt" (Zeit/Ort) und "Ergebnis neu eingetragen",
// nicht JEDE Änderung aus terminBenoetigtUpdate (z.B. eine korrigierte
// Mannschaftszuordnung wäre für eine Benachrichtigung zu viel Rauschen).
export type RundenspielAenderung = {
  terminId: string;
  start: Date;
  ort: string | null;
  heimMannschaft: string;
  auswaertsMannschaft: string;
  // Jugendklasse bzw. Männer/Frauen (siehe RundenspielEreignis.kategorie) —
  // hilft bei gleichnamigen Mannschaften unterschiedlicher Klassen zu
  // erkennen, welches konkrete Spiel gemeint ist (siehe
  // rundenspielAenderungZeile in rundenspiel-benachrichtigung.ts).
  kategorie: string | null;
  verlegt: boolean;
  ergebnisNeu: boolean;
  // Nur bei verlegt=true bzw. ergebnisNeu=true gefüllt (siehe
  // rundenspielAenderungZeile in rundenspiel-benachrichtigung.ts) — der
  // jeweils alte Termin bzw. das neu eingetragene Ergebnis, damit die
  // Benachrichtigung zeigt WAS sich geändert hat statt nur DASS sich etwas
  // geändert hat.
  startAlt: Date;
  ortAlt: string | null;
  ergebnisHeim: number | null;
  ergebnisAuswaerts: number | null;
};

// Eine von einer Verlegung betroffene Zuordnung (siehe
// importiereRundenspielEreignisse) — Basis für
// sendeEinteilungsHinweiseBeiVerlegung
// (rundenspiel-benachrichtigung.ts). Nur Zuordnungen mit userId (echtes
// Konto) landen hier, "ohne Login"-Zuordnungen haben keinen Mail-Empfänger.
export type EinteilungBeiVerlegung = {
  terminId: string;
  userId: string;
  funktionstraegerTyp: string;
};

// Reiner Vergleich (ohne DB-Zugriff, siehe rundenspiel-sync.test.ts) —
// separat von terminBenoetigtUpdate, da hier nur die zwei
// benachrichtigungsrelevanten Änderungsarten interessieren, nicht JEDES
// geänderte Feld. null = keine der beiden Änderungsarten liegt vor (z.B.
// nur ein korrigierter Vereinsname), dann lohnt kein Eintrag in
// RundenspielAenderung.
export function ermittleRundenspielAenderung(
  bestehend: { start: Date; ort: string | null; ergebnisHeim: number | null; ergebnisAuswaerts: number | null },
  ereignis: RundenspielEreignis
): { verlegt: boolean; ergebnisNeu: boolean } | null {
  const verlegt =
    bestehend.start.getTime() !== ereignis.start.getTime() || bestehend.ort !== ereignis.ort;
  const ergebnisNeu =
    (bestehend.ergebnisHeim === null || bestehend.ergebnisAuswaerts === null) &&
    ereignis.ergebnisHeim !== null &&
    ereignis.ergebnisAuswaerts !== null;
  return verlegt || ergebnisNeu ? { verlegt, ergebnisNeu } : null;
}

const FALLBACK_NAEHE_TAGE = 60;
const TAG_MS = 24 * 60 * 60 * 1000;

// Ob eine per SQL bereits grob vorgefilterte Kandidatenliste (siehe
// importiereRundenspielEreignisse) GENAU EINEN zeitlich nahen Treffer
// enthält — eigene, reine Funktion, damit die Business-Entscheidung "wie nah
// ist nah genug" ohne Testdatenbank testbar ist (siehe rundenspiel-
// sync.test.ts). Bewusst konservativ: mehrere gleichzeitig infrage kommende
// Termine (z.B. dieselbe Paarung spielt zweimal in der Saison an derselben
// Halle) gelten NICHT als eindeutig — dann lieber einen neuen Termin
// anlegen, als das falsche Spiel zu treffen und dessen Zuordnungen einem
// fremden Spiel zuzuschreiben.
export function waehleFallbackTermin<T extends { start: Date }>(
  kandidaten: T[],
  ereignisStart: Date
): T | undefined {
  const inReichweite = kandidaten.filter(
    (k) => Math.abs(k.start.getTime() - ereignisStart.getTime()) <= FALLBACK_NAEHE_TAGE * TAG_MS
  );
  return inReichweite.length === 1 ? inReichweite[0] : undefined;
}

export async function importiereRundenspielEreignisse(
  vereinId: string,
  ereignisse: RundenspielEreignis[],
  // Default: namensbasierte Heuristik wie bisher (nuLiga-Teamnamen sind kurz
  // und uneindeutig, z.B. "Herren 1"). Der handball.net-Sync (siehe
  // handball-net-sync.ts) kennt die Mannschaft dagegen schon exakt über die
  // vom Admin gepflegte Team-ID und übergibt hier einen präziseren
  // Resolver — die volle handball.net-Teambezeichnung (kompletter
  // Vereinsname statt "Herren 1") würde bei findeMannschaft sonst meist gar
  // nicht matchen.
  mannschaftIdErmitteln: (
    ereignis: RundenspielEreignis,
    mannschaftsListe: { id: string; name: string; altersklasse?: string | null }[]
  ) => string | null = findeMannschaft,
  // quelle "liga": Aufruf aus der automatischen Übernahme aus den öffentlichen Liga-Daten
  // (lib/liga-aenderungen.ts). Dort ist der Liga-Termin maßgeblich. Bei "hallenplan"
  // (Standard) ändern Zeit, Halle und Ergebnis eines VERKNÜPFTEN Termins eines Vereins mit
  // eingeschalteter Übernahme sich NICHT mehr durch den (täglichen, oft älteren) Hallenplan:
  // sonst würde er eine öffentlich schon gemeldete Verlegung zurücksetzen und beide Wege
  // würden sich stündlich überschreiben (inkl. Mails).
  opt: { quelle?: "hallenplan" | "liga" } = {}
) {
  let neu = 0;
  let aktualisiert = 0;
  const aenderungen: RundenspielAenderung[] = [];
  // ALLE verarbeiteten Termine (nicht nur neue/aktualisierte) — Basis für
  // ordneHandballNetBesetzungZu (handball-net-zuordnung.ts), das auch bei
  // einem unveränderten Termin erneut versuchen soll zu matchen (z.B. wenn
  // der passende Funktionsträger erst NACH dem letzten Sync angelegt
  // wurde).
  const terminIds: string[] = [];
  const betroffeneEinteilungen: EinteilungBeiVerlegung[] = [];

  await withTenant(vereinId, async (tx) => {
    // Explizite Sortierung, damit findeMannschaft bei mehreren Treffern
    // (siehe dort) deterministisch dasselbe Ergebnis liefert — ohne
    // orderBy garantiert Postgres keine stabile Zeilenreihenfolge über
    // wiederholte Abfragen hinweg.
    const mannschaftsListe = await tx.query.mannschaften.findMany({
      where: eq(mannschaften.vereinId, vereinId),
      orderBy: (m) => [asc(m.name)],
    });
    const ligaFuehrt =
      opt.quelle !== "liga" &&
      !!(await tx.query.vereine.findFirst({ where: eq(vereine.id, vereinId), columns: { ligaUebernahmeAktiv: true } }))
        ?.ligaUebernahmeAktiv;

    // Innerhalb dieses Laufs bereits per UID oder Fallback verwendete
    // Termin-IDs — verhindert, dass zwei verschiedene Ereignisse in
    // demselben Sync-Durchlauf denselben Fallback-Kandidaten beanspruchen
    // (siehe Fallback-Abgleich unten).
    const verwendeteIds: string[] = [];

    for (const rohEreignis of ereignisse) {
      let ereignis = rohEreignis;
      const mannschaftId = mannschaftIdErmitteln(ereignis, mannschaftsListe);
      let bestehend = await tx.query.termine.findFirst({
        where: and(
          eq(termine.vereinId, vereinId),
          eq(termine.icsUid, ereignis.uid)
        ),
      });

      // Ohne direkten UID-Treffer und ohne stabile Spielnummer (siehe
      // hatSpielnummer in rundenspiel-import.ts) steckt Datum/Zeit selbst in
      // der UID — eine Verlegung würde sonst als komplett neuer Termin
      // ankommen, während der alte (samt bereits eingetragener Zuordnungen)
      // im Anschluss als verwaist gelöscht würde (siehe
      // entferneVerwaisteRundenspiele unten). Fallback-Abgleich über
      // Halle+Heim+Auswärts+zeitliche Nähe rettet die Zuordnungen, indem er
      // denselben bestehenden Termin wiederverwendet.
      if (!bestehend && !ereignis.hatSpielnummer) {
        const locationId = locationIdAusUid(ereignis.uid);
        if (locationId) {
          const bedingungen = [
            eq(termine.vereinId, vereinId),
            eq(termine.typ, "rundenspiel"),
            eq(termine.quelle, "rundenspiel_import"),
            eq(termine.heimMannschaftName, ereignis.heimMannschaft),
            eq(termine.auswaertsMannschaftName, ereignis.auswaertsMannschaft),
            isNull(termine.ergebnisHeim),
          ];
          if (verwendeteIds.length > 0) {
            bedingungen.push(notInArray(termine.id, verwendeteIds));
          }
          const kandidaten = await tx.query.termine.findMany({
            where: and(...bedingungen),
          });
          // Gleiche Halle erst hier statt per SQL-LIKE geprüft (locationId
          // kann bei fehlender numerischer Hallen-ID auf den rohen
          // Hallennamen zurückfallen, siehe bildeUid — als LIKE-Pattern
          // müsste der erst escaped werden, als exakter String-Vergleich
          // nach demselben Extraktionsschema wie bei
          // ermittleVerwaisteRundenspielIds nicht).
          const gleicheHalle = kandidaten.filter(
            (k) => k.icsUid && locationIdAusUid(k.icsUid) === locationId
          );
          bestehend = waehleFallbackTermin(gleicheHalle, ereignis.start);
        }
      }

      if (bestehend && ligaFuehrt && bestehend.ligaSpielId) {
        ereignis = {
          ...ereignis,
          start: bestehend.start,
          ort: bestehend.ort ?? ereignis.ort,
          ergebnisHeim: bestehend.ergebnisHeim ?? ereignis.ergebnisHeim,
          ergebnisAuswaerts: bestehend.ergebnisAuswaerts ?? ereignis.ergebnisAuswaerts,
          // handball.net-Ansetzung (Namen): pflegt die automatische Übernahme aus den öffentlichen
          // Daten (lib/liga-ansetzung-hnet.ts); hier nur füllen, wenn noch leer
          angesetzterSchiedsrichter: bestehend.handballNetSchiedsrichter ?? ereignis.angesetzterSchiedsrichter,
          angesetzterZeitnehmer: bestehend.handballNetZeitnehmer ?? ereignis.angesetzterZeitnehmer,
        };
      }

      if (bestehend) {
        verwendeteIds.push(bestehend.id);
        terminIds.push(bestehend.id);
        const kuerzel = kuerzelFuerUpdate(bestehend, ereignis.schiedsrichterKuerzel);
        if (terminBenoetigtUpdate(bestehend, { ...ereignis, schiedsrichterKuerzel: kuerzel }, mannschaftId)) {
          const aenderung = ermittleRundenspielAenderung(bestehend, ereignis);
          if (aenderung) {
            aenderungen.push({
              terminId: bestehend.id,
              start: ereignis.start,
              ort: ereignis.ort,
              heimMannschaft: ereignis.heimMannschaft,
              auswaertsMannschaft: ereignis.auswaertsMannschaft,
              kategorie: ereignis.kategorie,
              startAlt: bestehend.start,
              ortAlt: bestehend.ort,
              ergebnisHeim: ereignis.ergebnisHeim,
              ergebnisAuswaerts: ereignis.ergebnisAuswaerts,
              ...aenderung,
            });
          }
          if (aenderung?.verlegt) {
            // Einteilungen erhalten und über die neue Zeit informieren.
            const betroffeneZuordnungen = await tx.query.terminZuordnungen.findMany({
              where: and(
                eq(terminZuordnungen.terminId, bestehend.id),
                ne(terminZuordnungen.funktionstraegerTyp, "schiedsrichter")
              ),
            });
            if (betroffeneZuordnungen.length > 0) {
              for (const z of betroffeneZuordnungen) {
                if (z.userId) {
                  betroffeneEinteilungen.push({
                    terminId: bestehend.id,
                    userId: z.userId,
                    funktionstraegerTyp: z.funktionstraegerTyp,
                  });
                }
              }
            }
          }
          await tx
            .update(termine)
            .set({
              start: ereignis.start,
              ort: ereignis.ort,
              beschreibung: ereignis.beschreibung,
              mannschaftId,
              // Bei einem UID-Treffer ein No-op, bei einem Fallback-Treffer
              // (siehe oben) hält das den Schlüssel aktuell — sonst würde
              // derselbe Termin bei jedem künftigen Sync erneut über den
              // Fallback statt über die (jetzt korrekte) UID gefunden.
              icsUid: ereignis.uid,
              heimMannschaftName: ereignis.heimMannschaft,
              auswaertsMannschaftName: ereignis.auswaertsMannschaft,
              kategorie: ereignis.kategorie,
              pflichtspiel: ereignis.pflichtspiel,
              freundschaftsTyp: ereignis.freundschaftsTyp,
              ergebnisHeim: ereignis.ergebnisHeim,
              ergebnisAuswaerts: ereignis.ergebnisAuswaerts,
              nuligaSchiedsrichterKuerzel: kuerzel,
              handballNetSchiedsrichter: ereignis.angesetzterSchiedsrichter,
              handballNetZeitnehmer: ereignis.angesetzterZeitnehmer,
            })
            .where(eq(termine.id, bestehend.id));
          aktualisiert++;
        }
      } else {
        const [eingefuegt] = await tx
          .insert(termine)
          .values({
            vereinId,
            typ: "rundenspiel",
            quelle: "rundenspiel_import",
            start: ereignis.start,
            ort: ereignis.ort,
            beschreibung: ereignis.beschreibung,
            mannschaftId,
            icsUid: ereignis.uid,
            heimMannschaftName: ereignis.heimMannschaft,
            auswaertsMannschaftName: ereignis.auswaertsMannschaft,
            kategorie: ereignis.kategorie,
            pflichtspiel: ereignis.pflichtspiel,
            freundschaftsTyp: ereignis.freundschaftsTyp,
            ergebnisHeim: ereignis.ergebnisHeim,
            ergebnisAuswaerts: ereignis.ergebnisAuswaerts,
            nuligaSchiedsrichterKuerzel: ereignis.schiedsrichterKuerzel,
            handballNetSchiedsrichter: ereignis.angesetzterSchiedsrichter,
            handballNetZeitnehmer: ereignis.angesetzterZeitnehmer,
          })
          .returning({ id: termine.id });
        terminIds.push(eingefuegt.id);
        neu++;
      }
    }
  });

  return { neu, aktualisiert, aenderungen, terminIds, betroffeneEinteilungen };
}

// locationId steckt als erstes Segment in der UID (siehe bildeUid in
// rundenspiel-import.ts: "rundenspiel:{locationId}:..."), sowohl bei nuLiga
// (Hallen-ID) als auch bei handball.net (Team-ID) — beide Quellen teilen sich
// denselben Namensraum ohne Quellen-Präfix. Träfe eine nuLiga-Hallen-ID
// zufällig numerisch auf eine handball.net-Team-ID desselben Vereins, könnte
// der jeweils andere Sync-Lauf dessen Termine fälschlich als verwaist
// entfernen — praktisch sehr unwahrscheinlich (zwei unabhängige externe
// ID-Räume) und selbstheilend (der betroffene Sync legt sie beim nächsten
// Lauf einfach neu an), daher hier bewusst kein Quellen-Tag in der UID
// ergänzt (würde sonst bestehende UIDs aller bereits importierten Termine
// brechen).
function locationIdAusUid(uid: string): string | null {
  return uid.match(/^rundenspiel:([^:]+):/)?.[1] ?? null;
}

// Nur Fehlstellen der aktuell betrachteten Hallen und Teams melden.
export function ermittleVerwaisteRundenspielIds(
  bestehende: { id: string; icsUid: string | null }[],
  locationIds: string[],
  aktuelleUids: Set<string>
): string[] {
  const locationIdSet = new Set(locationIds);
  return bestehende
    .filter((t) => {
      if (!t.icsUid) return false;
      const locationId = locationIdAusUid(t.icsUid);
      return locationId !== null && locationIdSet.has(locationId) && !aktuelleUids.has(t.icsUid);
    })
    .map((t) => t.id);
}

// Nur zur Prüfung vormerken. Rückgabewert zählt tatsächlich gelöschte Spiele.
export async function pruefeFehlendeRundenspiele(
  vereinId: string,
  locationIds: string[],
  aktuelleUids: Set<string>,
  jetzt = new Date(),
  fenster?: (id: string, start: Date) => boolean
): Promise<number> {
  if (locationIds.length === 0) return 0;

  return withTenant(vereinId, async (tx) => {
    const kandidaten = await tx.query.termine.findMany({
      where: and(
        eq(termine.vereinId, vereinId),
        eq(termine.typ, "rundenspiel"),
        eq(termine.quelle, "rundenspiel_import"),
        gte(termine.start, jetzt)
      ),
      columns: { id: true, icsUid: true, start: true },
    });

    for (const id of new Set(locationIds)) {
      const gruppe = kandidaten.filter(t => t.icsUid && locationIdAusUid(t.icsUid) === id
        && (!fenster || fenster(id, t.start)));
      const fehlt = ermittleVerwaisteRundenspielIds(gruppe, [id], aktuelleUids);
      await pruefeBestand(tx, vereinId, gruppe.map(t => t.id), fehlt, "Spielplan");
    }
    return 0;
  });
}

export type NuligaSyncErgebnis = {
  neu: number;
  aktualisiert: number;
  entfernt: number;
  aenderungen: RundenspielAenderung[];
  betroffeneEinteilungen: EinteilungBeiVerlegung[];
  parseFehler: { index: number; grund: string }[];
  abrufFehler: { locationId: string; requestedMonth: string; grund: string }[];
  diagnose: NuligaDiagnose[];
};

// Automatischer End-to-End-Sync für einen Verein: nuLiga abrufen (bis zu
// drei Hallen-IDs, rollierendes 10-Monats-Fenster) + importieren. Wird sowohl
// vom Cron (/api/cron/rundenspiel-sync, alle Vereine mit aktiviertem
// Auto-Import) als auch direkt nach dem Speichern der Hallen-IDs in
// /admin/einstellungen aufgerufen (sofortiger erster Import statt Warten auf
// den nächsten täglichen Cron-Lauf).
export async function synchronisiereNuligaHallen(
  vereinId: string,
  hallenIds: string[],
  verband?: string
): Promise<NuligaSyncErgebnis> {
  if (hallenIds.length === 0) {
    return {
      neu: 0,
      aktualisiert: 0,
      entfernt: 0,
      aenderungen: [],
      betroffeneEinteilungen: [],
      parseFehler: [],
      abrufFehler: [],
      diagnose: [],
    };
  }

  const { json, fehler: abrufFehler, diagnose } = await holeNuligaJson(hallenIds, 10, new Date(), verband);
  const { ereignisse, fehler: parseFehler } = parseRundenspielJson(json);
  const { neu, aktualisiert, aenderungen, betroffeneEinteilungen } =
    await importiereRundenspielEreignisse(vereinId, ereignisse);
  const entfernt = await pruefeFehlendeRundenspiele(
    vereinId,
    parseFehler.length ? [] : hallenIds.filter(id => !abrufFehler.some(f => f.locationId === id)),
    new Set(ereignisse.map((e) => e.uid)), new Date(),
    (id, start) => diagnose.some(d => d.locationId === id && d.eventsGefunden > 0 &&
      d.requestedMonth === tagKey(start).slice(0,7))
  );

  return {
    neu,
    aktualisiert,
    entfernt,
    aenderungen,
    betroffeneEinteilungen,
    parseFehler,
    abrufFehler,
    diagnose,
  };
}

// Für alle Vereine mit aktiviertem Auto-Import (siehe /api/cron/rundenspiel-sync).
export async function synchronisiereAlleAktivenNuligaVereine() {
  // Nur Vereine, die jemand nutzt (aktiv oder gültiger Vorschau-Link), sonst kein Abruf (siehe lib/sync-berechtigung.ts).
  const berechtigte = await holeSyncBerechtigteVereinIds();
  const kandidaten = (
    await adminDb.query.vereine.findMany({
      where: and(eq(vereine.nuligaAutoImportAktiviert, true), eq(vereine.hallenplanImportAus, false)),
    })
  ).filter((v) => berechtigte.has(v.id));

  const ergebnisse = [];
  for (const verein of kandidaten) {
    const hallenIds = [
      verein.nuligaHalle1Id,
      verein.nuligaHalle2Id,
      verein.nuligaHalle3Id,
    ].filter((id): id is string => id !== null);
    if (hallenIds.length === 0) continue;

    try {
      // Verband aus liga_verein holen (für die nuLiga-Domain des Hallenplans).
      const [lv] = await adminDb
        .select({ verband: ligaVereine.verband })
        .from(ligaVereine)
        .where(eq(ligaVereine.vereinId, verein.id));
      const ergebnis = await synchronisiereNuligaHallen(verein.id, hallenIds, lv?.verband);
      ergebnisse.push({ vereinId: verein.id, status: ergebnis.abrufFehler.length || ergebnis.parseFehler.length
        ? (ergebnis.diagnose.length ? "teilweise" : "fehler") : "ok", ...ergebnis });

      // Best effort: ein Fehler beim Mailversand soll den bereits
      // erfolgreichen Sync nicht als "fehler" ausweisen (analog zum
      // Push-Kommentar in terminerinnerungen.ts).
      try {
        await sendeRundenspielAenderungenBenachrichtigung(verein, ergebnis.aenderungen);
      } catch {
        // ignoriert — der Sync selbst war bereits erfolgreich.
      }

      try {
        await sendeEinteilungsHinweiseBeiVerlegung(
          verein,
          ergebnis.betroffeneEinteilungen
        );
      } catch {
        // ignoriert — der Sync selbst war bereits erfolgreich.
      }

      try {
        await sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen(
          verein,
          ergebnis.aenderungen,
          ergebnis.betroffeneEinteilungen
        );
      } catch {
        // ignoriert — der Sync selbst war bereits erfolgreich.
      }

      // Der frische Import kann neue Rundenspiel-Duplikate manuell angelegter
      // Termine aufdecken (siehe duplikat-erkennung.ts) — direkt danach
      // prüfen, statt auf den nächsten Aufruf von /admin/termine zu warten.
      try {
        await sendeDuplikatBenachrichtigungen(verein.id);
      } catch {
        // ignoriert — der Sync selbst war bereits erfolgreich.
      }
    } catch (err) {
      ergebnisse.push({
        vereinId: verein.id,
        status: "fehler",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return ergebnisse;
}
