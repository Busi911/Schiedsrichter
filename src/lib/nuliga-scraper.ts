import { leseCache, oeffentlicherGet } from "./import-abruf";
import "server-only";
import { berlinOffset } from "./format";

// Automatischer Ersatz für den bisherigen manuellen nuLiga-Export-Workflow
// (n8n: Formular mit bis zu drei Hallen-IDs -> HTML-Scrape pro Halle+Monat
// -> JSON). Baut exakt dasselbe JSON-Format wie der bisherige Export, damit
// parseRundenspielJson (src/lib/rundenspiel-import.ts, samt Tests) unverändert
// weiterverwendet werden kann.
//
// Domain/Verband sind bewusst fest verdrahtet auf den einen bereits
// getesteten Anbieter (siehe README: "nuLiga, u.a. beim Hessischen
// Handballverband") — andere Landesverbände nutzen andere nuLiga-Domains
// und müssten hier als weitere Konstante ergänzt werden, sobald das
// gebraucht wird.
const VERBAND_DOMAINS: Record<string, string> = {
  HHV: "hhv-handball.liga.nu",
  HVBerlin: "hvberlin-handball.liga.nu",
};
const VERBAND_FEDERATIONS: Record<string, string> = {
  HHV: "HHV",
  HVBerlin: "HVBerlin",
};

const MONAT_NAMEN = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

export type MonatsUrl = {
  locationId: string;
  requestedMonth: string;
  url: string;
};

// Rollierendes Fenster statt fester Start-/Endmonat-Eingabe: läuft die
// Synchronisierung automatisch per Cron, würde ein einmalig eingegebener
// Zeitraum mit der Zeit veralten und müsste jede Saison manuell nachgepflegt
// werden — das ist genau die Reibung, die der automatische Import beseitigen
// soll.
//
// Ein Monat rückwärts standardmäßig mit dabei: Anwurfzeiten/Ergebnisse für
// bereits gespielte Partien werden bei nuLiga teils erst nachträglich
// eingetragen (siehe verlegte/nachgemeldete Spiele) — ohne den Rückwärts-
// Monat würden solche Nachträge nie mehr synchronisiert, sobald der Monat
// aus dem reinen Vorwärts-Fenster gerollt ist.
export function baueMonatsUrls(
  hallenIds: string[],
  anzahlMonateVorwaerts = 10,
  jetzt = new Date(),
  anzahlMonateRueckwaerts = 1,
  verband = "HHV"
): MonatsUrl[] {
  const domain = VERBAND_DOMAINS[verband] ?? VERBAND_DOMAINS.HHV;
  const federation = VERBAND_FEDERATIONS[verband] ?? VERBAND_FEDERATIONS.HHV;
  const urls: MonatsUrl[] = [];

  for (const locationId of new Set(hallenIds)) {
    let jahr = jetzt.getFullYear();
    let monat = jetzt.getMonth() + 1; // 1-12
    for (let i = 0; i < anzahlMonateRueckwaerts; i++) {
      monat--;
      if (monat < 1) {
        monat = 12;
        jahr--;
      }
    }

    for (let i = 0; i < anzahlMonateVorwaerts + anzahlMonateRueckwaerts; i++) {
      const monatName = MONAT_NAMEN[monat - 1];
      const monatParam = encodeURIComponent(`${monatName} ${jahr}`).replace(
        /%20/g,
        "+"
      );
      urls.push({
        locationId,
        requestedMonth: `${jahr}-${String(monat).padStart(2, "0")}`,
        url:
          `https://${domain}/cgi-bin/WebObjects/nuLigaHBDE.woa/wa/courtInfo` +
          `?month=${monatParam}&federation=${federation}&location=${locationId}`,
      });

      monat++;
      if (monat > 12) {
        monat = 1;
        jahr++;
      }
    }
  }

  return urls;
}

function decodeHtml(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&auml;/gi, "ä")
    .replace(/&ouml;/gi, "ö")
    .replace(/&uuml;/gi, "ü")
    .replace(/&Auml;/g, "Ä")
    .replace(/&Ouml;/g, "Ö")
    .replace(/&Uuml;/g, "Ü")
    .replace(/&szlig;/gi, "ß")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

function extractLocationName(html: string, locationId: string): string {
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match) {
    const heading = decodeHtml(h1Match[1])
      .replace(/\s*Hallenspielplan\s*$/i, "")
      .replace(/\s*\(\d+\)\s*$/, "")
      .trim();
    if (heading) return heading;
  }
  return `nuLiga Halle ${locationId}`;
}

type NuligaEvent = {
  date: string;
  time: string;
  start: string;
  title: string;
  gameNumber: string | null;
  category: string | null;
  league: string | null;
  home: string;
  away: string;
  location: string;
  locationId: string;
  // Zellen nach "away" (z.B. Schiedsrichter-Kürzel) — Inhalt/Vorhandensein
  // je Landesverband/Hallenseite unbestätigt, daher unausgewertet
  // durchgereicht statt geraten geparst (siehe beschreibung in
  // rundenspiel-import.ts, wo das sichtbar an den Admin durchgereicht wird).
  zusatz: string | null;
};

// Analog zum bisherigen n8n-Code-Node "Events aufbereiten": Tabellenzeilen
// im nuLiga-HTML sind reines <td>-Markup ohne stabile Klassen, daher
// zeilenweise über Zellenanzahl/-inhalt statt über CSS-Selektoren geparst.
export function parseNuligaSeite(
  html: string,
  locationId: string
): { locationName: string; events: NuligaEvent[] } {
  const locationName = extractLocationName(html, locationId);
  const rows = html.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? [];
  const events: NuligaEvent[] = [];
  let currentDate: string | null = null;

  for (const row of rows) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
      decodeHtml(m[1])
    );
    if (cells.length < 5) continue;

    const foundDate = cells.find((c) => /^\d{2}\.\d{2}\.\d{4}$/.test(c));
    if (foundDate) currentDate = foundDate;
    if (!currentDate) continue;

    // Exakter Match (^...$) ist hier bewusst strenger als nötig, um nur die
    // reine Uhrzeit zu erkennen: nuLiga hängt bei generierten Rundenturnier-
    // Platzhalter-Paarungen, die durch ein individuell angesetztes
    // Freundschaftsspiel zur selben Zeit ersetzt wurden, ein "x" DIREKT IN
    // DIESELBE Zelle an (z.B. "10:30 x", kein eigenes <td>, siehe
    // decodeHtml). Der exakte Match verwirft solche Zeilen daher automatisch
    // über "timeIndex < 0" weiter unten, statt einen Phantom-Termin für einen
    // längst ersetzten Platzhalter-Slot anzulegen — kein zusätzlicher
    // Sonderfall nötig.
    const timeIndex = cells.findIndex((c) => /^\d{2}:\d{2}$/.test(c));
    if (timeIndex < 0) continue;

    const afterTime = cells.slice(timeIndex + 1);
    const gameNumberIndex = afterTime.findIndex((c) => /^\d+$/.test(c));
    if (gameNumberIndex < 0) continue;

    const gameNumber = afterTime[gameNumberIndex] || null;
    const category = afterTime[gameNumberIndex + 1] || null;
    const league = afterTime[gameNumberIndex + 2] || null;
    const home = afterTime[gameNumberIndex + 3];
    const away = afterTime[gameNumberIndex + 4];
    if (!league || !home || !away) continue;
    const zusatzZellen = afterTime.slice(gameNumberIndex + 5).filter(Boolean);

    const dateMatch = currentDate.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (!dateMatch) continue;
    const isoDate = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
    const time = cells[timeIndex];

    events.push({
      date: isoDate,
      time,
      start: `${isoDate}T${time}:00${berlinOffset(isoDate)}`,
      title: `${home} – ${away}`,
      gameNumber,
      category,
      league,
      home,
      away,
      location: locationName,
      locationId,
      zusatz: zusatzZellen.length ? zusatzZellen.join(" · ") : null,
    });
  }

  return { locationName, events };
}

export type NuligaHolFehler = { locationId: string; requestedMonth: string; grund: string };

// Ein Eintrag pro abgerufener URL — auch bei Erfolg, nicht nur bei Fehlern.
// Ohne das wäre "0 Spiele gefunden" nicht von "Seite falsch geparst" oder
// "Server hat eine leere/andere Seite geliefert" unterscheidbar (siehe
// /admin/einstellungen, wo eine Kurzfassung angezeigt wird).
export type NuligaDiagnose = {
  locationId: string;
  requestedMonth: string;
  httpStatus: number;
  htmlLaenge: number;
  zeilenGefunden: number;
  eventsGefunden: number;
};

// nuLiga (ein sehr altes Apple-WebObjects-Java-Framework) liefert bei
// Anfragen ohne plausiblen Browser-Header teils andere/leere Seiten aus.
// fetch() setzt von sich aus keinen browserähnlichen User-Agent — hier
// daher explizit einen mitgeben.
const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7",
};

const monatsdaten = leseCache<ReturnType<typeof parseNuligaSeite> & {
  httpStatus: number; htmlLaenge: number; zeilenGefunden: number; cacheErlaubt: boolean;
}>();

// Ruft alle Monats-URLs ab (best effort — ein einzelner fehlgeschlagener
// Monat/Halle bricht den Gesamtlauf nicht ab) und aggregiert die Ergebnisse
// zum selben Block-Format wie der bisherige manuelle JSON-Export
// ({location, events}[], siehe rundenspiel-import.test.ts), als JSON-Text für
// parseRundenspielJson.
export async function holeNuligaJson(
  hallenIds: string[],
  anzahlMonateVorwaerts = 10,
  jetzt = new Date(),
  verband?: string
): Promise<{ json: string; fehler: NuligaHolFehler[]; diagnose: NuligaDiagnose[] }> {
  const urls = baueMonatsUrls(hallenIds, anzahlMonateVorwaerts, jetzt, 1, verband);
  const fehler: NuligaHolFehler[] = [];
  const diagnose: NuligaDiagnose[] = [];

  const blockByLocation = new Map<
    string,
    { location: { id: string; name: string }; events: NuligaEvent[] }
  >();

  // Zwei Abrufe gleichzeitig, Auswertung weiter in Monatsreihenfolge.
  for (let i = 0; i < urls.length; i += 2) {
    const gruppe = urls.slice(i, i + 2);
    const antworten = await Promise.allSettled(gruppe.map(async eintrag => {
      const nah = eintrag.requestedMonth === jetzt.toISOString().slice(0, 7);
      return monatsdaten(eintrag.url, async () => {
        const { text, status, cacheErlaubt } = await oeffentlicherGet(eintrag.url, { headers: BROWSER_HEADERS });
        if (!/<table\b/i.test(text)) throw new Error("Keine Hallentabelle erkannt");
        return {
          ...parseNuligaSeite(text, eintrag.locationId),
          cacheErlaubt, httpStatus: status, htmlLaenge: text.length, zeilenGefunden: (text.match(/<tr\b/gi) ?? []).length,
        };
      }, daten => daten.cacheErlaubt && daten.events.length && daten.events.every(e => !e.zusatz) ? (nah ? 60_000 : 300_000) : 0);
    }));
    for (const [index, antwort] of antworten.entries()) {
      const eintrag = gruppe[index];
      try {
        if (antwort.status === "rejected") throw antwort.reason;
        const { locationName, events, httpStatus, htmlLaenge, zeilenGefunden } = antwort.value;
        diagnose.push({
          locationId: eintrag.locationId,
          requestedMonth: eintrag.requestedMonth,
          httpStatus,
          htmlLaenge,
          zeilenGefunden,
          eventsGefunden: events.length,
        });

        const block = blockByLocation.get(eintrag.locationId) ?? {
          location: { id: eintrag.locationId, name: locationName },
          events: [],
        };
        block.events.push(...events);
        blockByLocation.set(eintrag.locationId, block);
      } catch (err) {
        fehler.push({
          locationId: eintrag.locationId,
          requestedMonth: eintrag.requestedMonth,
          grund: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return { json: JSON.stringify([...blockByLocation.values()]), fehler, diagnose };
}
