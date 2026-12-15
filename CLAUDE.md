@AGENTS.md

## Doku und Hilfe IMMER mitziehen (Betreiber, 14.10.2026)

Jede Änderung an Verhalten, Oberfläche, Einstellungen, Rollen, Mails oder Datenmodell zieht im SELBEN PR die Doku nach:
`/hilfe` (bzw. `/app-hilfe` für öffentliche Seiten) inklusive Inhaltsverzeichnis/Anker und `HilfeHinweis`, diese CLAUDE.md, die README,
Texte und Verweise in der Oberfläche (Beschreibungen, Links auf Einstellungs-Anker, Leerzustände, Mails) und die Demo-Daten
(`lib/demo-daten.ts`), wenn die Funktion dort vorkommt. Gelernte Stolpersteine (Erkenntnisse) kommen kurz und dauerhaft in den passenden Abschnitt DIESER Datei (nur das Wichtigste, nichts doppelt, Veraltetes streichen), genau wie Hilfe und Demo.
Vor dem Commit nach alten Begriffen/Pfaden suchen (`grep` über `src`, README,
CLAUDE.md) und veraltete Stellen anpassen.

## E-Mail-Layout

Jede transaktionale Mail geht über `src/lib/email-layout.ts`
(`emailAlsText`/`emailAlsHtml`, Typ `EmailInhalt`) statt ein eigenes
HTML-Grundgerüst zu bauen — sonst driften Styling und Aufbau über die Zeit
auseinander (Inline-Styles + Tabellen-Layout, da die meisten Mail-Clients,
allen voran Outlook Desktop, `<style>`-Blöcke und Flexbox/Grid ignorieren).

Konvention für neue Mails: eine Funktion, die ein `EmailInhalt`-Objekt
zurückgibt (Inhalt EINMAL beschrieben, nicht in Text- und Html-Version
separat gepflegt), z.B.:

```ts
function xInhalt(...): EmailInhalt {
  return {
    vereinName, // weglassen bei Mails ohne Vereins-Kontext (z.B. Login-Link)
    ueberschrift: "...",
    zeilen: ["...", "..."],
    cta: { text: "...", url: "..." }, // optional
    kleingedrucktes: "...", // optional, unaufdringlicher Hinweis unten
  };
}
```

Beim Versenden dann `sendMail(to, subject, emailAlsText(inhalt), emailAlsHtml(inhalt))`.

`login-mail.ts` und `termin-mail.ts` sind ältere, noch bestehende
Text/Html-Funktionspaare, die intern auf `email-layout.ts` delegieren —
neue Mails brauchen kein eigenes Paar mehr, sondern nutzen das
`EmailInhalt`-Muster direkt.

## Sponsor je Verein (Sponsorenbild auf der öffentlichen Seite)

Ein Sponsor, der die technischen Kosten übernimmt, bekommt je Verein ein kurzes Bild beim Öffnen der
öffentlichen Seite ("Präsentiert von …", einmal pro Tag und Gerät, wegtippbar). Gepflegt NUR vom
Systemadmin unter `/system/sponsor` (Tabelle `verein_sponsor`: aktiv, Name, https-Link, Dauer 2–8 s,
gültig bis, Bild als kleines WebP (max. 640×480 px); nur `adminDb`, `app_user` hat keinen Zugriff). Wirksam nur, wenn
aktiv UND Bild vorhanden UND Zeitraum nicht abgelaufen (`sponsorWirksam`, `lib/sponsor.ts`). Bild über
`/verein/[slug]/sponsor` (404 solange nicht wirksam), Anzeige per `components/liga/sponsor-splash.tsx` im
Layout `verein/[slug]/layout.tsx`. Kein Tracking: "heute gezeigt" liegt nur in localStorage;
`?sponsor=zeigen` erzwingt die Anzeige (Vorschau). Kein SVG-Upload (XSS), Links nur https.
Datenschutzseite enthält dazu einen Abschnitt.

**Sponsor je Mannschaft (04.11.2026):** unabhängig davon pflegt der VEREIN selbst (Admin mit Schreibrecht, `/admin/mannschaften` → „Sponsoren der Mannschaften“, `components/mannschaft-sponsoren.tsx`, Actions `mannschaften/sponsor-actions.ts`) je Mannschaft einen Sponsor (Tabelle `mannschaft_sponsor`, Migration 0124, `verein_id` + RLS, im Mandantentrennungs-Test; Name, https-Link, „gültig bis“, Bild als WebP, aktiv). Hängt an der saisonübergreifenden `liga_mannschaft` (OHNE RLS): jede Action MUSS `mannschaftGehoertZumVerein` prüfen. Bild und Wirksamkeit wie beim Vereinssponsor (`verarbeiteSponsorBild`, `pruefeSponsorLink`, `sponsorWirksam` aus `lib/sponsor.ts`; kein SVG), Laden/Prüfen in `lib/mannschaft-sponsor.ts`. Anzeige NUR als kleine Zeile „Unterstützt von …“ im Mannschafts-Layout (`components/liga/mannschaft-sponsor.tsx`, Bild über `/verein/[slug]/[team]/sponsor`, 404 solange nicht wirksam), nie als Vollbild, kein Tracking; hat keinen Einfluss auf Abrechnung oder `verein_sponsor`. Im Demo gesperrt (`verbieteImDemo`). Hilfe `/hilfe#mannschafts-sponsor`.

## Neuigkeiten aus dem Feed der Vereinshomepage (Gerüst, 04.11.2026)

Der Verein ABONNIERT den RSS-/Atom-Feed seiner Homepage (Betreiber 04.11.2026: „abonnieren, nicht schreiben“); es gibt bewusst KEIN Schreiben in der App. Erst vom Verein EINZUSCHALTEN: `vereine.neuigkeiten_aktiv` + `neuigkeiten_feed_url` (+ `neuigkeiten_abgerufen_am`, `neuigkeiten_fehler`, Migration 0125, Default aus; Einstellungen → Neuigkeiten, Anker `#neuigkeiten`; im Demo gesperrt, `verbieteImDemo`). Aus oder ohne Adresse = Seite 404, kein Reiter, kein Abruf; gespeicherte Einträge bleiben. Tabelle `neuigkeit` (`verein_id` + RLS, im Mandantentrennungs-Test, unique je Verein + `guid`): NUR Titel, Auszug (reiner Text, 300 Zeichen), Link zum Original, Datum — KEINE Bilder, kein HTML, kein Volltext (die Berichte gehören dem Verein, die App verlinkt dorthin; „Weiterlesen auf <Host>“). Regeln rein in `lib/neuigkeiten.ts` (`pruefeFeedUrl`, `istOeffentlicheIp`, `parseFeed` für RSS 2.0/RDF/Atom ohne XML-Bibliothek, Entities werden nicht expandiert, `javascript:`-Links verworfen), Netzwerk in `lib/neuigkeiten-abruf.ts`, Abgleich in `lib/neuigkeiten-daten.ts` (`aktualisiereNeuigkeiten`: neue dazu, vorhandene aktualisiert, nicht mehr enthaltene weg — aber NUR bei lesbarem Feed mit Einträgen, ein Fehler löscht nie; neue Adresse ersetzt alles). **SSRF-Schutz (die Adresse kommt vom Verein):** nur https, kein IP-Literal/localhost/Intranet-Namen, jeder Host (auch nach Weiterleitungen, höchstens 3) muss zu ausschließlich öffentlichen IPs auflösen, 8 s Frist, 1,5 MB, Fehlertexte allgemein; Restrisiko DNS-Rebinding zwischen Auflösung und Verbindung. Abruf: Cron `/api/cron/neuigkeiten-feed` (stündlich :10, 5–21 Uhr UTC, höchstens 15 Vereine, am längsten nicht abgerufene zuerst, Frist 40 s) und „Speichern und abrufen“/„Jetzt abrufen“ in den Einstellungen. Öffentlich `/verein/[slug]/neuigkeiten` (Sitemap nur mit Schalter). **Untere Leiste der Fan-App:** höchstens FÜNF Plätze (`MAX_MOBIL` in `vereins-nav.tsx`); Zusatzbereiche (Training, Neuigkeiten) kommen dazu, bei mehr als fünf bleiben die vier festen und „Mehr“ (`/verein/[slug]/mehr`, listet die übrigen; 404 ohne Zusatzbereich), am Desktop stehen alle als Tabs. Neuer Zusatzbereich: in `BEREICHE`, Layout (`mitXyz`) und `mehr/page.tsx` eintragen. Nicht überwacht (`sync-ueberwachung`); Fehler zeigt nur die Einstellungsseite. Noch offen: Bilder, Teaser auf der Vereinsstartseite, Mannschaftszuordnung. Hilfe `#neuigkeiten`, App-Hilfe `#neuigkeiten`.

**Spieldetails und Heute (15.11.2026):** `SpielKarte` ist antippbar: ein Tipp (nicht auf einen Link/Knopf darin) öffnet über `components/liga/spiel-detail.tsx` ein Fenster mit Zeit, Teams, Ergebnis/Hinweis, Halle (+ „Route“ per Kartensuche, es ist keine Hallenadresse gespeichert) und Live-Ticker/Spielbericht; Inhalt serverseitig in `liga-ui.tsx` gebaut, NUR Felder, die schon auf der Karte stehen. Bewusst KEINE Schiedsrichter/Ansetzung darin: die stehen nie in `liga_*` (Personendaten, siehe oben). Spiele von heute (`tagKey`) haben Ring + Hintergrund, die Tagesüberschrift „Heute“ (auch in „Spiele“: „Heute · Datum“) ist farbig (`gefilterte-liste.tsx`). Ein kleiner Pfeil in der Kartenkopfzeile zeigt, dass die Karte antippbar ist; „Zur Mannschaft“ (`mannschaftPfad`, `mannschaftPfadFuer` in `lib/teilen.ts`) nur auf „Ergebnisse“/„Spiele“, nicht auf den Mannschaftsseiten; der Mannschafts-Badge entfällt, wenn er dem Teamnamen gleicht. Hilfe `/app-hilfe#spieldetails`. **Abgesagte Spiele (16.11.2026):** `SpielKarte` zeigt bei `status = abgesagt` einen Amber-Streifen („Heute abgesagt“ bzw. „Abgesagt“), durchgestrichene Zeit und 60 % Deckkraft (Heute: Amber statt Primärring); `sammleVereinsSpiele().heute` sortiert Abgesagte ans Ende; die Vereinsstartseite zeigt darüber „n Spiele heute abgesagt“. **Nicht angetreten (18.11.2026):** endgültig (steht in `ERGEBNIS_STATI`, bei den Ergebnissen, wird nicht nachgeholt); `SpielKarte` und Spieldetail zeigen darunter einen ruhigen Hinweis „wird nicht nachgeholt“ + „gewertet“ (Tore vorhanden) bzw. „Wertung durch den Verband“, bewusst ohne Streifen (App-Hilfe `#spielstatus`-Liste bei „Verlegt / Abgesagt“).
**Teilen-Button (04.11.2026, seit 15.11.2026 NICHT mehr auf „Ergebnisse“ und „Spiele“, Betreiber: der Link führt auf die Mannschaft, nicht auf das Spiel; nur noch auf den Mannschaftsseiten):** `components/liga/teilen-button.tsx` (Web Share API, sonst Zwischenablage) auf `SpielKarte`, NUR mit dem Prop `teilenPfad` (öffentliche Seiten; im Admin-Bereich fehlt er). Geteilt wird die Mannschaftsseite des Spiels (`teilenPfadFuer`, `lib/teilen.ts`; es gibt keine Seite je Spiel), immer ohne Abfrage-Parameter/Anker (`teilenAdresse`: kein Tracking, nie `?sponsor=zeigen`). Hilfe `/hilfe#spiele`, App-Hilfe `#teilen`.

## Abbestellbare Mails (Abmelde-Link)

Die optionalen Erinnerungs-/Übersichtsmails (Wochenübersicht, Terminerinnerung, offene
Schiedsrichter-/Zeitnehmer-Dienste, Dienste-Broadcast) enthalten einen persönlichen, signierten
Abmelde-Link (`lib/abmelden.ts`: HMAC über `AUTH_SECRET`, gilt nur für Person + Mailart) und den
Header `List-Unsubscribe` + `List-Unsubscribe-Post` (RFC 8058, Ein-Klick über
`/api/abmelden/[token]`; Gmail/Outlook zeigen "Abbestellen"). Der sichtbare Link führt auf
`/abmelden/[token]` (öffentlich, ändert erst nach Klick/POST — Mail-Scanner rufen Links vorab ab) und
schaltet denselben persönlichen Schalter aus wie Profil → Benachrichtigungen. Neue abbestellbare Mail:
Art in `ABMELDE_ARTEN` + `FELD` ergänzen, `abmelden: abmeldeInfo(userId, art)` in den `EmailInhalt` und
`{ abmeldeUrl }` als 5. Argument an `sendMail`. Login-Link, Verlegungen an eingetragene Personen, Zahlungs- und System-Mails sind bewusst
NICHT abbestellbar. Ausnahme (18.10.2026): die Hinweis-Mails an Vereinsadmins (Spielplan-Änderungen `rundenspiel-benachrichtigung.ts`, offene Dienste `dienste-erinnerung.ts`, Lizenz-Erinnerung an die Admins `lizenz-erinnerung.ts`) haben den persönlichen Schalter
`users.admin_hinweise_aktiviert` (Migration 0116, Default an, Art `admin-hinweise`, Profil → Benachrichtigungen nur für volle Admins, nicht für lesende) plus Abmelde-Link; wer ihn ausschaltet, bekommt sie nicht mehr, die übrigen Admins weiter. Der Vereins-Schalter für Spielplan-Änderungen bleibt zusätzlich.
**Regel (18.10.2026):** Mindestens ein voller Admin je Verein muss `admin_hinweise_aktiviert` an haben (sonst käme z.B. ein Beitrittsantrag bei niemandem an): der Letzte kann den Schalter nicht abschalten (`lib/admin-hinweise-regel.ts`, `adminHinweiseAbschaltbar`/`setzeAbmeldung` in `lib/abmelden.ts`: Abmelde-Link und One-Click-Antwort 409 mit Hinweis; Profil: Schalter gesperrt mit Erklärung, serverseitig bleibt er an). Bei zwei Admins kann also nur einer abschalten; Wieder-Einschalten ist immer erlaubt.
Im Profil (Benachrichtigungen) gibt es dafür nur zwei Schalter plus EINEN gemeinsamen "Hinweise zu offenen Diensten" (`offeneDiensteHinweise`): er setzt in `updateBenachrichtigungen` die drei Einzel-Flags (Schiedsrichter-/Zeitnehmer-Erinnerung, Dienste-Broadcast), soweit sie für die Rollen der Person gelten; die Spalten bleiben getrennt (Abmelde-Link je Mailart).

## Formular-Buttons (Server Actions)

Jeder `<Button type="submit">` innerhalb eines `<form action={serverAction}>`
muss `SubmitButton` (`src/components/submit-button.tsx`) bzw. bei
bestätigungspflichtigen/destruktiven Aktionen `ConfirmSubmitButton`
(`src/components/confirm-submit-button.tsx`) statt der einfachen `Button`-
Komponente verwenden — sonst fehlt der Lade-Spinner (`useFormStatus`/
`pending`) während des Server-Roundtrips, und ein Klick wirkt bei
langsamerer Verbindung reaktionslos statt sichtbar in Bearbeitung. Beide
Komponenten übernehmen alle `Button`-Props (`variant`, `size`, `className`,
...) 1:1, ein Umstieg von `Button` ist also nie mehr als ein Umbenennen.

## Rechtliche Inhalte (Datenschutz/AVV)

`/datenschutz` und `/admin/avv` sind automatisiert erstellt und nicht
juristisch geprüft. Der frühere Entwurf-Warnhinweis auf den beiden Seiten
wurde auf ausdrücklichen Wunsch des Betreibers entfernt (01.10.2026) — beim
Weiterschreiben dieser Texte keinen neuen Warnhinweis einbauen, solange
nichts anderes gewünscht wird. Die juristische Prüfung bleibt als offener
Punkt in der Roadmap (README).
**Impressum/Datenschutz (15.12.2026):** Impressum nach § 5 DDG (nicht TMG) mit „Vertreten durch den Geschäftsführer“, USt-IdNr. und dem Verantwortlichen nach § 18 Abs. 2 MStV (natürliche Person MIT Anschrift); kein Link auf die abgeschaltete EU-OS-Plattform (der VSBG-Hinweis bleibt), keine TMG-Haftungsbausteine. Datenschutz trennt die Rollen: HandballerPate (UG) verantwortlich für öffentliche Seiten, Registrierung, Vertrag, Abrechnung, Feedback und Vereinsansprache; für die Vereinsverwaltung ist der Verein verantwortlich (Auftragsverarbeitung, `/admin/avv`). Die Cookie-/Speicherliste ist gegen den Code geprüft: neues Cookie oder neuer localStorage-Schlüssel ⇒ dort eintragen.

## Zwei-Ebenen-Benachrichtigungen (Verein-Default + Personen-Override)

Neue optionale Mail-Kanäle, die an eine ganze Personengruppe gehen (nicht
nur an Admins), bekommen zwei Schalter: ein Verein-weiter Ein/Aus-Schalter
(Admin, `/admin/einstellungen`, Default aus) UND ein persönlicher
Override pro Person (`/profil`-Benachrichtigungen, Default an, greift nur
wenn der Verein-Schalter an ist). Referenzimplementierung:
`vereine.offeneDiensteBroadcastAktiviert` +
`users.offeneDiensteBroadcastAktiviert` in `lib/dienste-broadcast.ts`. Die Mail trägt als Button den öffentlichen Eintragungslink
`/eintragen/<Token>` (`eintragungsTokenFuerRolle`: Token der Rolle, sonst irgendein aktiver; ohne aktiven Link Button „Zur Dienste-Übersicht“ → `/profil`). **Deep-Link (21.11.2026):** bei genau EINEM offenen Termin hängt `eintragungsLink` `?termin=<id>&dienst=<rolle>` an; die Seite `/eintragen/[token]` (Prop `fokusTerminId`/`fokusDienst` in `mehrfachauswahl.tsx`) wählt Gruppe und Aufgabe vor, tippt den Termin an, zeigt ihn oben und einen Hinweis (besetzt/vorbei); der Login-Link (`loginLinkAnfordern`, `/login?redirect=`) behält den Termin. Mail: Datum fett, Mannschaft/Halle darunter, drei Sätze „So geht’s“, kein Roh-Profil-Link mehr. **Keine Mehrfach-Mails (21.11.2026):** eine Person bekam um 6:00 vier Mails zu EINEM Spiel (Zeitnehmer + Sekretär = zwei Rollenzeilen → Broadcast doppelt; dazu Admin-Übersicht und Zeitnehmerwart-Übersicht). Jetzt: Broadcast dedupliziert je Person und überspringt Admins mit `admin_hinweise_aktiviert`; die Zeitnehmerwart-Mail überspringt sie ebenso (die Admin-Übersicht enthält dieselben Lücken). Neue Erinnerungsmails im selben Cron müssen solche Überschneidungen prüfen.
Bestehende ältere Erinnerungs-Flags (`wochenDigestAktiviert` etc.) haben
dieses zweistufige Muster NICHT — nicht rückwirkend umbauen, ohne
explizit danach gefragt zu werden.

## Migrationen und Deploy (Erkenntnisse 18.10.2026)

- **Migrations-Journal:** `drizzle-kit migrate` wendet nur Migrationen an, deren `when` in `meta/_journal.json` NEUER ist als die zuletzt angewendete; ein kleineres `when` wird STILL übersprungen (Build läuft durch, der Code fragt dann fehlende Spalten ab — so fiel 0117 in Produktion aus). Die Einträge ab 0114 haben künstliche Zukunfts-Zeitstempel: nach `drizzle-kit generate` das `when` des neuen Eintrags über den größten bestehenden Wert setzen. Test `db/migrations-journal.test.ts` prüft das. Migrationen sind wiederholbar (`IF NOT EXISTS`, FKs in `DO`-Blöcken, `DROP POLICY IF EXISTS`); `migrate-on-deploy.mjs` läuft nur bei `VERCEL_ENV=production`.
- **Nach dem Deploy prüfen:** Build-Log ("wende ausstehende Migrationen an") und eine Admin-Seite, die die neue Spalte liest.
- **Alte Version im offenen Tab:** `error.tsx` erkennt Versionsfehler (`lib/versions-fehler.ts`, z.B. "Failed to find Server Action", ChunkLoadError) und lädt einmal neu (Schleifenschutz über `sessionStorage`); `global-error.tsx` fängt Fehler im Root-Layout. Skew Protection ist eine Vercel-Projekteinstellung (nicht im Code).
- **Merge-Weg:** PRs je Änderung auf `main` (Squash); jeder Merge auf `main` löst einen Produktiv-Deploy aus. Commits laufen als Busi911 (info@deweconsulting.de, Vercel erfordert diesen Autor; NICHT ändern). Die Kontaktadresse im Produkt (Impressum, Roadmap, Zahlungs-/Sperrseite, Sponsor-Anfragen) ist `info@handballerpate.de` (`KONTAKT_EMAIL` in `lib/beta-konditionen.ts`; seit 09.11.2026), ebenso der Mailabsender (`SMTP_FROM`/`SMTP_USER` in Vercel).

## Datenbank: Cold-Start-Schutz

Neon fährt nach Inaktivität herunter; der erste Zugriff kann mit einem Verbindungsfehler scheitern.
`withTenant` und die öffentlichen Abfragen wiederholen deshalb (`db/retry.ts`, `mitColdStartRetry`).
`adminDb` (`db/admin.ts`) ist zusätzlich als Ganzes geschützt (`db/schutz.ts`, `mitColdStartSchutz`): Lesen und
`execute` bei jedem erkannten transienten Verbindungsfehler, Schreiben (insert/update/delete) und `transaction`
NUR bei Fehlern, bei denen die Anweisung sicher noch nicht lief (nie doppelt schreiben). drizzle verpackt
Datenbankfehler in "Failed query: …" — der echte Fehler steckt in `cause`, `retry.ts` prüft deshalb die
Fehlerkette. Neue Zugriffe über `adminDb` brauchen keinen eigenen Retry.

## Globale System-Einstellungen

`system_einstellungen` (Singleton, genau eine Zeile) und `warteliste` sind
bewusst OHNE `verein_id`/RLS — echte vereinsübergreifende Daten, kein
Mandantenbezug. Schreibzugriffe laufen deshalb direkt über `adminDb`
(nicht `withTenant`), siehe `app/system/actions.ts`. Das ist die
Ausnahme: für alles mit Vereinsbezug bleibt `withTenant` Pflicht.

## Hilfe-Artikel

Nutzer-facing Hilfetexte (z.B. Hallen-ID vs. Team-ID, Dienste-Bedarf,
Funktionsträger-Zuordnung) leben unter `/hilfe` — nur im eingeloggten
Zustand erreichbar (nicht in `publicRoutes` in `src/proxy.ts`, siehe
`hilfe/page.tsx`), damit der Footer-Link anonyme Besucher nicht auf eine
Login-Wand schickt. Weitere Artikel als zusätzliche Sections auf
derselben Seite ergänzen, statt vorschnell eine Mehrseiten-Struktur
aufzubauen. Der Zurück-Button oben führt über `components/zurueck-
button.tsx` (Browser-Historie statt fest verdrahtetem Linkziel) zur
vorherigen Seite zurück, egal von wo aus `/hilfe` verlinkt wurde — bei
weiteren Hilfe-Seiten dasselbe Muster verwenden.

## Mandantentrennung (RLS)

`src/db/tenant-isolation.test.ts` prüft direkt gegen echtes Postgres, dass
Verein A nie Daten von Verein B sehen/anlegen kann (siehe README "Tests").
Nach jeder Änderung an RLS-Policies (migrations/0001, 0006, 0012, 0026,
0043, 0047) oder an neuen `adminDb`/`users`-Zugriffen diesen Test laufen lassen
statt sich nur auf Code-Review zu verlassen. `"user"` hat bewusst KEINE
RLS (siehe Kommentar in 0001) — jede neue Query gegen `users` MUSS
`eq(users.vereinId, vereinId)` (oder Äquivalent) selbst mitbringen.

## Mobile-Optimierung

Die App wird überwiegend auf dem Handy genutzt — jede neue Seite/Komponente
muss auch bei ~375–390px Breite geprüft werden, nicht nur auf Desktop.
Zwei wiederkehrende Muster:

- **Header (Logo/Name + Aktionsleiste + Nav)**: wrapped die Aktionsleiste
  auf Mobile in eine eigene Zeile (kein Platz neben dem Logo), wirkt sie
  links gepackt mit Leerraum rechts unbalanciert — dort `justify-center
  md:justify-start` setzen (Referenz: `admin/(dashboard)/layout.tsx`,
  `profil/page.tsx`, `system/layout.tsx`/`system-nav.tsx`). Ein einzelner
  Logout-Button gehört auf Mobile mit in die oberste Zeile neben den Namen
  (`md:hidden` dort, `hidden md:block` an seiner sonstigen Stelle) statt
  als eigene, einsame Zeile.
- **Dichte Desktop-Layouts** (z.B. Monatsgitter-Kalender) lieber auf Mobile
  durch eine eigene, einfachere Ansicht ersetzen (`hidden md:block` +
  Mobile-Alternative) statt sie zu verkleinern — siehe
  `components/monats-kalender.tsx` (Agenda-Liste statt Gitter unter `md`).

Tabellen brauchen keine Sonderbehandlung: `components/ui/table.tsx`
wrapped bereits jede Tabelle in `overflow-x-auto` — ABER nur, wenn der
Seitencontainer eine feste Breite hat: ein `mx-auto max-w-…`-Container in
einem Flex-Layout richtet sich sonst nach dem Inhalt (breite Tabelle) und
wird breiter als der Bildschirm. Seitencontainer deshalb immer mit `w-full`
(`mx-auto flex w-full max-w-3xl flex-col …`). Wichtig: `body` hat
`overflow-x: hidden` — zu breite Inhalte erzeugen keinen Scrollbalken,
sondern werden still ABGESCHNITTEN. Zeilen mit Formularen (Label + Feld +
Button, Name + Aktionen) brauchen `flex-wrap` bzw. auf dem Handy volle Breite
(`w-full sm:w-auto`, statt fester `min-w-56`/`w-32` in einer nicht
umbrechenden Zeile).

- **Lange Button-Labels**: `Button`/`SubmitButton`/`ConfirmSubmitButton`
  sind `whitespace-nowrap` (siehe `buttonVariants` in `ui/button.tsx`) —
  ein langes Label (z.B. eine Warnung im Text statt in einer Rückfrage)
  wrappt dadurch NICHT, sondern zwingt die ganze Seite auf schmalen
  Bildschirmen zum horizontalen Scrollen. Warnungen gehören deshalb in
  `confirmText` von `ConfirmSubmitButton`, nicht ins sichtbare Label
  (Beispiel/Fix: "Link neu generieren (alter Link wird ungültig)" →
  kurzes Label + `confirmText`, siehe `profil/zeitnehmerwart/page.tsx`).

## Öffentliche Vereinsseiten (`/verein/[slug]`, nuLiga-Sync)

- Daten kommen aus nuLiga (Parser + Sync in `src/lib/nuliga/`, Persistenz in
  den `liga_*`-Tabellen, öffentliche Abfragen in `lib/liga-oeffentlich.ts`).
  Die `liga_*`-Tabellen sind wie `system_einstellungen` bewusst OHNE
  `verein_id`/RLS (nur öffentliche Sportdaten, anonym gelesen, Schreiben nur
  über `adminDb`). Einzige Brücke zum Mandanten: `liga_verein.verein_id` —
  nur registrierte Vereine mit hinterlegter nuLiga-Vereins-ID haben eine Seite.
- **Datenschutz:** Die Parser-Typen (`nuliga/types.ts`) sind eine Whitelist.
  nuLiga zeigt in denselben Seiten Mannschaftsverantwortliche,
  Schiedsrichter (Name/Kürzel) und Kalender-Tokens — die dürfen nie
  persistiert werden. Ein Ergebnis wird nur aus einem `…MeetingReport`-Link
  gelesen, nie aus dem übrigen Inhalt der Ergebnis-Spalte. Ein "0:0" ist nur der Platzhalter vor dem Spiel (nuLiga legt den
  Spielbericht vorher an) und wird NICHT als Ergebnis gespeichert, auch nicht im Hallenplan-Import
  (`extrahiereErgebnis`) — ein Nichtantritt steht als eigener Marker (NH/NG). Neue Felder nur mit
  Test, dass die Platzhalter-Namen aus `__fixtures__/README.md` nicht
  auftauchen. Fixtures nie ungekürzt/mit echten Namen einchecken.
- **Verlegt (18.10.2026):** `SpielKarte` zeigt bei verlegten nuLiga-Spielen unter dem Badge "Ursprünglich: Sa., 10.10., 16:00 Uhr" (`ursprungsTermin`, aus `liga_spiel.urspruenglicher_beginn`, vom Parser aus dem Hinweis der Zeitzelle gelesen; handball.net liefert ihn nicht).
- **Diagnose Spielplan (06.11.2026):** `parseSpielTabellen` liefert zusätzlich `diagnose` (nur Zählwerte und normalisierte Spaltenköpfe: Tabellen, erkannte Spielplan-Tabellen, Zeilen, Spielnummer ok/leer/nicht numerisch, Meeting-IDs, Verwerfungsgründe). `synchronisiereSpiele` schreibt sie mit championship/group/teamtable als Warnung (sichtbar unter `/system/sync`), sobald nicht jede Zeile eine Spielnummer hat. Spielnummern werden nie aus fremdem Text geraten; Köpfe `Heim`/`Gast` gelten wie `Heimmannschaft`/`Gastmannschaft`, rowspan/colspan werden beachtet. Hat eine Mannschaft Punkte, aber gar keine gespeicherten Spiele, zeigt die Karte „Spielplan derzeit nicht verfügbar“ statt „Kein Spiel angesetzt“. Ursache der fehlenden E-Jugend-Spiele (HHV) war bei Redaktionsschluss NICHT nachgewiesen (kein echtes HTML erreichbar); Datenmodell (Meeting-ID statt Spielnummer) erst ändern, wenn die Diagnose es belegt.
- **Staffeln ohne Tabelle (06.11.2026, E-Jugend, per Diagnose belegt):** die nuLiga-Gruppenseite hat dort keine Rang-Tabelle, sondern eine Teilnehmerliste („Raster | WR | Mannschaft“) und den Spielplan. `parseGroupPage` liefert dafür `teilnehmer` (Name + teamtable-ID aus den teamPortrait-Links, nur ohne Tabelle). `aktualisiereGruppentabelle` speichert dann NICHTS (es gibt keine Wertung, kein erfundener Platz), gibt die Teilnehmer aber mit `rang: 0` für `ermittleTeamtable` zurück: so bekommt die Teilnahme ihre teamtable-ID und der Spiele-Sync lädt das Portrait. Gegner-IDs in den Spielen bleiben dort leer (Namensindex kommt aus der gespeicherten Tabelle). Dass die Teilnehmer-Links wirklich `teamtable=` tragen, ist NICHT belegt (die Diagnose meldet „N Teilnehmer mit teamtable-ID“).
- **Teamidentität:** nie über den angezeigten Namen. Stabil sind
  `liga_mannschaft.schluessel` (Normalisierung, saisonübergreifend) und die
  nuLiga-IDs `group`/`teamtable` (je Saison). Ein Spiel ist eindeutig über
  `(gruppe, spielnummer)`.
- **Sync:** idempotent, fehlertolerant (unlesbare Seite löscht nichts),
  strikt sequenziell mit Mindestabstand (`nuliga/client.ts`). Cron
  `/api/cron/liga-sync` entscheidet je Verein selbst, was fällig ist
  (`sync-cron.ts`); er läuft tagsüber stündlich (5–21 Uhr UTC, ca. 6–23 Uhr deutsche Zeit; nachts nichts, `vercel.json`, braucht einen Vercel-Plan mit
  häufigen Crons — Pro; auf Hobby nur täglich). Dadurch werden Spiele am
  Spieltag öfter aktualisiert und ein wegen des Zeitlimits (40 s je Aufruf)
  unvollständiger Lauf wird beim nächsten Aufruf fortgesetzt, bis alles
  geladen ist. Reihenfolge: Vereine mit Spiel HEUTE zuerst, dann reihum der am längsten
  nicht VERSUCHTE (letztes Sync-Protokoll, nicht "zuletzt vollständig" — sonst blockiert ein nie fertig werdender
  Verein alle anderen); innerhalb eines Vereins Mannschaften mit Spiel heute oder einem Spiel von gestern ohne
  endgültiges Ergebnis (fehlt oder nur vorläufig) zuerst (so wird ein spät eingetragenes oder berichtigtes
  Ergebnis am nächsten Tag sicher nachgeladen) (`sortiereNachDringlichkeit`). Jeder Abruf hat eine harte Frist
  (`mitHarterFrist`, Frist + 8 s), damit der Lauf nie ins 60-s-Limit läuft. Funktionen laufen in
  `fra1` (`vercel.json` → `regions`), im selben Raum wie die Neon-Datenbank (eu-central-1): jede einzelne
  Abfrage über den Atlantik (iad1) kostete ~100 ms und brachte den Lauf ins Zeitlimit. Beim handball.net-Sync
  werden Tabellenzeilen und Spiele je Phase in EINER Anweisung geschrieben (`excluded`-Upsert).
  **handball.net hat seit 18.10.2026 einen eigenen Cron** `/api/cron/handball-net-sync` (stündlich um :45, 5–21 Uhr UTC, eigenes 40-s-Budget): `synchronisiereFaellige({ quelle })` (`sync-cron.ts`) trennt die Quellen
  ("nuliga" = `liga-sync`, "handball_net" = nur Vereine MIT handball.net-Quelle, "alle" = von Hand unter `/system/sync`). Vorher verbrauchte nuLiga im selben Lauf das Budget und Vereine mit gestern gespielten DHB-Spielen kamen stundenlang nicht dran.
  Dringlichkeit (`bewerteSpieltagsNaehe`, rein/getestet): 3 = Spiel heute, 2 = Spiel der letzten 3 Tage (geplant/gespielt) ohne endgültiges Ergebnis, 1 = Spiel gestern/morgen, 0 = sonst; innerhalb gleicher Stufe der am längsten nicht VERSUCHTE zuerst. Veraltete Vereine (kein vollständiger Spiele-Abruf seit 24 h oder nie) rücken NUR in der Reihenfolge auf mindestens Stufe 1 (`rangMitVeraltung`); das Intervall bleibt bei der echten Nähe (sonst würde ein nie fertig werdender Verein alle 45 Min. versucht). Der Struktur-Abruf wird nach einem Versuch (auch unvollständig) 2 Stunden übersprungen, damit die Spiele das Budget bekommen (`sync-cron.ts`). Innerhalb eines handball.net-Vereins kommen Mannschaften mit Spiel heute oder gespieltem Spiel ohne Ergebnis zuerst dran (`dringendeTeamIds`, `handball-net/team-dringlichkeit.ts`), danach die am längsten nicht geladene; große Vereine schaffen nicht alle Mannschaften in einem Lauf (500 ms Abstand je Abruf). Der manuelle Sync unter `/system/sync` zeigt die Meldungen des handball.net-Laufs (Zeitlimit, Fehler je Team).
- Der HHV hat dem automatischen Abruf zugestimmt (Zusage schriftlich
  ablegen). Weitere Landesverbände: Eintrag in `nuliga/verbaende.ts`.
- DB-Integrationstests (`nuliga/sync.test.ts`, `liga-oeffentlich.test.ts`)
  laufen nur mit `TEST_DATABASE_ADMIN_URL` (siehe `tenant-isolation.test.ts`);
  `fileParallelism` ist deshalb ausgeschaltet. **Lokal komplett (05.11.2026, alle 1339 grün):** Postgres 16 starten, `npx drizzle-kit migrate` mit `DATABASE_ADMIN_URL`, `app_user` ein Passwort geben, dann `vitest run` mit `DATABASE_ADMIN_URL`, `DATABASE_URL` (app_user), `TEST_DATABASE_ADMIN_URL`, `TEST_DATABASE_URL`, `AUTH_SECRET` (Rezept wie `.github/workflows/produkttour-screenshots.yml`; ohne DB laufen 17 Dateien nicht). **Stolpersteine:** (1) Test-Vereine brauchen `status: "aktiv"` — der Standard beim Anlegen ist `vorbereitung` (öffentlich unsichtbar, keine Zahlungsmails, kein Sync); ohne den Status passieren die Tests „leer“. (2) Zeitstempel in Sync-Code immer mit dem übergebenen `jetzt` schreiben, nie mit `new Date()` (der Vergleich nutzt `jetzt`; sonst überspringt ein Test mit Datum in der Vergangenheit alles als „frisch“). **CI (05.11.2026):** `.github/workflows/tests.yml` läuft bei jedem Pull Request und Push auf `main` mit Postgres 16 als Dienst: `tsc --noEmit`, `eslint src` (0 Fehler, Warnungen sind erlaubt), alle Migrationen, dann die komplette Suite. Ein roter Lauf heißt, es ist etwas kaputt (nicht „Umgebung“); GitHub-Check `tests` ist der Maßstab vor dem Merge.
- **Zweite Quelle handball.net (DHB: 3. Liga, Jugendbundesliga, Quali):**
  `src/lib/handball-net/` (modell = reine Parser/Whitelist/Statusmapping/
  Normalisierung/Tabelle, client = HTTP, sync = Persistenz). Einstieg ist
  `liga_verein.handball_net_club_id` (+ optional manuelle Team-IDs). Dieselben
  `liga_*`-Tabellen: `liga_gruppe.quelle` = "nuliga" | "handball_net"
  (verband "DHB"); die Spalten `nuliga_group_id`/`nuliga_teamtable_id`/
  `halle_nuliga_id` tragen bei handball.net die externe Phasen-/Team-/Hallen-ID
  (Umbenennung steht aus). Spiele: `liga_spiel.spielcode` (offizielle
  DHB-Spielnummer, je Gruppe eindeutig) statt `spielnummer`. Jede Quelle
  synchronisiert unabhängig (`liga-sync-quellen.ts`, `sync-cron.ts`); der
  nuLiga-Sync fasst nur `quelle = 'nuliga'`-Teilnahmen an. Die API liefert
  auch Schiedsrichter, Zeitnehmer, Verantwortliche und Vereinskontakte — die
  Parser-Typen sind eine Whitelist, Personendaten dürfen nie persistiert werden
  (Test in `handball-net.test.ts`). Die Tabelle kommt von
  `/api/new/standings?phase_id=…` (`parseOffizielleTabelle`, Whitelist — die
  Antwort enthält Vereinsadressen/-kontakte); schlägt der Abruf fehl oder ist
  die Antwort unplausibel, wird sie aus den Phasenspielen BERECHNET (ohne
  direkten Vergleich).
  Kollidiert der Mannschaftsschlüssel mit einer aktiven nuLiga-Teilnahme
  derselben Saison, wird die DHB-Mannschaft getrennt geführt ("… (DHB)") und
  gemeldet. Die Konfliktliste steht seit 10.10.2026 unter `/system/abgleich` ("Quellen-Konflikte", nur lesend, `lib/quellen-konflikte.ts` + reine Rechnung `quellen-konflikte-rechnung.ts`:
  gleiche Art/Saison, einmal nuLiga und einmal handball.net, aber zwei Mannschaften). Noch offen: automatisches Zusammenführen (erst nach Sichtung echter Fälle), Umbenennung
  der nuliga_*-Spalten.
- **Zusatzquellen (Spielgemeinschaften unter einem Partnerverein):**
  Läuft eine Mannschaft in nuLiga unter einem anderen Verein (z.B. eine
  Jugendspielgemeinschaft), trägt der Admin dessen nuLiga-Vereins-ID unter
  Einstellungen → Öffentliche Vereinsseite als Zusatzquelle ein
  (`liga_verein_zusatzquelle`, Filter über Kategorie und optional einen
  Namensteil — nie der ganze Partnerverein; der Namensteil wird gegen Vereinsliste
  UND den Namen in der Gruppentabelle geprüft, dort steht der Name der
  Spielgemeinschaft). `synchronisiereStruktur` liest
  deren clubTeams und legt die gefilterten Mannschaften unter dem eigenen
  `liga_verein` an (Filter rein in `nuliga/zusatzquellen.ts`); der Spiele-Sync
  braucht dafür keine Änderung. Ist eine Zusatzquelle nicht lesbar, wird nichts
  deaktiviert. Bei handball.net gibt es zwei Wege: manuelle Team-IDs
  (`handball_net_team_ids`, immer übernommen, auch wenn das Team zu einem anderen
  Verein gehört, `teamUebernehmen`) und dieselbe Zusatzquelle mit
  `handball_net_club_id` (Teamliste des Partnervereins, gefiltert über
  Kategorie/Namensteil, `passtZumHnetFilter`).
  **Mannschaften anhaken (06.12.2026, Kategorie + Namensteil reichten bei Spielgemeinschaften nicht):**
  `liga_verein_zusatzquelle.mannschaften` (Migration 0127, kommagetrennte Mannschaftsschlüssel aus
  `normalisiereMannschaft`/`normalisiereHnetTeam`, z.B. `jugend_maennlich:C::2`, saisonübergreifend stabil). Gesetzt =
  NUR diese Mannschaften, Kategorie/Namensteil gelten dann nicht (`passtZumZusatzFilter`, `passtZumHnetFilter`);
  neue Zusatzquellen speichern nur noch die Auswahl, alte Filter bleiben wirksam. Liste zum Anhaken:
  `ladePartnerMannschaften` (`lib/zusatzquelle-mannschaften.ts`, liest nur) über die Action `zusatzMannschaftenLaden`,
  UI `components/zusatzquelle-formular.tsx` (auch „Mannschaften ändern“). Nicht mehr gemeldete angehakte Mannschaften
  meldet der Struktur-Sync als Warnung. Grenze: zwei Mannschaften mit identischem Schlüssel IM SELBEN Verein lassen sich nicht trennen.
  **Kooperation ohne Spielgemeinschaft (06.12.2026):** hat eine Zusatzquellen-Mannschaft (nuLiga) denselben Schlüssel wie eine
  eigene, wird sie nicht mehr als „doppelt“ übersprungen, sondern getrennt geführt: Schlüssel `<schluessel>~<clubId>`,
  Name/Slug mit der Bezeichnung der Zusatzquelle (`getrennteZusatzMannschaft`); eigene Mannschaften stehen in `eintraege`
  zuerst und behalten immer den reinen Schlüssel. Doppelt innerhalb derselben Herkunft bleibt übersprungen. handball.net
  führt so etwas noch NICHT getrennt (gleicher Schlüssel = dieselbe Mannschaft).
- **Freundschaftsspiele/Turniere (nuLiga „… FS …“) — ZUKÜNFTIGES FEATURE, derzeit
  abgeschaltet** (`FREUNDSCHAFTSSPIELE_AKTIV = false` in `nuliga/sync.ts`; Code und
  Tests bleiben, bereits geladene Daten bleiben bestehen). In der Vereinsliste
  stehen sie als eigene Mini-Gruppen (ein Spiel, Spielnummer 0, Tabelle ohne
  Aussage). `synchronisiereFreundschaftsspiele` (`nuliga/sync.ts`) lädt sie bei
  der passenden Mannschaft (Kategorie aus der Vereinsliste, Nummer aus dem
  Portrait, eigene Seite über die Vereins-ID im Portrait). `liga_gruppe`/
  `liga_spiel.ist_freundschaft` kennzeichnen sie: nie in Tabelle/Platz
  (`holeMannschaften` schließt sie aus der Hauptteilnahme aus), Struktur- und
  Spiele-Sync fassen sie nicht an. In den Spielzeilen trägt die EIGENE Seite
  die Teamtable der regulären Teilnahme, damit alle bestehenden Vergleiche
  („gegen“/„bei“, Hervorhebung) unverändert funktionieren. Noch offen:
  Freundschaftsspiele von Zusatzquellen (Partnerverein) und handball.net.
- **Aufbau der vereinsweiten Seite:** drei Bereiche als eigene Routen —
  `/verein/[slug]` (Letzte Ergebnisse, Startseite), `/spiele` (Nächste Spiele),
  `/mannschaften` — mit `components/liga/vereins-nav.tsx` (Bottom-Bar unter
  `md`, Tabs ab `md`; nur auf diesen drei Seiten sichtbar, deren Inhalt braucht
  `pb-28 md:pb-0`). Listen kommen aus `lib/liga-spiele-hilfen.ts`
  (`sammleVereinsSpiele`, rein/testbar), Filter-Chips aus
  `gefilterte-liste.tsx`. Statische Segmente `spiele`/`mannschaften` haben
  Vorrang vor `[team]`. Die Landingpage `/` zeigt die Vereinssuche zwischen Produkttour und Beta-Hinweis.
- **Eigene Mannschaftsnamen:** `liga_mannschaft.anzeigename_eigen` (Admin →
  Einstellungen → Öffentliche Vereinsseite) überschreibt `name` nur in der
  Anzeige (`holeMannschaften`); der Sync fasst es nie an, der Slug bleibt stabil.
- **Fan-Web-App (öffentlich):** Favoriten liegen NUR im Browser
  (`lib/liga-favoriten-lokal.ts`, localStorage, kein Konto, keine DB-Tabelle).
  Jeder Verein ist eine installierbare Web-App mit eigenem Namen, Farbe und
  Icon (`/verein/[slug]/manifest.webmanifest`, `/verein/[slug]/icon/[größe]`,
  Helfer in `lib/liga-pwa.ts`); `/meine` zeigt die Favoriten über
  `/api/liga/favoriten`. Herunterziehen zum Neuladen: `components/liga/pull-to-refresh.tsx` (nur im Standalone-Modus der installierten App, im Browser gibt es die Geste schon; lädt die Seite komplett neu; eingebunden in `verein/[slug]/layout.tsx` und `meine/layout.tsx`). `public/sw.js` cached NUR öffentliche Seitenaufrufe
  (`/verein/…`, `/meine`) und `/api/liga/…` (network first) — nie
  Admin/Profil/Login. Die Farbüberschreibung gilt nur unter `.fan`. **Installieren (09.11.2026):** Links von außerhalb eines Vereins (Vereinssuche, „Meine“, Admin) in `/verein/…` sind bewusst normale `<a>` statt `<Link>` (voller Seitenaufruf): nach einer Client-Navigation las Safari beim „Zum Home-Bildschirm“ noch Name/Manifest der Startseite („HandballerPate“, Start-URL `/`) statt die des Vereins. Neue Links in einen Verein von einer anderen App-Seite aus genauso setzen.

## Treuhand: Verein einrichten, übergeben, Support-Zugriff

Der Systemadmin kann einen Verein im Hintergrund einrichten
(`/system/vereine` → „Verein vorbereiten"): `vereine.status = 'vorbereitung'`
(öffentlich unsichtbar, `sendMail` unterdrückt Mails an dessen Personen, siehe
`istEmpfaengerGesperrt`). Er arbeitet dann per Kontextwechsel im Admin-Bereich
des Vereins (Tabelle `treuhand_zugriff`, aufgelöst in
`holeKontextSession`/`requireSession` aus `lib/session.ts`, NICHT im JWT, daher
wirken Übergabe/Widerruf sofort; `session.user.treuhand` ist dann gesetzt, die
AVV-Pflicht entfällt für ihn). „Übergeben" legt den Vereinsadmin an, setzt
`status = 'aktiv'` und löscht jeden Treuhand-Zugriff (`lib/treuhand.ts`,
`uebergebeVerein`). Späterer Zugriff nur mit Support-Freigabe des
Vereinsadmins (`vereine.support_zugriff_bis`, 1/3/7 Tage, jederzeit widerrufbar;
ein Systemadmin im Treuhand-Kontext kann sie nie selbst erteilen). Alles wird in
`verein_protokoll` festgehalten und im Verein unter Einstellungen angezeigt.
`treuhand_zugriff`/`verein_protokoll` sind systemweit ohne RLS, `app_user` hat
KEINEN Zugriff (nur `adminDb`). Neue Seiten, die Vereine auflisten, müssen
`status = 'aktiv'` filtern; auf neue Mail-Wege greift die Sperre automatisch,
solange sie über `sendMail` laufen.

**Vorschau-Link für Vereine in Vorbereitung:** Für eine Demo (z.B. an
Interessenten) erzeugt der Systemadmin unter `/system/vereine` einen geheimen
Link `/verein/[slug]/vorschau/[token]` (1/3/7 Tage, widerrufbar, Tabelle
`verein_vorschau_link`, nur `adminDb`). Die Route setzt ein httpOnly-Cookie
`hp_vorschau` (Pfad "/", gilt nur für den einen Verein des Tokens) und leitet
um; `holeVerein`/`holeVorschau` (`lib/liga-oeffentlich.ts`) und die
Favoriten-API prüfen es bei JEDEM Aufruf (Ablauf/Widerruf wirken sofort).
Die Vorschau ist **genauso funktional wie die echte Seite** (alle Listen,
Mannschaften, Favoriten, installierbare Web-App) und nur zeitlich begrenzt;
zusätzlich Banner mit Ablaufdatum und `noindex`. Antworten, die vom Cookie
abhängen (Favoriten-API mit Vorschau-Verein), dürfen nie im gemeinsamen Cache
landen (`private, no-store`). Der Verein bleibt ohne Link 404 und taucht nicht
in Suche/Sitemap auf; `robots.txt` sperrt `/verein/*/vorschau/` (zusätzlich `noindex`, Test in `seo-seiten.test.ts`). Der einrichtende Systemadmin im Treuhand-Kontext sieht
die Seite ebenfalls.
**Inaktiv (14.10.2026):** `verein_kontakt.inaktiv_seit` (Migration 0105). Ein Verein in Vorbereitung ohne Rückmeldung wird inaktiv gesetzt: automatisch im täglichen Followup-Lauf (`markiereInaktiveVereine`,
Regel rein in `verein-inaktiv-regel.ts`: Verein in Vorbereitung, kein Demo, Erstkontakt ≥ 14 Tage her, kein gültiger Link, bei Mail-Ansprache erst nach der Erinnerung; ein Abgemeldeter sofort) oder von Hand
(`/system/vereine` → „Inaktiv setzen“). Wirkung: Vorschau-Links widerrufen, kein Abruf (kein gültiger Link, `sync-berechtigung.ts`/`sync-cron.ts`), Erinnerung/Instagram-Nachfass/Outreach-Auswahl überspringen ihn;
es wird NICHTS gelöscht. Reaktivieren (Button oder jeder neue Vorschau-Link, `erzeugeVorschauLink` leert den Wert) jederzeit. `/system/vereine` hat Suche/Filter (Name, Admin, Status
Aktiv/Vorbereitung/Inaktiv/Ohne Admin) und warnt bei aktiven Vereinen ohne Admin (`vereinAdminFestlegen` repariert; aktive Vereine OHNE jede Person (Überbleibsel eines Fehlers) löscht der Systemadmin mit `vereinOhnePersonenLoeschen`/„Leere Vereine löschen“, `loescheVereinOhnePersonen` verweigert alles mit Personen und den Demo-Verein; `adminRechteToggeln`/`deleteFunktionstraeger` lassen nie den letzten Admin entfernen).
**Nachfassen und Aktualität (14.10.2026):** Der erste Link gilt 7 Tage; die Erinnerungsmail nach 7 Tagen (`fuehreOutreachFollowupAus`) erzeugt IMMER einen neuen 7-Tage-Link und nennt ihn
(vorher wurde der abgelaufene alte Link wiederverwendet). Vereine in Vorbereitung werden nur synchronisiert, solange ein gültiger Link besteht (`sync-cron.ts`): wer sich nicht meldet, wird
nach Ablauf des zweiten Links nicht mehr aktualisiert (kein Dauer-Abruf bei nuLiga); die Daten bleiben stehen, und ein neuer Link (Systemadmin, `/system/vereine`) holt sie beim nächsten Lauf nach.

## Hallenplan + öffentliche Liga-Daten zusammenführen (in Arbeit)

Ziel: Hallen-ID-Import und öffentlicher Liga-Sync liefern EINE Termin-Wahrheit,
ohne eingetragene Dienste (Funktionsträger) zu verlieren. Vorgehen in Stufen,
alles unter `/system/abgleich` (nur Systemadmin):
1. **Bericht + Trockenlauf** (`hallenplan-abgleich*.ts`): nur lesend.
2. **Verknüpfen** (`hallenplan-verknuepfung.ts`, `termin.liga_spiel_id`): speichert
   NUR den Verweis Termin → `liga_spiel` für sicher zugeordnete Termine. Ändert
   nichts sonst, löscht nichts, idempotent; Spiele, die mehrere Termine
   beanspruchen (Duplikate), bleiben unverknüpft. Test: Zuordnungen/Termin
   unverändert.
3. **Übernehmen** (`liga-uebernahme.ts`, Button je Verein in `/system/abgleich`,
   bewusst manuell/Pilot): legt fehlende KÜNFTIGE Heimspiele in eigener Halle still
   als Termin an (`icsUid` = `liga:<spielId>`, nie `rundenspiel:` — sonst würde die
   Aufräumlogik des Hallenplan-Imports sie löschen; `liga_spiel_id` gesetzt).
   Keine Mails, keine Änderung/Löschung bestehender Termine oder Zuordnungen
   (einzige Löschung: ein eigener LEERER `liga:`-Doppelgänger, sobald der
   Hallenplan das Spiel nachliefert; mit Diensten bleibt er und wird gemeldet).
   Zeit/Ort bestehender Termine (Verlegungen) behandelt weiter der Hallenplan-
   Import. Ansetzung/Dienste liegen nur in privaten Terminen, nie in `liga_*`.
   Automatisch: Schalter `vereine.liga_uebernahme_aktiv` (Default aus, je Verein
   unter `/system/abgleich`, nur Systemadmin); der eigene Cron `/api/cron/liga-uebernahme` (tagsüber stündlich wie der Sync,
   :30; NICHT im Liga-Sync-Cron — dessen 60-s-Limit reicht dafür nicht) ruft
   `uebernehmeFuerAktiveVereine` auf: am längsten ungeprüfte Vereine zuerst
   (`liga_uebernahme_geprueft_am`), Frist 45 s, Rest im nächsten Lauf
   (Protokolleintrag nur bei Änderung).
   **Ansetzung (nuLiga):** der eigene Cron `/api/cron/liga-ansetzung` (tagsüber stündlich um :15, Frist 40 s,
   `liga_gruppe.ansetzung_geprueft_am` für die Reihenfolge) liest je Gruppe die Seite
   "Spielplan (Gesamt)" (`groupPage?displayTyp=vorrunde|rueckrunde&displayDetail=meetings`;
   NUR dort steht die Ansetzung auch für weit entfernte Spiele — die Gruppenseite "Aktuell"
   zeigt nur die nächsten Tage, die Team-Seite gar keine) und schreibt das Schiedsrichter-Kürzel
   in die VERKNÜPFTEN privaten Termine von Vereinen mit eingeschalteter Übernahme
   (`lib/liga-ansetzung.ts`; nur setzen/ändern, nie löschen, still; Parser `parsers/ansetzung.ts`
   ist bewusst von der Whitelist der öffentlichen Parser getrennt, nie in `liga_*`). Der
   Hallenplan-Import füllt das Kürzel bei verknüpften Terminen nur noch, wenn es leer ist
   (`kuerzelFuerUpdate`) — kein Hin und Her. **handball.net-Ansetzung** (Schiedsrichter/Zeitnehmer
   mit Namen): derselbe Cron ruft danach `lib/liga-ansetzung-hnet.ts` auf (je Phase eine Abfrage
   `/api/new/matches?phase_id=…&date_from&date_to` über alle Seiten, Frist 45 s, Zuordnung über
   `liga_spiel.spielcode`) und schreibt `termin.handball_net_schiedsrichter/_zeitnehmer` (Form
   "Vorname Nachname, …" wie beim bisherigen Import, über `gruppiereSchiedsrichterUndZeitnehmer`);
   nur setzen/ändern, nie löschen, nie in `liga_*`. Der Team-Import füllt die Namen bei verknüpften
   Terminen von Vereinen mit eingeschalteter Übernahme nur noch, wenn sie leer sind. Vergleichswerkzeug: "Ansetzung vergleichen" in `/system/abgleich`.
   **Verlegung/Ergebnis:** `lib/liga-aenderungen.ts` (läuft im Übernahme-Cron nach dem Anlegen
   neuer Heimspiele) übernimmt für VERKNÜPFTE Termine eine neue Zeit (Halle nur ZUSAMMEN mit
   einer Zeitänderung; eine reine Hallenabweichung kann nur ein anderer Name sein und wird nicht
   übernommen) und Ergebnisse (nur bei gleicher Heim/Gast-Richtung und NUR wenn nuLiga es genehmigt hat (`ergebnisBestaetigt`) ODER der Anwurf länger als `ZWISCHENSTAND_FENSTER_MS` (3 h, wie auf der öffentlichen Seite) her ist: dann gilt der letzte Stand als vorläufiges Ergebnis, die spätere Genehmigung korrigiert ihn still (07.11.2026: der laufende Stand wurde vorher als „Ergebnis 5:4“ in Termin und Admin-Mail übernommen, Minuten nach dem Anwurf); ein früher kopierter Zwischenstand wird zurückgenommen; auch Korrekturen — still, ohne Mail). Es ruft dafür den
   vorhandenen Import auf (`importiereRundenspielEreignisse(..., { quelle: "liga" })`): dieselben
   Regeln wie beim Hallenplan-Import — bei einer Verlegung entfallen die Dienste außer
   Schiedsrichter, die betroffenen Personen werden benachrichtigt, der Vereinsadmin nach seinem
   Opt-in. Bereits begonnene/vergangene Termine werden nicht mehr verlegt. Zusätzlich (Entscheidung 09.10.2026) bekommen bei JEDER Sync-Verlegung künftiger Spiele (Hallenplan, liga, handball.net) die für den Termin eingetragenen Schiedsrichter mit Login und die aktiven Trainer der Mannschaft eine Info-Mail (`sendeVerlegungAnSchiedsrichterUndTrainerBenachrichtigungen`, nicht abbestellbar; wer schon "Zuordnung entfernt" bekam, nicht doppelt). Spieler haben kein Konto, werden nicht informiert. **Tägliche Sammelmail (06.12.2026, Betreiber):** diese Info an Schiedsrichter/Trainer UND die Admin-Übersicht (`sendeRundenspielAenderungenBenachrichtigung`) gehen nicht mehr je Abgleich/Spiel, sondern werden in `spiel_aenderung_ausstehend` gesammelt (Migration 0126, nur adminDb, je Termin + Empfänger EIN Eintrag, `empfaenger` = "admins" oder userId; zusammengeführt mit `fuehreZusammen`: „vorher“ = Stand vor der ersten Verlegung, zurückverlegt = Eintrag weg) und um 20 Uhr deutscher Zeit EINMAL je Person bzw. je Admin-Gruppe verschickt (Cron `/api/cron/spiel-aenderungen` um 18 und 19 UTC, sendet nur im Lauf, der 20 Uhr Berlin ist; `?sofort=1` von Hand). Kurzfristig (`istKurzfristig`: neuer oder noch künftiger alter Termin in < 48 h) geht weiter sofort und nimmt die gesammelte Änderung desselben Spiels mit. „Zuordnung entfernt“-Mails gehen weiter sofort. Regeln `lib/spiel-aenderung-sammeln.ts`, Daten `…-daten.ts`, Tests `spiel-aenderung-sammeln(-db).test.ts`. Keine Schalter (Betreiber). Neue Aufrufer der beiden Funktionen bekommen das Sammeln automatisch. Keine Sammelmail an Admins bei geänderten manuellen Terminen, `/hilfe` bekommt keine Bottom-Navigation (beides entschieden). Umgekehrt ändert der
   (tägliche) Hallenplan-Import Zeit/Halle/Ergebnis eines verknüpften Termins eines Vereins mit
   eingeschalteter Übernahme NICHT mehr (sonst setzt er öffentlich schon gemeldete Verlegungen
   zurück, beide Wege überschrieben sich stündlich inkl. Mails).
   Tests mit `withTenant` brauchen ein Mock von `@/db` (der App-Treiber ist Neon/WebSocket).
   **Abschalten des Hallenplan-Imports:** `vereine.hallenplan_import_aus` (Schalter je Verein in
   `/system/abgleich`, nur Systemadmin; abschaltbar nur bei eingeschalteter Übernahme UND ohne
   Handlungsbedarf, gemeinsame Prüfung `lib/abgleich-handlungen.ts`). Dann überspringen der nuLiga-
   Hallenplan-Cron, der handball.net-Teamimport und der Sofortimport beim Speichern der Hallen-IDs diesen
   Verein; vorhandene Termine/Dienste bleiben. Folge: Freundschaftsspiele/Turniere müssen von Hand
   angelegt werden (automatische Pflege in Entwicklung, steht so auch in Einstellungen/Hilfe).
   Die Abgleich-Seite ist bewusst schlank (nur offene Punkte, Schalter, aktuelle Vergleiche). Der Bericht (`berechneHallenplanAbgleich`) rechnet NUR für aktive Vereine (je Verein mehrere Abfragen nacheinander; die vielen automatisch angelegten Outreach-Vereine in Vorbereitung ließen die Seite ins Zeitlimit laufen, 14.10.2026); Einzelaktionen nutzen `berechneAbgleichFuerVerein`.
   Ort-Abweichungen werden einzeln geprüft ("Ort übernehmen" mit Mail an Betroffene / "Ort geprüft" =
   `termin.liga_ort_bestaetigt`); Import-Termine sind im Kalender nicht bearbeit-/löschbar.
   Standard von `liga_uebernahme_aktiv` ist jetzt an und `hallenplan_import_aus` ebenfalls an (= Import aus) für NEUE Vereine (Migrationen 0072/0073; neue Vereine brauchen nur die Vereins-ID plus "Eure Spielhallen", keine Hallen-ID); bestehende Vereine schaltet der
   Systemadmin einzeln ein. Einstellungen/Hilfe sind an die Zusammenführung angepasst: die Vereins-ID
   genügt. Seit 13.10.2026 hat kein Verein mehr den Hallenplan-Import an (Betreiber): der Bereich "Hallenplan-Import (Hallen-ID)"
   in den Einstellungen und `nuligaEinstellungenSpeichern` sind entfernt, Vereine tragen keine Hallen-ID mehr ein. Gespeicherte
   Werte, Spalten, Crons und der Schalter in `/system/abgleich` bleiben (der Import überspringt Vereine mit `hallenplan_import_aus`).

## handball.net-Sitzung und Fehlerschutz (01.11.2026)

`handball-net/client.ts` ist der gemeinsame Client für Liga- UND Hallenplan-/Teamimport.
Frische Startseite (`no-store`, `no-cache`) -> Meta-Tag `client-token` + Cookies -> API mit
`x-client-token`; ehrlicher User-Agent. Kein HMAC-Nachbau der internen Server-Signaturen.
Kurzer Sitzungscache und serielle Queue nur pro Instanz, kein verteiltes Rate-Limit.
Allgemeiner 403 = Abbruch; nur explizites `CLIENT_TOKEN_EXPIRED` erneuert einmal. Keine Tokens,
Cookies oder Rohantworten loggen. `holeTeamsDesVereins` nutzt nur den belegten `/api/new/teams`;
`/api/new/teams/clubs/<ID>` liefert Vereinsdetails, keine Teamliste. `holeAlleSeiten` bricht bei
Überschreitung des Limits ab. Löschabgleich im `handball-net-sync.ts` nur für erfolgreiche,
vollständige Teamabrufe (`diagnose`), bei nachgelagerten Parsefehlern gar nicht. Quellen-Test:
Saisonliste optional (sichtbar, kein Ausfallalarm); Folgetests trotzdem mit Ersatz-Datumsfenster.
Testverein bevorzugt mit erfolgreichem Sync (`NULLS LAST`), Formatfehler nicht als leer überspringen.
Tabellenantworten enthalten alle Spieltagsstände: höchste `round` wählen, doppelte Teams ablehnen.
Tests: `handball-net/client.test.ts`, `handball-net-sync.test.ts`, `quellen-test.test.ts`.

## Überwachung der Abgleiche (18.10.2026)

Cron `/api/cron/sync-ueberwachung` (`vercel.json`, 07:50/10:50/13:50/16:50/19:50 UTC) prüft die Abrufe und mailt die Systemadmins (`lib/sync-ueberwachung.ts` rein/getestet: `pruefeSync` → Befunde, `entscheideMeldung` → wann gemeldet wird; Daten und Versand in `sync-ueberwachung-daten.ts`, Mail über `mailAnSystemAdmins`). Geprüft werden NUR aktive Vereine ohne Demo: nuLiga und handball.net je Verein (kein erfolgreicher Abruf seit 24 h = `spiele_synchronisiert_am`/`handball_net_synchronisiert_am`, oder 3 Fehler-Läufe in Folge in `liga_sync_lauf`; ein frisch angelegter Verein zählt 24 h nicht; beachte: der Zeitstempel wird bei einem wegen des Zeitlimits unvollständigen Lauf NICHT gesetzt, ein dauerhaft unvollständiger Verein erscheint also hier), NDR-Seiten (`liga_quelle_abruf`: letzter Versuch fehlgeschlagen und seit 6 h kein Erfolg, gruppiert je Liga), die Übernahme (`liga_uebernahme_geprueft_am` > 24 h bei eingeschalteter Übernahme) und die Ansetzung (neueste `ansetzung_geprueft_am` > 24 h). Schwellen stehen in `SCHWELLEN`; die Nachtpause der Crons (21–5 UTC) ist darin berücksichtigt, neue Quellen/Crons brauchen eine eigene Regel mit Test. Meldelogik: jeder Befund einmal, bei weiteren Betroffenen sofort wieder, sonst höchstens täglich als Erinnerung, „wieder in Ordnung“ einmal; der Meldezustand liegt in `liga_quelle_abruf` (Quelle `ueberwachung`, nur adminDb, keine eigene Tabelle). `?nurPruefen=1` liefert den Zustand als JSON ohne Mail/Zustandsänderung (für einen externen Wächter wie Hermes, mit `CRON_SECRET`); `/system/sync` zeigt dieselben Befunde. **Aktiver Quellen-Test (01.11.2026):** die Prüfungen oben sehen nur Zeitstempel veralteter Daten und können „Quelle antwortet nicht / Format geändert“ nicht von „Cron lief nicht“ unterscheiden. Cron `/api/cron/quellen-test` (stündlich :20, 5–21 Uhr UTC, `lib/quellen-test.ts` + `quellen-test-daten.ts`) ruft je Quelle wenige echte Seiten ab und prüft sie mit unseren Parsern: handball.net (`/api/new/seasons`, Teamliste eines echten Vereins über `holeTeamsDesVereins`, Wettbewerbe und Spiele eines Teams = dieselben Aufrufe wie der Sync), nuLiga/HHV (`clubTeams`, `clubInfoDisplay` eines aktiven Vereins), NDR (Spieltag 1 von 1. und 2. HBL). Testverein = aktiver Verein mit der Quelle, bevorzugt zuletzt erfolgreich synchronisiert; ohne einen wird der Schritt übersprungen (weder Erfolg noch Fehler). Stand je Prüfung in `liga_quelle_abruf` (Quelle `quellentest`, `meta.fehlerInFolge`); `pruefeSync` meldet für Pflichtprüfungen (Saisonliste ausgenommen) ab 2 Fehlschlägen in Folge einen Befund `quellentest-<quelle>` mit Fehlertext (z.B. „HTTP 403“ oder „keine Spiele lesbar“). Von Hand: `/system/sync` → „Quellen jetzt testen“ (speichert nichts) oder `/api/cron/quellen-test?nurAnzeigen=1`. Der Test-Cron stößt danach selbst die Überwachung an (Meldung sofort statt erst beim nächsten der fünf Überwachungs-Läufe). `NUR_ANZEIGE` (`sync-ueberwachung.ts`) listet Prüfungen, die nur angezeigt werden und allein keinen Alarm auslösen. Neue Quelle = neue Prüfung in `quellen-test.ts` mit Test.
Nicht überwacht: ICS-Sync, Rundenspiel-Sync, Wochenübersicht, Zahlungs- und Outreach-Crons (kein belastbarer Zeitstempel). Tests: `sync-ueberwachung.test.ts`, `sync-ueberwachung-db.test.ts` (Postgres).

## Spielbericht-Link / Live-Ticker (Stand 04.10.2026, Analyse ohne Zugriff auf nuLiga)

- `liga_spiel.meeting_id` (nuLiga-Meeting-ID) gab es schon; neu: `liga_spiel.bericht_url` = Pfad+Query des
  `…MeetingReport`-Links aus dem Spielplan (`parsers/spielzeilen.ts` `berichtPfad`, keine Domain gespeichert).
  `baueBerichtUrl` (`nuliga/verbaende.ts`) setzt die Domain aus dem Verband davor; `SpielKarte` zeigt daraus
  "Spielbericht bei nuLiga". Beides wird NUR aus dem Spielplan-Link gelesen, nuLiga zeigt ihn offenbar erst, wenn
  der Spielbericht angelegt ist (deshalb auch das "0:0"-Platzhalterverhalten) — für Spiele davor ist `meeting_id` leer;
  ein Backfill ist ohne weitere Quelle nicht möglich, der Sync füllt es von selbst, sobald nuLiga den Link zeigt.
- `lib/liga-spiel-status.ts` (`spielPhase`): Anzeige-Phase aus gespeicherten Daten, bewusst OHNE "live".
- **nuScoreLive (Live-Ticker, vom Betreiber verifiziert):** eigene SPA `https://hbde-live.liga.nu/nuScoreLive/` mit
  Hash-Routen `#/groups/<GROUP>` und `#/groups/<GROUP>/meetings/<MEETING>` (`baueLiveStaffelUrl`/`baueLiveSpielUrl`
  in `nuliga/verbaende.ts`; Gruppen-ID kommt aus `bericht_url` (`&group=`), Meeting-ID aus `meeting_id`). `SpielKarte`
  zeigt "Live-Ticker" (nur 60 Min vor bis 4 h nach Anwurf, solange das Ergebnis nicht genehmigt und das Spiel nicht abgesagt ist, auch bei „verlegt“: `liveTickerRelevant`) + "Spielbericht" (nur wenn ein Ergebnis angezeigt wird, also nicht bei Zwischenstand; über `lib/match-provider.ts`, `quelleFuer`). Eine Meeting-ID heißt NICHT, dass
  das Spiel live ist. Es gibt keinen verifizierten "LIVE"-Status, nur die Vermutung `laeuftVermutlich` (liga-spiel-status.ts: kein oder noch nicht genehmigtes Ergebnis, nicht abgesagt/verlegt, Spielbericht NICHT nötig (nuLiga zeigt den Link oft erst nach dem Anwurf, 17.10.2026) (nuLiga zeigt den Zwischenstand als "vorläufig") + Anwurf höchstens 90 Min her; dann Badge "Live", Label "live" (auf Wunsch des Betreibers ohne Altershinweis; Sync ist stündlich), kein Sieg/Niederlage-Streifen) (bleibt nur eine Vermutung).
- **Zwischenstände werden nie als Ergebnis gezeigt** (`istZwischenstand`, liga-spiel-status.ts): nuLiga zeigt während des Spiels den laufenden Stand als nicht genehmigtes Ergebnis, bei stündlichem Sync wirkt er sonst wie ein Endstand. NUR ein genehmigtes Ergebnis (`ergebnisBestaetigt`) wird als Zahl gezeigt (Betreiber 18.10.2026, nach einem 8:7 als „vorläufig“ bei einem längst mit 44:24 beendeten Spiel: nuLiga sagt nicht, ob ein nicht genehmigter Stand laufend, veraltet oder endgültig ist, und die Spielplan-Spalte kann lange veraltet bleiben; die Regel „nach 90 Min zeigen“ aus PR #446 war deshalb falsch). Ein nicht genehmigter Stand: `istZwischenstand` = Anwurf höchstens 3 h her (= Ende des Live-Fensters: danach wird nicht mehr nachgeladen, der Stand ist der letzte bekannte) (`ZWISCHENSTAND_FENSTER_MS`) → Karte zeigt „Läuft gerade“ (bis 90 Min) bzw. „Ergebnis folgt“ statt der Zahl; Favoriten-API liefert dann `tore: null`, `formKurve`, Statistik und Spielbericht-Link ignorieren es. Erst nach 3 h (nie genehmigt; war zunächst 48 h, dann 12 h, Betreiber 18.10.2026) steht er mit „vorläufig“ da. Listen: nur in den ersten 90 Min (`laeuftMitStand`) steht das Spiel unter „Heute“/anstehend, danach bei den Ergebnissen mit „Ergebnis folgt“. `holeLiveKandidaten` (Live-Fenster) wählt Status „geplant“/„verlegt“ UND „gespielt“ ohne genehmigtes Ergebnis (der Parser setzt bei jeder Zahl „gespielt“; sonst würde ein Spiel mit gespeichertem Zwischenstand im Fenster 75–180 Min nie nachgeladen und die Genehmigung käme erst mit dem stündlichen Sync). Umsetzung (12.10.2026): `ergebnisHinweis` (`liga-spiele-hilfen.ts`) liefert "Läuft gerade" / "Ergebnis folgt" (auch: heutiges Spiel OHNE Ergebnis, Anwurf > 90 Min her, 17.10.2026) / "Ergebnis ausstehend" (vergangenes Spiel ohne Ergebnis, bleibt `AUSSTEHEND_TAGE` = 14 Tage sichtbar, statt zu verschwinden); `istVergangen(s, jetzt)`/`istAnstehend` zählen ein laufendes Spiel (Zwischenstand) NIE als Ergebnis, es steht unter "Heute" (`sammleVereinsSpiele().heute`, Startseite des Vereins) und als "Läuft gerade" auf der Mannschaftsseite. SpielKarte, `/meine` (Favoriten-API liefert `hinweis`) und die Mannschaftsübersicht nutzen dieselbe Logik. Mannschaftsseiten haben die Bottom-Bar ("Teams" aktiv), einen Mannschaftswechsler (`team-wechsler.tsx`, natives `<select>`) und "Zurück" über die Historie (Tabs/Wechsler nutzen `replace`). Tippflächen mindestens 44 px, keine Schrift unter 12 px. Analyse und Aufgabenliste: `docs/MOBILE_APP_AUDIT.md`, `docs/MOBILE_IMPROVEMENT_ROADMAP.md` (Branch `docs/mobile-app-audit`).
- **handball.net-Liveticker (17.10.2026, nur Link-Fallback):** Bisher gab es in der App für KEINE Quelle eine eigene Tickeransicht, nur Links auf die Originalticker (nuLiga nuScoreLive, NDR `spielstatistik`). Für handball.net-Spiele (`quelle = handball_net`) verlinkt `handballNetQuelle.liveUrl` im Live-Fenster (`liveTickerRelevant`) auf die Spielseite `https://www.handball.net/match/<liga_spiel.externe_id>?season_id=<Saison aus dem Spielcode>` (`handball-net/ticker-link.ts`; Format im Browser belegt, Tab "LIVETICKER" ist dort; ein Direktlink auf den Tab ist NICHT belegt). Die Spiel-ID ist `externe_id` (Spielliste der API, Zuordnung weiter über `spielcode`, nie über Namen). Ticker-EREIGNISSE sind NICHT umgesetzt: ein Endpunkt/Schema wurde nicht belegt (die Sandbox erreicht handball.net nicht, Proxy 403) und nichts wird geraten. Unser Parser speichert Ergebnisse nur bei `is_finished` (kein Zwischenstand). Statusmapping (`mappeStatus`): `is_finished` = gespielt, `is_sanction` = nicht angetreten, „Pendiente" (ausstehend, steht auch bei ALLEN künftigen Spielen) bleibt "geplant" — als "gespielt" gemappt ließ es am 18.10.2026 alle künftigen Spiele unter "Letzte Ergebnisse" erscheinen (`gespielt` zählt in `ERGEBNIS_STATI` als Ergebnis). `/system/handball-net-diagnose` (nur Systemadmin, nur auf Knopfdruck, Personendaten ausgeblendet) zeigt die rohe Spielantwort der bekannten Spielliste und kann einen einzelnen `/api/`-Pfad abrufen, den der Browser im Tab LIVETICKER nachweislich benutzt; danach lassen sich Schema/Aktualisierung belegen. Offen: Nutzungsbedingungen/Freigabe des DHB für den Ticker-Endpunkt klären (auch für Spielpläne/Ergebnisse liegt KEINE ausdrückliche Zusage des DHB vor, es wurde nur kein Verbot gefunden; Betreiber 01.11.2026).
- **Abgeschlossene Spiele je Quelle (17.10.2026, tatsächlich unterstützt):** `SpielQuelle.berichtLabel`/`berichtUrl` (`match-provider.ts`) steht nach dem Spiel, sobald ein Ergebnis angezeigt wird. **nuLiga:** Endstand, Halbzeitstand (aus dem Spielplan-Link), "Spielbericht" = der von nuLiga gelieferte Link (offizieller Bericht bei nuLiga, nur wenn nuLiga ihn zeigt); keine Ereignisse, Aufstellungen, Torschützen gespeichert. **NDR (1./2. HBL):** Endstand, Halbzeitstand, "Spielbericht" = NDR-Seite `spielstatistik-NNNN` (laut Betreiber zuerst Ticker, danach Bericht; Inhalt nicht geprüft); keine Ereignisse gespeichert. **handball.net:** nur Endstand (bei `is_finished`), KEIN Halbzeitstand (Feld nicht belegt), Link "Spielseite bei handball.net" auf `/match/<externe_id>?season_id=<Saison>` (dort laut Betreiber-Prüfung Spielinfo + gespeicherter Liveticker-Verlauf, z.B. Spiel 392192 mit 89 Ereignissen). Der PDF-Spielbericht (`handball360.isquad.de/dhb_acta_completa_pdf.php?id_partido=<ID>`) ist nur für EIN Spiel als Dialog-Ziel beobachtet: Existenz je Spiel, Inhalt, Dauerhaftigkeit und Nutzungsbedingungen sind NICHT geprüft, deshalb wird er nicht abgeleitet und nicht verlinkt. Ereignis-Verlauf in der App: nicht umgesetzt (Endpunkt unbelegt, siehe oben). ACHTUNG Datenschutz: Torschützen/Strafen/Aufstellungen sind Personendaten (in der Jugendbundesliga Minderjährige); die Repository-Regel "Personendaten nie persistieren" gilt für alle Quellen. Vor jeder Ereignisanzeige mit Namen muss der Betreiber entscheiden (z.B. nur Vereinsnamen/Spielstand/Typ ohne Namen, oder nur Link zum Original). Die Spielkarte zeigt den Halbzeitstand, wenn die Quelle ihn liefert.
- **Live-Fenster (17.10.2026):** nuLiga zeigt den Spielbericht-Link (= Live-Ticker) oft erst kurz vor/nach dem Anwurf, der stündliche Sync hätte ihn bis zu 1 h zu spät geholt. Der Cron `/api/cron/liga-live` (alle 5 Min, 5–21 Uhr UTC, an allen Wochentagen (seit 05.11.2026, Verlegungen liegen oft unter der Woche), `vercel.json`; `lib/nuliga/live-fenster.ts`) lädt NUR Mannschaften mit einem Spiel im Fenster: ohne Meeting-ID von 30 Min vor bis 60 Min nach Anwurf (je Mannschaft höchstens alle 4 Min), Endstand (noch nicht genehmigt) 75–180 Min nach Anwurf (alle 14 Min); nur aktive Vereine, nur nuLiga, Status "geplant", "verlegt" oder "gespielt" ohne genehmigtes Ergebnis (gespeicherter Zwischenstand; 18.10.2026: bei "verlegt" steht der neue Termin, nuLiga lässt das "v" auch nach dem Spiel stehen; auch die Dringlichkeit `bewerteSpieltagsNaehe` zählt ein vergangenes verlegtes Spiel ohne Ergebnis als offen). Er nutzt `synchronisiereSpiele(…, { nurTeilnahmeIds, erzwingen })`: Teil-Lauf OHNE Protokoll und OHNE Stempel am Verein (der reguläre Sync sieht den Rest weiter als fällig). Ohne passendes Spiel keine nuLiga-Abrufe.
- Liga-Sync von Hand: Systemseite `/system/sync` (Button, optional ein Verein; gleiche Logik wie der Cron, ohne CRON_SECRET); Häkchen "Alles neu laden" = `erzwingen` übergeht Fälligkeits-Intervall und 30-Minuten-Sperre (17.10.2026), sonst meldet er oft "nichts fällig". **Automatisch bis fertig (21.10.2026):** `synchronisiereFaellige` liefert jetzt `{ ergebnisse, vollstaendig }` statt eines nackten Arrays (`vollstaendig` = alle für diesen Lauf ausgewählten Vereine erreicht, das Budget hat gereicht) — alle Aufrufer (beide Cron-Routen, `/system/sync`, Test) angepasst. Der Button "Automatisch bis alle Vereine durch sind" (`sync-formular.tsx`, Client-Komponente) ruft dafür die neue, redirect-freie Action `ligaSyncSchritt` wiederholt vom Browser aus auf, bis `vollstaendig` true ist, ein Fehler kommt oder die Sicherheitsgrenze (`MAX_DURCHLAEUFE` = 30) erreicht ist — kein manuelles Mehrfachklicken mehr nötig, v. a. bei "Alles neu laden" ohne einzelnen Verein (viele fällige Vereine sprengen das 255-s-Budget eines einzelnen Laufs).
- NICHT umgesetzt: `getLiveState` (Interface in `match-provider.ts`, nuLiga-Implementierung fehlt absichtlich), Spielstand/
  Events, Cache, Detailseite. Der Daten-Endpunkt der SPA ist nicht verifiziert (die Sandbox erreicht weder
  `hhv-handball.liga.nu` noch `hbde-live.liga.nu`; Domain-Freigabe oder Netzwerk-Tab-Daten der SPA nötig). Spiele ohne
  angelegten Spielbericht haben noch keine `meeting_id` und damit keinen Live-Link.

## Feedback (Systemadmin)

`/system/feedback` zeigt die Rückmeldungen aus dem Header-Button, offene zuerst; „Als erledigt markieren“ / „Wieder öffnen“ setzt `produkt_feedback.erledigt_am` (Migration 0113, nur über `adminDb`, `feedbackErledigtSetzen`). Erledigte stehen eingeklappt darunter. „Antworten“ klappt ein Textfeld auf: `feedbackBeantworten` schickt per `sendMail` eine Mail an die Person (Adresse aus der DB, nie aus dem Formular; Inhalt `lib/feedback-antwort-mail.ts`, Sie-Form, Zitat der Rückmeldung, `replyTo` = Systemadmin) und markiert auf Wunsch gleich als erledigt; das Mailprogramm-Fallback (mailto) bleibt als kleiner Link.

## Admin-Statistik

`/admin/statistik` (früher Abschnitt auf `/admin/dienste` = "Offene Dienste", gehört dort nicht hin): Spielbilanz je Mannschaft
über ALLE Spiele (Heim + Auswärts + Freundschaft) aus den öffentlichen Liga-Daten (`lib/spiel-statistik.ts`,
`holeMannschaftsBilanzenAlleSpiele`); ohne Liga-Daten Rückfall auf die alte Heimspiel-Bilanz aus dem Hallenplan.
Zwischenstände laufender Spiele (`istZwischenstand`) und Nichtantritte zählen nicht.
„Top Funktionsträger“ + Tabelle „Dienste je Funktionsträger“ (`#funktionstraeger`, 20.10.2026): je Person geleistete (Termin vorbei) und eingetragene (künftige) Dienste, aufgeteilt nach Rolle, Filter `?saison=2026/27` (GET-Formular; Saison nach `saisonLabel`, unbekannte Saison = alle). Rechnung rein in `lib/funktionstraeger-dienste.ts` (getestet), Laden in `holeFunktionstraegerDienste` (`dienste-statistik.ts`; `users` ohne RLS: immer mit Vereinsfilter). Enthält alle Personen mit aktiver Rolle (auch 0/0). Excel-Export `/admin/statistik/export?saison=` (Route, auch lesende Admins; `funktionstraeger-dienste-excel.ts`, Summen + je Rolle zwei Spalten).

## Auswertung & Export, Hallenspielplan (Stolpersteine, 09.11.2026)

Bildschirm, Excel und PDF der Auswertung laufen über EINE Funktion (`holeTermineFuerAuswertung` → `schiedsrichterName` usw.): nie eine zweite Aufbereitung bauen. Zeitraum rein in `lib/auswertung-zeitraum.ts`: „Bis“ gilt einschließlich des ganzen Tages (bis Beginn des Folgetags exklusiv, `berlinTagesbeginn` aus `training-ausfall.ts`, exakt auch am Tag der Zeitumstellung; `parseBerlinDatumZeit` ist dort eine Stunde falsch), `pruefeZeitraum` meldet „Bis vor Von“ an den Datumsfeldern (Exporte 400). Schiedsrichter der Verbände (handball.net) erscheinen mit „(Verband)“. PDF (`termin-pdf.ts`): Zellen brechen um und werden nie mit „…“ gekürzt, Spalte „Begegnung“, nach einem Seitenumbruch wird der Tag wiederholt; nach jeder Änderung ein PDF erzeugen und ansehen. Hallenspielplan-Filter (`rundenspiel-filter.ts`): Mannschaft nach stabiler ID (nie nach dem Namen, viele heißen gleich), Halle über `hallenSchluessel` (Schreibvarianten = eine Halle), Heim/Auswärts aus den eingetragenen Spielhallen.

## Einteilungen: Überschneidung und Abmeldung (09.11.2026)

Dieselbe Person darf nie zur selben Zeit an zwei Terminen eingeteilt sein (Befund Echtverein: zwei Spiele um 13:00 als Zeitnehmer). Regel rein in `lib/einsatz-konflikt.ts` (Ende des Termins, sonst 90 Min.; Turnierspiele ohne Ende nur bei gleichem Beginn; Anschließen erlaubt), DB-Prüfung `pruefeKeineZeitUeberschneidung` (`lib/zuordnung.ts`) in ALLEN Einteilungswegen (Admin `zuordnen`, Schiri-/Zeitnehmer-/Ordnerwart, öffentliche Eintragung Zeitnehmer/Ordner, `selbstAnmelden`); neue Einteilungswege müssen sie aufrufen. Nicht abgedeckt: eigene Dienste (Dienstwart, `eigene-dienste-eintragung`), Auto-Übernahme aus handball.net. Abmeldung: Profil → Meine Termine zeigt „Abmeldung anfragen“ je eigener Einteilung (künftig); Schiedsrichter-Anfragen gehen an den Schiedsrichterwart (`holeSchiedsrichterwarteOderAdminEmails`, Entscheidung `schiedsrichterAbmeldungGenehmigen/Ablehnen`, Karte „Abmeldeanfragen“). Reine ICS-Zuordnung (`icsSchiedsrichterId`) ist keine `termin_zuordnung` und lässt sich nicht abmelden. **Sichtbarkeit (03.12.2026, Betreiber fand eine Anfrage nicht):** `holeOffeneAbmeldeanfragen` (`lib/offene-selbsteintragungen.ts`) liest ALLE Bereiche in einer Abfrage (Ordner, Zeitnehmer/Sekretär, Schiedsrichter, eigene Dienste; vorher fehlten Schiri und eigene Dienste in der Admin-Übersicht), Bereich → Wart-Seite über `ABMELDE_WART_SEITE`. Angezeigt: Admin-Übersicht (Entscheidung über die Action des Bereichs), oben im Profil für Admins/zuständige Warte (`components/abmeldeanfragen-karte.tsx`, Link auf `#abmeldung-<zuordnungId>`) und auf jeder Wart-Seite gelb direkt bei der Person im Termin (`components/abmeldeanfrage-hinweis.tsx`); „Nur offene“ zählt Termine mit offener Anfrage mit (`brauchtWart`). **Aufbau der Wart-Seiten:** oben nur Entscheidungen (Abmeldeanfragen, Selbsteintragungen) und Termine; Eintragungslink, Personen mit ihren Einsätzen und Bedarf pro Mannschaft stehen unten unter „Seltener gebraucht“, JEDER einzeln eingeklappt (`components/einklapp-karte.tsx`, `<details>`; Eintragungslink offen solange nicht aktiviert; ein Anker wie `#selbsteintragung` klappt beim Sprung auf).

## Besetzung "Vollständig" und definierte Dienste

Ein Termin gilt im Admin-Kalender (Badge "Vollständig"/"Offen") und in "Unbesetzte Termine" (Dashboard) nur als vollständig, wenn
Schiedsrichter (falls vom Verein zu stellen), Zeitnehmer/Sekretär UND alle vom Verein definierten Helferdienste (Ordner,
Kioskdienst, Kassierer: Bedarf > 0 laut `bedarfFuer`, nicht für die Mannschaft abgeschaltet) ihren Bedarf erreichen.
Dasselbe Maß wie die Liste "Offene Dienste" (`berechneOffenePosten`).
Bedarf je Termin überschreiben: Zeitnehmerwart (`zeitnehmer_bedarf_override`, gilt für Zeitnehmer UND Sekretär) und Ordnerwart (`ordner_/kioskdienst_/kassierer_bedarf_override`, Migration 0094, `ordnerBedarfUeberschreiben`)
setzen pro Termin einen Wert (auch 0), null = Standard. `bedarfFuer(…, bedarfOverride, …)` bekommt den Override der jeweiligen Rolle über `bedarfOverrideFuer(termin, rolle)` — jeder Aufruf muss das tun, und jede
Abfrage, die Termine für `bedarfFuer` lädt, muss alle vier Override-Spalten mitselektieren (sonst gilt still der Standard).

## Klickbare Elemente

`globals.css` (Basis-Ebene) gibt allen `button:not(:disabled)`, `[role="button"]` und `summary` den Hand-Cursor (Tailwind 4 lässt Buttons sonst beim Standard-Cursor, z.B. Kalendertage und Einträge sahen nicht klickbar aus). Neue klickbare Elemente, die KEIN Button/Link/`summary` sind
(z.B. ein `div` mit `onClick`), brauchen `role="button"` oder `cursor-pointer`.

## Dark Mode (Hell/Dunkel/Automatisch)

Klasse `dark` auf `<html>` (Variante `@custom-variant dark` in `globals.css`, `.dark`-Variablen dort). Ein Inline-Skript im Root-Layout setzt sie
VOR dem ersten Zeichnen: gespeicherte Wahl (`localStorage` `hp-theme` = `light`|`dark`), sonst Geräte-Einstellung (`prefers-color-scheme`,
reagiert live auf Änderungen). Umschalter "Automatisch / Hell / Dunkel" (`components/theme-umschalter.tsx`) in der globalen Fußzeile;
Wahl liegt nur im Browser (kein Konto). Neue Farben immer über die Design-Tokens (`bg-background`, `text-muted-foreground` ...) oder mit
`dark:`-Variante, nie feste Hellfarben. Fan-Seiten (`.fan`, Vereinsfarbe) haben eine eigene Dunkel-Variante `.dark .fan` (fan-rahmen.tsx).

## Eigene Vereinsfarbe (öffentliche Seite)

`liga_verein.farbton_eigen` (nur der Farbton 0-359, Migration 0077): der Admin wählt sie unter Einstellungen → Öffentliche Vereinsseite → Farbe
(Farbwähler, `lib/liga-farbe.ts` `hexZuFarbton`; Grau/Weiß/Schwarz werden abgelehnt). Vorrang: eigene Farbe vor Logo-Farbe
(`liga_verein_logo.farbton`) vor Standard aus dem Slug (`holeVereinsDesign`). Sättigung/Helligkeit legt `FanTheme` fest (lesbar in Hell/Dunkel);
die Version in `holeVereinsDesign` enthält die eigene Farbe, damit Icon-URLs der Web-App neu geladen werden.

## Vereins-Gesundheit (Systemadmin)

`/system/gesundheit`: je Verein "lebt / ruhig / inaktiv / nie benutzt" (letzte Aktivität = max aus `users.letzte_aktivitaet_am` und `letzter_login_am` über alle
Personen des Vereins: ≤ 7 Tage lebt, ≤ 30 ruhig), "online jetzt" (Aktivität ≤ 5 Min), Personen/Admins/schon angemeldet/mit Rolle, Mannschaften, künftige
Termine, Einteilungen (±30 Tage) und eine Einrichtungs-Checkliste (Admin angelegt + angemeldet, AVV, Mannschaften, Funktionsträger mit Rolle, künftige
Termine, öffentliche Seite). Nur Kennzahlen/Zeitstempel (`lib/verein-gesundheit.ts`, Bewertung rein in `verein-gesundheit-bewertung.ts`). Die
Aktivität schreibt `requireSession` über `markiereAktivitaet` (`lib/aktivitaet.ts`): eine bedingte Anweisung, höchstens alle 5 Minuten, nach der Antwort
(`after`); Systemadmins im Treuhand-/Support-Kontext zählen nicht als Aktivität des Vereins. Migration 0078.

## Mögliche Duplikate bei Funktionsträgern

`/admin/funktionstraeger` schlägt Personen mit sehr ähnlichem Namen als Duplikat vor (`lib/funktionstraeger-duplikate.ts`). „Zwei verschiedene Personen“ (`personenAlsVerschiedenBestaetigen`, `kein-duplikat-actions.ts`) speichert das Paar in `funktionstraeger_kein_duplikat` (Migration 0123, `verein_id` + RLS, Paar ungeordnet mit `ordnePaar`, im Mandantentrennungs-Test); es wird danach nicht mehr vorgeschlagen (`ohneBestaetigteVerschiedene`). Die Action prüft, dass beide Personen zum eigenen Verein gehören (`users` hat keine RLS).

## Zeitnehmer/Sekretär = EINE Funktion

In der Oberfläche gibt es nur "Zeitnehmer/Sekretär" (Anlegen, Rolle hinzufügen, Filter, Excel-Import, Anzeige als eine Rolle, Deaktivieren/Aktivieren gemeinsam);
in der DB bleiben es die zwei Rollen-Zeilen `zeitnehmer` + `sekretaer` (so laufen Zuordnung, Besetzung, Selbsteintragung unverändert). Die Umrechnung steht rein in
`lib/funktionstraeger-rollen.ts` (`expandiereRollenTypen`: die Sammelrolle UND jede der beiden Einzelrollen ergibt beide; `fasseRollenZusammen` für die Anzeige).
Neue Stellen, die Rollen anlegen, müssen `expandiereRollenTypen` nutzen. Das Lizenz-Datum wird beim Ergänzen der zweiten Rolle vom Partner übernommen.
Migration 0093 hat den Bestand einmalig angeglichen (wer nur eine der beiden hatte, bekam die andere dazu; Rollen mit unterschiedlichem Aktiv-Status bleiben unberührt).
Die öffentliche Eintragung (`/eintragen/[token]`) wählt die Aufgabe (Zeitnehmer ODER Sekretär) je Termin.
Die Logik der öffentlichen Selbsteintragung (Zeitnehmer/Sekretär UND Ordner/Kioskdienst/Kassierer) steckt EINMAL in `lib/selbsteintragung.ts` (`selbstEintragenMehrfachOeffentlich`/`…Eingeloggt`, getestet in `selbsteintragung.test.ts`); `zeitnehmer-eintragen|ordner-eintragen/[token]/actions.ts` sind dünne Hüllen, die nur Rollen, Token-Spalte und die Besetzungs-/Doppelrollen-Prüfung (Zeitnehmer: harte Sperre, Ordner: Warnung) mitgeben. Änderungen an der Eintragung gehören in die Lib, nicht in die Hüllen. **Rollen sofort aktiv (20.10.2026, Betreiber):** wer sich über den öffentlichen Link mit E-Mail oder eingeloggt einträgt, bekommt die Rolle SOFORT aktiv (neu angelegt oder von inaktiv aktiviert, `loeseIdentitaetPerEmailAuf` in `zuordnung.ts`, `selbstEintragenMehrfachEingeloggt`); der zuständige Wart bekommt nur eine Info-Mail (`neueSelbstregistrierungInhalt`, Betreff „Neue Selbstregistrierung (Rolle aktiviert)“), bei einer Fremdeintragung spricht er die Person an oder löscht sie in `/admin/funktionstraeger`. Eine schon aktive Rolle löst keine Mail aus. Der Trainer-Link (`/trainer-eintragen/…`) bleibt dagegen bei inaktiv + Freischaltung durch den Admin. Oberfläche (18.10.2026): Nicht eingeloggte sehen oben eine Wahl „Mit Zugang“ / „Ohne Zugang“ (`components/eintragungs-weg.tsx`, reiner Browser-Zustand ohne Neuladen, Vorauswahl „Ohne Zugang“); „Mit Zugang“ zeigt nur den Login-Link-Kasten und dämpft den Rest (inert), „Ohne Zugang“ nur den Namens-Weg.

## Wart-Onboarding („So legst du los“)

Jede Wart-Seite (`/profil/schiedsrichterwart|zeitnehmerwart|ordnerwart|dienstwart`) zeigt oben die Karte `components/wart-onboarding.tsx` mit 2–3 Schritten
und einem Tipp je Rolle (`lib/wart-onboarding.ts` rein/getestet: Personen vorhanden, Eintragungslink aktiv, erster Termin besetzt — alles aus Daten, die die Seite
ohnehin lädt, keine Extra-Abfrage; Wart ohne Admin-Rechte bekommen nur Ziele auf derselben Seite, keine Admin-Links). Sie verschwindet, wenn alle prüfbaren Schritte
erledigt sind, oder per „Ausblenden“ (`wartOnboardingAusblenden`, Cookie `hp_wart_onboarding`, Pfad `/profil`, nur dieses Gerät, keine DB). Neue Wart-Funktion mit
eigenem Einstieg: Schritt in `wartSchritte` ergänzen, Anker (`#selbsteintragung`, `#termine`) und Hilfe-Abschnitt nicht vergessen. Hilfe: `/hilfe#warte`.
**Starthilfe in den Mails:** `lib/rollen-hinweise.ts` (rein/getestet) liefert für Wart-Rollen (Link zur eigenen Seite + Hinweis auf „So legst du los“, Button führt per
`/login?redirect=…` nach dem Login dorthin) und Trainer (was sie im Profil sehen, Info-Mail bei Verlegungen) zusätzliche Zeilen. Eingebunden in `willkommensInhalt(…, rollenTypen)`
(neuer Zugang: `createFunktionstraeger`, Aktivieren einzeln/Bulk, Excel-Import, Mannschaft mit Trainer) und `rollenHinzugefuegtInhalt` (zusätzliche Rolle einer bestehenden Person,
admin/actions.ts, Typen über `typenAusLabels`). Neue Rolle mit eigener Seite: Eintrag in `WART_SEITEN`.

## Training: Ausfälle und freie Hallenzeiten (Stand 16.10.2026, Wunsch eines Interessenten)

Wochenplan (`trainingszeit`) bleibt unverändert; ein Ausfall gilt nur für EIN Datum (`training_ausfall`, Migration 0106, `verein_id` + RLS, unique je Trainingszeit+Datum, Test in `tenant-isolation.test.ts`). Melden/Zurücknehmen nur Admin
(Schreibzugriff) oder Trainer DIESER Mannschaft (`darfAusfallMelden`), nur für noch nicht beendete Trainings am passenden Wochentag (`pruefeAusfallDatum`); Actions `app/profil/training/actions.ts`, Seite `/profil/training`
(14 Tage, "Freie Hallenzeiten"). Rechnung rein in `lib/training-ausfall.ts` (deutsche Zeit, Tag als "YYYY-MM-DD"). Mail an ALLE aktiven Trainer des Vereins außer der meldenden Person (`training-ausfall-mail.ts`, `after()`, nur beim
ersten Melden bzw. wenn die Rücknahme wirklich etwas löschte). Entscheidung Betreiber 16.10.2026: erstmal alle Trainer, KEIN Vereins-Schalter für die Mail; persönlicher Schalter `users.training_ausfall_hinweise_aktiviert` (Default an,
Profil → Benachrichtigungen nur für Trainer, Abmelde-Art `training-ausfall`). Der Extra-Punkt „Training“ ist ein eigener Vereins-Schalter `vereine.training_fuer_alle_sichtbar` (Einstellungen → Training, Default aus): ohne ihn sehen nur
Admins und Trainer ihn (`darfTrainingSehen`, `sehenTrainingPunkt` für Layout/Navigation). Auf der öffentlichen Seite nur über den eigenen Schalter `training_oeffentlich` (Abschnitt "Öffentlicher Reiter Training" unten). Demo: ein ausgefallenes Training (2. Herren), Schalter für alle an. Hilfe `#training`. Noch offen (nächste Stufen):
(erledigt am 16.10.2026: Vereinstermine, Gesamtkalender, Plätze mit Saison, siehe unten).

## Vereinstermine (Sitzungen) mit Sichtbarkeit und Zu-/Absage (Stand 16.10.2026, Wunsch eines Interessenten)

Tabellen `vereinstermin`/`vereinstermin_sichtbar`/`vereinstermin_antwort` (Migration 0107, `verein_id` + RLS, Test in `tenant-isolation.test.ts`). Je Verein ein Schalter `vereine.vereinstermine_aktiv` (Default aus; Einstellungen → Vereinstermine, Anker
`#vereinstermine`): aus = Seiten 404 bzw. Hinweis, kein Menüpunkt, keine Mails, kein ICS-Eintrag; Daten bleiben. Anlegen/Ändern/Löschen nur Admin (Schreibzugriff) auf `/admin/vereinstermine`; alle Personen sehen ihre Termine und antworten auf
`/profil/vereinstermine` (Menüpunkt im „Mehr“, Button und Karte „Rückmeldung steht aus“ auf `/profil`). Regeln rein in `lib/vereinstermine.ts`: `darfVereinsterminSehen` (Admins immer; „alle“; „admins“; „auswahl“ = Rolle (`ROLLEN`, Zeitnehmer/Sekretär und Warte als
Gruppe) oder namentlich), `pruefeVereinstermin`, `fasseAntwortenZusammen`, `aenderungen`, `istAnstehend`. Laden in `vereinstermine-daten.ts` (`user` hat keine RLS: Personen immer mit Vereinsfilter, ausgewählte Personen werden gegen den eigenen Verein
geprüft, `nurEigenePersonen`). Antworten (`vereinsterminAntwortenSetzen`): nur wer den Termin sehen darf, nur bei `antwort_abfrage`, nur vor dem Beginn, eine neue Antwort ersetzt die alte; Namen sehen nur Admins (Übersicht je Termin), alle anderen die Zahlen.
Mails (`vereinstermin-mail.ts`, über `after()`, abbestellbar: Abmelde-Art `vereinstermin`, persönlicher Schalter `users.vereinstermin_hinweise_aktiviert`, im Profil nur sichtbar, wenn die Funktion an ist): Einladung beim Anlegen (Haken „Eingeladene
per Mail informieren“), bei Änderung Einladung an neu Hinzugekommene und Änderungsmail (nur bei Titel/Beginn/Ende/Ort) an die übrigen, beim Löschen Absage an Zusagende/„Vielleicht“ (nur für künftige Termine). Entscheidung Betreiber 16.10.2026: Sichtbarkeit einstellbar, Teilnahme-Antworten möglich.
Vereinstermine stehen im persönlichen ICS-Abo (`holeVereinsterminFuerIcs`, UID `verein-<id>`). Nie auf der öffentlichen Seite. Demo: Trainersitzung (nur Trainer) und Arbeitseinsatz (alle) mit Antworten. Hilfe `#vereinstermine`.
**Wiederholungen (Migration 0108):** `vereinstermin.serie_id` + `wiederholung` (woechentlich | zweiwoechentlich | monatlich = n-ter Wochentag, der 5. fällt in kurzen Monaten auf den letzten). Eine Serie besteht aus EINZELNEN Zeilen (höchstens `MAX_SERIEN_TERMINE` = 52, Rechnung
rein in `lib/wiederholung.ts`: deutsche Wanduhrzeit, Uhrzeit bleibt über die Zeitumstellung), damit Sichtbarkeit und Zu-/Absagen je Termin unverändert funktionieren. Anlegen: `wiederholung` + `bis` (Pflicht bei Serie), EINE Einladungsmail zum ersten Termin mit Serien-Satz. Bearbeiten: nur dieser Termin oder
`folgende` (Tage bleiben, Uhrzeit/Dauer/Ort/Titel/Sichtbarkeit werden übernommen, EINE Änderungsmail); Löschen: `scope=folgende` löscht diesen und alle folgenden (eine Absage je Person). Profil und „Rückmeldung steht aus“-Karte zeigen je Serie nur die nächsten drei (`kuerzeSerien`), der Admin alle.
Noch offen: nichts Geplantes mehr in dieser Reihe.

## Gesamtkalender (Spiele, Training, Vereinstermine) und Menü (Stand 16.10.2026)

Der Kalender ist der EINE Einstieg für alles, was im Verein stattfindet (Betreiber 16.10.2026: zu viele getrennte Stellen verwirrten). `MonatsKalender` bekommt zusätzliche Eintragsarten über `KalenderEintrag.art` ("training" | "vereinstermin", dazu `ausgefallen`, `detailText`,
`detailHref`, `detailLinkText`); die Daten liefert `lib/kalender-ergaenzung.ts` (`holeKalenderErgaenzung`, Ansicht "admin" | "profil"), eingemischt mit `mischeNachZeit` (`lib/kalender.ts`). Training: Admin-Kalender alle, Profil Admins und (bei `training_fuer_alle_sichtbar`) alle Personen alle, sonst Trainer die ihrer
Mannschaften; Vereinstermine nur nach `darfVereinsterminSehen`. Filter `?zeige=spiele,training,verein` (`kalender-arten.ts`, `KalenderFilter`; der Monatswechsel hängt `abfrageZusatz` an). Die Wochenübersicht-Mail (`lib/wochen-digest.ts`) mischt dieselben Ergänzungen ein (Ansicht "profil": Trainings der eigenen Mannschaften, Vereinstermine) und geht nur, wenn es Einsätze, Vereinstermine oder ein ausfallendes Training gibt (`istDigestNeuigkeit`; reguläre Trainings allein lösen keine Mail aus). Das ICS-Abo nutzt `holeEigeneTermineFuerIcsExport` (Spiele/Dienste, dazu Vereinstermine, keine Trainings).
Menü (Stand 18.10.2026, thematisch gruppiert, siehe Abschnitt „Admin-Navigation“): Übersicht · Kalender · Spielbetrieb · Dienste · Verein · Auswertung; die Profil-Buttons „Training“/„Vereinstermine“ entfallen, beide stehen unter „Mehr“ (Profil-Navigation) und sind aus dem Kalender-Eintrag erreichbar.
Neue Eintragsart im Kalender: in `KalenderEintrag.art` + `holeKalenderErgaenzung` + `KALENDER_ARTEN` ergänzen, Hilfe `#kalender` anpassen.

## Admin-Navigation (Stand 18.10.2026)

EINE Quelle für Desktop und Handy: `lib/admin-navigation.ts` (`baueAdminNavigation`, `mobileNavigation`, Test `admin-navigation.test.ts` prüft Gruppen, Add-on-Sichtbarkeit, doppelte Ziele und dass jedes Ziel eine Seite hat). Aufbau: Direktlinks Übersicht · Kalender, dann Gruppen **Spielbetrieb** (Spiele & Turniere, Mannschaften, Trainingsplan), **Dienste** (Offene Dienste, Funktionsträger, Abschnitt „Dienste einteilen“ mit den Wart-Seiten nur für volle Admins), **Verein** (Vereinstermine nur mit Schalter, Mitglieder nur mit Add-on), **Auswertung** (Statistik, Auswertung & Export); eine Gruppe ohne sichtbare Einträge entfällt. Einstellungen, Profil und Hilfe gehören zum Konto: Desktop = Zahnrad/Profil/Hilfe rechts im Kopf, Handy = Abschnitt „Einstellungen & Konto“ im „Mehr“-Sheet. Handy-Tabs: Übersicht, Kalender, Spiele (`mobilTab`), das Sheet zeigt dieselben Gruppen (nie ein Eintrag doppelt). Neue Admin-Seite: in `GRUPPEN` (bzw. `KONTO`) eintragen, bei Add-on/Schalter `nur` setzen und die Option in `baueAdminNavigation` ergänzen; Hilfe-Texte nennen den Pfad als „Gruppe → Seite“ (z.B. „Verein → Mitglieder“).

## Frei gewordene Zeiten belegen (Stand 16.10.2026, Betreiber: „wer zuerst bucht“)

`training_belegung` (Migration 0110, `verein_id` + RLS, Test in `tenant-isolation.test.ts`): eine andere Mannschaft nutzt die Zeit eines ausgefallenen Trainings. UNIQUE je `trainingszeit_id`+`datum` entscheidet bei gleichzeitigen Buchungen („wer zuerst bucht“, keine Freigabe durch
einen Admin). Action `trainingBelegen` (`app/profil/training/actions.ts`): nur wenn ein Ausfall besteht, Datum gültig (Wochentag, nicht vorbei, Saison), `darfBelegen` (`lib/training-belegung.ts`: Admin für jede andere Mannschaft, Trainer für ihre eigenen, nie die ausfallende selbst). `trainingBelegungAufheben`: buchende Mannschaft oder Admin, Mail „wieder frei“ an
ALLE Trainer. `trainingAusfallZuruecknehmen` bei belegter Zeit: nur Admin (`ausfallRuecknahmeErlaubt`), die Belegung wird mitgelöscht und die Trainer der buchenden Mannschaft informiert. Mails `lib/training-belegung-mail.ts` (Abmelde-Art `training-ausfall`, derselbe persönliche Schalter wie beim Ausfall). UI: Modal `components/zeit-belegen-dialog.tsx`
auf `/profil/training` (oben unter „Freie Hallenzeiten“ und je Training), Kalender zeigt „belegt von …“. Integrationstest der Actions: `app/profil/training/actions.test.ts` (Postgres). Demo: eine freie und eine belegte Zeit. Hilfe `#training`.

## Öffentlicher Reiter „Training“ in der Fan-App (Stand 16.10.2026)

Ausnahme von „Training nie öffentlich“, nur ausdrücklich eingeschaltet: `vereine.training_oeffentlich` (Migration 0111, Default aus, Einstellungen → Training, Schalter nur sichtbar/aktiv, wenn der Verein eine öffentliche Vereinsseite hat; derselbe Formular-Submit wie `training_fuer_alle_sichtbar`). Seite
`/verein/[slug]/training` (404 ohne Schalter, wie jede nicht vorhandene Seite), Reiter in `VereinsNav` nur mit `mitTraining` (vier statt fünf Spalten, kleinere Symbole bei fünf; die Mannschafts-Zuordnung der Leiste sucht den Reiter "/mannschaften" über den Pfad, nicht über den Index). Sicherheits-/Datenschutzregel: `lib/training-oeffentlich.ts` ist
eine WHITELIST (Mannschaft, Tag, Uhrzeit, Ort, ausgefallen) — nie Grund, Notizen, Buchungen, Personen; Test prüft die Schlüssel. Daten über `adminDb` mit ausdrücklichem `verein_id`-Filter (`lib/training-oeffentlich-daten.ts`, öffentliche Seite ohne Anmeldung). Favoriten über `mannschaft.liga_mannschaft_id`
(ohne Verknüpfung kein Favoriten-Treffer, Filter-Gruppe aus Name/Altersklasse). Sitemap nur mit Schalter. Wer neue Felder öffentlich zeigen will: in der Whitelist ergänzen UND den Test anpassen, Datenschutzseite/`/app-hilfe#training` prüfen. Hilfe `/hilfe#training` und `/app-hilfe#training`.

## Plätze mit Saison (Beachhandball, Stand 16.10.2026)

`halle` ist der EINE Ort für Trainings (Halle ODER Platz): `art` ("halle" | "platz", nur Wortwahl "Platz frei"/"Halle frei", `ortWort`) und optionale Saison `saison_von_monat`/`saison_bis_monat` (Migration 0109, beide oder keiner, von > bis läuft über den Jahreswechsel, `istInSaison`/`pruefeSaison` in
`lib/trainingsplan.ts`). Der Wochenplan bleibt unverändert; außerhalb der Saison gibt es keine Trainings des Ortes: `konkreteTrainings`/`trainingsImZeitraum` bekommen dafür eine `SaisonPruefung`, `pruefeAusfallDatum` lehnt Ausfälle außerhalb ab. Wer neue Stellen baut, die konkrete Trainings berechnen, muss die Saison
mitgeben (Training-Seite, Kalender-Ergänzung, Ausfall-Action tun es). Verwaltung im Trainingsplan („+ Halle / Platz“, Bearbeiten-Dialog, `OrtFelder`). Demo: „Beachplatz am Stadion“ (April bis Oktober) mit einem Beachhandball-Training. Hilfe `#trainingsplan`.

## Hilfe: wo Nutzer sie finden

Zwei Hilfeseiten: `/hilfe` (eingeloggt: Erste Schritte, Rollen, Kalender, Bedarf, Zuordnung, Mails, Statistik, Support; mit Inhaltsverzeichnis und Anker je Abschnitt)
und `/app-hilfe` (öffentlich, für Spieler/Eltern/Fans: Verein finden, App installieren, Favoriten, Live/Ergebnis folgt/vorläufig; in `publicRoutes`, verlinkt in
der Fußzeile für Besucher und auf der Startseite). Neue Funktion → Abschnitt mit Anker ergänzen UND dort, wo die Frage entsteht, ein
`<HilfeHinweis anker="…" />` (`components/hilfe-hinweis.tsx`) auf die Seite setzen (bisher: Kalender, Funktionsträger, Offene Dienste, Statistik, Mannschaften).

## Statistik-Reiter der öffentlichen App

Vierter Bereich `/verein/[slug]/statistik` (Reiter "Statistik" in `components/liga/vereins-nav.tsx`, 4 Spalten in der Bottom-Bar): Vereins-Kennzahlen und eine Karte je
Mannschaft (`components/liga/statistik-karte.tsx`): Bilanz, Siegquote, Tore, Heim/Auswärts, Tore pro Spiel, Form, höchster Sieg, torreichstes Spiel und (nur nuLiga, ab 3 Spielen mit
Pausenstand) Halbzeit-Auswertung. Rechnung rein in `lib/spiel-statistik.ts` (`berechneMannschaftsKennzahlen`); es zählen nur Spiele mit Ergebnis, nicht Zwischenstände
(`istZwischenstand`) und Nichtantritte. Keine Personendaten. Filter und Favoriten wie bei den anderen Bereichen (`GefilterteListe`).
Der Admin sieht dieselben Mannschaftskarten unter `/admin/statistik` ("Mannschaften im Detail", `holeMannschaftsKennzahlenAlleSpiele`).
Erweiterung (Schritt 2): Karte je Mannschaft hat zusätzlich Saisonverlauf (Punkte 2/1/0 nach jedem Spiel, SVG-Kurve) und "Duelle" (je Gegner Hin-/Rückspiel über die
Teamtable-ID, auch ausstehende); die Ergebnis-Seite zeigt oben "Diese Woche in Zahlen" (`berechneWoche`, Mo-So deutsche Zeit, jedes Spiel einmal). WICHTIG: `liga_spiel` enthält nur Spiele
der EIGENEN Mannschaften (nuLiga: Team-Portrait, handball.net: Abfrage mit team_id) — ein Tabellenverlauf (Platz je Spieltag) braucht alle Spiele der Staffel und damit einen erweiterten Sync.

## nuLiga-Vereinsindex und automatische Einrichtung (Systemadmin)

`nuliga_vereinsindex` (Migration 0079, nur `adminDb`, `app_user` ohne Zugriff) enthält ALLE Vereine des Verbands aus der nuLiga-Vereinssuche
(`clubSearch?federation=HHV`, Startseite → je Bezirk eine Seite; `parsers/vereinsuche.ts`, bewusst über Links statt Tabellenpositionen:
Anker mit `club=` = Verein, Anker mit `regionName=` = Bezirk). WICHTIG: die sichtbare Vereinsnummer (z.B. 14194) ist NIE die interne
club-ID (z.B. 76446) — nur die ID aus dem Link zählt, `nummer` wird getrennt geführt. Befüllt vom Cron `/api/cron/nuliga-vereinsindex` (wöchentlich
sonntags 3:20 UTC, Frist 45 s, `lib/nuliga/vereinsindex.ts`; ein Teillauf löscht nie, nur ein vollständiger Lauf entfernt Veraltetes) oder per Button.
`/system/vereine`: Suche im Index → "Automatisch einrichten" (`vereinAusNuligaEinrichten`): Verein in Vorbereitung anlegen, `liga_verein` mit
club-ID, Vereinsseite lesen (`parsers/vereinsinfo.ts`: Whitelist Name/Nummer/Gründung/Website/Stammvereine/Hallen — nie Telefon, E-Mail,
Anschrift, Ansprechpartner), Hallen als "Eure Spielhallen" vorschlagen, Mannschaften/Spiele laden, Termine anlegen; Ergebnis als Checkliste
(`einrichtung-status.ts`: ✓ automatisch / ! prüfen / ✕ Fehler) und im Vereinsprotokoll. Das Logo kommt dabei gleich mit (siehe unten). Die Fixtures `vereinsuche-bezirk.html`/`vereinsinfo.html` sind nach Beschreibung NACHGEBAUT, nicht von der echten Seite:
die Parser sind gegen die echte Struktur NICHT verifiziert (Warnungen statt Absturz) — sobald echtes HTML vorliegt, Fixture ersetzen.
Vom Betreiber bestätigt (09.10.2026): die nuLiga-Vereinssuche (Index, Automatisch einrichten) funktioniert. Unregistrierte Vereine haben keine öffentliche Seite/Favoriten (die liga_*-Tabellen hängen an einem registrierten Verein).

**Vereinslogo aus nuLiga (`lib/nuliga/logo.ts`):** Der Bildpfad (`…/wr?wodata=…`) wird bei JEDEM Abruf frisch aus der Vereinsseite gelesen (`parsers/vereinsinfo.ts`
`findeLogo`: Bild über die nuLiga-Bilderauslieferung, bevorzugt alt-Text = Vereinsname = `logoSicher`; ein einziger unklarer Kandidat wird nur als "bitte prüfen"
vorgeschlagen, mehrere unklare (Werbebanner) werden nie geraten). `wodata` ist NICHT stabil und wird nie als ID benutzt. Download nur über
`holeNuligaBild` (`client.ts`): nur https auf den Hosts aus `VERBAENDE`, nur `/wr?wodata=` (`istErlaubteNuligaBildUrl`, SSRF), Weiterleitungen nur auf ebenfalls freigegebene URLs,
Content-Type nur als Hinweis (nuLiga darf `application/octet-stream` liefern), entscheidend sind die Magic Bytes (`lib/bildtyp.ts`: png/jpeg/gif/webp, nie die Endung), höchstens 2 MB. Das Logo wird UNVERÄNDERT gespeichert (kein Zuschneiden/Quadrat/Neukodieren;
nur geprüft: `pruefeOriginalLogo`) in `liga_verein_logo` (Postgres bytea, KEIN Blob-Dienst; Spalte `mime`, Migration 0082; Uploads bleiben normalisierte PNGs), ausgeliefert über `/verein/[slug]/logo` mit gespeichertem MIME-Typ (nie Hotlink), Anzeige überall `object-contain`. Migration 0080: `liga_verein_logo.quelle` ("upload" | "nuliga"), `quell_pfad`, `quell_hash` (SHA-256 der Originaldatei),
`abgerufen_am`; `liga_verein.logo_geprueft_am`, `logo_auto_aus`. Regeln: ein hochgeladenes Logo (`quelle = upload`) wird nie überschrieben; entfernt der Verein sein Logo, wird `logo_auto_aus`
gesetzt (nicht neu holen; ein Upload hebt es auf); gleicher Hash = kein Neuverarbeiten und kein neuer Cache-Buster (`aktualisiert_am` bleibt); jede Prüfung setzt `logo_geprueft_am`.
Cron `/api/cron/nuliga-logos` (wöchentlich sonntags 3:50 UTC, je Verein höchstens alle 7 Tage, Frist 40 s). Ohne Logo: Avatar mit Initialen (`components/liga/vereins-avatar.tsx`,
`vereinsInitialen`), nie ein kaputtes Bild; in der Vereinssuche (`/verein`, Startseite) angezeigt. Die Fixtures sind nachgebaut (siehe oben), die Bild-Erkennung gegen die echte Seite UNGEPRÜFT.

**Hallen auf der nuLiga-Vereinsseite:** kein Tabellenfeld, sondern ein Abschnitt "Hallen" mit Links (`findeHallen` in `parsers/vereinsinfo.ts`): ein Element, dessen ganzer Text "Hallen" ist, danach die Links bis zur
nächsten Überschrift bzw. zum Zeilenende der Tabelle; mit Nummer in Klammern zählen nur diese. `bereinigeHallenname` entfernt NUR eine abschließende `(Zahl)` (Nummer separat in `hallenNummern`). Die Struktur ist aus
der Beschreibung abgeleitet, nicht verifiziert — `/system/nuliga-diagnose` (nur Systemadmin, schreibt nichts) zeigt je club-ID Hallenabschnitt, Rohtexte, Logo-src, HTTP-Status, Content-Type, Größe und erkannten Bildtyp.

## Verein ansprechen (Instagram, von Hand)

Für Vereine in Vorbereitung zeigt `/system/vereine` unter "Verein ansprechen (Instagram)" (`components/verein-ansprechen.tsx`) einen Nachrichtenvorschlag (`lib/verein-ansprache.ts`
`ansprachetext`: Verein, Vorschau-Link, Beta-Phase/kostenlos, Gültigkeit, Absender = `ANSPRACHE_ABSENDER` ("Dennis"), durchgehend in der Sie-Form; bearbeitbar), "Text kopieren", "Instagram öffnen"
(`normalisiereInstagram`: nur Namen nach `[A-Za-z0-9._]`, fremde Adressen abgelehnt) und "angeschrieben am"/Notiz. Gesendet wird bewusst NIE automatisch (Instagram erlaubt keine automatisierten Erstnachrichten).
Die Notizen liegen in `verein_kontakt` (Migration 0083, nur `adminDb`, `app_user` ohne Zugriff — nie auf der mandantenfähigen Tabelle `verein`, der Verein darf sie nicht sehen); Protokoll "ansprache_angeschrieben".
Wenn sich die Konditionen ändern (Ende der Beta, Preis), den Text in `ansprachetext` anpassen.
**Schalter für die automatische Ansprache (17.10.2026):** `/system/ansprache` steuert den Cron `/api/cron/vereins-outreach` über `system_einstellungen` (Migration 0112): `outreach_aktiv` (aus = der Cron legt keine Vereine an und schickt keine Erstmail), `outreach_pro_lauf` (Ziel angeschriebener Vereine je Lauf, 1–20, Standard 5, zwei Läufe am Tag; `lib/outreach-einstellungen.ts`) und `outreach_nachfass_aktiv` (Erinnerung nach 7 Tagen + Instagram-Nachfass; das Inaktiv-Setzen läuft immer, es verschickt nichts). Die Route liest sie bei jedem Aufruf, Änderungen wirken beim nächsten Lauf. Rechtliche Prüfung unaufgeforderter Erstnachrichten bleibt offen.

**nuLiga-Diagnose (`/system/nuliga-diagnose`)** zeigt je club-ID: Club Page (HTTP, finale URL, Cookies nur als Namen), Stammdaten (VNr., Gründungsjahr, Website), Hallen (raw, bereinigt, Nummer, Quelle `club-page`), Logo
(img-src, aufgelöste URL) mit ZWEI Abrufen zum Vergleich (A wie der echte Download; B mit Browser-User-Agent, Referer und den Cookies der Vereinsseite) inkl. Weiterleitungskette, finalem Host, Content-Type, Content-Length, Bytes, ersten 32 Bytes (hex), erkanntem Format
(auch HTML/SVG, `beschreibeFormat`), Textvorschau/HTML-Titel bei Nicht-Bildern, dazu maskierte (E-Mail/Telefon) HTML-Auszüge um "Hallen"/"VNr"/"Gründung"/"www", alle `<img>`-Tags und den Quelltext zum Kopieren. Der echte Download meldet bei einer HTML-Antwort
"Logo-URL liefert HTML statt Bild" (statt "unbekanntes Format"). SVG ist bewusst noch NICHT erlaubt (Skripte): erst nach der Diagnose entscheiden, dann nur mit Bereinigung bzw. restriktiver Auslieferung (CSP `sandbox`).

**Befund aus der echten Diagnose (club=76446, 06.10.2026):** (1) Das Logo (`wr?wodata=…`) liefert OHNE die Cookies der Vereinsseite HTTP 200 mit 0 Bytes und ohne Content-Type; mit Cookies + Referer (und Browser-User-Agent) ein
PNG. Der echte Import holt deshalb die Vereinsseite mit `holeNuligaSeiteMitKontext` (Cookies `nusportingress`/`routeid_nuligahbde`, nur für den Folgeabruf an denselben freigegebenen Host, nie gespeichert/angezeigt) und lädt das Bild mit
Cookie + Referer (`SeitenKontext` an `holeNuligaBild`/`uebernehmeNuligaLogo`), weiterhin mit dem EHRLICHEN User-Agent (die Diagnose vergleicht A/C/D/B, um zu sehen, ob der User-Agent zusätzlich nötig ist — ungeprüft). 0 Bytes werden als solche gemeldet.
(2) Die `<h1>` der Vereinsseite enthält mehrere Zeilen (Verband, dann Verein): der Vereinsname ist die LETZTE Zeile. (3) Die Hallen werden auf der Vereinsseite erkannt (`findeHallen`, bestätigt). (4) VNr./Gründungsjahr/Website stehen nicht in einer
Zwei-Spalten-Tabelle: sie werden über die Beschriftung im sichtbaren Text gesucht (`VNr.`, `Gründungsjahr`, `Website`); die genaue Struktur der echten Seite ist weiterhin unbekannt (Diagnose-Auszüge liefern sie).

**Echte Struktur der Vereinsseite (clubInfoDisplay, club=76446, aus den Diagnose-Auszügen):** `<h1>` = Verband + `<br />` + Verein; EIN `<p>` mit "VNr.:&nbsp;14194, Gründungsjahr:&nbsp;2019 `<br/>` Stammvereine: A (14133), B (14146) `<br/>`";
"Hallen" als `<b>Hallen</b>` + `<ul><li><a href=".../courtInfo?…">Stadthalle Linden (14151)</a></li>…`; Logo `<img height="100" alt="<Vereinsname>" src="…/wr?wodata=…">`; danach `<h2>Kontaktadresse</h2>` mit einer Ansprechperson (wird NIE gelesen;
die Diagnose entfernt den Bereich per `entferneKontaktbereich`). Fixture: `__fixtures__/vereinsinfo-linden.html` (Strukturabbild, Kontaktdaten erfunden). Stammvereine stehen als Text im selben Absatz (`stammvereineAusHtml`), eine Website (HSG Linden hat keine)
steht entweder mit Beschriftung im Text oder als externer Link im Absatz mit "VNr." (`websiteAusStammdatenAbsatz`) — für die Website-Struktur z.B. von club=54040 fehlen noch echte Auszüge.

**Stammdaten am Verein (`lib/nuliga/stammdaten.ts`, Migration 0084):** `liga_verein.vereinsnummer`, `gruendungsjahr`, `website`, `stammvereine` (ein Name pro Zeile), `stammdaten_gelesen_am` — gelesen von der nuLiga-Vereinsseite beim automatischen Einrichten und im
Logo-Cron (`/api/cron/nuliga-logos`, nur Vereine ohne `logo_auto_aus`). Es wird nur gesetzt, was die Seite zeigt: ein nicht gefundener Wert überschreibt nie einen vorhandenen. Die Website wird immer als `https://` abgelegt (nuLiga liefert oft `http://`).
Mannschaften/Spiele kommen weiterhin über den Liga-Sync (`synchronisiereAlleQuellen`), Hallen als "Eure Spielhallen" (`vereine.eigene_hallen_namen`). Noch nicht angezeigt (öffentliche Vereinsseite zeigt weder Website noch Stammvereine).

**Mannschaften des Vereins aus den Liga-Mannschaften (`lib/nuliga/mannschaften-anlegen.ts`, Migration 0085):** Die vom Liga-Sync geladenen aktiven `liga_mannschaft`-Zeilen werden beim automatischen Einrichten (und danach bei jedem Lauf von
`uebernehmeLigaSpiele`) als Mannschaften des Vereins (Tabelle `mannschaft`) angelegt: Name = eigener Anzeigename sonst Quellname, `altersklasse` im Format des Hallenplan-Imports (`kategorieText`: "Mä/männl.", "mJC" …), `mannschaft.liga_mannschaft_id` = exakter
Verweis (SET NULL beim Löschen der Liga-Mannschaft). NIE umbenennen, löschen oder doppelt anlegen. Modus: Verein ohne Mannschaften -> alle anlegen; früher automatisch angelegt (mind. eine verknüpfte) -> neue Liga-Mannschaften ergänzen; Verein mit eigenen, unverknüpften
Mannschaften -> NICHTS anlegen (keine Dubletten zu selbst gewählten Namen). Neue Liga-Termine werden über den Verweis exakt zugeordnet (`baueMannschaftsAufloeser`: Teamtable-ID + Gruppe -> Teilnahme -> Liga-Mannschaft -> Vereins-Mannschaft; Heimmannschaft zuerst), sonst
wie bisher über den Namen (`findeMannschaft`); bereits angelegte Liga-Termine ohne Mannschaft werden nachträglich zugeordnet (`verknuepfeTermineMitMannschaften`, setzt nur leere Zuordnungen).

**Starthilfe für bereits registrierte Vereine (`/system/gesundheit`):** Aktive Vereine ohne öffentliche Seite (Einrichtungspunkt "Öffentliche Seite" fehlt) bekommen auf ihrer Gesundheits-Karte Vorschläge aus dem nuLiga-Index
(`findeIndexKandidaten`/`suchbegriffeAusVereinsname`, ohne schon vergebene club-IDs) mit "Importieren" (`starthilfeImportieren`, Rückfrage). Es läuft derselbe Ablauf wie bei "Automatisch einrichten"
(`lib/nuliga/einrichtung.ts` `fuehreNuligaEinrichtungAus`, geteilt) — OHNE Treuhand-Zugriff (nur adminDb), still (keine Mail) und nicht zerstörend: vorhandene Spielhallen werden nie überschrieben, Mannschaften nur nach den Regeln aus
`mannschaften-anlegen.ts`, ein eigenes Logo bleibt, Protokoll "starthilfe_nuliga". Ergebnis als Checkliste (`components/einrichtungs-checkliste.tsx`) oben auf der Gesundheitsseite. Der gemeinsame Ablauf schaltet `vereine.liga_uebernahme_aktiv` selbst ein (Protokoll `liga_uebernahme_an`), außer der Verein hat schon Termine aus dem Hallenplan-Import (`ics_uid` `rundenspiel:%`) — dann bleibt sie aus und die Checkliste verweist auf `/system/abgleich`.

## Gemeinsames Spiel-Modell und Spieltags-Sync (`src/lib/sources/`)

`match.ts` = gemeinsames Spiel-Modell (`Match`, Quellen `nuliga` | `handball-net` | `ndr`; Ligen `hbl1`/`hbl2`, je 34 Spieltage, `BUNDESLIGEN`), `normalisierung.ts` (`normalizeNuligaMatch`/`normalizeHandballNetMatch` aus gespeicherten liga_*-Zeilen, `normalizeNdrMatch` aus der Zwischenform),
`identitaet.ts` (Quellen-Identitäten eines Vereins; `verknuepfeExternesTeam` ordnet ein Team einem BESTEHENDEN Verein zu, legt nie einen Verein an, ein Team gehört genau einem Verein; Tabelle `liga_externe_identitaet`, nur adminDb).
`spieltag/` = quellenunabhängiges Gerüst für Quellen mit Spieltagsseiten: `html.ts` (kleiner abhängigkeitsfreier HTML-Baum; `textGetrennt` markiert Elementgrenzen mit " | "), `zeile.ts` (Zeilenerkennung über den sichtbaren Text: Datum, Uhrzeit, Ergebnis, Halbzeitstand, Statuswort),
`types.ts` (Zwischenform = Whitelist, keine Personen), `sync.ts` (`synchronisiereSpieltage` mit `SyncProfil`: nur FÄLLIGE Spieltagsseiten (`rundeFaellig`: nie geholt/Zuordnung geändert, Spieltag heute 10 Min., offene 6 Std., fertige 7 Tage; `?voll=1` nachts), Abruf-Status je Seite in `liga_quelle_abruf` (nur adminDb),
Tabelle von der Seite des aktuellsten begonnenen Spieltags, ein Fehler lässt Daten unberührt, gelöscht werden nur künftige Spiele zugeordneter Teams aus JETZT gelesenen Spieltagen; Mannschaft/Teilnahme/Spiele NUR für zugeordnete Teams, erste Männermannschaft unter `herren::1`, bei Kollision mit einer anderen Quelle getrennt "Männer (2. HBL)").
Kein "0:0" vor dem Anwurf; Live/Pause bleiben unbestätigt (`ergebnisBestaetigt` nur bei "Beendet"). Die frühere Quelle sport.de (HTTP 403) wurde vollständig entfernt (Migration 0089), ebenso opel-hbl.de.

## Aktuelle Quelle der 1./2. Bundesliga: ndr.de (Phase 1, vom Betreiber bestätigt: 1. und 2. HBL laufen)

sport.de antwortete mit HTTP 403 und wurde entfernt. Die Männer-Bundesligen kommen jetzt von den öffentlichen, serverseitig gelieferten Ergebnisseiten von **ndr.de** (kein Login,
keine private Schnittstelle, keine Browser-Tarnung; ehrlicher User-Agent). nuLiga/handball.net bleiben unverändert. Phase 1: Spielplan, Ergebnisse, Halbzeitstände, Tabelle — KEIN Live, keine Spielseiten (`ndrQuelle` in `match-provider.ts` liefert keine Links).

`src/lib/sources/ndr/`: `urls.ts` (1. HBL: `/sport/ergebnisse/handballmaenner-182~_matchDay-<n>.html`, je Spieltag eine Seite; 2. HBL: EINE Saisonseite `/sport/ergebnisse/Alle-Ergebnisse-2-Handball-Bundesliga-<Jahr>-<Jahr+1>%2Chandballmaenner-186.html` mit allen Spieltagen;
`findeSpieltagLinks` liest die `_matchDay-`-Links aus dem HTML selbst, die Diagnose zeigt sie), `parser.ts` (`parseNdrSeite`/`parseNdrSpieltag`: Abschnitte über die Überschriften "N. Spieltag" und "Tabelle N. Spieltag", Zeilen über den sichtbaren Text — nie nth-child/CSS-Klassen; Uhrzeit = Zahlenpaar VOR den Namen,
Ergebnis dahinter, Halbzeit "Halbzeit: d:d" oder "(d:d)"; ein einzelnes Paar hinter den Namen ohne Halbzeit ist die Anstoßzeit; Tabelle: Tordifferenz und Tore in beliebiger Reihenfolge, Beschriftungen wie "2 Spiele" werden entfernt; Logos nur https von ndr.de aus dem tatsächlichen `img/src`),
`client.ts` (nur `/sport/ergebnisse/…`, 1 s Abstand, `mitLaufCache`: dieselbe Seite je Lauf einmal), `sync-profil.ts` (Profil für den gemeinsamen Sync), `lauf.ts`, `diagnose.ts`.
**Der Sync liegt in `spieltag/sync.ts`** (`synchronisiereSpieltage` mit `SyncProfil`: quelle/verband/Adressen/Parser); Zwischenform-Typen heißen `Quell*`.
**Echte Struktur (per Diagnose 06.10.2026 bestätigt):** Abschnitt `<h2>N. Spieltag</h2>` + `<table class="results">`, je Spiel `<tr class="sport-match">` mit `span.date` ("27.08.", ohne Jahr), `div.time`, zwei Teamblöcken (Link `…~_gameplan-mannschafthandball276.html` = **stabile Team-ID** `mannschafthandball276`; `span.nb-xs` = Langname, `span.ob-xs` = Kurzname) und `td.erg` mit `span.finalresult` ("35:27") + `span.interimresult` ("(17:15)"). Die Spieltagsauswahl ist ein `<select>` (wird ignoriert). NDR liefert KEINE Spiel-IDs: Schlüssel `liga-<Startjahr>-<yy>-md<n>-<heim-id>_<gast-id>` (`matchSchluessel`) = `liga_spiel.spielcode`/`externe_id`; Team-Schlüssel = Team-ID aus dem Link (Fallback `name:<slug>`). Ältere Zuordnungen über `name:<slug>` werden beim Sync automatisch auf die Team-ID umgestellt. Die Tabellenzeile enthält Platzierungstext ("Champions League") und Kürzel — der Teamname kommt deshalb aus dem Teamlink (`span.nb-xs`), nicht aus dem Zeilentext. Verunreinigte alte `name:`-Zuordnungen werden beim Sync automatisch auf die Team-ID umgestellt.
Persistenz: `liga_gruppe.quelle = "ndr"`, `verband = "NDR"`, `nuliga_group_id = "<liga>:<saison>"`; Team ↔ Verein über `liga_externe_identitaet` (quelle "ndr", Migration 0088 mit Unique-Index, `verknuepfeExternesTeam`; nie ein automatisch neuer Verein; Vereinslogo hat Vorrang vor dem NDR-Logo, das nur in der Identität liegt).
Status: Ergebnis vorhanden = finished (nur dann `ergebnisBestaetigt`), sonst scheduled bzw. unbekannt, wenn der Termin schon vorbei ist. Cron `/api/cron/ndr-sync?liga=hbl1|hbl2` (tagsüber alle 15 Min., nachts `&voll=1`), holt nur FÄLLIGE Spieltage (Fälligkeit siehe oben) und tut nichts ohne Team-Zuordnung.
Systemseite `/system/ndr` (Reiter "Bundesliga"): Jetzt laden, Teams zuordnen/lösen, "Testimport (nur lesen)" je Liga/Spieltag (Spiele, Teams, Spieltage, aktueller Spieltag, Tabellenzeilen, Parsingfehler, Link-Formen, Bild-Hosts, maskierte HTML-Auszüge).
**OFFEN:** Die Fixtures (`ndr/__fixtures__/`) sind der echten Spielzeilen-Struktur NACHGEBAUT (Tabellenzeile geraten, 2. HBL-Seite nicht im Original gesehen) — echte HTML-Auszüge würden sie ersetzen; bei Layoutänderung zeigt `/system/ndr` → Testimport, was der Parser sieht. Die Vereinsseite nennt NDR in der Quellenzeile (`StandHinweis`). Live-Ticker: der NDR-Link `spielstatistik-NNNN` ist laut Betreiber ein Live-Ticker, `ndrQuelle.liveUrl` zeigt ihn deshalb im Live-Fenster (Karte: "Live-Ticker"), danach als "Spielbericht" (kein eigener Live-Stand, nur der Link). Spielort, Spielseiten, Tabellenverlauf, Caching-Feinschliff folgen später; die 2. HBL-Saisonseite hängt im Pfad an der Saison (`saisonLabel`).

## Beta-Konditionen (Stand 07.10.2026)

`lib/beta-konditionen.ts` hält die Zahlen an EINER Stelle: Ende der Beta fest: 30.11.2026 (Betreiber, 11.10.2026; `ABLAUF_NACH_BETA` zeigt den Ablauf auf `/demo` und in Einstellungen → Vereinsdaten und Rechnung), Beta-Vereine zahlen danach 200 € statt 300 € im Jahr, optional ein Sponsor (Sponsorenbild "Präsentiert von …"): er zahlt ALLES — 200 € im Jahr für den Sponsor-Platz plus den Vereinspreis von 200 €, der Verein zahlt dann nichts. Alle Preise NETTO (zzgl. MwSt.).
Angezeigt auf der Startseite (Infokasten unter den Beta-Plätzen), auf `/registrieren` (Kurztext) und im Ansprache-Text (`ansprachetext`, höchstens 1000 Zeichen). Dazu `KEIN_RISIKO`: vor Ende der Beta kann der Verein einfach absagen, dann wird alles gelöscht und es fallen keine Zahlungen an (Startseite und `/registrieren`). Bei Änderung nur die Konstanten anpassen. Der Badge "Beta · 100% kostenlos" bleibt, solange die Beta läuft.

## Abrechnung / Live-Gang (Stand 07.10.2026, Rechnung von Hand)

Pro Verein (`verein`, Migration 0090): `tarif` ("befreit" | "beta" 200 € | "regulaer" 300 €, netto/Jahr), `sponsor_uebernimmt` (Sponsor zahlt ALLES: Vereinspreis + 200 € Werbeplatz = z.B. 400 € bei Beta; der Verein zahlt dann nichts und bekommt keine Zahlungsmails),
`rechnung_email` + `rechnung_ansprechpartner` (bei der Registrierung abgefragt, im Verein unter Einstellungen → "Vereinsdaten und Rechnung" pflegbar; Anschrift = `strasse/plz/ort`), `zahlung_bis` (bezahlt bis, setzt NUR der Systemadmin), `zahlung_faellig_am` (erste Frist, solange noch nichts bezahlt ist),
`zahlung_sperre_aus` (Sperre aussetzen), `zahlung_mail_marke` (letzte verschickte Mail-Stufe der Periode). Alles Rechnerische rein in `lib/abrechnung.ts` (`betragNetto`, `zahlungsStand`, `startKonditionen`, `vorschlagBezahltBis`, Mail-Stufen), getestet.
Regeln: Beta endet mit dem 30.11.2026 (`BETA_ENDE_ZEITPUNKT`). Vorher registrierte Vereine = Beta-Tester (Standard `tarif = beta`, erste Frist 31.12.2026, Rechnung ab 1.12.); danach registrierte = `regulaer` mit 30 Tagen Zahlungsfrist ab Registrierung
(`legeVereinMitAdminAn` setzt das über `startKonditionen`; nach dem Beta-Ende ist die Rechnungs-E-Mail bei `/registrieren` Pflicht, Startseite/Registrierung zeigen dann den Preis). Je Verein verschiebbar: `/system/abrechnung` → "Erstes Zahlungsziel" (`zahlungszielSetzen` setzt `zahlung_faellig_am`, leer = Standard; Mail-Marke wird zurückgesetzt; ein unbezahlter Verein ist kostenlos, bis das Ziel höchstens 30 Tage entfernt ist; Mails dann: 30 Tage vorher „bald fällig“, nach dem Ziel „überfällig“, 30 Tage danach „gesperrt“, je einmal; ein neues Ziel startet die Zählung neu; der Hinweis steht unter dem Feld). Zahlungsperiode = 12 Monate ab Zahlungsbeginn; "bezahlt bis" schlägt die App vor, der Systemadmin kann es ändern.
Zugang: sofort nutzbar; fällig + 30 Tage Karenz ohne Zahlung = gesperrt (`istVereinGesperrt` in `requireSession` → `/gesperrt`, nicht für Systemadmins/Treuhand; Fehler beim Prüfen sperren nie). "befreit" (z.B. Dutenhofen, TSF) und Vereine in Vorbereitung werden nie gesperrt, Sperre je Verein aussetzbar.
Systemseite `/system/abrechnung` (Reiter "Abrechnung"): je Verein Status, Betrag, Rechnungsdaten zum Kopieren, "Als bezahlt markieren" (Datum), Tarif/Sponsor, Sperre aussetzen; Protokoll im Verein. Cron `/api/cron/zahlung` (täglich 6:10 UTC, `lib/zahlung-erinnerung.ts`): je Periode und Stufe EINE Mail
(1 = ≤ 30 Tage vor Ablauf bzw. erste Rechnung fällig, 2 = überfällig, 3 = gesperrt) an alle Systemadmins und an Vereinsadmins + Rechnungs-E-Mail (nicht abbestellbar). Vereinsadmins sehen im Admin-Bereich einen Hinweis (`components/zahlungs-hinweis.tsx`). "Als bezahlt markieren" schickt dem Verein (Admins + Rechnungs-E-Mail, nie befreit/Sponsor) eine kurze Bestätigung mit dem Datum (`sendeZahlungBestaetigung`, best-effort, Fehler brechen die Aktion nicht ab).
Vorab-Ankündigung: Beta-Vereine (aktiv, `tarif = beta`, kein Sponsor, noch nichts bezahlt) bekommen ab 30 Tagen vor dem Beta-Ende EINE Mail (`betaEndeInhalt`, `sollBetaEndeMailSenden`, Marke `beta-ende:0` in `zahlung_mail_marke`, im selben Cron): Beta endet, ab 1.12. kostenpflichtig (200 € netto), Zugang wird ohne Zahlung deaktiviert (Daten bleiben), Ausstieg über Einstellungen → Gefahrenzone → „Verein löschen“ oder per Mail. Bei geänderten Konditionen den Text anpassen.
**Ansprache nach dem Beta-Ende (15.11.2026):** Outreach-Mail (`outreachInhalt`) und Instagram-Text (`ansprachetext`) stellen sich ab `betaVorbei` (01.12.2026) von selbst auf „14 Tage kostenlos testen, danach 300 €“ um (wie bei vollen Beta-Plätzen, Button „Verein übernehmen“); Tests übergeben `jetzt`, damit sie nicht vom Datum abhängen.
**14 Tage kostenlos testen (17.10.2026, Betreiber):** Registriert sich ein Verein, wenn alle Beta-Plätze vergeben sind oder die Beta vorbei ist (Selbstregistrierung und Outreach-Übernahme, `startKonditionen`), ist er `regulaer` mit `vereine.testphase_bis` = Anlage + `TESTPHASE_TAGE` (14, Migration 0114). In der Testphase ist `zahlungsStand` = `testphase` (nie gesperrt, blauer Hinweis im Admin-Bereich `ZahlungsHinweis`, Badge in `/system/abrechnung`). **Danach SOFORT gesperrt** (`testphase_abgelaufen`, `istVereinGesperrt` → `/gesperrt`, KEINE Karenz), und zwar ohne automatische Zahlungspflicht: auf `/gesperrt` sieht der Vereinsadmin die Konditionen und bestätigt mit „Ich möchte HandballerPate weiterhin nutzen“ (`weiternutzungBestaetigen`, `gesperrt/actions.ts`; Spalte `weiternutzung_bestaetigt_am`, Migration 0115; Nicht-Admins/Treuhand können es nicht). Erst das setzt `zahlung_faellig_am` = heute + 30 Tage (Mail an Systemadmins „Rechnung stellen“ und Bestätigung an den Verein, `sendeWeiternutzungBestaetigt`) und der normale Ablauf beginnt (bald fällig → überfällig → Karenz → gesperrt). Mails an den Verein: 3 Tage vor Ende und beim Ablauf (`testphaseInhalt`, Marke `testphase:1|2`). Der Systemadmin kann die Sperre aussetzen (`zahlungSperreAus`). „Bezahlt“ beendet die Testphase sofort. Beta-Tester sind nie betroffen. Kommuniziert auf Startseite (Button „14 Tage kostenlos testen“, FAQ, Infokasten), `/registrieren`, Übernahmeseite, Outreach-Mail, `/hilfe#kosten` (Text in `TESTPHASE_KURZ`, `lib/beta-konditionen.ts`). Beta-Tester und Bestand haben keine Testphase (`null`).
**Inaktiv setzen (15.12.2026, Betreiber: „wenn jemand seine Rechnung nicht bezahlt“):** AKTIVE Vereine kann der Systemadmin unter `/system/vereine` und `/system/abrechnung` inaktiv setzen: `vereine.status = 'inaktiv'` (+ `verein_kontakt.inaktiv_seit`, Protokoll `inaktiv_gesetzt`; `setzeVereinInaktiv`/`reaktiviereVerein` in `lib/verein-inaktiv.ts`, Demo ausgeschlossen). Wirkung: `zahlungsStand` = `inaktiv` → `istVereinGesperrt` → `/gesperrt` (eigener Text), öffentliche Seite 404 (`holeVerein`; Suche/Sitemap/Favoriten filtern ohnehin `aktiv`), kein Liga-Sync (`sync-cron.ts`), keine Zahlungs-/Crons-Mails (filtern `aktiv`), `sendMail` unterdrückt alle Mails an seine Personen AUSSER dem Login-Link (`auchBeiInaktiv`, sonst sähen sie die Sperrseite nie), Support-Zugriff ungültig. Nichts wird gelöscht. „Reaktivieren“ oder „Als bezahlt markieren“ setzt wieder `aktiv`. Neue Prüfungen auf „übergeben/aktiv“ immer mit `status === "aktiv"`, nie mit `!== "vorbereitung"`. Vereine in Vorbereitung werden weiter nur über `verein_kontakt.inaktiv_seit` inaktiv (Status bleibt `vorbereitung`).
Noch NICHT automatisiert: Rechnungsstellung/-nummer, Sponsor-Rechnungsanschrift (Sponsor wird bei `/system/sponsor` gepflegt, hier nur das Kennzeichen), Zahlungseingang. Beta-Plätze (`betaVereinLimit`, belegt = aktive Vereine): ist das Kontingent voll, erhöht `holeBetaStand` (`lib/system-einstellungen.ts`, Rechnung rein in `lib/beta-plaetze.ts`) das Limit automatisch um einen Platz, bis `BETA_PLAETZE_MAX` = 10 (ein von Hand höher gesetztes Limit wird nie gesenkt). Ist auch das ausgeschöpft, gibt es KEINE Warteliste mehr: `/registrieren` und die Outreach-Übernahme legen den Verein direkt kostenpflichtig an (`startKonditionen(jetzt, betaVoll)` → `regulaer`, 30 Tage Frist), Startseite/Registrierung zeigen dann den regulären Preis. Die Outreach-Mail nennt die freien Plätze (`betaPlaetzeFrei`, im Normalfall „nur noch ein Beta-Platz“) bzw. bei vollem Kontingent den regulären Preis. Die Warteliste-Seite bleibt nur für alte Anfragen.

## Podcast-Aktion (`/podcast`, 19.10.2026)

Nicht verlinkte, nicht indexierte Landingpage (`robots`, noindex, nicht in der Sitemap) für Hörer des Podcasts Handballkäs. Der Link `/registrieren?herkunft=podcast-handballkaes` speichert `verein.herkunft` (Migration 0122); gespeichert wird nur eine bekannte Quelle (`normalisiereHerkunft`, `lib/abrechnung.ts`), alles andere wird verworfen. `rabattFuerHerkunft` = 100 € im ersten Abrechnungsjahr (`betragNetto(…, rabatt)`); die App stellt keine Rechnung, `/system/abrechnung` zeigt den reduzierten Betrag und der Systemadmin lässt den Rabatt in der Folgerechnung weg. Neue Aktionsquelle: Konstante in `beta-konditionen.ts`, `normalisiereHerkunft` und `rabattFuerHerkunft` ergänzen.

## Öffentlicher Demo-Verein (`/demo`)

Interessierte Vereine probieren die Verwaltung (vor allem die Einteilung der Ehrenamtlichen) mit Testdaten aus, ohne Konto: Link `/demo` → "Demo öffnen" meldet OHNE Passwort als
Demo-Admin an (Credentials-Provider `demo` in `auth.ts`, liefert ausschließlich den einen Admin des einen Mandanten, feste IDs in `lib/demo-konstanten.ts`). Es ist ein echter Mandant (RLS, alle
Seiten wie sonst): `vereine.ist_demo = true` (Migration 0095), `status` bleibt dauerhaft `vorbereitung` (unsichtbar, `sendMail` unterdrückt Mails an alle Demo-Personen, kein Beta-Limit, nie gesperrt, `tarif = befreit`);
in Systemlisten wie der Gesundheit wird er ausgeblendet. Testdaten beschreibt `lib/demo-daten.ts` (rein, getestet: Spiele in allen Besetzungsständen, Turnier, Selbsteintragungen, Abmeldeanfrage, deaktivierte Person,
beide öffentlichen Eintragungs-Links aktiv), geschrieben von `setzeDemoVereinZurueck` (`lib/demo-verein.ts`): löscht den Demo-Verein samt Kaskade und legt ihn in EINER Transaktion neu an, Termine relativ zu "jetzt"
(deutsche Zeit). Zurückgesetzt wird jede Nacht (Cron `/api/cron/demo-reset`, 1:30 UTC) und per "Jetzt zurücksetzen" im Demo-Banner (`components/demo-banner.tsx`, Mindestabstand 10 Minuten).
Aktionen, die nach außen wirken, sind im Demo gesperrt (`verbieteImDemo`): Verein löschen, Verbandsseiten/Hallen-IDs/Zusatzquellen, E-Mail-Adresse ändern, ICS-Feed, Feedback. In der öffentlichen Eintragung
wird eine E-Mail im Demo ignoriert (sonst legte jeder Besucher Konten mit fremden Adressen an und erführe, welche Adressen registriert sind). Beim Anlegen/Ändern von Personen (Funktionsträger, Excel-Import, Zeitnehmer-/Ordnerwart "neu anlegen") wird die eingegebene Adresse im Demo durch eine erfundene unter `DEMO_EMAIL_DOMAIN` ersetzt
(`demoSichereEmail`/`demoErsatzAdresse`, deterministisch), und `sendMail` schickt nie an diese Domain. Neue Funktionen, die Mails an frei eingebbare Adressen schicken oder
externe Dienste abrufen, müssen `verbieteImDemo` aufrufen; neue Stellen, die eine eingegebene Adresse als Person speichern, `demoSichereEmail`. Die Demo-Seite ist nicht indexiert (`robots`, `noindex`).

## Systemadmin-Portal: Navigation

`lib/system-navigation.ts` (`SYSTEM_BEREICHE`) ist die EINE Quelle für die Navigation: fünf Bereiche — Übersicht, Vereine (Vereine · Warteliste · Gesundheit), Abrechnung (Abrechnung · Sponsor), Spieldaten (Liga-Sync · Bundesliga · Abgleich · nuLiga-Diagnose),
Betrieb (Feedback · Mail-Test). `components/system-nav.tsx` zeigt oben die Bereiche und darunter die Unterseiten des aktuellen Bereichs; `system/layout.tsx` leitet daraus auch die Bottom-Bar auf dem Handy ab (die ersten vier Bereiche, der Rest unter "Mehr").
Die Seiten liegen unverändert unter `/system/…`. Neue Systemseite: in `SYSTEM_BEREICHE` unter dem passenden Bereich eintragen (Test `system-navigation.test.ts` prüft, dass jede Seite genau einmal vorkommt).

## Gesperrte Stammdaten (Änderungsantrag)

Sobald für irgendeinen Termin des Vereins ein Dienst eingetragen ist (`termin_zuordnung`: vom Admin zugeordnet oder selbst eingetragen, angemeldet oder öffentlich; NICHT die automatische Übernahme `handball_net_uebernommen`; Funktionsträger ohne Einsatz sperren nichts) (`istStammdatenGesperrt`, `lib/stammdaten-sperre.ts`), lassen sich nuLiga-/handball.net-Vereins-ID,
Team-IDs, Zusatzquellen und „Seite entfernen“ nicht mehr selbst ändern (`GESPERRTE_FELDER`; Termine/Dienste hängen daran: mit anderer ID laufen die alten Mannschaften aus und die Spiele kommen als zweite Termine). Zusatzquellen: HINZUFÜGEN ist trotz Sperre erlaubt (06.12.2026, nimmt nichts weg): ein neuer Partnerverein mit angehakten Mannschaften oder weitere Mannschaften zu einer bestehenden Auswahl (`istNurErgaenzung`, `nuliga/zusatzquellen.ts`, geprüft in `zusatzquelleHinzufuegen`; UI `nurHinzufuegen` hält die bisherige Auswahl fest); Abwählen, Entfernen und das Umstellen eines alten Kategorie-/Namensfilters gehen nur per Antrag. Hallen-IDs 1–3 und die Spielhallen-Namen sind seit 13.10.2026 NICHT mehr gesperrt: sie legen nur fest, welche Heimspiele neu angelegt werden, und löschen nie Termine/Dienste (Antragsformular bietet sie nicht mehr an, alte Anträge bleiben genehmigbar). Gesperrt ist nur das ÄNDERN oder Leeren eines
gesetzten Werts (`geaenderteStammdaten`, `lib/stammdaten-felder.ts`); ein leeres Feld zu füllen oder unverändert zu speichern („Jetzt aktualisieren“) geht immer. Die Server Actions in
`admin/(dashboard)/einstellungen/actions.ts` prüfen das über `verbieteGesperrteAenderung` (Systemadmin im Treuhand-/Support-Kontext ist ausgenommen); die Felder sind im UI `readOnly`.
Der Verein beantragt stattdessen mit Grund (`stammdatenAenderungBeantragen`, Tabelle `stammdaten_aenderung`, nur adminDb, Mail an alle Systemadmins, Vereinsprotokoll). Der Systemadmin prüft unter
`/system/aenderungen` (Vereine → Änderungen): „Genehmigen“ setzt die ID-/Hallenfelder sofort (`AUTOMATISCH_ANWENDBAR`; Spiele lädt danach der Cron neu), Zusatzquellen/Sonstiges werden von Hand
umgesetzt; der Verein bekommt eine Antwortmail. Neue Stammdaten-Felder, an denen Dienste hängen: in `STAMMDATEN_FELDER` und `GESPERRTE_FELDER` aufnehmen und die zugehörige Action absichern.

## Startseite des Vereins und "Meine" (öffentliche Fan-App, Stand 12.10.2026)

Die meisten Vereine spielen nur an ein bis zwei Tagen pro Woche: die Vereinsstartseite zeigt deshalb ganz oben am Spieltag "Heute" (`sammleVereinsSpiele().heute`), sonst die nächsten Spiele (`NAECHSTE_ANZAHL`), danach die letzten Ergebnisse. `/meine` ist ein Dashboard aus den Favoriten (localStorage): "Jetzt" (läuft / Ergebnis folgt), "Als Nächstes" (alle Favoriten chronologisch, mit "heute/morgen/in n Tagen"), "Seit deinem letzten Besuch" (Datum des letzten Besuchs nur in `hp_meine_besuch`, kein Tracking), Meine Vereine/Mannschaften. `/api/liga/favoriten` lädt alle Favoriten mit EINER Abfragefolge (`holeMannschaftenGesammelt`, vorher je Verein eine komplette Saison nacheinander). `/sw.js` steht in `publicRoutes` (`proxy.ts`), sonst leitet die Middleware den Abruf anonymer Besucher auf /login um und der Service Worker lässt sich nicht registrieren.

## Einrichtungs-Assistent für neue Vereine (`/admin/einrichtung`, 17.10.2026)

Ein Verein, der sich selbst registriert hat, wird beim ersten Öffnen der Admin-Übersicht (`/admin`) in den Assistenten geleitet, solange kein Spielplan angebunden ist (`sollEinrichtungsAssistentZeigen`, `lib/selbst-einrichtung.ts`; nicht im Demo, nicht im Treuhand-Kontext; „Später“ setzt das Cookie `hp_einrichtung_uebersprungen`, danach bleibt nur die Karte „Erste Schritte“).
Der Admin wählt, wo die Mannschaften gelistet sind (nuLiga / handball.net / „beides, weiß ich nicht“ = beide IDs möglich, mindestens eine), bei nuLiga mit Vorschlägen aus dem Vereinsindex (`findeIndexKandidaten`, Verband HHV) oder eigener ID; `selbstEinrichten` (`einrichtung/actions.ts`) prüft (`pruefeEinrichtungsEingabe`), lehnt IDs ab, die zu einem anderen Verein gehören, und ruft denselben Ablauf wie „Automatisch einrichten“ auf (`fuehreNuligaEinrichtungAus`, jetzt mit optionaler `clubId` und/oder `handballNetClubId`; nur handball.net = ohne Vereinsseite/Stammdaten/Logo). Still (keine Mail), nicht zerstörend, Protokoll `einrichtung_selbst`, Ergebnis als Checkliste. Ist schon eine ID hinterlegt, führt die Seite zu den Einstellungen (spätere Änderung unterliegt der Stammdaten-Sperre). Hilfe `/hilfe#einrichtung-assistent`.

## Registrierung: Duplikat-Prüfung (18.10.2026)

`vereinRegistrieren` (`/registrieren`) legt einen Verein nicht mehr still doppelt an: vor dem Anlegen vergleicht `findeAehnlicheVereine` (`lib/verein-duplikat-daten.ts`, Regel rein in `lib/verein-duplikat.ts` `istAehnlicherName`: Kernwörter ohne Füllwörter wie HSG/TV/e.V., gleich oder eines im anderen enthalten; Tippfehler werden nicht erraten) den Namen mit ALLEN angelegten Vereinen
außer der Demo, egal ob aktiv, in Vorbereitung oder inaktiv (`verein_kontakt.inaktiv_seit`). Bei einem Treffer wird nichts angelegt, die Person wird gefragt (`ergebnis: "aehnlich"`, Formular `registrieren/formular.tsx`; die Eingaben kommen als versteckte Felder zurück, weil React das Formular nach einer Server Action leert; die Rückfrage nennt den Namen, wie der vorhandene Verein in der App heißt (`vorhandene`, höchstens 3; Betreiber 18.10.2026), aber NIE seinen Zustand aktiv/in Vorbereitung/inaktiv). Ein Link „Eingaben ändern“ führt von der Rückfrage zurück zum Formular mit den bisherigen Werten (nur für genau diese Antwort, `bearbeitetErgebnis` in `formular.tsx`). "Ja, das ist unser Verein" (`entscheidung=derselbe`) legt keinen Verein an, die Systemadmins bekommen eine Übernahme-Anfrage (`benachrichtigeSystemAdminsUeberUebernahmeAnfrage`, Antworten per replyTo direkt an die Person; aktiv: an den bestehenden Admin
verweisen, vorbereitet/inaktiv: übergeben bzw. erst reaktivieren). "Nein, ein anderer Verein" (`entscheidung=anderer`) legt wie bisher an, die Registrierungs-Mail an die Systemadmins nennt die ähnlichen Namen. Der nuLiga-Vereinsindex wird nicht verglichen (ein dort gelisteter, nie angelegter Verein ist kein Duplikat). Test: `registrieren/actions.test.ts`.

## Onboarding neuer Vereine (Erste Schritte)

Jede Mail an einen NEUEN Vereinsadmin verweist auf `/hilfe#erste-schritte` (`ersteSchritteZeile` in `lib/willkommens-mail.ts`): Selbstregistrierung und
Warteliste (`adminWillkommensInhalt`, Funktionsträger bekommen weiter `willkommensInhalt` ohne den Hinweis), Übergabe durch den Systemadmin und die
Outreach-Übernahme (beide `uebergabeInhalt`; die Outreach-Übernahme schickt sie zusätzlich zum Login-Link). Die Admin-Übersicht `/admin` zeigt Vereinsadmins
die Karte „Erste Schritte“ (`lib/erste-schritte.ts` rein/getestet, Zähler in `erste-schritte-daten.ts`: Spielplan angebunden, Eure Spielhallen (Namen oder alte
Hallen-ID, ohne sie wird kein Heimspiel angelegt), Mannschaften, Funktionsträger mit Rolle, ein Dienst eingetragen — dieselbe Definition wie die Stammdaten-Sperre), je Schritt mit Link zur Einstellung und zum Hilfe-Abschnitt; sie verschwindet,
sobald alles Nötige erledigt ist (`optional`-Schritte zählen nicht: Spielplan anbinden immer, Spielhallen nur ohne Anbindung; `ersteSchritteZaehlung` liefert „X von Y“, damit ein Verein, der alles von Hand anlegt, nicht bei „1 von 5“ hängt; der Assistent bietet dafür „Ohne Vereins-ID von Hand starten“ = `einrichtungVonHandStarten`). Einstellungsbereiche haben Anker (`EinstellungsBereich id=…`: `oeffentliche-seite`, `dienste-bedarf`, `vereinsdaten`; dazu `#spielhallen`).
Die Mannschaften-Seite blendet die alte handball.net-Team-ID je Mannschaft und die Karte „handball.net-Sync“ aus, wenn `hallenplan_import_aus` gesetzt ist (der
Teamimport überspringt solche Vereine, DHB-Spiele kommen über die Vereins-ID); der Wert wird beim Speichern als verstecktes Feld mitgeschickt (sonst geleert).
`/hilfe` hat seit 14.10.2026 zusätzlich: mannschaften, funktionstraeger (Excel-Import), spielhallen, spielgemeinschaft, gesperrte-ids, eigene-termine, abmeldungen,
trainingsplan, auswertung, kosten, warte (wer sieht die Wart-Seiten, wie kommt man hin, was steht darauf) und zuordnung mit Unteranker
`#selbsteintragung` (eine Seite `/eintragen/…` für beide Links, Teilen, E-Mail optional, Bestätigen, Link neu/deaktivieren); die alten Abschnitte
Hallen-ID/Team-ID je Mannschaft sind entfernt. Die Wart-Seiten (`/profil/…wart`) stehen für volle Admins auch im Admin-Menü (Gruppe „Dienste“, Abschnitt „Dienste einteilen“, gebaut in `lib/admin-navigation.ts`; Liste `lib/wart-navigation.ts`, nicht aus der "use client"-Datei importieren).
Einmalige Rundmail an bestehende Vereine: `/system/mail` → „Rundmail Erste Schritte“ (`lib/erste-schritte-rundmail.ts`, Vorschau an sich selbst; je Verein nur
einmal über den Protokolleintrag `erste_schritte_mail`, nur aktive Vereine, alle Admins).

## Eigene Dienste (Fahrer, Kuchen, ...) und Dienstwart (Stand 14.10.2026, Stufe 1)

Vereine legen zusätzlich zu den festen Diensten eigene an. **Ein System für alle Dienste (Entscheidung Betreiber 14.10.2026):** Einstellungen → „Dienste“
(`#dienste-bedarf`, Anker `#eigene-dienste` liegt darin; `components/dienste-einstellungen.tsx`, Actions `einstellungen/eigene-dienste-actions.ts`) zeigt feste
(Ordner, Kioskdienst, Kassierer, Zeitnehmer/Sekretär) und eigene Dienste in EINER Liste mit derselben Bearbeitung: Personen je Termin für Heimspiel/Auswärts/
Freundschaft/Turnier (0 = dort nicht; feste Dienste ohne Auswärts) + Mannschaften (alle / nur diese, Anzeige mit Altersklasse, gleich lautende
mit Staffel dahinter; Reihenfolge über `sortiereMannschaften`, das Name UND `altersklasse` auswertet — automatisch angelegte Mannschaften heißen oft
alle gleich, z.B. "HSG …", die Klasse steht dann nur in `altersklasse`: Männer, Frauen, Jugend A–E je männlich vor weiblich, Mini/Maxi). Feste Dienste speichern wie bisher in
`vereine.<rundenspiel|testspiel|turnier><Rolle>Bedarf` und `mannschaft.<rolle>BedarfDeaktiviert` (`festenDienstSpeichern`; „nur diese“ schaltet alle anderen ab,
dieselben Schalter wie „Bedarf pro Mannschaft“ auf den Wart-Seiten); die frühere Tabelle „Bedarf pro Mannschaft“ auf `/admin/mannschaften` und das
12-Felder-Formular sind entfernt (dort nur noch ein Verweis), `diensteBroadcastSpeichern` speichert nur noch den Rundmail-Schalter.
Tabellen (Migration 0099, RLS über `verein_id` wie mannschaft, im Mandantentrennungs-Test): `dienst_art`
(Name, Hinweis für Helfer, aktiv, `bedarf_heim`/`bedarf_auswaerts`/`bedarf_freundschaft`/`bedarf_turnier` (Migrationen 0102/0103 ersetzen die früheren Häkchen
`fuer_*` + `standard_bedarf`), `nur_ausgewaehlte_mannschaften`), `dienst_art_mannschaft`
(Auswahl), `termin_dienst_bedarf` (Bedarf je Termin, auch 0, geht immer vor). Einteilung = `termin_zuordnung` mit `funktionstraeger_typ = 'eigener_dienst'` +
`dienst_art_id` (Cascade). Bewusst KEINE Personenrolle je Dienst: eingeteilt werden kann jede Person des Vereins oder ein freier Name; `eigener_dienst` ist nie
eine Rolle in `funktionstraeger_rolle` und steht nicht in `TYP_LABEL` (sonst wäre er im Rollen-Picker). Neue Wart-Rolle `dienstwart` („Dienstwart (eigene Dienste)“).
Regeln rein in `lib/eigene-dienste.ts` (getestet): `veranstaltungsArt` wie die festen Dienste (Rundenspiel ohne Pflichtspiel = Freundschaftsspiel/Turnier,
Turnier = Container, nie turnier_spiel/spiel_ics), `bedarfEigenerDienst`, `eigeneDiensteLuecken`, `dienstwartStellen`, `rolleFuerAnzeige`. Laden in
`eigene-dienste-daten.ts` (`ladeEigeneDiensteKontext` liefert aktive Regeln, Overrides und Namen aller Dienste). Eingebunden in: Besetzung „Vollständig/Offen“
im Kalender (`admin-kalender.ts`, Zeilen „Fahrer: offen“/„2 von 3 besetzt“), „Unbesetzte Termine“ und „Offene Dienste“ (`berechneUnbesetzteTermine`/
`berechneOffenePosten` mit optionalem Kontext, Lücke `rolle: "eigener_dienst"` + `label`), Admin-Erinnerung (`dienste-erinnerung.ts`); der Dienste-Broadcast
überspringt eigene Dienste (keine Rolleninhaber). Einteilen nur auf `/profil/dienstwart` (Admins + Rolle dienstwart; Person oder Name ohne Login, Entfernen,
„Bedarf anpassen“, nie mehr als der Bedarf; Mail mit Dienstname und Hinweis). Navigation: Gruppe „Dienste“, Abschnitt „Dienste einteilen“ im Admin-Menü (`lib/wart-navigation.ts`
`WART_ITEMS`; seit 14.10.2026 sehen Admins den Dienstwart IMMER, wie die anderen Warte, auch ohne angelegte eigene Dienste — die Seite
verweist dann auf Einstellungen → Dienste), Profil-Schaltfläche/-Tab „Dienste“ (Admins immer, sonst Rolle dienstwart). Verlegung durch den Sync entfernt Einteilungen
eigener Dienste wie bei den Helferdiensten (bestehende Regel „außer Schiedsrichter“). Löschen eines Dienstes nur ohne Einteilungen, sonst deaktivieren.
Hilfe: `/hilfe#eigene-dienste`. Einstellungs-Anker liegen jetzt IM Inhalt von `EinstellungsBereich` (`<span id>`), weil Browser beim Sprung nur umgebende
`<details>` aufklappen, nicht das Ziel selbst.
**Stufe 2 (Selbsteintragung, Abmeldung, Export):** dritter Freischalt-Token `vereine.dienste_selbstanmeldung_token` (Migration 0100, Dienstwart-Seite
„Öffentliche Selbsteintragung“) auf derselben Seite `/eintragen/[token]`: je aktivem Dienst eine Gruppe mit Wert `eigen:<dienstArtId>`
(`lib/eigene-dienste-eintragung.ts`, `eigeneRolle`/`dienstArtIdAusRolle`), Daten in `ladeEintragungsTermine` (`aktiv.eigene`, liefert `eigeneGruppen`).
Absichtlich einfacher als bei Zeitnehmer/Ordner: kein Namensabgleich, keine Bestätigung durch den Wart, KEIN Konto anlegen — eingeloggt = Session-Person,
E-Mail verknüpft nur mit einer Person DIESES Vereins (dann Bestätigungsmail), sonst Name ohne Login; je Termin eigene Transaktion, nie über den Bedarf.
Abmeldung: Profil-Karte „Meine Helferdienste“ (`selbstAbmelden`), Mail an Dienstwarte bzw. ohne Dienstwart an die Admins (`holeDienstwarteOderAdminEmails`),
Entscheidung auf `/profil/dienstwart` („Abmeldeanfragen“, `dienstAbmeldungGenehmigen`/`…Ablehnen`). Export: Rolle `eigeneDienste` in `AUSWERTUNG_ROLLEN`,
eine Zelle je Termin (`eigeneDiensteZellenText`), ohne Auswahl nur, wenn ein Termin eigene Dienste hat (`standardRollen`). Statistik: `eigener_dienst` zählt
in `DIENST_RELEVANTE_ROLLEN`. Demo: Kuchen + Fahrer (nur mA/wC) mit Einteilungen und Abmeldeanfrage, Token `DEMO_TOKEN_DIENSTE`, Anna ist Dienstwartin.
**Stufe 3 (Auswärtsspiele):** Termintyp `auswaertsspiel` (Migration 0101) für eigene Dienste und Trainer: `lib/auswaerts-termine.ts` `pflegeAuswaertsTermine`
(im Übernahme-Cron nach `uebernehmeAenderungen` und nach jeder Änderung eines Dienstes per `after`, nur bei `liga_uebernahme_aktiv`) legt künftige Spiele mit
eigenem Team als Gast (Gegner nicht der eigene Verein, kein Freundschaftsspiel) an, wenn ein aktiver Dienst mit `bedarf_auswaerts > 0` für die Mannschaft gilt
ODER die Mannschaft einen aktiven Trainer hat (`funktionstraeger_rolle` typ trainer; Trainer sehen so auch Auswärtsspiele im Profil; sie bekommen bei Verlegung/Absage eine Info-Mail, ohne Einteilungen; ohne beides gar nichts geladen, leere Termine ohne Dienst/Trainer werden entfernt)
(`icsUid` `liga:<spielId>`, `liga_spiel_id`, Mannschaft über `baueMannschaftsAufloeser`). Regeln rein in `auswaerts-regeln.ts` (`entscheideAuswaerts`): Verlegung =
neue Zeit/Halle, Einteilungen ENTFALLEN, Betroffene mit Login bekommen eine Mail (Betreiber: Fahrer bleiben NICHT eingetragen); abgesagt/verschwunden = Termin
gelöscht mit Mail; nur andere Halle = still angepasst, Einteilungen bleiben; bestätigtes Ergebnis still; Vergangenes nie verlegt/gelöscht; gilt kein Dienst mehr,
werden künftige LEERE Auswärts-Termine entfernt. Feste Dienste, Schiri-/Zeitnehmer-Logik, Hallenplan-Abgleich, `liga-aenderungen.ts` und die Ansetzungs-Crons
(`liga-ansetzung*.ts`, jetzt auf `typ = rundenspiel` beschränkt) fassen sie nie an (`bedarfFuer` liefert für den Typ 0). Kalender: `KalenderEintrag.auswaerts` →
Auto-Symbol + gestrichelter Rahmen, Badge Vollständig/Offen nur aus den eigenen Diensten. Demo: Fahrer mit Auswärts-Bedarf, zwei Auswärtsspiele (t14 voll, t15 offen).
Tests: `auswaerts-regeln.test.ts`, `auswaerts-termine.test.ts` (Postgres).
**Stufe 4 (Fahrgemeinschaft, Migration 0104):** `dienst_art.fahrgemeinschaft` (Häkchen am eigenen Dienst), je Einteilung
`termin_zuordnung.plaetze` (freie Mitfahrplätze ohne Fahrer, 0–8, null = keine Angabe) + `fahrt_hinweis` (Treffpunkt), Tabelle `fahrt_mitfahrer`
(nur Namen, `verein_id` + RLS, im Mandantentrennungs-Test, Cascade mit der Einteilung). Regeln rein in `lib/fahrgemeinschaft.ts` (Mitfahrer nur bis zu
den angegebenen Plätzen, ohne Angabe gar nicht). Actions `app/profil/fahrgemeinschaft-actions.ts` (`fahrtSpeichern`, `mitfahrerHinzufuegen`,
`mitfahrerEntfernen`): Admin, Dienstwart ODER die eingeteilte Person selbst; Plätze nie unter die Zahl der Mitfahrer. UI `components/fahrt-bearbeiten.tsx`
auf `/profil/dienstwart` und im Profil („Meine Helferdienste“); Kalender-Detail zeigt Plätze/Treffpunkt/Mitfahrer, Export „(+n Mitfahrer)“. Öffentliche
Eintragung zeigt NUR „Mitfahrplätze frei: n“ je Fahrer, nie Namen der Mitfahrer. **Selbst statt Wart (Betreiber 14.10.2026: „soll eine Hilfe sein,
nicht kompliziert“):** Fahrer geben beim öffentlichen Eintragen gleich freie Plätze + Treffpunkt an (`RollenGruppe.plaetzeAbfragen`, Felder `plaetze`/
`fahrtHinweis` an `eigeneDiensteSelbstEintragen`); Mitfahrer tragen sich auf `/eintragen/[token]` im Abschnitt „Mitfahren“ (`#mitfahren`, nur mit dem
Link der eigenen Dienste) selbst ein (`lib/mitfahren.ts` `ladeMitfahrAngebote`/`mitfahrenEintragen`, Action `mitfahren`, ohne Client-JS, Ergebnis über
`?mitgefahren=`/`?mitfahrfehler=`; getestet in `mitfahren.test.ts`): nur künftige Termine, nur aktive Dienste mit Fahrgemeinschaft, nie über die Plätze,
kein Doppelname; der Fahrer mit Konto bekommt eine kurze Mail. Wart/Admin/Fahrer korrigieren nur noch. Demo: Fahrer mit Fahrgemeinschaft (t14 Plätze + Mitfahrer, t15
ohne Angabe). Hilfe `#fahrgemeinschaft`.

## Öffentliche Roadmap (`/roadmap`, 18.10.2026) — IMMER mitziehen

Öffentlich einsehbar (ohne Login, `publicRoutes`, Fußzeile, Sitemap): was fertig ist, woran wir arbeiten und was als Idee im Raum steht. Inhalt und Status stehen an EINER Stelle: `lib/roadmap.ts` (`ROADMAP`, `ROADMAP_STAND`, Test `roadmap.test.ts`). `app/roadmap/page.tsx` rendert NUR daraus (bis 18.10.2026 hatte die Seite eine eigene veraltete Textkopie und zeigte sie statt der Datei; Test `seo-seiten.test.ts` prüft Phasen-Ids, Titel und Stand).
**Regel (Betreiber, 18.10.2026): Bei jeder fertigen, begonnenen oder verschobenen Funktion den Punkt dort anpassen UND `ROADMAP_STAND` auf das heutige Datum setzen** (im selben PR, wie Hilfe/CLAUDE.md/README). Nur als "fertig" eintragen, was im Produkt läuft; Ideen haben bewusst KEIN Datum
(keine Zusagen). Ziele der Beta-Phase bis 30.11.2026: stabile öffentliche App, stabile Synchronisation von Spielen und Ergebnissen, vollständige Funktionsträger- und Vereinstermine-Verwaltung. Danach als Ideen (noch nicht zugesagt): Vereinsverwaltung mit Mitgliederverwaltung,
Beiträgen, Neuigkeiten, Datenschutz, Kader; Reihenfolge mit den Vereinen.

## SEO der öffentlichen Seiten (Stand 15.10.2026)

Die Startseite `/` erklärt das Gesamtangebot und führt zu Verein/Mannschaft: erster Bildschirm = H1 "Dein Handballverein. Alle Mannschaften im Blick." + Vereinssuche (`Vereinsuche`, 6 Direktlinks, serverseitig gerendert,
keine zusätzliche Abfrage; bewusst ohne `hero-rein`-Animation, die die Überschrift anfangs unsichtbar machte), danach "In drei Schritten", "Das findest du in der App", "Woher die Daten kommen" (nur belegte Quellen/Abdeckung,
"kein offizielles Angebot der Verbände") und erst dann der Vereins-Teil (Registrieren, Preise, Funktionen, Produkttour) und die FAQ (Fan-Fragen zuerst, auch als FAQPage-JSON-LD). Nur Vorhandenes bewerben, keine Zahlen/Referenzen erfinden.
Die konkreten Suchanfragen ("<Verein> Spielplan", "<Mannschaft> Tabelle") beantworten die Vereins- und Mannschaftsseiten. Metadaten dieser Seiten immer über `vereinsSeitenMetadata` (`lib/seo-meta.ts`): Next.js ersetzt
`openGraph` je Feld komplett, ein eigenes `openGraph` im Layout/Seite würde sonst og:title/og:url/Bild der anderen Ebene verlieren. `BreadcrumbList` als reines JSON-LD (`components/liga/brotkrumen.tsx`, in `BereichsKopf` und
im Mannschafts-Layout; KEINE sichtbare Brotkrumenleiste mehr, Betreiber 18.10.2026); die H1 nennt den Vereinsnamen (sr-only, sichtbar steht er im Kopfband). Sitemap OHNE `lastmod` (der Sync schreibt bei jedem Lauf neu, es gibt keinen Zeitstempel für echte Änderungen); `/demo` ist nicht in
robots.txt gesperrt, damit sein `noindex` gelesen werden kann (Token-Seiten bleiben gesperrt UND noindex). Test: `app/seo-seiten.test.ts`. Offen/extern: Search Console (Domain verifizieren, `/sitemap.xml` einreichen).

## Vereinsverwaltung (Phase 1: Datenmodell, Phase 2: Mitgliederliste, 18.10.2026)

Tabellen `mitglied`, `mitglied_mannschaft` (Verweis auf `liga_mannschaft`, je Saison), `beitritt_antrag`, `beitragsklasse` und Schalter `vereine.vereinsverwaltung_aktiv` (Default aus), Migration 0117. RLS: `mitglied`/`beitragsklasse` über `verein_id`, `mitglied_mannschaft` indirekt über `mitglied.verein_id`, `beitritt_antrag` Lesen/Ändern/Löschen nur im eigenen Verein, INSERT ohne Einschränkung (öffentliches Formular ohne Login; das Formular selbst folgt in einer späteren Phase und sollte `verein_id` serverseitig aus dem Slug setzen). Abrechnung: `betragNetto(tarif, sponsor, vereinsverwaltungAktiv)` addiert das Add-on (`PREIS_VEREINSVERWALTUNG`, Beta `…_BETA`; befreit = 0), der Sponsor übernimmt weiter alles. Freischalten je Verein NUR der Systemadmin: `/system/abrechnung` → Häkchen „Add-on Vereinsverwaltung“ (`vereinsverwaltungSpeichern`, Protokoll `vereinsverwaltung_geaendert`). Neue Seiten der Vereinsverwaltung müssen `vereinsverwaltungAktiv` prüfen (aus = 404, kein Menüpunkt). Hilfe und Roadmap folgen mit der Funktion. Smoke-Test: `src/db/mitglied.test.ts`; Mandantentrennung aller vier Tabellen (inkl. öffentlichem INSERT und indirekter Policy von `mitglied_mannschaft`) ist in `tenant-isolation.test.ts` geprüft (läuft nur mit Postgres).
**Phase 2 (Mitgliederliste):** `/admin/mitglieder` (Gruppe „Verein“ im Admin-Menü, nur bei `vereinsverwaltungAktiv`; aus = Hinweisseite statt 404): anlegen, bearbeiten, löschen, Suche und Statusfilter (GET-Formular, `?q=&status=`), nur Admins mit Schreibzugriff ändern, lesende sehen. Regeln rein in `lib/mitglieder.ts` (`pruefeMitglied`: Pflicht Vor-/Nachname, „ausgetreten“ setzt Austritt = heute, andere Stati löschen ihn; `filtereMitglieder`), Laden in `lib/mitglieder-daten.ts`, Actions mit `startschuss()` (Schreibrecht + Add-on-Prüfung, jede Action). **Funktionsträger -> Mitglieder (Migration 0118, `mitglied.user_id` + Unique-Index je Verein+Konto):** Funktionsträger laufen auch OHNE Add-on; sobald es an ist, werden Personen mit mindestens einer Rolle übernommen (Admins ohne Rolle nicht). Auslöser: Einschalten in `vereinsverwaltungSpeichern` (Protokoll `mitglieder_ueberfuehrt`; ein Fehler kippt das Freischalten nicht), danach `gleicheFunktionstraegerAb` nach `createFunktionstraeger`/`rolleHinzufuegen`/`rollenHinzufuegenMehrfach`/Excel-Import, dazu Knopf „Jetzt abgleichen“ auf `/admin/mitglieder`. Regeln rein in `lib/mitglieder-ueberfuehrung.ts` (`findeMitglied`: gleiches Konto = bereits, gleiche E-Mail = verknüpfen, gleicher Name ohne Widerspruch = verknüpfen, gleicher Name mit anderer Adresse/anderem Konto = NICHT anlegen, zur Prüfung melden; Namen werden am letzten Wort getrennt, Zusätze wie „von der“ gehören zum Nachnamen; Einzelwort-Namen werden übersprungen und auf der Abgleich-Karte gemeldet: dort ergänzt der Admin den Nachnamen (`ergaenzeName`, `ergaenzeFunktionstraegerName`: setzt `user.name` auf „Vorname Nachname“, nur Personen des eigenen Vereins mit Rolle, danach sofortige Übernahme)), Ausführung in `mitglieder-daten.ts` (`fuehreUeberfuehrungAus`: idempotent, ändert nie vorhandene Mitgliedsdaten, Status IMMER aktiv (auch ohne aktivierte Rolle, Betreiber 18.10.2026), Eintritt leer). Auch `mitgliedAnlegen` prüft Doppelte (Haken „Trotzdem neu anlegen“). Spätere Namens-/Mailänderungen am Funktionsträger werden NICHT ins Mitglied gespiegelt. Tests: `mitglieder-ueberfuehrung.test.ts`, `mitglieder-ueberfuehrung-db.test.ts` (Postgres).
**Mannschaftszuordnung (`mitglied_mannschaft`):** je Mitglied, Mannschaft und Saison (Format `2026/27`, `saisonLabel`) eine Zeile mit Rolle Spieler/Trainer/Betreuer; Auswahl = aktive `liga_mannschaft` des eigenen Vereins (`ladeVereinsMannschaften`, über `liga_verein.verein_id`). WICHTIG: die Policy von `mitglied_mannschaft` prüft nur das Mitglied, `liga_mannschaft` hat keine RLS — `ordneZu` (`lib/mitglied-mannschaften-daten.ts`) muss deshalb IMMER prüfen, dass die Mannschaft zum eigenen Verein gehört (Test `mitglied-mannschaften-db.test.ts`). Doppelte werden still ignoriert. UI: Block `MitgliedMannschaftenBlock` auf der Mitgliederkarte, Filter „Mannschaft“ (laufende Saison, dazu „Ohne Mannschaft“) in der Suche. Die Zuordnung ist freiwillig (Fördermitglieder, Vorstand, Passive); Noch NICHT automatisch aus den Funktionsträger-Trainern gefüllt.
**Art der Mitgliedschaft (Migration 0119):** Tabelle `mitgliedsart` (`verein_id` + RLS, Name eindeutig je Verein ohne Beachtung der Groß-/Kleinschreibung), `mitglied.art_id` (SET NULL beim Löschen der Art; getrennt vom Status aktiv/passiv/ausgetreten). Der Verein pflegt sie selbst auf `/admin/mitglieder` („Arten der Mitgliedschaft verwalten“, Vorschläge `STANDARD_ARTEN` per Knopf). WICHTIG: der Fremdschlüssel kennt keine Mandanten — jede Action, die eine `art_id` aus einem Formular speichert, MUSS `pruefeArtId` (`lib/mitglieder-daten.ts`) nutzen. Reine Regeln in `lib/mitgliedsarten.ts`. Beitragsklassen sollen später darauf aufbauen.
**Excel-Import/-Export:** Export `/admin/mitglieder/export` (Route, Vereinsadmins inkl. lesende, nur mit Add-on, dieselben Filter wie die Liste über `waehleMitglieder` in `lib/mitglieder-auswahl.ts`; zusätzlich Spalte „Mannschaften“ der laufenden Saison; `?vorlage=1` = leere Vorlage; Protokoll `mitglieder_export`). Zellen, die mit `= + - @` beginnen, bekommen ein Hochkomma (`zelleSicher`, Formel-Injection). Import `mitgliederImportieren` (nur Schreibzugriff, höchstens 5 MB und 2000 Zeilen): Kopfzeile mit Aliasen (`feldFuerKopf`, Vorname + Nachname Pflicht), Plan rein in `lib/mitglieder-import.ts` (`planeImport`: Datum TT.MM.JJJJ/ISO/Excel-Datum, Geschlecht, Status; Fehlerzeilen werden gemeldet, der Rest läuft durch; Duplikate gegen vorhandene UND innerhalb der Datei über `findeMitglied`, nie überschreiben; unbekannte Arten werden angelegt), Schreiben in EINER Transaktion `schreibeImportPlan` (`mitglieder-daten.ts`), Excel nur in `mitglieder-excel.ts` (ExcelJS), Ergebnis per Redirect (`importAngelegt` … `importProbleme`, höchstens 15 Zeilen). Mannschaften werden NICHT importiert. Protokoll `mitglieder_import`. Tests: `mitglieder-import.test.ts`, `mitglieder-excel.test.ts` (Rundlauf), DB-Teil in `mitgliedsarten-db.test.ts`.
**Online-Beitritt (Migration 0120: `vereine.beitritt_aktiv`, `vereine.satzung_url`, Index auf `beitritt_antrag`):** öffentliche Seite `/verein/[slug]/beitritt` (404 ohne Add-on UND ohne Schalter `beitritt_aktiv`; Einstellungen → Online-Beitritt, Anker `#online-beitritt`, nur bei Add-on; noindex), Formular als Client-Komponente mit `useActionState`, Server-Action `beitrittEinreichen(slug, …)` (der Verein kommt IMMER aus dem Slug). Logik: Prüfung rein in `lib/beitritt.ts` (Pflicht Name, Geburtsdatum, E-Mail; Datenschutz-Haken Pflicht, Satzung-Haken nur mit `satzung_url`, Fotos freiwillig; https-Prüfung `pruefeHttpsUrl`), Ablauf in `lib/beitritt-daten.ts`. Schreiben ohne Login über `adminDb` mit ausdrücklichem `verein_id` (öffentlicher INSERT-Weg der Policy bleibt, wird aber nicht genutzt). Missbrauchsschutz OHNE externen Dienst: Köderfeld `website` (still verworfen, Antwort „ok“), höchstens `MAX_ANTRAEGE_PRO_STUNDE` (20) je Verein und Stunde, derselbe OFFENE Antrag (gleiche E-Mail) wird nicht doppelt angelegt und nicht doppelt gemailt. Mails (`lib/beitritt-mail.ts`): an die Admins mit eingeschalteten Admin-Hinweisen (hat keiner sie an, an alle vollen Admins; nie an lesende) nur Name und E-Mail mit Abmelde-Link, an die Person Eingang, Annahme, Absage (nicht abbestellbar, `du`-Form). Admin: Karte „Beitrittsanträge“ (`#antraege`) auf `/admin/mitglieder`: `nehmeAntragAn` (atomar, nur offene; legt Mitglied aktiv mit Eintritt heute an, Einwilligungen als Zeile in der Bemerkung, Wunschmannschaft nur wenn sie zum eigenen Verein gehört → laufende Saison als Spieler; bei möglichem Duplikat (`findeMitglied`) NUR mit Haken „Trotzdem“), `lehneAntragAb` (Mail, Hinweis freiwillig), `loescheBearbeitetenAntrag` (nur angenommen/abgelehnt, das Mitglied bleibt). Offen ist die rechtliche Prüfung (Einwilligungen, Minderjährige: das Formular weist nur darauf hin, dass Erziehungsberechtigte ausfüllen; keine automatische Löschfrist). Tests: `beitritt.test.ts`, `beitritt-db.test.ts` (Postgres).
Noch offen: Beitragsklassen-Pflege, Beiträge, automatische Löschfristen. Hilfe `#mitglieder`, `#online-beitritt`.
**Zielbild und Plan (18.10.2026, gilt):** `docs/konzept-vereinsverwaltung.md` (Handball-Betriebssystem: Kader/Saisonwechsel und Mitteilungen vor Beiträgen, Meilensteine M0–M7, Entscheidungen E1–E7 getroffen; Pilotverein TSF Heuchelheim mit dem Betreiber als Ansprechperson, rechtliche Prüfung durch den Betreiber). Es ersetzt den Phasenplan in `docs/umsetzungsplan-vereinsverwaltung.md`; neue Aufträge gegen Meilensteine schreiben, nicht gegen Tabellen.

## Neues App-Design (opt-in, 19.10.2026)

Pro Person einschaltbar unter `/profil/darstellung` (`users.design_neu`, Migration 0121, NULL = Standard des Vereins, true/false = eigene Wahl; Standard-Regel rein in `lib/design-regel.ts`: Demo-Verein und Vereine ab 19.10.2026 (`NEUES_DESIGN_AB`) neu, Bestand klassisch; `designSetzen`, `lib/design.ts` `holeDesignNeu`). Bestandsvereine: nichts ändert sich ohne eigene Wahl. Admin-Layout: Desktop zeigt statt der oberen Navigation die Seitenleiste `components/admin-seitenleiste.tsx`, Handy behält die BottomNav (erster Tab „Start“); beides aus der EINEN Navigationsquelle `lib/admin-navigation.ts`. `/admin` zeigt `NeuesDashboard` (`components/neues-dashboard.tsx`; Rechnung rein/getestet in `lib/neues-dashboard.ts`, Daten in `neues-dashboard-daten.ts`: „Heute“-Karte nutzt dieselbe Besetzungs-Rechnung wie „Unbesetzte Termine“, „Braucht dich“ aus den ohnehin geladenen Zählern) und darunter UNVERÄNDERT die klassischen Karten („Details“; Aufgaben springen per Anker dorthin). Bereichsseiten `/admin/bereich/[gruppe]` (große Tasten, 404 für unbekannte Gruppen). `/profil` zeigt `NeuesProfilStart` (nächster eigener Einsatz, offene Dienste, Kacheln nach Rolle) über den bisherigen Karten (Anker `#kalender`, `#meine-termine`, `#offene-dienste`). Neue Kacheln/Aufgaben nur mit Quelle aus vorhandenen Daten; Farben nur über Design-Tokens. Visuell nur per statischem Markup getestet, vor Freigabe auf Handy und Desktop ansehen. Hilfe `#darstellung`.
