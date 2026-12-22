import { afterEach, expect, it, vi } from "vitest";
import { AbrufFehler, abrufRegel, leseCache } from "./import-abruf";
import { holeNdrSeite, mitLaufCache } from "./sources/ndr/client";
import { holeNuligaHtml } from "./nuliga/client";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([400, 401, 403, 404, 410, 501])("stoppt bei HTTP %i sofort", async status => {
  const lesen = vi.fn().mockRejectedValue(new AbrufFehler(status));
  await expect(abrufRegel()(lesen)).rejects.toThrow(`HTTP ${status}`);
  expect(lesen).toHaveBeenCalledTimes(1);
});

it("wiederholt einen Netzfehler nur einmal", async () => {
  const lesen = vi.fn().mockRejectedValue(Object.assign(new Error("Netz"), { code: "ECONNRESET" }));
  const warten = vi.fn(async () => {});
  await expect(abrufRegel(Date.now, warten)(lesen)).rejects.toThrow("Netz");
  expect(lesen).toHaveBeenCalledTimes(2);
  expect(warten).toHaveBeenCalledWith(5000);
});

it("beachtet HTTP-Datum auch in einem zweiten Job und lässt danach wieder Abrufe zu", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-02-01T10:00:00Z"));
  const lesen = vi.fn().mockRejectedValueOnce(new AbrufFehler(429, "Mon, 01 Feb 2027 10:01:00 GMT")).mockResolvedValue("neu");
  const get = abrufRegel();
  await expect(get(lesen)).rejects.toThrow("429");
  await expect(get(lesen)).rejects.toThrow("veraltet");
  expect(lesen).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  await expect(get(lesen)).resolves.toBe("neu");
});

it("liefert nach Ablauf und Fehler keinen alten Erfolg und hält Fehler nicht fest", async () => {
  vi.useFakeTimers();
  const laden = leseCache<string>();
  const lesen = vi.fn().mockResolvedValueOnce("alt").mockRejectedValueOnce(new Error("offline")).mockResolvedValue("neu");
  await Promise.all([laden("a", lesen, 100), laden("a", lesen, 100)]);
  vi.advanceTimersByTime(99);
  await expect(laden("a", lesen, 100)).resolves.toBe("alt");
  expect(lesen).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  await expect(laden("a", lesen, 100)).rejects.toThrow("offline");
  await expect(laden("a", lesen, 100)).resolves.toBe("neu");
});

it("teilt parallele nuLiga- und NDR-Abrufe getrennt je Quelle", async () => {
  const laden = vi.fn(async () => new Response("Fixture"));
  vi.stubGlobal("fetch", laden);
  const job = () => Promise.all([holeNdrSeite("/sport/ergebnisse/test.html"), holeNuligaHtml("https://fixture.invalid/test")]);
  await Promise.all([job(), job()]);
  expect(laden).toHaveBeenCalledTimes(2);
});

it("lässt 34 NDR-Runden auf einer ausgefallenen Sammelseite nicht erneut anfragen", async () => {
  const lesen = vi.fn().mockRejectedValue(new Error("HTTP 403"));
  const lauf = mitLaufCache(lesen);
  for (let i = 0; i < 34; i++) await expect(lauf("/saison")).rejects.toThrow("403");
  expect(lesen).toHaveBeenCalledTimes(1);
  await expect(mitLaufCache(lesen)("/saison")).rejects.toThrow("403");
  expect(lesen).toHaveBeenCalledTimes(2);
});
