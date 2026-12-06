// Reine Regeln (ohne DB, getestet in spiel-aenderung-sammeln.test.ts) für die tägliche Sammelmail zu Spieländerungen
// (Betreiber 06.12.2026): Admin-Übersicht und die Info an Schiedsrichter/Trainer gehen nicht mehr nach jedem stündlichen
// Abgleich bzw. je Spiel, sondern einmal am Tag um 20 Uhr (deutsche Zeit). Kurzfristige Verlegungen (neuer oder alter
// Termin innerhalb von 48 Stunden) gehen weiter sofort. Gesammelt wird in spiel_aenderung_ausstehend
// (spiel-aenderung-sammeln-daten.ts), je Termin und Empfänger EIN Eintrag mit dem zusammengeführten Stand.

import type { RundenspielAenderung } from "./rundenspiel-sync";
import { berlinJetzt } from "./training-ausfall";

export const KURZFRISTIG_MS = 48 * 60 * 60 * 1000;
// Stunde (deutsche Zeit), zu der die Sammelmail verschickt wird. Der Cron läuft um 18 und 19 Uhr UTC (Sommer-/Winterzeit),
// verschickt wird nur in dem Lauf, der in Deutschland in diese Stunde fällt.
export const SENDE_STUNDE = 20;

// Kurzfristig = eine Verlegung, deren neuer oder alter Termin in weniger als 48 Stunden liegt. Sonst erführe z.B. ein
// Schiedsrichter von einer Verlegung auf morgen früh erst am Abend. Ein reines Ergebnis ist nie kurzfristig. Ein alter Termin,
// der schon vorbei ist (Nachholspiel), macht eine Verlegung nicht kurzfristig.
export function istKurzfristig(a: Pick<RundenspielAenderung, "verlegt" | "start" | "startAlt">, jetzt: Date): boolean {
  if (!a.verlegt) return false;
  const bald = (d: Date) => d.getTime() >= jetzt.getTime() && d.getTime() - jetzt.getTime() < KURZFRISTIG_MS;
  return bald(a.start) || bald(a.startAlt);
}

// So steht eine Änderung in der Tabelle (jsonb): Datumswerte als ISO-Text.
export type GespeicherteAenderung = {
  start: string;
  ort: string | null;
  heimMannschaft: string;
  auswaertsMannschaft: string;
  kategorie: string | null;
  verlegt: boolean;
  ergebnisNeu: boolean;
  startAlt: string;
  ortAlt: string | null;
  ergebnisHeim: number | null;
  ergebnisAuswaerts: number | null;
};

export function alsGespeichert(a: RundenspielAenderung): GespeicherteAenderung {
  return {
    start: a.start.toISOString(),
    ort: a.ort,
    heimMannschaft: a.heimMannschaft,
    auswaertsMannschaft: a.auswaertsMannschaft,
    kategorie: a.kategorie,
    verlegt: a.verlegt,
    ergebnisNeu: a.ergebnisNeu,
    startAlt: a.startAlt.toISOString(),
    ortAlt: a.ortAlt,
    ergebnisHeim: a.ergebnisHeim,
    ergebnisAuswaerts: a.ergebnisAuswaerts,
  };
}

export function ausGespeichert(terminId: string, g: GespeicherteAenderung): RundenspielAenderung {
  return { ...g, terminId, start: new Date(g.start), startAlt: new Date(g.startAlt) };
}

// Führt eine schon gesammelte Änderung mit einer neuen zusammen: angezeigt wird der Stand vor der ERSTEN Verlegung des Tages
// ("vorher") und der aktuelle Termin. Wird ein Spiel am selben Tag zurück auf den alten Termin gelegt, ist es keine Verlegung
// mehr. Das jüngste Ergebnis gilt.
export function fuehreZusammen(alt: RundenspielAenderung | null, neu: RundenspielAenderung): RundenspielAenderung {
  if (!alt) return neu;
  const startAlt = alt.verlegt ? alt.startAlt : neu.startAlt;
  const ortAlt = alt.verlegt ? alt.ortAlt : neu.ortAlt;
  const verlegt =
    (alt.verlegt || neu.verlegt) && !(startAlt.getTime() === neu.start.getTime() && (ortAlt ?? "") === (neu.ort ?? ""));
  const ergebnisNeu = alt.ergebnisNeu || neu.ergebnisNeu;
  return {
    ...neu,
    verlegt,
    startAlt,
    ortAlt,
    ergebnisNeu,
    ergebnisHeim: neu.ergebnisNeu ? neu.ergebnisHeim : alt.ergebnisNeu ? alt.ergebnisHeim : neu.ergebnisHeim,
    ergebnisAuswaerts: neu.ergebnisNeu ? neu.ergebnisAuswaerts : alt.ergebnisNeu ? alt.ergebnisAuswaerts : neu.ergebnisAuswaerts,
  };
}

// Nichts mehr zu melden (z.B. Verlegung am selben Tag zurückgenommen).
export function istLeer(a: Pick<RundenspielAenderung, "verlegt" | "ergebnisNeu">): boolean {
  return !a.verlegt && !a.ergebnisNeu;
}

export function istSendezeit(jetzt: Date): boolean {
  return Math.floor(berlinJetzt(jetzt).minuten / 60) === SENDE_STUNDE;
}
