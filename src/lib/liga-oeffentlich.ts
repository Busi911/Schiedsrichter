import "server-only";
import { cache } from "react";
import { and, asc, eq, inArray, or, type SQL } from "drizzle-orm";
import { adminDb } from "@/db/admin";
import { mitColdStartRetry } from "@/db/retry";
import {
  ligaGruppen,
  ligaMannschaften,
  ligaSpiele,
  ligaTabellenzeilen,
  ligaVereinLogos,
  ligaTeilnahmen,
  ligaVereine,
  vereine,
} from "@/db/schema";
import { saisonLabel } from "@/lib/saison";

// Lesezugriff für die öffentlichen Seiten /verein/... (ohne Session, daher
// adminDb mit ausdrücklichem Filter, wie bei /turnier/[token]). Ausgeliefert
// werden nur die öffentlichen Sportdaten der liga_*-Tabellen — keine
// Mandanten-/Personendaten.

import type { SpielAnsicht } from "./liga-spiele-hilfen";
export {
  hatErgebnis,
  istAnstehend,
  istVergangen,
  letztesErgebnis,
  ergebnisHinweis,
  sortiereChronologisch,
  type SpielAnsicht,
} from "./liga-spiele-hilfen";
import { hatErgebnis, istAnstehend, sortiereChronologisch } from "./liga-spiele-hilfen";
import { istZwischenstand } from "./liga-spiel-status";

export type MannschaftAnsicht = {
  id: string;
  ligaVereinId: string;
  slug: string;
  name: string;
  kategorie: (typeof ligaMannschaften.$inferSelect)["kategorie"];
  altersklasse: string | null;
  nummer: number;
  teilnahmeId: string;
  gruppeId: string;
  teamtableId: string | null;
  ligaName: string;
  istMeldeliste: boolean;
  rang: number | null;
  punkte: { plus: number; minus: number } | null;
  spiele: SpielAnsicht[]; // alle Spiele der Mannschaft, chronologisch
  naechstesSpiel: SpielAnsicht | null;
};

// Vereine im Vorbereitungs-Modus (Systemadmin richtet sie im Hintergrund ein,
// siehe lib/treuhand.ts) sind öffentlich nicht erreichbar. Sehen dürfen die
// Seite nur (a) der einrichtende Systemadmin selbst (voller Umfang) und
// (b) Besucher mit gültigem, geheimem Vorschau-Link (voll funktionsfähig,
// nur zeitlich begrenzt, siehe lib/verein-vorschau.ts).
export type VorschauModus = { art: "treuhand" | "link"; bis: Date | null };

async function ermittleVorschau(vereinId: string): Promise<VorschauModus | null> {
  const { auth } = await import("@/auth");
  const { holeTreuhandKontext } = await import("./treuhand");
  const session = await auth();
  if (session?.user?.istSystemAdmin && (await holeTreuhandKontext(session.user.id))?.vereinId === vereinId) {
    return { art: "treuhand", bis: null };
  }
  const { cookies } = await import("next/headers");
  const { pruefeVorschauToken, VORSCHAU_COOKIE } = await import("./verein-vorschau");
  const token = (await cookies()).get(VORSCHAU_COOKIE)?.value;
  const link = await pruefeVorschauToken(token);
  return link?.vereinId === vereinId ? { art: "link", bis: link.gueltigBis } : null;
}

// null = Verein ist regulär öffentlich (kein Vorschau-Modus).
export const holeVorschau = cache(async (vereinId: string): Promise<VorschauModus | null> => {
  const [verein] = await mitColdStartRetry(() =>
    adminDb.select({ status: vereine.status }).from(vereine).where(eq(vereine.id, vereinId))
  );
  if (verein?.status !== "vorbereitung") return null;
  return ermittleVorschau(vereinId);
});

export const holeVerein = cache(async (slug: string) => {
  const ligaVerein = await mitColdStartRetry(() =>
    adminDb.query.ligaVereine.findFirst({ where: eq(ligaVereine.slug, slug) })
  );
  if (!ligaVerein) return undefined;
  const [verein] = await mitColdStartRetry(() =>
    adminDb.select({ status: vereine.status }).from(vereine).where(eq(vereine.id, ligaVerein.vereinId))
  );
  if (verein?.status === "inaktiv") return undefined; // vom Systemadmin inaktiv gesetzt (z.B. Rechnung nicht bezahlt)
  if (verein?.status === "vorbereitung" && !(await ermittleVorschau(ligaVerein.vereinId))) {
    return undefined;
  }
  return ligaVerein;
});

// Nur Zeitstempel (Cache-Buster der Bild-URL) und Farbton — das Bild selbst
// wird erst von den Logo-/Icon-Routen geladen. Ohne Logo: beides null.
export const holeVereinsDesign = cache(
  async (ligaVereinId: string): Promise<{ logoVersion: number | null; farbton: number | null }> => {
    const [zeile, eigen] = await mitColdStartRetry(() =>
      Promise.all([
        adminDb.query.ligaVereinLogos.findFirst({
          where: eq(ligaVereinLogos.ligaVereinId, ligaVereinId),
          columns: { aktualisiertAm: true, farbton: true },
        }),
        adminDb.query.ligaVereine.findFirst({
          where: eq(ligaVereine.id, ligaVereinId),
          columns: { farbtonEigen: true },
        }),
      ])
    );
    // Eigene Wahl des Vereins geht vor dem aus dem Logo ermittelten Farbton.
    // Die Version dient als Cache-Buster von Logo-/Icon-URLs: auch eine geänderte eigene Farbe muss sie ändern,
    // sonst zeigt die Web-App weiter das alte Icon.
    const version =
      zeile || eigen?.farbtonEigen != null
        ? (zeile ? zeile.aktualisiertAm.getTime() : 0) + (eigen?.farbtonEigen ?? 0) + 1
        : null;
    return { logoVersion: version, farbton: eigen?.farbtonEigen ?? zeile?.farbton ?? null };
  }
);

export const holeLogoVersion = async (ligaVereinId: string) =>
  (await holeVereinsDesign(ligaVereinId)).logoVersion;

// Logo samt MIME-Typ (Upload: normalisiertes PNG, nuLiga: unverändertes Original).
export const holeLogo = async (ligaVereinId: string): Promise<{ daten: Buffer; mime: string } | null> => {
  const zeile = await mitColdStartRetry(() =>
    adminDb.query.ligaVereinLogos.findFirst({ where: eq(ligaVereinLogos.ligaVereinId, ligaVereinId) })
  );
  return zeile ? { daten: zeile.png, mime: zeile.mime } : null;
};

export const holeLogoPng = async (ligaVereinId: string): Promise<Buffer | null> => {
  const zeile = await mitColdStartRetry(() =>
    adminDb.query.ligaVereinLogos.findFirst({ where: eq(ligaVereinLogos.ligaVereinId, ligaVereinId) })
  );
  return zeile?.png ?? null;
};

// Nur Vereine, die übergeben/aktiv sind (nicht im Vorbereitungs-Modus).
export const holeAlleVereine = async () =>
  mitColdStartRetry(() =>
    adminDb
      .select({
        id: ligaVereine.id,
        name: ligaVereine.name,
        slug: ligaVereine.slug,
        // Nur der Zeitstempel (Cache-Buster); das Bild selbst lädt erst die Logo-Route.
        logoAktualisiertAm: ligaVereinLogos.aktualisiertAm,
      })
      .from(ligaVereine)
      .innerJoin(vereine, eq(vereine.id, ligaVereine.vereinId))
      .leftJoin(ligaVereinLogos, eq(ligaVereinLogos.ligaVereinId, ligaVereine.id))
      .where(eq(vereine.status, "aktiv"))
      .orderBy(asc(ligaVereine.name))
  );

export const holeAlleVereineFuerSitemap = async () =>
  mitColdStartRetry(() =>
    adminDb
      .select({
        id: ligaVereine.id,
        vereinId: ligaVereine.vereinId,
        slug: ligaVereine.slug,
        spieleSynchronisiertAm: ligaVereine.spieleSynchronisiertAm,
      })
      .from(ligaVereine)
      .innerJoin(vereine, eq(vereine.id, ligaVereine.vereinId))
      .where(eq(vereine.status, "aktiv"))
  );

// Aktive Mannschaften des Vereins (aktuelle Saison) samt Tabellenstand und
// Spielen — ein Aufruf für alle Seiten, per cache() je Request geteilt.
export const holeMannschaften = cache(async (ligaVereinId: string): Promise<MannschaftAnsicht[]> =>
  ladeMannschaften(eq(ligaMannschaften.ligaVereinId, ligaVereinId))
);

// Dieselben Daten für mehrere Vereine/Mannschaften auf einmal (Favoriten über Vereine hinweg): EINE Abfragefolge statt
// einer je Verein. `vereinIds`: alle Mannschaften dieser Vereine; `mannschaftIds`: zusätzlich genau diese Mannschaften.
export async function holeMannschaftenGesammelt(vereinIds: string[], mannschaftIds: string[]): Promise<MannschaftAnsicht[]> {
  const bedingungen = [
    vereinIds.length ? inArray(ligaMannschaften.ligaVereinId, vereinIds) : undefined,
    mannschaftIds.length ? inArray(ligaMannschaften.id, mannschaftIds) : undefined,
  ].filter((b): b is SQL => !!b);
  if (bedingungen.length === 0) return [];
  return ladeMannschaften(or(...bedingungen)!);
}

async function ladeMannschaften(auswahlBedingung: SQL): Promise<MannschaftAnsicht[]> {
  return mitColdStartRetry(async () => {
    const zeilen = await adminDb
      .select({ m: ligaMannschaften, t: ligaTeilnahmen, g: ligaGruppen })
      .from(ligaMannschaften)
      .innerJoin(ligaTeilnahmen, eq(ligaTeilnahmen.mannschaftId, ligaMannschaften.id))
      .innerJoin(ligaGruppen, eq(ligaGruppen.id, ligaTeilnahmen.gruppeId))
      .where(
        and(
          auswahlBedingung,
          eq(ligaMannschaften.aktiv, true),
          eq(ligaTeilnahmen.aktiv, true),
          // Freundschaftsspiele (eigene Mini-Gruppen) haben weder Tabelle noch
          // Platz — ihre Spiele kommen unten dazu.
          eq(ligaGruppen.istFreundschaft, false)
        )
      );
    if (zeilen.length === 0) return [];

    // Pro Mannschaft nur die Teilnahme der aktuellsten Saison.
    const proMannschaft = new Map<string, (typeof zeilen)[number]>();
    for (const z of zeilen) {
      const vorher = proMannschaft.get(z.m.id);
      if (!vorher || z.t.saison > vorher.t.saison) proMannschaft.set(z.m.id, z);
    }
    const auswahl = [...proMannschaft.values()];

    const gruppenIds = [...new Set(auswahl.map((z) => z.g.id))];
    const tts = auswahl.map((z) => z.t.nuligaTeamtableId).filter((x): x is string => !!x);

    const [tabelle, roheSpiele] = await Promise.all([
      adminDb.query.ligaTabellenzeilen.findMany({
        where: inArray(ligaTabellenzeilen.gruppeId, gruppenIds),
      }),
      tts.length
        ? adminDb.query.ligaSpiele.findMany({
            where: and(
              inArray(ligaSpiele.gruppeId, gruppenIds),
              or(inArray(ligaSpiele.heimTeamtableId, tts), inArray(ligaSpiele.gastTeamtableId, tts))
            ),
            orderBy: [asc(ligaSpiele.datum), asc(ligaSpiele.uhrzeit)],
          })
        : Promise.resolve([] as SpielAnsicht[]),
    ]);
    // Verband je Gruppe (für Spielbericht-Links, siehe match-provider.ts).
    const verbandJeGruppe = new Map(auswahl.map((z) => [z.g.id, z.g.verband] as const));
    const spiele = roheSpiele.map((s) => ({ ...s, verband: verbandJeGruppe.get(s.gruppeId) }));

    // Freundschaftsspiele der Mannschaften: in den Spielzeilen steht bei der
    // eigenen Seite die Teamtable der regulären Teilnahme (siehe
    // nuliga/sync.ts, synchronisiereFreundschaftsspiele).
    const fsTeilnahmen = await adminDb
      .select({ mannschaftId: ligaTeilnahmen.mannschaftId, gruppeId: ligaTeilnahmen.gruppeId, verband: ligaGruppen.verband })
      .from(ligaTeilnahmen)
      .innerJoin(ligaGruppen, eq(ligaGruppen.id, ligaTeilnahmen.gruppeId))
      .where(
        and(
          inArray(ligaTeilnahmen.mannschaftId, auswahl.map((z) => z.m.id)),
          eq(ligaTeilnahmen.aktiv, true),
          eq(ligaGruppen.istFreundschaft, true)
        )
      );
    const fsGruppenSet = new Set(fsTeilnahmen.map((f) => f.gruppeId));
    const fsGruppen = [...fsGruppenSet];
    // Verband für Freundschafts-Gruppen aus fsTeilnehmen ergänzen.
    for (const f of fsTeilnahmen) verbandJeGruppe.set(f.gruppeId, f.verband);
    const fsSpiele: SpielAnsicht[] = fsGruppen.length
      ? (await adminDb.query.ligaSpiele.findMany({
          where: inArray(ligaSpiele.gruppeId, fsGruppen),
          orderBy: [asc(ligaSpiele.datum), asc(ligaSpiele.uhrzeit)],
        })).map((s) => ({ ...s, verband: verbandJeGruppe.get(s.gruppeId) }))
      : [];

    const jetzt = new Date();
    return auswahl.map(({ m, t, g }) => {
      const tt = t.nuligaTeamtableId;
      const fsEigene = new Set(fsTeilnahmen.filter((f) => f.mannschaftId === m.id).map((f) => f.gruppeId));
      const eigeneSpiele = sortiereChronologisch([
        ...(tt
          ? spiele.filter(
              (s) => s.gruppeId === g.id && (s.heimTeamtableId === tt || s.gastTeamtableId === tt)
            )
          : []),
        ...(tt ? fsSpiele.filter((s) => fsEigene.has(s.gruppeId)) : []),
      ]);
      const zeile = tt ? tabelle.find((x) => x.gruppeId === g.id && x.nuligaTeamtableId === tt) : null;
      return {
        id: m.id,
        ligaVereinId: m.ligaVereinId,
        slug: m.slug,
        name: m.anzeigenameEigen ?? m.name,
        kategorie: m.kategorie,
        altersklasse: m.altersklasse,
        nummer: m.nummer,
        teilnahmeId: t.id,
        gruppeId: g.id,
        teamtableId: tt,
        ligaName: g.ligaName,
        istMeldeliste: g.istMeldeliste,
        rang: zeile?.rang ?? t.rang,
        punkte: zeile
          ? { plus: zeile.punktePlus ?? 0, minus: zeile.punkteMinus ?? 0 }
          : t.punktePlus !== null
            ? { plus: t.punktePlus, minus: t.punkteMinus ?? 0 }
            : null,
        spiele: eigeneSpiele,
        naechstesSpiel: eigeneSpiele.find((s) => istAnstehend(s, jetzt)) ?? null,
      };
    });
  });
}

// Zurückgezogene Mannschaften (nuLiga: "zurückgezogen am …" statt Statistik,
// siehe ligaTabellenzeilen.zurueckgezogen) bleiben in der DB, damit der Sync
// sie wiedererkennt — in der öffentlichen Tabelle erscheinen sie aber nicht.
export const holeTabelle = cache(async (gruppeId: string) =>
  mitColdStartRetry(() =>
    adminDb.query.ligaTabellenzeilen.findMany({
      where: and(
        eq(ligaTabellenzeilen.gruppeId, gruppeId),
        eq(ligaTabellenzeilen.zurueckgezogen, false)
      ),
      orderBy: [asc(ligaTabellenzeilen.rang)],
    })
  )
);

export const holeGruppe = cache(async (gruppeId: string) =>
  mitColdStartRetry(() =>
    adminDb.query.ligaGruppen.findFirst({ where: eq(ligaGruppen.id, gruppeId) })
  )
);

// Heimbilanz aus Sicht der Mannschaft: "S" | "U" | "N" für die letzten Spiele.
export function formKurve(m: MannschaftAnsicht, anzahl = 5): ("S" | "U" | "N")[] {
  const tt = m.teamtableId;
  return m.spiele
    .filter((s) => hatErgebnis(s) && !istZwischenstand(s, new Date()))
    .slice(-anzahl)
    .map((s) => {
      const eigenHeim = s.heimTeamtableId === tt;
      const eigen = eigenHeim ? s.toreHeim! : s.toreGast!;
      const gegner = eigenHeim ? s.toreGast! : s.toreHeim!;
      return eigen > gegner ? "S" : eigen === gegner ? "U" : "N";
    });
}

export const AKTUELLE_SAISON = () => saisonLabel(new Date());

export const KATEGORIE_GRUPPEN: { schluessel: string; titel: string; kategorien: string[] }[] = [
  { schluessel: "herren", titel: "Herren", kategorien: ["herren"] },
  { schluessel: "damen", titel: "Damen", kategorien: ["damen"] },
  { schluessel: "jugend_m", titel: "Männliche Jugend", kategorien: ["jugend_maennlich"] },
  { schluessel: "jugend_w", titel: "Weibliche Jugend", kategorien: ["jugend_weiblich"] },
  { schluessel: "kinder", titel: "Kinder / gemischte Jugend", kategorien: ["kinder", "sonstige"] },
];

export function gruppiereMannschaften(mannschaften: MannschaftAnsicht[]) {
  return KATEGORIE_GRUPPEN.map((g) => ({
    ...g,
    mannschaften: mannschaften
      .filter((m) => g.kategorien.includes(m.kategorie))
      .sort((a, b) =>
        // Herren/Damen: nach Mannschaftsnummer (I, II, III …) — die Altersklasse trägt dort keine Ordnung (je Quelle "Mä/männl.", leer …), sie würde
        // z.B. die Bundesliga-Mannschaft hinter die 3. Liga sortieren. Jugend: erst Altersklasse (A, B, C …), dann Nummer.
        g.schluessel === "herren" || g.schluessel === "damen"
          ? a.nummer - b.nummer || a.name.localeCompare(b.name)
          : (a.altersklasse ?? "").localeCompare(b.altersklasse ?? "") || a.nummer - b.nummer
      ),
  })).filter((g) => g.mannschaften.length > 0);
}

/** Reihenfolge wie auf der Mannschaften-Seite (Herren, Damen, Jugend …; je Gruppe nach Altersklasse und Nummer). */
export function mannschaftsReihenfolge(mannschaften: MannschaftAnsicht[]): Map<string, number> {
  const rang = new Map<string, number>();
  let i = 0;
  for (const g of gruppiereMannschaften(mannschaften)) for (const m of g.mannschaften) rang.set(m.id, i++);
  return rang;
}
