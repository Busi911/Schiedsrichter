import { and, eq, inArray, notExists, sql, type SQL } from "drizzle-orm";
import { ligaSpiele, termine } from "@/db/schema";
import type { LigaDb } from "./nuliga/sync";

// Nur den öffentlichen Cache bereinigen. Verknüpfte Vereinstermine bleiben geschützt.
export async function bereinigeSpielplan(
  db: LigaDb, bereich: SQL | undefined, fehlt: SQL, vollstaendig: boolean, warn: (meldung: string) => void
) {
  if (!bereich || !vollstaendig) {
    warn("Spielplan unvollständig. Bestehende Spiele bleiben erhalten.");
    return;
  }
  const bestand = await db.select({ id: ligaSpiele.id, fehlt: sql<boolean>`(${fehlt})` })
    .from(ligaSpiele).where(bereich);
  const kandidaten = bestand.filter(s => s.fehlt).map(s => s.id);
  if (!kandidaten.length) return;
  if (kandidaten.length * 5 > bestand.length) {
    warn(`Spielplan prüfen. ${kandidaten.length} von ${bestand.length} Spielen fehlen, Bestand bleibt erhalten.`);
    return;
  }
  await db.delete(ligaSpiele).where(and(bereich, fehlt, inArray(ligaSpiele.id, kandidaten),
    notExists(db.select({ id: termine.id }).from(termine).where(eq(termine.ligaSpielId, ligaSpiele.id)))));
}
