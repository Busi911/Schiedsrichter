import "server-only";
import { holeKalender, leseKalender } from "./ics-abruf";
import { pruefeBestand } from "./termin-schutz";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { icsSyncLog, schiedsrichterProfile, termine } from "@/db/schema";
import { istSaisonAbgeschlossen } from "./saison";

// Viele Kalendersysteme (u.a. nuLiga, von zahlreichen Sportverbänden
// genutzt) geben Abo-Links mit dem "webcal://"-Schema aus. Das ist nur eine
// Konvention für "im Kalenderprogramm öffnen" — inhaltlich identisch zu
// https://. fetch() kennt das Schema nicht, daher hier normalisieren.
export function normalisiereFeedUrl(url: string): string {
  if (url.startsWith("webcal://")) {
    return "https://" + url.slice("webcal://".length);
  }
  if (url.startsWith("webcals://")) {
    return "https://" + url.slice("webcals://".length);
  }
  return url;
}

export function textValue(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === "string") return v;
  if (typeof v === "object" && "val" in (v as Record<string, unknown>)) {
    return String((v as Record<string, unknown>).val);
  }
  return String(v);
}

/**
 * Ruft den vom Schiedsrichter hinterlegten ICS-Feed ab und gleicht ihn mit
 * den vorhandenen 'spiel_ics'-Terminen ab (Match über die ICS-UID). Läuft
 * innerhalb des Tenant-Kontexts des Schiedsrichters (RLS-konform).
 */
export async function syncSchiedsrichterIcsFeed(
  vereinId: string,
  userId: string
) {
  // Eigener Vorab-Schritt: eine fehlende Feed-URL ist keine fehlgeschlagene
  // Synchronisierung, sondern gar keine — sie landet deshalb bewusst weder
  // im Sync-Status noch im Log.
  const feedUrl = await withTenant(vereinId, async (tx) => {
    const profil = await tx.query.schiedsrichterProfile.findFirst({
      where: eq(schiedsrichterProfile.userId, userId),
    });
    return profil?.icsFeedUrl ?? null;
  });
  if (!feedUrl) {
    throw new Error("Keine ICS-Feed-URL hinterlegt.");
  }

  let ergebnis = { neu: 0, aktualisiert: 0, entfernt: 0 };
  let fehlermeldung: string | null = null;

  // Der eigentliche Abgleich bleibt eine einzige Transaktion: schlägt er
  // mittendrin fehl, sollen die bis dahin geschriebenen Termine wieder
  // verschwinden statt halb importiert stehen zu bleiben.
  try {
    const text = await holeKalender(normalisiereFeedUrl(feedUrl), vereinId, userId);
    const events = await leseKalender(text);
    const nurAbsagen = /^METHOD:CANCEL\s*$/im.test(text);
    ergebnis = await withTenant(vereinId, async (tx) => {
      let neu = 0;
      let aktualisiert = 0;
      const entfernt = 0;

      const aktuell = await tx.select({ url: schiedsrichterProfile.icsFeedUrl }).from(schiedsrichterProfile)
        .where(eq(schiedsrichterProfile.userId, userId)).for("update");
      if (aktuell[0]?.url !== feedUrl) throw new Error("Kalender geändert.");

      const vorhandene = await tx.query.termine.findMany({
        where: and(
          eq(termine.quelle, "ics_feed"),
          eq(termine.icsSchiedsrichterId, userId),
          eq(termine.vereinId, vereinId)
        ),
      });
      const vorhandeneByUid = new Map(
        vorhandene.filter((t) => t.icsUid).map((t) => [t.icsUid as string, t])
      );
      const gesehenUids = new Set<string>();

      // Absagen erfordern wie Fehlstellen eine Entscheidung. Eine einzelne
      // CANCEL-Nachricht sagt nichts über alle anderen Termine aus.
      for (const key of Object.keys(events)) {
        const event = events[key];
        if (nurAbsagen || event.status === "CANCELLED") {
          continue;
        }

        const uid = event.uid ?? key;
        gesehenUids.add(uid);

        const werte = {
          start: new Date(event.start),
          ende: event.end ? new Date(event.end) : null,
          ort: textValue(event.location),
          beschreibung: textValue(event.summary),
        };

        const bestehend = vorhandeneByUid.get(uid);
        if (bestehend) {
          // Festgeschriebene (abgeschlossene) Saisons bleiben unangetastet,
          // selbst wenn der Feed für dieses Datum abweichende Werte liefert.
          if (istSaisonAbgeschlossen(bestehend.start)) continue;
          if (+bestehend.start === +werte.start &&
              bestehend.ende?.getTime() === werte.ende?.getTime() &&
              bestehend.ort === werte.ort && bestehend.beschreibung === werte.beschreibung) continue;
          await tx
            .update(termine)
            .set(werte)
            .where(eq(termine.id, bestehend.id));
          aktualisiert++;
        } else {
          await tx.insert(termine).values({
            vereinId,
            typ: "spiel_ics",
            quelle: "ics_feed",
            icsUid: uid,
            icsSchiedsrichterId: userId,
            ...werte,
          });
          neu++;
        }
      }

      const offen = vorhandene.filter(t => t.icsUid && !istSaisonAbgeschlossen(t.start) &&
        (!nurAbsagen || Object.hasOwn(events, t.icsUid)));
      await pruefeBestand(tx, vereinId, offen.map(t => t.id),
        offen.filter(t => !gesehenUids.has(t.icsUid!)).map(t => t.id), "Kalender");

      return { neu, aktualisiert, entfernt };
    });
  } catch {
    fehlermeldung = "Kalender konnte nicht vollständig abgerufen oder verarbeitet werden. Termine bleiben erhalten.";
  }

  const status = fehlermeldung ? "fehler" : "erfolgreich";

  // Bewusst eine EIGENE Transaktion: früher stand dieser Schreibvorgang in
  // derselben Transaktion wie der Abgleich und wurde vom anschließenden
  // throw wieder zurückgerollt — der Fehlerstatus kam also nie in der
  // Datenbank an, obwohl die Profilseite und das Sync-Log genau ihn anzeigen
  // sollen.
  await withTenant(vereinId, async (tx) => {
    await tx
      .update(schiedsrichterProfile)
      .set({ letzterSyncAm: new Date(), letzterSyncStatus: status })
      .where(eq(schiedsrichterProfile.userId, userId));

    await tx.insert(icsSyncLog).values({
      schiedsrichterId: userId,
      neuCount: ergebnis.neu,
      aktualisiertCount: ergebnis.aktualisiert,
      entferntCount: ergebnis.entfernt,
      status,
      fehlermeldung,
    });
  });

  if (fehlermeldung) {
    throw new Error(fehlermeldung);
  }
  return ergebnis;
}
