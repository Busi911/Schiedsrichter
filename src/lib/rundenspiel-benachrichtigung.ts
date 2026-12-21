import "server-only";
import { and, eq, isNotNull } from "drizzle-orm";
import { adminDb } from "@/db/admin";
import { funktionstraegerRollen, termine, terminZuordnungen, users } from "@/db/schema";
import type { EinteilungBeiVerlegung, RundenspielAenderung } from "./rundenspiel-sync";
import { sendMail } from "./mailer";
import { emailAlsHtml, emailAlsText, type EmailInhalt, type EmailZeile } from "./email-layout";
import { formatDatumZeit } from "./format";
import { formatErgebnis } from "./termin-label";
import { appUrl } from "./app-url";
import { terminVerlegtInhalt, einteilungBeiVerlegungInhalt } from "./zuordnung";
import { abmeldeInfo } from "./abmelden";
import { istKurzfristig } from "./spiel-aenderung-sammeln";
import {
  ADMINS,
  holeUndLoescheGesammelte,
  merkeSpielAenderung,
  nimmGesammelteDazu,
  type PersonenRolle,
} from "./spiel-aenderung-sammeln-daten";

// Pro Spiel ein kompakter Block statt eines langen Satzes: Spielname fett, darunter Klasse/Termin/Halle und WAS sich
// geändert hat (alter → neuer Termin bei einer Verlegung, das eingetragene Ergebnis bei einem neuen Ergebnis, siehe
// startAlt/ortAlt/ergebnisHeim/ergebnisAuswaerts in RundenspielAenderung, rundenspiel-sync.ts).
export function rundenspielAenderungZeilen(a: RundenspielAenderung): EmailZeile[] {
  const zeilen: EmailZeile[] = [
    { text: `${a.heimMannschaft} – ${a.auswaertsMannschaft}`, stark: true, neueGruppe: true },
    [a.kategorie, formatDatumZeit(a.start), a.ort].filter(Boolean).join(" · "),
  ];
  if (a.verlegt) {
    const alt = [formatDatumZeit(a.startAlt), a.ortAlt].filter(Boolean).join(" · ");
    zeilen.push(`Verlegt, vorher: ${alt}`);
  }
  if (a.ergebnisNeu) {
    const ergebnis = formatErgebnis(a.ergebnisHeim, a.ergebnisAuswaerts);
    zeilen.push(ergebnis ? `Ergebnis: ${ergebnis}` : "Ergebnis eingetragen");
  }
  return zeilen;
}

// Mehr als so viele Spiele machen die Mail unlesbar: der Rest steht im Hallenspielplan (Button).
const MAX_SPIELE_IN_MAIL = 10;

export function rundenspielAenderungenInhalt(
  vereinName: string,
  aenderungen: RundenspielAenderung[]
): EmailInhalt {
  const sichtbar = aenderungen.slice(0, MAX_SPIELE_IN_MAIL);
  const rest = aenderungen.length - sichtbar.length;
  return {
    vereinName,
    ueberschrift: `${aenderungen.length} Änderung${aenderungen.length === 1 ? "" : "en"} im Hallenspielplan`,
    zeilen: [
      ...sichtbar.flatMap(rundenspielAenderungZeilen),
      ...(rest > 0 ? [{ text: `… und ${rest} weitere im Hallenspielplan.`, neueGruppe: true }] : []),
    ],
    cta: {
      text: "Zum Hallenspielplan",
      url: `${appUrl()}/admin/termine?tab=rundenspiele`,
    },
  };
}

// Wird nach jedem automatischen Sync aufgerufen (Hallenplan-Import rundenspiel-sync.ts, Liga-Übernahme liga-aenderungen.ts,
// handball.net handball-net-sync.ts) — nur wenn der Vereinsadmin das per Opt-in aktiviert hat (siehe
// vereine.rundenspielAenderungenBenachrichtigungAktiviert, einstellbar auf /admin/einstellungen). Seit 06.12.2026 (Betreiber) geht
// die Übersicht EINMAL am Tag um 20 Uhr (versendeGesammelteSpielAenderungen); nur kurzfristige Verlegungen (istKurzfristig) sofort.
export async function sendeRundenspielAenderungenBenachrichtigung(
  verein: { id: string; name: string; rundenspielAenderungenBenachrichtigungAktiviert: boolean },
  aenderungen: RundenspielAenderung[],
  jetzt: Date = new Date()
): Promise<{ versendet: number }> {
  if (!verein.rundenspielAenderungenBenachrichtigungAktiviert || aenderungen.length === 0) {
    return { versendet: 0 };
  }

  const sofort: RundenspielAenderung[] = [];
  for (const a of aenderungen) {
    if (istKurzfristig(a, jetzt)) {
      sofort.push((await nimmGesammelteDazu(ADMINS, a)).aenderung);
    } else {
      await merkeSpielAenderung(verein.id, ADMINS, null, a);
    }
  }
  return sendeAdminUebersicht(verein, sofort);
}

async function sendeAdminUebersicht(
  verein: { id: string; name: string },
  aenderungen: RundenspielAenderung[]
): Promise<{ versendet: number }> {
  if (aenderungen.length === 0) return { versendet: 0 };
  const admins = await adminDb
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(eq(users.vereinId, verein.id), eq(users.istAdmin, true), eq(users.adminHinweiseAktiviert, true)));
  if (admins.length === 0) return { versendet: 0 };

  const inhalt = rundenspielAenderungenInhalt(verein.name, aenderungen);
  const betreff = `${aenderungen.length} Änderung${aenderungen.length === 1 ? "" : "en"} im Hallenspielplan bei ${verein.name}`;

  let versendet = 0;
  for (const admin of admins) {
    // Persönlicher Aus-Schalter je Admin (Profil → Benachrichtigungen, Abmelde-Link im Mailfuß).
    const mitAbmeldung = { ...inhalt, abmelden: abmeldeInfo(admin.id, "admin-hinweise") };
    await sendMail(admin.email, betreff, emailAlsText(mitAbmeldung), emailAlsHtml(mitAbmeldung), { abmeldeUrl: mitAbmeldung.abmelden.url });
    versendet++;
  }
  return { versendet };
}

// Wird nach jedem automatischen Sync aufgerufen (nuLiga: siehe
// synchronisiereAlleAktivenNuligaVereine in rundenspiel-sync.ts; handball.net:
// siehe synchronisiereAlleAktivenHandballNetMannschaften in
// handball-net-sync.ts) — bewusst OHNE Opt-in (anders als
// sendeRundenspielAenderungenBenachrichtigung oben): das hier informiert die
// direkt BETROFFENE Person über die geänderte Zeit ihrer Einteilung, kein
// zusätzlicher Admin-Kanal, den man sich aussuchen könnte.
export async function sendeEinteilungsHinweiseBeiVerlegung(
  verein: { id: string; name: string },
  betroffene: EinteilungBeiVerlegung[]
): Promise<{ versendet: number }> {
  if (betroffene.length === 0) return { versendet: 0 };

  let versendet = 0;
  for (const e of betroffene) {
    const [person, termin] = await Promise.all([
      adminDb.query.users.findFirst({ where: and(eq(users.id, e.userId), eq(users.vereinId, verein.id)) }),
      adminDb.query.termine.findFirst({ where: and(eq(termine.id, e.terminId), eq(termine.vereinId, verein.id)) }),
    ]);
    if (!person || !termin) continue;

    const inhalt: EmailInhalt = {
      vereinName: verein.name,
      ...einteilungBeiVerlegungInhalt(e.funktionstraegerTyp, termin),
    };
    try {
      await sendMail(
        person.email,
        "Termin verlegt – bitte Einteilung prüfen",
        emailAlsText(inhalt),
        emailAlsHtml(inhalt)
      );
      versendet++;
    } catch (err) {
      console.error("Verlegungs-Mail konnte nicht gesendet werden:", err);
    }
  }
  return { versendet };
}

// Inhalt der Info an Schiedsrichter/Trainer über verlegte Spiele: ein Spiel = wie bisher die Einzelmail, mehrere (Sammelmail um
// 20 Uhr) = ein Block je Spiel. Schiedsrichter bekommen den Hinweis, sich über das Profil abzumelden.
export function verlegungPersonInhalt(
  vereinName: string,
  eintraege: { aenderung: RundenspielAenderung; rolle: PersonenRolle }[]
): { betreff: string; inhalt: EmailInhalt } {
  const spielName = (a: RundenspielAenderung) => `${a.heimMannschaft} – ${a.auswaertsMannschaft}`;
  const alt = (a: RundenspielAenderung) => ({ start: a.startAlt, ort: a.ortAlt });
  const neu = (a: RundenspielAenderung) => ({ start: a.start, ort: a.ort, beschreibung: null });

  if (eintraege.length === 1) {
    const { aenderung: a, rolle } = eintraege[0];
    if (rolle === "schiedsrichter") {
      const basis = terminVerlegtInhalt(["schiedsrichter"], alt(a), neu(a));
      return {
        betreff: `Spiel verlegt: ${spielName(a)}`,
        inhalt: { vereinName, ...basis, zeilen: [{ text: spielName(a), stark: true }, ...basis.zeilen] },
      };
    }
    const basis = terminVerlegtInhalt([], alt(a), neu(a));
    return {
      betreff: `Spiel verlegt: ${spielName(a)}`,
      inhalt: {
        vereinName,
        ueberschrift: "Ein Spiel deiner Mannschaft wurde verlegt.",
        zeilen: [{ text: spielName(a), stark: true }, ...basis.zeilen],
      },
    };
  }

  const zeilen: EmailZeile[] = eintraege.flatMap(({ aenderung: a, rolle }, i) => {
    const basis = terminVerlegtInhalt([], alt(a), neu(a));
    return [
      { text: spielName(a), stark: true, neueGruppe: i > 0 },
      ...(a.kategorie ? [a.kategorie] : []),
      rolle === "schiedsrichter" ? "Du bist weiterhin als Schiedsrichter eingeteilt." : "Spiel deiner Mannschaft",
      ...basis.zeilen.map((z) => (typeof z === "string" ? z : z.text)),
    ];
  });
  const mitSchiri = eintraege.some((e) => e.rolle === "schiedsrichter");
  return {
    betreff: `${eintraege.length} Spiele verlegt`,
    inhalt: {
      vereinName,
      ueberschrift: `Heute wurden ${eintraege.length} Spiele verlegt, die dich betreffen.`,
      zeilen,
      ...(mitSchiri ? { kleingedrucktes: "Kannst du zu einem neuen Termin nicht? Dann melde dich bitte über dein Profil ab." } : {}),
    },
  };
}

async function sendeVerlegungAnPerson(
  verein: { id: string; name: string },
  userId: string,
  eintraege: { aenderung: RundenspielAenderung; rolle: PersonenRolle }[]
): Promise<boolean> {
  const person = await adminDb.query.users.findFirst({ where: and(eq(users.id, userId), eq(users.vereinId, verein.id)) });
  if (!person) return false;
  const { betreff, inhalt } = verlegungPersonInhalt(verein.name, eintraege);
  try {
    await sendMail(person.email, betreff, emailAlsText(inhalt), emailAlsHtml(inhalt));
    return true;
  } catch (err) {
    console.error("Verlegungs-Info-Mail konnte nicht gesendet werden:", err);
    return false;
  }
}

// Bei einer Verlegung eines Ligaspiels (Sync) bleiben Schiedsrichter eingetragen (der Verband setzt sie an) und Trainer sind nie
// zugeordnet — beide erfahren sonst nichts. Deshalb eine Info-Mail (bewusst OHNE Opt-in und nicht abbestellbar, wie jede Verlegung):
// an die für den Termin eingetragenen Schiedsrichter mit Login und an die aktiven Trainer der Mannschaft. Wer schon die Mail
// zur geänderten Einteilung bekommen hat (betroffene), bekommt diese nicht zusätzlich. Spieler haben kein Konto und sind nicht erreichbar.
// Seit 06.12.2026 (Betreiber): gesammelt, EINE Mail am Tag um 20 Uhr (versendeGesammelteSpielAenderungen); kurzfristige
// Verlegungen (istKurzfristig: neuer oder alter Termin in < 48 h) gehen weiter sofort.
export async function sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen(
  verein: { id: string; name: string },
  aenderungen: RundenspielAenderung[],
  betroffene: EinteilungBeiVerlegung[] = [],
  jetzt: Date = new Date()
): Promise<{ versendet: number }> {
  let versendet = 0;
  for (const a of aenderungen) {
    if (!a.verlegt || a.start.getTime() <= jetzt.getTime()) continue;
    const termin = await adminDb.query.termine.findFirst({ where: and(eq(termine.id, a.terminId), eq(termine.vereinId, verein.id)) });
    if (!termin) continue;

    const bereitsInformiert = new Set(betroffene.filter((e) => e.terminId === a.terminId).map((e) => e.userId));
    const schiris = await adminDb
      .select({ userId: terminZuordnungen.userId })
      .from(terminZuordnungen)
      .where(
        and(eq(terminZuordnungen.terminId, a.terminId), eq(terminZuordnungen.funktionstraegerTyp, "schiedsrichter"), isNotNull(terminZuordnungen.userId))
      );
    const trainer = termin.mannschaftId
      ? await adminDb
          .select({ userId: funktionstraegerRollen.userId })
          .from(funktionstraegerRollen)
          .where(
            and(
              eq(funktionstraegerRollen.typ, "trainer"),
              eq(funktionstraegerRollen.mannschaftId, termin.mannschaftId),
              eq(funktionstraegerRollen.aktiv, true)
            )
          )
      : [];

    const empfaenger = new Map<string, PersonenRolle>();
    for (const t of trainer) {
      if (t.userId && !bereitsInformiert.has(t.userId)) empfaenger.set(t.userId, "trainer");
    }
    // Schiedsrichter zuletzt: ist jemand beides, gilt die Mail mit der Frage "kannst du zum neuen Termin?".
    for (const sr of schiris) {
      if (sr.userId && !bereitsInformiert.has(sr.userId)) empfaenger.set(sr.userId, "schiedsrichter");
    }

    const kurzfristig = istKurzfristig(a, jetzt);
    for (const [userId, rolle] of empfaenger) {
      if (!kurzfristig) {
        await merkeSpielAenderung(verein.id, userId, rolle, a);
        continue;
      }
      const gesammelt = await nimmGesammelteDazu(userId, a);
      if (!gesammelt.aenderung.verlegt) continue;
      const r: PersonenRolle = gesammelt.rolle === "schiedsrichter" ? "schiedsrichter" : rolle;
      if (await sendeVerlegungAnPerson(verein, userId, [{ aenderung: gesammelt.aenderung, rolle: r }])) versendet++;
    }
  }
  return { versendet };
}

// Täglich um 20 Uhr (Cron /api/cron/spiel-aenderungen): verschickt alle gesammelten Änderungen, je Admin-Gruppe eines Vereins
// EINE Übersicht und je Person EINE Mail. Spiele, die inzwischen vorbei sind, und gelöschte Termine fallen weg; ist die
// Übersicht im Verein inzwischen ausgeschaltet, geht keine Admin-Mail. Die Einträge werden vor dem Versand gelöscht.
export async function versendeGesammelteSpielAenderungen(
  jetzt: Date = new Date()
): Promise<{ admins: number; personen: number; gruppen: number }> {
  const gruppen = await holeUndLoescheGesammelte();
  let admins = 0;
  let personen = 0;
  for (const g of gruppen) {
    try {
      if (g.empfaenger === ADMINS) {
        if (!g.verein.rundenspielAenderungenBenachrichtigungAktiviert) continue;
        const liste = g.eintraege.map((e) => e.aenderung);
        admins += (await sendeAdminUebersicht(g.verein, liste)).versendet;
        continue;
      }
      const liste = g.eintraege
        .filter((e) => e.aenderung.verlegt && e.terminStart.getTime() > jetzt.getTime())
        .map((e) => ({ aenderung: e.aenderung, rolle: e.rolle ?? ("trainer" as PersonenRolle) }));
      if (liste.length === 0) continue;
      if (await sendeVerlegungAnPerson(g.verein, g.empfaenger, liste)) personen++;
    } catch (err) {
      console.error("Sammelmail Spieländerungen konnte nicht gesendet werden:", err);
    }
  }
  return { admins, personen, gruppen: gruppen.length };
}
