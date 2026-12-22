import "server-only";
import { setTimeout as pause } from "node:timers/promises";

// Nur für lesende HTTP-Anfragen. Parser, DB-Schreibvorgänge und Versand
// bleiben außerhalb der Wiederholung.
export class AbrufFehler extends Error {
  constructor(readonly status: number, readonly nach?: string | null) {
    super(`HTTP ${status}`);
  }
}

function fluechtig(e: unknown) {
  if (e instanceof AbrufFehler) return [408, 429, 500, 502, 503, 504].includes(e.status);
  if (!(e instanceof Error)) return false;
  const code = (e.cause ?? e) as NodeJS.ErrnoException;
  return e.name === "TimeoutError" || ["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"].includes(code.code ?? "");
}

export function abrufRegel(jetzt = () => Date.now(), warten: (ms: number) => Promise<void> = ms => pause(ms)) {
  let gesperrtBis = 0;
  return async function get<T>(lesen: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    for (let versuch = 0; ; versuch++) {
      signal?.throwIfAborted();
      if (jetzt() < gesperrtBis) throw new Error("Abruf pausiert (Retry-After), Datenstand möglicherweise veraltet");
      try {
        return await lesen();
      } catch (e) {
        if (!fluechtig(e) || signal?.aborted) throw e;
        const nach = e instanceof AbrufFehler ? e.nach?.trim() : undefined;
        const zeit = !nach ? 0 : /^\d+$/.test(nach) ? Number(nach) * 1000 : Date.parse(nach) - jetzt();
        if (!Number.isFinite(zeit)) throw e;
        const delay = Math.max(5000, zeit);
        if (nach || (e instanceof AbrufFehler && e.status === 429)) {
          gesperrtBis = Math.max(gesperrtBis, jetzt() + delay);
        }
        if (versuch || delay > 20_000 || (signal && delay > 5000)) throw e;
        if (signal) await pause(delay, undefined, { signal });
        else await warten(delay);
      }
    }
  };
}

// Keine Rückgabe abgelaufener Daten, auch nicht bei Fehlern. Ohne TTL
// teilen sich nur zeitgleiche Leser dieselbe laufende Anfrage.
export function leseCache<T>() {
  const aktiv = new Map<string, Promise<T>>();
  const frisch = new Map<string, { bis: number; daten: T }>();
  return function lade(key: string, lesen: () => Promise<T>, dauer: number | ((daten: T) => number) = 0): Promise<T> {
    const treffer = frisch.get(key);
    if (treffer && treffer.bis > Date.now()) return Promise.resolve(treffer.daten);
    frisch.delete(key);
    const gemeinsam = aktiv.get(key);
    if (gemeinsam) return gemeinsam;
    const lauf = Promise.resolve().then(lesen).then(daten => {
      const ttl = typeof dauer === "number" ? dauer : dauer(daten);
      if (ttl > 0) {
        if (frisch.size >= 24) frisch.delete(frisch.keys().next().value!);
        frisch.set(key, { daten, bis: Date.now() + ttl });
      }
      return daten;
    }).finally(() => aktiv.delete(key));
    aktiv.set(key, lauf);
    return lauf;
  };
}

const regeln = new Map<string, ReturnType<typeof abrufRegel>>();
const warteschlangen = new Map<string, Promise<void>>();

export function oeffentlicherGet(url: string, init: RequestInit, vorAbruf?: () => Promise<void>) {
  const host = new URL(url).origin;
  const regel = regeln.get(host) ?? abrufRegel();
  regeln.set(host, regel);
  const ausfuehren = () => regel(async () => {
    await vorAbruf?.();
    const response = await fetch(url, { ...init, method: "GET", cache: "no-store", signal: AbortSignal.timeout(20_000) });
    if (!response.ok) {
      await response.body?.cancel();
      throw new AbrufFehler(response.status, response.headers.get("retry-after"));
    }
    return { text: await response.text(), status: response.status,
      cacheErlaubt: !response.headers.has("cache-control") && !response.headers.has("set-cookie") };
  });
  if (!vorAbruf) return ausfuehren();
  const lauf = (warteschlangen.get(host) ?? Promise.resolve()).then(ausfuehren);
  warteschlangen.set(host, lauf.then(() => undefined, () => undefined));
  return lauf;
}
