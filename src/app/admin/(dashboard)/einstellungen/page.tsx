import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { holeProtokoll, istDauerhaft, supportFreigabeAktiv } from "@/lib/treuhand";
import Link from "next/link";
import { requireAdmin } from "@/lib/session";
import { withTenant } from "@/db";
import { adminDb } from "@/db/admin";
import { ligaGruppen, ligaMannschaften, ligaTeilnahmen, ligaVereine, ligaSyncLaeufe, ligaVereinLogos, ligaVereinZusatzquellen, mannschaften, stammdatenAenderungen, terminZuordnungen, vereine } from "@/db/schema";
import {
  diensteBroadcastSpeichern,
  trainingSichtbarkeitSpeichern,
  beitrittEinstellungenSpeichern,
  vereinstermineSpeichern,
  neuigkeitenSpeichern,
  neuigkeitenJetztAbrufen,
  logoEntfernen,
  mannschaftsnamenSpeichern,
  supportZugriffSetzen,
  logoHochladen,
  vereinsfarbeSpeichern,
  vereinsfarbeZuruecksetzen,
  oeffentlicheSeiteEntfernen,
  oeffentlicheSeiteSpeichern,
  zusatzquelleEntfernen,
  zusatzquelleHinzufuegen,
  spielplanBenachrichtigungSpeichern,
  eigeneHallenNamenSpeichern,
  vereinsdatenSpeichern,
} from "./actions";
import { ChevronDown } from "lucide-react";
import { DiensteEinstellungen, type FesterDienst } from "@/components/dienste-einstellungen";
import { ladeDienstArten } from "@/lib/eigene-dienste-daten";
import { sortiereMannschaften } from "@/lib/mannschaft-sortierung";
import { StammdatenAntrag } from "@/components/stammdaten-antrag";
import { istStammdatenGesperrt } from "@/lib/stammdaten-sperre";
import { parseHallenNamen } from "@/lib/hallenplan-abgleich";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { formatDatum } from "@/lib/format";
import { neuigkeitenZaehlen } from "@/lib/neuigkeiten-daten";
import { Label } from "@/components/ui/label";
import { HilfeHinweis } from "@/components/hilfe-hinweis";
import { Switch } from "@/components/ui/switch";
import { SubmitButton } from "@/components/submit-button";
import { EinstellungsBereich, Unterbereich } from "@/components/einstellungs-bereich";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import { VereinLoeschenDialog } from "@/components/verein-loeschen-dialog";
import { LigaAutoWeiter } from "@/components/liga-auto-weiter";
import { farbtonZuHex } from "@/lib/liga-farbe";
import { vereinsFarbton } from "@/lib/liga-pwa";
import { ABLAUF_NACH_BETA, PREIS_SPONSOR, KONTAKT_EMAIL } from "@/lib/beta-konditionen";

// Der erste Sync der öffentlichen Vereinsseite fragt nuLiga bewusst langsam
// ab (siehe lib/nuliga/client.ts) und braucht dafür mehr als das Standard-
// Zeitlimit einer Server Action.
export const maxDuration = 60;

const PROTOKOLL_LABEL: Record<string, string> = {
  vorbereitet: "Verein vorbereitet",
  einrichtung_gestartet: "Einrichtung durch den Systemadmin",
  uebergeben: "An den Vereinsadmin übergeben",
  support_freigegeben: "Support-Zugriff freigegeben",
  support_widerrufen: "Support-Zugriff widerrufen",
  support_zugriff: "Support-Zugriff genutzt",
};

const ZUSATZ_KATEGORIE_LABEL: Record<string, string> = {
  jugend_weiblich: "Weibliche Jugend",
  jugend_maennlich: "Männliche Jugend",
  damen: "Frauen",
  herren: "Männer",
  kinder: "Kinder",
};

export default async function EinstellungenPage({
  searchParams,
}: {
  searchParams: Promise<{
    nuligaNeu?: string;
    nuligaAktualisiert?: string;
    nuligaEntfernt?: string;
    nuligaFehler?: string;
    nuligaDiagnose?: string;
    ligaStatus?: string;
    ligaNeu?: string;
    ligaAnfragen?: string;
    ligaMeldungen?: string;
    ligaWeiter?: string;
    ligaRunde?: string;
    antrag?: string;
    neuigkeitenFehler?: string;
    neuigkeitenOk?: string;
    neuigkeitenGespeichert?: string;
  }>;
}) {
  const session = await requireAdmin();
  const vereinId = session.user.vereinId!;
  const nuligaErgebnis = await searchParams;

  const verein = await withTenant(vereinId, (tx) =>
    tx.query.vereine.findFirst({ where: eq(vereine.id, vereinId) })
  );

  const anzahlNeuigkeiten = verein?.neuigkeitenFeedUrl ? await neuigkeitenZaehlen(vereinId) : 0;

  const ligaVerein = await adminDb.query.ligaVereine.findFirst({
    where: eq(ligaVereine.vereinId, vereinId),
  });
  // Systemadmin im Treuhand-/Support-Kontext darf auch bei eingetragenen Diensten ändern.
  const gesperrt = !session.user.treuhand && !session.user.istSystemAdmin && (await istStammdatenGesperrt(vereinId));
  // Im Demo-Verein sind Abrufe bei nuLiga/handball.net gesperrt (verbieteImDemo): Felder und Buttons gar nicht erst anbieten.
  const demo = verein?.istDemo ?? false;
  const schreibgeschuetzt = gesperrt || demo;
  const antraege = gesperrt
    ? await adminDb
        .select({
          id: stammdatenAenderungen.id,
          feld: stammdatenAenderungen.feld,
          neuerWert: stammdatenAenderungen.neuerWert,
          status: stammdatenAenderungen.status,
          entscheidungNotiz: stammdatenAenderungen.entscheidungNotiz,
        })
        .from(stammdatenAenderungen)
        .where(eq(stammdatenAenderungen.vereinId, vereinId))
        .orderBy(desc(stammdatenAenderungen.erstelltAm))
        .limit(5)
    : [];

  const logo = ligaVerein
    ? await adminDb.query.ligaVereinLogos.findFirst({
        where: eq(ligaVereinLogos.ligaVereinId, ligaVerein.id),
        columns: { aktualisiertAm: true, farbton: true },
      })
    : null;
  // Wirksame Vereinsfarbe: eigene Wahl vor Logo-Farbe vor der aus dem Slug abgeleiteten Standardfarbe.
  const wirksamerFarbton = ligaVerein
    ? (ligaVerein.farbtonEigen ?? logo?.farbton ?? vereinsFarbton(ligaVerein.slug))
    : 0;

  const zusatzquellen = ligaVerein
    ? await adminDb.query.ligaVereinZusatzquellen.findMany({
        where: eq(ligaVereinZusatzquellen.ligaVereinId, ligaVerein.id),
        orderBy: [asc(ligaVereinZusatzquellen.erstelltAm)],
      })
    : [];

  // Letzte Sync-Läufe: bleiben sichtbar, auch wenn der Ergebnisbalken nach dem
  // Klick (URL-Parameter) nicht erscheint oder die Seite neu geladen wurde.
  const syncLaeufe = ligaVerein
    ? await adminDb.query.ligaSyncLaeufe.findMany({
        where: eq(ligaSyncLaeufe.ligaVereinId, ligaVerein.id),
        orderBy: [desc(ligaSyncLaeufe.gestartetAm)],
        limit: 4,
      })
    : [];

  const protokoll = await holeProtokoll(vereinId, 8);

  const [eigeneDienste, mannschaftsAuswahl, eigeneDiensteEingeteilt] = await withTenant(vereinId, async (tx) => {
    const arten = await ladeDienstArten(tx, vereinId, false);
    const liste = await tx
      .select({
        id: mannschaften.id,
        name: mannschaften.name,
        altersklasse: mannschaften.altersklasse,
        ligaMannschaftId: mannschaften.ligaMannschaftId,
        ordnerBedarfDeaktiviert: mannschaften.ordnerBedarfDeaktiviert,
        kioskdienstBedarfDeaktiviert: mannschaften.kioskdienstBedarfDeaktiviert,
        kassiererBedarfDeaktiviert: mannschaften.kassiererBedarfDeaktiviert,
        zeitnehmerBedarfDeaktiviert: mannschaften.zeitnehmerBedarfDeaktiviert,
      })
      .from(mannschaften)
      .where(eq(mannschaften.vereinId, vereinId));
    const zaehlung = arten.length
      ? await tx
          .select({ dienstArtId: terminZuordnungen.dienstArtId, anzahl: count() })
          .from(terminZuordnungen)
          .where(inArray(terminZuordnungen.dienstArtId, arten.map((a) => a.id)))
          .groupBy(terminZuordnungen.dienstArtId)
      : [];
    return [
      arten,
      sortiereMannschaften(liste),
      new Map(zaehlung.map((z) => [z.dienstArtId as string, Number(z.anzahl)])),
    ] as const;
  });
  // Mannschaften mit Altersklasse, sonst sind z.B. mehrere "1. Mannschaft" nicht unterscheidbar.
  const grundLabel = (m: { name: string; altersklasse: string | null }) => (m.altersklasse ? `${m.name} (${m.altersklasse})` : m.name);
  // Gleich lautende Mannschaften (z.B. zwei "HSG … (MJE)" aus nuLiga) bekommen die Staffel dazu, sonst sind sie nicht unterscheidbar.
  const doppelte = new Set(
    mannschaftsAuswahl.map(grundLabel).filter((l, i, alle) => alle.indexOf(l) !== i)
  );
  const staffelJeLigaMannschaft = new Map<string, string>();
  const zuKlaeren = mannschaftsAuswahl.filter((m) => doppelte.has(grundLabel(m)) && m.ligaMannschaftId).map((m) => m.ligaMannschaftId!);
  if (zuKlaeren.length) {
    const zeilen = await adminDb
      .select({ ligaMannschaftId: ligaTeilnahmen.mannschaftId, ligaName: ligaGruppen.ligaName })
      .from(ligaTeilnahmen)
      .innerJoin(ligaGruppen, eq(ligaGruppen.id, ligaTeilnahmen.gruppeId))
      .where(and(inArray(ligaTeilnahmen.mannschaftId, zuKlaeren), eq(ligaTeilnahmen.aktiv, true)));
    for (const z of zeilen) if (!staffelJeLigaMannschaft.has(z.ligaMannschaftId)) staffelJeLigaMannschaft.set(z.ligaMannschaftId, z.ligaName);
  }
  const mannschaftsOptionen = mannschaftsAuswahl.map((m) => {
    const staffel = m.ligaMannschaftId ? staffelJeLigaMannschaft.get(m.ligaMannschaftId) : undefined;
    return { id: m.id, label: doppelte.has(grundLabel(m)) && staffel ? `${grundLabel(m)} · ${staffel}` : grundLabel(m) };
  });
  const nurAktive = (feld: "ordnerBedarfDeaktiviert" | "kioskdienstBedarfDeaktiviert" | "kassiererBedarfDeaktiviert" | "zeitnehmerBedarfDeaktiviert") =>
    mannschaftsAuswahl.some((m) => m[feld]) ? mannschaftsAuswahl.filter((m) => !m[feld]).map((m) => m.id) : null;
  const festeDienste: FesterDienst[] = [
    { rolle: "ordner", name: "Ordner", bedarf: { heim: verein?.rundenspielOrdnerBedarf ?? 0, freundschaft: verein?.testspielOrdnerBedarf ?? 0, turnier: verein?.turnierOrdnerBedarf ?? 0 }, nurMannschaften: nurAktive("ordnerBedarfDeaktiviert") },
    { rolle: "kioskdienst", name: "Kioskdienst", bedarf: { heim: verein?.rundenspielKioskdienstBedarf ?? 0, freundschaft: verein?.testspielKioskdienstBedarf ?? 0, turnier: verein?.turnierKioskdienstBedarf ?? 0 }, nurMannschaften: nurAktive("kioskdienstBedarfDeaktiviert") },
    { rolle: "kassierer", name: "Kassierer", bedarf: { heim: verein?.rundenspielKassiererBedarf ?? 0, freundschaft: verein?.testspielKassiererBedarf ?? 0, turnier: verein?.turnierKassiererBedarf ?? 0 }, nurMannschaften: nurAktive("kassiererBedarfDeaktiviert") },
    { rolle: "zeitnehmer", name: "Zeitnehmer/Sekretär", bedarf: { heim: verein?.rundenspielZeitnehmerBedarf ?? 1, freundschaft: verein?.testspielZeitnehmerBedarf ?? 1, turnier: verein?.turnierZeitnehmerBedarf ?? 1 }, nurMannschaften: nurAktive("zeitnehmerBedarfDeaktiviert") },
  ];
  const supportAktiv = supportFreigabeAktiv(verein?.supportZugriffBis ?? null);

  const ligaMannschaftsListe = ligaVerein
    ? await adminDb.query.ligaMannschaften.findMany({
        where: and(eq(ligaMannschaften.ligaVereinId, ligaVerein.id), eq(ligaMannschaften.aktiv, true)),
        orderBy: [asc(ligaMannschaften.kategorie), asc(ligaMannschaften.altersklasse), asc(ligaMannschaften.nummer)],
      })
    : [];

  return (
    // Raster: mobil eine Spalte, ab lg zwei, ab 2xl drei Bereiche nebeneinander (Seitenbreite wie das Admin-Layout, max-w-screen-2xl).
    <div className="grid items-start gap-3 lg:grid-cols-2 2xl:grid-cols-3">
      <div className="col-span-full mb-2">
        <h1 className="font-heading text-2xl font-semibold">Einstellungen</h1>
      </div>

      {nuligaErgebnis.nuligaNeu !== undefined && (
        <Alert
          variant={nuligaErgebnis.nuligaFehler ? "destructive" : "default"}
          className="col-span-full max-w-2xl"
        >
          <AlertTitle>
            nuLiga-Sync: {nuligaErgebnis.nuligaNeu} neu,{" "}
            {nuligaErgebnis.nuligaAktualisiert ?? 0} aktualisiert,{" "}
            {nuligaErgebnis.nuligaEntfernt ?? 0} entfernt
          </AlertTitle>
          {(nuligaErgebnis.nuligaFehler || nuligaErgebnis.nuligaDiagnose) && (
            <AlertDescription>
              {nuligaErgebnis.nuligaFehler?.split(" | ").map((f) => (
                <p key={f}>{f}</p>
              ))}
              {nuligaErgebnis.nuligaDiagnose && (
                <p className="text-xs text-muted-foreground">
                  {nuligaErgebnis.nuligaDiagnose}
                </p>
              )}
            </AlertDescription>
          )}
        </Alert>
      )}

      {nuligaErgebnis.ligaStatus !== undefined && (
        <Alert
          variant={nuligaErgebnis.ligaStatus === "fehler" ? "destructive" : "default"}
          className="col-span-full max-w-2xl"
        >
          <AlertTitle>
            Öffentliche Vereinsseite: Synchronisation {nuligaErgebnis.ligaStatus} (
            {nuligaErgebnis.ligaNeu ?? 0} neu, {nuligaErgebnis.ligaAnfragen ?? 0} nuLiga-Abrufe)
          </AlertTitle>
          {nuligaErgebnis.ligaMeldungen && (
            <AlertDescription>
              {nuligaErgebnis.ligaMeldungen.split(" | ").map((m) => (
                <p key={m}>{m}</p>
              ))}
            </AlertDescription>
          )}
          {nuligaErgebnis.ligaWeiter === "1" && ligaVerein && session.user.istAdmin && (
            <LigaAutoWeiter
              aktion={oeffentlicheSeiteSpeichern}
              clubId={ligaVerein.nuligaClubId ?? ""}
              handballNetClubId={ligaVerein.handballNetClubId ?? ""}
              handballNetTeamIds={ligaVerein.handballNetTeamIds ?? ""}
              runde={Number(nuligaErgebnis.ligaRunde) || 1}
            />
          )}
        </Alert>
      )}

      <h2 className="col-span-full mt-2 text-sm font-medium text-muted-foreground">Erste Schritte</h2>
      <EinstellungsBereich id="oeffentliche-seite" breit titel="Öffentliche Vereinsseite" kurz="Ligadaten aus nuLiga und handball.net, Namen, Logo" beschreibung={<>Zeigt Mannschaften, Spielpläne, Ergebnisse und Tabellen eures Vereins
            aus nuLiga und handball.net auf einer öffentlichen Seite (ohne Login, für Suchmaschinen
            auffindbar). Es werden nur öffentliche Sportdaten übernommen — keine
            Personen.{" "}
            <Link href="/hilfe#oeffentliche-seite" className="font-medium underline">
              Anleitung: So richtet ihr die öffentliche Seite ein
            </Link></>} offen={!ligaVerein}>
          {ligaVerein && (
            <p className="text-sm">
              Eure Seite:{" "}
              <a href={`/verein/${ligaVerein.slug}`} className="underline">
                /verein/{ligaVerein.slug}
              </a>
              {ligaVerein.spieleSynchronisiertAm && (
                <span className="text-muted-foreground">
                  {" "}
                  · zuletzt aktualisiert{" "}
                  {ligaVerein.spieleSynchronisiertAm.toLocaleString("de-DE", {
                    timeZone: "Europe/Berlin",
                  })}
                </span>
              )}
            </p>
          )}
          {syncLaeufe.length > 0 && (
            <details className="rounded-lg border px-3 py-2 text-sm">
              <summary className="cursor-pointer font-medium">
                Letzte Synchronisationen
                <span className="font-normal text-muted-foreground">
                  {" "}
                  · zuletzt {syncLaeufe[0].status} (
                  {syncLaeufe[0].gestartetAm.toLocaleString("de-DE", {
                    timeZone: "Europe/Berlin",
                    dateStyle: "short",
                    timeStyle: "short",
                  })}
                  )
                </span>
              </summary>
              <ul className="mt-2 flex flex-col gap-2">
                {syncLaeufe.map((l) => (
                  <li key={l.id} className="flex flex-col gap-0.5 border-t pt-2 first:border-t-0 first:pt-0">
                    <span>
                      {l.gestartetAm.toLocaleString("de-DE", {
                        timeZone: "Europe/Berlin",
                        dateStyle: "short",
                        timeStyle: "medium",
                      })}{" "}
                      · {l.art} · <strong>{l.status}</strong> · {l.neu} neu, {l.aktualisiert} aktualisiert,{" "}
                      {l.anfragen} Abrufe
                    </span>
                    {l.meldungen.slice(0, 8).map((m, i) => (
                      <span key={i} className="text-xs text-muted-foreground">
                        {m}
                      </span>
                    ))}
                    {l.meldungen.length > 8 && (
                      <span className="text-xs text-muted-foreground">… und {l.meldungen.length - 8} weitere</span>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <Unterbereich titel="Quellen und Vereins-IDs" kurz="Vereins-IDs und Spielhallen — hier einrichten und aktualisieren" offen>
          {demo && (
            <p className="mb-3 rounded-md bg-muted/40 p-2 text-xs text-muted-foreground">
              Im Demo-Verein ist das Eintragen von Vereins-IDs gesperrt (es würde bei nuLiga/handball.net abgerufen). Im eigenen Verein funktioniert es.
            </p>
          )}
          <form action={oeffentlicheSeiteSpeichern} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="nuligaClubId">nuLiga-Vereins-ID</Label>
              <Input
                id="nuligaClubId"
                name="nuligaClubId"
                inputMode="numeric"
                placeholder="z.B. 69723"
                defaultValue={ligaVerein?.nuligaClubId ?? ""}
                disabled={!session.user.istAdmin}
                readOnly={schreibgeschuetzt}
                className={schreibgeschuetzt ? "bg-muted/50" : undefined}
              />
              <p className="text-xs text-muted-foreground">
                Die Zahl hinter <code>club=</code> in der Adresse eurer Vereinsseite auf nuLiga
                (z.B. <code>…clubTeams?club=69723</code>). Optional, wenn ihr nur handball.net nutzt.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="handballNetClubId">handball.net-Vereins-ID (DHB-Wettbewerbe)</Label>
              <Input
                id="handballNetClubId"
                name="handballNetClubId"
                placeholder="z.B. 0b8y490"
                defaultValue={ligaVerein?.handballNetClubId ?? ""}
                disabled={!session.user.istAdmin}
                readOnly={schreibgeschuetzt}
                className={schreibgeschuetzt ? "bg-muted/50" : undefined}
              />
              <p className="text-xs text-muted-foreground">
                Der Teil hinter <code>/club/</code> in der Adresse eures Vereins auf handball.net
                (z.B. <code>handball.net/club/0b8y490</code>). Mannschaften der 3. Liga,
                Jugendbundesliga u.ä. erscheinen dann zusammen mit den nuLiga-Mannschaften.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="handballNetTeamIds">handball.net-Team-IDs (optional)</Label>
              <Input
                id="handballNetTeamIds"
                name="handballNetTeamIds"
                placeholder="z.B. 69770, 69771"
                defaultValue={ligaVerein?.handballNetTeamIds ?? ""}
                disabled={!session.user.istAdmin}
                readOnly={schreibgeschuetzt}
                className={schreibgeschuetzt ? "bg-muted/50" : undefined}
              />
              <p className="text-xs text-muted-foreground">
                Nur nötig, falls die Mannschaften nicht automatisch gefunden werden — oder für eine
                Spielgemeinschaft, die bei handball.net unter einem Partnerverein läuft (z.B. eine
                Jugendspielgemeinschaft in der Jugendbundesliga): die Zahl hinter <code>/team/</code> in
                der Adresse der Mannschaft. Hier eingetragene Teams werden immer übernommen, auch wenn
                sie zu einem anderen Verein gehören.
              </p>
            </div>
            {session.user.istAdmin && !demo && (
              <SubmitButton size="sm" className="self-start" pendingText="Lädt von nuLiga/handball.net… (bis ca. 1 Minute)">
                {ligaVerein ? "Jetzt aktualisieren" : "Speichern & Seite erstellen"}
              </SubmitButton>
            )}
            <p className="rounded-md bg-muted/40 p-2 text-xs text-muted-foreground">
              Nach dem Speichern werden die Spiele sofort geladen, und eure Heimspiele (sobald unten „Eure
              Spielhallen“ eingetragen ist) stehen gleich im Kalender. Danach läuft alles automatisch: Spielplan
              und Ergebnisse tagsüber stündlich (nachts ruht die Aktualisierung), Verlegungen meist innerhalb von ein bis eineinhalb Stunden, die
              Schiedsrichter-Ansetzung etwa 30 bis 60 Minuten nach dem Eintrag durch den Verband. Ihr müsst
              nichts weiter tun.
            </p>
          </form>
          {session.user.istAdmin && (
            <div id="spielhallen" className="mt-4 flex scroll-mt-6 flex-col gap-2 border-t pt-4">
              <p className="text-sm font-medium">Eure Spielhallen</p>
            <form action={eigeneHallenNamenSpeichern} className="flex flex-col gap-3">
              <p className="text-xs text-muted-foreground">
                <strong className="text-foreground">Wichtig, sonst werden keine Heimspiele übernommen:</strong> Damit
                erkennen wir, welche Spiele in einer eurer Hallen stattfinden (nur für diese wird eine Einteilung
                angelegt) — unabhängig davon, ob die Spiele aus nuLiga oder handball.net kommen.
              </p>
              <textarea
                id="eigeneHallenNamen"
                name="eigeneHallenNamen"
                rows={Math.max(3, parseHallenNamen(verein?.eigeneHallenNamen).length + 1)}
                maxLength={500}
                aria-label="Namen eurer Spielhallen"
                placeholder={"z.B. Sporthalle Heuchelheim\nHalle am Seebach"}
                defaultValue={parseHallenNamen(verein?.eigeneHallenNamen).join("\n")}
                className="w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
              <p className="text-xs text-muted-foreground">
                Eine Halle pro Zeile, ein Teil des Namens reicht (Groß-/Kleinschreibung egal).
              </p>
              <SubmitButton size="sm" className="self-start" pendingText="Wird gespeichert…">
                Hallen speichern
              </SubmitButton>
            </form>
            </div>
          )}
          {gesperrt && session.user.istAdmin && <StammdatenAntrag antraege={antraege} antragOk={nuligaErgebnis.antrag === "ok"} />}
          </Unterbereich>
          {ligaVerein && (
            <Unterbereich
              titel="Weitere nuLiga-Vereine (z.B. Spielgemeinschaft)"
              kurz={zusatzquellen.length ? `${zusatzquellen.length} angebunden` : "Mannschaften aus einem Partnerverein übernehmen"}
            >
              <p className="text-xs text-muted-foreground">
                Läuft eine Mannschaft in nuLiga unter einem Partnerverein (z.B. eine Jugendspielgemeinschaft),
                tragt hier dessen Vereins-ID ein (nuLiga oder handball.net). Übernommen werden nur die Mannschaften, die zum
                Filter passen — der Rest des Partnervereins nicht.
              </p>
              {zusatzquellen.length > 0 && (
                <ul className="flex flex-col gap-2">
                  {zusatzquellen.map((z) => (
                    <li key={z.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                      <span>
                        <span className="font-medium">{z.bezeichnung || `Verein ${z.nuligaClubId ?? z.handballNetClubId}`}</span>{" "}
                        <span className="text-muted-foreground">
                          ({z.handballNetClubId ? "handball.net" : "nuLiga"}-ID {z.nuligaClubId ?? z.handballNetClubId}) ·{" "}
                          {[
                            ...z.kategorien
                              .split(",")
                              .filter(Boolean)
                              .map((k) => ZUSATZ_KATEGORIE_LABEL[k] ?? k),
                            z.nameEnthaelt ? `Name enthält „${z.nameEnthaelt}“` : null,
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </span>
                      </span>
                      {session.user.istAdmin && !gesperrt && (
                        <form action={zusatzquelleEntfernen}>
                          <input type="hidden" name="id" value={z.id} />
                          <ConfirmSubmitButton
                            variant="outline"
                            size="sm"
                            confirmText="Diesen Verein wirklich entfernen? Seine Mannschaften verschwinden von der öffentlichen Seite."
                          >
                            Entfernen
                          </ConfirmSubmitButton>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {gesperrt && (
                <p className="rounded-md bg-muted/40 p-2 text-xs text-muted-foreground">
                  Gesperrt, weil für Termine bereits Dienste eingetragen sind. Änderungen bitte oben unter „Quellen und Vereins-IDs“ beantragen.
                </p>
              )}
              {session.user.istAdmin && !gesperrt && !demo && (
                <form action={zusatzquelleHinzufuegen} className="flex flex-col gap-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="zusatzClubId">Vereins-ID des Partnervereins</Label>
                      <Input id="zusatzClubId" name="zusatzClubId" placeholder="nuLiga: 69692 · handball.net: 0b8y490" required />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="zusatzBezeichnung">Bezeichnung (optional)</Label>
                      <Input id="zusatzBezeichnung" name="zusatzBezeichnung" placeholder="z.B. wJSG Bieber/Heuchelheim" />
                    </div>
                  </div>
                  <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    <legend className="mb-1 text-sm">Quelle der ID</legend>
                    <label className="flex items-center gap-1.5">
                      <input type="radio" name="zusatzQuelle" value="nuliga" defaultChecked /> nuLiga (Landesverband)
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input type="radio" name="zusatzQuelle" value="handball_net" /> handball.net (z.B. Jugendbundesliga)
                    </label>
                  </fieldset>
                  <fieldset className="flex flex-col gap-1.5">
                    <legend className="text-sm">Nur diese Mannschaften übernehmen</legend>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                      {Object.entries(ZUSATZ_KATEGORIE_LABEL).map(([wert, label]) => (
                        <label key={wert} className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            name="zusatzKategorie"
                            value={wert}
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="zusatzNameEnthaelt">Name enthält (optional)</Label>
                    <Input id="zusatzNameEnthaelt" name="zusatzNameEnthaelt" placeholder="z.B. Heuchelheim" />
                    <p className="text-xs text-muted-foreground">
                      Es reicht ein Teil des Namens (Groß-/Kleinschreibung egal). Geprüft wird gegen den Namen
                      der Mannschaft in der Ligatabelle (dort steht z.B. „wJSG Bieber/Heuchelheim II“) sowie
                      gegen Mannschafts- und Liganame. So werden nur die Mannschaften der Spielgemeinschaft
                      übernommen, nicht weitere Mannschaften des Partnervereins.
                    </p>
                  </div>
                  <SubmitButton size="sm" className="self-start" pendingText="Lädt von nuLiga… (bis ca. 1 Minute)">
                    Hinzufügen &amp; laden
                  </SubmitButton>
                </form>
              )}
            </Unterbereich>
          )}
          {ligaVerein && (
            <Unterbereich titel="Logo" kurz={logo ? "Logo hinterlegt" : "Kein Logo"}>
              <div className="flex items-center gap-3">
                {logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`/verein/${ligaVerein.slug}/logo?v=${logo.aktualisiertAm.getTime()}`}
                    alt="Vereinslogo"
                    width={56}
                    height={56}
                    className="size-14 rounded-xl border bg-white object-contain p-1"
                  />
                ) : (
                  <div className="flex size-14 items-center justify-center rounded-xl border bg-muted text-xs text-muted-foreground">
                    Kein Logo
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  Das Logo erscheint im Kopf eurer öffentlichen Seite und als Icon der Web-App
                  (PNG, JPEG oder WebP, max. 5 MB, am besten quadratisch).
                </p>
              </div>
              {session.user.istAdmin && (
                <>
                  <form action={logoHochladen} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <Input name="logo" aria-label="Logo-Datei auswählen" type="file" accept="image/png,image/jpeg,image/webp" required />
                    <SubmitButton size="sm" pendingText="Lädt hoch…" className="self-start">
                      {logo ? "Logo ersetzen" : "Logo hochladen"}
                    </SubmitButton>
                  </form>
                  {logo && (
                    <form action={logoEntfernen}>
                      <ConfirmSubmitButton
                        variant="outline"
                        size="sm"
                        confirmText="Logo wirklich entfernen? Die Web-App zeigt dann wieder die Initialen."
                      >
                        Logo entfernen
                      </ConfirmSubmitButton>
                    </form>
                  )}
                </>
              )}
            </Unterbereich>
          )}
          {ligaVerein && (
            <Unterbereich
              titel="Farbe"
              kurz={ligaVerein.farbtonEigen !== null ? "Eigene Farbe" : logo?.farbton != null ? "Aus dem Logo" : "Standard"}
            >
              <p className="text-xs text-muted-foreground">
                Die Farbe eurer öffentlichen Seite und der Web-App (Kopfband, Buttons, Icon). Standard ist die Hauptfarbe des
                Logos; hier könnt ihr sie selbst festlegen. Gespeichert wird der Farbton, Helligkeit und Lesbarkeit regelt die
                Seite selbst (auch im Dunkelmodus).
              </p>
              {session.user.istAdmin && (
                <>
                  <form action={vereinsfarbeSpeichern} className="flex flex-wrap items-center gap-3">
                    <input
                      type="color"
                      name="farbe"
                      defaultValue={farbtonZuHex(wirksamerFarbton)}
                      aria-label="Vereinsfarbe"
                      className="h-10 w-16 cursor-pointer rounded-md border bg-background p-1"
                    />
                    <SubmitButton size="sm" pendingText="Speichert…">
                      Farbe speichern
                    </SubmitButton>
                  </form>
                  {ligaVerein.farbtonEigen !== null && (
                    <form action={vereinsfarbeZuruecksetzen}>
                      <SubmitButton variant="outline" size="sm" pendingText="Setzt zurück…">
                        Zurück zur Farbe aus dem Logo
                      </SubmitButton>
                    </form>
                  )}
                </>
              )}
            </Unterbereich>
          )}
          {ligaVerein && ligaMannschaftsListe.length > 0 && (
            <details className="group border-t pt-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
                <span>
                  <span className="block text-sm font-medium">Namen der Mannschaften</span>
                  <span className="block text-xs text-muted-foreground">
                    {ligaMannschaftsListe.length} Mannschaften · Anzeigenamen auf der öffentlichen Seite anpassen
                  </span>
                </span>
                <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
              </summary>
              <form action={mannschaftsnamenSpeichern} className="mt-3 flex flex-col gap-3">
              <p className="text-xs text-muted-foreground">
                Standard ist der Name aus der Quelle (nuLiga/handball.net). Hier könnt ihr ihn
                für die öffentliche Seite anpassen, z.B. „Männer II“ zu „Männer 1“. Leer lassen
                = Standardname. Die Adresse der Mannschaftsseite ändert sich dabei nicht.
              </p>
              {ligaMannschaftsListe.map((m) => (
                <div key={m.id} className="flex flex-col gap-1.5">
                  <Label htmlFor={`name_${m.id}`} className="text-xs font-normal text-muted-foreground">
                    Standard: {m.name}
                  </Label>
                  <Input
                    id={`name_${m.id}`}
                    name={`name_${m.id}`}
                    defaultValue={m.anzeigenameEigen ?? ""}
                    placeholder={m.name}
                    maxLength={60}
                    disabled={!session.user.istAdmin}
                  />
                </div>
              ))}
              {session.user.istAdmin && (
                <SubmitButton size="sm" className="self-start" pendingText="Wird gespeichert…">
                  Namen speichern
                </SubmitButton>
              )}
              </form>
            </details>
          )}
          {ligaVerein && session.user.istAdmin && !gesperrt && (
            <form action={oeffentlicheSeiteEntfernen}>
              <ConfirmSubmitButton
                variant="outline"
                size="sm"
                confirmText="Öffentliche Vereinsseite wirklich entfernen? Favoriten dazu gehen verloren."
              >
                Seite entfernen
              </ConfirmSubmitButton>
            </form>
          )}
        </EinstellungsBereich>

        <EinstellungsBereich
          id="dienste-bedarf"
          breit
          titel="Dienste"
          kurz={["Ordner", "Kioskdienst", "Kassierer", "Zeitnehmer/Sekretär", ...eigeneDienste.map((d) => d.name)].join(", ")}
          beschreibung={
            <>
              Alle Dienste an einer Stelle, jeder gleich eingestellt: wie viele Personen je Heimspiel, Auswärtsspiel, Freundschaftsspiel
              und Turnier gebraucht werden (0 = dort nicht) und für welche Mannschaften. Ist die Zahl erreicht, kann sich niemand mehr
              eintragen; je Termin passt der zuständige Wart sie bei Bedarf an. Ordner, Kioskdienst, Kassierer und Zeitnehmer/Sekretär
              sind fest eingebaut (mit Rolle und Wart-Seite); eigene Dienste wie Fahrer oder Kuchen legt ihr unten an, eingeteilt werden
              sie auf der Seite des Dienstwarts.{" "}
              <Link href="/hilfe#dienste-bedarf" className="font-medium underline">
                Hilfe dazu
              </Link>
            </>
          }
        >
          <DiensteEinstellungen
            feste={festeDienste}
            arten={eigeneDienste}
            mannschaften={mannschaftsOptionen}
            eingeteilt={eigeneDiensteEingeteilt}
            schreibzugriff={session.user.istAdmin}
          />
          <form action={diensteBroadcastSpeichern} className="mt-4 flex flex-col gap-3">
              <fieldset disabled={!session.user.istAdmin} className="contents">
                <div className="flex items-center justify-between gap-3 border-t pt-4">
                  <div>
                    <Label
                      htmlFor="offeneDiensteBroadcastAktiviert"
                      className="font-normal"
                    >
                      Bei unbesetztem Dienst (3 Tage vorher) alle
                      Rolleninhaber per Mail fragen
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Zusätzlich zur bestehenden Erinnerung an euch als
                      Admin — geht an ALLE aktiven Personen mit der
                      betroffenen Rolle (Ordner/Kioskdienst/Kassierer/
                      Zeitnehmer/Sekretär), nicht nur an bereits
                      Zugeordnete. Einzelne Personen können das für sich
                      selbst in ihren eigenen Benachrichtigungs-
                      Einstellungen wieder abschalten. Die Mail enthält den
                      öffentlichen Eintragungslink (ohne Login), sofern ihr
                      ihn bei den Warten aktiviert habt, sonst den Weg über
                      das Profil.
                    </p>
                  </div>
                  <Switch
                    key={String(verein?.offeneDiensteBroadcastAktiviert ?? false)}
                    id="offeneDiensteBroadcastAktiviert"
                    name="offeneDiensteBroadcastAktiviert"
                    defaultChecked={verein?.offeneDiensteBroadcastAktiviert ?? false}
                  />
                </div>
              </fieldset>
            {session.user.istAdmin && (
              <SubmitButton variant="outline" size="sm" className="self-start">
                Speichern
              </SubmitButton>
            )}
          </form>
        </EinstellungsBereich>

      <EinstellungsBereich
        id="training"
        titel="Training"
        kurz="Wer den Trainingsplan und Ausfälle in der App sieht"
        beschreibung={<>Fällt ein Training aus, melden Admins und Trainer das unter „Training“; alle Trainer bekommen dann eine Info-Mail, dass die Halle
          frei ist (jede Person kann das im Profil abschalten). Den Trainingsplan pflegt ihr unter{" "}
          <a href="/admin/trainingsplan" className="underline">Training</a>.</>}
      >
        <HilfeHinweis anker="training" />
        <form action={trainingSichtbarkeitSpeichern} className="mt-2 flex flex-col gap-3">
          <fieldset disabled={!session.user.istAdmin} className="contents">
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label htmlFor="trainingFuerAlleSichtbar" className="font-normal">
                  „Training“ für alle Personen im Verein anzeigen
                </Label>
                <p className="text-xs text-muted-foreground">
                  Aus: nur Admins und Trainer sehen den Punkt „Training“ (Trainings der nächsten zwei Wochen, ausgefallene Trainings, freie Hallenzeiten).
                  An: jede Person mit Login im Verein sieht ihn. Die öffentliche App steuert der Schalter darunter.
                </p>
              </div>
              <Switch
                key={String(verein?.trainingFuerAlleSichtbar ?? false)}
                id="trainingFuerAlleSichtbar"
                name="trainingFuerAlleSichtbar"
                defaultChecked={verein?.trainingFuerAlleSichtbar ?? false}
              />
            </div>
            <div className="flex items-center justify-between gap-3 border-t pt-3">
              <div>
                <Label htmlFor="trainingOeffentlich" className="font-normal">
                  „Training“ in der öffentlichen App zeigen
                </Label>
                <p className="text-xs text-muted-foreground">
                  {ligaVerein
                    ? "Aus (Standard): Die öffentliche Vereinsseite zeigt keine Trainingszeiten. An: Ein Reiter „Training“ zeigt Spielern, Eltern und Fans die Trainings der nächsten zwei Wochen mit Mannschaft, Uhrzeit und Ort; ausfallende Trainings sind durchgestrichen. Nie öffentlich: Grund des Ausfalls, Notizen, Buchungen frei gewordener Zeiten und Trainernamen."
                    : "Dafür braucht der Verein eine öffentliche Vereinsseite (Einstellungen → Öffentliche Vereinsseite)."}
                </p>
              </div>
              <Switch
                key={String(verein?.trainingOeffentlich ?? false)}
                id="trainingOeffentlich"
                name="trainingOeffentlich"
                defaultChecked={verein?.trainingOeffentlich ?? false}
                disabled={!ligaVerein}
              />
            </div>
          </fieldset>
          {session.user.istAdmin && (
            <SubmitButton variant="outline" size="sm" className="self-start">
              Speichern
            </SubmitButton>
          )}
        </form>
      </EinstellungsBereich>

      <EinstellungsBereich
        id="vereinstermine"
        titel="Vereinstermine"
        kurz="Sitzungen und andere Termine mit Zu- und Absage"
        beschreibung={<>Legt Sitzungen, Versammlungen oder Arbeitseinsätze an, bestimmt, wer sie sieht (alle, nur Admins oder eine Auswahl nach Rolle und Person),
          und bekommt Zu- und Absagen. Verwaltet werden sie unter{" "}
          <a href="/admin/vereinstermine" className="underline">Vereinstermine</a>. Auf der öffentlichen Vereinsseite erscheint nichts davon.</>}
      >
        <HilfeHinweis anker="vereinstermine" />
        <form action={vereinstermineSpeichern} className="mt-2 flex flex-col gap-3">
          <fieldset disabled={!session.user.istAdmin} className="contents">
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label htmlFor="vereinstermineAktiv" className="font-normal">
                  Vereinstermine verwenden
                </Label>
                <p className="text-xs text-muted-foreground">
                  Aus (Standard): keine Menüpunkte, Seiten und Mails dazu. Bereits angelegte Termine bleiben beim Ausschalten erhalten.
                </p>
              </div>
              <Switch
                key={String(verein?.vereinstermineAktiv ?? false)}
                id="vereinstermineAktiv"
                name="vereinstermineAktiv"
                defaultChecked={verein?.vereinstermineAktiv ?? false}
              />
            </div>
          </fieldset>
          {session.user.istAdmin && (
            <SubmitButton variant="outline" size="sm" className="self-start">
              Speichern
            </SubmitButton>
          )}
        </form>
      </EinstellungsBereich>

      <EinstellungsBereich
        id="neuigkeiten"
        titel="Neuigkeiten"
        kurz="Berichte von eurer Homepage in der App anzeigen (Feed abonnieren)"
        beschreibung={<>Habt ihr auf eurer Homepage einen Bereich mit Berichten (fast jede Homepage hat einen RSS-Feed), abonniert die App ihn: Titel, ein kurzer Auszug und der Link
          zum Bericht erscheinen als Bereich „Neuigkeiten“ in eurer öffentlichen App. Gelesen wird der Bericht auf eurer Homepage; ihr schreibt nichts doppelt.</>}
      >
        <HilfeHinweis anker="neuigkeiten" />
        {nuligaErgebnis.neuigkeitenFehler && (
          <p className="mt-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm">{nuligaErgebnis.neuigkeitenFehler}</p>
        )}
        {nuligaErgebnis.neuigkeitenOk !== undefined && (
          <p className="mt-2 rounded-md border border-green-600/40 bg-green-600/10 p-2 text-sm">
            Feed gelesen: {nuligaErgebnis.neuigkeitenOk} {nuligaErgebnis.neuigkeitenOk === "1" ? "Beitrag" : "Beiträge"}.
          </p>
        )}
        <form action={neuigkeitenSpeichern} className="mt-2 flex flex-col gap-3">
          <fieldset disabled={!session.user.istAdmin || demo} className="contents">
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label htmlFor="neuigkeitenAktiv" className="font-normal">
                  Neuigkeiten anzeigen
                </Label>
                <p className="text-xs text-muted-foreground">Aus (Standard): kein Bereich in der App, kein Abruf. Bereits geladene Beiträge bleiben beim Ausschalten erhalten.</p>
              </div>
              <Switch
                key={String(verein?.neuigkeitenAktiv ?? false)}
                id="neuigkeitenAktiv"
                name="neuigkeitenAktiv"
                defaultChecked={verein?.neuigkeitenAktiv ?? false}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="neuigkeitenFeedUrl">Adresse des Feeds (https)</Label>
              <Input
                id="neuigkeitenFeedUrl"
                name="neuigkeitenFeedUrl"
                type="url"
                inputMode="url"
                placeholder="https://www.euer-verein.de/feed"
                defaultValue={verein?.neuigkeitenFeedUrl ?? ""}
              />
              <p className="text-xs text-muted-foreground">
                Meist <code>/feed</code> oder <code>/rss</code> hinter der Adresse der Homepage (bei WordPress z.B. <code>https://www.euer-verein.de/feed</code>). Wird die Adresse
                geändert, ersetzen die neuen Beiträge die alten.
              </p>
            </div>
          </fieldset>
          {session.user.istAdmin && !demo && (
            <SubmitButton variant="outline" size="sm" className="self-start" pendingText="Speichert und liest den Feed…">
              Speichern und abrufen
            </SubmitButton>
          )}
        </form>
        {verein?.neuigkeitenFeedUrl && (
          <div className="mt-3 flex flex-col gap-2 border-t pt-3 text-xs text-muted-foreground">
            {verein.neuigkeitenFehler ? (
              <p className="text-destructive">Letzter Abruf fehlgeschlagen: {verein.neuigkeitenFehler}</p>
            ) : verein.neuigkeitenAbgerufenAm ? (
              <p>Zuletzt gelesen am {formatDatum(verein.neuigkeitenAbgerufenAm)}, {anzahlNeuigkeiten} {anzahlNeuigkeiten === 1 ? "Beitrag" : "Beiträge"} gespeichert.</p>
            ) : (
              <p>Noch nicht gelesen.</p>
            )}
            <p>Die App liest den Feed stündlich.</p>
            {session.user.istAdmin && !demo && verein.neuigkeitenAktiv && (
              <form action={neuigkeitenJetztAbrufen}>
                <SubmitButton variant="ghost" size="sm" pendingText="Liest…">
                  Jetzt abrufen
                </SubmitButton>
              </form>
            )}
          </div>
        )}
      </EinstellungsBereich>

      {verein?.vereinsverwaltungAktiv && (
        <EinstellungsBereich
          id="online-beitritt"
          titel="Online-Beitritt"
          kurz="Öffentliches Formular zum Mitglied werden"
          beschreibung={<>Interessierte beantragen über ein öffentliches Formular die Mitgliedschaft (ohne Login). Ihr nehmt den Antrag unter{" "}
            <a href="/admin/mitglieder#antraege" className="underline">Verein → Mitglieder</a> an oder lehnt ihn ab; erst mit der Annahme wird die Person Mitglied.</>}
        >
          <HilfeHinweis anker="online-beitritt" />
          <form action={beitrittEinstellungenSpeichern} className="mt-2 flex flex-col gap-3">
            <fieldset disabled={!session.user.istAdmin} className="contents">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <Label htmlFor="beitrittAktiv" className="font-normal">
                    Online-Beitritt einschalten
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Aus (Standard): die Seite ist nicht erreichbar. {ligaVerein ? "Der Link ist danach:" : "Voraussetzung ist die öffentliche Vereinsseite (siehe oben)."}{" "}
                    {ligaVerein && <code className="break-all">/verein/{ligaVerein.slug}/beitritt</code>}
                  </p>
                </div>
                <Switch key={String(verein?.beitrittAktiv ?? false)} id="beitrittAktiv" name="beitrittAktiv" defaultChecked={verein?.beitrittAktiv ?? false} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="satzungUrl">Link zur Satzung (freiwillig, https)</Label>
                <Input id="satzungUrl" name="satzungUrl" type="url" inputMode="url" maxLength={500} placeholder="https://…/satzung.pdf" defaultValue={verein?.satzungUrl ?? ""} />
                <p className="text-xs text-muted-foreground">
                  Mit Link fragt das Formular „Satzung gelesen und zugestimmt“ als Pflicht ab. Ohne Link entfällt diese Frage.
                </p>
              </div>
            </fieldset>
            {session.user.istAdmin && (
              <SubmitButton variant="outline" size="sm" className="self-start">
                Speichern
              </SubmitButton>
            )}
          </form>
        </EinstellungsBereich>
      )}

      <EinstellungsBereich id="vereinsdaten" titel="Vereinsdaten und Rechnung" kurz="Rechnungsadresse und E-Mail des Verantwortlichen" beschreibung={<>Adresse und E-Mail des Verantwortlichen bekommt die Rechnung
            (per E-Mail). Nirgends in der App öffentlich sichtbar.</>}>
          <div className="mb-4 rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
            <p className="mb-1 font-medium text-foreground">Ablauf nach dem Ende der Beta</p>
            <ul className="list-disc space-y-1 pl-5">
              {ABLAUF_NACH_BETA.map((punkt) => (
                <li key={punkt}>{punkt}</li>
              ))}
            </ul>
          </div>
          <form action={vereinsdatenSpeichern} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="strasse">Straße und Hausnummer</Label>
              <Input
                id="strasse"
                name="strasse"
                defaultValue={verein?.strasse ?? ""}
              />
            </div>
            <div className="flex gap-3">
              <div className="flex w-28 flex-col gap-2">
                <Label htmlFor="plz">PLZ</Label>
                <Input
                  id="plz"
                  name="plz"
                  inputMode="numeric"
                  defaultValue={verein?.plz ?? ""}
                />
              </div>
              <div className="flex flex-1 flex-col gap-2">
                <Label htmlFor="ort">Ort</Label>
                <Input id="ort" name="ort" defaultValue={verein?.ort ?? ""} />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="rechnungAnsprechpartner">Verantwortliche Person (für die Rechnung)</Label>
              <Input id="rechnungAnsprechpartner" name="rechnungAnsprechpartner" defaultValue={verein?.rechnungAnsprechpartner ?? ""} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="rechnungEmail">E-Mail des Verantwortlichen (Rechnung)</Label>
              <Input id="rechnungEmail" name="rechnungEmail" type="email" defaultValue={verein?.rechnungEmail ?? ""} />
            </div>
            <SubmitButton size="sm" className="self-start" pendingText="Wird gespeichert…">
              Speichern
            </SubmitButton>
          </form>
        </EinstellungsBereich>

      <EinstellungsBereich titel="Sponsor" kurz="Kosten von einem Sponsor übernehmen lassen" beschreibung={<>Ein Sponsor kann die technischen Kosten übernehmen — dafür erscheint beim Öffnen eurer
            Vereinsseite kurz sein Bild („Präsentiert von …“). Der Sponsor zahlt {PREIS_SPONSOR} € im Jahr für den
            Platz und zusätzlich den Jahrespreis des Vereins — ihr zahlt dann nichts. Der Sponsor wird
            vom HandballerPate-Team eingerichtet; sagt Bescheid, wenn ihr einen Sponsor habt.</>}>
        <p className="text-sm">
          {verein?.sponsorUebernimmt
            ? "Ein Sponsor übernimmt derzeit die Kosten für euren Verein."
            : "Aktuell ist kein Sponsor eingerichtet."}
        </p>
        <a
          href={`mailto:${KONTAKT_EMAIL}?subject=${encodeURIComponent("Sponsor für " + (verein?.name ?? "unseren Verein"))}`}
          className="inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-medium hover:bg-muted"
        >
          Sponsor anmelden
        </a>
      </EinstellungsBereich>

      <EinstellungsBereich titel="Weitere Einstellungen" kurz="Support-Zugriff, Benachrichtigungen, Rechtliches">
        <div className="flex flex-col gap-3">
      <EinstellungsBereich titel="Support-Zugriff" kurz="Freigabe für den Support (befristet oder dauerhaft), Protokoll" beschreibung={<>Standardmäßig kommt niemand vom HandballerPate-Support in euren Verein. Wenn ihr Hilfe
            braucht, könnt ihr den Zugriff ausdrücklich und befristet freigeben und jederzeit
            wieder widerrufen. Jeder Zugriff wird unten protokolliert.</>}>
          <p className="text-sm">
            {supportAktiv
              ? istDauerhaft(verein!.supportZugriffBis)
                ? "Dauerhaft freigegeben (bis ihr den Zugriff widerruft)."
                : `Freigegeben bis ${verein!.supportZugriffBis!.toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" })}.`
              : "Aktuell nicht freigegeben."}
          </p>
          {session.user.istAdmin && !session.user.treuhand && (
            <div className="flex flex-wrap gap-2">
              {[1, 3, 7].map((tage) => (
                <form key={tage} action={supportZugriffSetzen}>
                  <input type="hidden" name="tage" value={tage} />
                  <SubmitButton size="sm" variant="outline" pendingText="Wird gespeichert…">
                    {tage === 1 ? "1 Tag freigeben" : `${tage} Tage freigeben`}
                  </SubmitButton>
                </form>
              ))}
              <form action={supportZugriffSetzen}>
                <input type="hidden" name="tage" value="dauerhaft" />
                <ConfirmSubmitButton
                  size="sm"
                  variant="outline"
                  pendingText="Wird gespeichert…"
                  confirmText="Support-Zugriff dauerhaft freigeben? Der Support kann dann ohne weitere Rückfrage auf eure Vereinsdaten zugreifen, bis ihr ihn selbst widerruft. Jeder Zugriff wird protokolliert, und ihr könnt ihn hier jederzeit mit „Jetzt widerrufen“ beenden."
                >
                  Dauerhaft freigeben
                </ConfirmSubmitButton>
              </form>
              {supportAktiv && (
                <form action={supportZugriffSetzen}>
                  <input type="hidden" name="tage" value="widerrufen" />
                  <SubmitButton size="sm" variant="outline" pendingText="Wird widerrufen…">
                    Jetzt widerrufen
                  </SubmitButton>
                </form>
              )}
            </div>
          )}
          {protokoll.length > 0 && (
            <div className="flex flex-col gap-1 border-t pt-3">
              <h3 className="text-sm font-medium">Protokoll</h3>
              <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                {protokoll.map((p) => (
                  <li key={p.id}>
                    {p.zeitpunkt.toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" })}{" "}
                    · {PROTOKOLL_LABEL[p.aktion] ?? p.aktion}
                    {p.akteur ? ` (${p.akteur})` : ""}
                    {p.details ? ` · ${p.details}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </EinstellungsBereich>

        <EinstellungsBereich titel="Benachrichtigung bei Spielplan-Änderungen" kurz={verein?.rundenspielAenderungenBenachrichtigungAktiviert ? "An — Admins bekommen einmal am Tag eine Übersicht der Verlegungen und neuen Ergebnisse" : "Aus"} beschreibung={<>Wird ein Spiel verlegt oder trägt der Verband ein Ergebnis ein, bekommen die Admins auf Wunsch einmal am Tag um 20 Uhr eine Übersicht; Verlegungen auf einen Termin in den nächsten zwei Tagen (oder von einem solchen Termin weg) kommen sofort. Jeder Admin kann die Mail zusätzlich für sich im Profil unter Benachrichtigungen abschalten. Die eingetragenen Personen werden bei einer Verlegung immer benachrichtigt.</>}>
          <form action={spielplanBenachrichtigungSpeichern} className="flex flex-col gap-4">
            <fieldset disabled={!session.user.istAdmin} className="contents">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="rundenspielAenderungenBenachrichtigungAktiviert" className="font-normal">
                  Admin-Mail bei verlegten Spielen/neuen Ergebnissen
                </Label>
                <Switch
                  key={String(verein?.rundenspielAenderungenBenachrichtigungAktiviert ?? true)}
                  id="rundenspielAenderungenBenachrichtigungAktiviert"
                  name="rundenspielAenderungenBenachrichtigungAktiviert"
                  defaultChecked={verein?.rundenspielAenderungenBenachrichtigungAktiviert ?? true}
                />
              </div>
            </fieldset>
            {session.user.istAdmin && (
              <SubmitButton className="w-full" pendingText="Speichert…">
                Speichern
              </SubmitButton>
            )}
          </form>
        </EinstellungsBereich>

        <EinstellungsBereich titel="Rechtliches" kurz="AVV und Datenschutzerklärung">
            <Link href="/admin/avv" className="underline">
              Auftragsverarbeitungsvertrag (AVV) ansehen
            </Link>
            <Link href="/datenschutz" className="underline">
              Datenschutzerklärung
            </Link>
          </EinstellungsBereich>
        </div>
      </EinstellungsBereich>

      {session.user.istAdmin && verein && (
        <EinstellungsBereich titel="Gefahrenzone" kurz="Verein unwiderruflich löschen" beschreibung={<>Löscht den gesamten Verein samt aller Funktionsträger,
              Mannschaften, Termine und Historie — unwiderruflich.</>} gefahr>
            <VereinLoeschenDialog vereinsname={verein.name} />
          </EinstellungsBereich>
      )}
    </div>
  );
}
