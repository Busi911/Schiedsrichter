import type { BundesLiga, MatchStatus } from "../match";
import { attr, alleMit, nachfahren, parseHtml, textGetrennt, textInhalt, type Knoten } from "../spieltag/html";
import { QuellLayoutFehler, type QuellSpiel, type QuellTabellenzeile, type QuellTeam } from "../spieltag/types";
import { loeseDatum, mappeStatus, startZeit, zerlege, type Spielzeile, type Zeilenteil } from "../spieltag/zeile";
import { findeSpieltagLinks, matchSchluessel, NDR_BASIS, teamId } from "./urls";

// Parser für NDR-Ergebnisseiten (Männer-Bundesliga). Aufbau der Seite (laut Beschreibung): Abschnitte "N. Spieltag" mit Zeilen Datum/Uhrzeit,
// Paarung, Erg. (Endstand, Halbzeitstand) und Abschnitte "Tabelle N. Spieltag" mit Platz, Verein, Spiele, Siege, Unentschieden, Niederlagen,
// Tordifferenz, Tore, Punkte. Es werden KEINE Positionen (nth-child) oder CSS-Klassen angenommen: Abschnitte über ihre Überschriften, Zeilen über
// den sichtbaren Text (innerstes Element, das sich als Zeile lesen lässt). Was nicht lesbar ist, wird gemeldet statt geraten.

const QUELLE_NAME = "ndr.de";

export function istErlaubteLogoUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "ndr.de" || u.hostname.endsWith(".ndr.de"));
  } catch {
    return false;
  }
}

export function absolutUrl(href: string): string {
  try {
    return new URL(href, NDR_BASIS).toString();
  } catch {
    return href;
  }
}

// Logo aus einem <img>: src, data-src oder das erste srcset-Element, nur von ndr.de (https). Nie aus Name oder Slug konstruiert.
export function logoAusKnoten(k: Knoten): { url: string | null; gesehen: string | null } {
  let gesehen: string | null = null;
  for (const bild of [...nachfahren(k)].filter((n) => n.tag === "img")) {
    const kandidaten = [attr(bild, "src"), attr(bild, "data-src"), attr(bild, "data-lazy-src"), attr(bild, "srcset")?.split(",")[0]?.trim().split(/\s+/)[0] ?? null];
    for (const roh of kandidaten) {
      if (!roh || roh.startsWith("data:")) continue;
      const url = absolutUrl(roh);
      gesehen ??= url;
      if (istErlaubteLogoUrl(url)) return { url, gesehen };
    }
  }
  return { url: null, gesehen };
}

const namensSchluessel = (n: string) => teamId(n);
const gueltigeZeit = (h: number, m: number) => h <= 23 && m <= 59;
const zeitText = (h: number, m: number) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;

// Eine Spielzeile: genau zwei Namen. Zahlenpaare VOR den Namen sind die Uhrzeit, ein Paar zwischen oder hinter den Namen das Ergebnis, ein weiteres
// (oder "Halbzeit: d:d" / "(d:d)") der Halbzeitstand. Steht hinter den Namen nur EIN Paar ohne Halbzeitstand und ist es eine gültige Uhrzeit,
// ist es die Anstoßzeit (Spiel noch nicht gespielt).
export function deuteNdrZeile(teile: Zeilenteil[]): Spielzeile | null {
  const namen = teile.map((t, i) => ({ t, i })).filter((x): x is { t: Extract<Zeilenteil, { art: "text" }>; i: number } => x.t.art === "text");
  let heim: string;
  let gast: string;
  let i1: number;
  let i2: number;
  if (namen.length === 2) {
    [heim, gast] = [namen[0].t.wert, namen[1].t.wert];
    i1 = namen[0].i;
    i2 = namen[1].i;
  } else if (namen.length === 1) {
    const geteilt = namen[0].t.wert.split(/\s+[-–—:]\s+|\s+vs\.?\s+/i);
    if (geteilt.length !== 2) return null;
    [heim, gast] = geteilt.map((x) => x.trim());
    i1 = i2 = namen[0].i;
  } else return null;
  if (!heim || !gast) return null;

  const paare = teile.map((t, i) => ({ t, i })).filter((x): x is { t: Extract<Zeilenteil, { art: "zahlenpaar" }>; i: number } => x.t.art === "zahlenpaar");
  const hz = teile.find((t): t is Extract<Zeilenteil, { art: "halbzeit" }> => t.art === "halbzeit");
  const statusTeil = teile.find((t): t is Extract<Zeilenteil, { art: "status" }> => t.art === "status");
  const gueltig = (p: { t: { heim: number; gast: number } }) => gueltigeZeit(p.t.heim, p.t.gast);

  const vor = paare.filter((p) => p.i < i1);
  const rest = paare.filter((p) => p.i > i1 && (i1 === i2 || p.i !== i2));
  let zeit = vor.find(gueltig) ?? null;
  let ergebnis: (typeof paare)[number] | null = null;
  let halb: (typeof paare)[number] | null = null;
  if (rest.length > 0) {
    if (!zeit && !hz && rest.length === 1 && gueltig(rest[0]) && rest[0].i > i2) zeit = rest[0];
    else {
      ergebnis = rest[0];
      halb = rest[1] ?? null;
    }
  }
  const datum = teile.find((t): t is Extract<Zeilenteil, { art: "datum" }> => t.art === "datum");
  const spieltag = teile.find((t): t is Extract<Zeilenteil, { art: "spieltag" }> => t.art === "spieltag");
  const status = statusTeil ? mappeStatus(statusTeil.wert) : ergebnis ? "finished" : zeit ? "scheduled" : null;
  return {
    heim,
    gast,
    status,
    statusText: statusTeil?.wert ?? null,
    minute: null,
    datum: datum ? { tag: datum.tag, monat: datum.monat, jahr: datum.jahr } : null,
    uhrzeit: zeit ? zeitText(zeit.t.heim, zeit.t.gast) : null,
    heimTore: ergebnis?.t.heim ?? null,
    gastTore: ergebnis?.t.gast ?? null,
    halbzeitHeim: hz?.heim ?? halb?.t.heim ?? null,
    halbzeitGast: hz?.gast ?? halb?.t.gast ?? null,
    spieltag: spieltag?.wert ?? null,
  };
}

// Tabellenzeile: "1 1. VfL Potsdam 6 6 0 0 +17 182:165 12:0" (Tordifferenz und Tore in beliebiger Reihenfolge). Beschriftungen in der Zeile
// ("2 Spiele", "71:55 Tore", "4:0 Punkte") werden vorher entfernt.
const TAB_ZEILE = /^(\d{1,2})\.?\s+(.+?)\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(?:([+\-−–]?\s?\d{1,4})\s+(\d{1,4})\s*:\s*(\d{1,4})|(\d{1,4})\s*:\s*(\d{1,4})\s+([+\-−–]?\s?\d{1,4}))\s+(\d{1,3})\s*:\s*(\d{1,3})$/;
const tabellenText = (k: Knoten) => textGetrennt(k).replace(/\|/g, " ").replace(/\b(?:Spiele|Siege|Unentschieden|Niederlagen|Tore|Punkte|Sp\.)\b/gi, " ").replace(/[\s ]+/g, " ").trim();

// Echte Struktur (ndr.de, geprüft per Diagnose): je Spiel ein <tr class="sport-match"> mit span.date ("27.08."), div.time ("19:00"), zwei Teamblöcken
// (Link …_gameplan-mannschafthandball276.html = stabile Team-ID; span.nb-xs = Langname, span.ob-xs = Kurzname) und td.erg mit span.finalresult ("35:27")
// und span.interimresult ("(17:15)"). Die Team-ID aus dem Link ist der Schlüssel; der Name nie.
const TEAM_HREF = /_gameplan-(mannschaft[a-z]*\d+)\.html/i;
const hatKlasse = (k: Knoten, name: string) => (attr(k, "class") ?? "").split(/\s+/).includes(name);
const mitKlasse = (k: Knoten, name: string) => [...nachfahren(k)].filter((x) => hatKlasse(x, name));
const sauber = (t: string) => t.replace(/[\s　]+/g, " ").trim();

// Spielstatistik-Link aus einer Spielzeile extrahieren (relativer Pfad ohne Domain).
// NDR verlinkt jeden Spiel mit '[Ticker](/sport/ergebnisse/spielstatistik-NNNN.html)'
// oder '[Statistik](…)'; der Link steht im Aktionsbereich (td.col-actions) neben dem Ergebnis.
const SPIELSTATISTIK_HREF = /\/sport\/ergebnisse\/spielstatistik-\d+\.html/i;
function spielstatistikPfad(k: Knoten): string | null {
  for (const a of alleMit(k, "a")) {
    const href = attr(a, "href");
    if (!href) continue;
    // Kann absolut (https://www.ndr.de/…) oder relativ (/sport/…) sein.
    const pfad = href.match(SPIELSTATISTIK_HREF)?.[0];
    if (pfad) return pfad; // bereits relativ (Pfad ohne Domain)
  }
  return null;
}

type TeamBlock = { id: string; name: string; logoUrl: string | null };
function teamBloecke(n: Knoten): TeamBlock[] {
  const res: TeamBlock[] = [];
  for (const a of alleMit(n, "a")) {
    const m = (attr(a, "href") ?? "").match(TEAM_HREF);
    if (!m) continue;
    const id = m[1].toLowerCase();
    if (res.some((r) => r.id === id)) continue;
    const spans = [...nachfahren(a)].filter((x) => x.tag === "span");
    const lang = spans.find((x) => hatKlasse(x, "nb-xs")) ?? spans[0];
    const name = sauber(textInhalt(lang ?? a));
    if (!name) continue;
    res.push({ id, name, logoUrl: logoAusKnoten(a.eltern ?? a).url });
  }
  return res;
}
const zahlenpaar = (k: Knoten | undefined) => {
  const m = k ? textInhalt(k).match(/(\d{1,3})\s*:\s*(\d{1,3})/) : null;
  return m ? ([Number(m[1]), Number(m[2])] as const) : null;
};

export type NdrSeite = {
  spiele: QuellSpiel[];
  tabellen: Map<number | null, QuellTabellenzeile[]>;
  teams: QuellTeam[];
  spieltage: number[]; // Abschnitte "N. Spieltag" auf der Seite
  navigation: { spieltag: number; href: string }[];
  aktuellerSpieltag: number | null; // höchster Spieltag mit mindestens einem Ergebnis
  warnungen: string[];
};

export function parseNdrSeite(html: string, k: { liga: BundesLiga; saison: string; jetzt?: Date }): NdrSeite {
  const jetzt = k.jetzt ?? new Date();
  const start = Number(k.saison.slice(0, 4)) || jetzt.getFullYear();
  const wurzel = parseHtml(html);
  // Nur Seitenmerkmale prüfen. Teamlinks können auf eine andere Liga verweisen.
  const titel = [...alleMit(wurzel, "title"), ...alleMit(wurzel, "h1")].map(n => textInhalt(n)).join(" ");
  const canonical = alleMit(wurzel, "link").find(n => attr(n, "rel") === "canonical");
  const adresse = canonical ? attr(canonical, "href") ?? "" : "";
  const kennung = k.liga === "hbl1" ? "182" : "186";
  const liga = titel.match(/\b([12])\.?\s*(?:Handball[ -]*)?(?:Bundesliga|HBL)\b/i)?.[1];
  if ((liga && liga !== k.liga.slice(-1)) ||
      [...adresse.matchAll(/handballmaenner-(\d+)/gi)].some(m => m[1] !== kennung)) {
    throw new QuellLayoutFehler(QUELLE_NAME, "Falsche Liga");
  }
  for (const m of (titel + " " + adresse).matchAll(/\b(20\d{2})\s*[/–-]\s*(20\d{2}|\d{2})\b(?!-\d{2}\b)/g)) {
    if (+m[1] !== start || Number(m[2].slice(-2)) !== (start + 1) % 100) {
      throw new QuellLayoutFehler(QUELLE_NAME, "Falsche Saison");
    }
  }
  const warnungen: string[] = [];
  const rohSpiele = new Map<string, QuellSpiel>();
  const tabellen = new Map<number | null, QuellTabellenzeile[]>();
  const teams = new Map<string, QuellTeam>();
  const ctx: { spiel: number | null; tabelle: number | null | undefined; datum: string | null } = { spiel: null, tabelle: undefined, datum: null };
  let nichtLesbar = 0;

  // Bei Spielberichten verweisen beide Namen auf denselben Artikel.
  // Nur eindeutige Langnamen aus Tabellenzeilen liefern eine sichere Team-ID.
  const nachName = new Map<string, TeamBlock | null>();
  for (const zeile of alleMit(wurzel, "tr")) {
    if (!TAB_ZEILE.test(tabellenText(zeile))) continue;
    for (const team of teamBloecke(zeile)) {
      const alt = nachName.get(team.name);
      nachName.set(team.name, alt === undefined || alt?.id === team.id ? team : null);
    }
  }

  const besuche = (n: Knoten): boolean => {
    // Auswahlmenüs ("1. Spieltag" … als <option>) sind keine Überschriften.
    if (["script", "style", "head", "title", "noscript", "select", "option"].includes(n.tag)) return false;
    const text = textInhalt(n);
    if (text.length <= 60) {
      const sp = text.match(/^(?:Ergebnisse\s+)?(\d{1,2})\.\s*Spieltag$/i);
      const tab = text.match(/^Tabelle\b.{0,20}?(\d{1,2})\.\s*Spieltag$/i);
      if (sp) {
        ctx.spiel = Number(sp[1]);
        ctx.tabelle = undefined;
        ctx.datum = null;
      } else if (tab) {
        ctx.tabelle = Number(tab[1]);
        ctx.spiel = null;
      } else if (text.length <= 30) {
        const teile = zerlege(text);
        if (teile.length === 1 && teile[0].art === "datum") ctx.datum = loeseDatum(teile[0], start) ?? ctx.datum;
      }
    }
    let gefunden = false;
    for (const kind of n.kinder) if (typeof kind !== "string") gefunden = besuche(kind) || gefunden;
    if (gefunden) return true;

    // Tabellenzeile (überall erkennbar)
    const m = tabellenText(n).match(TAB_ZEILE);
    if (m) {
      const gruppe = ctx.tabelle ?? null;
      const liste = tabellen.get(gruppe) ?? [];
      const rang = Number(m[1]);
      const bloecke = teamBloecke(n);
      const name = bloecke[0]?.name ?? m[2].trim();
      const id = bloecke[0]?.id ?? teamId(name);
      if (!liste.some((z) => z.teamId === id)) {
        const diff = (m[7] ?? m[12]).replace(/[−–]/g, "-").replace(/\s/g, "");
        const logo = logoAusKnoten(n);
        liste.push({
          teamId: id,
          name,
          logoUrl: bloecke[0]?.logoUrl ?? logo.url,
          rang,
          spiele: Number(m[3]),
          siege: Number(m[4]),
          unentschieden: Number(m[5]),
          niederlagen: Number(m[6]),
          torePlus: Number(m[8] ?? m[10]),
          toreMinus: Number(m[9] ?? m[11]),
          tordifferenz: Number(diff),
          punktePlus: Number(m[13]),
          punkteMinus: Number(m[14]),
          punkteRoh: `${m[13]}:${m[14]}`,
        });
        tabellen.set(gruppe, liste);
      }
      return true;
    }

    // Spielzeile (nur innerhalb eines Abschnitts "N. Spieltag"): zuerst über die Teamblöcke der echten Seite, sonst über den sichtbaren Text.
    if (ctx.spiel !== null) {
      let bloecke = teamBloecke(n);
      if (n.tag === "tr" && hatKlasse(n, "sport-match") && bloecke.length < 2 && mitKlasse(n, "teamwrapper").length) {
        const seiten = mitKlasse(n, "teamwrapper").map(wrapper => {
          const direkt = teamBloecke(wrapper);
          if (direkt.length) return direkt.length === 1 ? direkt[0] : null;
          const links = alleMit(wrapper, "a").filter(a => (attr(a, "href") ?? "").startsWith("/sport/handball/"));
          const lang = links.length === 1 ? mitKlasse(links[0], "nb-xs") : [];
          return lang.length === 1 ? nachName.get(sauber(textInhalt(lang[0]))) : null;
        });
        const [heim, gast] = seiten;
        if (seiten.length !== 2 || !heim || !gast || heim.id === gast.id) {
          warnungen.push("Spielbericht ohne eindeutige Teamzuordnung");
          nichtLesbar++;
          return true;
        }
        bloecke = [heim, gast];
      }
      const datumKn = mitKlasse(n, "date")[0];
      const zeitKn = mitKlasse(n, "time")[0];
      const final = mitKlasse(n, "finalresult")[0];
      const live = mitKlasse(n, "liveresult")[0];
      const statusKn = mitKlasse(n, "match-state")[0];
      if (bloecke.length === 2 && (datumKn || zeitKn || final || live)) {
        const d = datumKn ? zerlege(textInhalt(datumKn)).find((t) => t.art === "datum") : undefined;
        const datum = (d && d.art === "datum" ? loeseDatum(d, start) : null) ?? ctx.datum;
        const zeit = zeitKn ? textInhalt(zeitKn).match(/(\d{1,2}):(\d{2})/) : null;
        const uhrzeit = zeit && gueltigeZeit(Number(zeit[1]), Number(zeit[2])) ? zeitText(Number(zeit[1]), Number(zeit[2])) : null;
        if (!datum) {
          nichtLesbar++;
          warnungen.push(`${bloecke[0].name} – ${bloecke[1].name}: Datum nicht lesbar`);
          return true;
        }
        const ergebnis = zahlenpaar(final);
        const liveErgebnis = zahlenpaar(live);
        const halb = zahlenpaar(mitKlasse(n, "interimresult")[0]);
        const beginn = startZeit(datum, uhrzeit);
        const schluessel = matchSchluessel(k.liga, start, ctx.spiel, bloecke[0].id, bloecke[1].id);
        // Status: finalresult → finished; liveresult → live (mit match-state
        // als Statuswort: "Pause", "2. HZ", "1. HZ" → halftime/live).
        const statusWort = statusKn ? textInhalt(statusKn).trim() : null;
        const status: MatchStatus | null = ergebnis
          ? "finished"
          : liveErgebnis
            ? mappeStatus(statusWort) ?? "live"
            : beginn && beginn.getTime() < jetzt.getTime()
              ? null
              : "scheduled";
        rohSpiele.set(schluessel, {
          externalMatchId: schluessel,
          matchPfad: spielstatistikPfad(n),
          spieltag: ctx.spiel,
          datum,
          uhrzeit,
          startTime: beginn,
          status,
          minute: null,
          home: { externalId: bloecke[0].id, name: bloecke[0].name, logoUrl: bloecke[0].logoUrl },
          away: { externalId: bloecke[1].id, name: bloecke[1].name, logoUrl: bloecke[1].logoUrl },
          homeScore: ergebnis?.[0] ?? liveErgebnis?.[0] ?? null,
          awayScore: ergebnis?.[1] ?? liveErgebnis?.[1] ?? null,
          halftimeHomeScore: ergebnis && halb ? halb[0] : null,
          halftimeAwayScore: ergebnis && halb ? halb[1] : null,
          venue: null,
          ort: null,
          sourceUrl: null,
        });
        return true;
      }
      const roh = textGetrennt(n);
      if (roh.length >= 5 && roh.length <= 400) {
        const z = deuteNdrZeile(zerlege(roh));
        if (z && (z.heimTore !== null || z.uhrzeit)) {
          const datum = (z.datum ? loeseDatum(z.datum, start) : null) ?? ctx.datum;
          if (!datum) {
            nichtLesbar++;
            warnungen.push(`${z.heim} – ${z.gast}: Datum nicht lesbar`);
            return true;
          }
          const spieltag = ctx.spiel;
          const beginn = startZeit(datum, z.uhrzeit);
          const logos = logoAusKnoten(n);
          const schluessel = matchSchluessel(k.liga, start, spieltag, z.heim, z.gast);
          const status = z.status === "scheduled" && beginn && beginn.getTime() < jetzt.getTime() ? null : z.status;
          rohSpiele.set(schluessel, {
            externalMatchId: schluessel,
            matchPfad: spielstatistikPfad(n),
            spieltag,
            datum,
            uhrzeit: z.uhrzeit,
            startTime: beginn,
            status,
            minute: null,
            home: { externalId: teamId(z.heim), name: z.heim, logoUrl: logos.url },
            away: { externalId: teamId(z.gast), name: z.gast, logoUrl: null },
            homeScore: z.heimTore,
            awayScore: z.gastTore,
            halftimeHomeScore: z.halbzeitHeim,
            halftimeAwayScore: z.halbzeitGast,
            venue: null,
            ort: null,
            sourceUrl: null,
          });
          return true;
        }
      }
    }
    return false;
  };
  besuche(wurzel);

  // Tabellenzeilen ohne Team-Link bekommen die Team-ID aus den Spielen (gleicher Name).
  const idJeName = new Map<string, string>();
  for (const sp of rohSpiele.values()) for (const t of [sp.home, sp.away]) idJeName.set(namensSchluessel(t.name), t.externalId);
  for (const liste of tabellen.values()) for (const z of liste) if (z.teamId.startsWith("name:")) z.teamId = idJeName.get(namensSchluessel(z.name)) ?? z.teamId;

  // Logos der Tabelle für die Spiele, Teams aus Tabelle und Spielen
  const alleTabellenZeilen = [...tabellen.values()].flat();
  const logoJeTeam = new Map(alleTabellenZeilen.filter((z) => z.logoUrl).map((z) => [z.teamId, z.logoUrl!]));
  const spiele = [...rohSpiele.values()].map((s) => ({
    ...s,
    home: { ...s.home, logoUrl: logoJeTeam.get(s.home.externalId) ?? s.home.logoUrl },
    away: { ...s.away, logoUrl: logoJeTeam.get(s.away.externalId) ?? s.away.logoUrl },
  }));
  for (const z of alleTabellenZeilen) teams.set(z.teamId, { externalId: z.teamId, slug: null, name: z.name, shortName: null, logoUrl: z.logoUrl, league: k.liga, sourceUrl: null });
  for (const s of spiele) for (const t of [s.home, s.away]) if (!teams.has(t.externalId)) teams.set(t.externalId, { externalId: t.externalId, slug: null, name: t.name, shortName: null, logoUrl: t.logoUrl, league: k.liga, sourceUrl: null });
  if (alleTabellenZeilen.length > 0) {
    const bekannt = new Set(alleTabellenZeilen.map((z) => z.teamId));
    const fremd = [...new Set(spiele.flatMap((s) => [s.home, s.away]).filter((t) => !bekannt.has(t.externalId)).map((t) => t.name))];
    if (fremd.length > 0) warnungen.push(`Name in den Ergebnissen, aber nicht in der Tabelle: ${fremd.slice(0, 4).join(", ")}`);
  }

  const hrefs = alleMit(wurzel, "a").map((a) => attr(a, "href") ?? "").filter(Boolean);
  const ligen = new Set(hrefs.map(h => h.match(/handballmaenner-(\d+)~_matchDay-/i)?.[1]).filter(Boolean));
  if (ligen.size && !ligen.has(kennung)) throw new QuellLayoutFehler(QUELLE_NAME, "Falsche Liga in der Spieltagsnavigation");
  if (!liga && !adresse.includes("handballmaenner-" + kennung) && !ligen.has(kennung)) {
    throw new QuellLayoutFehler(QUELLE_NAME, "Liga nicht erkennbar");
  }
  const navigation = findeSpieltagLinks(hrefs).map((l) => ({ spieltag: l.spieltag, href: absolutUrl(l.href) }));
  const spieltage = [...new Set(spiele.map((s) => s.spieltag).filter((x): x is number => x !== null))].sort((a, b) => a - b);
  const mitErgebnis = spiele.filter((s) => s.homeScore !== null && s.spieltag !== null).map((s) => s.spieltag!);
  if (spiele.length === 0 && alleTabellenZeilen.length === 0) throw new QuellLayoutFehler(QUELLE_NAME, "weder Spiele (Abschnitte „N. Spieltag“) noch Tabelle erkannt");
  if (nichtLesbar > 0 && nichtLesbar > spiele.length) throw new QuellLayoutFehler(QUELLE_NAME, `${nichtLesbar} Spielzeilen nicht lesbar`);
  return { spiele, tabellen, teams: [...teams.values()], spieltage, navigation, aktuellerSpieltag: mitErgebnis.length ? Math.max(...mitErgebnis) : null, warnungen };
}

// Gemeinsame Grenze für Diagnose, Quellentest und Import. Bei einer
// Ersatzseite dürfen auch Teams und Tabellen nicht in den Abgleich gelangen.
export function parseNdrSpieltag(html: string, k: { liga: BundesLiga; saison: string; spieltag: number; jetzt?: Date }) {
  const s = parseNdrSeite(html, k);
  const spiele = s.spiele.filter(x => x.spieltag === k.spieltag);
  if (!spiele.length) {
    throw new QuellLayoutFehler(QUELLE_NAME,
      `Spieltag ${k.spieltag} fehlt. Gefunden: ${s.spieltage.join(", ") || "keine Spiele"}`);
  }
  const start = Number(k.saison.slice(0, 4));
  if (spiele.some(x => x.datum && (x.datum < `${start}-07-01` || x.datum >= `${start + 1}-07-01`))) {
    throw new QuellLayoutFehler(QUELLE_NAME, "Spieldatum außerhalb der Saison");
  }
  const tabelle = s.tabellen.get(k.spieltag) ?? (s.spieltage.length === 1 ? s.tabellen.get(null) : undefined) ?? [];
  const ids = new Set([...spiele.flatMap(x => [x.home.externalId, x.away.externalId]), ...tabelle.map(x => x.teamId)]);
  return { spiele, tabelle: [...tabelle].sort((a, b) => a.rang - b.rang),
    teams: s.teams.filter(t => ids.has(t.externalId)), warnungen: s.warnungen, navigation: s.navigation };
}
