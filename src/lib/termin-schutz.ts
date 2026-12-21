import "server-only";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db";

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];
export type Bereich = { vereinId: string; privat: string | null };

// Ein fehlender Eintrag ist kein Nachweis einer Absage. Auch kleine Abweichungen
// warten auf Freigabe. Ein wieder aufgetauchter Termin hebt die Vormerkung auf.
export async function pruefeBestand(tx: Tx, vereinId: string, bestand: string[], fehlen: string[], quelle: string) {
  if (!bestand.length) return;
  const grund = fehlen.length * 5 > bestand.length
    ? quelle + " · mehr als 20 % fehlen"
    : quelle + " · im Import nicht mehr enthalten";
  const ids = sql.join(bestand.map(id => sql`${id}::uuid`), sql`,`);
  const fehlt = sql.join(fehlen.map(id => sql`${id}::uuid`), sql`,`);
  await tx.execute(sql`delete from termin_pruefung where verein_id=${vereinId} and termin_id in (${ids})
    ${fehlen.length ? sql`and termin_id not in (${fehlt})` : sql.empty()}`);
  if (!fehlen.length) return;
  await tx.execute(sql`insert into termin_pruefung (termin_id,verein_id,stand,grund)
    select t.id,t.verein_id,to_jsonb(t)-'freigabe_token',${grund} from termin t
    where t.verein_id=${vereinId} and t.id in (${fehlt})
    on conflict(termin_id) do update set stand=excluded.stand, grund=excluded.grund, behalten=false, gemeldet=now()
    where termin_pruefung.stand is distinct from excluded.stand`);
}

export async function ladeSchutz({vereinId, privat}: Bereich) {
  return withTenant(vereinId, async tx => {
    const { rows } = await tx.execute(sql`
      select t.id, extract(epoch from t.start)*1000 as start, t.beschreibung, p.grund, null::numeric as ablauf
      from termin_pruefung p join termin t on t.id=p.termin_id and t.verein_id=p.verein_id
      where p.verein_id=${vereinId} and not p.behalten and p.stand=(to_jsonb(t)-'freigabe_token')
      and t.ics_schiedsrichter_id is not distinct from ${privat}::text
      and (t.quelle <> 'ics_feed' or t.ics_schiedsrichter_id is not null)
      union all
      select id,extract(epoch from (spiel->>'start')::timestamp)*1000,spiel->>'beschreibung',null,
        extract(epoch from geloescht+interval '30 days')*1000
      from termin_papierkorb where verein_id=${vereinId} and eigentuemer is not distinct from ${privat}::text
      and geloescht > now()-interval '30 days' order by start`);
    // Rohe SQL-Ergebnisse liefern je nach Treiber Zeitwerte als Text.
    return rows.map(row => ({
      id: String(row.id),
      start: new Date(Number(row.start)),
      beschreibung: row.beschreibung as string | null,
      grund: row.grund as string | null,
      ablauf: row.ablauf == null ? null : new Date(Number(row.ablauf)),
    }));
  });
}

export async function entscheideTermin({vereinId, privat}: Bereich, id: string, aktion: string) {
  await withTenant(vereinId, async tx => {
    if (aktion === "zurueck") {
      const archiv = sql`from termin_papierkorb where id=${id} and verein_id=${vereinId}
        and eigentuemer is not distinct from ${privat}::text and geloescht > now()-interval '30 days'`;
      const sperre = await tx.execute(sql`select id ${archiv} for update`);
      if (!sperre.rowCount) throw new Error("Eintrag nicht mehr verfügbar.");
      // Alte Freigabelinks und Benachrichtigungen werden nicht reaktiviert.
      const spiel = await tx.execute(sql`insert into termin select t.* from
        (select spiel ${archiv}) a, lateral jsonb_populate_record(null::termin,a.spiel) t
        where t.verein_id=${vereinId} and not exists (
          select from termin x where x.verein_id=t.verein_id and x.ics_uid=t.ics_uid
          and x.ics_schiedsrichter_id is not distinct from t.ics_schiedsrichter_id)
        returning id`);
      if (!spiel.rowCount) throw new Error("Der Termin ist bereits vorhanden.");
      await tx.execute(sql`insert into termin_zuordnung select z.* from (select dienste ${archiv}) a,
        lateral jsonb_populate_recordset(null::termin_zuordnung,a.dienste) z`);
      await tx.execute(sql`insert into termin_dienst_bedarf select b.* from (select bedarf ${archiv}) a,
        lateral jsonb_populate_recordset(null::termin_dienst_bedarf,a.bedarf) b`);
      await tx.execute(sql`insert into fahrt_mitfahrer select m.* from (select mitfahrer ${archiv}) a,
        lateral jsonb_populate_recordset(null::fahrt_mitfahrer,a.mitfahrer) m`);
      await tx.execute(sql`delete ${archiv}`);
      return;
    }
    const bedingung = sql`t.id=${id} and t.verein_id=${vereinId} and p.termin_id=t.id and p.verein_id=t.verein_id
      and t.ics_schiedsrichter_id is not distinct from ${privat}::text
      and (t.quelle <> 'ics_feed' or t.ics_schiedsrichter_id is not null)
      and p.stand=(to_jsonb(t)-'freigabe_token') and not p.behalten`;
    if (aktion === "behalten") await tx.execute(sql`update termin_pruefung p set behalten=true from termin t where ${bedingung}`);
    else if (aktion === "entfernen") await tx.execute(sql`delete from termin t using termin_pruefung p where ${bedingung}`);
    else throw new Error("Unbekannte Aktion.");
  });
}
