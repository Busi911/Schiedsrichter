// Integrationstest: tägliche Sammelmail zu Spieländerungen (übersprungen ohne TEST_DATABASE_ADMIN_URL).
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { RundenspielAenderung } from "./rundenspiel-sync";

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL;
const pool = new Pool({ connectionString: ADMIN_URL ?? "postgres://unused" });
const testDb = drizzle(pool, { schema });
const mailSpy = vi.fn();
vi.mock("@/db/admin", () => ({ adminDb: testDb }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/mailer", () => ({ sendMail: (...a: unknown[]) => mailSpy(...a) }));
vi.mock("./mailer", () => ({ sendMail: (...a: unknown[]) => mailSpy(...a) }));

const JETZT = new Date("2026-12-06T10:00:00Z");
const tage = (n: number) => new Date(JETZT.getTime() + n * 24 * 60 * 60 * 1000);

describe.skipIf(!ADMIN_URL)("Sammelmail Spieländerungen (Postgres)", () => {
  const vereinId = randomUUID();
  const verein = { id: vereinId, name: "TSV Sammel", rundenspielAenderungenBenachrichtigungAktiviert: true };
  let mannschaftId: string;
  let trainerId: string;
  let schiriId: string;
  let adminId: string;
  const terminIds: string[] = [];

  const aenderung = (terminId: string, start: Date, startAlt: Date): RundenspielAenderung => ({
    terminId,
    start,
    ort: "Halle B",
    heimMannschaft: "TSV Sammel",
    auswaertsMannschaft: "HSG Gast",
    kategorie: "Männer",
    verlegt: true,
    ergebnisNeu: false,
    startAlt,
    ortAlt: "Halle A",
    ergebnisHeim: null,
    ergebnisAuswaerts: null,
  });

  beforeAll(async () => {
    await testDb
      .insert(schema.vereine)
      .values({ id: vereinId, name: "TSV Sammel", status: "aktiv", rundenspielAenderungenBenachrichtigungAktiviert: true });
    const [m] = await testDb.insert(schema.mannschaften).values({ vereinId, name: "Männer" }).returning({ id: schema.mannschaften.id });
    mannschaftId = m.id;
    const personen = await testDb
      .insert(schema.users)
      .values([
        { email: `trainer-${randomUUID()}@example.test`, name: "Trainer T", vereinId },
        { email: `schiri-${randomUUID()}@example.test`, name: "Schiri S", vereinId },
        { email: `admin-${randomUUID()}@example.test`, name: "Admin A", vereinId, istAdmin: true },
      ])
      .returning({ id: schema.users.id, name: schema.users.name });
    trainerId = personen.find((p) => p.name === "Trainer T")!.id;
    schiriId = personen.find((p) => p.name === "Schiri S")!.id;
    adminId = personen.find((p) => p.name === "Admin A")!.id;
    await testDb.insert(schema.funktionstraegerRollen).values({ userId: trainerId, typ: "trainer", mannschaftId });
    for (let i = 0; i < 3; i++) {
      const [t] = await testDb
        .insert(schema.termine)
        .values({ vereinId, typ: "rundenspiel", start: tage(5 + i), ort: "Halle B", quelle: "rundenspiel_import", mannschaftId })
        .returning({ id: schema.termine.id });
      terminIds.push(t.id);
    }
    await testDb.insert(schema.terminZuordnungen).values({
      terminId: terminIds[0],
      userId: schiriId,
      funktionstraegerTyp: "schiedsrichter",
      quelle: "zugeordnet_durch_admin",
    });
  });
  afterAll(async () => {
    await testDb.delete(schema.vereine).where(eq(schema.vereine.id, vereinId));
    await testDb.delete(schema.users).where(eq(schema.users.vereinId, vereinId));
    await pool.end();
  });
  beforeEach(async () => {
    mailSpy.mockReset();
    await testDb.delete(schema.spielAenderungAusstehend).where(eq(schema.spielAenderungAusstehend.vereinId, vereinId));
  });

  const ausstehend = () =>
    testDb.select().from(schema.spielAenderungAusstehend).where(eq(schema.spielAenderungAusstehend.vereinId, vereinId));
  const mailsAn = (userId: string) =>
    mailSpy.mock.calls.filter((c) => String(c[0]).startsWith(userId === trainerId ? "trainer-" : userId === schiriId ? "schiri-" : "admin-"));

  it("Verlegungen mit Abstand: keine Mail sofort, abends EINE Mail je Person und EINE Übersicht", async () => {
    const { sendeRundenspielAenderungenBenachrichtigung, sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen, versendeGesammelteSpielAenderungen } =
      await import("./rundenspiel-benachrichtigung");
    const liste = [aenderung(terminIds[0], tage(5), tage(4)), aenderung(terminIds[1], tage(6), tage(4))];
    await sendeRundenspielAenderungenBenachrichtigung(verein, liste, JETZT);
    await sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen(verein, liste, [], JETZT);
    expect(mailSpy).not.toHaveBeenCalled();
    // admins: 2 Termine; Trainer: 2 Termine; Schiri: 1 Termin
    expect(await ausstehend()).toHaveLength(5);

    // Zweiter Abgleich am selben Tag verlegt Spiel 2 erneut: bleibt EIN Eintrag, "vorher" bleibt der erste Stand.
    await sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen(verein, [aenderung(terminIds[1], tage(7), tage(6))], [], JETZT);
    expect(await ausstehend()).toHaveLength(5);

    const ergebnis = await versendeGesammelteSpielAenderungen(JETZT);
    expect(ergebnis).toMatchObject({ admins: 1, personen: 2 });
    expect(mailsAn(trainerId)).toHaveLength(1);
    expect(mailsAn(trainerId)[0][1]).toBe("2 Spiele verlegt");
    expect(mailsAn(schiriId)).toHaveLength(1);
    expect(mailsAn(schiriId)[0][1]).toBe("Spiel verlegt: TSV Sammel – HSG Gast");
    expect(mailsAn(adminId)).toHaveLength(1);
    expect(mailsAn(adminId)[0][1]).toContain("2 Änderungen");
    expect(await ausstehend()).toHaveLength(0);

    // Ein zweiter Lauf verschickt nichts doppelt.
    mailSpy.mockReset();
    await versendeGesammelteSpielAenderungen(JETZT);
    expect(mailSpy).not.toHaveBeenCalled();
  });

  it("kurzfristige Verlegung geht sofort und nimmt die gesammelte Änderung desselben Spiels mit", async () => {
    const { sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen } = await import("./rundenspiel-benachrichtigung");
    await sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen(verein, [aenderung(terminIds[2], tage(6), tage(5))], [], JETZT);
    expect(mailSpy).not.toHaveBeenCalled();
    await sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen(verein, [aenderung(terminIds[2], tage(1), tage(6))], [], JETZT);
    expect(mailsAn(trainerId)).toHaveLength(1);
    const text = String(mailsAn(trainerId)[0][2]);
    // "Bisher" ist der Stand vor der ersten Verlegung (in 5 Tagen), nicht der Zwischenstand.
    expect(text).toContain("Bisher:");
    expect(await ausstehend()).toHaveLength(0);
  });

  it("zurückverlegt am selben Tag: abends keine Mail", async () => {
    const { sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen, versendeGesammelteSpielAenderungen } = await import(
      "./rundenspiel-benachrichtigung"
    );
    const hin = { ...aenderung(terminIds[2], tage(6), tage(5)), ort: "Halle B", ortAlt: "Halle A" };
    const zurueck = { ...aenderung(terminIds[2], tage(5), tage(6)), ort: "Halle A", ortAlt: "Halle B" };
    await sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen(verein, [hin], [], JETZT);
    await sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen(verein, [zurueck], [], JETZT);
    expect(await ausstehend()).toHaveLength(0);
    await versendeGesammelteSpielAenderungen(JETZT);
    expect(mailSpy).not.toHaveBeenCalled();
  });

  it("app_user hat keinen Zugriff auf die Tabelle", async () => {
    const rows = await testDb.execute(
      sql`select has_table_privilege('app_user', 'spiel_aenderung_ausstehend', 'SELECT') as darf`
    );
    expect((rows.rows[0] as { darf: boolean }).darf).toBe(false);
  });
});
