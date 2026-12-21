import { TerminSchutz } from "@/components/termin-schutz";
import { and, eq, inArray, or } from "drizzle-orm";
import { AbmeldeanfragenKarte } from "@/components/abmeldeanfragen-karte";
import { holeOffeneAbmeldeanfragen } from "@/lib/offene-selbsteintragungen";
import { FahrtBearbeiten } from "@/components/fahrt-bearbeiten";
import { rolleFuerAnzeige } from "@/lib/eigene-dienste";
import { ladeDienstNamen } from "@/lib/eigene-dienste-daten";
import Link from "next/link";
import { CalendarIcon, LogOutIcon } from "lucide-react";
import { requireSession } from "@/lib/session";
import { withTenant } from "@/db";
import {
  dienstArten,
  fahrtMitfahrer,
  funktionstraegerRollen,
  schiedsrichterProfile,
  termine,
  terminZuordnungen,
  users,
  vereine,
} from "@/db/schema";
import { signOut } from "@/auth";
import {
  holeEigeneOffenenDienste,
  SELBST_ANMELDBARE_TYPEN,
} from "@/lib/eigene-offene-dienste";
import { mischeNachZeit, monatKey, monatsBereich, parseMonatParam } from "@/lib/kalender";
import { holeEigeneKalenderEintraege } from "@/lib/eigener-kalender";
import {
  emailAenderungAbbrechen,
  emailAendernAnfordern,
  kalenderLinkDeaktivieren,
  kalenderLinkErneuern,
  selbstAbmelden,
  selbstAnmelden,
  syncJetzt,
  updateBenachrichtigungen,
  updateIcsFeedUrl,
  updateStammdaten,
} from "./actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { KopfLogo } from "@/components/kopf-logo";
import { holeVereinsLogoInfo } from "@/lib/vereins-logo";
import { MonatsKalender } from "@/components/monats-kalender";
import { FeedbackDialog } from "@/components/feedback-dialog";
import { HilfeLink } from "@/components/hilfe-link";
import { VereinsterminOffenKarte } from "@/components/vereinstermine-offen-karte";
import { ProfilEinstellungenMenu } from "@/components/profil-einstellungen-menu";
import { SubmitButton } from "@/components/submit-button";
import { saisonLabel, saisonSortKey } from "@/lib/saison";
import { cn } from "@/lib/utils";
import { formatDatumZeit as formatDateTime } from "@/lib/format";
import { appUrl } from "@/lib/app-url";
import { kalenderArtenZusatz, parseKalenderArten } from "@/lib/kalender-arten";
import { holeKalenderErgaenzung } from "@/lib/kalender-ergaenzung";
import { KalenderFilter } from "@/components/kalender-filter";
import { adminHinweiseAbschaltbar } from "@/lib/abmelden";
import { holeDesignNeu } from "@/lib/design";
import { baueProfilHero, begruessung, type Aufgabe, type ProfilEinsatz } from "@/lib/neues-dashboard";
import { NeuesProfilStart, type Kachel } from "@/components/neues-dashboard";
import { darfTrainingSehen } from "@/lib/training-ausfall";
import { ClipboardListIcon, DumbbellIcon, FlagIcon, HandHelpingIcon, TruckIcon, WhistleIcon } from "lucide-react";

const TYP_LABEL: Record<string, string> = {
  schiedsrichter: "Schiedsrichter",
  zeitnehmer: "Zeitnehmer",
  sekretaer: "Sekretär",
  trainer: "Trainer",
  ordner: "Ordner",
  kioskdienst: "Kioskdienst",
  kassierer: "Kassierer",
  schiedsrichterwart: "Schiedsrichterwart",
  zeitnehmerwart: "Zeitnehmer-/Sekretärwart",
  ordnerwart: "Ordner-/Kioskdienst-/Kassiererwart",
  dienstwart: "Dienstwart (eigene Dienste)",
};

export default async function ProfilPage({
  searchParams,
}: {
  searchParams: Promise<{ schutz?: string; monat?: string; zeige?: string }>;
}) {
  const session = await requireSession();
  const vereinId = session.user.vereinId!;
  const userId = session.user.id;
  const { monat, zeige } = await searchParams;
  const arten = parseKalenderArten(zeige);
  const { jahr, monatNull } = parseMonatParam(monat);
  const { von, bis } = monatsBereich(jahr, monatNull);

  const [
    { eigeneStammdaten, rollen, profil, eigeneTermine, verein, meineTurniere, meineHelferdienste },
    eintraegeEigene,
    vereinsLogo,
    designNeu,
  ] = await Promise.all([
    withTenant(vereinId, async (tx) => {
      const verein = await tx.query.vereine.findFirst({
        where: eq(vereine.id, vereinId),
      });
      const eigeneStammdaten = await tx.query.users.findFirst({
        where: eq(users.id, userId),
        columns: {
          name: true,
          email: true,
          pendingEmail: true,
          telefonnummer: true,
          wochenDigestAktiviert: true,
          terminErinnerungAktiviert: true,
          offeneSchiedsrichterErinnerungAktiviert: true,
          offeneZeitnehmerErinnerungAktiviert: true,
          offeneDiensteBroadcastAktiviert: true,
          trainingAusfallHinweiseAktiviert: true,
          vereinsterminHinweiseAktiviert: true,
          adminHinweiseAktiviert: true,
          kalenderToken: true,
        },
      });
      const rollen = await tx.query.funktionstraegerRollen.findMany({
        where: eq(funktionstraegerRollen.userId, userId),
      });
      const profil = await tx.query.schiedsrichterProfile.findFirst({
        where: eq(schiedsrichterProfile.userId, userId),
      });

      // "Meine Termine" gilt für alle Funktionsträger-Rollen, nicht nur
      // Schiedsrichter: eigene termin_zuordnung-Einträge (Zeitnehmer/
      // Sekretär/Ordner/Kioskdienst/Kassierer) sowie — für Trainer — alle
      // Termine der eigenen Mannschaft, zusätzlich zu den ICS-Feed-Einsätzen
      // der Schiedsrichter.
      const mannschaftIds = rollen
        .filter((r) => r.typ === "trainer" && r.mannschaftId)
        .map((r) => r.mannschaftId!);
      const eigeneZuordnungen = await tx.query.terminZuordnungen.findMany({
        where: eq(terminZuordnungen.userId, userId),
      });
      // Eigene Dienste (Fahrer, Kuchen, ...) mit ihrem Namen statt des Typs anzeigen.
      const dienstNamen = await ladeDienstNamen(tx, vereinId);
      // Fahrgemeinschaft (lib/fahrgemeinschaft.ts): Dienste mit Plätzen je Auto und die Mitfahrer der eigenen Fahrten.
      const fahrgemeinschaftsDienste = new Set(
        (
          await tx
            .select({ id: dienstArten.id })
            .from(dienstArten)
            .where(and(eq(dienstArten.vereinId, vereinId), eq(dienstArten.fahrgemeinschaft, true)))
        ).map((d) => d.id)
      );
      const fahrtZuordnungIds = eigeneZuordnungen.filter((z) => z.dienstArtId && fahrgemeinschaftsDienste.has(z.dienstArtId)).map((z) => z.id);
      const meineMitfahrer = fahrtZuordnungIds.length
        ? await tx
            .select({ id: fahrtMitfahrer.id, zuordnungId: fahrtMitfahrer.zuordnungId, name: fahrtMitfahrer.name })
            .from(fahrtMitfahrer)
            .where(and(eq(fahrtMitfahrer.vereinId, vereinId), inArray(fahrtMitfahrer.zuordnungId, fahrtZuordnungIds)))
            .orderBy(fahrtMitfahrer.erstelltAm)
        : [];
      const zugeordneteTerminIds = eigeneZuordnungen.map((z) => z.terminId);

      const terminBedingungen = [eq(termine.icsSchiedsrichterId, userId)];
      if (zugeordneteTerminIds.length) {
        terminBedingungen.push(inArray(termine.id, zugeordneteTerminIds));
      }
      if (mannschaftIds.length) {
        terminBedingungen.push(inArray(termine.mannschaftId, mannschaftIds));
      }

      const eigeneTermineRoh = await tx.query.termine.findMany({
        where: and(eq(termine.vereinId, vereinId), or(...terminBedingungen)),
        orderBy: (t, { asc }) => [asc(t.start)],
      });
      const eigeneTermine = eigeneTermineRoh.map((t) => {
        const meineRollen = new Set<string>();
        if (t.icsSchiedsrichterId === userId) meineRollen.add("schiedsrichter");
        for (const z of eigeneZuordnungen) {
          if (z.terminId === t.id) meineRollen.add(rolleFuerAnzeige(z, dienstNamen));
        }
        if (t.mannschaftId && mannschaftIds.includes(t.mannschaftId)) {
          meineRollen.add("trainer");
        }
        // Eigene Einteilungen (auch aus Importen) mit Abmelde-Möglichkeit; nur bei Rollen mit Wart-Entscheidung.
        const meineZuordnungen = eigeneZuordnungen
          .filter((z) => z.terminId === t.id)
          .map((z) => ({ id: z.id, rolle: rolleFuerAnzeige(z, dienstNamen), abmeldungAngefragt: z.abmeldungAngefragtAm != null }));
        return { ...t, meineRollen: [...meineRollen], meineZuordnungen };
      });

      // Turniere, für die dieser Nutzer als Turnierverantwortlicher benannt
      // wurde (siehe turnierVerantwortlicherId in db/schema.ts) — bewusst
      // unabhängig von den obigen Funktionsträger-Rollen, da das eine
      // pro-Turnier vom Admin vergebene Zusatzberechtigung ist, keine feste
      // Rolle.
      const meineTurniere = await tx.query.termine.findMany({
        where: and(
          eq(termine.vereinId, vereinId),
          eq(termine.typ, "turnier"),
          eq(termine.turnierVerantwortlicherId, userId)
        ),
        orderBy: (t, { asc }) => [asc(t.start)],
      });

      return {
        eigeneStammdaten,
        rollen,
        profil,
        eigeneTermine,
        verein,
        meineTurniere,
        // Eigene Dienste (Fahrer, Kuchen, ...), für die diese Person eingeteilt ist — künftige, mit Abmelde-Möglichkeit.
        meineHelferdienste: eigeneZuordnungen
          .filter((z) => z.funktionstraegerTyp === "eigener_dienst")
          .flatMap((z) => {
            const t = eigeneTermineRoh.find((x) => x.id === z.terminId);
            if (!t || t.start < new Date()) return [];
            return [
              {
                zuordnungId: z.id,
                start: t.start,
                ort: t.ort,
                beschreibung: t.beschreibung,
                dienstName: rolleFuerAnzeige(z, dienstNamen),
                abmeldungAngefragt: !!z.abmeldungAngefragtAm,
                fahrt: fahrtZuordnungIds.includes(z.id)
                  ? {
                      plaetze: z.plaetze,
                      fahrtHinweis: z.fahrtHinweis,
                      mitfahrer: meineMitfahrer.filter((m) => m.zuordnungId === z.id).map((m) => ({ id: m.id, name: m.name })),
                    }
                  : null,
              },
            ];
          })
          .sort((a, b) => a.start.getTime() - b.start.getTime()),
      };
    }),
    holeEigeneKalenderEintraege(vereinId, userId, von, bis),
    holeVereinsLogoInfo(vereinId),
    holeDesignNeu(vereinId, userId),
  ]);

  // Gesamtkalender: eigene Einsätze, dazu (je nach Filter und Berechtigung) Trainings und Vereinstermine.
  const ergaenzung = await holeKalenderErgaenzung({
    vereinId,
    userId,
    istAdmin: session.user.istAdmin,
    istAdminLesend: !!session.user.istAdminLesend,
    von,
    bis,
    arten,
    ansicht: "profil",
  });
  const eintraegeProTag = mischeNachZeit(arten.has("spiele") ? eintraegeEigene : new Map(), ergaenzung.eintraege);

  const istSchiedsrichter = rollen.some(
    (r) => r.typ === "schiedsrichter" && r.aktiv
  );
  // Eigene Rolle, unabhängig von istSchiedsrichter/istAdmin — eine Person
  // kann gleichzeitig Schiedsrichter, Schiedsrichterwart und/oder
  // (System-)Admin sein (siehe src/lib/schiedsrichterwart.ts).
  const istSchiedsrichterwart = rollen.some(
    (r) => r.typ === "schiedsrichterwart" && r.aktiv
  );
  const istZeitnehmerwart = rollen.some(
    (r) => r.typ === "zeitnehmerwart" && r.aktiv
  );
  const istOrdnerwart = rollen.some(
    (r) => r.typ === "ordnerwart" && r.aktiv
  );
  const istDienstwart = rollen.some(
    (r) => r.typ === "dienstwart" && r.aktiv
  );
  // Offene Abmeldeanfragen, über die diese Person entscheidet (Admins: alle Bereiche, Warte: ihr Bereich) — oben im Profil.
  const meineAbmeldeanfragen =
    session.user.istAdmin || istSchiedsrichterwart || istZeitnehmerwart || istOrdnerwart || istDienstwart
      ? (await holeOffeneAbmeldeanfragen(vereinId)).filter(
          (a) =>
            session.user.istAdmin ||
            (a.bereich === "schiedsrichter" && istSchiedsrichterwart) ||
            (a.bereich === "zeitnehmer" && istZeitnehmerwart) ||
            (a.bereich === "ordner" && istOrdnerwart) ||
            (a.bereich === "eigener_dienst" && istDienstwart)
        )
      : [];
  // Letzter Admin mit den Admin-Hinweisen: der Schalter ist gesperrt (lib/admin-hinweise-regel.ts).
  const adminHinweiseGesperrt = !!session.user.istAdmin && !(await adminHinweiseAbschaltbar(session.user.id));
  const istTrainer = rollen.some((r) => r.typ === "trainer" && r.aktiv);
  const istDienstRolleninhaber = rollen.some(
    (r) =>
      r.aktiv &&
      ["ordner", "kioskdienst", "kassierer", "zeitnehmer", "sekretaer"].includes(r.typ)
  );
  const eigeneTypen = rollen
    .filter((r) => r.aktiv)
    .map((r) => r.typ)
    .filter((t): t is (typeof SELBST_ANMELDBARE_TYPEN)[number] =>
      (SELBST_ANMELDBARE_TYPEN as readonly string[]).includes(t)
    );
  const eigeneOffeneDienste = eigeneTypen.length
    ? await holeEigeneOffenenDienste(vereinId, userId, eigeneTypen)
    : [];

  // Neues App-Design (opt-in, /profil/darstellung): persönlicher Start mit "Dein nächster Einsatz", Aufgaben und Kacheln.
  let neuerStart: React.ReactNode = null;
  if (designNeu) {
    const jetztNeu = new Date();
    const einsaetze: ProfilEinsatz[] = eigeneTermine
      .filter((t) => t.meineRollen.length > 0)
      .map((t) => ({
        id: t.id,
        start: t.start,
        titel: t.beschreibung?.split(" · ")[0]?.trim() || null,
        ort: t.ort,
        rollen: t.meineRollen.map((r) => TYP_LABEL[r] ?? r),
      }));
    const aufgabenNeu: Aufgabe[] = [];
    if (eigeneOffeneDienste.length > 0) {
      aufgabenNeu.push({
        schluessel: "offene-dienste",
        anzahl: eigeneOffeneDienste.length,
        titel: eigeneOffeneDienste.length === 1 ? "Offener Dienst für dich" : "Offene Dienste für dich",
        hinweis: "du kannst dich eintragen",
        href: "#offene-dienste",
        aktion: "Ansehen",
        ton: "info",
      });
    }
    const kachelnNeu: Kachel[] = [{ href: "#kalender", label: "Kalender", hinweis: "Meine Einsätze und Termine", icon: CalendarIcon }];
    if (
      darfTrainingSehen({
        istAdmin: !!session.user.istAdmin,
        istAdminLesend: !!session.user.istAdminLesend,
        istTrainer,
        fuerAlleSichtbar: !!verein?.trainingFuerAlleSichtbar,
      })
    ) {
      kachelnNeu.push({ href: "/profil/training", label: "Training", hinweis: "Ausfälle und freie Zeiten", icon: DumbbellIcon });
    }
    if (verein?.vereinstermineAktiv) kachelnNeu.push({ href: "/profil/vereinstermine", label: "Vereinstermine", hinweis: "Zu- und Absagen", icon: FlagIcon });
    if (istSchiedsrichterwart) kachelnNeu.push({ href: "/profil/schiedsrichterwart", label: "Schiedsrichterwart", hinweis: "Schiris einteilen", icon: WhistleIcon });
    if (istZeitnehmerwart) kachelnNeu.push({ href: "/profil/zeitnehmerwart", label: "Zeitnehmerwart", hinweis: "Zeitnehmer einteilen", icon: ClipboardListIcon });
    if (istOrdnerwart) kachelnNeu.push({ href: "/profil/ordnerwart", label: "Ordnerwart", hinweis: "Helfer einteilen", icon: HandHelpingIcon });
    if (istDienstwart) kachelnNeu.push({ href: "/profil/dienstwart", label: "Dienstwart", hinweis: "Eigene Dienste", icon: TruckIcon });
    const rollenText = [...new Set(rollen.filter((r) => r.aktiv).map((r) => TYP_LABEL[r.typ] ?? r.typ))].join(", ");
    neuerStart = (
      <NeuesProfilStart
        gruss={begruessung(jetztNeu, eigeneStammdaten?.name ?? session.user.name)}
        vereinName={verein?.name ?? "Verein"}
        rolleText={rollenText || "Mitglied"}
        hero={baueProfilHero(einsaetze, jetztNeu)}
        aufgaben={aufgabenNeu}
        kacheln={kachelnNeu}
      />
    );
  }

  const kalenderAboLink = eigeneStammdaten?.kalenderToken
    ? `${appUrl()}/kalender/${eigeneStammdaten.kalenderToken}`
    : null;
  // webcal:// statt https:// — auf iPhone/iPad/Mac öffnet das Antippen
  // direkt den "Abonnement hinzufügen"-Dialog der Kalender-App, ohne den
  // Link manuell einfügen zu müssen. Nebeneffekt: vermeidet auch iOS'
  // "Unsichere Verbindung"-Warnung, die beim manuellen Einfügen eines
  // https-Links dort erscheint (Apples generischer Hinweis für externe
  // Feeds, kein echtes Zertifikatsproblem) — "Fortfahren" funktioniert zwar
  // ebenso, aber webcal:// ist der direktere Weg.
  const kalenderWebcalLink = eigeneStammdaten?.kalenderToken
    ? `webcal://${appUrl().replace(/^https?:\/\//, "")}/kalender/${eigeneStammdaten.kalenderToken}`
    : null;

  const einstellungen = (liste?: boolean) => (
            <ProfilEinstellungenMenu
              liste={liste}
              kalenderAboLink={kalenderAboLink}
              kalenderWebcalLink={kalenderWebcalLink}
              name={eigeneStammdaten?.name ?? ""}
              telefonnummer={eigeneStammdaten?.telefonnummer ?? null}
              email={eigeneStammdaten?.email ?? session.user.email ?? ""}
              pendingEmail={eigeneStammdaten?.pendingEmail ?? null}
              wochenDigestAktiviert={eigeneStammdaten?.wochenDigestAktiviert ?? true}
              terminErinnerungAktiviert={eigeneStammdaten?.terminErinnerungAktiviert ?? true}
              offeneSchiedsrichterErinnerungAktiviert={
                eigeneStammdaten?.offeneSchiedsrichterErinnerungAktiviert ?? true
              }
              offeneZeitnehmerErinnerungAktiviert={
                eigeneStammdaten?.offeneZeitnehmerErinnerungAktiviert ?? true
              }
              offeneDiensteBroadcastAktiviert={
                eigeneStammdaten?.offeneDiensteBroadcastAktiviert ?? true
              }
              trainingAusfallHinweiseAktiviert={eigeneStammdaten?.trainingAusfallHinweiseAktiviert ?? true}
              vereinsterminHinweiseAktiviert={eigeneStammdaten?.vereinsterminHinweiseAktiviert ?? true}
              adminHinweiseAktiviert={eigeneStammdaten?.adminHinweiseAktiviert ?? true}
              adminHinweiseGesperrt={adminHinweiseGesperrt}
              istVollerAdmin={!!session.user.istAdmin}
              vereinstermineAktiv={verein?.vereinstermineAktiv ?? false}
              istTrainer={istTrainer}
              istSchiedsrichterwart={istSchiedsrichterwart}
              istZeitnehmerwart={istZeitnehmerwart}
              istDienstRolleninhaber={istDienstRolleninhaber}
              istSchiedsrichter={istSchiedsrichter}
              icsFeedUrl={profil?.icsFeedUrl ?? null}
              letzterSyncAm={profil?.letzterSyncAm ?? null}
              letzterSyncStatus={profil?.letzterSyncStatus ?? null}
              saisonLabelText={saisonLabel(new Date())}
              kalenderLinkErneuern={kalenderLinkErneuern}
              kalenderLinkDeaktivieren={kalenderLinkDeaktivieren}
              updateStammdaten={updateStammdaten}
              emailAendernAnfordern={emailAendernAnfordern}
              emailAenderungAbbrechen={emailAenderungAbbrechen}
              updateBenachrichtigungen={updateBenachrichtigungen}
              updateIcsFeedUrl={updateIcsFeedUrl}
              syncJetzt={syncJetzt}
            />
  );

  return (
    <div className="min-h-screen">
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-screen-2xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex w-full items-center justify-between gap-3 md:w-auto md:justify-start">
           <div className="flex min-w-0 flex-1 items-center gap-3 md:flex-none">
            <KopfLogo logo={vereinsLogo} className="size-10" />
            <div className="min-w-0">
              <p className="font-heading text-lg leading-tight font-semibold break-words">
                {verein?.name ?? "Verein"}
              </p>
              <p className="text-xs text-muted-foreground">
                {session.user.name ?? session.user.email}
              </p>
            </div>
           </div>
            {/* Mobil: Admin/Wart-Bereiche, Hilfe und Logout stehen in der unteren Leiste ("Mehr"). */}
            <div className="md:hidden">
              <FeedbackDialog />
            </div>
          </div>
          {/* Auf Mobile wraps diese Zeile (bis zu 7 Buttons je nach Rollen)
              als eigene Zeile unter das Logo — links gepackt wirkte das mit
              viel Leerraum rechts unbalanciert (gleiches Muster wie im
              Admin-Header, siehe dort). Auf Desktop steht sie ohnehin am
              rechten Rand (justify-between am äußeren Header-Container). */}
          <div className="hidden flex-wrap items-center justify-center gap-2 md:flex md:justify-start">
            {(session.user.istAdmin || session.user.istAdminLesend) && (
              <Button
                variant="outline"
                size="sm"
                render={<Link href="/admin" />}
                nativeButton={false}
              >
                Zum Admin-Bereich
              </Button>
            )}
            {(istSchiedsrichterwart || session.user.istAdmin) && (
              <Button
                variant="outline"
                size="sm"
                render={<Link href="/profil/schiedsrichterwart" />}
                nativeButton={false}
              >
                Schiedsrichterwart
              </Button>
            )}
            {(istZeitnehmerwart || session.user.istAdmin) && (
              <Button
                variant="outline"
                size="sm"
                render={<Link href="/profil/zeitnehmerwart" />}
                nativeButton={false}
              >
                Zeitnehmerwart
              </Button>
            )}
            {(istOrdnerwart || session.user.istAdmin) && (
              <Button
                variant="outline"
                size="sm"
                render={<Link href="/profil/ordnerwart" />}
                nativeButton={false}
              >
                {TYP_LABEL.ordnerwart}
              </Button>
            )}
            {(istDienstwart || session.user.istAdmin) && (
              <Button
                variant="outline"
                size="sm"
                render={<Link href="/profil/dienstwart" />}
                nativeButton={false}
              >
                Dienstwart
              </Button>
            )}
            <div className="hidden md:block">
              {einstellungen()}
            </div>
            <HilfeLink />
            <FeedbackDialog />
            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/login" });
              }}
            >
              <SubmitButton
                variant="outline"
                size="icon-sm"
                aria-label="Logout"
                pendingText=""
              >
                <LogOutIcon />
              </SubmitButton>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-screen-2xl flex-col gap-6 p-6 pb-24 md:pb-6">
        {(await searchParams).schutz === "konflikt" && <p role="alert">Änderung nicht möglich. Prüfe, ob der Termin bereits existiert oder zugehörige Daten fehlen.</p>}
        <TerminSchutz privat />
        <AbmeldeanfragenKarte anfragen={meineAbmeldeanfragen} />
        {neuerStart}
        {verein?.vereinstermineAktiv && (
          <VereinsterminOffenKarte vereinId={vereinId} userId={userId} istAdmin={session.user.istAdmin || !!session.user.istAdminLesend} />
        )}
        <Card id="kalender" className="scroll-mt-4">
          <CardHeader>
            <CardTitle>Mein Kalender</CardTitle>
            <CardDescription>
              Alles, was für dich ansteht: Termine, bei denen du als Schiedsrichter, Zeitnehmer,
              Sekretär, Ordner, Kioskdienst, Kassierer, Trainer oder für einen
              eigenen Dienst des Vereins (z.B. Fahrer) eingeteilt bist, dazu Trainings
              und Vereinstermine, die du sehen darfst.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <KalenderFilter basisPfad="/profil" monat={monatKey(jahr, monatNull)} arten={arten} verfuegbar={ergaenzung.verfuegbar} />
            <MonatsKalender
              jahr={jahr}
              monatNull={monatNull}
              eintraegeProTag={eintraegeProTag}
              basisPfad="/profil"
              abfrageZusatz={kalenderArtenZusatz(arten)}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Meine Rollen</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {rollen.length > 0 ? (
              rollen.map((r) => (
                <Badge key={r.id} variant={r.aktiv ? "secondary" : "outline"}>
                  {TYP_LABEL[r.typ] ?? r.typ}
                  {!r.aktiv && " (inaktiv)"}
                </Badge>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">
                Noch keine Rolle zugewiesen.
              </p>
            )}
          </CardContent>
        </Card>

        {meineTurniere.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Meine Turniere</CardTitle>
              <CardDescription>
                Du wurdest als Turnierverantwortlicher benannt und kannst
                Spielplan und Ergebnisse pflegen.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {meineTurniere.map((t) => (
                <Link
                  key={t.id}
                  href={`/profil/turnier/${t.id}`}
                  className="rounded-lg border p-3 text-sm underline"
                >
                  {t.beschreibung ?? "Turnier"} · {formatDateTime(t.start)}
                  {t.ort ? ` · ${t.ort}` : ""}
                </Link>
              ))}
            </CardContent>
          </Card>
        )}

        {meineHelferdienste.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Meine Helferdienste</CardTitle>
              <CardDescription>
                Eigene Dienste eures Vereins, für die du eingeteilt bist. Kannst du doch nicht, frag hier die Abmeldung an; der
                Dienstwart bestätigt sie. Als Fahrer gibst du hier deine freien Plätze und den Treffpunkt an und siehst, wer mitfährt.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {meineHelferdienste.map((d) => (
                <div key={d.zuordnungId} className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
                  <p>
                    <span className="font-medium">{d.dienstName}</span> · {formatDateTime(d.start)}
                    {d.ort ? ` · ${d.ort}` : ""}
                    {d.beschreibung ? ` · ${d.beschreibung}` : ""}
                  </p>
                  {d.fahrt && (
                    <FahrtBearbeiten
                      zuordnungId={d.zuordnungId}
                      plaetze={d.fahrt.plaetze}
                      fahrtHinweis={d.fahrt.fahrtHinweis}
                      mitfahrer={d.fahrt.mitfahrer}
                    />
                  )}
                  <form action={selbstAbmelden}>
                    <input type="hidden" name="zuordnungId" value={d.zuordnungId} />
                    <SubmitButton variant="outline" size="sm">
                      {d.abmeldungAngefragt ? "Abmeldung angefragt — zurückziehen" : "Abmeldung anfragen"}
                    </SubmitButton>
                  </form>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {eigeneTypen.length > 0 && (
          <Card id="offene-dienste" className="scroll-mt-4">
            <CardHeader>
              <CardTitle>Offene Dienste</CardTitle>
              <CardDescription>
                Anstehende Termine mit noch freiem Platz für eine deiner
                Rollen — bereits vollständig besetzte Dienste werden hier
                nicht angezeigt.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {eigeneOffeneDienste.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  Aktuell keine offenen Dienste für deine Rollen.
                </p>
              )}
              {eigeneOffeneDienste.map((termin) => (
                <div key={termin.terminId} className="rounded-lg border p-3 text-sm">
                  <p>
                    {formatDateTime(termin.start)}
                    {termin.ort ? ` · ${termin.ort}` : ""}
                    {termin.beschreibung ? ` · ${termin.beschreibung}` : ""}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {termin.rollen.map((rolle) =>
                      rolle.zuordnungId ? (
                        <form key={rolle.typ} action={selbstAbmelden}>
                          <input
                            type="hidden"
                            name="zuordnungId"
                            value={rolle.zuordnungId}
                          />
                          <SubmitButton variant="outline" size="sm">
                            {rolle.abmeldungAngefragt
                              ? `${TYP_LABEL[rolle.typ]}: Abmeldung angefragt — zurückziehen`
                              : `${TYP_LABEL[rolle.typ]}: angemeldet — abmelden`}
                          </SubmitButton>
                        </form>
                      ) : (
                        <form key={rolle.typ} action={selbstAnmelden}>
                          <input
                            type="hidden"
                            name="terminId"
                            value={termin.terminId}
                          />
                          <input type="hidden" name="typ" value={rolle.typ} />
                          <SubmitButton size="sm">
                            Als {TYP_LABEL[rolle.typ]} anmelden
                            {rolle.anzahlHinweis ? ` (${rolle.anzahlHinweis})` : ""}
                          </SubmitButton>
                        </form>
                      )
                    )}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        <Card id="meine-termine" className="scroll-mt-4">
          <CardHeader>
            <CardTitle>Meine Termine</CardTitle>
            <CardDescription>
              Nach Saison gruppiert (Juli–Juni) — ein fortlaufender Verlauf
              über mehrere Spielzeiten.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {eigeneTermine.length === 0 && (
              <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed py-10 text-center">
                <div className="flex size-11 items-center justify-center rounded-full bg-primary/10">
                  <CalendarIcon className="size-5 text-primary" />
                </div>
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-medium">
                    Noch keine Termine in dieser Saison
                  </p>
                  <p className="max-w-xs text-sm text-muted-foreground">
                    Sobald du für ein Spiel als Schiedsrichter, Zeitnehmer
                    oder in einer anderen Rolle eingetragen bist, erscheint
                    es hier.
                  </p>
                </div>
              </div>
            )}
            {(() => {
              const jetzt = new Date();
              const aktuelleSaison = saisonSortKey(saisonLabel(jetzt));
              return Object.entries(
                eigeneTermine.reduce<Record<string, typeof eigeneTermine>>(
                  (gruppen, t) => {
                    const saison = saisonLabel(t.start);
                    (gruppen[saison] ??= []).push(t);
                    return gruppen;
                  },
                  {}
                )
              )
                .sort(([a], [b]) => saisonSortKey(b) - saisonSortKey(a))
                .map(([saison, termineDerSaison]) => (
                  // Abgeschlossene (vergangene) Saisons eingeklappt, damit
                  // die Liste über die Jahre nicht immer weiter aufläuft —
                  // die laufende (und eine theoretisch schon begonnene
                  // zukünftige) Saison bleibt offen.
                  <details
                    key={saison}
                    open={saisonSortKey(saison) >= aktuelleSaison}
                  >
                    <summary className="cursor-pointer list-none text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      Saison {saison}
                    </summary>
                    <div className="mt-2 flex flex-col gap-2">
                      {termineDerSaison.map((t) => (
                        <div
                          key={t.id}
                          className={cn(
                            "rounded-lg border p-3 text-sm",
                            // Bereits abgelaufene Termine ausgegraut, statt
                            // sie optisch gleichwertig zu den anstehenden
                            // darzustellen — auch innerhalb der laufenden
                            // Saison liegen ja meist schon einige zurück.
                            t.start < jetzt && "text-muted-foreground opacity-60"
                          )}
                        >
                          {formatDateTime(t.start)}
                          {t.ort ? ` · ${t.ort}` : ""}
                          {t.beschreibung ? ` · ${t.beschreibung}` : ""}
                          {t.meineRollen.length > 0 && (
                            <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
                              {t.meineRollen.map((r) => (
                                <Badge
                                  key={r}
                                  variant="outline"
                                  className="text-xs"
                                >
                                  {TYP_LABEL[r] ?? r}
                                </Badge>
                              ))}
                            </span>
                          )}
                          {t.start >= jetzt && t.meineZuordnungen.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {t.meineZuordnungen.map((z) => (
                                <form key={z.id} action={selbstAbmelden}>
                                  <input type="hidden" name="zuordnungId" value={z.id} />
                                  <SubmitButton variant="outline" size="sm">
                                    {z.abmeldungAngefragt
                                      ? `${TYP_LABEL[z.rolle] ?? z.rolle}: Abmeldung angefragt — zurückziehen`
                                      : `${TYP_LABEL[z.rolle] ?? z.rolle}: Abmeldung anfragen`}
                                  </SubmitButton>
                                </form>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </details>
                ));
            })()}
          </CardContent>
        </Card>
        <div className="md:hidden">
          {einstellungen(true)}
        </div>
      </main>
    </div>
  );
}
