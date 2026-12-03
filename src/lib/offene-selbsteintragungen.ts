import "server-only";
import {
  holeInaktiveOrdnerKandidaten,
  holeOrdnerEinsatzZahlen,
  holeOrdnerRelevanteTermine,
  ORDNER_ROLLE_LABEL,
  ORDNER_ROLLEN,
} from "./ordnerwart";
import { holeTermineMitZuordnungen } from "./zuordnung";
import {
  holeInaktiveZeitnehmerKandidaten,
  holeZeitnehmerEinsatzZahlen,
} from "./zeitnehmerwart";
import { findeNamensVorschlag } from "./namens-abgleich";
import { and, asc, eq, gte, isNotNull } from "drizzle-orm";
import { withTenant } from "@/db";
import { dienstArten, termine, terminZuordnungen, users } from "@/db/schema";

// Siehe gleichnamige Konstante in lib/zeitnehmerwart.ts — dort (wie an den
// übrigen Stellen im Zeitnehmer-/Sekretär-Bereich) bewusst nicht exportiert,
// hier deshalb dupliziert statt importiert.
const ZEITNEHMER_ROLLEN = ["zeitnehmer", "sekretaer"] as const;
const ZEITNEHMER_ROLLE_LABEL: Record<string, string> = {
  zeitnehmer: "Zeitnehmer",
  sekretaer: "Sekretär",
};

export type OffeneSelbsteintragung = {
  id: string;
  bereich: "ordner" | "zeitnehmer";
  externerName: string;
  rolleLabel: string;
  matchVorschlagUserId: string | null;
  termin: { start: Date; beschreibung: string | null };
  kandidaten: { value: string; label: string }[];
  // Kein aktiver Namens-Treffer (matchVorschlagUserId), aber ein ähnlicher Name unter den DEAKTIVIERTEN
  // Rollen gefunden — siehe gleiche Logik in profil/zeitnehmerwart/page.tsx und profil/ordnerwart/page.tsx.
  inaktivVorschlag: { rolleId: string; name: string | null; email: string } | null;
};

// Führt die "Selbsteintragungen zum Bestätigen"-Listen von
// profil/ordnerwart und profil/zeitnehmerwart zu EINER, nach Termin
// sortierten Liste zusammen — für die Admin-Übersicht, die beide Bereiche
// auf einen Blick zeigt, statt zwischen den beiden Wart-Seiten wechseln zu
// müssen. Schiedsrichter fehlt hier bewusst: die haben keine öffentliche
// Selbsteintragung, kommen nur per nuLiga/handball.net-Import oder direkter
// Admin-Zuordnung zustande.
export async function holeOffeneSelbsteintragungen(
  vereinId: string
): Promise<OffeneSelbsteintragung[]> {
  const [
    ordnerTermine,
    ordnerPersonen,
    zeitnehmerTermine,
    zeitnehmerPersonen,
    inaktiveZeitnehmerKandidaten,
    inaktiveOrdnerKandidaten,
  ] = await Promise.all([
    holeOrdnerRelevanteTermine(vereinId),
    holeOrdnerEinsatzZahlen(vereinId),
    holeTermineMitZuordnungen(vereinId),
    holeZeitnehmerEinsatzZahlen(vereinId),
    holeInaktiveZeitnehmerKandidaten(vereinId),
    holeInaktiveOrdnerKandidaten(vereinId),
  ]);

  const ordnerOffene: OffeneSelbsteintragung[] = ordnerTermine.flatMap((t) =>
    t.zuordnungen
      .filter(
        (z) =>
          z.quelle === "selbst_eingetragen_oeffentlich" &&
          !z.userId &&
          (ORDNER_ROLLEN as readonly string[]).includes(z.funktionstraegerTyp)
      )
      .map((z) => {
        const rolle = z.funktionstraegerTyp as (typeof ORDNER_ROLLEN)[number];
        const inaktivVorschlag = z.matchVorschlagUserId
          ? null
          : (() => {
              const { exakt, vorschlag } = findeNamensVorschlag(
                z.externerName ?? "",
                inaktiveOrdnerKandidaten.filter((k) => k.typ === rolle)
              );
              return exakt ?? vorschlag;
            })();
        return {
          id: z.id,
          bereich: "ordner" as const,
          externerName: z.externerName ?? "",
          rolleLabel: ORDNER_ROLLE_LABEL[rolle] ?? rolle,
          matchVorschlagUserId: z.matchVorschlagUserId,
          termin: { start: t.start, beschreibung: t.beschreibung },
          kandidaten: ordnerPersonen
            .filter((p) => p.rollen.includes(rolle))
            .map((p) => ({ value: p.userId, label: p.name ?? p.email })),
          inaktivVorschlag: inaktivVorschlag
            ? { rolleId: inaktivVorschlag.rolleId, name: inaktivVorschlag.name, email: inaktivVorschlag.email }
            : null,
        };
      })
  );

  const zeitnehmerOffene: OffeneSelbsteintragung[] = zeitnehmerTermine.flatMap(
    (t) =>
      t.zuordnungen
        .filter(
          (z) =>
            z.quelle === "selbst_eingetragen_oeffentlich" &&
            !z.userId &&
            (ZEITNEHMER_ROLLEN as readonly string[]).includes(
              z.funktionstraegerTyp
            )
        )
        .map((z) => {
          const rolle = z.funktionstraegerTyp as (typeof ZEITNEHMER_ROLLEN)[number];
          const inaktivVorschlag = z.matchVorschlagUserId
            ? null
            : (() => {
                const { exakt, vorschlag } = findeNamensVorschlag(
                  z.externerName ?? "",
                  inaktiveZeitnehmerKandidaten.filter((k) => k.typ === rolle)
                );
                return exakt ?? vorschlag;
              })();
          return {
            id: z.id,
            bereich: "zeitnehmer" as const,
            externerName: z.externerName ?? "",
            rolleLabel: ZEITNEHMER_ROLLE_LABEL[rolle] ?? rolle,
            matchVorschlagUserId: z.matchVorschlagUserId,
            termin: { start: t.start, beschreibung: t.beschreibung },
            kandidaten: zeitnehmerPersonen
              .filter((p) => p.rollen.includes(rolle))
              .map((p) => ({ value: p.userId, label: p.name ?? p.email })),
            inaktivVorschlag: inaktivVorschlag
              ? {
                  rolleId: inaktivVorschlag.rolleId,
                  name: inaktivVorschlag.name,
                  email: inaktivVorschlag.email,
                }
              : null,
          };
        })
  );

  return [...ordnerOffene, ...zeitnehmerOffene].sort(
    (a, b) => a.termin.start.getTime() - b.termin.start.getTime()
  );
}

export type AbmeldeBereich = "ordner" | "zeitnehmer" | "schiedsrichter" | "eigener_dienst";

export type OffeneAbmeldeanfrage = {
  id: string;
  bereich: AbmeldeBereich;
  name: string;
  rolleLabel: string;
  termin: { start: Date; beschreibung: string | null };
};

// Bereich (= zuständige Wart-Seite und Entscheidungs-Action) aus der Rolle der Einteilung.
export function abmeldeBereich(rolle: string): AbmeldeBereich | null {
  if ((ORDNER_ROLLEN as readonly string[]).includes(rolle)) return "ordner";
  if ((ZEITNEHMER_ROLLEN as readonly string[]).includes(rolle)) return "zeitnehmer";
  if (rolle === "schiedsrichter") return "schiedsrichter";
  if (rolle === "eigener_dienst") return "eigener_dienst";
  return null;
}

export const ABMELDE_WART_SEITE: Record<AbmeldeBereich, string> = {
  ordner: "/profil/ordnerwart",
  zeitnehmer: "/profil/zeitnehmerwart",
  schiedsrichter: "/profil/schiedsrichterwart",
  eigener_dienst: "/profil/dienstwart",
};

// Alle offenen Abmeldeanfragen des Vereins (siehe selbstAbmelden in profil/actions.ts, terminZuordnungen.abmeldungAngefragtAm)
// für künftige Termine, über ALLE Bereiche (Ordner-Familie, Zeitnehmer/Sekretär, Schiedsrichter, eigene Dienste) — für die
// Admin-Übersicht und den Hinweis im Profil. Bis 03.12.2026 fehlten hier Schiedsrichter und eigene Dienste.
export async function holeOffeneAbmeldeanfragen(
  vereinId: string
): Promise<OffeneAbmeldeanfrage[]> {
  const zeilen = await withTenant(vereinId, (tx) =>
    tx
      .select({
        id: terminZuordnungen.id,
        rolle: terminZuordnungen.funktionstraegerTyp,
        name: users.name,
        externerName: terminZuordnungen.externerName,
        dienstName: dienstArten.name,
        start: termine.start,
        beschreibung: termine.beschreibung,
      })
      .from(terminZuordnungen)
      .innerJoin(termine, eq(terminZuordnungen.terminId, termine.id))
      .leftJoin(users, eq(terminZuordnungen.userId, users.id))
      .leftJoin(dienstArten, eq(terminZuordnungen.dienstArtId, dienstArten.id))
      .where(
        and(
          eq(termine.vereinId, vereinId),
          isNotNull(terminZuordnungen.abmeldungAngefragtAm),
          gte(termine.start, new Date())
        )
      )
      .orderBy(asc(termine.start))
  );

  return zeilen.flatMap((z) => {
    const bereich = abmeldeBereich(z.rolle);
    if (!bereich) return [];
    const rolleLabel =
      bereich === "eigener_dienst"
        ? (z.dienstName ?? "Eigener Dienst")
        : bereich === "schiedsrichter"
          ? "Schiedsrichter"
          : bereich === "ordner"
            ? (ORDNER_ROLLE_LABEL[z.rolle as (typeof ORDNER_ROLLEN)[number]] ?? z.rolle)
            : (ZEITNEHMER_ROLLE_LABEL[z.rolle] ?? z.rolle);
    return [
      {
        id: z.id,
        bereich,
        name: z.name ?? z.externerName ?? "",
        rolleLabel,
        termin: { start: z.start, beschreibung: z.beschreibung },
      },
    ];
  });
}
