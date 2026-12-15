import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { adminDb } from "@/db/admin";
import { vereine, vereinKontakt, vereinVorschauLinks } from "@/db/schema";
import { schreibeProtokoll } from "./treuhand";
import { erzeugeVorschauLink } from "./verein-vorschau";
import { sollInaktivWerden } from "./verein-inaktiv-regel";

// Inaktiv setzen, zwei Fälle:
// - Verein in Vorbereitung (keine Rückmeldung): Vorschau-Links widerrufen und merken (verein_kontakt.inaktiv_seit). Ein inaktiver Verein hat
//   keinen gültigen Link, wird daher nicht abgerufen (sync-berechtigung) und nicht weiter angeschrieben.
// - Aktiver Verein (z.B. Rechnung nicht bezahlt, `grund`): status = "inaktiv". Wirkung: Zugang gesperrt (istVereinGesperrt → /gesperrt),
//   öffentliche Seite/Suche/Sitemap weg, kein Liga-Sync, keine Mails (außer Login-Link), keine Zahlungsmails, Support-Zugriff ungültig.
// In beiden Fällen wird NICHTS gelöscht; Reaktivieren geht jederzeit.
export async function setzeVereinInaktiv(vereinId: string, akteur: string, grund?: string): Promise<void> {
  const [v] = await adminDb.select({ status: vereine.status, istDemo: vereine.istDemo }).from(vereine).where(eq(vereine.id, vereinId));
  if (!v) throw new Error("Verein nicht gefunden.");
  if (v.istDemo) throw new Error("Der Demo-Verein kann nicht inaktiv gesetzt werden.");
  if (v.status === "inaktiv") return;
  const jetzt = new Date();
  if (v.status === "aktiv") {
    await adminDb.update(vereine).set({ status: "inaktiv" }).where(and(eq(vereine.id, vereinId), eq(vereine.status, "aktiv")));
  } else {
    await adminDb.update(vereinVorschauLinks).set({ widerrufenAm: jetzt }).where(and(eq(vereinVorschauLinks.vereinId, vereinId), isNull(vereinVorschauLinks.widerrufenAm)));
  }
  await adminDb
    .insert(vereinKontakt)
    .values({ vereinId, inaktivSeit: jetzt })
    .onConflictDoUpdate({ target: vereinKontakt.vereinId, set: { inaktivSeit: jetzt } });
  await schreibeProtokoll(vereinId, "inaktiv_gesetzt", akteur, grund?.trim() || undefined);
}

// Reaktivieren: ein inaktiv gesetzter aktiver Verein wird wieder "aktiv" (Zugang, öffentliche Seite, Sync); ein Verein in Vorbereitung bekommt einen
// neuen 7-Tage-Link (erzeugeVorschauLink leert inaktiv_seit). Die Daten holt der nächste Sync-Lauf nach.
export async function reaktiviereVerein(vereinId: string, akteur: string): Promise<void> {
  const [v] = await adminDb.select({ status: vereine.status }).from(vereine).where(eq(vereine.id, vereinId));
  if (!v) throw new Error("Verein nicht gefunden.");
  if (v.status === "inaktiv") {
    await adminDb.update(vereine).set({ status: "aktiv" }).where(and(eq(vereine.id, vereinId), eq(vereine.status, "inaktiv")));
    await adminDb.update(vereinKontakt).set({ inaktivSeit: null }).where(eq(vereinKontakt.vereinId, vereinId));
  } else if (v.status === "vorbereitung") {
    await erzeugeVorschauLink(vereinId, 7, akteur);
  } else {
    throw new Error("Der Verein ist bereits aktiv.");
  }
  await schreibeProtokoll(vereinId, "reaktiviert", akteur);
}

// Täglich (Outreach-Cron): Vereine in Vorbereitung ohne Rückmeldung und ohne gültigen Link automatisch inaktiv setzen.
export async function markiereInaktiveVereine(jetzt = new Date()): Promise<{ inaktiv: number }> {
  const kandidaten = await adminDb
    .select({
      id: vereine.id,
      status: vereine.status,
      istDemo: vereine.istDemo,
      angeschriebenAm: vereinKontakt.angeschriebenAm,
      anspracheGesendetAm: vereinKontakt.anspracheGesendetAm,
      anspracheEmail: vereinKontakt.anspracheEmail,
      followupGesendetAm: vereinKontakt.followupGesendetAm,
      outreachAbgemeldetAm: vereinKontakt.outreachAbgemeldetAm,
      inaktivSeit: vereinKontakt.inaktivSeit,
      hatGueltigenLink: sql<boolean>`exists (select 1 from verein_vorschau_link l where l.verein_id = ${vereine.id} and l.widerrufen_am is null and l.gueltig_bis > ${jetzt})`,
    })
    .from(vereine)
    .innerJoin(vereinKontakt, eq(vereinKontakt.vereinId, vereine.id))
    .where(and(eq(vereine.status, "vorbereitung"), isNull(vereinKontakt.inaktivSeit)));
  let inaktiv = 0;
  for (const k of kandidaten) {
    if (!sollInaktivWerden(k, jetzt)) continue;
    await setzeVereinInaktiv(k.id, "Cron (keine Rückmeldung)");
    inaktiv++;
  }
  return { inaktiv };
}
