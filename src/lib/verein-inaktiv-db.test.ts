// Integrationstest: aktiven Verein inaktiv setzen (z.B. Rechnung nicht bezahlt) und reaktivieren, gegen ein ECHTES Postgres
// (übersprungen ohne TEST_DATABASE_ADMIN_URL, siehe nuliga/sync.test.ts).
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL;
const pool = new Pool({ connectionString: ADMIN_URL ?? "postgres://unused" });
const testDb = drizzle(pool, { schema });

vi.mock("@/db/admin", () => ({ adminDb: testDb }));
vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("./mailer", () => ({ sendMail: vi.fn(async () => {}) }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(f: T) => f }));

describe.skipIf(!ADMIN_URL)("Verein inaktiv setzen (Postgres)", () => {
  const angelegt: string[] = [];
  afterAll(async () => {
    for (const id of angelegt) await testDb.delete(schema.vereine).where(eq(schema.vereine.id, id));
    await pool.end();
  });

  it("aktiver Verein: inaktiv = Status, keine Mails außer Login-Link, Reaktivieren stellt alles wieder her", async () => {
    const { setzeVereinInaktiv, reaktiviereVerein } = await import("./verein-inaktiv");
    const { istEmpfaengerGesperrt } = await import("./treuhand");
    const [v] = await testDb.insert(schema.vereine).values({ name: `Zahlt nicht ${randomUUID()}`, status: "aktiv" }).returning({ id: schema.vereine.id });
    angelegt.push(v.id);
    const email = `person-${v.id}@example.invalid`;
    await testDb.insert(schema.users).values({ email, vereinId: v.id });

    await setzeVereinInaktiv(v.id, "Test", "Rechnung nicht bezahlt");
    const [nachher] = await testDb.select().from(schema.vereine).where(eq(schema.vereine.id, v.id));
    expect(nachher.status).toBe("inaktiv");
    const [kontakt] = await testDb.select().from(schema.vereinKontakt).where(eq(schema.vereinKontakt.vereinId, v.id));
    expect(kontakt.inaktivSeit).not.toBeNull();
    expect(await istEmpfaengerGesperrt(email)).toBe(true);
    expect(await istEmpfaengerGesperrt(email, true)).toBe(false); // Login-Link geht durch
    const protokoll = await testDb.select().from(schema.vereinProtokoll).where(eq(schema.vereinProtokoll.vereinId, v.id));
    expect(protokoll.find((p) => p.aktion === "inaktiv_gesetzt")?.details).toBe("Rechnung nicht bezahlt");

    // doppelt inaktiv setzen ändert nichts
    await setzeVereinInaktiv(v.id, "Test");
    expect((await testDb.select().from(schema.vereine).where(eq(schema.vereine.id, v.id)))[0].status).toBe("inaktiv");

    await reaktiviereVerein(v.id, "Test");
    const [wieder] = await testDb.select().from(schema.vereine).where(eq(schema.vereine.id, v.id));
    expect(wieder.status).toBe("aktiv");
    const [kontakt2] = await testDb.select().from(schema.vereinKontakt).where(eq(schema.vereinKontakt.vereinId, v.id));
    expect(kontakt2.inaktivSeit).toBeNull();
    expect(await istEmpfaengerGesperrt(email)).toBe(false);
    await expect(reaktiviereVerein(v.id, "Test")).rejects.toThrow("bereits aktiv");
  });

  it("der Demo-Verein lässt sich nicht inaktiv setzen", async () => {
    const { setzeVereinInaktiv } = await import("./verein-inaktiv");
    const [v] = await testDb.insert(schema.vereine).values({ name: `Demo ${randomUUID()}`, status: "aktiv", istDemo: true }).returning({ id: schema.vereine.id });
    angelegt.push(v.id);
    await expect(setzeVereinInaktiv(v.id, "Test")).rejects.toThrow("Demo");
  });
});
