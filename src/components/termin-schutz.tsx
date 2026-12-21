import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminSchreibzugriff, requireSession } from "@/lib/session";
import { entscheideTermin, ladeSchutz } from "@/lib/termin-schutz";
import { formatDatumZeit } from "@/lib/format";
import { SubmitButton } from "@/components/submit-button";

async function bereich(privat: boolean) {
  const { user } = privat ? await requireSession() : await requireAdminSchreibzugriff();
  return { vereinId: user.vereinId!, privat: privat ? user.id : null };
}

export async function TerminSchutz({ privat = false }: { privat?: boolean }) {
  const liste = await ladeSchutz(await bereich(privat));
  async function entscheiden(id: string, aktion: string) {
    "use server";
    const zugriff = await bereich(privat);
    const pfad = privat ? "/profil" : "/admin/termine";
    try {
      await entscheideTermin(zugriff, id, aktion);
    } catch {
      redirect(pfad + "?schutz=konflikt");
    }
    revalidatePath("/admin", "layout");
    revalidatePath("/profil");
  }
  if (!liste.length) return null;
  return <details className="rounded-xl border p-4">
    <summary className="cursor-pointer font-semibold">{privat ? "Kalender" : "Spiele"} prüfen und wiederherstellen ({liste.length})</summary>
    <p className="my-3 text-sm">Fehlende Termine bleiben aktiv, bis du entscheidest. Gelöschte Spiele sind 30 Tage verfügbar. Bei Turnieren zuerst das Turnier, dann die Einzelspiele wiederherstellen. Freigabelinks bleiben deaktiviert.</p>
    {liste.map(t => <form key={t.id} className="flex flex-wrap items-center gap-2 border-t py-3">
      <div className="mr-auto"><strong>{t.beschreibung || "Termin"}</strong> · {formatDatumZeit(t.start)}
        <p className="text-sm">{t.ablauf ? "Im Papierkorb bis " + formatDatumZeit(t.ablauf) : t.grund}</p></div>
      {t.ablauf ? <SubmitButton formAction={entscheiden.bind(null,t.id,"zurueck")}>Wiederherstellen</SubmitButton> : <>
        <SubmitButton formAction={entscheiden.bind(null,t.id,"behalten")}>Behalten</SubmitButton>
        <SubmitButton variant="outline" formAction={entscheiden.bind(null,t.id,"entfernen")}>In den Papierkorb</SubmitButton>
      </>}
    </form>)}
  </details>;
}
