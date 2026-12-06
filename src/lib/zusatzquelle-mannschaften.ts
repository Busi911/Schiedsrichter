import "server-only";
import { holeNuligaHtml } from "@/lib/nuliga/client";
import { parseClubTeams } from "@/lib/nuliga/parsers/club-teams";
import { baueNuligaUrl } from "@/lib/nuliga/verbaende";
import { waehleSaison as waehleNuligaSaison } from "@/lib/nuliga/sync-hilfen";
import { normalisiereMannschaft } from "@/lib/nuliga/normalisierung";
import { baueAuswahlListe, type AuswahlMannschaft } from "@/lib/nuliga/zusatzquellen";
import { holeHandballNetApi } from "@/lib/handball-net/client";
import { holeTeamsDesVereins, waehleSaison as waehleHnetSaison } from "@/lib/handball-net/sync";
import { normalisiereHnetTeam, parseSaisons } from "@/lib/handball-net/modell";

// Lädt die Mannschaften eines Partnervereins (Zusatzquelle) zum Anhaken in den Einstellungen: nur öffentliche Mannschafts-
// und Liganamen der laufenden Saison, je Mannschaftsschlüssel ein Eintrag (siehe baueAuswahlListe). Speichert nichts.

export type PartnerMannschaften =
  | { ok: true; vereinsname: string | null; saison: string | null; mannschaften: AuswahlMannschaft[] }
  | { ok: false; fehler: string };

export async function ladePartnerMannschaften(
  quelle: "nuliga" | "handball_net",
  clubId: string,
  verband: string,
  jetzt: Date = new Date()
): Promise<PartnerMannschaften> {
  try {
    if (quelle === "nuliga") {
      const club = parseClubTeams(await holeNuligaHtml(baueNuligaUrl(verband, "clubTeams", { club: clubId })));
      const saison = waehleNuligaSaison(club.daten.teams, jetzt);
      if (!saison) return { ok: false, fehler: "Beim Partnerverein wurde keine Mannschaft der laufenden Saison gefunden. Stimmt die Vereins-ID?" };
      const teams = club.daten.teams
        .filter((t) => t.regulaer && t.saison === saison)
        .map((t) => {
          const n = normalisiereMannschaft(t.mannschaftsname, t.ligaName);
          return { name: t.mannschaftsname, ligaName: t.ligaName, schluessel: n.schluessel, entfaellt: n.entfaellt };
        });
      return { ok: true, vereinsname: club.daten.vereinsname, saison, mannschaften: baueAuswahlListe(teams) };
    }
    const saisonRoh = (await holeHandballNetApi("/api/new/seasons")) as { data?: unknown } | null;
    const saison = waehleHnetSaison(parseSaisons(saisonRoh?.data), jetzt);
    const { teams } = await holeTeamsDesVereins(holeHandballNetApi, clubId, saison?.id ?? null);
    if (!teams) return { ok: false, fehler: "Die Mannschaften des Vereins ließen sich bei handball.net nicht laden. Stimmt die Vereins-ID?" };
    const liste = teams.map((t) => {
      const n = normalisiereHnetTeam(t);
      return { name: t.name, ligaName: t.ageCategory, schluessel: n.schluessel, entfaellt: n.entfaellt };
    });
    return { ok: true, vereinsname: teams[0]?.clubName ?? null, saison: saison?.label ?? null, mannschaften: baueAuswahlListe(liste) };
  } catch {
    return { ok: false, fehler: "Die Mannschaftsliste ließ sich gerade nicht laden. Bitte später noch einmal versuchen." };
  }
}
