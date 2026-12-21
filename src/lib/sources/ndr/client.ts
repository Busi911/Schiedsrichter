import { leseCache, oeffentlicherGet } from "../../import-abruf";
import "server-only";
import type { HoleSeite } from "../spieltag/types";
import { NDR_BASIS } from "./urls";

// HTTP-Zugriff auf die ÖFFENTLICHEN Ergebnisseiten von ndr.de (kein Login, keine Cookies, keine private Schnittstelle, keine Browser-Tarnung).
// Rücksicht: sequenziell mit Mindestabstand, Timeout, ein Wiederholungsversuch bei 429/5xx, ehrlicher User-Agent, nur Pfade unter /sport/ergebnisse/.
// Gleiche Seiten werden innerhalb eines Laufs nur einmal geholt.

const MIN_ABSTAND_MS = Number(process.env.NDR_MIN_ABSTAND_MS ?? 1000);
const seiten = leseCache<string>();
const MAX_ZEICHEN = 3_000_000;

let letzterRequest = 0;
const warte = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const holeNdrSeite: HoleSeite = async (pfad) => {
  if (!/^\/sport\/ergebnisse\/[A-Za-z0-9\-_~.%]+$/.test(pfad)) throw new Error("ndr.de-Pfad muss mit /sport/ergebnisse/ beginnen");
  return seiten(pfad, async () => {
    const { text } = await oeffentlicherGet(NDR_BASIS + pfad, {
      redirect: "manual", // Kein stiller Wechsel auf die allgemeine Ergebnisseite.
      headers: { "User-Agent": process.env.NDR_USER_AGENT ?? "Handballerpate/1.0 (Vereinsseiten; öffentliche Spieldaten)", Accept: "text/html", "Accept-Language": "de-DE,de;q=0.9" },
    }, async () => {
      const rest = letzterRequest + MIN_ABSTAND_MS - Date.now();
      if (rest > 0) await warte(rest);
      letzterRequest = Date.now();
    });
    if (text.length > MAX_ZEICHEN || !text.trim()) throw new Error("Ungültige Antwortgröße");
    return text;
  });
};

// Innerhalb eines Laufs jede Seite nur einmal holen.
export function mitLaufCache(hole: HoleSeite): HoleSeite {
  const cache = new Map<string, Promise<string>>();
  return (pfad) => {
    let p = cache.get(pfad);
    if (!p) {
      p = hole(pfad);
      cache.set(pfad, p);
      // Auch ein Fehlschlag gilt für diesen Lauf, sonst wiederholt jede Runde denselben Fehler.
    }
    return p;
  };
}
