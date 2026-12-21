import { tagKey } from "./kalender";
import "server-only";
import { holeSyncBerechtigteVereinIds } from "@/lib/sync-berechtigung";
import { eq, isNotNull } from "drizzle-orm";
import { adminDb } from "@/db/admin";
import { mannschaften, vereine } from "@/db/schema";
import {
  findeMannschaft,
  parseRundenspielJson,
  type RundenspielEreignis,
} from "./rundenspiel-import";
import {
  pruefeFehlendeRundenspiele,
  importiereRundenspielEreignisse,
  type EinteilungBeiVerlegung,
  type RundenspielAenderung,
} from "./rundenspiel-sync";
import { holeHandballNetJson, type HandballNetDiagnose } from "./handball-net-scraper";
import {
  sendeRundenspielAenderungenBenachrichtigung,
  sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen,
  sendeEinteilungsHinweiseBeiVerlegung,
} from "./rundenspiel-benachrichtigung";
import { sendeDuplikatBenachrichtigungen } from "./duplikat-benachrichtigung";
import { ordneHandballNetBesetzungZu } from "./handball-net-zuordnung";

// Ab der 3. Liga läuft der Spielbetrieb über handball.net statt über nuLiga
// (siehe handball-net-scraper.ts) — Sync-Logik analog zu
// synchronisiereNuligaHallen/synchronisiereAlleAktivenNuligaVereine
// (rundenspiel-sync.ts), aber pro MANNSCHAFT (Team-ID) statt pro Verein
// (Hallen-IDs), da handball.net keine "alle Spiele an dieser Halle"-Abfrage
// kennt.

// Die abgefragte team_id steckt als erstes Segment in der UID (siehe
// bildeUid in rundenspiel-import.ts sowie locationId-Aufbau in
// handball-net-scraper.ts: "rundenspiel:{teamId}:..."). Daraus lässt sich
// die Mannschaft nach dem parseRundenspielJson-Durchlauf direkt (statt über
// die namensbasierte Heuristik findeMannschaft) wieder zuordnen.
function teamIdAusUid(uid: string): string | null {
  const match = uid.match(/^rundenspiel:([^:]+):/);
  return match ? match[1] : null;
}

export type HandballNetSyncErgebnis = {
  neu: number;
  aktualisiert: number;
  entfernt: number;
  aenderungen: RundenspielAenderung[];
  betroffeneEinteilungen: EinteilungBeiVerlegung[];
  parseFehler: { index: number; grund: string }[];
  abrufFehler: { teamId: string; grund: string }[];
  diagnose: HandballNetDiagnose[];
};

export async function synchronisiereHandballNetMannschaften(
  vereinId: string,
  mannschaftenMitTeamId: { id: string; handballNetTeamId: string }[]
): Promise<HandballNetSyncErgebnis> {
  if (mannschaftenMitTeamId.length === 0) {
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

  const mannschaftIdByTeamId = new Map(
    mannschaftenMitTeamId.map((m) => [m.handballNetTeamId, m.id])
  );
  const teamIds = mannschaftenMitTeamId.map((m) => m.handballNetTeamId);

  const { json, fehler: abrufFehler, diagnose } = await holeHandballNetJson(teamIds);
  const { ereignisse, fehler: parseFehler } = parseRundenspielJson(json);

  // Direkte Zuordnung über die bekannte Team-ID; nur zur Sicherheit (z.B.
  // falls sich das UID-Format einmal ändert) Fallback auf die generische
  // namensbasierte Heuristik.
  const mannschaftIdErmitteln = (
    ereignis: RundenspielEreignis,
    mannschaftsListe: { id: string; name: string; altersklasse?: string | null }[]
  ): string | null => {
    const teamId = teamIdAusUid(ereignis.uid);
    const bekannt = teamId ? mannschaftIdByTeamId.get(teamId) : undefined;
    return bekannt ?? findeMannschaft(ereignis, mannschaftsListe);
  };

  const { neu, aktualisiert, aenderungen, terminIds, betroffeneEinteilungen } =
    await importiereRundenspielEreignisse(vereinId, ereignisse, mannschaftIdErmitteln);
  const entfernt = await pruefeFehlendeRundenspiele(
    vereinId,
    // Nur vollständig und erfolgreich geladene Teams dürfen Löschungen auslösen.
    // Bei nachgelagerten Parsefehlern ist die Vollständigkeit nicht belegbar.
    parseFehler.length === 0 ? diagnose.map((d) => d.teamId).filter((id) => !abrufFehler.some((f) => f.teamId === id)) : [],
    new Set(ereignisse.map((e) => e.uid)), new Date(),
    (id, start) => {
      const tag = tagKey(start);
      return diagnose.some(d => d.teamId === id && d.spieleGefunden > 0 && d.von <= tag && tag <= d.bis);
    }
  );

  // Best effort, analog zu den Benachrichtigungen unten: ein Fehler beim
  // automatischen Zuordnen soll den bereits erfolgreichen Sync nicht als
  // fehlgeschlagen ausweisen.
  try {
    await ordneHandballNetBesetzungZu(vereinId, terminIds);
  } catch (err) {
    console.error("Automatische handball.net-Zuordnung fehlgeschlagen:", err);
  }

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

// Für alle Mannschaften mit gepflegter handball.net-Team-ID, vereinsweise
// gruppiert (siehe /api/cron/rundenspiel-sync) — dieselben Best-effort-
// Benachrichtigungen wie beim nuLiga-Sync (verlegte Spiele/neue Ergebnisse,
// neue Duplikate), da beide Quellen dieselben "rundenspiel"-Termine anlegen.
export async function synchronisiereAlleAktivenHandballNetMannschaften() {
  const alle = await adminDb.query.mannschaften.findMany({
    where: isNotNull(mannschaften.handballNetTeamId),
  });

  // Vereine, bei denen der Hallenplan-/Teamimport abgeschaltet ist (öffentliche Liga-Daten führen)
  const abgeschaltet = new Set(
    (await adminDb.select({ id: vereine.id }).from(vereine).where(eq(vereine.hallenplanImportAus, true))).map((v) => v.id)
  );
  // Nur Vereine, die jemand nutzt (aktiv oder gültiger Vorschau-Link), sonst kein Abruf (siehe lib/sync-berechtigung.ts).
  const berechtigte = await holeSyncBerechtigteVereinIds();
  const nachVerein = new Map<string, { id: string; handballNetTeamId: string }[]>();
  for (const m of alle) {
    if (!m.handballNetTeamId || abgeschaltet.has(m.vereinId) || !berechtigte.has(m.vereinId)) continue;
    const liste = nachVerein.get(m.vereinId) ?? [];
    liste.push({ id: m.id, handballNetTeamId: m.handballNetTeamId });
    nachVerein.set(m.vereinId, liste);
  }

  const ergebnisse = [];
  for (const [vereinId, liste] of nachVerein) {
    try {
      const ergebnis = await synchronisiereHandballNetMannschaften(vereinId, liste);
      ergebnisse.push({ vereinId, status: ergebnis.abrufFehler.length || ergebnis.parseFehler.length
        ? (ergebnis.diagnose.length ? "teilweise" : "fehler") : "ok", ...ergebnis });

      try {
        const verein = await adminDb.query.vereine.findFirst({
          where: eq(vereine.id, vereinId),
        });
        if (verein) {
          await sendeRundenspielAenderungenBenachrichtigung(verein, ergebnis.aenderungen);
          await sendeEinteilungsHinweiseBeiVerlegung(
            verein,
            ergebnis.betroffeneEinteilungen
          );
          await sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen(
            verein,
            ergebnis.aenderungen,
            ergebnis.betroffeneEinteilungen
          );
        }
      } catch {
        // ignoriert — der Sync selbst war bereits erfolgreich.
      }

      try {
        await sendeDuplikatBenachrichtigungen(vereinId);
      } catch {
        // ignoriert — der Sync selbst war bereits erfolgreich.
      }
    } catch (err) {
      ergebnisse.push({
        vereinId,
        status: "fehler",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return ergebnisse;
}
