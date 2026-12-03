import type { ReactNode } from "react";

// Wart-Seiten: alles, was man nicht täglich braucht (Eintragungslink, Personenliste, Bedarf pro Mannschaft), steht
// eingeklappt UNTER den Terminen. Oben bleibt nur, was eine Entscheidung braucht (Abmeldeanfragen, Selbsteintragungen) und
// die Termine selbst. Ein Sprung auf einen Anker darin (z.B. #selbsteintragung aus „So legst du los“) klappt den Bereich
// automatisch auf (Browser öffnen umgebende <details> beim Sprung). `offen`: solange die Einrichtung unvollständig ist.
export function WartWeiteres({ offen, inhalt, children }: { offen: boolean; inhalt: string; children: ReactNode }) {
  return (
    <details id="weiteres" className="group scroll-mt-6 rounded-xl border bg-card" open={offen}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 py-3">
        <span className="flex flex-col">
          <span className="font-medium">Einstellungen und Übersicht</span>
          <span className="text-sm text-muted-foreground">{inhalt}</span>
        </span>
        <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="flex flex-col gap-6 border-t p-4">{children}</div>
    </details>
  );
}
