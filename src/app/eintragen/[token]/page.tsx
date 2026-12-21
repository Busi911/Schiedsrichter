import { eq, or } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { adminDb } from "@/db/admin";
import { vereine } from "@/db/schema";
import { EintragungsWeg } from "@/components/eintragungs-weg";
import { KopfLogo } from "@/components/kopf-logo";
import { holeVereinsLogoInfo } from "@/lib/vereins-logo";
import { LinkSpinner } from "@/components/link-spinner";
import { TerminMehrfachAuswahl, type EintragbarerTermin } from "@/components/mehrfachauswahl";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ladeEintragungsTermine, rollenGruppenFuer } from "@/lib/eintragung-termine";
import { leerErklaerung, type LeerErklaerung } from "@/lib/eintragung-leer";
import { eintragenMehrfach, loginLinkAnfordern, mitfahren } from "./actions";
import { ladeMitfahrAngebote } from "@/lib/mitfahren";
import { Alert, AlertDescription } from "@/components/ui/alert";

// Token-Seite: nie in Suchmaschinen/KI-Antworten (zusätzlich zu robots.txt).
export const metadata: Metadata = { title: "Für Dienste eintragen", robots: { index: false, follow: false } };

// EINE öffentliche Eintragungsseite für alle Dienste (Zeitnehmer/Sekretär, Ordner, Kioskdienst, Kassierer). Was angeboten wird, schalten die
// Warte frei: Zeitnehmerwart bzw. Ordnerwart aktivieren je einen login-freien Link (Token am Verein). Kenntnis eines der Tokens ist die
// Berechtigung; angeboten werden die Gruppen, deren Token gerade aktiv ist. Die früheren Adressen /zeitnehmer-eintragen/… und
// /ordner-eintragen/… leiten mit demselben Token hierher um (bestehende Links bleiben gültig).
//
// Wird eine passende Session zu diesem Verein erkannt, entfällt die Namens-/E-Mail-Eingabe (die Aktion nimmt die Identität aus der Session).
export default async function EintragenPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ mannschaft?: string; mitgefahren?: string; mitfahrfehler?: string; termin?: string; dienst?: string }>;
}) {
  const { token } = await params;
  const { mannschaft: mannschaftFilter, mitgefahren, mitfahrfehler, termin: terminParam, dienst: dienstParam } = await searchParams;
  // Aus der Erinnerungsmail: ein bestimmter Termin (nur die Id-Form wird akzeptiert, alles andere ignoriert).
  const fokusTerminId = terminParam && /^[A-Za-z0-9-]{8,64}$/.test(terminParam) ? terminParam : undefined;
  const fokusDienst = dienstParam && /^[a-z_]{3,30}$/.test(dienstParam) ? dienstParam : undefined;
  const rueckPfad = `/eintragen/${token}${fokusTerminId ? `?termin=${fokusTerminId}${fokusDienst ? `&dienst=${fokusDienst}` : ""}` : ""}`;

  const verein = await adminDb.query.vereine.findFirst({
    where: or(
      eq(vereine.zeitnehmerSelbstanmeldungToken, token),
      eq(vereine.ordnerSelbstanmeldungToken, token),
      eq(vereine.diensteSelbstanmeldungToken, token),
    ),
  });
  if (!verein) notFound();

  const aktiv = {
    zeitnehmer: !!verein.zeitnehmerSelbstanmeldungToken,
    ordner: !!verein.ordnerSelbstanmeldungToken,
    eigene: !!verein.diensteSelbstanmeldungToken,
  };

  // Nur eine Session, die zu GENAU diesem Verein gehört, macht aus der Seite die "eingeloggt"-Ansicht (eine fremde bleibt anonym).
  const session = await auth();
  const eingeloggtePerson = session?.user?.vereinId === verein.id ? { name: session.user.name ?? session.user.email ?? "" } : null;

  const { alleMannschaften, termine, eigeneGruppen, anstehendeAnzahl } = await ladeEintragungsTermine(verein, aktiv);
  const rollenGruppen = rollenGruppenFuer(aktiv, eigeneGruppen);
  const vereinsLogo = await holeVereinsLogoInfo(verein.id);
  // Fahrgemeinschaft: freie Mitfahrplätze (nur bei aktivierten eigenen Diensten), siehe lib/mitfahren.ts.
  const mitfahrAngebote = aktiv.eigene
    ? (await ladeMitfahrAngebote(verein.id, !!eingeloggtePerson)).filter((a) => !mannschaftFilter || a.mannschaftId === mannschaftFilter)
    : [];

  // Nur Mannschaften als Filter anbieten, die auch mindestens einen eintragbaren Termin haben.
  const mannschaftenMitTerminen = new Set(termine.map((t) => t.mannschaftId).filter((id): id is string => !!id));
  const anzeigbareMannschaften = alleMannschaften.filter((m) => mannschaftenMitTerminen.has(m.id));
  const gefilterteTermine = mannschaftFilter ? termine.filter((t) => t.mannschaftId === mannschaftFilter) : termine;

  const eintragbareTermine: EintragbarerTermin[] = gefilterteTermine;
  const offeneAnzahl = gefilterteTermine.filter((t) => !t.vollstaendig).length;

  const loginKarte = (
    <Card className="border-primary/40 bg-primary/5">
      <CardContent>
        <form action={loginLinkAnfordern} className="flex flex-col gap-3">
          <input type="hidden" name="token" value={token} />
          {fokusTerminId && <input type="hidden" name="termin" value={fokusTerminId} />}
          {fokusTerminId && fokusDienst && <input type="hidden" name="dienst" value={fokusDienst} />}
          <p className="text-sm text-muted-foreground">
            Wir schicken dir einen Login-Link per E-Mail. Danach kommst du hierher zurück und trägst dich mit einem Tipp ein.
          </p>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="login-email" className="text-base">
              E-Mail-Adresse
            </Label>
            <Input
              id="login-email"
              name="email"
              type="email"
              required
              placeholder="name@verein.de"
              autoComplete="email"
              className="h-12 px-3"
            />
          </div>
          <SubmitButton className="h-12 text-base" pendingText="Wird gesendet…">
            Login-Link senden
          </SubmitButton>
          <Link
            href={`/login?redirect=${encodeURIComponent(rueckPfad)}`}
            className="inline-flex min-h-11 items-center justify-center text-base underline"
          >
            Lieber mit Passwort einloggen
          </Link>
        </form>
      </CardContent>
    </Card>
  );

  const fokusTermin = fokusTerminId ? termine.find((t) => t.id === fokusTerminId) : undefined;
  const fokusOffen = !!fokusTermin && fokusTermin.offeneRollen.length > 0;

  const termineBereich = (
    <>
      {fokusTerminId && (
        <Alert className={fokusOffen ? "border-primary/40 bg-primary/5" : undefined}>
          <AlertDescription className="text-base">
            {fokusOffen
              ? `Euer Termin ist unten schon angetippt: ${fokusTermin.zeit}. Zum Eintragen unten auf „Eintragen“ tippen.`
              : fokusTermin
                ? "Für diesen Termin hat sich inzwischen jemand eingetragen. Unten seht ihr die übrigen Termine."
                : "Dieser Termin ist nicht mehr offen (vorbei oder geändert). Unten seht ihr die aktuellen Termine."}
          </AlertDescription>
        </Alert>
      )}
      {gefilterteTermine.length > 0 && (
        <p className="text-base font-medium">
          {offeneAnzahl} von {gefilterteTermine.length} {gefilterteTermine.length === 1 ? "Termin" : "Terminen"} noch nicht vollständig
          besetzt
        </p>
      )}

      {anzeigbareMannschaften.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant={!mannschaftFilter ? "default" : "outline"}
            className="h-11 px-4 text-base"
            render={<Link href="?" />}
            nativeButton={false}
          >
            Alle
            <LinkSpinner />
          </Button>
          {anzeigbareMannschaften.map((m) => (
            <Button
              key={m.id}
              variant={mannschaftFilter === m.id ? "default" : "outline"}
              className="h-11 px-4 text-base"
              render={<Link href={`?mannschaft=${m.id}`} />}
              nativeButton={false}
            >
              {m.altersklasse ? `${m.name} (${m.altersklasse})` : m.name}
              <LinkSpinner />
            </Button>
          ))}
        </div>
      )}

      {gefilterteTermine.length === 0 ? (
        <LeereEintragung
          erklaerung={leerErklaerung({ anstehende: anstehendeAnzahl, mitBedarf: termine.length, gefiltert: !!mannschaftFilter })}
          zeigeAdminHinweis={!!eingeloggtePerson && !!session?.user?.istAdmin}
        />
      ) : (
        <TerminMehrfachAuswahl
          token={token}
          termine={eintragbareTermine}
          rollenGruppen={rollenGruppen}
          submitAction={eintragenMehrfach}
          fokusTerminId={fokusTerminId}
          fokusDienst={fokusDienst}
          eingeloggtAls={eingeloggtePerson?.name}
        />
      )}
    </>
  );

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-6 p-6">
      <div className="flex items-center gap-3">
        <KopfLogo logo={vereinsLogo} className="size-12" />
        <div>
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{verein.name}</p>
          <h1 className="font-heading text-2xl font-semibold">Für Dienste eintragen</h1>
        </div>
      </div>

      {eingeloggtePerson ? (
        <>
          <p className="text-base text-muted-foreground">
            Angemeldet als <strong>{eingeloggtePerson.name}</strong> — Termine antippen und eintragen, Name und E-Mail sind schon bekannt.
          </p>
          {termineBereich}
        </>
      ) : (
        <EintragungsWeg loginKarte={loginKarte}>{termineBereich}</EintragungsWeg>
      )}

      {(mitfahrAngebote.length > 0 || mitgefahren || mitfahrfehler) && (
        <section id="mitfahren" className="flex scroll-mt-6 flex-col gap-3">
          <p className="text-base font-semibold">Mitfahren</p>
          <p className="-mt-2 text-base text-muted-foreground">
            Ein Kind (oder dich selbst) bei einem Fahrer mit freiem Platz eintragen: Namen eingeben, „Mitfahren“ tippen. Der Fahrer sieht,
            wer mitfährt. Ändern oder absagen über den Fahrer oder den Dienstwart.
          </p>
          {mitgefahren && (
            <Alert>
              <AlertDescription>Dein Platz ist gebucht. Gute Fahrt!</AlertDescription>
            </Alert>
          )}
          {mitfahrfehler && (
            <Alert variant="destructive">
              <AlertDescription>Die Buchung ist fehlgeschlagen. Prüfe den Namen und die freien Plätze.</AlertDescription>
            </Alert>
          )}
          {mitfahrAngebote.length === 0 ? (
            <p className="text-base text-muted-foreground">Zurzeit sind keine Mitfahrplätze frei.</p>
          ) : (
            mitfahrAngebote.map((a) => (
              <Card key={a.terminId}>
                <CardContent className="flex flex-col gap-3">
                  <div>
                    <p className="text-base font-medium">{a.zeit}</p>
                    <p className="text-sm text-muted-foreground">
                      {[a.beschreibung, a.mannschaftLabel, a.ort].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  {a.fahrten.map((f) => (
                    <form key={f.zuordnungId} action={mitfahren} className="flex flex-col gap-2 border-t pt-3">
                      <input type="hidden" name="token" value={token} />
                      <input type="hidden" name="zuordnungId" value={f.zuordnungId} />
                      <p className="text-sm">
                        <span className="font-medium">{f.fahrer}</span> · {f.frei} {f.frei === 1 ? "Platz" : "Plätze"} frei
                        {f.hinweis ? ` · ${f.hinweis}` : ""}
                      </p>
                      <div className="flex gap-2">
                        <Input
                          name="name"
                          required
                          maxLength={60}
                          placeholder="Name des Mitfahrers"
                          aria-label={`Mitfahren bei ${f.fahrer}: Name`}
                          className="h-12 min-w-0 flex-1 px-3"
                        />
                        <SubmitButton className="h-12 px-4 text-base" pendingText="…">
                          Mitfahren
                        </SubmitButton>
                      </div>
                    </form>
                  ))}
                </CardContent>
              </Card>
            ))
          )}
        </section>
      )}

      <p className="text-center text-xs text-muted-foreground">Selbsteintragung — HandballerPate</p>
    </main>
  );
}

function LeereEintragung({ erklaerung, zeigeAdminHinweis }: { erklaerung: LeerErklaerung; zeigeAdminHinweis: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-base text-muted-foreground">{erklaerung.text}</p>
      {zeigeAdminHinweis && erklaerung.fuerAdmin && (
        <Alert>
          <AlertDescription>
            {erklaerung.fuerAdmin.text}{" "}
            <Link href={erklaerung.fuerAdmin.href} className="font-medium underline">
              {erklaerung.fuerAdmin.linkText}
            </Link>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
