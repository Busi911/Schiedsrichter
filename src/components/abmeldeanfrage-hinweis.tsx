import { SubmitButton } from "@/components/submit-button";

// Hinweis direkt an der eingeteilten Person: sie hat im Profil „Abmeldung anfragen“ gedrückt. Die Einteilung bleibt bis zur
// Entscheidung bestehen; Bestätigen entfernt sie, Ablehnen lässt sie stehen (die Person bekommt jeweils eine Mail).
// Bewusst am Termin selbst (nicht nur als Karte oben auf der Seite), damit der Wart die Anfrage dort sieht, wo er hinschaut.
export function AbmeldeanfrageHinweis({
  zuordnungId,
  genehmigen,
  ablehnen,
}: {
  zuordnungId: string;
  genehmigen: (formData: FormData) => Promise<void>;
  ablehnen: (formData: FormData) => Promise<void>;
}) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm font-medium text-amber-900 dark:text-amber-200">
        Möchte sich abmelden – bitte entscheiden
      </span>
      <div className="flex flex-wrap gap-2">
        <form action={genehmigen}>
          <input type="hidden" name="zuordnungId" value={zuordnungId} />
          <SubmitButton className="h-11 px-4 text-sm">Abmeldung bestätigen</SubmitButton>
        </form>
        <form action={ablehnen}>
          <input type="hidden" name="zuordnungId" value={zuordnungId} />
          <SubmitButton className="h-11 px-4 text-sm" variant="outline">
            Ablehnen
          </SubmitButton>
        </form>
      </div>
    </div>
  );
}
