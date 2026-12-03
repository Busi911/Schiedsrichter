import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Rendert die Startseite und die Brotkrumen serverseitig (wie sie ausgeliefert werden) und prüft, was Suchmaschinen im HTML sehen.
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); }, usePathname: () => "/", useRouter: () => ({ back: () => {}, push: () => {} }) }));
vi.mock("@/lib/liga-oeffentlich", () => ({
  holeAlleVereine: async () => [
    { id: "1", name: "HSG Linden", slug: "hsg-linden", logoAktualisiertAm: null },
    { id: "2", name: "TSG Leihgestern", slug: "tsg-leihgestern", logoAktualisiertAm: null },
  ],
}));
vi.mock("@/lib/system-einstellungen", () => ({ holeBetaStand: async () => ({ frei: 3, voll: false }) }));

beforeAll(() => {
  process.env.APP_URL = "https://www.handballerpate.example";
});

describe("Startseite (ausgeliefertes HTML)", () => {
  it("hat genau eine H1 mit dem Nutzen, die Vereinssuche und crawlbare Vereinslinks", async () => {
    const { default: Home } = await import("./page");
    const html = renderToStaticMarkup(await Home());
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).toContain("Dein Handballverein. Alle Mannschaften im Blick.");
    expect(html).toContain('aria-label="Verein suchen"');
    expect(html).toContain('href="/verein/hsg-linden"');
    expect(html).toContain('href="/verein/tsg-leihgestern"');
    expect(html).toContain('href="/verein"');
  });
  // Die Suche steht vor der Vereins-Werbung (erster Bildschirm gehört den Fans). Der Knopftext hängt vom Datum ab (Beta bis
  // 30.11.2026, danach „14 Tage kostenlos testen“): deshalb beide Zustände mit fester Uhrzeit, nie mit dem heutigen Datum.
  it.each([
    ["während der Beta", new Date("2026-11-15T12:00:00Z"), "Verein kostenlos registrieren"],
    ["nach der Beta", new Date("2026-12-15T12:00:00Z"), "14 Tage kostenlos testen"],
  ])("zeigt die Vereinssuche vor dem Registrier-Knopf (%s)", async (_fall, datum, knopf) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(datum);
    try {
      const { default: Home } = await import("./page");
      const html = renderToStaticMarkup(await Home());
      expect(html.indexOf(knopf)).toBeGreaterThan(-1);
      expect(html.indexOf('aria-label="Verein suchen"')).toBeLessThan(html.indexOf(knopf));
    } finally {
      vi.useRealTimers();
    }
  });
  it("enthält keine unbelegten Versprechen", async () => {
    const { default: Home } = await import("./page");
    const html = renderToStaticMarkup(await Home());
    expect(html).not.toMatch(/immer live|Live-Ticker eures Vereins|alle Vereine (sind|deutschlands)/i);
    expect(html).toContain("kein offizielles Angebot der Verbände");
  });
  it("JSON-LD ist gültig und enthält Organization, WebSite und FAQPage", async () => {
    const { default: Home } = await import("./page");
    const html = renderToStaticMarkup(await Home());
    const roh = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
    const daten = JSON.parse(roh.replace(/\\u003c/g, "<"));
    expect(daten["@graph"].map((e: { "@type": string }) => e["@type"])).toEqual(["Organization", "WebSite", "SoftwareApplication", "FAQPage"]);
  });
});

describe("Brotkrumen", () => {
  it("nur BreadcrumbList mit absoluten URLs, keine sichtbare Leiste", async () => {
    const { Brotkrumen } = await import("@/components/liga/brotkrumen");
    const html = renderToStaticMarkup(
      createElement(Brotkrumen, {
        kette: [
          { name: "Vereine", href: "/verein" },
          { name: "HSG Linden", href: "/verein/hsg-linden" },
        ],
      }),
    );
    expect(html).not.toContain("<nav");
    expect(html).not.toContain("<a ");
    expect(html).toContain("https://www.handballerpate.example/verein/hsg-linden");
    expect(html).toContain("BreadcrumbList");
  });
});

describe("Roadmap (ausgeliefertes HTML)", () => {
  it("hat genau eine H1, zeigt Stand, Status und alle Phasen ohne Login", async () => {
    const { default: Roadmap } = await import("./roadmap/page");
    const { ROADMAP, ROADMAP_STAND } = await import("@/lib/roadmap");
    const html = renderToStaticMarkup(createElement(Roadmap));
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    for (const phase of ROADMAP) {
      expect(html).toContain(`id="${phase.id}"`);
      expect(html).toContain(phase.titel);
    }
    const [j, m, t] = ROADMAP_STAND.split("-");
    expect(html).toContain(`${t}.${m}.${j}`);
    expect(html).toContain("Fertig");
    expect(html).toContain("Idee");
  });
});

describe("robots.txt", () => {
  it("sperrt die zeitlich begrenzten Vorschau-Links, lässt die öffentlichen Vereinsseiten offen", async () => {
    const { default: robots } = await import("./robots");
    const regel = [robots().rules].flat()[0];
    expect(regel.disallow).toContain("/verein/*/vorschau/");
    expect(regel.allow).toContain("/verein/");
  });
});
