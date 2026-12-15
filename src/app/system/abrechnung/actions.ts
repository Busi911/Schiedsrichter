"use server";

import { fuehreUeberfuehrungAus, ueberfuehrungText } from "@/lib/mitglieder-daten";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { adminDb } from "@/db/admin";
import { vereine } from "@/db/schema";
import { betragNetto, type Tarif } from "@/lib/abrechnung";
import { berlinOffset, formatDatum } from "@/lib/format";
import { sendeZahlungBestaetigung } from "@/lib/zahlung-erinnerung";
import { requireSystemAdmin } from "@/lib/session";
import { schreibeProtokoll } from "@/lib/treuhand";
import { reaktiviereVerein, setzeVereinInaktiv } from "@/lib/verein-inaktiv";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const meldung = (art: "ok" | "fehler", text: string) => `/system/abrechnung?${art}=${encodeURIComponent(text.slice(0, 500))}`;

async function ladeVerein(formData: FormData) {
  const vereinId = String(formData.get("vereinId") ?? "");
  if (!UUID.test(vereinId)) redirect(meldung("fehler", "Verein fehlt."));
  const v = await adminDb.query.vereine.findFirst({ where: eq(vereine.id, vereinId) });
  if (!v) redirect(meldung("fehler", "Verein nicht gefunden."));
  return v;
}

// Tarif und "Sponsor übernimmt alles" (Vereinspreis + Werbeplatz) je Verein.
export async function tarifSpeichern(formData: FormData) {
  const session = await requireSystemAdmin();
  const v = await ladeVerein(formData);
  const tarif = String(formData.get("tarif") ?? "");
  if (tarif !== "befreit" && tarif !== "beta" && tarif !== "regulaer") redirect(meldung("fehler", "Unbekannter Tarif."));
  const sponsor = formData.get("sponsor") === "on";
  await adminDb.update(vereine).set({ tarif: tarif as Tarif, sponsorUebernimmt: sponsor, zahlungMailMarke: null }).where(eq(vereine.id, v.id));
  await schreibeProtokoll(v.id, "tarif_geaendert", session.user.email ?? "Systemadmin", `Tarif ${tarif}, Sponsor ${sponsor ? "übernimmt" : "nein"} (${betragNetto(tarif as Tarif, sponsor, v.vereinsverwaltungAktiv)} € netto)`);
  revalidatePath("/system/abrechnung");
  redirect(meldung("ok", `${v.name}: Tarif gespeichert.`));
}

// Add-on Vereinsverwaltung je Verein ein-/ausschalten (nur Systemadmin). Ändert den Jahresbetrag (betragNetto); die Mail-Marke bleibt, Daten bleiben beim Ausschalten erhalten.
export async function vereinsverwaltungSpeichern(formData: FormData) {
  const session = await requireSystemAdmin();
  const v = await ladeVerein(formData);
  const aktiv = formData.get("vereinsverwaltung") === "on";
  await adminDb.update(vereine).set({ vereinsverwaltungAktiv: aktiv }).where(eq(vereine.id, v.id));
  await schreibeProtokoll(v.id, "vereinsverwaltung_geaendert", session.user.email ?? "Systemadmin", `Vereinsverwaltung ${aktiv ? "an" : "aus"} (${betragNetto(v.tarif, v.sponsorUebernimmt, aktiv)} € netto im Jahr)`);
  // Beim Einschalten werden die Funktionsträger als Mitglieder übernommen (mit Duplikatprüfung, idempotent). Ein Fehler hier darf das Freischalten nicht kippen:
  // die Mitgliederseite bietet den Abgleich dann per Knopf an.
  let uebernahme = "";
  if (aktiv) {
    try {
      const ergebnis = await fuehreUeberfuehrungAus(v.id);
      uebernahme = ueberfuehrungText(ergebnis);
      await schreibeProtokoll(v.id, "mitglieder_ueberfuehrt", session.user.email ?? "Systemadmin", `Funktionsträger übernommen: ${uebernahme}`);
    } catch (err) {
      console.error("Überführung der Funktionsträger fehlgeschlagen:", err);
      uebernahme = "Übernahme der Funktionsträger fehlgeschlagen (auf der Mitgliederseite erneut versuchen)";
    }
  }
  revalidatePath("/system/abrechnung");
  redirect(meldung("ok", `${v.name}: Vereinsverwaltung ${aktiv ? "eingeschaltet" : "ausgeschaltet"}.${uebernahme ? ` ${uebernahme}.` : ""}`));
}

// Nach Zahlungseingang: Verein "bezahlt bis" setzen. Frist und Mail-Marke werden zurückgesetzt, die Sperre (falls aktiv) ist damit sofort weg.
export async function alsBezahltMarkieren(formData: FormData) {
  const session = await requireSystemAdmin();
  const v = await ladeVerein(formData);
  const datum = String(formData.get("bis") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) redirect(meldung("fehler", "Bitte ein Datum angeben."));
  const bis = new Date(`${datum}T23:59:59${berlinOffset(datum)}`);
  if (Number.isNaN(bis.getTime()) || bis.getTime() < Date.now()) redirect(meldung("fehler", "Das Datum muss in der Zukunft liegen."));
  await adminDb.update(vereine).set({ zahlungBis: bis, zahlungFaelligAm: null, zahlungMailMarke: null }).where(eq(vereine.id, v.id));
  await schreibeProtokoll(v.id, "zahlung_erfasst", session.user.email ?? "Systemadmin", `Bezahlt bis ${formatDatum(bis)}`);
  // Ein wegen Nichtzahlung inaktiv gesetzter Verein ist mit der Zahlung sofort wieder aktiv (vor der Bestätigungsmail, die nur an aktive Vereine geht).
  const warInaktiv = v.status === "inaktiv";
  if (warInaktiv) await reaktiviereVerein(v.id, session.user.email ?? "Systemadmin");
  const mails = await sendeZahlungBestaetigung(v.id);
  revalidatePath("/system/abrechnung");
  redirect(meldung("ok", `${v.name}: bezahlt bis ${formatDatum(bis)}.${warInaktiv ? " Wieder aktiv." : ""}${mails ? ` Bestätigung an ${mails} Empfänger gesendet.` : ""}`));
}

// Erstes Zahlungsziel je Verein verschieben (z.B. Beta für diesen Verein verlängern). Leeres Datum = Standard (Beta-Tester: 31.12.2026). Gilt nur, solange noch nichts bezahlt ist.
export async function zahlungszielSetzen(formData: FormData) {
  const session = await requireSystemAdmin();
  const v = await ladeVerein(formData);
  const datum = String(formData.get("ziel") ?? "");
  let ziel: Date | null = null;
  if (datum) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) redirect(meldung("fehler", "Bitte ein Datum angeben."));
    ziel = new Date(`${datum}T23:59:59${berlinOffset(datum)}`);
    if (Number.isNaN(ziel.getTime())) redirect(meldung("fehler", "Ungültiges Datum."));
  }
  await adminDb.update(vereine).set({ zahlungFaelligAm: ziel, zahlungMailMarke: null }).where(eq(vereine.id, v.id));
  await schreibeProtokoll(v.id, "zahlungsziel_geaendert", session.user.email ?? "Systemadmin", ziel ? `Zahlungsziel ${formatDatum(ziel)}` : "Zahlungsziel auf Standard");
  revalidatePath("/system/abrechnung");
  redirect(meldung("ok", `${v.name}: ${ziel ? `Zahlungsziel ${formatDatum(ziel)}` : "Zahlungsziel auf Standard zurückgesetzt"}.`));
}

// Notbremse: Sperre für diesen Verein aussetzen bzw. wieder scharf stellen (z.B. Zahlungsziel individuell verlängert).
export async function sperreUmschalten(formData: FormData) {
  const session = await requireSystemAdmin();
  const v = await ladeVerein(formData);
  await adminDb.update(vereine).set({ zahlungSperreAus: !v.zahlungSperreAus }).where(eq(vereine.id, v.id));
  await schreibeProtokoll(v.id, v.zahlungSperreAus ? "sperre_scharf" : "sperre_ausgesetzt", session.user.email ?? "Systemadmin");
  revalidatePath("/system/abrechnung");
  redirect(meldung("ok", `${v.name}: Sperre ${v.zahlungSperreAus ? "wieder aktiv" : "ausgesetzt"}.`));
}

// Verein inaktiv setzen (z.B. Rechnung nicht bezahlt): Zugang gesperrt, öffentliche Seite weg, kein Abruf, keine Mails. Daten bleiben (lib/verein-inaktiv.ts).
export async function inaktivSetzen(formData: FormData) {
  const session = await requireSystemAdmin();
  const v = await ladeVerein(formData);
  if (v.status !== "aktiv" || v.istDemo) redirect(meldung("fehler", `${v.name} ist nicht aktiv.`));
  await setzeVereinInaktiv(v.id, session.user.email ?? "Systemadmin", "Abrechnung (z.B. Rechnung nicht bezahlt)");
  revalidatePath("/system/abrechnung");
  revalidatePath("/system/vereine");
  redirect(meldung("ok", `${v.name}: inaktiv gesetzt.`));
}

// Inaktiven Verein ohne Zahlung wieder freischalten.
export async function reaktivieren(formData: FormData) {
  const session = await requireSystemAdmin();
  const v = await ladeVerein(formData);
  if (v.status !== "inaktiv") redirect(meldung("fehler", `${v.name} ist nicht inaktiv.`));
  await reaktiviereVerein(v.id, session.user.email ?? "Systemadmin");
  revalidatePath("/system/abrechnung");
  revalidatePath("/system/vereine");
  redirect(meldung("ok", `${v.name}: wieder aktiv.`));
}
