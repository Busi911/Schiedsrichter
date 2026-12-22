import { AbrufFehler, abrufRegel, leseCache } from "./import-abruf";
import "server-only";
import { lookup } from "node:dns";
import { get } from "node:https";
import { async as kalender } from "node-ical";
import { istOeffentlicheIp, pruefeFeedUrl } from "./neuigkeiten";

export function kalenderAdresse(roh: string) {
  const url = roh.trim().replace(/^webcals?:\/\//i, "https://");
  if (!/^https:\/\//i.test(url)) throw new Error("Bitte eine HTTPS- oder Webcal-Adresse verwenden.");
  return pruefeFeedUrl(url);
}

// DNS-Prüfung beim Verbindungsaufbau. Kein zweiter Lookup und keine gemeinsam genutzten Verbindungen.
const laufend = leseCache<string>();
const pausenzeiten = new Map<string, ReturnType<typeof abrufRegel>>();

export function holeKalender(roh: string, vereinId: string, userId: string): Promise<string> {
  // Die private URL bleibt nur während des Abrufs im Schlüssel.
  return laufend(JSON.stringify([vereinId, userId, roh]), async () => {
    const key = JSON.stringify([vereinId, userId, new URL(kalenderAdresse(roh)).origin]);
    const regel = pausenzeiten.get(key) ?? abrufRegel();
    if (pausenzeiten.size >= 512) pausenzeiten.delete(pausenzeiten.keys().next().value!);
    pausenzeiten.set(key, regel);
    const signal = AbortSignal.timeout(12000);
    return regel(() => ladeSeite(roh, signal, 0), signal);
  });
}

function ladeSeite(roh: string, signal: AbortSignal, sprung: number): Promise<string> {
  const url = kalenderAdresse(roh);
  return new Promise((resolve, reject) => {
    const fehler = () => reject(new Error("Kalender nicht erreichbar oder ungültig."));
    const req = get(url, {
      signal, agent: false, family: 4,
      headers: { Accept: "text/calendar, text/plain", "User-Agent": "HandballerPate-Kalender/1.0" },
      lookup(host, _options, done) {
        lookup(host, { family: 4, all: true }, (err, ips) => {
          if (err || !ips.length || !ips.every(ip => istOeffentlicheIp(ip.address))) {
            return done(new Error("Keine öffentliche Adresse."), "", 4);
          }
          done(null, ips[0].address, 4);
        });
      },
    }, res => {
      res.on("error", fehler);
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location && sprung < 3) {
        res.destroy();
        try { resolve(ladeSeite(new URL(res.headers.location, url).href, signal, sprung + 1)); }
        catch { fehler(); }
        return;
      }
      if (status !== 200) {
        reject(new AbrufFehler(status, res.headers["retry-after"]));
        res.destroy();
        return;
      }
      let bytes = 0;
      const teile: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 2_000_000) { res.destroy(); fehler(); return; }
        teile.push(chunk);
      });
      res.on("end", () => res.complete ? resolve(Buffer.concat(teile).toString("utf8")) : fehler());
    });
    req.on("error", (err: NodeJS.ErrnoException) => {
      if (["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN"].includes(err.code ?? "")) {
        reject(Object.assign(new Error("Kalender nicht erreichbar."), { code: err.code }));
      } else fehler();
    });
  });
}

export async function leseKalender(text: string) {
  const inhalt = text.trim();
  const anzahl = inhalt.match(/^BEGIN:VEVENT\r?$/gm)?.length ?? 0;
  if (!inhalt.startsWith("BEGIN:VCALENDAR") || !inhalt.endsWith("END:VCALENDAR")
      || !anzahl || anzahl !== inhalt.match(/^END:VEVENT\r?$/gm)?.length) throw new Error("Unvollständiger Kalender.");
  // node-ical führt identische UIDs schon beim Lesen zusammen. Vorübergehend
  // nummerieren, damit die Auswahl unabhängig von der Reihenfolge bleibt.
  let nummer = 0;
  const getrennt = inhalt.replace(/\r?\n[ \t]/g, "").replace(
    /^UID:/gmi, () => `UID:${++nummer}-`
  );
  const events = await kalender.parseICS(getrennt);
  const spiele = Object.values(events).filter(e => e?.type === "VEVENT");
  const fehler = () => new Error("Kalendereinträge fehlen oder sind ungültig.");
  if (spiele.length !== anzahl || nummer !== anzahl) throw fehler();
  const auswahl = new Map<string, (typeof spiele)[number]>();
  for (const e of spiele) {
    if (typeof e.uid !== "string" || !/^\d+-/.test(e.uid)) throw fehler();
    e.uid = e.uid.replace(/^\d+-/, "");
    if (!e.uid.trim() || e.recurrenceid ||
        (e.status !== "CANCELLED" && (!e.start || !Number.isFinite(+e.start))) ||
        (e.end && !Number.isFinite(+e.end)) ||
        !Number.isSafeInteger(e.sequence ?? 0) || (e.sequence ?? 0) < 0 ||
        (e.lastmodified && !Number.isFinite(+e.lastmodified))) throw fehler();
    const alt = auswahl.get(e.uid);
    if (alt) {
      const folge = (e.sequence ?? 0) - (alt.sequence ?? 0);
      const zeit = e.lastmodified && alt.lastmodified ? +e.lastmodified - +alt.lastmodified : 0;
      if (!folge && !zeit) throw fehler();
      if ((folge || zeit) < 0) continue;
    }
    auswahl.set(e.uid, e);
  }
  return Object.fromEntries(auswahl);
}
