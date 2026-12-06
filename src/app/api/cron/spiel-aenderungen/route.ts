import { pruefeCronSecret } from "@/lib/cron-auth";
import { versendeGesammelteSpielAenderungen } from "@/lib/rundenspiel-benachrichtigung";
import { istSendezeit, SENDE_STUNDE } from "@/lib/spiel-aenderung-sammeln";

export const maxDuration = 60;

// Täglich um 20 Uhr deutscher Zeit: gesammelte Spieländerungen (Admin-Übersicht, Verlegungen an Schiedsrichter/Trainer) als EINE
// Mail je Empfänger (siehe lib/spiel-aenderung-sammeln.ts). Vercel-Crons laufen in UTC: der Cron ruft um 18 und 19 Uhr UTC auf,
// verschickt wird nur in dem Lauf, der in Deutschland 20 Uhr ist (Sommer-/Winterzeit). ?sofort=1 verschickt unabhängig von der Uhrzeit.
export async function GET(request: Request) {
  const unauthorized = pruefeCronSecret(request);
  if (unauthorized) return unauthorized;
  const sofort = new URL(request.url).searchParams.get("sofort") === "1";
  const jetzt = new Date();
  if (!sofort && !istSendezeit(jetzt)) {
    return Response.json({ uebersprungen: `nicht ${SENDE_STUNDE} Uhr deutscher Zeit` });
  }
  return Response.json(await versendeGesammelteSpielAenderungen(jetzt));
}
