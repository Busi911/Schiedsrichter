import { describe, expect, it } from "vitest";
import {
  BETA_ENDE_MARKE,
  sollBetaEndeMailSenden,
  BETA_ERSTE_FRIST,
  betragNetto,
  normalisiereHerkunft,
  rabattFuerHerkunft,
  sollMailSenden,
  stufeFuer,
  startKonditionen,
  vorschlagBezahltBis,
  zahlungsMarke,
  zahlungsStand,
  type ZahlungsEingabe,
} from "./abrechnung";
import { PODCAST_HERKUNFT, PREIS_RABATT_PODCAST } from "./beta-konditionen";

const tag = (s: string) => new Date(`${s}T12:00:00+01:00`);
const basis: ZahlungsEingabe = { status: "aktiv", tarif: "beta", zahlungBis: null, zahlungFaelligAm: null, zahlungSperreAus: false };

describe("Beträge (netto)", () => {
  it("Tarife und Sponsor: der Sponsor zahlt alles (Vereinspreis + 200 € Werbeplatz)", () => {
    expect(betragNetto("befreit", false)).toBe(0);
    expect(betragNetto("beta", false)).toBe(200);
    expect(betragNetto("regulaer", false)).toBe(300);
    expect(betragNetto("beta", true)).toBe(400);
    expect(betragNetto("regulaer", true)).toBe(500);
    expect(betragNetto("befreit", true)).toBe(200); // nur der Werbeplatz
    // Add-on Vereinsverwaltung (+200 €), Sponsor übernimmt weiter ALLES
    expect(betragNetto("beta", false, true)).toBe(400);
    expect(betragNetto("regulaer", false, true)).toBe(500);
    expect(betragNetto("beta", true, true)).toBe(600);
    expect(betragNetto("regulaer", true, true)).toBe(700);
    expect(betragNetto("befreit", false, true)).toBe(0);
    expect(betragNetto("befreit", true, true)).toBe(200);
  });

  it("Rabatt: 100 € für Podcast-Registrierungen, zieht vom Gesamtbetrag ab (nicht vom Sponsor-Zuschlag)", () => {
    // Beta-Tester mit Podcast-Rabatt: 200 - 100 = 100
    expect(betragNetto("beta", false, false, PREIS_RABATT_PODCAST)).toBe(100);
    // Regulär mit Podcast-Rabatt: 300 - 100 = 200
    expect(betragNetto("regulaer", false, false, PREIS_RABATT_PODCAST)).toBe(200);
    // Befreit mit Rabatt: bleibt 0 (Math.max)
    expect(betragNetto("befreit", false, false, PREIS_RABATT_PODCAST)).toBe(0);
    // Mit Sponsor: 200 + 200 - 100 = 300 (Rabatt zieht vom Gesamtbetrag ab)
    expect(betragNetto("beta", true, false, PREIS_RABATT_PODCAST)).toBe(300);
    // Mit Vereinsverwaltung: 200 + 200 - 100 = 300
    expect(betragNetto("beta", false, true, PREIS_RABATT_PODCAST)).toBe(300);
  });

  it("rabattFuerHerkunft: 100 € für Podcast, 0 für null/andere Quellen", () => {
    expect(rabattFuerHerkunft(PODCAST_HERKUNFT)).toBe(PREIS_RABATT_PODCAST);
    expect(rabattFuerHerkunft(null)).toBe(0);
    expect(rabattFuerHerkunft(undefined)).toBe(0);
    expect(rabattFuerHerkunft("andere-quelle")).toBe(0);
  });
});

describe("normalisiereHerkunft", () => {
  it("behält nur bekannte Quellen, verwirft den Rest", () => {
    expect(normalisiereHerkunft(PODCAST_HERKUNFT)).toBe(PODCAST_HERKUNFT);
    expect(normalisiereHerkunft("irgendwas")).toBeNull();
    expect(normalisiereHerkunft("x".repeat(10000))).toBeNull();
    expect(normalisiereHerkunft(null)).toBeNull();
  });
});

describe("Startkonditionen neuer Vereine", () => {
  it("vor dem Beta-Ende Beta-Tester ohne feste Frist, danach regulär mit 30 Tagen", () => {
    expect(startKonditionen(tag("2026-11-15"))).toEqual({ tarif: "beta", zahlungFaelligAm: null, testphaseBis: null });
    const k = startKonditionen(tag("2026-12-05"));
    expect(k.tarif).toBe("regulaer");
    expect(k.testphaseBis!.toISOString().slice(0, 10)).toBe("2026-12-19");
    expect(k.zahlungFaelligAm).toBeNull();
  });

  it("schon in der Beta regulär mit 30 Tagen, wenn alle Beta-Plätze vergeben sind", () => {
    const k = startKonditionen(tag("2026-10-20"), true);
    expect(k.tarif).toBe("regulaer");
    expect(k.testphaseBis!.toISOString().slice(0, 10)).toBe("2026-11-03");
    expect(k.zahlungFaelligAm).toBeNull();
  });
});

describe("Testphase", () => {
  const k = startKonditionen(tag("2026-12-05"));
  const verein: ZahlungsEingabe = { ...basis, tarif: "regulaer", zahlungFaelligAm: k.zahlungFaelligAm, testphaseBis: k.testphaseBis };
  it("14 Tage kostenlos, ohne Zahlungs-Mails, danach normaler Ablauf", () => {
    expect(zahlungsStand(verein, tag("2026-12-10")).art).toBe("testphase");
    expect(stufeFuer("testphase")).toBeNull();
    expect(zahlungsStand(verein, tag("2026-12-25")).art).toBe("testphase_abgelaufen");
  });
  it("nach der Testphase gesperrt, bis der Admin bestätigt; Sperre aussetzbar", () => {
    expect(zahlungsStand({ ...verein, zahlungSperreAus: true }, tag("2026-12-25")).art).not.toBe("testphase_abgelaufen");
    const bestaetigt: ZahlungsEingabe = { ...verein, weiternutzungBestaetigtAm: tag("2026-12-25"), zahlungFaelligAm: tag("2027-01-24") };
    expect(zahlungsStand(bestaetigt, tag("2026-12-26")).art).toBe("bald_faellig");
  });
  it("bezahlt beendet die Testphase", () => {
    expect(zahlungsStand({ ...verein, zahlungBis: tag("2027-12-01") }, tag("2026-12-10")).art).toBe("bezahlt");
  });
});

describe("Zahlungsstand", () => {
  it("Vorbereitung und befreite Vereine haben nichts zu zahlen und werden nie gesperrt", () => {
    expect(zahlungsStand({ ...basis, status: "vorbereitung" }, tag("2030-01-01")).art).toBe("vorbereitung");
    expect(zahlungsStand({ ...basis, tarif: "befreit" }, tag("2030-01-01")).art).toBe("befreit");
  });
  it("Beta-Tester: kostenlos bis zum Vorlauf, ab 1.12. bald fällig, nach 31.12. überfällig, nach 30 Tagen Karenz gesperrt", () => {
    expect(zahlungsStand(basis, tag("2026-10-07")).art).toBe("beta_kostenlos");
    expect(zahlungsStand(basis, tag("2026-12-01")).art).toBe("bald_faellig");
    expect(zahlungsStand(basis, tag("2027-01-02")).art).toBe("ueberfaellig");
    expect(zahlungsStand(basis, tag("2027-02-05")).art).toBe("gesperrt");
    expect(zahlungsStand({ ...basis, zahlungSperreAus: true }, tag("2027-02-05")).art).toBe("ueberfaellig");
    expect(zahlungsStand(basis, tag("2026-10-07")).faelligAm).toEqual(BETA_ERSTE_FRIST);
  });
  it("bezahlt bis: bezahlt, 30 Tage vor Ablauf bald fällig, danach überfällig", () => {
    const b = { ...basis, zahlungBis: tag("2027-11-30") };
    expect(zahlungsStand(b, tag("2027-03-01")).art).toBe("bezahlt");
    expect(zahlungsStand(b, tag("2027-11-10")).art).toBe("bald_faellig");
    expect(zahlungsStand(b, tag("2027-12-05")).art).toBe("ueberfaellig");
  });
  it("neuer regulärer Verein: Zahlungsfrist läuft (bald fällig), dann überfällig", () => {
    const n = { ...basis, tarif: "regulaer" as const, zahlungFaelligAm: tag("2027-01-04") };
    expect(zahlungsStand(n, tag("2026-12-05")).art).toBe("bald_faellig");
    expect(zahlungsStand(n, tag("2027-01-10")).art).toBe("ueberfaellig");
  });
});

describe("bezahlt bis (Vorschlag) und Mail-Stufen", () => {
  it("Beta-Tester vor dem 1.12.: 12 Monate ab 1.12.2026; sonst ab Ende der laufenden Periode bzw. heute", () => {
    expect(vorschlagBezahltBis({ tarif: "beta", zahlungBis: null }, tag("2026-10-07")).toISOString().slice(0, 10)).toBe("2027-11-30");
    expect(vorschlagBezahltBis({ tarif: "beta", zahlungBis: tag("2027-11-30") }, tag("2027-11-10")).toISOString().slice(0, 10)).toBe("2028-11-30");
    expect(vorschlagBezahltBis({ tarif: "regulaer", zahlungBis: null }, tag("2027-01-20")).toISOString().slice(0, 10)).toBe("2028-01-20");
  });
  it("jede Stufe geht je Periode nur einmal raus; eine neue Periode setzt zurück", () => {
    const f = tag("2026-12-31");
    expect(sollMailSenden(null, f, 1)).toBe(true);
    expect(sollMailSenden(zahlungsMarke(f, 1), f, 1)).toBe(false);
    expect(sollMailSenden(zahlungsMarke(f, 1), f, 2)).toBe(true);
    expect(sollMailSenden(zahlungsMarke(f, 3), f, 2)).toBe(false);
    expect(sollMailSenden(zahlungsMarke(f, 3), tag("2027-11-30"), 1)).toBe(true);
  });

  it("verschobenes Zahlungsziel (Beta für einen Verein verlängert): kostenlos bis 30 Tage vor dem neuen Ziel, dann bald fällig", () => {
    const v = { ...basis, zahlungFaelligAm: tag("2027-03-31") };
    expect(zahlungsStand(v, tag("2026-12-05")).art).toBe("beta_kostenlos");
    expect(zahlungsStand(v, tag("2027-03-05")).art).toBe("bald_faellig");
    expect(zahlungsStand(v, tag("2027-04-05")).art).toBe("ueberfaellig");
  });
});

describe("Ankündigung des Beta-Endes", () => {
  const beta = { status: "aktiv" as const, tarif: "beta" as const, sponsorUebernimmt: false, zahlungBis: null, zahlungMailMarke: null };
  it("erst ab 30 Tagen vor dem Beta-Ende, nur einmal und nur für zahlende Beta-Vereine", () => {
    expect(sollBetaEndeMailSenden(beta, new Date("2026-10-09T08:00:00Z"))).toBe(false);
    expect(sollBetaEndeMailSenden(beta, new Date("2026-11-05T08:00:00Z"))).toBe(true);
    expect(sollBetaEndeMailSenden({ ...beta, zahlungMailMarke: BETA_ENDE_MARKE }, new Date("2026-11-05T08:00:00Z"))).toBe(false);
    expect(sollBetaEndeMailSenden(beta, new Date("2026-12-02T08:00:00Z"))).toBe(false);
    expect(sollBetaEndeMailSenden({ ...beta, sponsorUebernimmt: true }, new Date("2026-11-05T08:00:00Z"))).toBe(false);
    expect(sollBetaEndeMailSenden({ ...beta, tarif: "befreit" }, new Date("2026-11-05T08:00:00Z"))).toBe(false);
    expect(sollBetaEndeMailSenden({ ...beta, status: "vorbereitung" }, new Date("2026-11-05T08:00:00Z"))).toBe(false);
  });
});

describe("inaktiv gesetzter Verein", () => {
  it("ist unabhängig von Tarif und Zahlung inaktiv (Zugang gesperrt)", () => {
    expect(zahlungsStand({ ...basis, status: "inaktiv" }, tag("2026-12-10")).art).toBe("inaktiv");
    expect(zahlungsStand({ ...basis, status: "inaktiv", tarif: "befreit" }, tag("2026-12-10")).art).toBe("inaktiv");
    expect(zahlungsStand({ ...basis, status: "inaktiv", zahlungBis: tag("2027-12-01") }, tag("2026-12-10")).art).toBe("inaktiv");
  });
});
