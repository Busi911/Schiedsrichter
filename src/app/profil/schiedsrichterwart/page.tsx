import { notFound } from "next/navigation";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { requireSession } from "@/lib/session";
import { withTenant } from "@/db";
import { mannschaften } from "@/db/schema";
import {
  holeSchiedsrichterEinsatzZahlen,
  istSchiedsrichterwart,
} from "@/lib/schiedsrichterwart";
import { holeTermineMitZuordnungen } from "@/lib/zuordnung";
import { berechneBesetzung, brauchtSchiedsrichterVomVerein } from "@/lib/besetzung";
import { sortiereMannschaften } from "@/lib/mannschaft-sortierung";
import {
  angesetzteNamenPassenZu,
  schiedsrichterKuerzelPasstZu,
} from "@/lib/rundenspiel-import";
import {
  schiedsrichterAbmeldungAblehnen,
  schiedsrichterAbmeldungGenehmigen,
  schiedsrichterOhneLoginZuordnen,
  schiedsrichterZuordnen,
  schiedsrichterZuordnungEntfernen,
} from "./actions";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { DisclosureSummary } from "@/components/disclosure-summary";
import { MannschaftFilterLeiste } from "@/components/mannschaft-filter-leiste";
import { MonatsgruppenListe } from "@/components/monatsgruppen-liste";
import { gruppiereNachMonat, jetzt } from "@/lib/monats-gruppierung";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import { SubmitButton } from "@/components/submit-button";
import { WartWeiteres } from "@/components/wart-weiteres";
import { AbmeldeanfrageHinweis } from "@/components/abmeldeanfrage-hinweis";
import { Input } from "@/components/ui/input";
import { WartOnboarding } from "@/components/wart-onboarding";
import { LabeledSelect } from "@/components/labeled-select";
import { formatDatumZeit as formatDateTime } from "@/lib/format";
import { rundenspielTypLabel } from "@/lib/termin-label";

const TYP_LABEL: Record<string, string> = {
  testspiel: "Freundschaftsspiel",
  turnier_spiel: "Turnierspiel",
  auswaertsspiel: "Auswärtsspiel",
  rundenspiel: "Rundenspiel",
};

export default async function SchiedsrichterwartPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; mannschaft?: string }>;
}) {
  const session = await requireSession();
  const vereinId = session.user.vereinId!;
  const userId = session.user.id;

  // Admins sehen (und bearbeiten) diese Seite unabhängig davon, ob sie
  // zusätzlich selbst die Schiedsrichterwart-Rolle haben — siehe gleicher
  // Bypass in profil/ordnerwart/page.tsx.
  if (!session.user.istAdmin && !(await istSchiedsrichterwart(vereinId, userId))) {
    notFound();
  }

  const { filter, mannschaft: mannschaftFilter } = await searchParams;
  const nurOffene = filter === "offen";

  const [schiedsrichterListeRoh, termineMitZuordnungen, alleMannschaften] =
    await Promise.all([
      holeSchiedsrichterEinsatzZahlen(vereinId),
      holeTermineMitZuordnungen(vereinId),
      withTenant(vereinId, (tx) =>
        tx.query.mannschaften.findMany({ where: eq(mannschaften.vereinId, vereinId) })
      ),
    ]);
  const mannschaftenSortiert = sortiereMannschaften(alleMannschaften);
  // Aufsteigend nach Einsätzen — wer am wenigsten gepfiffen hat, steht oben.
  // Für die faire Verteilung (die eigentliche Aufgabe des Warts) ist das die
  // naheliegendere Reihenfolge als alphabetisch nach Name.
  const schiedsrichterListe = [...schiedsrichterListeRoh].sort(
    (a, b) => a.anzahlEinsaetze - b.anzahlEinsaetze
  );

  // Abmeldeanfragen von Schiedsrichtern (Profil → „Abmeldung anfragen“); die Einteilung besteht bis zur Entscheidung.
  const abmeldeanfragen = termineMitZuordnungen.flatMap((t) =>
    t.zuordnungen
      .filter((z) => z.funktionstraegerTyp === "schiedsrichter" && z.abmeldungAngefragtAm != null)
      .map((z) => ({ ...z, termin: t }))
  );

  // Wer ist an einem bestimmten Zeitpunkt schon anderweitig als
  // Schiedsrichter gebunden (an einem ANDEREN Termin zur exakt gleichen
  // Uhrzeit) — Basis für "wer wäre noch frei", falls eine Umbesetzung
  // gewünscht ist. Über ALLE geladenen Termine berechnet (nicht nur die
  // relevanten unten), da auch ein ICS-Spiel oder ein Turnierspiel zur
  // selben Zeit eine echte Doppelbelegung wäre.
  const belegtProZeitpunktUndTermin = new Map<number, Map<string, string>>();
  for (const termin of termineMitZuordnungen) {
    const zeitpunkt = termin.start.getTime();
    const map = belegtProZeitpunktUndTermin.get(zeitpunkt) ?? new Map();
    for (const z of termin.zuordnungen) {
      if (z.funktionstraegerTyp === "schiedsrichter" && z.userId) {
        map.set(z.userId, termin.id);
      }
    }
    if (termin.icsSchiedsrichter) {
      map.set(termin.icsSchiedsrichter.id, termin.id);
    }
    belegtProZeitpunktUndTermin.set(zeitpunkt, map);
  }

  // Bewusst ALLE relevanten Termine, nicht nur unbesetzte — sonst ließe sich
  // eine bereits erfolgte (ggf. falsche) Zuordnung über diese Seite nicht
  // mehr korrigieren, sobald der Schiedsrichter-Bedarf erfüllt ist. Der
  // "Nur offene"-Filter unten blendet sie bei Bedarf trotzdem aus (z.B. bei
  // vielen Rundenspielen über die Saison, um nicht durch bereits erledigte
  // Termine scrollen zu müssen).
  const alleRelevantenTermine = termineMitZuordnungen
    .filter(brauchtSchiedsrichterVomVerein)
    .map((termin) => {
      const belegteAmZeitpunkt =
        belegtProZeitpunktUndTermin.get(termin.start.getTime()) ?? new Map();
      const freiePersonen = schiedsrichterListe.filter((s) => {
        const belegtBeiTerminId = belegteAmZeitpunkt.get(s.userId);
        return !belegtBeiTerminId || belegtBeiTerminId === termin.id;
      });
      // Wer fehlt in freiePersonen, weil zu genau diesem Zeitpunkt bereits
      // ein ANDERER Termin zugeordnet ist — Grundlage für den Hinweis unten,
      // warum eine erwartete Person in der Auswahl nicht auftaucht.
      const belegtAnderweitig = schiedsrichterListe.filter(
        (s) => !freiePersonen.some((f) => f.userId === s.userId)
      );
      return {
        ...termin,
        besetzung: berechneBesetzung(termin.zuordnungen),
        freiePersonen,
        belegtAnderweitig,
      };
    })
    .sort(
      (a, b) => Number(a.besetzung.schiriErfuellt) - Number(b.besetzung.schiriErfuellt)
    );
  // Nur Mannschaften als Filter anbieten, die auch mindestens einen
  // relevanten Termin haben — sonst führte ein Klick nur zu "Keine
  // anstehenden Termine" (gleiches Prinzip wie in zeitnehmerwart/page.tsx).
  const mannschaftenMitTerminen = new Set(
    alleRelevantenTermine.map((t) => t.mannschaftId).filter((id): id is string => !!id)
  );
  const anzeigbareMannschaften = mannschaftenSortiert.filter((m) =>
    mannschaftenMitTerminen.has(m.id)
  );
  const terminePerMannschaft = mannschaftFilter
    ? alleRelevantenTermine.filter((t) => t.mannschaftId === mannschaftFilter)
    : alleRelevantenTermine;
  const offeneAnzahl = terminePerMannschaft.filter(
    (t) => !t.besetzung.schiriErfuellt
  ).length;
  // Ein Termin mit offener Abmeldeanfrage braucht eine Entscheidung: er zählt wie ein offener Termin (Filter „Nur offene“,
  // Monat aufgeklappt), auch wenn die Besetzung formal noch vollständig ist.
  const brauchtWart = (t: (typeof terminePerMannschaft)[number]) =>
    !t.besetzung.schiriErfuellt || abmeldeanfragen.some((a) => a.termin.id === t.id);
  const relevanteTermine = nurOffene
    ? terminePerMannschaft.filter(brauchtWart)
    : terminePerMannschaft;
  const monatsGruppen = gruppiereNachMonat(
    relevanteTermine,
    (t) => t.start,
    brauchtWart,
    jetzt()
  );

  // Baut die Termine-Filter-URL unter Beibehaltung des jeweils anderen,
  // unabhängigen Filters (offen/Mannschaft lassen sich kombinieren) —
  // analog zu terminFilterHref in zeitnehmerwart/page.tsx.
  function terminFilterHref(overrides: {
    nurOffene?: boolean;
    mannschaftId?: string | null;
  }) {
    const naechsteOffen = overrides.nurOffene ?? nurOffene;
    const naechsteMannschaft =
      overrides.mannschaftId !== undefined ? overrides.mannschaftId : mannschaftFilter;
    const params = new URLSearchParams();
    if (naechsteOffen) params.set("filter", "offen");
    if (naechsteMannschaft) params.set("mannschaft", naechsteMannschaft);
    const qs = params.toString();
    return qs ? `?${qs}` : "/profil/schiedsrichterwart";
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <div>
        <Link href="/profil" className="text-sm text-muted-foreground underline">
          ← Zurück zu meinem Profil
        </Link>
        <h1 className="font-heading text-2xl font-semibold">Schiedsrichterwart</h1>
        <p className="text-sm text-muted-foreground">
          Übersicht über alle Schiedsrichter im Verein und ihre Einsätze,
          sowie Termine mit Schiedsrichter-Bedarf — insbesondere
          Freundschaftsspiele/Turniere und Rundenspiele ohne Verbands-Schiri.
          Bereits zugeordnete Schiedsrichter lassen sich hier auch entfernen
          oder ersetzen (Umbesetzung).
        </p>
      </div>

      <WartOnboarding
        rolle="schiedsrichter"
        stand={{
          personen: schiedsrichterListe.length,
          linkAktiv: false,
          einteilungen: termineMitZuordnungen.reduce((n, t) => n + t.zuordnungen.filter((z) => z.funktionstraegerTyp === "schiedsrichter").length, 0),
          istAdmin: session.user.istAdmin,
        }}
      />

      {abmeldeanfragen.length > 0 && (
        <Card id="abmeldeanfragen" className="scroll-mt-6">
          <CardHeader>
            <CardTitle className="text-base">Abmeldeanfragen ({abmeldeanfragen.length})</CardTitle>
            <CardDescription>
              Diese Personen möchten sich wieder abmelden — die Einteilung bleibt bestehen, bis du zustimmst oder ablehnst.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {abmeldeanfragen.map((z) => (
              <div key={z.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                <p>
                  <span className="font-medium">{z.name ?? z.externerName}</span> · {formatDateTime(z.termin.start)}
                  {z.termin.beschreibung ? ` · ${z.termin.beschreibung}` : ""}
                </p>
                <div className="flex gap-2">
                  <form action={schiedsrichterAbmeldungGenehmigen}>
                    <input type="hidden" name="zuordnungId" value={z.id} />
                    <SubmitButton className="h-11 px-4 text-sm">Bestätigen</SubmitButton>
                  </form>
                  <form action={schiedsrichterAbmeldungAblehnen}>
                    <input type="hidden" name="zuordnungId" value={z.id} />
                    <SubmitButton className="h-11 px-4 text-sm" variant="outline">Ablehnen</SubmitButton>
                  </form>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card id="termine" className="scroll-mt-6">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">
              Termine ({offeneAnzahl} offen von {terminePerMannschaft.length})
            </CardTitle>
            <Link
              href={terminFilterHref({ nurOffene: !nurOffene })}
              className="text-xs text-muted-foreground underline"
            >
              {nurOffene ? "Alle anzeigen" : "Nur offene anzeigen"}
            </Link>
          </div>
          <CardDescription>
            Freundschaftsspiele, Turnierspiele und Rundenspiele ohne
            Verbands-Schiri. Die Auswahl zeigt nur Schiedsrichter, die zu
            diesem Zeitpunkt nicht bereits an einem anderen Termin eingeteilt
            sind.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <MannschaftFilterLeiste
            mannschaften={anzeigbareMannschaften}
            aktuelleMannschaftId={mannschaftFilter ?? null}
            hrefFuer={(mannschaftId) => terminFilterHref({ mannschaftId })}
          />
          <MonatsgruppenListe
            gruppen={monatsGruppen}
            leerTextOhneFilter={
              nurOffene
                ? "Keine offenen Termine — alles besetzt."
                : "Keine anstehenden Termine mit Schiedsrichter-Bedarf."
            }
            renderItem={(t) => {
              const typLabel =
                t.typ === "rundenspiel"
                  ? rundenspielTypLabel(t.pflichtspiel, t.freundschaftsTyp)
                  : (TYP_LABEL[t.typ] ?? t.typ);
              const bestehendeSchiedsrichter = t.zuordnungen.filter(
                (z) => z.funktionstraegerTyp === "schiedsrichter"
              );
              // Bewusst NICHT herausgefiltert, sondern nur ausgegraut
              // (disabled) — siehe LabeledSelectOption.disabled.
              const personOptionen = t.freiePersonen.map((s) => ({
                value: s.userId,
                label: s.name ?? s.email,
                disabled: bestehendeSchiedsrichter.some(
                  (z) => z.userId === s.userId
                ),
              }));
              const auswaehlbareOptionen = personOptionen.filter(
                (o) => !o.disabled
              ).length;

              return (
                <div key={t.id} className="rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {formatDateTime(t.start)}
                    </span>
                    <Badge variant="outline">{typLabel}</Badge>
                    <Badge
                      variant={t.besetzung.schiriErfuellt ? "secondary" : "outline"}
                    >
                      {t.besetzung.schiriErfuellt
                        ? "Schiedsrichter zugeordnet"
                        : "Besetzung offen"}
                    </Badge>
                    {t.ort && (
                      <span className="text-muted-foreground">{t.ort}</span>
                    )}
                  </div>
                  {t.beschreibung && (
                    <p className="mt-1 text-muted-foreground">
                      {t.beschreibung}
                    </p>
                  )}
                  {/* handball.net liefert volle Namen und ist damit
                      zuverlässiger als der nuLiga-Kürzel-Abgleich — bei
                      beiden gleichzeitig gesetzt (praktisch ausgeschlossen,
                      ein Termin stammt aus genau einer Quelle) gewinnt daher
                      handball.net. */}
                  {(t.handballNetSchiedsrichter ?? t.nuligaSchiedsrichterKuerzel) && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t.handballNetSchiedsrichter ? "handball.net" : "nuLiga"}-Ansetzung:{" "}
                      {t.handballNetSchiedsrichter ?? t.nuligaSchiedsrichterKuerzel}
                    </p>
                  )}
                  {bestehendeSchiedsrichter.length > 0 && (
                    <ul className="mt-2 flex flex-col gap-1">
                      {bestehendeSchiedsrichter.map((z) => {
                        const namen = t.handballNetSchiedsrichter;
                        const kuerzel = t.nuligaSchiedsrichterKuerzel;
                        // z.name ist bei "ohne Login"-Zuordnungen immer null
                        // — Fallback auf externerName, sonst würde der
                        // Abgleich für diese Personen immer als Abweichung
                        // gewertet, selbst wenn der Name passt.
                        const zugeordneterName = z.name ?? z.externerName;
                        const passt = namen
                          ? angesetzteNamenPassenZu(namen, zugeordneterName)
                          : kuerzel != null
                            ? schiedsrichterKuerzelPasstZu(kuerzel, zugeordneterName)
                            : null;
                        const quelle = namen ? "handball.net" : "nuLiga";
                        const wert = namen ?? kuerzel;
                        return (
                        <li
                          key={z.id}
                          id={z.abmeldungAngefragtAm ? `abmeldung-${z.id}` : undefined}
                          className={
                            z.abmeldungAngefragtAm
                              ? "scroll-mt-20 rounded-lg border border-amber-300 bg-amber-50 p-2 dark:border-amber-700 dark:bg-amber-950/40"
                              : undefined
                          }
                        >
                          {z.abmeldungAngefragtAm && (
                            <AbmeldeanfrageHinweis
                              zuordnungId={z.id}
                              genehmigen={schiedsrichterAbmeldungGenehmigen}
                              ablehnen={schiedsrichterAbmeldungAblehnen}
                            />
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                              Schiedsrichter:{" "}
                              {z.name ?? z.externerName ?? z.email}
                              {z.externerName && !z.email
                                ? " (ohne Login)"
                                : ""}
                              {passt === true && (
                                <Badge variant="secondary" className="ml-2">
                                  ✓ passt zu {quelle} ({wert})
                                </Badge>
                              )}
                              {passt === false && (
                                <Badge variant="warning" className="ml-2">
                                  ⚠ {quelle} nennt {wert}
                                </Badge>
                              )}
                            </span>
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                              {auswaehlbareOptionen > 0 && (
                                <details className="group">
                                  <DisclosureSummary>
                                    <span className="group-open:hidden">
                                      Ersetzen
                                    </span>
                                    <span className="hidden group-open:inline">
                                      Schließen
                                    </span>
                                  </DisclosureSummary>
                                  {/* Ersatz für GENAU diese Person — nur
                                      diese eine Zuordnung wird beim Absenden
                                      entfernt, nicht alle bestehenden (siehe
                                      ersetzeZuordnungId in actions.ts). */}
                                  <form
                                    action={schiedsrichterZuordnen}
                                    className="mt-2 flex flex-wrap items-center gap-2"
                                  >
                                    <input
                                      type="hidden"
                                      name="terminId"
                                      value={t.id}
                                    />
                                    <input
                                      type="hidden"
                                      name="ersetzeZuordnungId"
                                      value={z.id}
                                    />
                                    <div className="min-w-48">
                                      <LabeledSelect
                                        name="userId"
                                        placeholder="Ersatz wählen…"
                                        options={personOptionen}
                                        required
                                      />
                                    </div>
                                    <SubmitButton size="xs" variant="outline">
                                      Ersetzen
                                    </SubmitButton>
                                  </form>
                                </details>
                              )}
                              <form action={schiedsrichterZuordnungEntfernen}>
                                <input
                                  type="hidden"
                                  name="zuordnungId"
                                  value={z.id}
                                />
                                <ConfirmSubmitButton
                                  confirmText={`${z.name ?? z.externerName ?? z.email} als Schiedsrichter entfernen?`}
                                  variant="destructive"
                                  size="xs"
                                >
                                  Entfernen
                                </ConfirmSubmitButton>
                              </form>
                            </div>
                          </div>
                        </li>
                        );
                      })}
                    </ul>
                  )}
                  {!t.besetzung.schiriVoll && (
                    <div className="mt-2 flex flex-col gap-2">
                      {auswaehlbareOptionen === 0 && (
                        <p className="text-xs text-muted-foreground">
                          Kein Schiedsrichter zu diesem Zeitpunkt verfügbar.
                        </p>
                      )}
                      {auswaehlbareOptionen > 0 &&
                        (bestehendeSchiedsrichter.length === 0 ? (
                          // Noch niemand zugeordnet: das ist die einzige
                          // Aktion für diesen Termin, deshalb direkt sichtbar
                          // statt hinter einem Toggle versteckt.
                          <form
                            action={schiedsrichterZuordnen}
                            className="flex flex-wrap items-center gap-2"
                          >
                            <input type="hidden" name="terminId" value={t.id} />
                            <div className="min-w-48">
                              <LabeledSelect
                                name="userId"
                                placeholder="Schiedsrichter wählen…"
                                options={personOptionen}
                                required
                              />
                            </div>
                            <SubmitButton size="sm">Zuordnen</SubmitButton>
                          </form>
                        ) : (
                          <details className="group">
                            <DisclosureSummary>
                              <span className="group-open:hidden">
                                Weiteren Schiedsrichter hinzufügen
                              </span>
                              <span className="hidden group-open:inline">
                                Schließen
                              </span>
                            </DisclosureSummary>
                            <form
                              action={schiedsrichterZuordnen}
                              className="mt-2 flex flex-wrap items-center gap-2"
                            >
                              <input type="hidden" name="terminId" value={t.id} />
                              <div className="min-w-48">
                                <LabeledSelect
                                  name="userId"
                                  placeholder="Schiedsrichter wählen…"
                                  options={personOptionen}
                                  required
                                />
                              </div>
                              <SubmitButton size="sm">
                                Weiteren zuordnen
                              </SubmitButton>
                            </form>
                          </details>
                        ))}
                      {/* Ohne Login immer anbieten, unabhängig von
                          personOptionen — gerade wenn niemand Bekanntes
                          verfügbar ist (Gast-Schiri), ist das die einzige
                          Möglichkeit. Kein eigener Account, daher auch keine
                          Benachrichtigungs-Mail (siehe actions.ts). Standardmäßig
                          eingeklappt: nur ein Fallback, richtig angelegte
                          Personen sollen der naheliegendere Weg bleiben. */}
                      <details className="group">
                        <DisclosureSummary>
                          <span className="group-open:hidden">
                            Ohne Login zuordnen (Fallback)
                          </span>
                          <span className="hidden group-open:inline">
                            Schließen
                          </span>
                        </DisclosureSummary>
                        <form
                          action={schiedsrichterOhneLoginZuordnen}
                          className="mt-2 flex flex-wrap items-center gap-2"
                        >
                          <input type="hidden" name="terminId" value={t.id} />
                          <Input
                            name="name"
                            placeholder="Name ohne Login (z.B. Gast-Schiri)"
                            required
                            className="h-8 w-full sm:w-auto sm:min-w-64 sm:flex-1"
                          />
                          <SubmitButton size="xs" variant="ghost">
                            Zuordnen
                          </SubmitButton>
                        </form>
                      </details>
                      {t.belegtAnderweitig.length > 0 && (
                        <p className="text-xs text-muted-foreground">
                          Nicht in der Auswahl, da zu dieser Zeit bereits
                          anderweitig eingeteilt:{" "}
                          {t.belegtAnderweitig
                            .map((s) => s.name ?? s.email)
                            .join(", ")}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            }}
          />
        </CardContent>
      </Card>

      <WartWeiteres offen={false} inhalt="Schiedsrichter im Verein und ihre Einsätze">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Schiedsrichter im Verein</CardTitle>
            <CardDescription>
              Anzahl bereits absolvierter Einsätze (ICS-Feed sowie selbst
              zugeordnete Freundschaftsspiele/Turniere/Rundenspiele), aufsteigend
              sortiert — wer oben steht, hat am wenigsten gepfiffen.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {schiedsrichterListe.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Keine aktiven Schiedsrichter im Verein.{" "}
                <Link href="/admin/funktionstraeger" className="underline">
                  Jetzt anlegen
                </Link>
                .
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>E-Mail</TableHead>
                    <TableHead className="text-right">Einsätze gepfiffen</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {schiedsrichterListe.map((s) => (
                    <TableRow key={s.userId}>
                      <TableCell className="font-medium">
                        {s.name ?? "—"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {s.email}
                      </TableCell>
                      <TableCell className="text-right">
                        {s.anzahlEinsaetze === 0 ? (
                          <Badge variant="warning">noch keiner</Badge>
                        ) : (
                          s.anzahlEinsaetze
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </WartWeiteres>
    </div>
  );
}
