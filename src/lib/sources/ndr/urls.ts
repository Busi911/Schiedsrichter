import type { BundesLiga } from "../match";
import { slugify } from "../spieltag/urls";

export const NDR_BASIS = "https://www.ndr.de";

// Die Saisonübersicht kann trotz HTTP 200 nur den aktuellen Spieltag zeigen.
export function spieltagPfad(liga: BundesLiga, spieltag: number): string {
  return `/sport/ergebnisse/handballmaenner-${liga === "hbl1" ? 182 : 186}~_matchDay-${spieltag}.html`;
}

export const vollUrl = (pfad: string) => `${NDR_BASIS}${pfad}`;

// Links zu anderen Spieltagen aus dem HTML selbst (Navigation "vorheriger/nächster Spieltag"): href mit "_matchDay-<n>.html".
export function findeSpieltagLinks(hrefs: string[]): { spieltag: number; href: string }[] {
  const gesehen = new Map<number, string>();
  for (const href of hrefs) {
    const m = href.match(/_matchDay-(\d{1,2})\.html/i);
    if (m && !gesehen.has(Number(m[1]))) gesehen.set(Number(m[1]), href);
  }
  return [...gesehen].map(([spieltag, href]) => ({ spieltag, href })).sort((a, b) => a.spieltag - b.spieltag);
}

// NDR liefert keine Spiel-IDs: stabiler Schlüssel aus Wettbewerb, Saison, Spieltag und der Paarung (eine Paarung kommt je Saison und Spieltag einmal vor).
export function matchSchluessel(liga: BundesLiga, saisonStart: number, spieltag: number, heim: string, gast: string): string {
  return `${liga}-${saisonStart}-${String(saisonStart + 1).slice(2)}-md${spieltag}-${slugify(heim)}_${slugify(gast)}`;
}
export const teamId = (name: string) => `name:${slugify(name)}`;
