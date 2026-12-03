import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { requireSession } from "@/lib/session";
import { withTenant } from "@/db";
import { mannschaften, vereine } from "@/db/schema";
import {
  holeInaktiveZeitnehmerKandidaten,
  holeZeitnehmerEinsaetzeProPerson,
  holeZeitnehmerEinsatzZahlen,
  istZeitnehmerwart,
} from "@/lib/zeitnehmerwart";
import { holeTermineMitZuordnungen } from "@/lib/zuordnung";
import { berechneBesetzung } from "@/lib/besetzung";
import { bedarfFuer, mannschaftBedarfDeaktiviertFuer, bedarfOverrideFuer } from "@/lib/dienste";
import { angesetzteNamenPassenZu } from "@/lib/rundenspiel-import";
import { findeNamensVorschlag } from "@/lib/namens-abgleich";
import { sortiereMannschaften } from "@/lib/mannschaft-sortierung";
import {
  abmeldungAblehnen,
  abmeldungGenehmigen,
  zeitnehmerBedarfUeberschreiben,
  zeitnehmerInaktiveRolleAktivierenUndZuordnen,
  zeitnehmerMannschaftBedarfUmschalten,
  zeitnehmerNeuAnlegenUndBestaetigen,
  zeitnehmerOhneLoginZuordnen,
  zeitnehmerSelbstanmeldungDeaktivieren,
  zeitnehmerSelbstanmeldungLinkErneuern,
  zeitnehmerVorschlagBestaetigen,
  zeitnehmerZuordnen,
  zeitnehmerZuordnungEntfernen,
} from "./actions";
import { appUrl } from "@/lib/app-url";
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
import { WeitereOptionen } from "@/components/weitere-optionen";
import { SelbsteintragungLink } from "@/components/selbsteintragung-link";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import { SubmitButton } from "@/components/submit-button";
import { WartWeiteres } from "@/components/wart-weiteres";
import { AbmeldeanfrageHinweis } from "@/components/abmeldeanfrage-hinweis";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WartOnboarding } from "@/components/wart-onboarding";
import { LabeledSelect } from "@/components/labeled-select";
import { PersonSelect } from "@/components/person-select";
import { ZeitnehmerEinsaetzeDialog } from "@/components/zeitnehmer-einsaetze-dialog";
import { formatDatumZeit as formatDateTime } from "@/lib/format";
import { rundenspielTypLabel } from "@/lib/termin-label";

const TYP_LABEL: Record<string, string> = {
  spiel_ics: "Spiel (ICS)",
  testspiel: "Freundschaftsspiel",
  turnier_spiel: "Turnierspiel",
  auswaertsspiel: "Auswärtsspiel",
  rundenspiel: "Rundenspiel",
};

const ZEITNEHMER_ROLLEN = ["zeitnehmer", "sekretaer"] as const;

const ROLLE_OPTIONEN = [
  { value: "zeitnehmer", label: "Zeitnehmer" },
  { value: "sekretaer", label: "Sekretär" },
];

// Deckungsgleich mit ZEITNEHMER_RELEVANTE_TYPEN in dashboard.ts — anders als
// beim Schiedsrichter braucht hier auch spiel_ics (persönlicher ICS-Einsatz)
// einen Zeitnehmer/Sekretär vom eigenen Verein.
const ZEITNEHMER_RELEVANTE_TYPEN = [
  "spiel_ics",
  "testspiel",
  "turnier_spiel",
  "rundenspiel",
];

export default async function ZeitnehmerwartPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; mannschaft?: string }>;
}) {
  const session = await requireSession();
  const vereinId = session.user.vereinId!;
  const userId = session.user.id;

  // Admins sehen (und bearbeiten) diese Seite unabhängig davon, ob sie
  // zusätzlich selbst die Zeitnehmerwart-Rolle haben — siehe gleicher
  // Bypass in profil/ordnerwart/page.tsx.
  if (!session.user.istAdmin && !(await istZeitnehmerwart(vereinId, userId))) {
    notFound();
  }

  const { filter, mannschaft: mannschaftFilter } = await searchParams;
  const nurOffene = filter === "offen";

  const [
    zeitnehmerListe,
    einsaetzeProPerson,
    inaktiveKandidaten,
    termineMitZuordnungen,
    verein,
    alleMannschaften,
  ] = await Promise.all([
    holeZeitnehmerEinsatzZahlen(vereinId),
    holeZeitnehmerEinsaetzeProPerson(vereinId),
    holeInaktiveZeitnehmerKandidaten(vereinId),
    holeTermineMitZuordnungen(vereinId),
    withTenant(vereinId, (tx) =>
      tx.query.vereine.findFirst({ where: eq(vereine.id, vereinId) })
    ),
    withTenant(vereinId, (tx) =>
      tx.query.mannschaften.findMany({ where: eq(mannschaften.vereinId, vereinId) })
    ),
  ]);
  const mannschaftenSortiert = sortiereMannschaften(alleMannschaften);
  const mannschaftenNachId = new Map(alleMannschaften.map((m) => [m.id, m]));

  // Wer ist an einem bestimmten Zeitpunkt schon anderweitig als Zeitnehmer
  // ODER Sekretär gebunden — Basis für "wer wäre noch frei" bei einer
  // Umbesetzung.
  const belegtProZeitpunktUndTermin = new Map<number, Map<string, string>>();
  for (const termin of termineMitZuordnungen) {
    const zeitpunkt = termin.start.getTime();
    const map = belegtProZeitpunktUndTermin.get(zeitpunkt) ?? new Map();
    for (const z of termin.zuordnungen) {
      if (
        (ZEITNEHMER_ROLLEN as readonly string[]).includes(z.funktionstraegerTyp) &&
        z.userId
      ) {
        map.set(z.userId, termin.id);
      }
    }
    belegtProZeitpunktUndTermin.set(zeitpunkt, map);
  }

  // Welche Rolle(n) einer bereits (mit mindestens einer aktiven Rolle)
  // sichtbaren Person zusätzlich deaktiviert sind — Basis dafür, eine
  // deaktivierte Rolle in der Zuordnen-Auswahl ausgegraut MIT anzuzeigen
  // statt sie kommentarlos verschwinden zu lassen (z.B. Jan ist aktiver
  // Sekretär, aber seine Zeitnehmer-Rolle wurde deaktiviert — "Jan Perkitny
  // (Zeitnehmer)" taucht dann ausgegraut auf statt gar nicht).
  const inaktiveRollenProPerson = new Map<
    string,
    Set<(typeof ZEITNEHMER_ROLLEN)[number]>
  >();
  for (const k of inaktiveKandidaten) {
    const rollen = inaktiveRollenProPerson.get(k.userId) ?? new Set();
    rollen.add(k.typ);
    inaktiveRollenProPerson.set(k.userId, rollen);
  }

  // Bewusst ALLE relevanten Termine, nicht nur unbesetzte — sonst ließe sich
  // eine bereits erfolgte Zuordnung über diese Seite nicht mehr korrigieren
  // (siehe gleiches Prinzip in schiedsrichterwart/page.tsx). Der
  // "Nur offene"-Filter unten blendet sie bei Bedarf trotzdem aus.
  const alleRelevantenTermine = termineMitZuordnungen
    .filter((t) => ZEITNEHMER_RELEVANTE_TYPEN.includes(t.typ))
    .map((termin) => {
      const belegteAmZeitpunkt =
        belegtProZeitpunktUndTermin.get(termin.start.getTime()) ?? new Map();
      const freiePersonen = zeitnehmerListe.filter((s) => {
        const belegtBeiTerminId = belegteAmZeitpunkt.get(s.userId);
        return !belegtBeiTerminId || belegtBeiTerminId === termin.id;
      });
      const zeitnehmerBedarf = verein
        ? bedarfFuer(
            verein,
            termin.typ,
            "zeitnehmer",
            termin.pflichtspiel,
            termin.freundschaftsTyp,
            bedarfOverrideFuer(termin, "zeitnehmer"),
            mannschaftBedarfDeaktiviertFuer(
              termin.mannschaftId ? mannschaftenNachId.get(termin.mannschaftId) : null,
              "zeitnehmer"
            )
          )
        : 1;
      return {
        ...termin,
        zeitnehmerBedarf,
        besetzung: berechneBesetzung(termin.zuordnungen, false, zeitnehmerBedarf),
        freiePersonen,
      };
    })
    .sort(
      (a, b) =>
        Number(a.besetzung.zeitnehmerSekretaerErfuellt) -
        Number(b.besetzung.zeitnehmerSekretaerErfuellt)
    );
  // Nur Mannschaften als Filter anbieten, die auch mindestens einen
  // relevanten Termin haben — sonst führte ein Klick nur zu "Keine
  // anstehenden Termine" (gleiches Prinzip wie in
  // zeitnehmer-eintragen/[token]/page.tsx).
  const mannschaftenMitTerminen = new Set(
    alleRelevantenTermine
      .map((t) => t.mannschaftId)
      .filter((id): id is string => !!id)
  );
  const anzeigbareMannschaften = mannschaftenSortiert.filter((m) =>
    mannschaftenMitTerminen.has(m.id)
  );

  const terminePerMannschaft = mannschaftFilter
    ? alleRelevantenTermine.filter((t) => t.mannschaftId === mannschaftFilter)
    : alleRelevantenTermine;
  const offeneAnzahl = terminePerMannschaft.filter(
    (t) => !t.besetzung.zeitnehmerSekretaerErfuellt
  ).length;
  // Personen, die sich über /profil selbst wieder abmelden wollten (siehe
  // selbstAbmelden in profil/actions.ts) — die Zuordnung besteht bewusst
  // noch, bis hier bestätigt oder abgelehnt wird (siehe
  // abmeldungGenehmigen/abmeldungAblehnen unten).
  const abmeldeanfragen = termineMitZuordnungen.flatMap((t) =>
    t.zuordnungen
      .filter(
        (z) =>
          z.abmeldungAngefragtAm != null &&
          (ZEITNEHMER_ROLLEN as readonly string[]).includes(z.funktionstraegerTyp)
      )
      .map((z) => ({ ...z, termin: t }))
  );

  // Ein Termin mit offener Abmeldeanfrage braucht eine Entscheidung: er zählt wie ein offener Termin (Filter „Nur offene“,
  // Monat aufgeklappt), auch wenn die Besetzung formal noch vollständig ist.
  const brauchtWart = (t: (typeof terminePerMannschaft)[number]) =>
    !t.besetzung.zeitnehmerSekretaerErfuellt || abmeldeanfragen.some((a) => a.termin.id === t.id);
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
  // unabhängigen Filters (offen/Mannschaft lassen sich kombinieren).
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
    return qs ? `?${qs}` : "/profil/zeitnehmerwart";
  }

  // Über die öffentliche Selbsteintragung erfasste Personen, die noch
  // keiner echten Person zugeordnet wurden (siehe
  // zeitnehmerSelbstEintragenOeffentlich in
  // zeitnehmer-eintragen/[token]/actions.ts) — zur Bestätigung/Korrektur
  // durch den Wart (siehe zeitnehmerVorschlagBestaetigen). Explizit auf
  // ZEITNEHMER_ROLLEN gefiltert, da "selbst_eingetragen_oeffentlich" seit
  // /ordner-eintragen dieselbe quelle auch für Ordner/Kioskdienst-
  // Zuordnungen ist — ohne den Filter tauchten die hier fälschlich mit auf.
  const unbestaetigteSelbsteintragungen = termineMitZuordnungen.flatMap((t) =>
    t.zuordnungen
      .filter(
        (z) =>
          z.quelle === "selbst_eingetragen_oeffentlich" &&
          !z.userId &&
          (ZEITNEHMER_ROLLEN as readonly string[]).includes(z.funktionstraegerTyp)
      )
      .map((z) => ({ ...z, termin: t }))
  );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <div>
        <Link href="/profil" className="text-sm text-muted-foreground underline">
          ← Zurück zu meinem Profil
        </Link>
        <h1 className="font-heading text-2xl font-semibold">
          Zeitnehmer-/Sekretärwart
        </h1>
        <p className="text-sm text-muted-foreground">
          Übersicht über alle Zeitnehmer/Sekretäre im Verein und ihre
          Einsätze, sowie Termine mit Zeitnehmer-/Sekretär-Bedarf. Bereits
          zugeordnete Personen lassen sich hier auch entfernen oder ersetzen
          (Umbesetzung).
        </p>
      </div>

      <WartOnboarding
        rolle="zeitnehmer"
        stand={{
          personen: zeitnehmerListe.length,
          linkAktiv: !!verein?.zeitnehmerSelbstanmeldungToken,
          einteilungen: termineMitZuordnungen.reduce((n, t) => n + t.zuordnungen.filter((z) => (ZEITNEHMER_ROLLEN as readonly string[]).includes(z.funktionstraegerTyp)).length, 0),
          istAdmin: session.user.istAdmin,
        }}
      />

      {abmeldeanfragen.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Abmeldeanfragen ({abmeldeanfragen.length})
            </CardTitle>
            <CardDescription>
              Diese Personen möchten sich wieder abmelden — die Zuordnung
              bleibt bestehen, bis du zustimmst oder ablehnst.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {abmeldeanfragen.map((z) => (
              <div
                key={z.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
              >
                <p>
                  <span className="font-medium">{z.name ?? z.externerName}</span> als{" "}
                  {z.funktionstraegerTyp === "zeitnehmer" ? "Zeitnehmer" : "Sekretär"}{" "}
                  · {formatDateTime(z.termin.start)}
                  {z.termin.beschreibung ? ` · ${z.termin.beschreibung}` : ""}
                </p>
                <div className="flex gap-2">
                  <form action={abmeldungGenehmigen}>
                    <input type="hidden" name="zuordnungId" value={z.id} />
                    <SubmitButton className="h-11 px-4 text-sm">Bestätigen</SubmitButton>
                  </form>
                  <form action={abmeldungAblehnen}>
                    <input type="hidden" name="zuordnungId" value={z.id} />
                    <SubmitButton className="h-11 px-4 text-sm" variant="outline">
                      Ablehnen
                    </SubmitButton>
                  </form>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {unbestaetigteSelbsteintragungen.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Selbsteintragungen zum Bestätigen (
              {unbestaetigteSelbsteintragungen.length})
            </CardTitle>
            <CardDescription>
              Über die öffentliche Selbsteintragung erfasst, noch keiner
              angelegten Person zugeordnet. Vorausgewählt ist der beste
              automatische Namens-Vorschlag, falls vorhanden — bei Bedarf
              vor dem Bestätigen korrigieren.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {unbestaetigteSelbsteintragungen.map((z) => {
              const kandidaten = zeitnehmerListe
                .filter((s) => s.rollen.includes(z.funktionstraegerTyp as (typeof ZEITNEHMER_ROLLEN)[number]))
                .map((s) => ({ value: s.userId, label: s.name ?? s.email }));
              // Kein aktiver automatischer Vorschlag (matchVorschlagUserId)
              // gefunden — häufig, weil die Person zwar schon einmal
              // angelegt, inzwischen aber deaktiviert wurde (z.B.
              // Saisonwechsel). In dem Fall zusätzlich gegen deaktivierte
              // Rollen derselben Art abgleichen und, falls ähnlich, direkt
              // "Aktivieren & zuordnen" anbieten statt den Umweg über
              // /admin/funktionstraeger zu erzwingen.
              const inaktivVorschlag = z.matchVorschlagUserId
                ? null
                : (() => {
                    const { exakt, vorschlag } = findeNamensVorschlag(
                      z.externerName ?? "",
                      inaktiveKandidaten.filter(
                        (k) => k.typ === z.funktionstraegerTyp
                      )
                    );
                    return exakt ?? vorschlag;
                  })();
              return (
                <div key={z.id} className="rounded-lg border p-3 text-sm">
                  <p>
                    <span className="font-medium">{z.externerName}</span> als{" "}
                    {z.funktionstraegerTyp === "zeitnehmer"
                      ? "Zeitnehmer"
                      : "Sekretär"}{" "}
                    · {formatDateTime(z.termin.start)}
                    {z.termin.beschreibung ? ` · ${z.termin.beschreibung}` : ""}
                  </p>
                  {kandidaten.length === 0 ? (
                    <p className="mt-1 text-sm text-muted-foreground">
                      Keine passende Person im Verein angelegt.
                    </p>
                  ) : (
                    <form
                      action={zeitnehmerVorschlagBestaetigen}
                      className="mt-2 flex flex-wrap items-center gap-2"
                    >
                      <input type="hidden" name="zuordnungId" value={z.id} />
                      <div className="w-full sm:w-auto sm:min-w-56">
                        <PersonSelect
                          name="userId"
                          placeholder="Person wählen…"
                          defaultValue={z.matchVorschlagUserId ?? undefined}
                          options={kandidaten}
                          required
                        />
                      </div>
                      <SubmitButton className="h-11 px-4 text-sm">Bestätigen</SubmitButton>
                    </form>
                  )}
                  {/* Immer verfügbar, nicht nur als Fallback ohne
                      Kandidaten: die vorgeschlagenen Kandidaten oben können
                      allesamt nicht zutreffen — dann direkt aus der
                      Selbsteintragung heraus eine neue Person mit dieser
                      Rolle anlegen, statt den Umweg über
                      /admin/funktionstraeger zu erzwingen. */}
                  <details className="group mt-1.5">
                    <DisclosureSummary className="h-11 px-4 text-sm">
                      <span className="group-open:hidden">
                        Neue Person anlegen
                      </span>
                      <span className="hidden group-open:inline">
                        Schließen
                      </span>
                    </DisclosureSummary>
                    <form
                      action={zeitnehmerNeuAnlegenUndBestaetigen}
                      className="mt-2 flex flex-wrap items-center gap-2"
                    >
                      <input type="hidden" name="zuordnungId" value={z.id} />
                      <Input
                        name="email"
                        type="email"
                        placeholder="E-Mail (Platzhalter reicht)"
                        required
                        className="h-11 min-w-56 flex-1 px-3 text-base"
                      />
                      <SubmitButton className="h-11 px-4 text-sm" variant="outline">
                        Anlegen &amp; bestätigen
                      </SubmitButton>
                    </form>
                  </details>
                  {inaktivVorschlag && (
                    <form
                      action={zeitnehmerInaktiveRolleAktivierenUndZuordnen}
                      className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-dashed p-2"
                    >
                      <input type="hidden" name="zuordnungId" value={z.id} />
                      <input
                        type="hidden"
                        name="rolleId"
                        value={inaktivVorschlag.rolleId}
                      />
                      <p className="text-sm text-muted-foreground">
                        Ähnlich:{" "}
                        <span className="font-medium text-foreground">
                          {inaktivVorschlag.name ?? inaktivVorschlag.email}
                        </span>{" "}
                        — als {inaktivVorschlag.typ === "zeitnehmer" ? "Zeitnehmer" : "Sekretär"}{" "}
                        aktuell inaktiv.
                      </p>
                      <ConfirmSubmitButton className="h-11 px-4 text-sm"
                        confirmText={`${inaktivVorschlag.name ?? inaktivVorschlag.email} aktivieren und dieser Zuordnung zuordnen?`}
                        variant="outline"
                      >
                        Aktivieren &amp; zuordnen
                      </ConfirmSubmitButton>
                    </form>
                  )}
                </div>
              );
            })}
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
              className="text-sm text-muted-foreground underline"
            >
              {nurOffene ? "Alle anzeigen" : "Nur offene anzeigen"}
            </Link>
          </div>
          <CardDescription>
            ICS-Spiele, Freundschaftsspiele, Turnierspiele und Rundenspiele.
            Die Auswahl zeigt nur Personen, die zu diesem Zeitpunkt nicht
            bereits an einem anderen Termin eingeteilt sind.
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
            leerTextOhneFilter="Keine anstehenden Termine mit Zeitnehmer-/Sekretär-Bedarf."
            renderItem={(t) => {
              const typLabel =
                t.typ === "rundenspiel"
                  ? rundenspielTypLabel(t.pflichtspiel, t.freundschaftsTyp)
                  : (TYP_LABEL[t.typ] ?? t.typ);
              const bestehende = t.zuordnungen.filter((z) =>
                (ZEITNEHMER_ROLLEN as readonly string[]).includes(
                  z.funktionstraegerTyp
                )
              );
              // Je Rolle max. 1 Person (siehe ZEITNEHMER_ROLLE_MAX/
              // SEKRETAER_ROLLE_MAX in besetzung.ts) — ist eine Rolle für
              // diesen Termin schon besetzt, wird sie für ALLE Personen
              // ausgegraut angeboten, nicht nur für die bereits zugeordnete.
              // `ausgenommeneZuordnungId` blendet beim "Ersetzen" die eigene,
              // gleich zu löschende Zuordnung aus dieser Prüfung aus, sonst
              // ließe sich eine Rolle nicht durch eine andere Person ersetzen.
              // Bewusst NICHT herausgefiltert, sondern nur ausgegraut
              // (disabled): eine Rolle/Person kommentarlos aus der Liste
              // verschwinden zu lassen, sah eher wie ein Fehler aus als wie
              // eine bewusste Einschränkung — siehe auch
              // PersonSelectOption.disabled.
              function personOptionenFuer(ausgenommeneZuordnungId?: string) {
                const rolleBesetzt = (rolle: (typeof ZEITNEHMER_ROLLEN)[number]) =>
                  bestehende.some(
                    (z) =>
                      z.funktionstraegerTyp === rolle &&
                      z.id !== ausgenommeneZuordnungId
                  );
                return t.freiePersonen.flatMap((s) => {
                  const inaktiveRollen = inaktiveRollenProPerson.get(s.userId);
                  return ZEITNEHMER_ROLLEN.filter(
                    (rolle) => s.rollen.includes(rolle) || inaktiveRollen?.has(rolle)
                  ).map((rolle) => {
                    const rolleAktiv = s.rollen.includes(rolle);
                    const besetzt = rolleAktiv && rolleBesetzt(rolle);
                    return {
                      value: `${s.userId}|${rolle}`,
                      label: `${s.name ?? s.email} (${rolle === "zeitnehmer" ? "Zeitnehmer" : "Sekretär"})`,
                      disabled: !rolleAktiv || besetzt,
                      hinweis: !rolleAktiv
                        ? "Rolle deaktiviert"
                        : besetzt
                          ? "Rolle bereits besetzt"
                          : undefined,
                    };
                  });
                });
              }
              const personOptionen = personOptionenFuer();
              const auswaehlbareOptionen = personOptionen.filter(
                (o) => !o.disabled
              ).length;

              return (
                <div key={t.id} id={`termin-${t.id}`} className="scroll-mt-24 rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {formatDateTime(t.start)}
                    </span>
                    <Badge variant="outline">{typLabel}</Badge>
                    <Badge
                      variant={
                        t.besetzung.zeitnehmerSekretaerErfuellt
                          ? "secondary"
                          : "outline"
                      }
                    >
                      {t.besetzung.zeitnehmerSekretaerErfuellt
                        ? "Besetzung vollständig"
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
                  {t.handballNetZeitnehmer && (
                    <p className="mt-1 text-sm text-muted-foreground">
                      handball.net-Ansetzung: {t.handballNetZeitnehmer}
                    </p>
                  )}
                  <details className="group mt-1">
                    <DisclosureSummary className="h-11 px-4 text-sm">
                      <span className="group-open:hidden">
                        Bedarf: {t.zeitnehmerBedarf}
                        {t.zeitnehmerBedarfOverride != null && " (angepasst)"}
                      </span>
                      <span className="hidden group-open:inline">Schließen</span>
                    </DisclosureSummary>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <form
                        action={zeitnehmerBedarfUeberschreiben}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <input type="hidden" name="terminId" value={t.id} />
                        <Label
                          htmlFor={`bedarf-${t.id}`}
                          className="text-sm text-muted-foreground"
                        >
                          Bedarf für diesen Termin
                        </Label>
                        <Input
                          id={`bedarf-${t.id}`}
                          name="bedarf"
                          type="number"
                          min={0}
                          defaultValue={t.zeitnehmerBedarfOverride ?? ""}
                          placeholder="Standard"
                          className="h-11 w-24 px-3 text-base"
                        />
                        <SubmitButton className="h-11 px-4 text-sm" variant="outline">
                          Speichern
                        </SubmitButton>
                      </form>
                      {t.zeitnehmerBedarfOverride != null && (
                        <form action={zeitnehmerBedarfUeberschreiben}>
                          <input type="hidden" name="terminId" value={t.id} />
                          <SubmitButton className="h-11 px-4 text-sm" variant="ghost">
                            Zurücksetzen (Standard)
                          </SubmitButton>
                        </form>
                      )}
                    </div>
                  </details>
                  {bestehende.length > 0 && (
                    <ul className="mt-2 flex flex-col gap-1">
                      {bestehende.map((z) => {
                        // z.name ist bei "ohne Login"-Zuordnungen immer null
                        // — Fallback auf externerName, sonst würde der
                        // Abgleich für diese Personen immer als Abweichung
                        // gewertet, selbst wenn der Name passt.
                        const passt = t.handballNetZeitnehmer
                          ? angesetzteNamenPassenZu(
                              t.handballNetZeitnehmer,
                              z.name ?? z.externerName
                            )
                          : null;
                        // Eigene Optionsliste je zu ersetzender Zuordnung:
                        // deren eigene Rolle gilt hier NICHT als "bereits
                        // besetzt" (sie wird beim Ersetzen ja selbst
                        // gelöscht) — andere, tatsächlich noch belegte
                        // Rollen bleiben weiterhin ausgegraut.
                        const ersatzOptionen = personOptionenFuer(z.id);
                        const auswaehlbareErsatzOptionen = ersatzOptionen.filter(
                          (o) => !o.disabled
                        ).length;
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
                              genehmigen={abmeldungGenehmigen}
                              ablehnen={abmeldungAblehnen}
                            />
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                              {z.funktionstraegerTyp === "zeitnehmer"
                                ? "Zeitnehmer"
                                : "Sekretär"}
                              : {z.name ?? z.externerName ?? z.email}
                              {z.externerName && !z.email
                                ? " (ohne Login)"
                                : ""}
                              {passt === true && (
                                <Badge variant="secondary" className="ml-2">
                                  ✓ passt zu handball.net ({t.handballNetZeitnehmer})
                                </Badge>
                              )}
                              {passt === false && (
                                <Badge variant="warning" className="ml-2">
                                  ⚠ handball.net nennt {t.handballNetZeitnehmer}
                                </Badge>
                              )}
                            </span>
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                              {auswaehlbareErsatzOptionen > 0 && (
                                <details className="group">
                                  <DisclosureSummary className="h-11 px-4 text-sm">
                                    <span className="group-open:hidden">
                                      Ersetzen
                                    </span>
                                    <span className="hidden group-open:inline">
                                      Schließen
                                    </span>
                                  </DisclosureSummary>
                                  <form
                                    action={zeitnehmerZuordnen}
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
                                    <div className="w-full sm:w-auto sm:min-w-56">
                                      <PersonSelect
                                        name="personRolle"
                                        placeholder="Ersatz wählen…"
                                        options={ersatzOptionen}
                                        required
                                      />
                                    </div>
                                    <SubmitButton className="h-11 px-4 text-sm" variant="outline">
                                      Ersetzen
                                    </SubmitButton>
                                  </form>
                                </details>
                              )}
                              <form action={zeitnehmerZuordnungEntfernen}>
                                <input
                                  type="hidden"
                                  name="zuordnungId"
                                  value={z.id}
                                />
                                <ConfirmSubmitButton className="h-11 px-4 text-sm"
                                  confirmText={`${z.name ?? z.externerName ?? z.email} entfernen?`}
                                  variant="destructive"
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
                  {t.zeitnehmerBedarf > 0 && !t.besetzung.zeitnehmerSekretaerVoll && (
                    <div className="mt-2 flex flex-col gap-2">
                      {auswaehlbareOptionen === 0 && (
                        <p className="text-sm text-muted-foreground">
                          Keine Person zu diesem Zeitpunkt verfügbar.
                        </p>
                      )}
                      {auswaehlbareOptionen > 0 &&
                        (bestehende.length === 0 ? (
                          <form
                            action={zeitnehmerZuordnen}
                            className="flex flex-wrap items-center gap-2"
                          >
                            <input type="hidden" name="terminId" value={t.id} />
                            <div className="w-full sm:w-auto sm:min-w-56">
                              <PersonSelect
                                name="personRolle"
                                placeholder="Person wählen…"
                                options={personOptionen}
                                required
                              />
                            </div>
                            <SubmitButton className="h-11 px-4 text-sm">Zuordnen</SubmitButton>
                          </form>
                        ) : (
                          <details className="group">
                            <DisclosureSummary className="h-11 px-4 text-sm">
                              <span className="group-open:hidden">
                                Weitere Person hinzufügen
                              </span>
                              <span className="hidden group-open:inline">
                                Schließen
                              </span>
                            </DisclosureSummary>
                            <form
                              action={zeitnehmerZuordnen}
                              className="mt-2 flex flex-wrap items-center gap-2"
                            >
                              <input
                                type="hidden"
                                name="terminId"
                                value={t.id}
                              />
                              <div className="w-full sm:w-auto sm:min-w-56">
                                <PersonSelect
                                  name="personRolle"
                                  placeholder="Person wählen…"
                                  options={personOptionen}
                                  required
                                />
                              </div>
                              <SubmitButton className="h-11 px-4 text-sm">
                                Weitere zuordnen
                              </SubmitButton>
                            </form>
                          </details>
                        ))}
                      {/* Ohne Login immer anbieten, unabhängig von
                          personOptionen — siehe Pendant in
                          schiedsrichterwart/page.tsx. Standardmäßig
                          eingeklappt: nur ein Fallback. */}
                      <details className="group">
                        <DisclosureSummary className="h-11 px-4 text-sm">
                          <span className="group-open:hidden">
                            Ohne Login zuordnen (Fallback)
                          </span>
                          <span className="hidden group-open:inline">
                            Schließen
                          </span>
                        </DisclosureSummary>
                        <form
                          action={zeitnehmerOhneLoginZuordnen}
                          className="mt-2 flex flex-wrap items-center gap-2"
                        >
                          <input type="hidden" name="terminId" value={t.id} />
                          <Input
                            name="name"
                            placeholder="Name ohne Login (z.B. Gast-Zeitnehmer)"
                            required
                            className="h-11 min-w-56 flex-1 px-3 text-base"
                          />
                          <div className="w-44">
                            <LabeledSelect triggerClassName="h-11 text-base"
                              name="rolle"
                              placeholder="Rolle…"
                              options={ROLLE_OPTIONEN}
                              required
                            />
                          </div>
                          <SubmitButton className="h-11 px-4 text-sm" variant="ghost">
                            Zuordnen
                          </SubmitButton>
                        </form>
                      </details>
                    </div>
                  )}
                </div>
              );
            }}
          />
        </CardContent>
      </Card>

      <WartWeiteres offen={zeitnehmerListe.length === 0 || !verein?.zeitnehmerSelbstanmeldungToken} inhalt="Eintragungslink, Zeitnehmer/Sekretäre im Verein, Bedarf pro Mannschaft">
        <Card id="selbsteintragung" className="scroll-mt-6 border-primary/40 bg-primary/5">
          <CardHeader>
            <CardTitle className="text-base">Öffentliche Selbsteintragung</CardTitle>
            <CardDescription>
              Login-freier Link, über den sich Personen (z.B. Eltern eines
              Kaders) selbst als Zeitnehmer/Sekretär eintragen können —
              gefiltert nach Mannschaft. Es gibt nur EINE Eintragungsseite für
              alle Dienste: Ihr schaltet hier den Zeitnehmer-/Sekretär-Teil
              frei, der Ordnerwart den Ordner-/Kiosk-/Kassierer-Teil. Ältere
              Links funktionieren weiter. Namen werden dabei automatisch mit
              bereits angelegten Funktionsträgern abgeglichen; bei Unsicherheit
              landet der Eintrag unten zur Bestätigung.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {verein?.zeitnehmerSelbstanmeldungToken ? (
              <SelbsteintragungLink
                url={`${appUrl()}/eintragen/${verein.zeitnehmerSelbstanmeldungToken}`}
                teilText="Tragt euch hier für Dienste ein (Zeitnehmer/Sekretär):"
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                Noch nicht aktiviert.
              </p>
            )}
            <WeitereOptionen eingeklappt={!!verein?.zeitnehmerSelbstanmeldungToken}>
              <form action={zeitnehmerSelbstanmeldungLinkErneuern}>
                {/* Langer Label-Text ("Link neu generieren (alter Link wird
                    ungültig)") erzwang auf schmalen Bildschirmen (Button-
                    Basisklasse ist whitespace-nowrap) horizontales Scrollen
                    der ganzen Seite — die Warnung gehört ohnehin eher in eine
                    Rückfrage als ins Label, siehe Deaktivieren-Button unten. */}
                {verein?.zeitnehmerSelbstanmeldungToken ? (
                  <ConfirmSubmitButton className="h-11 px-4 text-sm"
                    confirmText="Neuen Link generieren? Der bisherige Link funktioniert danach nicht mehr."
                    variant="outline"
                  >
                    Link neu generieren
                  </ConfirmSubmitButton>
                ) : (
                  <SubmitButton className="h-11 px-4 text-sm" variant="outline">
                    Aktivieren
                  </SubmitButton>
                )}
              </form>
              {verein?.zeitnehmerSelbstanmeldungToken && (
                <form action={zeitnehmerSelbstanmeldungDeaktivieren}>
                  <ConfirmSubmitButton className="h-11 px-4 text-sm"
                    confirmText="Selbsteintragung deaktivieren? Der bisherige Link funktioniert danach nicht mehr."
                    variant="ghost"
                  >
                    Deaktivieren
                  </ConfirmSubmitButton>
                </form>
              )}
            </WeitereOptionen>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Zeitnehmer/Sekretäre im Verein
            </CardTitle>
            <CardDescription>
              Anzahl bereits absolvierter Einsätze (in beiden Rollen
              zusammen).
            </CardDescription>
          </CardHeader>
          <CardContent>
            {zeitnehmerListe.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Keine aktiven Zeitnehmer/Sekretäre im Verein.{" "}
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
                    <TableHead className="text-right">Einsätze</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {zeitnehmerListe.map((s) => (
                    <TableRow key={s.userId}>
                      <TableCell className="font-medium">
                        <ZeitnehmerEinsaetzeDialog
                          person={{ name: s.name, email: s.email }}
                          einsaetze={einsaetzeProPerson.get(s.userId) ?? []}
                        />
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {s.email}
                      </TableCell>
                      <TableCell className="text-right">
                        {s.anzahlEinsaetze}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {mannschaftenSortiert.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Bedarf pro Mannschaft</CardTitle>
              <CardDescription>
                Für Mannschaften, die grundsätzlich keinen eigenen Zeitnehmer/
                Sekretär brauchen (z.B. manche Jugend-Mannschaften), lässt sich
                der Bedarf hier komplett abschalten — wirkt auf alle Termine
                dieser Mannschaft, auch bereits bestehende offene. Ein für
                einen einzelnen Termin gesetzter Bedarf (siehe unten bei den
                Terminen) geht weiterhin vor.
              {" "}
                Dieselbe Einstellung wie die Mannschaftsauswahl unter Einstellungen → Dienste.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {mannschaftenSortiert.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-sm"
                >
                  <span>{m.altersklasse ? `${m.name} (${m.altersklasse})` : m.name}</span>
                  <form action={zeitnehmerMannschaftBedarfUmschalten}>
                    <input type="hidden" name="mannschaftId" value={m.id} />
                    <SubmitButton className="h-11 px-4 text-sm"
                      variant={m.zeitnehmerBedarfDeaktiviert ? "outline" : "secondary"}
                    >
                      Zeitnehmer/Sekretär {m.zeitnehmerBedarfDeaktiviert ? "deaktiviert" : "aktiv"}
                    </SubmitButton>
                  </form>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </WartWeiteres>
    </div>
  );
}
