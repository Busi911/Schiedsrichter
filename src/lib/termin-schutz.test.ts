import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

import { syncSchiedsrichterIcsFeed } from "./ics-sync";
const sitzung = vi.hoisted(() => vi.fn());
vi.mock("@/lib/session", () => ({ requireSession: sitzung }));
vi.mock("@/lib/demo-verein", () => ({ verbieteImDemo: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/mailer", () => ({ sendMail: vi.fn() }));
const kalender = vi.hoisted(() => vi.fn());
vi.mock("./ics-abruf", async importOriginal => ({
  ...await importOriginal<typeof import("./ics-abruf")>(), holeKalender: kalender,
}));
const abruf = vi.hoisted(() => vi.fn());
vi.mock("./nuliga-scraper",()=>({holeNuligaJson:abruf}));
vi.mock("@/db/admin",()=>({adminDb:{}}));
const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL;
const pool = new Pool({ connectionString: ADMIN_URL ?? "postgres://unused" });
const testDb = drizzle(pool, { schema });
const appPool = new Pool({ connectionString: process.env.TEST_DATABASE_URL ?? "postgres://unused" });
const appDb = drizzle(appPool, { schema });
vi.mock("@/db", () => ({
  withTenant: <T,>(vId: string, callback: (tx: typeof appDb) => Promise<T>) =>
    appDb.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.current_verein_id', ${vId}, true)`);
      return callback(tx as unknown as typeof appDb);
    }),
}));
import { withTenant } from "@/db";
import { entscheideTermin, ladeSchutz, pruefeBestand } from "./termin-schutz";

describe.skipIf(!ADMIN_URL || !process.env.TEST_DATABASE_URL)("Terminschutz mit Mandantenrechten", () => {
  const vereinId = randomUUID();
  const bereich = { vereinId, privat: null };
  const privat = { vereinId, privat: randomUUID() };
  const start = new Date(Date.now()+86400000);
  beforeAll(async () => {
    await testDb.insert(schema.vereine).values({ id: vereinId, name:"Testverein" });
    await testDb.insert(schema.users).values({ id:privat.privat, email:vereinId+"@example.test", vereinId });
  });
  afterAll(async () => {
    await testDb.delete(schema.vereine).where(eq(schema.vereine.id,vereinId));
    await pool.end();
    await appPool.end();
  });
  it("verlangt eine Entscheidung und rettet Einteilung, Mitfahrer und Bedarf", async () => {
    const [dienst] = await testDb.insert(schema.dienstArten).values({vereinId,name:"Fahrdienst",fahrgemeinschaft:true}).returning();
    const [t] = await testDb.insert(schema.termine).values({vereinId,start,typ:"rundenspiel",quelle:"rundenspiel_import",icsUid:"rundenspiel:test:1"}).returning();
    const [z] = await testDb.insert(schema.terminZuordnungen).values({terminId:t.id, userId:privat.privat, dienstArtId:dienst.id, funktionstraegerTyp:"eigener_dienst",quelle:"selbst_angemeldet",plaetze:2}).returning();
    await testDb.insert(schema.fahrtMitfahrer).values({vereinId,zuordnungId:z.id,name:"Testperson"});
    await testDb.insert(schema.terminDienstBedarf).values({vereinId,terminId:t.id,dienstArtId:dienst.id,bedarf:3});
    const melde = (fehlt:boolean) => withTenant(vereinId,tx=>pruefeBestand(tx,vereinId,[t.id],fehlt?[t.id]:[],"Test"));
    await melde(true);
    expect((await ladeSchutz(bereich))[0].grund).toContain("20 %");
    await entscheideTermin(bereich,t.id,"behalten");
    await melde(true);
    expect(await ladeSchutz(bereich)).toHaveLength(0);
    await melde(false);
    await melde(true);
    await entscheideTermin(bereich,t.id,"entfernen");
    const [korb] = await ladeSchutz(bereich);
    expect(korb.start.toISOString()).toBe(start.toISOString());
    expect(korb.ablauf!.getTime()).toBeGreaterThan(Date.now());
    expect(await ladeSchutz({vereinId:randomUUID(), privat:null})).toHaveLength(0);
    expect(await ladeSchutz(privat)).toHaveLength(0);
    await entscheideTermin(bereich,korb.id,"zurueck");
    expect(await testDb.query.terminZuordnungen.findFirst({where:eq(schema.terminZuordnungen.id,z.id)})).toMatchObject({userId:privat.privat});
    expect(await testDb.query.fahrtMitfahrer.findFirst({where:eq(schema.fahrtMitfahrer.zuordnungId,z.id)})).toMatchObject({name:"Testperson"});
    expect(await testDb.query.terminDienstBedarf.findFirst({where:eq(schema.terminDienstBedarf.terminId,t.id)})).toMatchObject({bedarf:3});
    expect(await ladeSchutz(bereich)).toHaveLength(0);
  });
  it("prüft nur erfolgreich gelesene Hallenmonate und erhält bestehende Spiele", async () => {
    const { synchronisiereNuligaHallen } = await import("./rundenspiel-sync");
    const { tagKey } = await import("./kalender");
    const halle = "9912";
    const tag = tagKey(start);
    const monat = tag.slice(0,7);
    const ids = await testDb.insert(schema.termine).values([start,new Date(+start+80*86400000)].map((d,i)=>({
      vereinId, start:d, typ:"rundenspiel" as const, quelle:"rundenspiel_import" as const, icsUid:"rundenspiel:"+halle+":alt:"+i,
    }))).returning({id:schema.termine.id});
    const json=JSON.stringify([{location:{id:halle,name:"Testhalle"},events:[{
      date:tag,time:"14:00",start:start.toISOString(),home:"Test Heim",away:"Test Gast",
      location:"Testhalle",gameNumber:"17",category:"Mä/männl.",league:"Liga"
    }]}]);
    const diagnose=[{locationId:halle,requestedMonth:monat,eventsGefunden:1}];
    abruf.mockResolvedValueOnce({json,diagnose,fehler:[{locationId:halle,requestedMonth:"anderer Monat",grund:"Timeout"}]});
    await synchronisiereNuligaHallen(vereinId,[halle]);
    expect(await ladeSchutz(bereich)).toHaveLength(0);
    abruf.mockResolvedValueOnce({json,diagnose,fehler:[]});
    const r=await synchronisiereNuligaHallen(vereinId,[halle]);
    expect(r.parseFehler).toEqual([]);
    expect(r.entfernt).toBe(0);
    expect((await ladeSchutz(bereich)).map(t=>t.id)).toEqual([ids[0].id]);
    await entscheideTermin(bereich,ids[0].id,"behalten");
  });
  it("verschiebt per UID, ignoriert Wiederholungen und stellt Absagen zur Prüfung", async () => {
    const userId = randomUUID();
    await testDb.insert(schema.users).values({ id: userId, email: userId+"@example.test", vereinId });
    await testDb.insert(schema.schiedsrichterProfile).values({ userId, icsFeedUrl: "https://example.test/test.ics" });
    const lauf = (text: string) => {
      kalender.mockResolvedValueOnce("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n" + text + "END:VCALENDAR");
      return syncSchiedsrichterIcsFeed(vereinId, userId);
    };
    const jahr = start.getUTCFullYear() + 1;
    const spiel = (uid: string, tag: number) =>
      `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${jahr}011${tag}T130000Z\r\nEND:VEVENT\r\n`;
    const daten = () => testDb.select().from(schema.termine).where(eq(schema.termine.icsSchiedsrichterId, userId));
    expect((await lauf(spiel("a", 1) + spiel("b", 2))).neu).toBe(2);
    const id = (await daten()).find(t => t.icsUid === "a")!.id;
    const neu = spiel("a", 3) + spiel("b", 2);
    expect((await lauf(neu)).aktualisiert).toBe(1);
    expect((await lauf(neu)).aktualisiert).toBe(0);
    await lauf("METHOD:CANCEL\r\nBEGIN:VEVENT\r\nUID:a\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\n");
    expect(await daten()).toHaveLength(2);
    expect((await daten()).find(t => t.id === id)?.start.getUTCDate()).toBe(13);
    expect(await ladeSchutz({ vereinId, privat: userId })).toHaveLength(1);

    // Dieselbe Aktion wie im Profil, aber lokaler Kalender und Testkonto.
    const { syncJetzt } = await import("@/app/profil/actions");
    sitzung.mockResolvedValueOnce({ user: { id: userId, vereinId } });
    kalender.mockRejectedValueOnce(new Error("HTTP 503"));
    await syncJetzt();
    const profil = await testDb.query.schiedsrichterProfile.findFirst({
      where: eq(schema.schiedsrichterProfile.userId, userId),
    });
    expect(profil?.letzterSyncStatus).toBe("fehler");
    expect(await daten()).toHaveLength(2);
    expect(await ladeSchutz({ vereinId, privat: userId })).toHaveLength(1);
  });
  it("beschränkt persönliche Termine auf den Eigentümer und schützt neu importierte UIDs",async()=>{
    const daten={vereinId,start,typ:"spiel_ics" as const,quelle:"ics_feed" as const,icsUid:"privat",icsSchiedsrichterId:privat.privat};
    const [t]=await testDb.insert(schema.termine).values(daten).returning();
    await withTenant(vereinId,tx=>pruefeBestand(tx,vereinId,[t.id],[t.id],"Kalender"));
    expect(await ladeSchutz(bereich)).toHaveLength(0);
    await entscheideTermin(privat,t.id,"entfernen");
    const [korb]=await ladeSchutz(privat);
    await testDb.insert(schema.termine).values(daten);
    await expect(entscheideTermin(privat,korb.id,"zurueck")).rejects.toThrow();
    expect(await ladeSchutz(privat)).toHaveLength(1);
    await pool.query("update termin_papierkorb set geloescht=now()-interval '31 days' where id=$1",[korb.id]);
    expect(await ladeSchutz(privat)).toHaveLength(0);
  });
});

describe.skipIf(!ADMIN_URL)("Öffentlicher Spielplan", () => {
  it("schützt unvollständige Läufe, Ausfälle über 20 % und verknüpfte Spiele", async () => {
    const { bereinigeSpielplan } = await import("./spielplan-schutz");
    const dbPool = new Pool({ connectionString: ADMIN_URL });
    const db = drizzle(dbPool,{schema});
    const gruppeId=randomUUID(), vereinId=randomUUID();
    const s = schema.ligaSpiele;
    const umfang=eq(s.gruppeId,gruppeId);
    const warn=vi.fn();
    try {
      await db.insert(schema.vereine).values({id:vereinId,name:"Kontrollverein"});
      await db.insert(schema.ligaGruppen).values({id:gruppeId,nuligaGroupId:gruppeId,championship:"Test",ligaName:"Test"});
      const spiele=await db.insert(s).values(Array.from({length:5},(_,i)=>({gruppeId,spielnummer:i+1,datum:"2030-01-02",heimName:"A",gastName:"B"}))).returning();
      await bereinigeSpielplan(db,umfang,eq(s.spielnummer,1),false,warn);
      await bereinigeSpielplan(db,umfang,sql`${s.spielnummer} <= 2`,true,warn);
      expect(warn).toHaveBeenCalledTimes(2);
      await db.insert(schema.termine).values({vereinId,start:new Date(),typ:"rundenspiel",quelle:"rundenspiel_import",ligaSpielId:spiele[0].id});
      await bereinigeSpielplan(db,umfang,eq(s.id,spiele[0].id),true,warn);
      expect(await db.select().from(s).where(umfang)).toHaveLength(5);
      await bereinigeSpielplan(db,umfang,eq(s.id,spiele[1].id),true,warn);
      expect(await db.select().from(s).where(umfang)).toHaveLength(4);
    } finally {
      await db.delete(schema.vereine).where(eq(schema.vereine.id,vereinId));
      await db.delete(schema.ligaGruppen).where(eq(schema.ligaGruppen.id,gruppeId));
      await dbPool.end();
    }
  });
});
