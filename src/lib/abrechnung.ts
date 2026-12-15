import { PREIS_BETA, PREIS_REGULAER, PREIS_SPONSOR, PREIS_VEREINSVERWALTUNG, PREIS_VEREINSVERWALTUNG_BETA, PODCAST_HERKUNFT, PREIS_RABATT_PODCAST } from "./beta-konditionen";

// Abrechnung (Live-Gang Ende 11.2026). Reine Logik, ohne Datenbank: Tarif -> Betrag, Zahlungsstatus, Vorschlag für "bezahlt bis".
// Die Rechnung stellt der Systemadmin von Hand (/system/abrechnung); die App rechnet nichts ab und zieht nichts ein.

export type Tarif = "befreit" | "beta" | "regulaer";

export const TARIF_NAMEN: Record<Tarif, string> = { befreit: "Befreit (zahlt nichts)", beta: "Beta-Tester", regulaer: "Regulär" };

// Die Beta endet mit dem 30.11.2026 (Berlin); ab dem 1.12. gilt für neue Vereine der reguläre Preis und die Registrierung ist kostenpflichtig.
export const BETA_ENDE_ZEITPUNKT = new Date("2026-12-01T00:00:00+01:00");
// Erste Zahlungsfrist der Beta-Tester: Rechnung ab 1.12.2026, Zahlungsziel bis zum Jahresende.
export const BETA_ERSTE_FRIST = new Date("2026-12-31T23:59:59+01:00");
export const ZAHLUNGSFRIST_TAGE = 30; // Zahlungsziel der ersten Rechnung (nach der Testphase)
export const TESTPHASE_TAGE = 14; // neue kostenpflichtige Vereine (Beta-Plätze vergeben oder Beta vorbei): so lange kostenlos testen
export const KARENZ_TAGE = 30; // nach Fälligkeit: erst danach wird gesperrt
export const VORLAUF_TAGE = 30; // so früh vor Ablauf einer Periode wird erinnert

const TAG = 24 * 3600 * 1000;
export const betaVorbei = (jetzt: Date) => jetzt.getTime() >= BETA_ENDE_ZEITPUNKT.getTime();

// Netto-Jahresbetrag, den der Rechnungsempfänger zahlt. Sponsor übernimmt ALLES: Vereinspreis (Basis, bei aktiver Vereinsverwaltung plus Add-on) + Werbeplatz.
// Das Add-on Vereinsverwaltung kostet beim Tarif "befreit" nichts. `rabatt` zieht einen Betrag ab (z. B. 100 € für Podcast-Registrierungen, erstes Jahr).
export function betragNetto(tarif: Tarif, sponsor: boolean, vereinsverwaltungAktiv = false, rabatt = 0): number {
  const basis = tarif === "befreit" ? 0 : tarif === "beta" ? PREIS_BETA : PREIS_REGULAER;
  const addOn = !vereinsverwaltungAktiv || tarif === "befreit" ? 0 : tarif === "beta" ? PREIS_VEREINSVERWALTUNG_BETA : PREIS_VEREINSVERWALTUNG;
  return Math.max(0, basis + addOn + (sponsor ? PREIS_SPONSOR : 0) - rabatt);
}

// Rabatt für eine Registrierungsquelle (herkunft). Podcast-Registrierungen (PODCAST_HERKUNFT) bekommen
// PREIS_RABATT_PODCAST (100 €) im ersten Jahr. Nach dem ersten Abrechnungsjahr fällt der Rabatt weg
// (regulärer Tarif-Preis); der Systemadmin stellt die Folge-Rechnung ohne Rabatt. null/undefined = kein Rabatt.
// Herkunft aus dem Formular (frei änderbares Feld): nur bekannte Quellen werden gespeichert, alles andere wird verworfen.
export function normalisiereHerkunft(roh: unknown): string | null {
  return roh === PODCAST_HERKUNFT ? PODCAST_HERKUNFT : null;
}

export function rabattFuerHerkunft(herkunft: string | null | undefined): number {
  return herkunft === PODCAST_HERKUNFT ? PREIS_RABATT_PODCAST : 0;
}

// Tarif und erste Frist für einen NEUEN Verein: vor dem Beta-Ende Beta-Tester (erste Rechnung ab 1.12.), danach regulär.
// Regulär auch, wenn alle Beta-Plätze vergeben sind (betaVoll, lib/beta-plaetze.ts). Reguläre neue Vereine testen 14 Tage kostenlos
// (`testphaseBis`); danach ist der Zugang gesperrt, bis der Vereinsadmin die Weiternutzung ausdrücklich bestätigt (keine automatische Zahlungspflicht).
// Erst dann entsteht die Rechnung: `zahlungFaelligAm` = Bestätigung + 30 Tage Zahlungsziel (lib/weiternutzung.ts).
export function startKonditionen(
  jetzt: Date,
  betaVoll = false
): { tarif: Tarif; zahlungFaelligAm: Date | null; testphaseBis: Date | null } {
  if (!(betaVorbei(jetzt) || betaVoll)) return { tarif: "beta", zahlungFaelligAm: null, testphaseBis: null };
  const testphaseBis = new Date(jetzt.getTime() + TESTPHASE_TAGE * TAG);
  return { tarif: "regulaer", zahlungFaelligAm: null, testphaseBis };
}

// Vorab-Ankündigung des Beta-Endes an Beta-Vereine: einmal, ab so vielen Tagen vor dem Beta-Ende (Marke am Verein, bis die erste Zahlungs-Mail sie ablöst).
export const BETA_ANKUENDIGUNG_VORLAUF_TAGE = 30;
export const BETA_ENDE_MARKE = "beta-ende:0";
export function sollBetaEndeMailSenden(
  v: { status: "vorbereitung" | "aktiv" | "inaktiv"; tarif: Tarif; sponsorUebernimmt: boolean; zahlungBis: Date | null; zahlungMailMarke: string | null },
  jetzt: Date,
): boolean {
  if (v.status !== "aktiv" || v.tarif !== "beta" || v.sponsorUebernimmt || v.zahlungBis || v.zahlungMailMarke) return false;
  return !betaVorbei(jetzt) && jetzt.getTime() >= BETA_ENDE_ZEITPUNKT.getTime() - BETA_ANKUENDIGUNG_VORLAUF_TAGE * TAG;
}

export type ZahlungsArt =
  | "vorbereitung" // noch kein Vereinsadmin, nichts zu zahlen
  | "befreit"
  | "testphase_abgelaufen" // Testphase vorbei, Weiternutzung nicht bestätigt: Zugang gesperrt (Daten bleiben)
  | "testphase" // 14 Tage kostenlos testen (neue kostenpflichtige Vereine), noch keine Rechnung
  | "beta_kostenlos" // Beta läuft, noch nichts fällig
  | "bezahlt"
  | "bald_faellig" // Periode läuft in höchstens VORLAUF_TAGE Tagen ab, oder erste Rechnung innerhalb der Frist
  | "ueberfaellig" // Fälligkeit überschritten, Karenz läuft
  | "gesperrt" // Fälligkeit + Karenz überschritten (und die Sperre ist nicht ausgesetzt)
  | "inaktiv"; // vom Systemadmin inaktiv gesetzt (z.B. Rechnung nicht bezahlt): Zugang gesperrt, öffentliche Seite weg, kein Abruf (Daten bleiben)

export type ZahlungsEingabe = {
  status: "vorbereitung" | "aktiv" | "inaktiv";
  tarif: Tarif;
  zahlungBis: Date | null;
  zahlungFaelligAm: Date | null;
  zahlungSperreAus: boolean;
  testphaseBis?: Date | null;
  weiternutzungBestaetigtAm?: Date | null;
};

export type ZahlungsStand = { art: ZahlungsArt; faelligAm: Date | null; sperreAb: Date | null; tageBisFaellig: number | null };

// Fällig ist, was zuerst kommt: das Ende der bezahlten Periode, sonst die gesetzte erste Frist, sonst für Beta-Tester die erste Beta-Frist.
export function zahlungsStand(v: ZahlungsEingabe, jetzt: Date): ZahlungsStand {
  const leer = (art: ZahlungsArt): ZahlungsStand => ({ art, faelligAm: null, sperreAb: null, tageBisFaellig: null });
  if (v.status === "vorbereitung") return leer("vorbereitung");
  if (v.status === "inaktiv") return leer("inaktiv");
  if (v.tarif === "befreit") return leer("befreit");
  if (!v.zahlungBis && v.testphaseBis && !v.weiternutzungBestaetigtAm) {
    if (jetzt.getTime() < v.testphaseBis.getTime()) {
      const tage = Math.ceil((v.testphaseBis.getTime() - jetzt.getTime()) / TAG);
      return { art: "testphase", faelligAm: v.testphaseBis, sperreAb: null, tageBisFaellig: tage };
    }
    // Gesperrt, bis der Admin bestätigt (der Systemadmin kann die Sperre aussetzen).
    if (!v.zahlungSperreAus) return { art: "testphase_abgelaufen", faelligAm: v.testphaseBis, sperreAb: v.testphaseBis, tageBisFaellig: 0 };
  }
  const faelligAm = v.zahlungBis ?? v.zahlungFaelligAm ?? (v.tarif === "beta" ? BETA_ERSTE_FRIST : null);
  if (!faelligAm) return leer("beta_kostenlos");
  const tage = Math.ceil((faelligAm.getTime() - jetzt.getTime()) / TAG);
  const sperreAb = new Date(faelligAm.getTime() + KARENZ_TAGE * TAG);
  const ergebnis = (art: ZahlungsArt): ZahlungsStand => ({ art, faelligAm, sperreAb, tageBisFaellig: tage });
  if (jetzt.getTime() > faelligAm.getTime()) return ergebnis(jetzt.getTime() > sperreAb.getTime() && !v.zahlungSperreAus ? "gesperrt" : "ueberfaellig");
  if (!v.zahlungBis) {
    // noch nichts bezahlt: kostenlos, bis die Frist in den Vorlauf kommt. Ohne eigenes Zahlungsziel gilt die Standard-Frist ab dem Beta-Ende sofort als "bald fällig";
    // ein vom Systemadmin gesetztes (verschobenes) Ziel erst 30 Tage davor.
    return ergebnis(tage <= VORLAUF_TAGE || (betaVorbei(jetzt) && !v.zahlungFaelligAm) ? "bald_faellig" : "beta_kostenlos");
  }
  return ergebnis(tage <= VORLAUF_TAGE ? "bald_faellig" : "bezahlt");
}

export const ZAHLUNGS_TEXT: Record<ZahlungsArt, string> = {
  vorbereitung: "In Vorbereitung",
  befreit: "Befreit",
  testphase_abgelaufen: "Testphase vorbei, wartet auf Bestätigung (gesperrt)",
  testphase: "Testphase (14 Tage kostenlos)",
  beta_kostenlos: "Beta, noch kostenlos",
  bezahlt: "Bezahlt",
  bald_faellig: "Rechnung/Zahlung bald fällig",
  ueberfaellig: "Überfällig",
  gesperrt: "Gesperrt",
  inaktiv: "Inaktiv (vom Systemadmin gesetzt)",
};

// Dringlichkeit für die Sortierung der Liste (Dringendes zuerst).
export const ZAHLUNGS_RANG: Record<ZahlungsArt, number> = { inaktiv: 0, gesperrt: 0, testphase_abgelaufen: 1, ueberfaellig: 1, bald_faellig: 2, testphase: 3, beta_kostenlos: 3, bezahlt: 4, befreit: 5, vorbereitung: 6 };

const plusJahr = (d: Date) => {
  const n = new Date(d.getTime());
  n.setUTCFullYear(n.getUTCFullYear() + 1);
  return n;
};

// Vorschlag für "bezahlt bis": 12 Monate ab Zahlungsbeginn. Zahlungsbeginn = Ende der laufenden bezahlten Periode, bei Beta-Testern frühestens der
// 1.12.2026, sonst heute. Der Systemadmin kann das Datum beim Aktivieren ändern.
export function vorschlagBezahltBis(v: { tarif: Tarif; zahlungBis: Date | null }, jetzt: Date): Date {
  const laeuftNoch = v.zahlungBis && v.zahlungBis.getTime() > jetzt.getTime();
  const start = laeuftNoch ? v.zahlungBis! : v.tarif === "beta" && !betaVorbei(jetzt) ? BETA_ENDE_ZEITPUNKT : jetzt;
  const bis = plusJahr(start);
  bis.setTime(bis.getTime() - 1000); // 12 Monate, letzter Tag um 23:59:59 vor dem Folgejahrestag
  return bis;
}

// Stufen der Zahlungs-Mails: jede wird je Periode nur einmal verschickt (Marke "<fällig-Datum>:<Stufe>").
export type ZahlungsStufe = 1 | 2 | 3; // 1 = bald fällig, 2 = überfällig, 3 = gesperrt
export function stufeFuer(art: ZahlungsArt): ZahlungsStufe | null {
  return art === "bald_faellig" ? 1 : art === "ueberfaellig" ? 2 : art === "gesperrt" ? 3 : null;
}
export const zahlungsMarke = (faelligAm: Date, stufe: ZahlungsStufe) => `${faelligAm.toISOString().slice(0, 10)}:${stufe}`;
// true, wenn für diese Periode noch keine Mail dieser (oder höherer) Stufe rausging.
export function sollMailSenden(marke: string | null, faelligAm: Date, stufe: ZahlungsStufe): boolean {
  if (!marke) return true;
  const [datum, s] = marke.split(":");
  if (datum !== faelligAm.toISOString().slice(0, 10)) return true; // neue Periode
  return stufe > Number(s);
}
