"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { requireAdminSchreibzugriff } from "@/lib/session";
import { withTenant } from "@/db";
import { adminDb } from "@/db/admin";
import { ligaMannschaften, ligaVereine, ligaVereinLogos, ligaVereinZusatzquellen, stammdatenAenderungen, vereine } from "@/db/schema";
import { hexZuFarbton } from "@/lib/liga-farbe";
import { ermittleFarbton, LogoFehler, verarbeiteLogo } from "@/lib/liga-logo";
import { holeNuligaHtml } from "@/lib/nuliga/client";
import { legeLigaVereinAn } from "@/lib/nuliga/sync";
import { synchronisiereAlleQuellen } from "@/lib/liga-sync-quellen";
import { schreibeProtokoll, setzeSupportFreigabe } from "@/lib/treuhand";
import { benachrichtigeSystemAdminsUeberSupportFreigabe } from "@/lib/system-admin-benachrichtigung";
import { holeHandballNetApi } from "@/lib/handball-net/client";
import { uebernehmeLigaSpiele } from "@/lib/liga-uebernahme";
import { signOut } from "@/auth";
import { verbieteImDemo } from "@/lib/demo-verein";
import { pruefeHttpsUrl } from "@/lib/beitritt";
import { FeedFehler, pruefeFeedUrl } from "@/lib/neuigkeiten";
import { aktualisiereNeuigkeiten, loescheNeuigkeiten } from "@/lib/neuigkeiten-daten";
import { geaenderteStammdaten, GESPERRTE_FELDER, istStammdatenFeld, pruefeStammdatenWert, STAMMDATEN_FELDER } from "@/lib/stammdaten-felder";
import { verbieteGesperrteAenderung } from "@/lib/stammdaten-sperre";
import { bereinigeMannschaftsAuswahl, pruefeZusatzClubId, istNurErgaenzung } from "@/lib/nuliga/zusatzquellen";
import { benachrichtigeSystemAdminsUeberStammdatenAntrag } from "@/lib/system-admin-benachrichtigung";

export async function vereinsdatenSpeichern(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  const vereinId = session.user.vereinId!;

  const strasse = formData.get("strasse");
  const plz = formData.get("plz");
  const ort = formData.get("ort");
  const rechnungEmail = formData.get("rechnungEmail");
  const rechnungAnsprechpartner = formData.get("rechnungAnsprechpartner");
  if (
    typeof strasse !== "string" ||
    typeof plz !== "string" ||
    typeof ort !== "string"
  ) {
    throw new Error("Ungültige Adresse.");
  }
  const email = typeof rechnungEmail === "string" ? rechnungEmail.trim().toLowerCase() : "";
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Die Rechnungs-E-Mail-Adresse ist ungültig.");

  await withTenant(vereinId, (tx) =>
    tx
      .update(vereine)
      .set({
        strasse: strasse.trim() || null,
        plz: plz.trim() || null,
        ort: ort.trim() || null,
        rechnungEmail: email || null,
        rechnungAnsprechpartner: typeof rechnungAnsprechpartner === "string" ? rechnungAnsprechpartner.trim().slice(0, 120) || null : null,
      })
      .where(eq(vereine.id, vereinId))
  );

  revalidatePath("/admin/einstellungen");
}

// Bedarf je Dienst und Veranstaltung speichert jetzt das gemeinsame Dienste-Formular (festenDienstSpeichern in
// eigene-dienste-actions.ts); hier bleibt nur der Schalter für die Rundmail bei unbesetzten Diensten.
export async function diensteBroadcastSpeichern(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  const vereinId = session.user.vereinId!;
  const offeneDiensteBroadcastAktiviert = formData.get("offeneDiensteBroadcastAktiviert") === "on";
  await withTenant(vereinId, (tx) =>
    tx.update(vereine).set({ offeneDiensteBroadcastAktiviert }).where(eq(vereine.id, vereinId))
  );
  revalidatePath("/admin/einstellungen");
}

// Extra-Punkt "Training" (Wochenplan, Ausfälle, freie Hallenzeiten) für ALLE Personen des Vereins sichtbar; aus = nur Admins und Trainer
// (siehe lib/training-ausfall.ts darfTrainingSehen). Die Info-Mail an Trainer hängt daran nicht (persönlicher Schalter im Profil).
// Zweiter Schalter: Reiter "Training" in der ÖFFENTLICHEN Vereins-App (training_oeffentlich, nur Zeiten und Ausfälle, lib/training-oeffentlich.ts).
export async function trainingSichtbarkeitSpeichern(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  const vereinId = session.user.vereinId!;
  const trainingFuerAlleSichtbar = formData.get("trainingFuerAlleSichtbar") === "on";
  const trainingOeffentlich = formData.get("trainingOeffentlich") === "on";
  await withTenant(vereinId, (tx) =>
    tx.update(vereine).set({ trainingFuerAlleSichtbar, trainingOeffentlich }).where(eq(vereine.id, vereinId))
  );
  revalidatePath("/admin/einstellungen");
  revalidatePath("/profil/training");
  revalidatePath("/verein", "layout");
}

// Neuigkeiten aus dem Feed (RSS/Atom) der Vereinshomepage abonnieren: Schalter + Feed-Adresse. Aus = keine Seite, kein Reiter, kein Abruf;
// gespeicherte Einträge bleiben. Eine NEUE Adresse ersetzt die alten Einträge. Beim Speichern wird einmal sofort abgerufen, damit man
// das Ergebnis (oder den Fehler) gleich sieht; danach holt der Cron stündlich nach.
export async function neuigkeitenSpeichern(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  const vereinId = session.user.vereinId!;
  await verbieteImDemo(vereinId); // ruft eine fremde Adresse ab
  const aktiv = formData.get("neuigkeitenAktiv") === "on";
  const rohUrl = String(formData.get("neuigkeitenFeedUrl") ?? "").trim();
  let url: string | null = null;
  if (rohUrl || aktiv) {
    try {
      url = pruefeFeedUrl(rohUrl);
    } catch (err) {
      if (err instanceof FeedFehler) redirect(`/admin/einstellungen?neuigkeitenFehler=${encodeURIComponent(err.message)}#neuigkeiten`);
      throw err;
    }
  }
  const alt = await withTenant(vereinId, (tx) => tx.query.vereine.findFirst({ where: eq(vereine.id, vereinId), columns: { neuigkeitenFeedUrl: true } }));
  const geaendert = (alt?.neuigkeitenFeedUrl ?? null) !== url;
  await withTenant(vereinId, (tx) =>
    tx
      .update(vereine)
      .set({ neuigkeitenAktiv: aktiv, neuigkeitenFeedUrl: url, ...(geaendert && { neuigkeitenAbgerufenAm: null, neuigkeitenFehler: null }) })
      .where(eq(vereine.id, vereinId))
  );
  if (geaendert) await loescheNeuigkeiten(vereinId);
  await schreibeProtokoll(vereinId, "neuigkeiten_gespeichert", session.user.email ?? session.user.id, `${aktiv ? "an" : "aus"}${url ? `, ${new URL(url).hostname}` : ""}`);
  const r = aktiv && url ? await aktualisiereNeuigkeiten(vereinId) : null;
  revalidatePath("/admin/einstellungen");
  revalidatePath("/admin", "layout");
  revalidatePath("/verein", "layout");
  const meldung = !r ? "" : r.ok ? `&neuigkeitenOk=${r.anzahl}` : `&neuigkeitenFehler=${encodeURIComponent(r.fehler)}`;
  redirect(`/admin/einstellungen?neuigkeitenGespeichert=1${meldung}#neuigkeiten`);
}

// Feed sofort neu abrufen (statt auf den stündlichen Abruf zu warten).
export async function neuigkeitenJetztAbrufen() {
  const session = await requireAdminSchreibzugriff();
  const vereinId = session.user.vereinId!;
  await verbieteImDemo(vereinId);
  const r = await aktualisiereNeuigkeiten(vereinId);
  revalidatePath("/admin/einstellungen");
  revalidatePath("/verein", "layout");
  redirect(`/admin/einstellungen?${r.ok ? `neuigkeitenOk=${r.anzahl}` : `neuigkeitenFehler=${encodeURIComponent(r.fehler)}`}#neuigkeiten`);
}

// Vereinstermine (Sitzungen u.ä.) einschalten: aus = keine Menüpunkte, Seiten und Mails dazu; bestehende Termine bleiben erhalten.
export async function vereinstermineSpeichern(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  const vereinId = session.user.vereinId!;
  const vereinstermineAktiv = formData.get("vereinstermineAktiv") === "on";
  await withTenant(vereinId, (tx) =>
    tx.update(vereine).set({ vereinstermineAktiv }).where(eq(vereine.id, vereinId))
  );
  revalidatePath("/admin/einstellungen");
  revalidatePath("/admin", "layout");
  revalidatePath("/profil", "layout");
}

// Online-Beitritt (öffentliches Formular /verein/[slug]/beitritt, nur mit Add-on Vereinsverwaltung): ein-/ausschalten und Link zur Satzung (https, optional).
export async function beitrittEinstellungenSpeichern(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  const vereinId = session.user.vereinId!;
  const v = await withTenant(vereinId, (tx) => tx.query.vereine.findFirst({ where: eq(vereine.id, vereinId), columns: { vereinsverwaltungAktiv: true } }));
  if (!v?.vereinsverwaltungAktiv) throw new Error("Die Vereinsverwaltung ist für diesen Verein nicht freigeschaltet.");
  const link = pruefeHttpsUrl(String(formData.get("satzungUrl") ?? ""));
  if ("fehler" in link) throw new Error(link.fehler);
  const beitrittAktiv = formData.get("beitrittAktiv") === "on";
  await withTenant(vereinId, (tx) => tx.update(vereine).set({ beitrittAktiv, satzungUrl: link.url }).where(eq(vereine.id, vereinId)));
  revalidatePath("/admin/einstellungen");
  revalidatePath("/admin/mitglieder");
  revalidatePath("/verein", "layout");
}

// Mail an den Vereinsadmin bei verlegten Spielen/neuen Ergebnissen (egal ob aus dem Hallenplan-Import oder
// den öffentlichen Liga-Daten).
export async function spielplanBenachrichtigungSpeichern(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  const vereinId = session.user.vereinId!;
  const aktiv = formData.get("rundenspielAenderungenBenachrichtigungAktiviert") === "on";
  await withTenant(vereinId, (tx) =>
    tx
      .update(vereine)
      .set({ rundenspielAenderungenBenachrichtigungAktiviert: aktiv })
      .where(eq(vereine.id, vereinId))
  );
  revalidatePath("/admin/einstellungen");
  redirect("/admin/einstellungen");
}

// Namen der eigenen Spielhallen (siehe lib/hallenplan-abgleich.ts, istEigeneHalle):
// eigenes Formular, unabhängig vom (auslaufenden) nuLiga-Hallenplan-Import.
export async function eigeneHallenNamenSpeichern(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  const vereinId = session.user.vereinId!;
  const roh = formData.get("eigeneHallenNamen");
  const eigeneHallenNamen = typeof roh === "string" && roh.trim() ? roh.trim().slice(0, 500) : null;
  // Bewusst NICHT gesperrt (lib/stammdaten-felder.ts GESPERRTE_FELDER): die Hallennamen legen nur fest, welche Heimspiele NEU angelegt werden.
  await withTenant(vereinId, (tx) =>
    tx.update(vereine).set({ eigeneHallenNamen }).where(eq(vereine.id, vereinId))
  );
  // Mit den Hallennamen sind die Heimspiele erkennbar: sofort Termine anlegen.
  await uebernahmeNachEinrichtung(vereinId);
  revalidatePath("/admin/einstellungen");
  redirect("/admin/einstellungen");
}

// Gefahrenzone: löscht den kompletten Verein UNWIDERRUFLICH — alle
// abhängigen Daten (Funktionsträger, Mannschaften, Hallen, Trainingszeiten,
// Termine, Zuordnungen, ...) hängen per onDelete: cascade an vereine.id
// (siehe db/schema.ts) und verschwinden mit einem einzigen DELETE
// automatisch mit, inklusive der eigenen user-Zeile des ausführenden
// Admins. Deshalb danach zwingend signOut() statt nur redirect() — die
// bestehende JWT-Session verweist sonst auf einen nicht mehr existierenden
// User. Der Vereinsname muss zur Bestätigung exakt eingetippt werden (siehe
// VereinLoeschenDialog), ein einfaches window.confirm() reicht bei diesem
// Ausmaß an Datenverlust nicht.
export async function vereinLoeschen(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  await verbieteImDemo(session.user.vereinId);
  const vereinId = session.user.vereinId!;

  const bestaetigterName = formData.get("bestaetigterVereinsname");
  const verein = await withTenant(vereinId, (tx) =>
    tx.query.vereine.findFirst({
      where: eq(vereine.id, vereinId),
      columns: { name: true },
    })
  );
  if (
    typeof bestaetigterName !== "string" ||
    !verein ||
    bestaetigterName !== verein.name
  ) {
    throw new Error("Vereinsname stimmt nicht überein — nichts gelöscht.");
  }

  await withTenant(vereinId, (tx) =>
    tx.delete(vereine).where(eq(vereine.id, vereinId))
  );

  await signOut({ redirectTo: "/" });
}

// Öffentliche Vereinsseite (/verein/[slug]): nuLiga-Vereins-ID hinterlegen
// und sofort synchronisieren. Mannschaften/Spielpläne/Tabellen kommen aus
// nuLiga (siehe src/lib/nuliga) und werden danach per Cron aktuell gehalten.
// Höchstzahl automatischer Folgeläufe (je ~45 s): schützt vor Endlosschleifen,
// falls ein Lauf wider Erwarten nie vollständig wird.
const MAX_AUTO_RUNDEN = 6;

// Nach dem Einrichten (Vereins-IDs gespeichert, Spielhallen eingetragen) sofort die fehlenden künftigen
// Heimspiele als Termine anlegen, statt auf den stündlichen Cron zu warten. Nur wenn die Übernahme beim
// Verein an ist; ein Fehler hier darf das Speichern nie verhindern (der Cron holt es sonst nach).
async function uebernahmeNachEinrichtung(vereinId: string, bis?: number): Promise<void> {
  if (bis !== undefined && Date.now() > bis) return;
  try {
    const [v] = await adminDb.select({ aktiv: vereine.ligaUebernahmeAktiv }).from(vereine).where(eq(vereine.id, vereinId));
    if (!v?.aktiv) return;
    const [lv] = await adminDb.select({ id: ligaVereine.id }).from(ligaVereine).where(eq(ligaVereine.vereinId, vereinId));
    if (!lv) return;
    await uebernehmeLigaSpiele(vereinId, "Einrichtung");
  } catch (err) {
    console.error("Sofort-Übernahme nach der Einrichtung fehlgeschlagen:", err);
  }
}

export async function oeffentlicheSeiteSpeichern(formData: FormData) {
  const startZeit = Date.now();
  const session = await requireAdminSchreibzugriff();
  await verbieteImDemo(session.user.vereinId);
  const vereinId = session.user.vereinId!;

  const feld = (n: string) => {
    const roh = formData.get(n);
    return typeof roh === "string" ? roh.trim() : "";
  };
  const clubId = feld("nuligaClubId");
  const handballNetClubId = feld("handballNetClubId");
  const handballNetTeamIds = feld("handballNetTeamIds");
  if (clubId && !/^\d{1,10}$/.test(clubId)) {
    throw new Error("Die nuLiga-Vereins-ID besteht nur aus Ziffern (z.B. 69723).");
  }
  if (handballNetClubId && !/^[a-z0-9]{3,20}$/i.test(handballNetClubId)) {
    throw new Error("Die handball.net-Vereins-ID besteht aus Buchstaben/Ziffern (z.B. 0b8y490).");
  }
  if (handballNetTeamIds && !/^\d+([\s,;]+\d+)*$/.test(handballNetTeamIds)) {
    throw new Error("Team-IDs bitte als Zahlen, durch Komma getrennt (z.B. 69770, 69771).");
  }
  if (!clubId && !handballNetClubId && !handballNetTeamIds) {
    throw new Error("Bitte mindestens eine Vereins-ID (nuLiga oder handball.net) angeben.");
  }

  const verein = await withTenant(vereinId, (tx) =>
    tx.query.vereine.findFirst({ where: eq(vereine.id, vereinId), columns: { name: true } })
  );
  if (!verein) throw new Error("Verein nicht gefunden.");

  const bestehend = await adminDb.query.ligaVereine.findFirst({ where: eq(ligaVereine.vereinId, vereinId) });
  await verbieteGesperrteAenderung(
    session,
    vereinId,
    geaenderteStammdaten(
      {
        nuligaClubId: bestehend?.nuligaClubId,
        handballNetClubId: bestehend?.handballNetClubId,
        handballNetTeamIds: bestehend?.handballNetTeamIds,
      },
      { nuligaClubId: clubId, handballNetClubId, handballNetTeamIds }
    )
  );

  const { id } = await legeLigaVereinAn(adminDb, {
    vereinId,
    nuligaClubId: clubId || null,
    handballNetClubId: handballNetClubId || null,
    handballNetTeamIds: handballNetTeamIds || null,
    name: verein.name,
  });
  // Frist deutlich unter maxDuration (60 s der Einstellungsseite): bleibt
  // etwas liegen, endet der Lauf als "teilweise" und ein weiterer Klick (oder
  // der Cron) setzt fort, statt vom Serverless-Limit abgebrochen zu werden.
  const ergebnis = await synchronisiereAlleQuellen(id, {
    db: adminDb,
    holeHtml: holeNuligaHtml,
    holeJson: holeHandballNetApi,
    frist: Date.now() + 45_000,
  });
  // Spiele sind geladen: fehlende künftige Heimspiele gleich als Termine anlegen (nur wenn noch Zeit bleibt).
  await uebernahmeNachEinrichtung(vereinId, startZeit + 40_000);

  const meldungen = ergebnis.meldungen;
  const rundeRoh = Number(formData.get("runde"));
  const runde = Number.isInteger(rundeRoh) && rundeRoh >= 0 ? Math.min(rundeRoh, MAX_AUTO_RUNDEN) : 0;
  const weiter = ergebnis.unvollstaendig && runde + 1 < MAX_AUTO_RUNDEN;
  const params = new URLSearchParams({
    ligaStatus: ergebnis.status,
    ligaNeu: String(ergebnis.neu),
    ligaAnfragen: String(ergebnis.anfragen),
  });
  if (meldungen.length) params.set("ligaMeldungen", meldungen.slice(0, 8).join(" | "));
  // Unvollständig (Zeitlimit): die Seite macht nach kurzer Pause selbst weiter.
  if (weiter) {
    params.set("ligaWeiter", "1");
    params.set("ligaRunde", String(runde + 1));
  }
  revalidatePath("/admin/einstellungen");
  redirect(`/admin/einstellungen?${params.toString()}`);
}

const ZUSATZ_KATEGORIEN = ["herren", "damen", "jugend_maennlich", "jugend_weiblich", "kinder"] as const;
const MAX_ZUSATZQUELLEN = 5;

// Nach dem Ändern der Zusatzquellen sofort synchronisieren (Struktur + Spiele),
// damit das Ergebnis direkt sichtbar ist bzw. entfernte Mannschaften
// verschwinden; bei Zeitlimit setzt der Auto-Weiter-Mechanismus fort.
async function syncNachZusatzquelle(ligaVereinId: string): Promise<never> {
  const ergebnis = await synchronisiereAlleQuellen(ligaVereinId, {
    db: adminDb,
    holeHtml: holeNuligaHtml,
    holeJson: holeHandballNetApi,
    frist: Date.now() + 45_000,
  });
  const params = new URLSearchParams({
    ligaStatus: ergebnis.status,
    ligaNeu: String(ergebnis.neu),
    ligaAnfragen: String(ergebnis.anfragen),
  });
  if (ergebnis.meldungen.length) params.set("ligaMeldungen", ergebnis.meldungen.slice(0, 8).join(" | "));
  if (ergebnis.unvollstaendig) {
    params.set("ligaWeiter", "1");
    params.set("ligaRunde", "1");
  }
  revalidatePath("/admin/einstellungen");
  redirect(`/admin/einstellungen?${params.toString()}`);
}

// Weiteren nuLiga-Verein (z.B. Partnerverein einer Spielgemeinschaft)
// anbinden — übernommen werden NUR Mannschaften, die zum Filter passen.
export async function zusatzquelleHinzufuegen(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  await verbieteImDemo(session.user.vereinId);
  const ligaVerein = await adminDb.query.ligaVereine.findFirst({
    where: eq(ligaVereine.vereinId, session.user.vereinId!),
  });
  if (!ligaVerein) throw new Error("Bitte zuerst die öffentliche Vereinsseite einrichten.");

  const feld = (n: string) => {
    const roh = formData.get(n);
    return typeof roh === "string" ? roh.trim() : "";
  };
  const quelle = feld("zusatzQuelle") === "handball_net" ? "handball_net" : "nuliga";
  const clubId = feld("zusatzClubId");
  const idFehler = pruefeZusatzClubId(quelle, clubId, ligaVerein);
  if (idFehler) throw new Error(idFehler);
  // Angehakte Mannschaften (Betreiber 06.12.2026) gehen vor; Kategorie/Namensteil nur noch für den Bestand.
  const mannschaften = bereinigeMannschaftsAuswahl(formData.getAll("zusatzMannschaft"));
  const kategorien = mannschaften.length ? [] : ZUSATZ_KATEGORIEN.filter((k) => formData.getAll("zusatzKategorie").includes(k));
  const nameEnthaelt = mannschaften.length ? null : feld("zusatzNameEnthaelt").slice(0, 60) || null;
  if (mannschaften.length === 0 && kategorien.length === 0 && !nameEnthaelt) {
    throw new Error("Bitte mindestens eine Mannschaft anhaken — sonst würde der ganze Verein übernommen.");
  }
  const bestehende = await adminDb.query.ligaVereinZusatzquellen.findMany({
    where: eq(ligaVereinZusatzquellen.ligaVereinId, ligaVerein.id),
    columns: { nuligaClubId: true, handballNetClubId: true, mannschaften: true },
  });
  const vorher = bestehende.find((b) => (quelle === "nuliga" ? b.nuligaClubId : b.handballNetClubId) === clubId) ?? null;
  const schonDa = vorher !== null;
  // Hinzufügen geht auch bei gesperrten Stammdaten, Abwählen/Umstellen nur per Antrag (istNurErgaenzung).
  if (!istNurErgaenzung(vorher, mannschaften)) {
    await verbieteGesperrteAenderung(session, session.user.vereinId!, ["zusatzquellen"]);
  }
  if (bestehende.length >= MAX_ZUSATZQUELLEN && !schonDa) {
    throw new Error(`Höchstens ${MAX_ZUSATZQUELLEN} weitere Vereine.`);
  }

  const werte = {
    bezeichnung: feld("zusatzBezeichnung").slice(0, 80) || null,
    kategorien: kategorien.join(","),
    nameEnthaelt,
    mannschaften: mannschaften.length ? mannschaften.join(",") : null,
  };
  await adminDb
    .insert(ligaVereinZusatzquellen)
    .values({
      ligaVereinId: ligaVerein.id,
      ...(quelle === "nuliga" ? { nuligaClubId: clubId } : { handballNetClubId: clubId }),
      ...werte,
    })
    .onConflictDoUpdate({
      target:
        quelle === "nuliga"
          ? [ligaVereinZusatzquellen.ligaVereinId, ligaVereinZusatzquellen.nuligaClubId]
          : [ligaVereinZusatzquellen.ligaVereinId, ligaVereinZusatzquellen.handballNetClubId],
      set: werte,
    });
  await syncNachZusatzquelle(ligaVerein.id);
}

export async function zusatzquelleEntfernen(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  await verbieteGesperrteAenderung(session, session.user.vereinId!, ["zusatzquellen"]);
  const id = formData.get("id");
  if (typeof id !== "string") throw new Error("Ungültige Anfrage.");
  const ligaVerein = await adminDb.query.ligaVereine.findFirst({
    where: eq(ligaVereine.vereinId, session.user.vereinId!),
  });
  if (!ligaVerein) throw new Error("Öffentliche Vereinsseite nicht gefunden.");
  await adminDb
    .delete(ligaVereinZusatzquellen)
    .where(and(eq(ligaVereinZusatzquellen.id, id), eq(ligaVereinZusatzquellen.ligaVereinId, ligaVerein.id)));
  await syncNachZusatzquelle(ligaVerein.id);
}

export async function oeffentlicheSeiteEntfernen() {
  const session = await requireAdminSchreibzugriff();
  await verbieteGesperrteAenderung(session, session.user.vereinId!, ["sonstiges"]);
  // Löscht die gesamte öffentliche Seite (Mannschaften, Teilnahmen,
  // Favoriten per Cascade); Gruppen/Spiele bleiben als öffentliche
  // Sportdaten bestehen, solange andere Vereine sie nutzen.
  await adminDb.delete(ligaVereine).where(eq(ligaVereine.vereinId, session.user.vereinId!));
  revalidatePath("/admin/einstellungen");
  redirect("/admin/einstellungen");
}

// Logo für die öffentliche Seite/Web-App hochladen (PNG/JPEG/WebP, max. 5 MB).
// Wird geprüft und zu einem 512x512-PNG normalisiert (siehe lib/liga-logo.ts).
export async function logoHochladen(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  const ligaVerein = await adminDb.query.ligaVereine.findFirst({
    where: eq(ligaVereine.vereinId, session.user.vereinId!),
    columns: { id: true },
  });
  if (!ligaVerein) throw new Error("Bitte zuerst die öffentliche Vereinsseite anlegen.");

  const datei = formData.get("logo");
  if (!(datei instanceof File) || datei.size === 0) throw new Error("Bitte eine Bilddatei auswählen.");

  let png: Buffer;
  try {
    png = await verarbeiteLogo(Buffer.from(await datei.arrayBuffer()));
  } catch (err) {
    if (err instanceof LogoFehler) throw new Error(err.message);
    throw err;
  }

  // Vereinsfarbe aus dem Logo ableiten (null = farbloses Logo -> Standardfarbe).
  const farbton = await ermittleFarbton(png);

  await adminDb
    .insert(ligaVereinLogos)
    .values({ ligaVereinId: ligaVerein.id, png, farbton, aktualisiertAm: new Date(), mime: "image/png", quelle: "upload", quellPfad: null, quellHash: null, abgerufenAm: null })
    .onConflictDoUpdate({
      target: ligaVereinLogos.ligaVereinId,
      set: { png, farbton, aktualisiertAm: new Date(), mime: "image/png", quelle: "upload", quellPfad: null, quellHash: null, abgerufenAm: null },
    });
  // Eigenes Logo hat Vorrang vor der automatischen nuLiga-Übernahme.
  await adminDb.update(ligaVereine).set({ logoAutoAus: false }).where(eq(ligaVereine.id, ligaVerein.id));
  revalidatePath("/admin/einstellungen");
  redirect("/admin/einstellungen");
}

// Eigene Vereinsfarbe der öffentlichen Seite/Web-App (Standard: aus dem Logo). Gespeichert wird nur der Farbton.
export async function vereinsfarbeSpeichern(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  const farbton = hexZuFarbton(String(formData.get("farbe") ?? ""));
  if (farbton === null) {
    throw new Error("Bitte eine kräftigere Farbe wählen — Grau, Weiß und Schwarz haben keinen erkennbaren Farbton.");
  }
  await adminDb
    .update(ligaVereine)
    .set({ farbtonEigen: farbton })
    .where(eq(ligaVereine.vereinId, session.user.vereinId!));
  revalidatePath("/admin/einstellungen");
  redirect("/admin/einstellungen");
}

export async function vereinsfarbeZuruecksetzen() {
  const session = await requireAdminSchreibzugriff();
  await adminDb
    .update(ligaVereine)
    .set({ farbtonEigen: null })
    .where(eq(ligaVereine.vereinId, session.user.vereinId!));
  revalidatePath("/admin/einstellungen");
  redirect("/admin/einstellungen");
}

export async function logoEntfernen() {
  const session = await requireAdminSchreibzugriff();
  const ligaVerein = await adminDb.query.ligaVereine.findFirst({
    where: eq(ligaVereine.vereinId, session.user.vereinId!),
    columns: { id: true },
  });
  if (ligaVerein) {
    await adminDb.delete(ligaVereinLogos).where(eq(ligaVereinLogos.ligaVereinId, ligaVerein.id));
    // Bewusst entfernt: nicht beim nächsten Abgleich wieder von nuLiga holen (es erscheinen die Initialen).
    await adminDb.update(ligaVereine).set({ logoAutoAus: true }).where(eq(ligaVereine.id, ligaVerein.id));
  }
  revalidatePath("/admin/einstellungen");
  redirect("/admin/einstellungen");
}

// Anzeigenamen der Mannschaften auf der öffentlichen Seite anpassen. Leer =
// Name aus der Quelle (nuLiga/handball.net). Der Slug (die Adresse der
// Mannschaftsseite) bleibt unverändert, damit Links und Favoriten nicht brechen.
export async function mannschaftsnamenSpeichern(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  const ligaVerein = await adminDb.query.ligaVereine.findFirst({
    where: eq(ligaVereine.vereinId, session.user.vereinId!),
    columns: { id: true },
  });
  if (!ligaVerein) throw new Error("Keine öffentliche Vereinsseite vorhanden.");

  for (const [schluessel, wert] of formData.entries()) {
    if (!schluessel.startsWith("name_") || typeof wert !== "string") continue;
    const id = schluessel.slice("name_".length);
    if (!/^[0-9a-f-]{36}$/i.test(id)) continue;
    const name = wert.replace(/\s+/g, " ").trim().slice(0, 60);
    // Nur Mannschaften dieses Vereins (liga_* hat keine RLS).
    await adminDb
      .update(ligaMannschaften)
      .set({ anzeigenameEigen: name === "" ? null : name })
      .where(and(eq(ligaMannschaften.id, id), eq(ligaMannschaften.ligaVereinId, ligaVerein.id)));
  }
  revalidatePath("/admin/einstellungen");
  revalidatePath("/verein", "layout");
  redirect("/admin/einstellungen");
}

// Support-Zugriff: nur der Vereinsadmin selbst gibt ihn frei (befristet) oder
// widerruft ihn. Ein Systemadmin im Treuhand-Kontext darf das nie für sich tun.
export async function supportZugriffSetzen(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  if (session.user.treuhand) {
    throw new Error("Die Support-Freigabe kann nur der Vereinsadmin selbst erteilen.");
  }
  const roh = formData.get("tage");
  const tage = roh === "widerrufen" ? null : roh === "dauerhaft" ? "dauerhaft" : Number(roh);
  const akteur = session.user.name ?? session.user.email ?? "Vereinsadmin";
  const bis = await setzeSupportFreigabe(session.user.vereinId!, tage, akteur);
  // Systemadmins erfahren per Mail von einer neuen Freigabe (best effort).
  if (bis) {
    try {
      await benachrichtigeSystemAdminsUeberSupportFreigabe(session.user.vereinId!, bis, akteur);
    } catch (err) {
      console.error("Support-Freigabe-Benachrichtigung fehlgeschlagen:", err);
    }
  }
  revalidatePath("/admin/einstellungen");
  redirect("/admin/einstellungen");
}

// Gesperrte Stammdaten ändern: der Verein beantragt es mit Grund, der Systemadmin prüft (/system/aenderungen) und
// setzt den Wert bei Genehmigung selbst. Pro Feld höchstens ein offener Antrag.
export async function stammdatenAenderungBeantragen(formData: FormData) {
  const session = await requireAdminSchreibzugriff();
  await verbieteImDemo(session.user.vereinId);
  const vereinId = session.user.vereinId!;

  const text = (n: string) => {
    const roh = formData.get(n);
    return typeof roh === "string" ? roh.trim() : "";
  };
  const feld = text("feld");
  if (!istStammdatenFeld(feld) || !GESPERRTE_FELDER.includes(feld)) throw new Error("Bitte ein Feld auswählen.");
  const neuerWert = text("neuerWert");
  const grund = text("grund");
  if (grund.length < 10) throw new Error("Bitte den Grund kurz beschreiben (mindestens 10 Zeichen).");
  if (grund.length > 1000) throw new Error("Der Grund ist zu lang (höchstens 1000 Zeichen).");
  const formatFehler = pruefeStammdatenWert(feld, neuerWert);
  if (formatFehler) throw new Error(formatFehler);

  const [verein, ligaVerein] = await Promise.all([
    withTenant(vereinId, (tx) => tx.query.vereine.findFirst({ where: eq(vereine.id, vereinId) })),
    adminDb.query.ligaVereine.findFirst({ where: eq(ligaVereine.vereinId, vereinId) }),
  ]);
  if (!verein) throw new Error("Verein nicht gefunden.");
  const bisher: Record<string, string | null | undefined> = {
    nuligaClubId: ligaVerein?.nuligaClubId,
    handballNetClubId: ligaVerein?.handballNetClubId,
    handballNetTeamIds: ligaVerein?.handballNetTeamIds,
    nuligaHalle1Id: verein.nuligaHalle1Id,
    nuligaHalle2Id: verein.nuligaHalle2Id,
    nuligaHalle3Id: verein.nuligaHalle3Id,
    eigeneHallenNamen: verein.eigeneHallenNamen,
  };

  const offen = await adminDb.query.stammdatenAenderungen.findFirst({
    where: and(
      eq(stammdatenAenderungen.vereinId, vereinId),
      eq(stammdatenAenderungen.feld, feld),
      eq(stammdatenAenderungen.status, "offen")
    ),
  });
  if (offen) throw new Error("Für dieses Feld liegt bereits ein offener Antrag vor — er wird geprüft.");

  const akteur = session.user.email ?? session.user.name ?? "Vereinsadmin";
  await adminDb.insert(stammdatenAenderungen).values({
    vereinId,
    feld,
    bisherigerWert: bisher[feld] ?? null,
    neuerWert: neuerWert || null,
    grund,
    angefragtVon: akteur,
  });
  await schreibeProtokoll(vereinId, "stammdaten_aenderung_beantragt", akteur, `${STAMMDATEN_FELDER[feld]}: „${bisher[feld] ?? ""}“ → „${neuerWert}“. Grund: ${grund}`);
  await benachrichtigeSystemAdminsUeberStammdatenAntrag(verein.name, STAMMDATEN_FELDER[feld], bisher[feld] ?? "", neuerWert, grund, akteur);

  revalidatePath("/admin/einstellungen");
  redirect("/admin/einstellungen?antrag=ok");
}
