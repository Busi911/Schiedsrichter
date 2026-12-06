import { normalisiereMannschaft } from "./normalisierung";

// Filter für Zusatzquellen (siehe liga_verein_zusatzquelle): aus einem
// Partnerverein werden nur Mannschaften übernommen, die zu den gewählten
// Kategorien passen und – falls gesetzt – einen Textteil im Mannschafts- oder
// Liganamen tragen. Rein, damit ohne Datenbank/Netz testbar.

// mannschaften: ausdrücklich angehakte Mannschaftsschlüssel (Betreiber 06.12.2026: Kategorie + Namensteil reichten bei
// Spielgemeinschaften nicht, z.B. nur EINIGE männliche Jugenden des Partnervereins). Gesetzt = NUR diese, Kategorie und
// Namensteil gelten dann nicht. Leer/null = bisheriger Filter (Bestand).
export type ZusatzFilter = { kategorien: string; nameEnthaelt: string | null; mannschaften?: string | null };

// Mannschaftsschlüssel (normalisiereMannschaft().schluessel, z.B. "jugend_maennlich:C::2"): stabil über Saisons.
const SCHLUESSEL_MUSTER = /^(herren|damen|jugend_maennlich|jugend_weiblich|kinder|sonstige):[A-F]?:[a-z]*:\d{1,2}$/;
export const MAX_AUSGEWAEHLTE_MANNSCHAFTEN = 40;

export function parseMannschaftsAuswahl(roh: string | null | undefined): string[] {
  return [...new Set((roh ?? "").split(",").map((k) => k.trim()).filter((k) => SCHLUESSEL_MUSTER.test(k)))];
}

// Aus einem Formular (mehrere Werte): nur gültige Schlüssel, ohne Doppelte, höchstens MAX_AUSGEWAEHLTE_MANNSCHAFTEN.
export function bereinigeMannschaftsAuswahl(werte: unknown[]): string[] {
  const gueltig = werte.filter((w): w is string => typeof w === "string").map((w) => w.trim()).filter((w) => SCHLUESSEL_MUSTER.test(w));
  return [...new Set(gueltig)].slice(0, MAX_AUSGEWAEHLTE_MANNSCHAFTEN);
}

const KATEGORIE_WORT: Record<string, string> = {
  herren: "Männer",
  damen: "Frauen",
  jugend_maennlich: "männliche Jugend",
  jugend_weiblich: "weibliche Jugend",
  kinder: "Kinder",
  sonstige: "Sonstige",
};

// Lesbarer Name zu einem Schlüssel (für die Übersicht in den Einstellungen), z.B. "männliche Jugend C 2".
export function schluesselLabel(schluessel: string): string {
  const [kategorie, altersklasse, untergruppe, nummer] = schluessel.split(":");
  const teile = [KATEGORIE_WORT[kategorie] ?? kategorie, altersklasse || null, untergruppe || null, nummer && nummer !== "1" ? nummer : null];
  return teile.filter(Boolean).join(" ");
}

export type AuswahlMannschaft = { schluessel: string; name: string; ligen: string[] };

// Auswahlliste der Mannschaften eines Partnervereins: je Schlüssel EIN Eintrag (Liganamen gesammelt), sortiert nach
// Kategorie, Altersklasse, Nummer. Entfallene Mannschaften fehlen.
export function baueAuswahlListe(teams: { name: string; ligaName: string | null; schluessel: string; entfaellt?: boolean }[]): AuswahlMannschaft[] {
  const nachSchluessel = new Map<string, AuswahlMannschaft>();
  for (const t of teams) {
    if (t.entfaellt) continue;
    const vorhanden = nachSchluessel.get(t.schluessel);
    if (vorhanden) {
      if (t.ligaName && !vorhanden.ligen.includes(t.ligaName)) vorhanden.ligen.push(t.ligaName);
    } else {
      nachSchluessel.set(t.schluessel, { schluessel: t.schluessel, name: t.name, ligen: t.ligaName ? [t.ligaName] : [] });
    }
  }
  const reihenfolge = Object.keys(KATEGORIE_WORT);
  return [...nachSchluessel.values()].sort((a, b) => {
    const [ka, aa, ua, na] = a.schluessel.split(":");
    const [kb, ab, ub, nb] = b.schluessel.split(":");
    return (
      reihenfolge.indexOf(ka) - reihenfolge.indexOf(kb) ||
      aa.localeCompare(ab) ||
      ua.localeCompare(ub) ||
      Number(na) - Number(nb)
    );
  });
}

export function parseKategorien(roh: string | null | undefined): string[] {
  return (roh ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

export function passtZumZusatzFilter(
  team: { mannschaftsname: string; ligaName: string },
  filter: ZusatzFilter
): boolean {
  const norm = normalisiereMannschaft(team.mannschaftsname, team.ligaName);
  if (norm.entfaellt) return false;
  const auswahl = parseMannschaftsAuswahl(filter.mannschaften);
  if (auswahl.length > 0) return auswahl.includes(norm.schluessel);
  const kategorien = parseKategorien(filter.kategorien);
  if (kategorien.length > 0 && !kategorien.includes(norm.kategorie)) return false;
  const teil = filter.nameEnthaelt?.trim().toLowerCase();
  if (teil && !`${team.mannschaftsname} ${team.ligaName}`.toLowerCase().includes(teil)) return false;
  return true;
}

// Diagnosetext, wenn der Filter nichts trifft: was liefert die Vereinsliste
// des Partnervereins überhaupt (Saison, Kategorien, Beispielnamen) und an
// welcher Stufe fällt alles heraus? Nur öffentliche Mannschafts-/Liganamen.
export function beschreibeZusatzVerein(
  teams: { mannschaftsname: string; ligaName: string; saison: string | null; regulaer: boolean }[],
  saison: string,
  filter: ZusatzFilter
): string {
  if (teams.length === 0) return "Vereinsliste leer oder nicht lesbar";
  const saisonTeams = teams.filter((t) => t.regulaer && t.saison === saison);
  if (saisonTeams.length === 0) {
    const saisons = [...new Set(teams.map((t) => t.saison ?? "?"))].join(", ");
    return `${teams.length} Einträge, aber keine reguläre Mannschaft in Saison ${saison} (vorhanden: ${saisons})`;
  }
  const kategorien = parseKategorien(filter.kategorien);
  const proKategorie = new Map<string, number>();
  for (const t of saisonTeams) {
    const k = normalisiereMannschaft(t.mannschaftsname, t.ligaName).kategorie;
    proKategorie.set(k, (proKategorie.get(k) ?? 0) + 1);
  }
  const nachKategorie = saisonTeams.filter((t) =>
    passtZumZusatzFilter(t, { kategorien: filter.kategorien, nameEnthaelt: null })
  );
  const beispiele = saisonTeams
    .slice(0, 5)
    .map((t) => `${t.mannschaftsname} / ${t.ligaName}`)
    .join("; ");
  return (
    `${saisonTeams.length} Mannschaften in Saison ${saison} (` +
    [...proKategorie].map(([k, n]) => `${k}: ${n}`).join(", ") +
    `); ${kategorien.length ? `${nachKategorie.length} passen zur Kategorie` : "keine Kategorie gewählt"}` +
    (filter.nameEnthaelt ? `, davon ${nachKategorie.filter((t) => passtZumZusatzFilter(t, filter)).length} zum Namensteil „${filter.nameEnthaelt}“` : "") +
    `. Beispiele: ${beispiele}`
  );
}

// Prüft die Vereins-ID einer Zusatzquelle; liefert einen Fehlertext oder null.
export function pruefeZusatzClubId(
  quelle: "nuliga" | "handball_net",
  clubId: string,
  eigene: { nuligaClubId: string | null; handballNetClubId: string | null }
): string | null {
  if (quelle === "nuliga") {
    if (!/^\d{1,10}$/.test(clubId)) return "Die nuLiga-Vereins-ID besteht nur aus Ziffern.";
    if (clubId === eigene.nuligaClubId) return "Das ist die ID eures eigenen Vereins — die ist oben bereits hinterlegt.";
    return null;
  }
  if (!/^[a-z0-9]{3,20}$/i.test(clubId)) return "Die handball.net-Vereins-ID besteht aus Buchstaben/Ziffern (z.B. 0b8y490).";
  if (clubId === eigene.handballNetClubId) return "Das ist die ID eures eigenen Vereins — die ist oben bereits hinterlegt.";
  return null;
}

// Stammdaten-Sperre (Betreiber 06.12.2026): Sind schon Dienste eingetragen, darf der Verein trotzdem einen NEUEN Partnerverein
// hinzufügen oder bei einem Partnerverein mit angehakten Mannschaften weitere dazu anhaken — das nimmt nichts weg. Abwählen,
// Entfernen und das Umstellen eines alten Kategorie-/Namensfilters gehen nur per Antrag (es könnten Mannschaften wegfallen).
export function istNurErgaenzung(vorher: { mannschaften: string | null } | null, neueAuswahl: string[]): boolean {
  if (neueAuswahl.length === 0) return false;
  if (!vorher) return true;
  const alt = parseMannschaftsAuswahl(vorher.mannschaften);
  if (alt.length === 0) return false;
  return alt.every((k) => neueAuswahl.includes(k));
}

// Kooperation ohne Spielgemeinschaft (Betreiber 06.12.2026): Meldet der Partnerverein eine Mannschaft, deren Schlüssel der
// eigene Verein schon hat (z.B. beide eine "männliche Jugend D", die sogar gegeneinander spielen), wird sie getrennt geführt:
// eigener, saisonübergreifend stabiler Schlüssel mit der Vereins-ID, Name mit dem Partnerverein dahinter.
export function getrennteZusatzMannschaft(
  norm: { schluessel: string; slug: string; anzeigename: string },
  clubId: string,
  partnerName: string
): { schluessel: string; slugBasis: string; anzeigename: string } {
  const kurz = partnerName.trim() || clubId;
  const slugTeil =
    kurz
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || clubId;
  return { schluessel: `${norm.schluessel}~${clubId}`, slugBasis: `${norm.slug}-${slugTeil}`, anzeigename: `${norm.anzeigename} (${kurz})` };
}
