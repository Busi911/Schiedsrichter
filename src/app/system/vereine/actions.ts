"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { adminDb } from "@/db/admin";
import { ligaVereine, nuligaVereinsindex, users, vereine, vereinKontakt } from "@/db/schema";
import { requireSystemAdmin } from "@/lib/session";
import { legeVereinMitAdminAn } from "@/lib/verein-anlegen";
import {
  beendeTreuhand,
  loescheVereinOhnePersonen,
  loescheVorbereitungsVerein,
  starteTreuhand,
  uebergebeVerein,
  vereinVorbereiten as vereinVorbereitenLib,
} from "@/lib/treuhand";
import { reaktiviereVerein, setzeVereinInaktiv } from "@/lib/verein-inaktiv";
import { erzeugeVorschauLink, widerrufeVorschauLink } from "@/lib/verein-vorschau";
import { sendMail } from "@/lib/mailer";
import { emailAlsHtml, emailAlsText } from "@/lib/email-layout";
import { uebergabeInhalt } from "@/lib/uebergabe-mail";
import { fuehreNuligaEinrichtungAus } from "@/lib/nuliga/einrichtung";
import { holeNuligaHtml } from "@/lib/nuliga/client";
import { aktualisiereVereinsindex } from "@/lib/nuliga/vereinsindex";
import { schreibeProtokoll } from "@/lib/treuhand";
import { normalisiereInstagram } from "@/lib/verein-ansprache";

export async function vereinErstellen(formData: FormData) {
  await requireSystemAdmin();

  const vereinsname = formData.get("vereinsname");
  const adminName = formData.get("adminName");
  const adminEmail = formData.get("adminEmail");

  if (
    typeof vereinsname !== "string" ||
    !vereinsname.trim() ||
    typeof adminName !== "string" ||
    !adminName.trim() ||
    typeof adminEmail !== "string" ||
    !adminEmail.trim()
  ) {
    throw new Error("Bitte alle Felder ausfüllen.");
  }

  await legeVereinMitAdminAn(vereinsname, adminName, adminEmail);

  revalidatePath("/system/vereine");
}

const text = (formData: FormData, name: string) => {
  const wert = formData.get(name);
  return typeof wert === "string" ? wert.trim() : "";
};

// Verein ohne Admin anlegen und direkt zum Einrichten wechseln.
export async function vereinVorbereiten(formData: FormData) {
  const session = await requireSystemAdmin();
  const id = await vereinVorbereitenLib(session.user.id, text(formData, "vereinsname"));
  await starteTreuhand(session.user.id, id, "einrichtung");
  redirect("/admin");
}

// Wechsel in einen Verein: im Vorbereitungs-Modus zum Einrichten, sonst nur
// mit gültiger Support-Freigabe des Vereins (prüft starteTreuhand).
export async function treuhandStarten(formData: FormData) {
  const session = await requireSystemAdmin();
  const vereinId = text(formData, "vereinId");
  const [v] = await adminDb.select({ status: vereine.status }).from(vereine).where(eq(vereine.id, vereinId));
  if (!v) throw new Error("Verein nicht gefunden.");
  await starteTreuhand(
    session.user.id,
    vereinId,
    v.status === "vorbereitung" ? "einrichtung" : "support"
  );
  redirect("/admin");
}

// "Zurück ins System" (Banner im Admin-Bereich).
export async function treuhandBeenden() {
  const session = await requireSystemAdmin();
  await beendeTreuhand(session.user.id);
  redirect("/system/vereine");
}

// Übergabe an den echten Vereinsadmin: danach hat der Systemadmin keinen
// Zugriff mehr auf den Verein.
export async function vereinUebergeben(formData: FormData) {
  const session = await requireSystemAdmin();
  const { vereinName, adminEmail } = await uebergebeVerein(
    session.user.id,
    text(formData, "vereinId"),
    text(formData, "adminName"),
    text(formData, "adminEmail")
  );
  // Erst nach der Übergabe (Verein ist jetzt aktiv, die Mail-Sperre gilt nicht
  // mehr). Scheitert der Versand, bleibt die Übergabe bestehen.
  try {
    const inhalt = uebergabeInhalt(vereinName, adminEmail);
    await sendMail(
      adminEmail,
      `Dein Verein ${vereinName} ist eingerichtet`,
      emailAlsText(inhalt),
      emailAlsHtml(inhalt)
    );
  } catch (err) {
    console.error("Übergabe-Mail konnte nicht gesendet werden:", err);
  }
  revalidatePath("/system/vereine");
  redirect("/system/vereine");
}

// Geheimer Vorschau-Link für einen Verein in Vorbereitung (Demo für Dritte).
export async function vorschauLinkErzeugen(formData: FormData) {
  const session = await requireSystemAdmin();
  const vereinId = text(formData, "vereinId");
  const [v] = await adminDb.select({ status: vereine.status }).from(vereine).where(eq(vereine.id, vereinId));
  if (v?.status !== "vorbereitung") throw new Error("Nur für Vereine in Vorbereitung.");
  await erzeugeVorschauLink(vereinId, Number(text(formData, "tage")), session.user.email ?? session.user.id);
  revalidatePath("/system/vereine");
}

export async function vorschauLinkWiderrufen(formData: FormData) {
  const session = await requireSystemAdmin();
  await widerrufeVorschauLink(text(formData, "linkId"), session.user.email ?? session.user.id);
  revalidatePath("/system/vereine");
}

// Aktiver Verein ohne jede Person (Überbleibsel eines Fehlers) endgültig löschen.
export async function vereinOhnePersonenLoeschen(formData: FormData) {
  const session = await requireSystemAdmin();
  await loescheVereinOhnePersonen(session.user.id, text(formData, "vereinId"));
  revalidatePath("/system/vereine");
}

// Alle aktiven Vereine ohne jede Person auf einmal löschen.
export async function leereVereineLoeschen() {
  const session = await requireSystemAdmin();
  const leer = await adminDb
    .select({ id: vereine.id })
    .from(vereine)
    .where(and(eq(vereine.status, "aktiv"), eq(vereine.istDemo, false), sql`not exists (select 1 from "user" u where u.verein_id = ${vereine.id})`));
  for (const v of leer) await loescheVereinOhnePersonen(session.user.id, v.id);
  revalidatePath("/system/vereine");
}

// Verein in Vorbereitung endgültig löschen (z.B. Test oder Abbruch). Übergebene Vereine nie.
export async function vorbereitungsVereinLoeschen(formData: FormData) {
  const session = await requireSystemAdmin();
  await loescheVorbereitungsVerein(session.user.id, text(formData, "vereinId"));
  revalidatePath("/system/vereine");
}

// Vereinsindex von Hand neu laden (sonst täglich per Cron).
export async function vereinsindexAktualisieren() {
  await requireSystemAdmin();
  const r = await aktualisiereVereinsindex({ db: adminDb, holeHtml: holeNuligaHtml, frist: Date.now() + 50_000 });
  const params = new URLSearchParams({
    index: `${r.vereine} Vereine aus ${r.regionen} Bezirken${r.vollstaendig ? "" : " (unvollständig, bitte erneut)"}${r.warnungen.length ? ` · ${r.warnungen[0]}` : ""}`,
  });
  revalidatePath("/system/vereine");
  redirect(`/system/vereine?${params.toString()}`);
}

// Verein aus dem nuLiga-Index im Hintergrund einrichten (Vorbereitung, unsichtbar, keine Mails): Verein
// anlegen, Vereinsseite lesen (Hallen), Mannschaften/Spiele laden, Termine anlegen — und eine Checkliste
// liefern, was automatisch geklappt hat und was ein Mensch prüfen muss. Nichts davon ist öffentlich,
// bis der Verein übergeben wird.
export async function vereinAusNuligaEinrichten(formData: FormData) {
  const session = await requireSystemAdmin();
  const clubId = text(formData, "clubId");
  const verband = text(formData, "verband") || "HHV";
  const [eintrag] = await adminDb
    .select()
    .from(nuligaVereinsindex)
    .where(and(eq(nuligaVereinsindex.verband, verband), eq(nuligaVereinsindex.clubId, clubId)));
  if (!eintrag) throw new Error("Verein nicht im Index gefunden.");
  const schonDa = await adminDb.query.ligaVereine.findFirst({
    where: and(eq(ligaVereine.verband, verband), eq(ligaVereine.nuligaClubId, clubId)),
    columns: { id: true },
  });
  if (schonDa) throw new Error("Dieser Verein ist bereits eingerichtet.");

  const vereinId = await vereinVorbereitenLib(session.user.id, eintrag.name);
  const schritte = await fuehreNuligaEinrichtungAus({ vereinId, clubId, indexName: eintrag.name, verband });
  await schreibeProtokoll(
    vereinId,
    "einrichtung_automatisch",
    session.user.email ?? session.user.id,
    schritte.map((x) => `${x.label}: ${x.status}`).join("; ")
  );
  revalidatePath("/system/vereine");
  const params = new URLSearchParams({ einrichtung: JSON.stringify({ verein: eintrag.name, vereinId, schritte }) });
  redirect(`/system/vereine?${params.toString()}`);
}

// Ansprache eines Vereins in Vorbereitung (Instagram von Hand, siehe lib/verein-ansprache.ts): interne Notizen
// des Systemadmins, nie für den Verein sichtbar (Tabelle verein_kontakt, nur adminDb).
async function pruefeVorbereitung(vereinId: string) {
  const [v] = await adminDb.select({ status: vereine.status }).from(vereine).where(eq(vereine.id, vereinId));
  if (v?.status !== "vorbereitung") throw new Error("Nur für Vereine in Vorbereitung.");
}

export async function kontaktSpeichern(formData: FormData) {
  const session = await requireSystemAdmin();
  const vereinId = text(formData, "vereinId");
  await pruefeVorbereitung(vereinId);
  const roh = text(formData, "instagram");
  const instagram = roh ? normalisiereInstagram(roh)?.name : null;
  if (roh && !instagram) throw new Error("Der Instagram-Name ist ungültig (nur Buchstaben, Ziffern, Punkt, Unterstrich).");
  const notiz = text(formData, "notiz").slice(0, 1000) || null;
  await adminDb
    .insert(vereinKontakt)
    .values({ vereinId, instagram: instagram ?? null, notiz })
    .onConflictDoUpdate({ target: vereinKontakt.vereinId, set: { instagram: instagram ?? null, notiz } });
  revalidatePath("/system/vereine");
  void session;
}

export async function kontaktAngeschrieben(formData: FormData) {
  const session = await requireSystemAdmin();
  const vereinId = text(formData, "vereinId");
  const zuruecksetzen = text(formData, "zuruecksetzen") === "1";
  await pruefeVorbereitung(vereinId);
  const angeschriebenAm = zuruecksetzen ? null : new Date();
  await adminDb
    .insert(vereinKontakt)
    .values({ vereinId, angeschriebenAm })
    .onConflictDoUpdate({ target: vereinKontakt.vereinId, set: { angeschriebenAm } });
  await schreibeProtokoll(
    vereinId,
    zuruecksetzen ? "ansprache_zurueckgesetzt" : "ansprache_angeschrieben",
    session.user.email ?? session.user.id,
    zuruecksetzen ? undefined : "Instagram (von Hand)"
  );
  revalidatePath("/system/vereine");
}

// Starthilfe für einen BEREITS registrierten (aktiven) Verein, der sich selbst angelegt hat und nicht weitergekommen ist: dieselbe
// automatische Einrichtung wie bei "Automatisch einrichten", aber OHNE Zugriff auf den Verein (nur adminDb, kein Treuhand-Wechsel) und
// nicht zerstörend (eigene Spielhallen, Mannschaften und Logo bleiben). Still: keine Mail an den Verein.
export async function starthilfeImportieren(formData: FormData) {
  const session = await requireSystemAdmin();
  const vereinId = text(formData, "vereinId");
  const clubId = text(formData, "clubId");
  const [verein] = await adminDb.select({ name: vereine.name, status: vereine.status }).from(vereine).where(eq(vereine.id, vereinId));
  if (!verein) throw new Error("Verein nicht gefunden.");
  if (verein.status !== "aktiv") throw new Error("Die Starthilfe ist für aktive Vereine gedacht (Vereine in Vorbereitung richtest du mit „Einrichten“ ein).");
  const [eintrag] = await adminDb
    .select()
    .from(nuligaVereinsindex)
    .where(and(eq(nuligaVereinsindex.verband, text(formData, "verband") || "HHV"), eq(nuligaVereinsindex.clubId, clubId)));
  if (!eintrag) throw new Error("Verein nicht im nuLiga-Index gefunden.");
  const verband = eintrag.verband;
  const belegt = await adminDb.query.ligaVereine.findFirst({
    where: and(eq(ligaVereine.verband, verband), eq(ligaVereine.nuligaClubId, clubId)),
    columns: { vereinId: true },
  });
  if (belegt && belegt.vereinId !== vereinId) throw new Error("Diese nuLiga-Vereins-ID gehört schon zu einem anderen Verein.");

  const schritte = await fuehreNuligaEinrichtungAus({ vereinId, clubId, indexName: verein.name, verband });
  await schreibeProtokoll(
    vereinId,
    "starthilfe_nuliga",
    session.user.email ?? session.user.id,
    `nuLiga ${eintrag.name} (club ${clubId}): ` + schritte.map((x) => `${x.label}: ${x.status}`).join("; ")
  );
  revalidatePath("/system/gesundheit");
  const params = new URLSearchParams({ starthilfe: JSON.stringify({ verein: verein.name, vereinId, schritte }) });
  redirect(`/system/gesundheit?${params.toString()}`);
}

// Verein "inaktiv" setzen: in Vorbereitung (keine Rückmeldung) oder aktiv (z.B. Rechnung nicht bezahlt). Nichts wird gelöscht, jederzeit reaktivierbar.
export async function vereinInaktivSetzen(formData: FormData) {
  const session = await requireSystemAdmin();
  await setzeVereinInaktiv(text(formData, "vereinId"), session.user.email ?? session.user.id);
  revalidatePath("/system/vereine");
  revalidatePath("/system/abrechnung");
}

// Reaktivieren: in Vorbereitung neuer 7-Tage-Vorschau-Link, ein inaktiv gesetzter aktiver Verein wird wieder aktiv; der nächste Sync-Lauf lädt die Daten nach.
export async function vereinReaktivieren(formData: FormData) {
  const session = await requireSystemAdmin();
  await reaktiviereVerein(text(formData, "vereinId"), session.user.email ?? session.user.id);
  revalidatePath("/system/vereine");
  revalidatePath("/system/abrechnung");
}

// Reparatur für einen AKTIVEN Verein ohne Admin (sollte nie vorkommen): eine vorhandene Person des Vereins (per E-Mail) zum Admin machen
// oder eine neue Person als Admin anlegen. Eine E-Mail eines anderen Vereins wird nie angefasst ("user" hat kein RLS: Verein immer prüfen).
export async function vereinAdminFestlegen(formData: FormData) {
  const session = await requireSystemAdmin();
  const vereinId = text(formData, "vereinId");
  const email = text(formData, "email").toLowerCase();
  const name = text(formData, "name");
  if (!email) throw new Error("Bitte die E-Mail-Adresse angeben.");
  const [v] = await adminDb.select({ id: vereine.id }).from(vereine).where(eq(vereine.id, vereinId));
  if (!v) throw new Error("Verein nicht gefunden.");
  const [vorhanden] = await adminDb.select({ id: users.id, vereinId: users.vereinId }).from(users).where(sql`lower(${users.email}) = ${email}`).limit(1);
  if (vorhanden) {
    if (vorhanden.vereinId !== vereinId) throw new Error("Diese E-Mail-Adresse gehört zu einem anderen Verein oder Zugang.");
    await adminDb.update(users).set({ istAdmin: true }).where(and(eq(users.id, vorhanden.id), eq(users.vereinId, vereinId)));
  } else {
    if (!name) throw new Error("Für eine neue Person bitte auch den Namen angeben.");
    await adminDb.insert(users).values({ email, name, vereinId, istAdmin: true });
  }
  await schreibeProtokoll(vereinId, "admin_festgelegt", session.user.email ?? session.user.id, email);
  revalidatePath("/system/vereine");
}
