import { describe, expect, it } from "vitest";
import type { RundenspielAenderung } from "./rundenspiel-sync";
import {
  alsGespeichert,
  ausGespeichert,
  fuehreZusammen,
  istKurzfristig,
  istLeer,
  istSendezeit,
} from "./spiel-aenderung-sammeln";

const JETZT = new Date("2026-12-06T10:00:00Z");
const tage = (n: number) => new Date(JETZT.getTime() + n * 24 * 60 * 60 * 1000);

const verlegung = (start: Date, startAlt: Date, ort = "Halle B", ortAlt = "Halle A"): RundenspielAenderung => ({
  terminId: "t1",
  start,
  ort,
  heimMannschaft: "TV Heim",
  auswaertsMannschaft: "HSG Gast",
  kategorie: "mJC",
  verlegt: true,
  ergebnisNeu: false,
  startAlt,
  ortAlt,
  ergebnisHeim: null,
  ergebnisAuswaerts: null,
});

describe("istKurzfristig", () => {
  it("neuer Termin innerhalb von 48 Stunden: sofort", () => {
    expect(istKurzfristig(verlegung(tage(1), tage(10)), JETZT)).toBe(true);
  });
  it("alter Termin innerhalb von 48 Stunden: sofort (sonst steht jemand umsonst in der Halle)", () => {
    expect(istKurzfristig(verlegung(tage(10), tage(1)), JETZT)).toBe(true);
  });
  it("beide Termine weiter weg: sammeln", () => {
    expect(istKurzfristig(verlegung(tage(5), tage(3)), JETZT)).toBe(false);
  });
  it("alter Termin schon vorbei (Nachholspiel) zählt nicht", () => {
    expect(istKurzfristig(verlegung(tage(5), tage(-1)), JETZT)).toBe(false);
  });
  it("ein reines Ergebnis ist nie kurzfristig", () => {
    expect(istKurzfristig({ ...verlegung(tage(0.1), tage(0.1)), verlegt: false }, JETZT)).toBe(false);
  });
});

describe("fuehreZusammen", () => {
  it("ohne gesammelte Änderung bleibt die neue", () => {
    const a = verlegung(tage(5), tage(3));
    expect(fuehreZusammen(null, a)).toBe(a);
  });
  it("zweimal verlegt: vorher = Stand vor der ersten Verlegung, jetzt = letzter Stand", () => {
    const erste = verlegung(tage(5), tage(3), "Halle B", "Halle A");
    const zweite = verlegung(tage(6), tage(5), "Halle C", "Halle B");
    const z = fuehreZusammen(erste, zweite);
    expect(z.verlegt).toBe(true);
    expect(z.startAlt).toEqual(tage(3));
    expect(z.ortAlt).toBe("Halle A");
    expect(z.start).toEqual(tage(6));
    expect(z.ort).toBe("Halle C");
  });
  it("zurück auf den alten Termin: nichts mehr zu melden", () => {
    const hin = verlegung(tage(5), tage(3), "Halle B", "Halle A");
    const zurueck = verlegung(tage(3), tage(5), "Halle A", "Halle B");
    const z = fuehreZusammen(hin, zurueck);
    expect(z.verlegt).toBe(false);
    expect(istLeer(z)).toBe(true);
  });
  it("Ergebnis bleibt erhalten, wenn danach nur noch eine Verlegung kommt", () => {
    const ergebnis = { ...verlegung(tage(5), tage(5)), verlegt: false, ergebnisNeu: true, ergebnisHeim: 28, ergebnisAuswaerts: 24 };
    const z = fuehreZusammen(ergebnis, verlegung(tage(6), tage(5)));
    expect(z.ergebnisNeu).toBe(true);
    expect([z.ergebnisHeim, z.ergebnisAuswaerts]).toEqual([28, 24]);
    expect(z.verlegt).toBe(true);
  });
});

describe("Speichern als JSON", () => {
  it("übersteht den Weg in die Tabelle und zurück", () => {
    const a = verlegung(tage(5), tage(3));
    const zurueck = ausGespeichert("t1", JSON.parse(JSON.stringify(alsGespeichert(a))));
    expect(zurueck).toEqual(a);
  });
});

describe("istSendezeit", () => {
  it("20 Uhr deutscher Zeit im Winter (19 Uhr UTC)", () => {
    expect(istSendezeit(new Date("2026-12-06T19:05:00Z"))).toBe(true);
    expect(istSendezeit(new Date("2026-12-06T18:05:00Z"))).toBe(false);
  });
  it("20 Uhr deutscher Zeit im Sommer (18 Uhr UTC)", () => {
    expect(istSendezeit(new Date("2026-07-06T18:05:00Z"))).toBe(true);
    expect(istSendezeit(new Date("2026-07-06T19:05:00Z"))).toBe(false);
  });
});
