import { describe, expect, it } from "vitest";
import {
  getrennteZusatzMannschaft,
  istNurErgaenzung,
  baueAuswahlListe,
  bereinigeMannschaftsAuswahl,
  beschreibeZusatzVerein,
  parseKategorien,
  parseMannschaftsAuswahl,
  passtZumZusatzFilter,
  pruefeZusatzClubId,
  schluesselLabel,
} from "./zusatzquellen";

const team = (mannschaftsname: string, ligaName: string) => ({ mannschaftsname, ligaName });

describe("Zusatzquellen-Filter", () => {
  it("liest kommagetrennte Kategorien robust", () => {
    expect(parseKategorien("jugend_weiblich, damen,")).toEqual(["jugend_weiblich", "damen"]);
    expect(parseKategorien("")).toEqual([]);
    expect(parseKategorien(null)).toEqual([]);
  });

  it("übernimmt nur Mannschaften der gewählten Kategorie", () => {
    const f = { kategorien: "jugend_weiblich", nameEnthaelt: null };
    expect(passtZumZusatzFilter(team("weibliche Jugend B II", "weibliche B-Jugend Bezirksliga"), f)).toBe(true);
    expect(passtZumZusatzFilter(team("männliche Jugend C", "männliche C-Jugend Bezirksoberliga"), f)).toBe(false);
    expect(passtZumZusatzFilter(team("Männer", "Männer Bezirksoberliga"), f)).toBe(false);
  });

  it("der Namensteil ist zusätzlich (und/und), ohne Groß-/Kleinschreibung", () => {
    const f = { kategorien: "jugend_weiblich", nameEnthaelt: "heuchelheim" };
    expect(passtZumZusatzFilter(team("weibliche Jugend B II", "wJSG Bieber/Heuchelheim Liga"), f)).toBe(true);
    expect(passtZumZusatzFilter(team("weibliche Jugend A", "weibliche A-Jugend Bezirksliga"), f)).toBe(false);
  });

  it("ohne Kategorie nur über den Namensteil; ganz ohne Filter wird alles Reguläre genommen", () => {
    expect(passtZumZusatzFilter(team("Männer", "Männer Liga X"), { kategorien: "", nameEnthaelt: "liga x" })).toBe(true);
    expect(passtZumZusatzFilter(team("Männer", "Männer Liga X"), { kategorien: "", nameEnthaelt: null })).toBe(true);
  });

  it("entfallene Mannschaften werden nie übernommen", () => {
    expect(
      passtZumZusatzFilter(team("entfällt: Jugend F - Maxi 2x3gg3", "Meldeliste"), { kategorien: "", nameEnthaelt: null })
    ).toBe(false);
  });
});

describe("beschreibeZusatzVerein", () => {
  const t = (mannschaftsname: string, ligaName: string, saison = "2026/27") => ({
    mannschaftsname,
    ligaName,
    saison,
    regulaer: true,
  });
  it("nennt Stufe, an der der Filter alles aussortiert", () => {
    const teams = [t("weibliche Jugend B II", "weibliche B-Jugend Bezirksliga"), t("Männer", "Männer Liga")];
    const text = beschreibeZusatzVerein(teams, "2026/27", { kategorien: "jugend_weiblich", nameEnthaelt: "Heuchelheim" });
    expect(text).toContain("2 Mannschaften in Saison 2026/27");
    expect(text).toContain("1 passen zur Kategorie");
    expect(text).toContain("davon 0 zum Namensteil");
    expect(text).toContain("weibliche Jugend B II / weibliche B-Jugend Bezirksliga");
  });
  it("erkennt eine fehlende Saison und eine leere Vereinsliste", () => {
    expect(beschreibeZusatzVerein([t("Männer", "x", "2025/26")], "2026/27", { kategorien: "", nameEnthaelt: null })).toContain(
      "keine reguläre Mannschaft in Saison 2026/27"
    );
    expect(beschreibeZusatzVerein([], "2026/27", { kategorien: "", nameEnthaelt: null })).toContain("leer");
  });
});

describe("Angehakte Mannschaften", () => {
  it("nur angehakte Schlüssel, Kategorie und Namensteil gelten dann nicht", () => {
    const f = { kategorien: "damen", nameEnthaelt: "nirgendwo", mannschaften: "jugend_maennlich:C::1,jugend_maennlich:A::1" };
    expect(passtZumZusatzFilter(team("männliche Jugend C", "männliche C-Jugend Bezirksoberliga"), f)).toBe(true);
    expect(passtZumZusatzFilter(team("männliche Jugend C II", "männliche C-Jugend Bezirksliga"), f)).toBe(false);
    expect(passtZumZusatzFilter(team("männliche Jugend B", "männliche B-Jugend Bezirksliga"), f)).toBe(false);
    expect(passtZumZusatzFilter(team("entfällt: männliche Jugend A", "männliche A-Jugend Bezirksliga"), f)).toBe(false);
  });

  it("leere Auswahl = bisheriger Filter", () => {
    const f = { kategorien: "jugend_maennlich", nameEnthaelt: null, mannschaften: "" };
    expect(passtZumZusatzFilter(team("männliche Jugend B", "männliche B-Jugend Bezirksliga"), f)).toBe(true);
  });

  it("liest und bereinigt Schlüssel (nur gültige, ohne Doppelte)", () => {
    expect(parseMannschaftsAuswahl("jugend_maennlich:C::2, kaputt, jugend_maennlich:C::2,kinder::maxi:1")).toEqual([
      "jugend_maennlich:C::2",
      "kinder::maxi:1",
    ]);
    expect(bereinigeMannschaftsAuswahl(["herren:::1", "herren:::1", 5, "<script>"])).toEqual(["herren:::1"]);
    expect(bereinigeMannschaftsAuswahl(Array.from({ length: 60 }, (_, i) => `herren:::${i % 99}`)).length).toBeLessThanOrEqual(40);
  });

  it("lesbare Namen zu Schlüsseln", () => {
    expect(schluesselLabel("jugend_maennlich:C::2")).toBe("männliche Jugend C 2");
    expect(schluesselLabel("jugend_weiblich:A::1")).toBe("weibliche Jugend A");
    expect(schluesselLabel("herren:::1")).toBe("Männer");
  });

  it("Auswahlliste: je Schlüssel einmal, Ligen gesammelt, sortiert, ohne Entfallene", () => {
    const liste = baueAuswahlListe([
      { name: "männliche Jugend C II", ligaName: "Bezirksliga", schluessel: "jugend_maennlich:C::2" },
      { name: "Männer", ligaName: "Landesliga", schluessel: "herren:::1" },
      { name: "männliche Jugend C", ligaName: "Oberliga", schluessel: "jugend_maennlich:C::1" },
      { name: "männliche Jugend C", ligaName: "Pokal", schluessel: "jugend_maennlich:C::1" },
      { name: "männliche Jugend A", ligaName: "Oberliga", schluessel: "jugend_maennlich:A::1", entfaellt: true },
    ]);
    expect(liste.map((m) => m.schluessel)).toEqual(["herren:::1", "jugend_maennlich:C::1", "jugend_maennlich:C::2"]);
    expect(liste[1].ligen).toEqual(["Oberliga", "Pokal"]);
  });

  it("prüft die Vereins-ID", () => {
    const eigene = { nuligaClubId: "69723", handballNetClubId: "abc123" };
    expect(pruefeZusatzClubId("nuliga", "38447", eigene)).toBeNull();
    expect(pruefeZusatzClubId("nuliga", "69723", eigene)).toContain("eigenen Vereins");
    expect(pruefeZusatzClubId("nuliga", "x1", eigene)).toContain("Ziffern");
    expect(pruefeZusatzClubId("handball_net", "0b8y490", eigene)).toBeNull();
    expect(pruefeZusatzClubId("handball_net", "a!", eigene)).toContain("Buchstaben");
  });
});

describe("istNurErgaenzung (Hinzufügen trotz Stammdaten-Sperre)", () => {
  it("neuer Partnerverein mit Auswahl ist eine Ergänzung", () => {
    expect(istNurErgaenzung(null, ["jugend_maennlich:C::1"])).toBe(true);
  });
  it("ohne Auswahl nie (sonst Kategorie-/Namensfilter)", () => {
    expect(istNurErgaenzung(null, [])).toBe(false);
  });
  it("Dazuanhaken ist eine Ergänzung, Abwählen nicht", () => {
    const vorher = { mannschaften: "jugend_maennlich:C::1,jugend_maennlich:B::1" };
    expect(istNurErgaenzung(vorher, ["jugend_maennlich:C::1", "jugend_maennlich:B::1", "jugend_maennlich:A::1"])).toBe(true);
    expect(istNurErgaenzung(vorher, ["jugend_maennlich:C::1", "jugend_maennlich:B::1"])).toBe(true);
    expect(istNurErgaenzung(vorher, ["jugend_maennlich:C::1"])).toBe(false);
  });
  it("Umstellen eines alten Kategorie-/Namensfilters ist keine Ergänzung", () => {
    expect(istNurErgaenzung({ mannschaften: null }, ["jugend_maennlich:C::1"])).toBe(false);
  });
});

describe("getrennteZusatzMannschaft (Kooperation ohne Spielgemeinschaft)", () => {
  it("hängt Vereins-ID an den Schlüssel und den Partner an Name und Slug", () => {
    expect(
      getrennteZusatzMannschaft({ schluessel: "jugend_maennlich:D::1", slug: "maennliche-d", anzeigename: "männliche Jugend D" }, "38447", "TSV Bieber 1898")
    ).toEqual({ schluessel: "jugend_maennlich:D::1~38447", slugBasis: "maennliche-d-tsv-bieber-1898", anzeigename: "männliche Jugend D (TSV Bieber 1898)" });
  });
  it("ohne Namen bleibt die Vereins-ID", () => {
    expect(getrennteZusatzMannschaft({ schluessel: "k", slug: "s", anzeigename: "A" }, "1", " ").anzeigename).toBe("A (1)");
  });
});
