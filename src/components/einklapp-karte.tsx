import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// Karte, die eingeklappt startet: nur der Titel sichtbar (Beschreibung und Inhalt erst aufgeklappt), Inhalt per Tipp. Für Wart-Seiten-Bereiche,
// die man selten braucht (Bedarf pro Mannschaft, Personen mit ihren Einsätzen, Eintragungslink), damit die Seite kurz bleibt.
// Ein Sprung auf die `id` (z.B. #selbsteintragung aus „So legst du los“) klappt sie auf (Browser öffnen <details> beim Sprung).
export function EinklappKarte({
  titel,
  beschreibung,
  id,
  className,
  offen = false,
  children,
}: {
  titel: ReactNode;
  beschreibung?: ReactNode;
  id?: string;
  className?: string;
  offen?: boolean;
  children: ReactNode;
}) {
  return (
    <details id={id} open={offen} className={cn("group scroll-mt-6 rounded-xl border bg-card text-card-foreground", className)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-start justify-between gap-3 px-4 py-3">
        <span className="flex min-w-0 flex-col gap-1">
          <span className="font-heading text-base font-medium">{titel}</span>
        </span>
        <span aria-hidden className="mt-0.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="flex flex-col gap-3 border-t px-4 py-4">
        {beschreibung && <p className="text-sm text-muted-foreground">{beschreibung}</p>}
        {children}
      </div>
    </details>
  );
}
