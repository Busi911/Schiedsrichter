import Link from "next/link";

export const metadata = { title: "Datenschutzerklärung – HandballerPate" };

export default function DatenschutzPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <Link href="/login" className="text-sm text-muted-foreground underline">
          ← Zurück zum Login
        </Link>
      </div>

      <h1 className="font-heading text-2xl font-semibold">
        Datenschutzerklärung
      </h1>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">
          Verantwortlicher und Rollen
        </h2>
        <p className="text-sm text-muted-foreground">
          Anbieter von HandballerPate ist die DeWe Consulting UG
          (haftungsbeschränkt), Garbenheimer Str. 24, 35582 Wetzlar,
          E-Mail info@handballerpate.de (siehe{" "}
          <Link href="/impressum" className="underline">
            Impressum
          </Link>
          ). Wer für eine Verarbeitung verantwortlich ist, hängt davon ab,
          um welche Daten es geht:
        </p>
        <ul className="list-disc pl-5 text-sm text-muted-foreground">
          <li>
            <strong>Die DeWe Consulting UG ist Verantwortliche</strong> für
            die öffentlichen Seiten (Startseite, Vereins- und
            Mannschaftsseiten, Hilfe) einschließlich der Zugriffsdaten und der
            Einträge in deinem Browser, für die Registrierung eines Vereins,
            den Vertrag und die Abrechnung mit dem Verein (Ansprechpartner,
            Rechnungsdaten), für Rückmeldungen über „Feedback“ und Anfragen an
            uns sowie für die Ansprache von Vereinen, die HandballerPate noch
            nicht nutzen (siehe unten).
          </li>
          <li>
            <strong>Der jeweilige Verein ist Verantwortlicher</strong> für die
            Daten, die er in seiner Vereinsverwaltung führt: Funktionsträger
            und ihre Einsätze, Termine und Dienste, Trainings und
            Vereinstermine, Mitglieder und Beitrittsanträge. Diese Daten
            verarbeitet die DeWe Consulting UG nur im Auftrag des Vereins nach
            Art. 28 DSGVO (Auftragsverarbeitungsvertrag mit dem Verein).
            Anfragen zu diesen Daten richtest du am besten an deinen Verein;
            an uns gerichtete Anfragen leiten wir an ihn weiter.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">
          Welche Daten werden verarbeitet?
        </h2>
        <p className="text-sm text-muted-foreground">
          Im Rahmen der Vereinsverwaltung verarbeiten wir im Auftrag des
          Vereins folgende Daten von Funktionsträgern (Schiedsrichter, Zeitnehmer, Sekretäre, Ordner,
          Kioskdienst, Trainer, Admins):
        </p>
        <ul className="list-disc pl-5 text-sm text-muted-foreground">
          <li>Name, E-Mail-Adresse, optional Telefonnummer</li>
          <li>Rolle(n) im Verein und Zuordnung zu Terminen/Einsätzen</li>
          <li>
            Login-Daten: Session-Cookie zur Authentifizierung, bei
            Passwort-Login ein Passwort-Hash (das Passwort selbst wird nicht
            im Klartext gespeichert)
          </li>
          <li>
            Lizenzdaten (Gültigkeit), Zeitpunkt des letzten Logins und der
            letzten Aktivität sowie persönliche Benachrichtigungs-Einstellungen
            und ein persönlicher Kalender-Link
          </li>
          <li>
            Bei Vereinsadmins: Ansprechpartner, Rechnungs-E-Mail und
            Anschrift des Vereins für die Rechnung
          </li>
          <li>Freitext-Rückmeldungen, die du über „Feedback“ sendest</li>
          <li>
            Namen von Schiedsrichtern und Zeitnehmern, wenn ein Verein
            Ansetzungen aus dem Spielbetrieb in seine privaten Termine
            übernimmt (nur sichtbar für den jeweiligen Verein)
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">
          Zweck der Verarbeitung
        </h2>
        <p className="text-sm text-muted-foreground">
          Die Daten werden ausschließlich zur Organisation des
          Vereinsbetriebs verarbeitet: Planung und Zuordnung von Einsätzen
          (z.B. Schiedsrichter-Ansetzungen), Versand von Terminerinnerungen
          per E-Mail, und zur Anmeldung
          (Authentifizierung).
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">Rechtsgrundlage</h2>
        <p className="text-sm text-muted-foreground">
          Für die Daten der Vereinsverwaltung legt der Verein als
          Verantwortlicher die Rechtsgrundlage fest; in der Regel ist das
          Art. 6 Abs. 1 lit. b DSGVO (Erfüllung der vereinsinternen
          Organisation gegenüber Mitgliedern/Funktionsträgern) bzw. Art. 6
          Abs. 1 lit. f DSGVO (berechtigtes Interesse an einem
          funktionierenden Vereinsspielbetrieb). Registrierung, Vertrag und
          Abrechnung mit dem Verein verarbeiten wir nach Art. 6 Abs. 1 lit. b
          DSGVO.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">
          Eingesetzte Dienste (Auftragsverarbeitung/Hosting)
        </h2>
        <ul className="list-disc pl-5 text-sm text-muted-foreground">
          <li>
            <strong>Vercel Inc.</strong> — Hosting der Webanwendung
            (Rechenzentrumsregion Frankfurt am Main).
          </li>
          <li>
            <strong>Neon</strong> — Hosting der Datenbank (Postgres,
            Region Frankfurt am Main).
          </li>
          <li>
            <strong>E-Mail-Versand</strong> über einen vom Betreiber
            eingesetzten SMTP-Anbieter, für Login-Links und
            Benachrichtigungen.
          </li>
        </ul>
        <p className="text-sm text-muted-foreground">
          Es werden keine Analyse- oder Tracking-Dienste eingesetzt.
        </p>
        <p className="text-sm text-muted-foreground">
          Einzelne Dienste können Daten außerhalb der EU verarbeiten
          (Drittlandtransfer) — hierfür gelten deren jeweilige
          Datenschutz-Garantien (z.B. EU-Standardvertragsklauseln).
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">
          Öffentliche Vereins- und Mannschaftsseiten
        </h2>
        <p className="text-sm">
          Vereine können eine öffentliche Seite mit Mannschaften, Spielplänen,
          Ergebnissen und Tabellen freischalten (/verein/…). Die Sportdaten
          stammen aus dem öffentlichen Spielbetrieb: den Landesverbänden
          (nuLiga, z.B. Hessischer Handball-Verband), dem Deutschen
          Handballbund (handball.net, ab der 3. Liga) und, für die 1. und
          2. Handball-Bundesliga, aus den Ergebnisseiten des NDR. Sie werden
          regelmäßig abgeglichen. Übernommen werden nur Vereine, Mannschaften,
          Wettbewerbe, Termine, Spielorte, Ergebnisse und Tabellen —
          keine Mannschaftsverantwortlichen, Schiedsrichter oder sonstigen
          Personen. Der Besuch dieser Seiten erfordert kein Konto. Vereine und
          Mannschaften lassen sich als Favoriten markieren; das geschieht ohne
          Konto nur in deinem Browser (siehe Cookies) und wird nicht in einer
          Datenbank beim Betreiber gespeichert.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">
          Ansprache von Vereinen
        </h2>
        <p className="text-sm text-muted-foreground">
          Wir stellen Vereinen, die HandballerPate noch nicht nutzen, das
          Angebot vor. Dafür verwenden wir die öffentlich angegebene
          Kontaktadresse des Vereins (aus dem Impressum oder von der Website
          des Vereins) bzw. sein öffentliches Instagram-Profil und speichern
          den Vereinsnamen, die verwendete Adresse, den Zeitpunkt der
          Ansprache und einer Erinnerung sowie eine Abmeldung. Jede Mail
          enthält einen Abmelde-Link; danach wird der Verein nicht mehr
          angeschrieben. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO
          (berechtigtes Interesse, das Angebot Vereinen vorzustellen).
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">
          Zugriffsdaten beim Besuch der Seiten
        </h2>
        <p className="text-sm text-muted-foreground">
          Beim Aufruf der Anwendung — auch der öffentlichen Vereins- und
          Mannschaftsseiten ohne Konto — verarbeitet der Hosting-Anbieter
          technisch notwendige Zugriffsdaten (u.a. IP-Adresse, Zeitpunkt,
          aufgerufene Adresse, Browser-Angaben) in Server-Protokollen, um die
          Seiten auszuliefern, Fehler zu erkennen und Missbrauch abzuwehren.
          Wir werten diese Daten nicht zur Profilbildung oder zu
          Werbezwecken aus. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO
          (berechtigtes Interesse am sicheren und stabilen Betrieb).
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">
          Zugriff durch den Betreiber (Einrichtung und Support)
        </h2>
        <p className="text-sm text-muted-foreground">
          Der Betreiber kann einen Verein auf dessen Wunsch im Vorbereitungs-Modus
          einrichten. Der Verein ist dabei nicht öffentlich sichtbar, es werden keine
          E-Mails versendet. Mit der Übergabe an den Vereinsadmin endet dieser Zugriff
          vollständig. Danach kann der Betreiber nur auf die Vereinsdaten zugreifen,
          wenn der Vereinsadmin den Support-Zugriff ausdrücklich freigibt — befristet
          (1, 3 oder 7 Tage) oder auf eigenen Wunsch dauerhaft bis zum Widerruf; er kann
          die Freigabe jederzeit widerrufen. Übergabe, Freigaben und
          Zugriffe werden im Verein protokolliert und sind dort einsehbar.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">Sponsorenbild auf den öffentlichen Vereinsseiten</h2>
        <p className="text-sm text-muted-foreground">
          Auf der öffentlichen Seite eines Vereins kann kurz das Bild eines Sponsors erscheinen
          („Präsentiert von …“), der die technischen Kosten übernimmt. Dabei werden keine Daten über dich
          erhoben oder an den Sponsor übermittelt; lediglich in deinem Browser wird lokal vermerkt, dass das
          Bild heute schon gezeigt wurde. Tippst du auf das Bild, öffnet sich die Webseite des Sponsors, für
          die dessen Datenschutzhinweise gelten.
        </p>
        <p className="text-sm text-muted-foreground">
          Dasselbe gilt für Sponsoren einzelner Mannschaften: ein Verein kann auf der Seite einer Mannschaft eine
          kleine Zeile „Unterstützt von …“ mit dem Bild eines Sponsors zeigen. Das Bild kommt von unserem Server, es
          werden keine Daten über dich an den Sponsor übermittelt, bevor du den Link antippst.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">Neuigkeiten von der Vereinshomepage</h2>
        <p className="text-sm text-muted-foreground">
          Ein Verein kann in der App Beiträge seiner eigenen Homepage anzeigen. Dafür ruft unser Server den öffentlichen Feed der Homepage ab und
          speichert nur Titel, einen kurzen Textauszug, den Link und das Datum der Beiträge; dabei werden keine Daten über dich erhoben. Tippst du
          auf „Weiterlesen“, öffnet sich die Homepage des Vereins, für die deren Datenschutzhinweise gelten.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">Online-Beitritt (Mitglied werden)</h2>
        <p className="text-sm text-muted-foreground">
          Wenn ein Verein den Online-Beitritt einschaltet, kannst du über ein Formular auf seiner Vereinsseite die Mitgliedschaft beantragen. Dafür
          werden Vor- und Nachname, Geburtsdatum, E-Mail-Adresse und freiwillig Telefonnummer, Geschlecht und gewünschte Mannschaft gespeichert,
          dazu deine Einwilligungen (Datenschutzerklärung, Satzung, freiwillig Fotos und Videos). Kinder und Jugendliche unter 18 Jahren sollen das
          Formular über eine erziehungsberechtigte Person ausfüllen lassen. Der Antrag geht an die Admins des Vereins, du bekommst eine
          Bestätigung per E-Mail und später die Annahme oder Absage. Verantwortlich für diese Daten ist der jeweilige Verein, HandballerPate
          verarbeitet sie in seinem Auftrag. Erst mit der Annahme durch den Verein wirst du Mitglied; bearbeitete Anträge bleiben als Nachweis der
          Einwilligungen gespeichert, bis der Verein sie löscht. Du kannst jederzeit beim Verein Auskunft und Löschung verlangen.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">Trainingszeiten auf den öffentlichen Vereinsseiten</h2>
        <p className="text-sm text-muted-foreground">
          Wenn ein Verein den Reiter „Training“ einschaltet, zeigt seine öffentliche Seite die Trainingszeiten der
          nächsten zwei Wochen (Mannschaft, Tag, Uhrzeit, Ort, ausfallende Trainings durchgestrichen). Es werden keine
          Namen von Personen, keine Gründe für Ausfälle und keine internen Notizen angezeigt. Ohne Einschalten durch den
          Verein erscheint nichts davon.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">Cookies</h2>
        <p className="text-sm text-muted-foreground">
          Wir setzen nur Cookies und Browser-Speichereinträge, die für die
          Anmeldung oder für eine von dir genutzte Funktion erforderlich
          sind (§ 25 Abs. 2 Nr. 2 TDDDG). Es werden keine Analyse-,
          Tracking- oder Marketing-Cookies verwendet.
        </p>
        <ul className="list-disc pl-5 text-sm text-muted-foreground">
          <li>
            <strong>Anmeldung</strong> (Sitzungs-Cookie von Auth.js, dazu kurzlebige
            Cookies für CSRF-Schutz und Rücksprungadresse): hält dich nach dem
            Login angemeldet; läuft 30 Tage nach der letzten Nutzung ab bzw.
            mit der Abmeldung.
          </li>
          <li>
            <strong>hp_fav</strong>: enthält nur die öffentlichen IDs der
            Vereine und Mannschaften, die du ohne Konto als Favoriten merkst,
            damit sie erhalten bleiben, wenn der Browser seinen lokalen
            Speicher bereinigt (bis zu 12 Monate).
          </li>
          <li>
            <strong>hp_vorschau</strong>: nur beim Öffnen eines
            Vorschau-Links für einen Verein in Vorbereitung, gültig bis zum
            Ablauf des Links (höchstens 7 Tage).
          </li>
          <li>
            <strong>hp_wart_onboarding</strong>,{" "}
            <strong>hp_einrichtung_uebersprungen</strong>: merken nach deiner
            Wahl, dass ein Einrichtungshinweis ausgeblendet bzw. übersprungen
            wurde (12 Monate).
          </li>
          <li>
            Im lokalen Speicher deines Browsers (nicht bei uns): deine
            Favoriten, die gewählte Darstellung (Hell/Dunkel), ob du den
            Installationshinweis ausgeblendet hast, ob das Sponsorenbild heute
            schon gezeigt wurde und das Datum deines letzten Besuchs von „Meine“. Für die
            öffentlichen Seiten speichert die installierbare Web-App zudem
            Seiten zwischen, damit sie auch bei schwacher Verbindung laden.
            Diese Einträge bleiben, bis du sie im Browser löschst.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">Speicherdauer</h2>
        <p className="text-sm text-muted-foreground">
          Daten werden gespeichert, solange die Funktionsträger-Rolle bzw.
          der Zugang besteht. Auf Anfrage werden Daten gelöscht, soweit dem
          keine gesetzlichen Aufbewahrungspflichten entgegenstehen.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-medium">Deine Rechte</h2>
        <p className="text-sm text-muted-foreground">
          Du hast das Recht auf Auskunft, Berichtigung, Löschung,
          Einschränkung der Verarbeitung, Datenübertragbarkeit und
          Widerspruch gegen die Verarbeitung deiner Daten sowie das Recht,
          dich bei einer Datenschutz-Aufsichtsbehörde zu beschweren. Wende
          dich dafür an die im{" "}
          <Link href="/impressum" className="underline">
            Impressum
          </Link>{" "}
          genannte Kontaktadresse.
        </p>
      </section>
    </main>
  );
}
