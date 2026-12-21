import { afterEach, expect, it, vi } from "vitest";
import { diagnostiziereNdr } from "./diagnose";
import { parseNdrSpieltag } from "./parser";
import { spieltagHtml } from "./__fixtures__/spieltag";

const jetzt = new Date("2026-12-21T15:49:00Z");
const k = { liga: "hbl2" as const, saison: "2026/27", spieltag: 33, jetzt };
afterEach(() => vi.unstubAllGlobals());

it("meldet 16 statt 33 auch bei HTTP 200 und bei Redirect als Fehler", async () => {
  const laden = vi.fn().mockResolvedValueOnce(new Response(spieltagHtml(16)))
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "/uebersicht" } }));
  vi.stubGlobal("fetch", laden);
  expect((await diagnostiziereNdr("hbl2", 33, jetzt))[0].fehler).toMatch(/33 fehlt.*16/);
  expect(laden).toHaveBeenCalledWith("https://www.ndr.de/sport/ergebnisse/handballmaenner-186~_matchDay-33.html",
    expect.objectContaining({ redirect: "manual" }));
  expect((await diagnostiziereNdr("hbl2", 33, jetzt))[0].fehler).toContain("302");
  expect(laden).toHaveBeenCalledTimes(2);
});

it("akzeptiert neun zukünftige Paarungen ohne Ergebnis in Diagnose und Parser", async () => {
  const html = spieltagHtml(33);
  vi.stubGlobal("fetch", async () => new Response(html));
  const [d] = await diagnostiziereNdr("hbl2", 33, jetzt);
  expect(d.fehler).toBeNull();
  expect(d.ergebnis[0]).toContain("9 Spiele am 33.");
  const r = parseNdrSpieltag(html, k);
  expect(r.spiele.every(s => s.status === "scheduled" && s.homeScore === null && s.awayScore === null)).toBe(true);
});

it("verwirft widersprechende Liga, Saison und Spieldaten", () => {
  const html = spieltagHtml(33);
  expect(() => parseNdrSpieltag(html.replace("2. Handball", "1. Handball"), k)).toThrow(/Liga/);
  expect(() => parseNdrSpieltag(html.replace("2026\/27", "2025\/26"), k)).toThrow(/Saison/);
  expect(() => parseNdrSpieltag(html.replaceAll("05.06.2027", "05.06.2026"), k)).toThrow(/Saison/);
});
