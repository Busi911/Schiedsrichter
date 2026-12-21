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
export function holeKalender(roh: string, signal = AbortSignal.timeout(12000), sprung = 0): Promise<string> {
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
        try { resolve(holeKalender(new URL(res.headers.location, url).href, signal, sprung + 1)); }
        catch { fehler(); }
        return;
      }
      if (status !== 200) { res.destroy(); fehler(); return; }
      let bytes = 0;
      const teile: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 2_000_000) { res.destroy(); fehler(); return; }
        teile.push(chunk);
      });
      res.on("end", () => res.complete ? resolve(Buffer.concat(teile).toString("utf8")) : fehler());
    });
    req.on("error", fehler);
  });
}

export async function leseKalender(text: string) {
  const inhalt = text.trim();
  const anzahl = inhalt.match(/^BEGIN:VEVENT\r?$/gm)?.length ?? 0;
  if (!inhalt.startsWith("BEGIN:VCALENDAR") || !inhalt.endsWith("END:VCALENDAR")
      || !anzahl || anzahl !== inhalt.match(/^END:VEVENT\r?$/gm)?.length) throw new Error("Unvollständiger Kalender.");
  const events = await kalender.parseICS(inhalt);
  const spiele = Object.values(events).filter(e => e?.type === "VEVENT");
  if (spiele.length !== anzahl || spiele.some(e => !e.uid?.trim() || !e.start || !Number.isFinite(+e.start))) {
    throw new Error("Kalendereinträge fehlen oder sind ungültig.");
  }
  return events;
}
