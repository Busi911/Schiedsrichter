import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDatumZeit } from "@/lib/format";
import { ABMELDE_WART_SEITE, type OffeneAbmeldeanfrage } from "@/lib/offene-selbsteintragungen";

// Profil: offene Abmeldeanfragen, über die DIESE Person entscheidet (Admins alle, Warte ihren Bereich). Ganz oben, damit
// niemand erst die richtige Wart-Seite suchen muss; jeder Eintrag springt direkt zur Person im Termin (#abmeldung-<id>).
export function AbmeldeanfragenKarte({ anfragen }: { anfragen: OffeneAbmeldeanfrage[] }) {
  if (anfragen.length === 0) return null;
  return (
    <Card id="abmeldeanfragen" className="scroll-mt-4 border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40">
      <CardHeader>
        <CardTitle>
          {anfragen.length === 1 ? "1 Abmeldeanfrage wartet auf dich" : `${anfragen.length} Abmeldeanfragen warten auf dich`}
        </CardTitle>
        <CardDescription>
          Die Person bleibt eingeteilt, bis du bestätigst oder ablehnst. Tippe auf eine Anfrage, um direkt zum Termin zu springen.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {anfragen.map((a) => (
          <Link
            key={a.id}
            href={`${ABMELDE_WART_SEITE[a.bereich]}#abmeldung-${a.id}`}
            className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg border bg-background p-3 text-sm hover:bg-muted"
          >
            <span>
              <span className="font-medium">{a.name || "Unbekannt"}</span> als {a.rolleLabel} · {formatDatumZeit(a.termin.start)}
              {a.termin.beschreibung ? ` · ${a.termin.beschreibung}` : ""}
            </span>
            <span className="font-medium underline">Entscheiden</span>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}
