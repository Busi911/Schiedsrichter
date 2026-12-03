import { eq } from "drizzle-orm";
import { Fragment } from "react";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { EINRICHTUNG_UEBERSPRUNGEN_COOKIE, sollEinrichtungsAssistentZeigen } from "@/lib/selbst-einrichtung";
import { requireAdmin } from "@/lib/session";
import { holeLigaErgebnisse } from "@/lib/liga-dashboard";
import { holeDesignNeu } from "@/lib/design";
import { NeuesDashboard } from "@/components/neues-dashboard";
import { begruessung } from "@/lib/neues-dashboard";
import { holeNeuesDashboardDaten } from "@/lib/neues-dashboard-daten";
import { formatTagKopf, SpielKarte } from "@/components/liga/liga-ui";
import { withTenant } from "@/db";
import { vereine } from "@/db/schema";
import { betaVorbei } from "@/lib/abrechnung";
import { CheckCircle2Icon, CircleIcon } from "lucide-react";
import { ersteSchritte, ersteSchritteOffen, ersteSchritteZaehlung } from "@/lib/erste-schritte";
import { holeErsteSchritteStand } from "@/lib/erste-schritte-daten";
import {
  formatMannschaft,
  holeLetzteErgebnisse,
  holeUnbesetzteTermine,
} from "@/lib/dashboard";
import {
  holeOffeneAbmeldeanfragen,
  type AbmeldeBereich,
  holeOffeneSelbsteintragungen,
} from "@/lib/offene-selbsteintragungen";
import {
  abmeldungAblehnen as ordnerAbmeldungAblehnen,
  abmeldungGenehmigen as ordnerAbmeldungGenehmigen,
  ordnerInaktiveRolleAktivierenUndZuordnen,
  ordnerNeuAnlegenUndBestaetigen,
  ordnerVorschlagBestaetigen,
} from "@/app/profil/ordnerwart/actions";
import {
  abmeldungAblehnen as zeitnehmerAbmeldungAblehnen,
  abmeldungGenehmigen as zeitnehmerAbmeldungGenehmigen,
  zeitnehmerInaktiveRolleAktivierenUndZuordnen,
  zeitnehmerNeuAnlegenUndBestaetigen,
  zeitnehmerVorschlagBestaetigen,
} from "@/app/profil/zeitnehmerwart/actions";
import {
  schiedsrichterAbmeldungAblehnen,
  schiedsrichterAbmeldungGenehmigen,
} from "@/app/profil/schiedsrichterwart/actions";
import { dienstAbmeldungAblehnen, dienstAbmeldungGenehmigen } from "@/app/profil/dienstwart/actions";
import { Badge } from "@/components/ui/badge";
import { DisclosureSummary } from "@/components/disclosure-summary";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import { Input } from "@/components/ui/input";
import { PersonSelect } from "@/components/person-select";
import { SubmitButton } from "@/components/submit-button";
import { UnbesetzteTermineTabelle } from "@/components/dashboard-tabellen";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatDatumZeit as formatDateTime,
  formatWochentagDatum,
  formatZeit,
  gruppiereNachTag,
} from "@/lib/format";
import { formatErgebnis, rundenspielTypLabel } from "@/lib/termin-label";

const TYP_LABEL: Record<string, string> = {
  spiel_ics: "Spiel (ICS)",
  testspiel: "Freundschaftsspiel",
  turnier: "Turnier",
  turnier_spiel: "Turnierspiel",
  auswaertsspiel: "Auswärtsspiel",
  rundenspiel: "Rundenspiel",
};

// Bei rundenspiel-Terminen ist beschreibung = [titel, kategorie, spielArt,
// zusatz].join(" · ") (siehe rundenspiel-import.ts) — titel (Heim –
// Auswärts) und kategorie zeigt die Mannschaft-Spalte hier schon per
// formatMannschaft an, daher als Untertitel nur den Rest (Spielart inkl.
// Spielnummer, plus Zusatz wie z.B. das nuLiga-Schiedsrichter-Kürzel), damit
// die Zeile nicht doppelt Mannschaft/Kategorie ausweist.
function kuerzeBeschreibung(t: {
  typ: string;
  beschreibung: string | null;
  kategorie: string | null;
}): string | null {
  if (t.typ !== "rundenspiel" || !t.beschreibung) return t.beschreibung;
  const rest = t.beschreibung
    .split(" · ")
    .slice(1)
    .filter((teil) => teil !== t.kategorie);
  return rest.length ? rest.join(" · ") : null;
}

// Entscheidung je Bereich über die Action der zuständigen Wart-Seite (Admins dürfen dort immer entscheiden).
const ABMELDUNG_GENEHMIGEN: Record<AbmeldeBereich, (formData: FormData) => Promise<void>> = {
  ordner: ordnerAbmeldungGenehmigen,
  zeitnehmer: zeitnehmerAbmeldungGenehmigen,
  schiedsrichter: schiedsrichterAbmeldungGenehmigen,
  eigener_dienst: dienstAbmeldungGenehmigen,
};
const ABMELDUNG_ABLEHNEN: Record<AbmeldeBereich, (formData: FormData) => Promise<void>> = {
  ordner: ordnerAbmeldungAblehnen,
  zeitnehmer: zeitnehmerAbmeldungAblehnen,
  schiedsrichter: schiedsrichterAbmeldungAblehnen,
  eigener_dienst: dienstAbmeldungAblehnen,
};

export default async function AdminDashboardPage() {
  const session = await requireAdmin();
  const vereinId = session.user.vereinId!;

  const verein = await withTenant(vereinId, (tx) =>
    tx.query.vereine.findFirst({ where: eq(vereine.id, vereinId) })
  );

  const designNeu = await holeDesignNeu(vereinId, session.user.id);

  const [unbesetzteTermine, letzteErgebnisse, ligaErgebnisse, offeneSelbsteintragungen, offeneAbmeldeanfragen, ersteSchritteStand] =
    await Promise.all([
      // Wie "Letzte Ergebnisse" auf 10 begrenzt — für die volle Liste gibt es
      // den Link "Alle Termine" unten.
      holeUnbesetzteTermine(vereinId, 10),
      holeLetzteErgebnisse(vereinId, 10),
      // Vollständiger: alle Mannschaften, auch Auswärtsspiele (öffentliche Liga-Daten).
      holeLigaErgebnisse(vereinId, 15),
      // Über die öffentliche Selbsteintragung erfasste Personen, die noch
      // keiner angelegten Person zugeordnet wurden — Ordner/Kioskdienst/
      // Kassierer UND Zeitnehmer/Sekretär zusammen, statt zwischen den beiden
      // Wart-Seiten wechseln zu müssen (siehe lib/offene-selbsteintragungen.ts).
      holeOffeneSelbsteintragungen(vereinId),
      // Personen, die sich selbst wieder abmelden wollten (siehe selbstAbmelden
      // in profil/actions.ts) — auch hier beide Wart-Bereiche zusammen, damit
      // der Admin es sieht, selbst ohne eigene Wart-Rolle.
      holeOffeneAbmeldeanfragen(vereinId),
      // Checkliste "Erste Schritte" (nur für Vereinsadmins, verschwindet, sobald alles eingerichtet ist).
      session.user.istAdmin ? holeErsteSchritteStand(vereinId) : null,
    ]);
  // Neuer Verein ohne angebundenen Spielplan: direkt in den Einrichtungs-Assistenten (einmal "Später" und er lässt in Ruhe).
  if (
    ersteSchritteStand &&
    sollEinrichtungsAssistentZeigen({
      spielplanAngebunden: ersteSchritteStand.spielplanAngebunden,
      uebersprungen: (await cookies()).has(EINRICHTUNG_UEBERSPRUNGEN_COOKIE),
      istDemo: !!verein?.istDemo,
      treuhand: !!session.user.treuhand,
      istAdmin: !!session.user.istAdmin,
    })
  ) {
    redirect("/admin/einrichtung");
  }
  const schritte = ersteSchritteStand ? ersteSchritte(ersteSchritteStand) : [];
  const zeigeErsteSchritte = ersteSchritteOffen(schritte);
  const zaehlung = ersteSchritteZaehlung(schritte);

  const unbesetzteTermineZeilen = unbesetzteTermine.map((t) => ({
    terminId: t.terminId,
    start: t.start,
    typLabel: t.typLabel,
    ort: t.ort,
    mannschaft: t.mannschaftLabel,
    schiriOffen: t.schiriOffen,
    zeitnehmerOffen: t.zeitnehmerOffen,
    helferdienstOffen: t.helferdienstOffen,
  }));

  // Rechnungsdaten-Hinweis: nach dem Beta-Ende (kostenpflichtig) prüfen, ob
  // Rechnungsadresse vorhanden ist — fehlt sie, im Dashboard auffordern.
  const rechnungsHinweis = (() => {
    if (!betaVorbei(new Date())) return null;
    if (!verein) return null;
    if (verein.tarif === "befreit") return null;
    const fehltEmail = !verein.rechnungEmail;
    const fehltAdresse = !verein.strasse || !verein.plz || !verein.ort;
    if (fehltEmail && fehltAdresse) return "Bitte tragt unter Einstellungen -> Vereinsdaten und Rechnung eine Rechnungsadresse und E-Mail-Adresse ein — ohne sie können wir keine Rechnung stellen.";
    if (fehltEmail) return "Bitte tragt unter Einstellungen -> Vereinsdaten und Rechnung eine E-Mail-Adresse für die Rechnung ein.";
    if (fehltAdresse) return "Bitte tragt unter Einstellungen -> Vereinsdaten und Rechnung eine Rechnungsadresse (Straße, PLZ, Ort) ein.";
    return null;
  })();

  // Neues App-Design (freiwillig, Profil → Darstellung): Dashboard oben, die bisherigen Karten bleiben darunter und sind über die Aufgaben erreichbar.
  const neuDaten = designNeu
    ? await holeNeuesDashboardDaten({
        vereinId,
        vereinsverwaltung: verein?.vereinsverwaltungAktiv ?? false,
        kannBearbeiten: !!session.user.istAdmin,
        abmeldeanfragen: offeneAbmeldeanfragen.length,
        selbsteintragungen: offeneSelbsteintragungen.length,
        ersteSchritte: zeigeErsteSchritte ? zaehlung : null,
        rechnungsdatenFehlen: !!rechnungsHinweis,
      })
    : null;

  return (
    <div className="flex flex-col gap-6">
      {neuDaten ? (
        <NeuesDashboard
          daten={neuDaten}
          gruss={begruessung(new Date(), session.user.name)}
          vereinName={verein?.name ?? "Verein"}
          rolle={session.user.istAdmin ? "Vereinsadmin" : "Vereinsadmin (nur lesend)"}
          vereinsverwaltung={verein?.vereinsverwaltungAktiv ?? false}
          vereinstermine={verein?.vereinstermineAktiv ?? false}
        />
      ) : (
        <div>
          <h1 className="font-heading text-2xl font-semibold">Übersicht</h1>
          <p className="text-sm text-muted-foreground">
            {verein?.name ?? "Verein"}
          </p>
        </div>
      )}
      {neuDaten && <h2 className="font-heading text-lg font-bold">Details</h2>}

      {rechnungsHinweis && (
        <Card id="rechnungsdaten" className="scroll-mt-20 border-amber-600/40">
          <CardContent className="flex flex-col gap-2 pt-4">
            <p className="text-sm font-medium">Rechnungsdaten fehlen</p>
            <p className="text-sm text-muted-foreground">{rechnungsHinweis}</p>
            <Link href="/admin/einstellungen#vereinsdaten" className="inline-flex min-h-11 items-center self-start rounded-lg border px-4 text-sm font-medium hover:bg-muted">
              Rechnungsdaten eintragen
            </Link>
          </CardContent>
        </Card>
      )}

      {zeigeErsteSchritte && (
        <Card id="erste-schritte" className="scroll-mt-20">
          <CardHeader>
            <CardTitle className="text-base">
              Erste Schritte ({zaehlung.erledigt} von {zaehlung.gesamt} erledigt)
            </CardTitle>
            <CardDescription>
              So ist euer Verein startklar. Die Liste verschwindet, sobald alles Nötige eingerichtet ist; mit „optional“ markierte Schritte brauchen nur manche Wege.{" "}
              <Link href="/hilfe#erste-schritte" className="font-medium underline">
                Ganze Anleitung lesen
              </Link>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="flex flex-col divide-y">
              {schritte.map((x) => (
                <li key={x.schluessel} className="flex gap-3 py-3 first:pt-0 last:pb-0">
                  {x.erledigt ? (
                    <CheckCircle2Icon className="mt-0.5 size-5 shrink-0 text-green-600" aria-label="erledigt" />
                  ) : (
                    <CircleIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-label="offen" />
                  )}
                  <div className="flex min-w-0 flex-col gap-1 text-sm">
                    <span className={x.erledigt ? "text-muted-foreground line-through" : "font-medium"}>
                      {x.titel}
                      {x.optional && !x.erledigt && <span className="ml-2 text-xs font-normal text-muted-foreground">(optional)</span>}
                    </span>
                    {!x.erledigt && (
                      <>
                        <span className="text-muted-foreground">{x.text}</span>
                        <span className="flex flex-wrap gap-x-4">
                          <Link href={x.href} className="inline-flex min-h-11 items-center font-medium underline">
                            Jetzt erledigen
                          </Link>
                          <Link href={`/hilfe#${x.hilfeAnker}`} className="inline-flex min-h-11 items-center text-muted-foreground underline">
                            Hilfe dazu
                          </Link>
                        </span>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}

      {offeneSelbsteintragungen.length > 0 && (
        <Card id="selbsteintragungen" className="scroll-mt-20">
          <CardHeader>
            <CardTitle className="text-base">
              Selbsteintragungen zum Bestätigen (
              {offeneSelbsteintragungen.length})
            </CardTitle>
            <CardDescription>
              Über die öffentlichen Selbsteintragungs-Links erfasst (Ordner/
              Kioskdienst/Kassierer sowie Zeitnehmer/Sekretär zusammen), noch
              keiner angelegten Person zugeordnet. Vorausgewählt ist der
              beste automatische Namens-Vorschlag, falls vorhanden — bei
              Bedarf vor dem Bestätigen korrigieren.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {offeneSelbsteintragungen.map((z) => (
              <div key={z.id} className="rounded-lg border p-3 text-sm">
                <p>
                  <span className="font-medium">{z.externerName}</span> als{" "}
                  {z.rolleLabel} · {formatDateTime(z.termin.start)}
                  {z.termin.beschreibung ? ` · ${z.termin.beschreibung}` : ""}
                </p>
                {session.user.istAdmin && (
                  <>
                    {z.kandidaten.length === 0 ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Keine passende Person im Verein angelegt.
                      </p>
                    ) : (
                      <form
                        action={
                          z.bereich === "ordner"
                            ? ordnerVorschlagBestaetigen
                            : zeitnehmerVorschlagBestaetigen
                        }
                        className="mt-2 flex flex-wrap items-center gap-2"
                      >
                        <input type="hidden" name="zuordnungId" value={z.id} />
                        <div className="min-w-56">
                          <PersonSelect
                            name="userId"
                            placeholder="Person wählen…"
                            defaultValue={z.matchVorschlagUserId ?? undefined}
                            options={z.kandidaten}
                            required
                          />
                        </div>
                        <SubmitButton size="sm">Bestätigen</SubmitButton>
                      </form>
                    )}
                    {/* Immer verfügbar, nicht nur als Fallback ohne
                        Kandidaten — die vorgeschlagenen Kandidaten oben
                        können allesamt nicht zutreffen (z.B. bei Vornamen
                        ohne erkennbaren Bezug zu bereits angelegten
                        Personen). Dieselben Actions wie auf den jeweiligen
                        Wart-Seiten (siehe ordnerNeuAnlegenUndBestaetigen/
                        zeitnehmerNeuAnlegenUndBestaetigen). */}
                    <details className="group mt-1.5">
                      <DisclosureSummary>
                        <span className="group-open:hidden">
                          Neue Person anlegen
                        </span>
                        <span className="hidden group-open:inline">
                          Schließen
                        </span>
                      </DisclosureSummary>
                      <form
                        action={
                          z.bereich === "ordner"
                            ? ordnerNeuAnlegenUndBestaetigen
                            : zeitnehmerNeuAnlegenUndBestaetigen
                        }
                        className="mt-2 flex flex-wrap items-center gap-2"
                      >
                        <input type="hidden" name="zuordnungId" value={z.id} />
                        <Input
                          name="email"
                          type="email"
                          placeholder="E-Mail (Platzhalter reicht)"
                          required
                          className="h-8 min-w-56 flex-1"
                        />
                        <SubmitButton size="xs" variant="outline">
                          Anlegen &amp; bestätigen
                        </SubmitButton>
                      </form>
                    </details>
                  </>
                )}
                {session.user.istAdmin && z.inaktivVorschlag && (
                  <form
                    action={z.bereich === "ordner" ? ordnerInaktiveRolleAktivierenUndZuordnen : zeitnehmerInaktiveRolleAktivierenUndZuordnen}
                    className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-dashed p-2"
                  >
                    <input type="hidden" name="zuordnungId" value={z.id} />
                    <input
                      type="hidden"
                      name="rolleId"
                      value={z.inaktivVorschlag.rolleId}
                    />
                    <p className="text-xs text-muted-foreground">
                      Ähnlich:{" "}
                      <span className="font-medium text-foreground">
                        {z.inaktivVorschlag.name ?? z.inaktivVorschlag.email}
                      </span>{" "}
                      — als {z.rolleLabel} aktuell inaktiv.
                    </p>
                    <ConfirmSubmitButton
                      confirmText={`${z.inaktivVorschlag.name ?? z.inaktivVorschlag.email} aktivieren und dieser Zuordnung zuordnen?`}
                      size="xs"
                      variant="outline"
                    >
                      Aktivieren &amp; zuordnen
                    </ConfirmSubmitButton>
                  </form>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {offeneAbmeldeanfragen.length > 0 && (
        <Card id="abmeldeanfragen" className="scroll-mt-20">
          <CardHeader>
            <CardTitle className="text-base">
              Abmeldeanfragen ({offeneAbmeldeanfragen.length})
            </CardTitle>
            <CardDescription>
              Diese Personen möchten sich wieder abmelden — die Zuordnung
              bleibt bestehen, bis zugestimmt oder abgelehnt wird.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {offeneAbmeldeanfragen.map((z) => (
              <div
                key={z.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
              >
                <p>
                  <span className="font-medium">{z.name}</span> als{" "}
                  {z.rolleLabel} · {formatDateTime(z.termin.start)}
                  {z.termin.beschreibung ? ` · ${z.termin.beschreibung}` : ""}
                </p>
                {session.user.istAdmin && (
                  <div className="flex gap-2">
                    <form
                      action={
                        ABMELDUNG_GENEHMIGEN[z.bereich]
                      }
                    >
                      <input type="hidden" name="zuordnungId" value={z.id} />
                      <SubmitButton size="sm">Bestätigen</SubmitButton>
                    </form>
                    <form
                      action={
                        ABMELDUNG_ABLEHNEN[z.bereich]
                      }
                    >
                      <input type="hidden" name="zuordnungId" value={z.id} />
                      <SubmitButton variant="outline" size="sm">
                        Ablehnen
                      </SubmitButton>
                    </form>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Unbesetzte Termine</CardTitle>
            <CardDescription>
              Nächste Termine, denen noch Schiedsrichter, Zeitnehmer/Sekretär
              oder Helfer (auch eigene Dienste) fehlen — der vollständige Kalender steht unter
              &bdquo;Kalender&ldquo; in der Navigation.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {unbesetzteTermineZeilen.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Alle anstehenden Termine sind vollständig besetzt.
              </p>
            ) : (
              <UnbesetzteTermineTabelle termine={unbesetzteTermineZeilen} />
            )}
            <Link
              href="/admin/kalender"
              className="mt-1 text-xs text-muted-foreground underline"
            >
              Alle Termine
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Letzte Ergebnisse</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {ligaErgebnisse && ligaErgebnisse.ergebnisse.length > 0 ? (
              <>
                {ligaErgebnisse.ergebnisse
                  .reduce<{ tag: string; eintraege: typeof ligaErgebnisse.ergebnisse }[]>((gruppen, e) => {
                    const letzte = gruppen[gruppen.length - 1];
                    if (letzte && letzte.tag === e.spiel.datum) letzte.eintraege.push(e);
                    else gruppen.push({ tag: e.spiel.datum, eintraege: [e] });
                    return gruppen;
                  }, [])
                  .map((g) => (
                    <div key={g.tag} className="flex flex-col gap-2">
                      <p className="mt-1 text-xs font-semibold">{formatTagKopf(g.tag)}</p>
                      {g.eintraege.map((e) => (
                        <SpielKarte
                          key={e.spiel.id}
                          spiel={e.spiel}
                          eigenTeamtable={e.eigenTeamtable}
                          teamLabel={e.teams.join(" · ")}
                          nurUhrzeit
                          mitAusgang
                        />
                      ))}
                    </div>
                  ))}
                <a
                  href={`/verein/${ligaErgebnisse.slug}`}
                  className="mt-1 text-xs text-muted-foreground underline"
                >
                  Alle Ergebnisse (öffentliche Vereinsseite)
                </a>
              </>
            ) : letzteErgebnisse.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Noch keine Ergebnisse erfasst.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Zeit</TableHead>
                    <TableHead>Typ</TableHead>
                    <TableHead>Mannschaft</TableHead>
                    <TableHead>Ergebnis</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {gruppiereNachTag(letzteErgebnisse).map((g) => (
                    <Fragment key={g.tag}>
                      <TableRow className="bg-muted/40 hover:bg-muted/40">
                        <TableCell colSpan={4} className="py-1.5 text-xs font-semibold">
                          {formatWochentagDatum(g.start)}
                        </TableCell>
                      </TableRow>
                      {g.eintraege.map((t) => (
                        <TableRow key={t.id}>
                          <TableCell className="font-medium">
                            {formatZeit(t.start)} Uhr
                            {kuerzeBeschreibung(t) && (
                              <span className="block text-xs font-normal text-muted-foreground">
                                {kuerzeBeschreibung(t)}
                              </span>
                            )}
                          </TableCell>
                          <TableCell>
                            <Badge variant="secondary">
                              {t.typ === "rundenspiel"
                                ? rundenspielTypLabel(t.pflichtspiel, t.freundschaftsTyp)
                                : (TYP_LABEL[t.typ] ?? t.typ)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {formatMannschaft(t) ?? "—"}
                          </TableCell>
                          <TableCell className="font-medium">
                            {formatErgebnis(t.ergebnisHeim, t.ergebnisAuswaerts)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
