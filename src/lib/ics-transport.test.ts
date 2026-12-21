import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { holeKalender } from "./ics-abruf";

const abruf = vi.hoisted(() => vi.fn());
vi.mock("node:https", () => ({ get: abruf }));

it("teilt private Anfragen nur innerhalb eines Kontos und speichert keinen Inhalt danach", async () => {
  abruf.mockImplementation((_url, _optionen, empfangen) => {
    const res = Object.assign(new EventEmitter(), { statusCode: 200, complete: true });
    queueMicrotask(() => {
      empfangen(res);
      res.emit("data", Buffer.from("Test"));
      res.emit("end");
    });
    return new EventEmitter();
  });
  const job = (v: string, u: string) => holeKalender("https://calendar.example.test/feed", v, u);
  await Promise.all([job("a", "1"), job("a", "1"), job("b", "1"), job("a", "2")]);
  expect(abruf).toHaveBeenCalledTimes(3);
  await expect(job("a", "1")).resolves.toBe("Test");
  expect(abruf).toHaveBeenCalledTimes(4);
});
