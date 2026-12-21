import { rangliste, spieltagHtml } from "./__fixtures__/spieltag";
// Sync der Quelle ndr.de gegen ein echtes Postgres (nur mit TEST_DATABASE_ADMIN_URL). HTTP ist durch die nachgebaute Fixture ersetzt.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { legeLigaVereinAn } from "@/lib/nuliga/sync";
import { verknuepfeExternesTeam } from "../identitaet";
import { synchronisiereSpieltage } from "../spieltag/sync";
import { ndrSyncProfil } from "./sync-profil";

const HBL2 = readFileSync(path.join(__dirname, "__fixtures__", "hbl2-saison.html"), "utf8");
const jetzt = new Date("2026-10-05T12:00:00Z");
const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL;

describe.skipIf(!ADMIN_URL)("ndr-Sync (Postgres)", () => {
  const pool = new Pool({ connectionString: ADMIN_URL });
  const db = drizzle(pool, { schema });
  const vereinId = randomUUID();
  let ligaVereinId: string;
  let aufrufe: string[] = [];
  const hole = async (pfad: string) => {
    aufrufe.push(pfad);
    return HBL2;
  };
  const lauf = (extra: { nurTabelle?: boolean; maxSeiten?: number } = {}) =>
    synchronisiereSpieltage({ db, hole: extra.nurTabelle ? async () => rangliste(true) : hole, liga: "hbl2", saison: "2026/27", jetzt, profil: ndrSyncProfil(), maxSeiten: 8, ...extra });
  const raeumeAuf = async () => {
    await db.delete(schema.ligaVereine);
    await db.delete(schema.ligaGruppen);
    await db.delete(schema.ligaQuellenAbrufe);
  };
  beforeAll(async () => {
    await raeumeAuf();
    await db.insert(schema.vereine).values({ id: vereinId, name: "TuSEM Essen" });
    ligaVereinId = (await legeLigaVereinAn(db, { vereinId, nuligaClubId: "424243", name: "TuSEM Essen" })).id;
  });
  afterAll(async () => {
    await db.delete(schema.vereine).where(eq(schema.vereine.id, vereinId));
    await raeumeAuf();
    await pool.end();
  });

  it("legt Gruppe und Tabelle an, aber ohne Zuordnung keine Spiele und keinen neuen Verein", async () => {
    const r = await lauf({ nurTabelle: true });
    expect(r.status).toBe("erfolgreich");
    const g = (await db.query.ligaGruppen.findFirst({ where: and(eq(schema.ligaGruppen.verband, "NDR"), eq(schema.ligaGruppen.nuligaGroupId, "hbl2:2026/27")) }))!;
    expect(g).toMatchObject({ quelle: "ndr", spielklasse: "2. HBL" });
    const zeilen = await db.select().from(schema.ligaTabellenzeilen).where(eq(schema.ligaTabellenzeilen.gruppeId, g.id));
    expect(zeilen.map((z) => z.nuligaTeamtableId).sort()).toEqual(["mannschafthandball407", "mannschafthandball408"]);
    expect(await db.select().from(schema.ligaSpiele).where(eq(schema.ligaSpiele.gruppeId, g.id))).toHaveLength(0);
    expect(await db.select().from(schema.ligaVereine)).toHaveLength(1);
  });

  it("mit (älterer) Zuordnung über den Namen: wird auf die Team-ID umgestellt; Spiele des Teams mit stabilem Schlüssel, Halbzeitstand und Ergebnis; erneuter Lauf ändert nichts", async () => {
    // Zuordnung unter einem verunreinigten Schlüssel (so entstand sie, als die Tabelle noch Zusatztexte im Namen hatte)
    expect(await verknuepfeExternesTeam(db, "ndr", ligaVereinId, { externalId: "name:aufstieg-tusem-essen-ess", name: "Aufstieg TuSEM Essen ESS" })).toEqual({ ok: true });
    aufrufe = [];
    const r = await lauf();
    expect(r.status).not.toBe("fehler");
    expect(aufrufe.length).toBeGreaterThan(0);
    const g = (await db.query.ligaGruppen.findFirst({ where: eq(schema.ligaGruppen.verband, "NDR") }))!;
    const spiele = await db.select().from(schema.ligaSpiele).where(eq(schema.ligaSpiele.gruppeId, g.id));
    expect(spiele).toHaveLength(1);
    expect(spiele[0]).toMatchObject({ spielcode: "hbl2-2026-27-md6-mannschafthandball403_mannschafthandball404", quelle: "ndr", toreHeim: 32, toreGast: 35, halbzeitHeim: 14, halbzeitGast: 19, ergebnisBestaetigt: true, status: "gespielt", spieltag: 6, berichtUrl: "/sport/ergebnisse/spielstatistik-4961.html" });
    const ident = await db.select().from(schema.ligaExterneIdentitaeten).where(eq(schema.ligaExterneIdentitaeten.quelle, "ndr"));
    expect(ident.map((i) => i.externeId)).toEqual(["mannschafthandball403"]);
    const zweiter = await lauf();
    expect(zweiter.aktualisiert).toBe(0);
  });

  it("erhält md33 und dessen Erfolgszeitpunkt bei einer Ersatzseite für md16", async () => {
    const importiere = (html: string) => synchronisiereSpieltage({
      db, liga: "hbl2", saison: "2026/27", jetzt, profil: ndrSyncProfil(), voll: true,
      hole: async pfad => {
        if (!pfad.endsWith("_matchDay-33.html")) throw new Error("Keine Testseite");
        return html;
      },
    });
    const stand = () => db.query.ligaQuellenAbrufe.findFirst({
      where: eq(schema.ligaQuellenAbrufe.schluessel, "hbl2:2026/27:md33"),
    });
    const spiele = () => db.select().from(schema.ligaSpiele).where(eq(schema.ligaSpiele.spieltag, 33));
    await importiere(spieltagHtml(33));
    const vorher = await spiele();
    expect(vorher).toHaveLength(1); // nur der zugeordnete Verein
    const gut = await stand();
    expect(gut?.status).toBe("ok");
    expect(gut?.letzterErfolgAm).toBeInstanceOf(Date);
    for (const falsch of [
      spieltagHtml(16),
      spieltagHtml(33).replace("2. Handball", "1. Handball"),
      spieltagHtml(33).replace("2026/27", "2025/26"),
    ]) {
      expect((await importiere(falsch)).status).toBe("fehler");
      expect(await stand()).toMatchObject({ status: "fehler", letzterErfolgAm: gut!.letzterErfolgAm });
      expect(await spiele()).toEqual(vorher);
    }
  });

  it("erhält bei Teilantworten die HBL1-Tabelle und den letzten erfolgreichen Abruf", async () => {
    const importiere = (html: string, nurTabelle = false) => synchronisiereSpieltage({
      db, hole: async pfad => {
        if (!pfad.endsWith("_matchDay-1.html")) throw new Error("Nur Spieltag 1 im Test");
        return html;
      }, liga: "hbl1", saison: "2026/27", jetzt,
      profil: ndrSyncProfil(), voll: true, nurTabelle,
    });
    const stand = () => db.query.ligaQuellenAbrufe.findFirst({
      where: eq(schema.ligaQuellenAbrufe.schluessel, "hbl1:2026/27:md1"),
    });
    const html = rangliste();
    await importiere(html);
    const gut = await stand();
    expect(gut?.status).toBe("ok");
    expect(gut?.letzterErfolgAm).toBeInstanceOf(Date);
    const gruppe = await db.query.ligaGruppen.findFirst({ where: eq(schema.ligaGruppen.spielklasse, "1. HBL") });
    const zeilen = () => db.select().from(schema.ligaTabellenzeilen)
      .where(eq(schema.ligaTabellenzeilen.gruppeId, gruppe!.id)).orderBy(schema.ligaTabellenzeilen.nuligaTeamtableId);
    const vorher = await zeilen();
    expect(vorher).toHaveLength(18);
    const weniger = rangliste(false, 8);
    const teil = rangliste(false, 8, 17);
    for (const [seite, nur] of [[weniger, false], [teil, false], [teil, true]] as const) {
      expect((await importiere(seite, nur)).status).toBe("fehler");
      expect(await stand()).toMatchObject({ status: "fehler", letzterErfolgAm: gut!.letzterErfolgAm, meta: gut!.meta });
      expect(await zeilen()).toEqual(vorher);
    }
  });
});
