import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { adminDb } from "@/db/admin";
import { spielAenderungAusstehend, termine, vereine } from "@/db/schema";
import type { RundenspielAenderung } from "./rundenspiel-sync";
import {
  alsGespeichert,
  ausGespeichert,
  fuehreZusammen,
  istLeer,
  type GespeicherteAenderung,
} from "./spiel-aenderung-sammeln";

// Datenzugriff für die tägliche Sammelmail (Regeln in spiel-aenderung-sammeln.ts). Nur adminDb (Tabelle ohne RLS, app_user ohne Zugriff).

export const ADMINS = "admins";
export type PersonenRolle = "schiedsrichter" | "trainer";

// Legt eine Änderung für die Sammelmail ab bzw. führt sie mit der schon gesammelten zusammen. Ist danach nichts mehr zu melden
// (Verlegung zurückgenommen), wird der Eintrag gelöscht. Schiedsrichter geht vor Trainer (die Mail mit der Abmelde-Frage).
export async function merkeSpielAenderung(
  vereinId: string,
  empfaenger: string,
  rolle: PersonenRolle | null,
  a: RundenspielAenderung
): Promise<void> {
  const [vorhanden] = await adminDb
    .select()
    .from(spielAenderungAusstehend)
    .where(and(eq(spielAenderungAusstehend.terminId, a.terminId), eq(spielAenderungAusstehend.empfaenger, empfaenger)));
  const vorher = vorhanden ? ausGespeichert(a.terminId, vorhanden.daten as GespeicherteAenderung) : null;
  const neu = fuehreZusammen(vorher, a);
  if (istLeer(neu)) {
    if (vorhanden) await adminDb.delete(spielAenderungAusstehend).where(eq(spielAenderungAusstehend.id, vorhanden.id));
    return;
  }
  const neueRolle = vorhanden?.rolle === "schiedsrichter" ? "schiedsrichter" : rolle;
  await adminDb
    .insert(spielAenderungAusstehend)
    .values({ vereinId, terminId: a.terminId, empfaenger, rolle: neueRolle, daten: alsGespeichert(neu), aktualisiertAm: new Date() })
    .onConflictDoUpdate({
      target: [spielAenderungAusstehend.terminId, spielAenderungAusstehend.empfaenger],
      set: { rolle: neueRolle, daten: alsGespeichert(neu), aktualisiertAm: new Date() },
    });
}

// Für eine kurzfristige Änderung, die sofort verschickt wird: eine schon gesammelte Änderung desselben Spiels wird übernommen
// (damit "vorher" der Stand vor der ersten Verlegung ist) und aus der Sammlung entfernt (kein zweites Mal am Abend).
export async function nimmGesammelteDazu(
  empfaenger: string,
  a: RundenspielAenderung
): Promise<{ aenderung: RundenspielAenderung; rolle: PersonenRolle | null }> {
  const [vorhanden] = await adminDb
    .delete(spielAenderungAusstehend)
    .where(and(eq(spielAenderungAusstehend.terminId, a.terminId), eq(spielAenderungAusstehend.empfaenger, empfaenger)))
    .returning();
  if (!vorhanden) return { aenderung: a, rolle: null };
  return {
    aenderung: fuehreZusammen(ausGespeichert(a.terminId, vorhanden.daten as GespeicherteAenderung), a),
    rolle: (vorhanden.rolle as PersonenRolle | null) ?? null,
  };
}

export type GesammelteGruppe = {
  verein: { id: string; name: string; rundenspielAenderungenBenachrichtigungAktiviert: boolean };
  empfaenger: string;
  eintraege: { aenderung: RundenspielAenderung; rolle: PersonenRolle | null; terminStart: Date }[];
};

// Holt ALLE gesammelten Änderungen und löscht sie dabei (DELETE … RETURNING): so verschickt auch ein doppelter Cron-Lauf nichts
// zweimal. Gruppiert je Verein und Empfänger, Spiele nach Termin sortiert.
export async function holeUndLoescheGesammelte(): Promise<GesammelteGruppe[]> {
  const zeilen = await adminDb.delete(spielAenderungAusstehend).returning();
  if (zeilen.length === 0) return [];

  const terminIds = [...new Set(zeilen.map((z) => z.terminId))];
  const vereinIds = [...new Set(zeilen.map((z) => z.vereinId))];
  const [terminRows, vereinRows] = await Promise.all([
    adminDb.select({ id: termine.id, start: termine.start, vereinId: termine.vereinId }).from(termine).where(inArray(termine.id, terminIds)),
    adminDb
      .select({ id: vereine.id, name: vereine.name, aktiv: vereine.rundenspielAenderungenBenachrichtigungAktiviert })
      .from(vereine)
      .where(inArray(vereine.id, vereinIds)),
  ]);
  const terminNachId = new Map(terminRows.map((t) => [t.id, t]));
  const vereinNachId = new Map(vereinRows.map((v) => [v.id, v]));

  const gruppen = new Map<string, GesammelteGruppe>();
  for (const z of zeilen) {
    const termin = terminNachId.get(z.terminId);
    const verein = vereinNachId.get(z.vereinId);
    if (!termin || !verein || termin.vereinId !== verein.id) continue;
    const schluessel = `${verein.id}|${z.empfaenger}`;
    let g = gruppen.get(schluessel);
    if (!g) {
      g = {
        verein: { id: verein.id, name: verein.name, rundenspielAenderungenBenachrichtigungAktiviert: verein.aktiv },
        empfaenger: z.empfaenger,
        eintraege: [],
      };
      gruppen.set(schluessel, g);
    }
    g.eintraege.push({
      aenderung: ausGespeichert(z.terminId, z.daten as GespeicherteAenderung),
      rolle: (z.rolle as PersonenRolle | null) ?? null,
      terminStart: termin.start,
    });
  }
  for (const g of gruppen.values()) g.eintraege.sort((a, b) => a.aenderung.start.getTime() - b.aenderung.start.getTime());
  return [...gruppen.values()];
}
