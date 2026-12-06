"use server";

import { eq } from "drizzle-orm";
import { requireAdminSchreibzugriff } from "@/lib/session";
import { adminDb } from "@/db/admin";
import { ligaVereine } from "@/db/schema";
import { verbieteImDemo } from "@/lib/demo-verein";
import { pruefeZusatzClubId } from "@/lib/nuliga/zusatzquellen";
import { ladePartnerMannschaften, type PartnerMannschaften } from "@/lib/zusatzquelle-mannschaften";

// Lädt die Mannschaftsliste eines Partnervereins zum Anhaken (Einstellungen → Weitere Vereine). Liest nur, speichert nichts;
// gespeichert wird erst mit zusatzquelleHinzufuegen (actions.ts).
export async function zusatzMannschaftenLaden(quelleRoh: string, clubIdRoh: string): Promise<PartnerMannschaften> {
  const session = await requireAdminSchreibzugriff();
  await verbieteImDemo(session.user.vereinId);
  const ligaVerein = await adminDb.query.ligaVereine.findFirst({ where: eq(ligaVereine.vereinId, session.user.vereinId!) });
  if (!ligaVerein) return { ok: false, fehler: "Bitte zuerst die öffentliche Vereinsseite einrichten." };
  const quelle = quelleRoh === "handball_net" ? "handball_net" : "nuliga";
  const clubId = clubIdRoh.trim();
  const fehler = pruefeZusatzClubId(quelle, clubId, ligaVerein);
  if (fehler) return { ok: false, fehler };
  return ladePartnerMannschaften(quelle, clubId, ligaVerein.verband);
}
