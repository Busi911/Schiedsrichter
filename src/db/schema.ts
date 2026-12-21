import {
  type AnyPgColumn,
  customType,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { AdapterAccountType } from "next-auth/adapters";
import { sql } from "drizzle-orm";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const funktionstraegerTypEnum = pgEnum("funktionstraeger_typ", [
  "schiedsrichter",
  "zeitnehmer",
  "sekretaer",
  "trainer",
  "ordner",
  "kioskdienst",
  // Sammelt/verwaltet Eintrittsgeld o.ä. bei Testspielen/Turnieren/
  // Rundenspielen — organisatorisch wie Ordner/Kioskdienst behandelt (siehe
  // ORDNER_ROLLEN in lib/ordnerwart.ts): gleicher Bedarf-Mechanismus
  // (testspiel/turnier/rundenspielKassiererBedarf unten), gleiche
  // Selbsteintragung/Zuordnung über den Ordnerwart.
  "kassierer",
  // Übersicht über alle Schiedsrichter/Einsätze im Verein (Ressourcenplanung,
  // offene Stellen, Statistik) sowie Zuordnen/Entfernen beschränkt auf die
  // Rolle "schiedsrichter" — siehe /profil/schiedsrichterwart. Wie jede
  // andere Funktionsträger-Rolle mehrfach vergebbar und unabhängig von
  // istAdmin bzw. einer eigenen "schiedsrichter"-Rolle derselben Person.
  "schiedsrichterwart",
  // Analog zu "schiedsrichterwart", aber für die Rollen "zeitnehmer" UND
  // "sekretaer" zusammen (die beiden werden in der Besetzung ohnehin
  // gemeinsam gezählt, siehe berechneBesetzung in besetzung.ts) — siehe
  // /profil/zeitnehmerwart.
  "zeitnehmerwart",
  // Analog zu "schiedsrichterwart", aber für "ordner" UND "kioskdienst"
  // zusammen — anders als Schiedsrichter/Zeitnehmer/Sekretär liefen diese
  // beiden Rollen bisher NUR über Selbst-Anmeldung (siehe
  // SELBST_ANMELDBARE_TYPEN in profil/actions.ts); der Ordnerwart kann
  // zusätzlich manuell zuordnen — siehe /profil/ordnerwart.
  "ordnerwart",
  // Vom Verein selbst definierte Dienste (z.B. Fahrer, Kuchen, Aufbau), siehe dienst_art und lib/eigene-dienste.ts. Nur als
  // funktionstraeger_typ einer termin_zuordnung (zusammen mit dienst_art_id), nie als Rolle einer Person: eingeteilt werden kann
  // jede Person des Vereins oder ein freier Name.
  "eigener_dienst",
  // Wart für alle eigenen Dienste (Seite /profil/dienstwart), analog zu ordnerwart.
  "dienstwart",
]);

export const terminTypEnum = pgEnum("termin_typ", [
  "spiel_ics",
  "testspiel",
  "turnier",
  // Einzelnes Spiel innerhalb eines Turniers (siehe termine.turnierId) —
  // Dienste-Bedarf (Ordner/Kiosk) gilt weiterhin nur für den Turnier-
  // Container selbst (typ "turnier"), nicht für jedes Einzelspiel.
  "turnier_spiel",
  // Pflichtspiel aus dem Liga-Spielplan, importiert aus einem nuLiga-JSON-
  // Export pro Halle (siehe src/lib/rundenspiel-import.ts). Enthält alle
  // Spiele an der eigenen Halle, nicht nur die der eigenen Mannschaften —
  // relevant für Ordner-/Kioskdienst-Bedarf am Spieltag.
  "rundenspiel",
  // Auswärtsspiel einer eigenen Mannschaft aus den Liga-Daten — nur angelegt, solange ein eigener Dienst mit "gilt für
  // Auswärtsspiele" für die Mannschaft greift (z.B. Fahrer, siehe lib/auswaerts-termine.ts). Bewusst ein eigener Typ: feste
  // Dienste, Schiedsrichter-Besetzung und Hallenplan-Abgleich betrachten nur Heimspiele ("rundenspiel").
  "auswaertsspiel",
]);

export const terminQuelleEnum = pgEnum("termin_quelle", [
  "ics_feed",
  "manuell",
  "rundenspiel_import",
]);

export const zuordnungQuelleEnum = pgEnum("zuordnung_quelle", [
  "zugeordnet_durch_admin",
  "selbst_angemeldet",
  // Über die öffentliche, login-freie Selbsteintragung (siehe
  // vereine.zeitnehmerSelbstanmeldungToken und
  // /zeitnehmer-eintragen/[token]) — anders als "selbst_angemeldet" ohne
  // Session, daher eigener Wert für Nachvollziehbarkeit.
  "selbst_eingetragen_oeffentlich",
  // Automatisch beim handball.net-Sync übernommen, weil der von handball.net
  // gemeldete Name exakt zu einem bereits angelegten Funktionsträger passt
  // (siehe ordneHandballNetBesetzungZu in handball-net-zuordnung.ts) — kein
  // manueller Zuordnungs-Klick, daher eigener Wert statt
  // "zugeordnet_durch_admin".
  "handball_net_uebernommen",
]);

export const syncStatusEnum = pgEnum("sync_status", [
  "noch_nie",
  "erfolgreich",
  "fehler",
]);

// Welche Ablauf-Erinnerungsstufe zu einer Lizenz (funktionstraeger_rolle.
// lizenz_gueltig_bis) zuletzt versendet wurde — siehe lizenz-erinnerung.ts.
// Reihenfolge der Werte entspricht der Dringlichkeit, gepflegt in
// LIZENZ_ERINNERUNG_STUFEN dort (Reihenfolge hier ohne fachliche Bedeutung,
// nur als DB-Enum-Deklaration).
export const lizenzErinnerungStufeEnum = pgEnum("lizenz_erinnerung_stufe", [
  "60_tage",
  "30_tage",
  "7_tage",
  "abgelaufen",
]);

// Feinere Unterscheidung innerhalb "kein Pflichtspiel" (pflichtspiel = false,
// siehe termine.pflichtspiel) — welche der beiden nuLiga-Rundenspiel-Import
// erkennt anhand unterschiedlicher Signale (Rohtext-Präfix bzw. Rundenturnier-
// Spielplan-Muster, siehe rundenspiel-import.ts). null = nicht zutreffend
// (Pflichtspiel oder ein anderer Termin-Typ) ODER erkennbar nicht eindeutig
// (Fallback-Anzeige "Freundschaftsspiel/Turnier").
export const freundschaftsTypEnum = pgEnum("freundschafts_typ", [
  "freundschaftsspiel",
  "turnier",
]);

// ---------------------------------------------------------------------------
// Mandant / Vereinsstruktur
// ---------------------------------------------------------------------------

// Singleton (genau eine Zeile, siehe Migration) für vereinsübergreifende
// Systemkonfiguration, aktuell nur das Beta-Limit für die
// Selbstregistrierung (siehe /registrieren, vom Systemadmin einstellbar
// unter /system). Eigene Tabelle statt Env-Variable, weil der Systemadmin
// das zur Laufzeit ändern können soll, nicht nur beim Deploy.
export const systemEinstellungen = pgTable("system_einstellungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  betaVereinLimit: integer("beta_verein_limit").notNull().default(3),
  // Automatische Ansprache neuer Vereine (Cron vereins-outreach, lib/vereins-outreach.ts), vom Systemadmin unter /system/ansprache steuerbar:
  // aus = der Cron macht nichts; pro Lauf = Ziel erfolgreich angeschriebener Vereine (Cron läuft 2x täglich); Nachfassen = Erinnerungsmail
  // nach 7 Tagen und Nachfass an Instagram-Vereine.
  outreachAktiv: boolean("outreach_aktiv").notNull().default(true),
  outreachProLauf: integer("outreach_pro_lauf").notNull().default(5),
  outreachNachfassAktiv: boolean("outreach_nachfass_aktiv").notNull().default(true),
});

// Anfragen, die eintreffen, nachdem das Beta-Limit (systemEinstellungen.
// betaVereinLimit) bereits ausgeschöpft ist (siehe vereinSelbstRegistrieren
// in app/registrieren/actions.ts) — Systemadmin sieht/bearbeitet sie unter
// /system/warteliste und kann von dort aus manuell freischalten (legt dann
// denselben Verein+Admin-Datensatz an wie eine reguläre Registrierung).
export const warteliste = pgTable("warteliste", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinsname: text("vereinsname").notNull(),
  adminName: text("admin_name").notNull(),
  adminEmail: text("admin_email").notNull(),
  erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
});

export const vereine = pgTable("verein", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // Strukturiert statt eines einzelnen Freitext-Felds (frühere Spalte
  // "adresse") — einfacher zu validieren/anzuzeigen als ein Textblock, in
  // dem Straße/PLZ/Ort nicht maschinenlesbar getrennt sind.
  strasse: text("strasse"),
  plz: text("plz"),
  ort: text("ort"),
  erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
  // "vorbereitung": vom Systemadmin als Treuhänder eingerichtet, noch ohne
  // Vereinsadmin — nicht öffentlich sichtbar, es gehen keine Mails raus (siehe
  // lib/treuhand.ts). "aktiv": normaler Verein (nach Übergabe). Default ist
  // "vorbereitung", damit kein Verein versehentlich ohne Admin öffentlich wird.
  status: text("status").$type<"vorbereitung" | "aktiv" | "inaktiv">().notNull().default("vorbereitung"),
  uebergebenAm: timestamp("uebergeben_am", { mode: "date" }),
  // Abrechnung (Live-Gang Ende 11.2026, Rechnung von Hand, siehe lib/abrechnung.ts): Tarif "befreit" (zahlt nichts), "beta" (Beta-Tester, 200 €
  // netto/Jahr) oder "regulaer" (300 €). Der Sponsor übernimmt auf Wunsch ALLES (Vereinspreis + Werbeplatz 200 €). "bezahlt bis" setzt der
  // Systemadmin nach Zahlungseingang; "fällig am" ist die erste Zahlungsfrist, solange noch nichts bezahlt ist. Sperre erst nach Karenz, aussetzbar.
  tarif: text("tarif").$type<"befreit" | "beta" | "regulaer">().notNull().default("beta"),
  // Der öffentliche Demo-Verein (lib/demo-verein.ts): Testdaten zum Ausprobieren ohne Anmeldung (/demo), jede Nacht zurückgesetzt. Bleibt dauerhaft im
  // Status "vorbereitung" (unsichtbar, keine Mails) und wird bei Beta-Limit, Abrechnung und Sperre nie mitgezählt.
  istDemo: boolean("ist_demo").notNull().default(false),
  sponsorUebernimmt: boolean("sponsor_uebernimmt").notNull().default(false),
  rechnungEmail: text("rechnung_email"),
  rechnungAnsprechpartner: text("rechnung_ansprechpartner"),
  zahlungBis: timestamp("zahlung_bis", { mode: "date" }),
  zahlungFaelligAm: timestamp("zahlung_faellig_am", { mode: "date" }),
  // Ende der kostenlosen Testphase (14 Tage) für neue kostenpflichtige Vereine; null = keine Testphase (Beta, Bestand). Siehe lib/abrechnung.ts.
  testphaseBis: timestamp("testphase_bis", { mode: "date" }),
  // Der Vereinsadmin hat nach der Testphase ausdrücklich bestätigt, HandballerPate weiter zu nutzen (und die Konditionen akzeptiert). Vorher: gesperrt.
  weiternutzungBestaetigtAm: timestamp("weiternutzung_bestaetigt_am", { mode: "date" }),
  zahlungSperreAus: boolean("zahlung_sperre_aus").notNull().default(false),
  // Zuletzt verschickte Zahlungs-Mail der laufenden Periode ("<fällig-Datum>:<Stufe>"), damit jede Stufe nur einmal rausgeht.
  zahlungMailMarke: text("zahlung_mail_marke"),
  // Ausdrückliche Freigabe des Vereinsadmins, dass ein Systemadmin zu
  // Supportzwecken bis zu diesem Zeitpunkt in den Verein wechseln darf.
  // null = kein Zugriff.
  supportZugriffBis: timestamp("support_zugriff_bis", { mode: "date" }),
  // Zustimmung zum Auftragsverarbeitungsvertrag (Art. 28 DSGVO, siehe
  // /admin/avv) — erzwungen beim ersten Login des Vereinsadmins (siehe
  // erzwingeAvvZustimmungFallsNoetig in lib/session.ts). null = noch nicht
  // zugestimmt. avvAkzeptiertVersion hält fest, WELCHE Fassung akzeptiert
  // wurde (siehe AVV_VERSION in lib/avv.ts) — ändert sich der Text künftig
  // inhaltlich, muss erneut zugestimmt werden. Name/E-Mail des
  // zustimmenden Admins bewusst als Schnappschuss-Text statt FK auf user,
  // damit der Nachweis auch nach einem späteren Account-Wechsel erhalten
  // bleibt.
  avvAkzeptiertAm: timestamp("avv_akzeptiert_am", { mode: "date" }),
  avvAkzeptiertVersion: text("avv_akzeptiert_version"),
  avvAkzeptiertVonName: text("avv_akzeptiert_von_name"),
  avvAkzeptiertVonEmail: text("avv_akzeptiert_von_email"),
  // Dienste-Bedarf (Ordner/Kioskdienst) pro Termin-Typ. Gilt bewusst NICHT
  // für spiel_ics: das sind die persönlichen Einsätze des Schiedsrichters
  // (oft bei fremden Vereinen), nicht Termine, bei denen der eigene Verein
  // Ordner/Kioskdienst-Personal am eigenen Veranstaltungsort braucht.
  // Standard für NEUE Vereine: Freundschaftsspiele/Turniere 0, Hallenspielplan Ordner 2, Kiosk 1, Kassierer 1,
  // Zeitnehmer/Sekretär 2 (bestehende Vereine behalten ihre Werte).
  testspielOrdnerBedarf: integer("testspiel_ordner_bedarf").notNull().default(0),
  testspielKioskdienstBedarf: integer("testspiel_kioskdienst_bedarf")
    .notNull()
    .default(0),
  turnierOrdnerBedarf: integer("turnier_ordner_bedarf").notNull().default(0),
  turnierKioskdienstBedarf: integer("turnier_kioskdienst_bedarf")
    .notNull()
    .default(0),
  rundenspielOrdnerBedarf: integer("rundenspiel_ordner_bedarf")
    .notNull()
    .default(2),
  rundenspielKioskdienstBedarf: integer("rundenspiel_kioskdienst_bedarf")
    .notNull()
    .default(1),
  // Kassierer-Bedarf, organisatorisch wie Ordner/Kioskdienst oben behandelt
  // (siehe ORDNER_ROLLEN in lib/ordnerwart.ts) — gleiche Termin-Typ-
  // Aufteilung, gleicher Default 0.
  testspielKassiererBedarf: integer("testspiel_kassierer_bedarf")
    .notNull()
    .default(0),
  turnierKassiererBedarf: integer("turnier_kassierer_bedarf")
    .notNull()
    .default(0),
  rundenspielKassiererBedarf: integer("rundenspiel_kassierer_bedarf")
    .notNull()
    .default(1),
  // Mindestanzahl Zeitnehmer/Sekretär pro Termin-Typ (bisher hart 1 in
  // src/lib/besetzung.ts) — analog zum Ordner-/Kioskdienst-Bedarf oben,
  // ebenfalls nicht für spiel_ics (persönliche Einsätze des
  // Schiedsrichters, siehe bedarfFuer in src/lib/dienste.ts). Default 1
  // entspricht dem bisherigen festen Verhalten.
  testspielZeitnehmerBedarf: integer("testspiel_zeitnehmer_bedarf")
    .notNull()
    .default(0),
  turnierZeitnehmerBedarf: integer("turnier_zeitnehmer_bedarf")
    .notNull()
    .default(0),
  rundenspielZeitnehmerBedarf: integer("rundenspiel_zeitnehmer_bedarf")
    .notNull()
    .default(2),
  // Automatischer nuLiga-Rundenspiel-Import (siehe src/lib/nuliga-scraper.ts):
  // bis zu drei Hallen-IDs (dieselben Angaben wie im bisherigen manuellen
  // Export-Workflow), Import läuft nur, wenn aktiviert UND mindestens eine
  // Hallen-ID gesetzt ist (siehe /api/cron/rundenspiel-sync).
  nuligaHalle1Id: text("nuliga_halle_1_id"),
  nuligaHalle2Id: text("nuliga_halle_2_id"),
  nuligaHalle3Id: text("nuliga_halle_3_id"),
  // Namen der eigenen Spielhallen (eine pro Zeile oder kommagetrennt): damit
  // lässt sich auch bei Quellen ohne nuLiga-Hallen-ID (handball.net) erkennen,
  // ob ein Spiel in einer eigenen Halle stattfindet. Teilstring-Vergleich.
  eigeneHallenNamen: text("eigene_hallen_namen"),
  nuligaAutoImportAktiviert: boolean("nuliga_auto_import_aktiviert")
    .notNull()
    .default(false),
  // Standard an (neue Vereine); bestehende Vereine schaltet der Systemadmin je Verein (/system/abgleich). Der Cron legt
  // dann fehlende künftige Heimspiele still als Termine an (lib/liga-uebernahme.ts).
  ligaUebernahmeAktiv: boolean("liga_uebernahme_aktiv").notNull().default(true),
  // Standard für NEUE Vereine: aus (die Vereins-ID genügt, keine Hallen-ID nötig). Bestehende Vereine behalten
  // ihren Wert; der Systemadmin schaltet sie je Verein um (/system/abgleich), erst wenn der Abgleich "erledigt" ist:
  // der Hallenplan-/handball.net-Teamimport läuft für diesen Verein nicht mehr (Spielplan, Verlegungen,
  // Ergebnisse, Ansetzung kommen aus den öffentlichen Liga-Daten). Folge: Freundschaftsspiele/Turniere
  // werden bis zur automatischen Pflege (in Entwicklung) von Hand angelegt. Bestehende Termine bleiben.
  hallenplanImportAus: boolean("hallenplan_import_aus").notNull().default(true),
  // Zuletzt vom Übernahme-Cron geprüft: sorgt dafür, dass bei Zeitnot die am längsten
  // nicht geprüften Vereine zuerst drankommen (rundenweise, nichts bleibt liegen).
  ligaUebernahmeGeprueftAm: timestamp("liga_uebernahme_geprueft_am", { mode: "date" }),
  // E-Mail an den Vereinsadmin bei geänderten Spielen (Zeit/Ort verlegt) bzw. neu
  // eingetragenen Ergebnissen im Hallenspielplan, siehe rundenspiel-benachrichtigung.ts.
  // Default für NEUE Vereine: an (Migration 0081); bestehende Vereine behalten ihre Wahl,
  // abschaltbar unter Einstellungen.
  rundenspielAenderungenBenachrichtigungAktiviert: boolean(
    "rundenspiel_aenderungen_benachrichtigung_aktiviert"
  )
    .notNull()
    .default(true),
  // Opt-in für den Vereinsadmin: bei unbesetztem Ordner-/Kioskdienst-/
  // Kassierer-/Zeitnehmer-/Sekretär-Bedarf (3-Tage-Fenster wie in
  // dienste-erinnerung.ts) zusätzlich ALLE aktiven Inhaber der betroffenen
  // Rolle per Mail fragen, statt nur die Admins zu informieren (siehe
  // sendeOffeneDiensteBroadcast in lib/dienste-broadcast.ts). Default
  // false wie rundenspielAenderungenBenachrichtigungAktiviert oben — ein
  // zusätzlicher Mail-Kanal an die ganze Personengruppe ist kein
  // Verhalten, das jeder Verein automatisch will. Einzelne Personen
  // können zusätzlich für sich selbst abschalten, siehe
  // users.offeneDiensteBroadcastAktiviert.
  offeneDiensteBroadcastAktiviert: boolean("offene_dienste_broadcast_aktiviert")
    .notNull()
    .default(false),
  // Öffentlicher, login-freier Link für Zeitnehmer/Sekretär-
  // Selbsteintragung (siehe /zeitnehmer-eintragen/[token]) — vom
  // Zeitnehmerwart aktivierbar. null = (noch) nicht aktiviert. Analog zu
  // termine.freigabeToken: Kenntnis des Links ist die Berechtigung.
  zeitnehmerSelbstanmeldungToken: text(
    "zeitnehmer_selbstanmeldung_token"
  ).unique(),
  // Analog zu zeitnehmerSelbstanmeldungToken oben, aber für Ordner/
  // Kioskdienst (siehe /ordner-eintragen/[token]) — vom Ordnerwart
  // aktivierbar.
  ordnerSelbstanmeldungToken: text("ordner_selbstanmeldung_token").unique(),
  // Dritter Teil der öffentlichen Eintragung (/eintragen/[token]): eigene Dienste (Fahrer, Kuchen, ...), freigeschaltet vom Dienstwart.
  diensteSelbstanmeldungToken: text("dienste_selbstanmeldung_token").unique(),
  // Sichtbares Zeitfenster des Trainingsplan-Wochenrasters (siehe
  // TrainingsplanWoche) — als Minuten seit Mitternacht statt fester Stunden
  // gespeichert, konsistent mit trainingszeiten.startMinuten/endMinuten,
  // auch wenn die Einstellungsseite dafür nur volle Stunden anbietet. Ohne
  // diese Einstellung war das Grid bei jedem Verein fest 7-22 Uhr hoch,
  // unabhängig davon, wann tatsächlich trainiert wird. Default entspricht
  // dem bisherigen festen Verhalten.
  trainingsplanStartMinuten: integer("trainingsplan_start_minuten")
    .notNull()
    .default(7 * 60),
  trainingsplanEndMinuten: integer("trainingsplan_end_minuten")
    .notNull()
    .default(22 * 60),
  // Extra-Punkt "Training" im eingeloggten Bereich für ALLE Personen des Vereins (Wochenplan, Ausfälle, freie Hallenzeiten). Default aus: dann sehen
  // ihn nur Admins und Trainer (lib/training-ausfall.ts, darfTrainingSehen). Hat mit dem Mailversand an Trainer nichts zu tun.
  trainingFuerAlleSichtbar: boolean("training_fuer_alle_sichtbar").notNull().default(false),
  // Reiter "Training" in der ÖFFENTLICHEN Vereins-App (/verein/<slug>/training): Trainingszeiten der nächsten zwei Wochen, Ausfälle durchgestrichen. Default aus; ohne Grund, Notizen,
  // Buchungen und Personen (lib/training-oeffentlich.ts).
  trainingOeffentlich: boolean("training_oeffentlich").notNull().default(false),
  // Vereinstermine (Sitzungen u.ä., siehe vereinstermin unten) eingeschaltet? Default aus: dann keine Menüpunkte, Seiten und Mails (lib/vereinstermine.ts).
  vereinstermineAktiv: boolean("vereinstermine_aktiv").notNull().default(false),
  // Neuigkeiten aus dem abonnierten Feed der Homepage (Einstellungen → Neuigkeiten, Default aus): aus = keine Seite, kein Reiter,
  // kein Abruf; gespeicherte Einträge bleiben erhalten.
  neuigkeitenAktiv: boolean("neuigkeiten_aktiv").notNull().default(false),
  // Adresse des Feeds (RSS/Atom, https) der Vereinshomepage, aus dem die Neuigkeiten abonniert werden; Stand des letzten Abrufs.
  neuigkeitenFeedUrl: text("neuigkeiten_feed_url"),
  neuigkeitenAbgerufenAm: timestamp("neuigkeiten_abgerufen_am", { mode: "date" }),
  neuigkeitenFehler: text("neuigkeiten_fehler"),
  // Vereinsverwaltung (Mitglieder, Beitrittsanträge, Beitragsklassen, siehe mitglied unten) eingeschaltet? Default aus; kostenpflichtiges Add-on (lib/abrechnung.ts, betragNetto).
  vereinsverwaltungAktiv: boolean("vereinsverwaltung_aktiv").notNull().default(false),
  // Online-Beitritt (öffentliches Formular /verein/[slug]/beitritt, nur mit Add-on): vom Vereinsadmin eingeschaltet, Default aus. Link zur Satzung (https, optional):
  // nur mit Link gibt es im Formular die Pflicht-Einwilligung "Satzung gelesen".
  beitrittAktiv: boolean("beitritt_aktiv").notNull().default(false),
  satzungUrl: text("satzung_url"),
  // Registrierungsquelle (z. B. "podcast-handballkaes" für Registrierungen über die Podcast-Seite
  // mit 100 € Rabatt). null = normale Selbstregistrierung. Siehe lib/beta-konditionen.ts (PODCAST_HERKUNFT)
  // und lib/abrechnung.ts (rabattFuerHerkunft). Podcast-Beta-Tester: 100 € statt 200 € im ersten Jahr;
  // nach Beta-Ende über die Podcast-Seite: 200 € statt 300 €. Der Rabatt gilt für das erste Abrechnungsjahr.
  herkunft: text("herkunft"),
});

export const mannschaften = pgTable("mannschaft", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  altersklasse: text("altersklasse"),
  // Verknüpfung zur öffentlichen Liga-Mannschaft (nuLiga/handball.net), falls diese Mannschaft daraus automatisch angelegt oder
  // zugeordnet wurde (lib/nuliga/mannschaften-anlegen.ts). Exakte Zuordnung von Spielen statt über den Namen; fällt weg, wenn die
  // Liga-Mannschaft gelöscht wird.
  ligaMannschaftId: uuid("liga_mannschaft_id").references((): AnyPgColumn => ligaMannschaften.id, { onDelete: "set null" }),
  // Ab der 3. Liga läuft der Spielbetrieb zentral über handball.net statt
  // über die (Landesverbands-)nuLiga-Instanz (siehe
  // src/lib/handball-net-scraper.ts) — dort gibt es keine Hallen-, sondern
  // nur eine Mannschafts-Abfrage, daher die Team-ID hier statt bei den
  // Verein-weiten nuLiga-Hallen-IDs (siehe nuligaHalle1Id oben). Aus der URL
  // der Team-Seite ablesbar, z.B. bei handball.net/team/69770 ist die
  // Team-ID 69770.
  handballNetTeamId: text("handball_net_team_id"),
  // Vom jeweiligen Wart pro Mannschaft abschaltbar, wenn diese Mannschaft
  // grundsätzlich keinen Ordner-/Kioskdienst-/Kassierer-/Zeitnehmer-Bedarf
  // hat (z.B. eine Jugend-Mannschaft ohne eigene Heimspiele mit Publikum) —
  // siehe
  // bedarfFuer in src/lib/dienste.ts. Gilt für ALLE Termin-Typen dieser
  // Mannschaft (testspiel/turnier/rundenspiel gleichermaßen), nicht nach
  // Termin-Typ unterscheidbar. Wirkt live: bereits bestehende offene
  // Termine der Mannschaft gelten sofort als "kein Bedarf" (bedarfFuer wird
  // bei jeder Anzeige/Auswertung neu berechnet, kein Snapshot pro Termin).
  ordnerBedarfDeaktiviert: boolean("ordner_bedarf_deaktiviert")
    .notNull()
    .default(false),
  kioskdienstBedarfDeaktiviert: boolean("kioskdienst_bedarf_deaktiviert")
    .notNull()
    .default(false),
  zeitnehmerBedarfDeaktiviert: boolean("zeitnehmer_bedarf_deaktiviert")
    .notNull()
    .default(false),
  kassiererBedarfDeaktiviert: boolean("kassierer_bedarf_deaktiviert")
    .notNull()
    .default(false),
  // Öffentlicher, login-freier Link, über den sich die Trainer DIESER Mannschaft selbst eintragen
  // (siehe /trainer-eintragen/[token]) — vom Admin pro Mannschaft aktivierbar, null = nicht aktiv.
  // Kenntnis des Links ist die Berechtigung; die Eintragung bleibt bis zur Freischaltung inaktiv.
  trainerEinladungToken: text("trainer_einladung_token").unique(),
});

// Trainingshallen des Vereins (Stammdaten, siehe /admin/trainingsplan) — eine
// eigene Tabelle statt fester Slots wie bei nuligaHalle1Id/2Id/3Id oben, da
// es hier um beliebig viele, frei benannte Hallen für die Trainingsplanung
// geht, nicht um die (max. drei) Liga-Spielstätten für den nuLiga-Import.
export const hallen = pgTable("halle", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // Optionale Unterteilung einer Halle in bis zu 4 gleichzeitig nutzbare
  // Abteile (z.B. per Hallentrenn-Vorhang) — 0 = keine Unterteilung. Feste
  // Slots statt einer eigenen Kind-Tabelle, analog zu nuligaHalle1Id/2Id/3Id
  // oben: die Obergrenze ist klein und fest (siehe TrainingszeitDialog), ein
  // eigenes Tabellen-/FK-Geflecht wäre hier unverhältnismäßig. Jedes Abteil
  // ist optional benennbar (abteilNName), sonst zeigt die UI "Abteil N" als
  // Fallback. trainingszeiten.abteilNummer referenziert die Nummer (1-4),
  // nicht diese Namensspalten direkt.
  abteilAnzahl: integer("abteil_anzahl").notNull().default(0),
  abteil1Name: text("abteil_1_name"),
  abteil2Name: text("abteil_2_name"),
  abteil3Name: text("abteil_3_name"),
  abteil4Name: text("abteil_4_name"),
  // "halle" (Standard) oder "platz" (z.B. Beachhandball-Platz): nur Wortwahl in der Oberfläche ("Platz frei" statt "Halle frei").
  art: text("art").notNull().default("halle"),
  // Optionale Saison (Monate 1-12, beide oder keiner; von > bis = über den Jahreswechsel): Trainings an diesem Ort gibt es nur in diesen Monaten
  // (lib/trainingsplan.ts istInSaison) — z.B. ein Beachplatz von Mai bis September. Der Wochenplan bleibt unverändert, außerhalb der Saison fallen die Trainings weg.
  saisonVonMonat: integer("saison_von_monat"),
  saisonBisMonat: integer("saison_bis_monat"),
  erstelltAm: timestamp("erstellt_am").notNull().defaultNow(),
});

// Ein wiederkehrender wöchentlicher Trainingstermin einer Mannschaft in
// einer Halle (siehe /admin/trainingsplan) — bewusst OHNE konkretes Datum,
// da rein die wöchentliche Wiederholung geplant wird (kein Kalenderjahr,
// keine Ferien-/Feiertags-Ausnahmen). Eine Mannschaft kann beliebig viele
// Einträge in unterschiedlichen Hallen haben (z.B. montags Halle A,
// mittwochs Halle B) — hier bewusst KEINE feste Mannschaft-Halle-Zuordnung.
// startMinuten/endMinuten sind Minuten seit Mitternacht (0-1439 bzw.
// 15-1440), beide Vielfache von 15 (Raster siehe TrainingsplanGrid) — als
// Minuten statt time-Spalte, da die Grid-Berechnung (Pixel <-> Zeit) ohnehin
// in Minuten rechnet und so ohne Zeitzone-/Datums-Fallstricke auskommt.
export const trainingszeiten = pgTable("trainingszeit", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  mannschaftId: uuid("mannschaft_id")
    .notNull()
    .references(() => mannschaften.id, { onDelete: "cascade" }),
  halleId: uuid("halle_id")
    .notNull()
    .references(() => hallen.id, { onDelete: "cascade" }),
  // 0 = Montag … 6 = Sonntag, gleiche Konvention wie monatsGitter in
  // lib/kalender.ts.
  wochentag: integer("wochentag").notNull(),
  startMinuten: integer("start_minuten").notNull(),
  endMinuten: integer("end_minuten").notNull(),
  // Freie Hex-Farbe statt Enum — feste Auswahl-Palette lebt bewusst nur im
  // UI (TrainingsplanGrid), damit sie sich ohne Migration erweitern lässt.
  farbe: text("farbe").notNull().default("#3b82f6"),
  // Welches Abteil der Halle (1-4, siehe hallen.abteilAnzahl) dieses
  // Training belegt — null, wenn die Halle nicht unterteilt ist oder das
  // Abteil (noch) nicht zugewiesen wurde. Rein informativ (Anzeige-Label im
  // Grid/Agenda), erzwingt keine Positions-/Konflikt-Logik: mehrere
  // gleichzeitige Trainings derselben Halle werden unabhängig davon schon
  // heute nebeneinander statt als Konflikt dargestellt (siehe
  // platziereZeitbloecke).
  abteilNummer: integer("abteil_nummer"),
  erstelltAm: timestamp("erstellt_am").notNull().defaultNow(),
});

// Ausfall EINES Trainings an EINEM Datum (der Wochenplan oben gilt für jede Woche gleich und bleibt unverändert): in dieser Zeit ist die Halle
// frei. Gemeldet vom Admin oder einem Trainer der Mannschaft (app/profil/training/actions.ts); die Rücknahme löscht die Zeile. Mit der
// Trainingszeit weg (Cascade) sind auch ihre Ausfälle weg.
export const trainingAusfaelle = pgTable(
  "training_ausfall",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vereinId: uuid("verein_id")
      .notNull()
      .references(() => vereine.id, { onDelete: "cascade" }),
    trainingszeitId: uuid("trainingszeit_id")
      .notNull()
      .references(() => trainingszeiten.id, { onDelete: "cascade" }),
    // Kalendertag (deutsche Zeit) YYYY-MM-DD, muss auf den Wochentag der Trainingszeit fallen.
    datum: date("datum", { mode: "string" }).notNull(),
    grund: text("grund"),
    gemeldetVon: text("gemeldet_von").references(() => users.id, { onDelete: "set null" }),
    erstelltAm: timestamp("erstellt_am").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("training_ausfall_zeit_datum_idx").on(t.trainingszeitId, t.datum)]
);

// "Mögliche Duplikate" auf /admin/funktionstraeger: ein Paar, das der Admin als zwei verschiedene Personen bestätigt hat (z.B. Vater und Sohn
// mit gleichem Namen), wird nicht mehr vorgeschlagen. user_id_a < user_id_b (Paar ungeordnet, eine Zeile); mit einer der Personen weg (Cascade) ist auch das Paar weg.
export const funktionstraegerKeinDuplikat = pgTable(
  "funktionstraeger_kein_duplikat",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vereinId: uuid("verein_id")
      .notNull()
      .references(() => vereine.id, { onDelete: "cascade" }),
    userIdA: text("user_id_a")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    userIdB: text("user_id_b")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    erstelltAm: timestamp("erstellt_am").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("funktionstraeger_kein_duplikat_paar_idx").on(t.vereinId, t.userIdA, t.userIdB)]
);

// Vereinstermine: Sitzungen, Versammlungen, Arbeitseinsätze o.ä. — Termine des Vereins, die keine Spiele sind (kein Bedarf, keine Dienste, nie auf der
// öffentlichen Seite). Angelegt nur vom Admin (/admin/vereinstermine). sichtbarkeit: "alle" (jede Person mit Login), "admins" (nur Vereinsadmins) oder
// "auswahl" (Rollen und/oder einzelne Personen aus vereinstermin_sichtbar); Admins sehen jeden Vereinstermin. antwort_abfrage = Zu-/Absage möglich.
export const vereinstermine = pgTable("vereinstermin", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  titel: text("titel").notNull(),
  art: text("art").notNull().default("sitzung"),
  beschreibung: text("beschreibung"),
  ort: text("ort"),
  start: timestamp("start", { mode: "date" }).notNull(),
  ende: timestamp("ende", { mode: "date" }),
  sichtbarkeit: text("sichtbarkeit").notNull().default("alle"),
  antwortAbfrage: boolean("antwort_abfrage").notNull().default(true),
  // Termine einer Serie (z.B. monatliche Sitzung) sind einzelne Zeilen mit gemeinsamer serie_id; wiederholung = Rhythmus (lib/wiederholung.ts), null = Einzeltermin.
  serieId: uuid("serie_id"),
  wiederholung: text("wiederholung"),
  erstelltVon: text("erstellt_von").references(() => users.id, { onDelete: "set null" }),
  erstelltAm: timestamp("erstellt_am").notNull().defaultNow(),
  aktualisiertAm: timestamp("aktualisiert_am").notNull().defaultNow(),
});

// Auswahl bei sichtbarkeit = "auswahl": eine Zeile je Rolle (rolle = Schlüssel aus lib/vereinstermine.ts) ODER je Person (user_id).
export const vereinsterminSichtbar = pgTable("vereinstermin_sichtbar", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinsterminId: uuid("vereinstermin_id")
    .notNull()
    .references(() => vereinstermine.id, { onDelete: "cascade" }),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  rolle: text("rolle"),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
});

// Zu-/Absage je Person und Vereinstermin ("zusage" | "vielleicht" | "absage"), optional mit kurzer Notiz.
export const vereinsterminAntworten = pgTable(
  "vereinstermin_antwort",
  {
    vereinsterminId: uuid("vereinstermin_id")
      .notNull()
      .references(() => vereinstermine.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    vereinId: uuid("verein_id")
      .notNull()
      .references(() => vereine.id, { onDelete: "cascade" }),
    antwort: text("antwort").notNull(),
    kommentar: text("kommentar"),
    aktualisiertAm: timestamp("aktualisiert_am").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.vereinsterminId, t.userId] })]
);

// Belegung einer frei gewordenen Zeit (training_ausfall): eine andere Mannschaft nutzt Halle/Platz in dieser Zeit. Wer zuerst bucht, bekommt sie — der Unique-Index je
// Trainingszeit+Datum entscheidet bei gleichzeitigen Buchungen. Gebucht von Admin oder Trainer der buchenden Mannschaft (app/profil/training/actions.ts).
export const trainingBelegungen = pgTable(
  "training_belegung",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vereinId: uuid("verein_id")
      .notNull()
      .references(() => vereine.id, { onDelete: "cascade" }),
    trainingszeitId: uuid("trainingszeit_id")
      .notNull()
      .references(() => trainingszeiten.id, { onDelete: "cascade" }),
    datum: date("datum", { mode: "string" }).notNull(),
    mannschaftId: uuid("mannschaft_id")
      .notNull()
      .references(() => mannschaften.id, { onDelete: "cascade" }),
    notiz: text("notiz"),
    gebuchtVon: text("gebucht_von").references(() => users.id, { onDelete: "set null" }),
    erstelltAm: timestamp("erstellt_am").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("training_belegung_zeit_datum_idx").on(t.trainingszeitId, t.datum)]
);

// Vom Admin bewusst übersprungene Vorschläge aus "Unbekannte Mannschaften"
// (siehe gruppiereUnbekannteMannschaften in rundenspiel-import.ts) — meist
// Mannschaften anderer Vereine, die an der eigenen Halle spielen und nie
// als eigene Mannschaft angelegt werden sollen (siehe Hinweis im
// Hallenspielplan-Tab von /admin/termine). Ohne diese Tabelle würde
// derselbe Vorschlag bei jedem weiteren Import wieder auftauchen.
export const ignorierteMannschaften = pgTable(
  "ignorierte_mannschaft",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vereinId: uuid("verein_id")
      .notNull()
      .references(() => vereine.id, { onDelete: "cascade" }),
    // Normalisierter Name (siehe normalisiereMannschaftsname) statt
    // Rohtext, damit z.B. "Herren I" und "Herren 1" nicht als zwei
    // getrennte Ablehnungen behandelt werden.
    normalisierterName: text("normalisierter_name").notNull(),
    kategorie: text("kategorie"),
    erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ignorierte_mannschaft_verein_name_kategorie_idx").on(
      t.vereinId,
      t.normalisierterName,
      t.kategorie
    ),
  ]
);

// ---------------------------------------------------------------------------
// Treuhand: Systemadmin richtet einen Verein ein / bekommt Support-Zugriff
// ---------------------------------------------------------------------------
// Beide Tabellen sind bewusst systemweit (kein RLS, app_user hat keinen
// Zugriff, siehe Migration): nur über adminDb aus lib/treuhand.ts.

// Aktiver Vereinskontext eines Systemadmins (höchstens einer je Systemadmin).
// Gelöscht bei "Zurück ins System", Übergabe oder Widerruf/Ablauf der Freigabe.
export const treuhandZugriffe = pgTable("treuhand_zugriff", {
  id: uuid("id").primaryKey().defaultRandom(),
  systemAdminUserId: text("system_admin_user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  art: text("art").$type<"einrichtung" | "support">().notNull(),
  gestartetAm: timestamp("gestartet_am", { mode: "date" }).notNull().defaultNow(),
});

// Geheime Vorschau-Links für Vereine im Vorbereitungs-Modus (Demo für
// Interessenten): befristet, widerrufbar, nur über adminDb.
export const vereinVorschauLinks = pgTable("verein_vorschau_link", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
  gueltigBis: timestamp("gueltig_bis", { mode: "date" }).notNull(),
  widerrufenAm: timestamp("widerrufen_am", { mode: "date" }),
});

// Nachweis, wer wann in einem Verein tätig war und wann übergeben wurde.
export const vereinProtokoll = pgTable("verein_protokoll", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  aktion: text("aktion").notNull(),
  // Schnappschuss statt FK, damit der Eintrag auch nach Kontolöschung bleibt.
  akteur: text("akteur"),
  details: text("details"),
  zeitpunkt: timestamp("zeitpunkt", { mode: "date" }).notNull().defaultNow(),
});

// Gesammelte Spieländerungen für die tägliche Sammelmail um 20 Uhr (siehe lib/spiel-aenderung-sammeln.ts). Je Termin und
// Empfänger EIN Eintrag mit dem zusammengeführten Stand: empfaenger = "admins" (Admin-Übersicht, Empfänger werden beim
// Versand bestimmt) oder die userId (Schiedsrichter/Trainer). Systemweit wie verein_protokoll: nur adminDb, app_user hat
// keinen Zugriff (Migration 0126). Wird nach dem Versand gelöscht.
export const spielAenderungAusstehend = pgTable(
  "spiel_aenderung_ausstehend",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vereinId: uuid("verein_id")
      .notNull()
      .references(() => vereine.id, { onDelete: "cascade" }),
    terminId: uuid("termin_id")
      .notNull()
      .references((): AnyPgColumn => termine.id, { onDelete: "cascade" }),
    empfaenger: text("empfaenger").notNull(),
    // Nur bei Personen: "schiedsrichter" | "trainer" (bestimmt den Text der Mail).
    rolle: text("rolle"),
    daten: jsonb("daten").notNull(),
    aktualisiertAm: timestamp("aktualisiert_am", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("spiel_aenderung_ausstehend_termin_empfaenger_idx").on(t.terminId, t.empfaenger)]
);

// ---------------------------------------------------------------------------
// Auth.js (Drizzle-Adapter) — erweitert um verein_id/ist_admin für Mandanten
// ---------------------------------------------------------------------------

export const users = pgTable("user", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").notNull().unique(),
  emailVerified: timestamp("emailVerified", { mode: "date" }),
  image: text("image"),
  // Fachliche Erweiterung gegenüber dem Standard-Auth.js-Schema:
  vereinId: uuid("verein_id").references(() => vereine.id, {
    onDelete: "cascade",
  }),
  istAdmin: boolean("ist_admin").notNull().default(false),
  // Sieht dieselben /admin-Seiten wie istAdmin, kann aber nirgends etwas
  // ändern — jede schreibende Server-Action prüft zusätzlich
  // requireAdminSchreibzugriff() (siehe lib/session.ts), das nur istAdmin
  // durchlässt. Für Personen, die z.B. nur mitlesen/kontrollieren sollen
  // (Kassenprüfer, zweiter Vorstand), ohne versehentlich etwas ändern zu
  // können.
  istAdminLesend: boolean("ist_admin_lesend").notNull().default(false),
  // Vereinsübergreifende Rolle (kein vereinId nötig): kann neue Vereine
  // anlegen, siehe /system/vereine. Löst den SETUP_SECRET-Bootstrap für den
  // Regelbetrieb ab (der bleibt als Notfall-Fallback bestehen).
  istSystemAdmin: boolean("ist_system_admin").notNull().default(false),
  // Selbstverwaltung durch die Person selbst (siehe /profil).
  telefonnummer: text("telefonnummer"),
  // Selbst angestoßene E-Mail-Änderung (siehe emailAendernAnfordern in
  // profil/actions.ts): neue Adresse wird erst nach Bestätigung über einen
  // Link an genau diese Adresse in `email` übernommen (login-kritisch,
  // daher Bestätigung statt sofortiger Änderung wie beim Admin-Pendant
  // updateFunktionstraeger). null = keine Änderung ausstehend.
  pendingEmail: text("pending_email"),
  pendingEmailToken: text("pending_email_token").unique(),
  pendingEmailTokenAblaufAm: timestamp("pending_email_token_ablauf_am", {
    mode: "date",
  }),
  // Passwort-Login als Alternative zum Magic-Link (siehe src/lib/passwort.ts)
  // — "salt:hash"-Format (scrypt), null = kein Passwort gesetzt, dann geht
  // nur Magic-Link. Bei Neuanlage vergibt der Admin ein Einmal-Passwort
  // (siehe vergebeEinmalPasswortFallsNoetig in admin/actions.ts).
  passwordHash: text("password_hash"),
  // true direkt nach Vergabe eines Einmal-Passworts — erzwingt auf
  // /profil/passwort-aendern die Vergabe eines eigenen Passworts, bevor der
  // Rest der App zugänglich ist (siehe requireSession in lib/session.ts).
  mussPasswortAendern: boolean("muss_passwort_aendern").notNull().default(false),
  // Opt-out für die drei automatischen Erinnerungs-Mails, die bisher
  // unconditional an jeden Funktionsträger bzw. Wart gingen (siehe
  // wochen-digest.ts, terminerinnerungen.ts, schiedsrichterwart-
  // erinnerung.ts) — einstellbar auf /profil. Default true: wer nichts
  // ändert, bekommt weiterhin genau das bisherige Verhalten.
  wochenDigestAktiviert: boolean("wochen_digest_aktiviert").notNull().default(true),
  terminErinnerungAktiviert: boolean("termin_erinnerung_aktiviert")
    .notNull()
    .default(true),
  offeneSchiedsrichterErinnerungAktiviert: boolean(
    "offene_schiedsrichter_erinnerung_aktiviert"
  )
    .notNull()
    .default(true),
  // Analog zu offeneSchiedsrichterErinnerungAktiviert oben, aber für die
  // Zeitnehmerwart-Rolle (siehe zeitnehmerwart-erinnerung.ts).
  offeneZeitnehmerErinnerungAktiviert: boolean(
    "offene_zeitnehmer_erinnerung_aktiviert"
  )
    .notNull()
    .default(true),
  // Persönliches Opt-out für den Rollen-Broadcast bei unbesetztem Dienst
  // (siehe vereine.offeneDiensteBroadcastAktiviert oben, das den Kanal erst
  // pro Verein aktivieren muss) — Default true, damit der Vereins-Schalter
  // ohne weiteres Zutun tatsächlich alle Rolleninhaber erreicht; wer die
  // Mail nicht will, schaltet sie individuell auf /profil ab.
  offeneDiensteBroadcastAktiviert: boolean("offene_dienste_broadcast_aktiviert")
    .notNull()
    .default(true),
  // Persönlicher Kalender-Abo-Link (ICS-Feed, siehe lib/kalender-ics.ts) —
  // analog zu vereine.zeitnehmerSelbstanmeldungToken, aber pro Person statt
  // pro Verein. null = noch nicht aktiviert; Kenntnis des Tokens ist die
  // Berechtigung (login-freier Abruf durch Kalender-Apps).
  kalenderToken: text("kalender_token").unique(),
  // Persönliches Opt-out für die Info-Mail "Training fällt aus, Halle frei" (nur für Trainer, siehe lib/training-ausfall-mail.ts). Default true:
  // alle Trainer des Vereins bekommen sie, wer sie nicht will, schaltet sie im Profil (oder per Abmelde-Link) ab. Kein Vereins-Schalter.
  trainingAusfallHinweiseAktiviert: boolean("training_ausfall_hinweise_aktiviert").notNull().default(true),
  // Persönliches Opt-out für Einladungs-/Änderungsmails zu Vereinsterminen (Sitzungen); die Mail geht nur, wenn der Admin sie beim Termin anhakt.
  vereinsterminHinweiseAktiviert: boolean("vereinstermin_hinweise_aktiviert").notNull().default(true),
  // Persönliches Opt-out für die Hinweis-Mails an Vereinsadmins (nur für volle Admins): Spielplan-Änderungen (Verlegung/Ergebnis), offene Dienste
  // in den nächsten Tagen und Lizenz-Erinnerungen. Default true: alle Admins bekommen sie, wer sie nicht will, schaltet sie im Profil (oder per
  // Abmelde-Link) ab. Der Vereins-Schalter für Spielplan-Änderungen bleibt davon unberührt. Zahlungsmails sind bewusst NICHT betroffen.
  adminHinweiseAktiviert: boolean("admin_hinweise_aktiviert").notNull().default(true),
  // Persönliche Wahl der Darstellung: false = klassisch, true = neues App-Design (Dashboard mit Kacheln, Seitenleiste am Desktop). Freiwillig, Standard klassisch.
  // null = Standard des Vereins (lib/design.ts: Demo und Vereine ab 19.10.2026 neu, Bestand klassisch); true/false = eigene Wahl.
  designNeu: boolean("design_neu"),
  // Zeitpunkt des letzten erfolgreichen Logins (Magic-Link oder Passwort) —
  // gesetzt im jwt-Callback in auth.ts, NUR bei frischem Login (nicht bei
  // jedem Request, siehe Kommentar dort). null = noch nie eingeloggt (z.B.
  // gerade erst als Funktionsträger angelegt). Für /admin/funktionstraeger,
  // damit Admins erkennen, welche Personen ihren Zugang noch nie genutzt
  // haben.
  letzterLoginAm: timestamp("letzter_login_am", { mode: "date" }),
  // Letzte Aktivität in der App (höchstens alle 5 Minuten aktualisiert, siehe lib/aktivitaet.ts) — für die
  // Vereins-Gesundheit des Systemadmins ("online jetzt", "lebt der Verein"). Kein Inhalt, nur ein Zeitstempel.
  letzteAktivitaetAm: timestamp("letzte_aktivitaet_am", { mode: "date" }),
});

export const accounts = pgTable(
  "account",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (account) => [
    primaryKey({ columns: [account.provider, account.providerAccountId] }),
  ]
);

export const sessions = pgTable("session", {
  sessionToken: text("sessionToken").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
});

export const verificationTokens = pgTable(
  "verificationToken",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (verificationToken) => [
    primaryKey({
      columns: [verificationToken.identifier, verificationToken.token],
    }),
  ]
);

// ---------------------------------------------------------------------------
// Funktionsträger
// ---------------------------------------------------------------------------

export const funktionstraegerRollen = pgTable("funktionstraeger_rolle", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  typ: funktionstraegerTypEnum("typ").notNull(),
  // Nur bei typ = 'trainer' relevant
  mannschaftId: uuid("mannschaft_id").references(() => mannschaften.id, {
    onDelete: "set null",
  }),
  // Statt Löschen: wer den Verein verlässt, wird deaktiviert (bleibt aber in
  // der Historie von Zuordnungen erhalten). Inaktive Rollen tauchen nicht
  // mehr in Zuordnung/Selbst-Anmeldung auf.
  aktiv: boolean("aktiv").notNull().default(true),
  // Ablaufdatum der Verbands-Lizenz — nur bei typ 'schiedsrichter',
  // 'zeitnehmer' oder 'sekretaer' fachlich sinnvoll (siehe
  // LIZENZ_ROLLEN in lizenz-erinnerung.ts), UI blendet das Feld sonst aus.
  // null = keine Lizenz hinterlegt (kein Ablauf-Tracking für diese Rolle).
  lizenzGueltigBis: timestamp("lizenz_gueltig_bis", { mode: "date" }),
  // Höchste bereits versendete Erinnerungsstufe für lizenzGueltigBis (siehe
  // lizenz-erinnerung.ts) — verhindert tägliches Doppelversenden innerhalb
  // desselben Fensters. Wird beim Setzen/Ändern von lizenzGueltigBis wieder
  // auf null zurückgesetzt (neue/verlängerte Lizenz, siehe
  // updateFunktionstraegerLizenz in admin/actions.ts).
  lizenzErinnerungStufe: lizenzErinnerungStufeEnum("lizenz_erinnerung_stufe"),
});

export const schiedsrichterProfile = pgTable("schiedsrichter_profil", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  lizenznummer: text("lizenznummer"),
  // Vom Schiedsrichter hinterlegte ICS-Abo-URL; Basis für periodischen Sync.
  icsFeedUrl: text("ics_feed_url"),
  letzterSyncAm: timestamp("letzter_sync_am", { mode: "date" }),
  letzterSyncStatus: syncStatusEnum("letzter_sync_status")
    .notNull()
    .default("noch_nie"),
});

// ---------------------------------------------------------------------------
// Termine
// ---------------------------------------------------------------------------

export const termine = pgTable("termin", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  typ: terminTypEnum("typ").notNull(),
  start: timestamp("start", { mode: "date" }).notNull(),
  ende: timestamp("ende", { mode: "date" }),
  ort: text("ort"),
  beschreibung: text("beschreibung"),
  quelle: terminQuelleEnum("quelle").notNull(),
  erstelltVon: text("erstellt_von").references(() => users.id, {
    onDelete: "set null",
  }),
  mannschaftId: uuid("mannschaft_id").references(() => mannschaften.id, {
    onDelete: "set null",
  }),
  // Für ICS-Feed-Termine: UID (+ ggf. RECURRENCE-ID) aus dem ICS-Standard,
  // um bei jedem Sync Änderungen sauber abzugleichen statt zu duplizieren.
  icsUid: text("ics_uid"),
  // set null statt cascade: wird die Person gelöscht, soll der Termin (das
  // Spiel) erhalten bleiben, nur ohne zugeordneten Schiedsrichter — analog
  // zu mannschaftId/erstelltVon oben (siehe auch deleteMannschaft-Kommentar
  // in admin/actions.ts, gleiches Prinzip).
  icsSchiedsrichterId: text("ics_schiedsrichter_id").references(
    () => users.id,
    { onDelete: "set null" }
  ),
  // Nur bei typ = 'turnier_spiel' gesetzt: verweist auf den Turnier-
  // Container (typ = 'turnier'), zu dem dieses Einzelspiel gehört.
  turnierId: uuid("turnier_id").references((): AnyPgColumn => termine.id, {
    onDelete: "cascade",
  }),
  // Nur beim Turnier-Container (typ = 'turnier') gesetzt: zufälliger, nicht
  // erratbarer Token für die öffentliche, login-freie Lese-Ansicht
  // (/turnier/[token]) — Kenntnis des Links ist die Berechtigung.
  freigabeToken: text("freigabe_token").unique(),
  // Nur bei typ = 'rundenspiel' gesetzt: Roh-Namen aus dem nuLiga-Import,
  // unabhängig davon, ob eine der beiden Mannschaften erkannt wurde. Basis
  // dafür, dem Admin nachträglich "unbekannte Mannschaften" zum Anlegen
  // vorzuschlagen (siehe src/lib/rundenspiel-import.ts).
  heimMannschaftName: text("heim_mannschaft_name"),
  auswaertsMannschaftName: text("auswaerts_mannschaft_name"),
  // Nur bei typ = 'rundenspiel' gesetzt: Jugendklasse (z.B. "mJC") bzw.
  // Männer/Frauen ("Mä/männl.", "Fr/weibl.") aus dem nuLiga-Import — nötig,
  // um bei "Unbekannte Mannschaften" (rundenspiel-import.ts) gleichnamige
  // Vereine mit mehreren Mannschaften in unterschiedlichen Altersklassen/
  // Geschlechtern auseinanderzuhalten (nuLiga liefert nicht immer einen
  // unterscheidenden Nummern-Suffix wie "1"/"2").
  kategorie: text("kategorie"),
  // Nur bei typ = 'rundenspiel' gesetzt: true = echtes Ligaspiel (vom
  // Verband vergebene Spielnummer, siehe bildeUid in rundenspiel-import.ts),
  // false = Freundschaftsspiel/Turnier ohne feste Spielnummer, null = nicht
  // zutreffend (andere Termin-Typen). Eigene Spalte statt Text-Parsing aus
  // beschreibung, damit z.B. Typ-Badges in Kalenderansichten die korrekte
  // Bezeichnung zeigen können, statt widersprüchlich immer "Rundenspiel" zu
  // sagen, obwohl die Beschreibung "Freundschaftsspiel/Turnier" ausweist.
  pflichtspiel: boolean("pflichtspiel"),
  // Nur bei typ = 'rundenspiel' UND pflichtspiel = false gesetzt: ob es sich
  // laut Hallenplan konkret um ein Freundschaftsspiel oder ein Turnier
  // handelt (siehe freundschaftsTypEnum oben) — null lässt die Anzeige auf
  // den bisherigen, unspezifischen Fallback "Freundschaftsspiel/Turnier"
  // zurückfallen.
  freundschaftsTyp: freundschaftsTypEnum("freundschafts_typ"),
  // Nur beim Turnier-Container (typ = 'turnier') gesetzt: optionaler Trainer,
  // der für dieses eine Turnier zusätzlich zum Admin den Spielplan pflegen
  // und Ergebnisse eintragen darf (siehe requireTurnierZugriff in
  // admin/actions.ts) — bewusst kein pauschales Recht für alle Trainer,
  // sondern explizit pro Turnier vom Admin vergeben.
  turnierVerantwortlicherId: text("turnier_verantwortlicher_id").references(
    () => users.id,
    { onDelete: "set null" }
  ),
  // Nur bei typ = 'turnier_spiel' gesetzt, beide zusammen oder keins —
  // getrennte Heim-/Auswärts-Spalten statt Freitext, damit z.B. eine
  // Tabellenberechnung später ohne Textparsing möglich wäre.
  ergebnisHeim: integer("ergebnis_heim"),
  ergebnisAuswaerts: integer("ergebnis_auswaerts"),
  // Nur bei typ = 'rundenspiel' ggf. gesetzt: von nuLiga selbst angesetzter
  // Schiedsrichter, als abgekürzter Nachname mit Punkt (z.B. "Geru.") — aus
  // der Zusatz-Zelle extrahiert (siehe rundenspiel-import.ts). Dient nur als
  // Abgleichs-Hinweis gegen die im Verein zugeordnete Person (siehe
  // schiedsrichterKuerzelPasstZu), nicht als automatische Zuordnung.
  nuligaSchiedsrichterKuerzel: text("nuliga_schiedsrichter_kuerzel"),
  // Nur bei typ = 'rundenspiel' ggf. gesetzt: von handball.net gemeldete
  // Besetzung (volle Namen statt Kürzel, siehe handball-net-scraper.ts) —
  // getrennt nach Schiedsrichter-Gespann und Zeitnehmer/Sekretär, da beide
  // Rollen unterschiedlichen Vereins-Zuordnungen entsprechen (schiedsrichter
  // vs. zeitnehmer/sekretaer, siehe terminZuordnungen). Wie
  // nuligaSchiedsrichterKuerzel nur ein Abgleichs-Hinweis (siehe
  // angesetzteNamenPassenZu in rundenspiel-import.ts), keine automatische
  // Zuordnung.
  handballNetSchiedsrichter: text("handball_net_schiedsrichter"),
  handballNetZeitnehmer: text("handball_net_zeitnehmer"),
  // Vom Zeitnehmerwart pro Einzeltermin gesetzter Bedarf, der den globalen
  // Bedarf aus den Vereinseinstellungen für GENAU diesen Termin übersteuert
  // (siehe bedarfFuer in lib/dienste.ts) — null = Standardverhalten (globale
  // Einstellung gilt), ein Wert (auch 0) übersteuert sie, z.B. wenn für ein
  // bestimmtes Spiel ausnahmsweise doch kein Zeitnehmer/Sekretär gebraucht
  // wird (oder mehr als sonst).
  zeitnehmerBedarfOverride: integer("zeitnehmer_bedarf_override"),
  // Wie zeitnehmerBedarfOverride, aber vom Ordnerwart für Ordner/Kioskdienst/Kassierer gesetzt (je Rolle ein eigener Wert, null = Standard,
  // auch 0 übersteuert; siehe bedarfOverrideFuer in lib/dienste.ts).
  ordnerBedarfOverride: integer("ordner_bedarf_override"),
  kioskdienstBedarfOverride: integer("kioskdienst_bedarf_override"),
  kassiererBedarfOverride: integer("kassierer_bedarf_override"),
  // Zeitpunkt, zu dem der Ersteller (erstelltVon) zuletzt per Mail über ein
  // mögliches Duplikat dieses Termins informiert wurde (siehe
  // duplikat-benachrichtigung.ts) — null = noch nie gemeldet. Verhindert,
  // dass derselbe noch ungelöste Duplikat-Fund bei jedem täglichen Sync
  // erneut eine Mail auslöst.
  duplikatGemeldetAm: timestamp("duplikat_gemeldet_am", { mode: "date" }),
  // Nur bei typ = 'rundenspiel': das zugehörige Spiel der öffentlichen
  // Liga-Daten (liga_spiel), gesetzt von der Verknüpfung in /system/abgleich
  // (siehe lib/hallenplan-verknuepfung.ts). Nur ein Verweis — ändert weder
  // Termin noch Zuordnungen; null = nicht verknüpft.
  ligaSpielId: uuid("liga_spiel_id").references((): AnyPgColumn => ligaSpiele.id, {
    onDelete: "set null",
  }),
  // Vom Systemadmin in /system/abgleich bestätigt: der Ort dieses Termins weicht vom öffentlichen
  // Hallennamen ab und das ist so richtig. Gespeichert wird der öffentliche Name, der bestätigt wurde —
  // ändert er sich, gilt die Abweichung wieder als offen.
  ligaOrtBestaetigt: text("liga_ort_bestaetigt"),
  erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
});

export const terminZuordnungen = pgTable("termin_zuordnung", {
  id: uuid("id").primaryKey().defaultRandom(),
  terminId: uuid("termin_id")
    .notNull()
    .references(() => termine.id, { onDelete: "cascade" }),
  // Nullable: eine Zuordnung kann auch eine Person OHNE Zugang im System
  // sein (z.B. ein Schiedsrichter eines anderen Vereins, der nicht
  // eingeladen werden soll) — dann ist externerName gesetzt statt userId.
  // Diese Personen bekommen keine Benachrichtigungen, da es keine E-Mail
  // gibt, an die versendet werden könnte.
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  externerName: text("externer_name"),
  // Nur gesetzt, während externerName (noch) nicht vom Zeitnehmerwart
  // bestätigt wurde (siehe zeitnehmerVorschlagBestaetigen in
  // profil/zeitnehmerwart/actions.ts): bester automatischer Namens-Vorschlag
  // aus der öffentlichen Selbsteintragung (siehe findeNamensVorschlag in
  // lib/namens-abgleich.ts), zur Bestätigung/Korrektur durch den Wart. Kein
  // hartes Matching-Ergebnis, nur ein Vorschlag.
  matchVorschlagUserId: text("match_vorschlag_user_id").references(
    () => users.id,
    { onDelete: "set null" }
  ),
  funktionstraegerTyp: funktionstraegerTypEnum("funktionstraeger_typ").notNull(),
  quelle: zuordnungQuelleEnum("quelle").notNull(),
  // Gesetzt, wenn die zugeordnete Person sich selbst wieder abmelden möchte
  // (siehe selbstAbmelden in profil/actions.ts) — entfernt die Zuordnung
  // NICHT sofort, sondern markiert sie nur als Anfrage: der zuständige Wart
  // muss sie erst bestätigen (siehe abmeldungGenehmigen/abmeldungAblehnen in
  // profil/ordnerwart/actions.ts bzw. profil/zeitnehmerwart/actions.ts),
  // damit ein Abmelden nicht stillschweigend passiert, ohne dass der Wart
  // die Lücke bemerkt.
  abmeldungAngefragtAm: timestamp("abmeldung_angefragt_am", { mode: "date" }),
  // Nur bei funktionstraegerTyp = 'eigener_dienst': welcher vom Verein definierte Dienst (Löschen des Dienstes entfernt die Einteilungen).
  dienstArtId: uuid("dienst_art_id").references((): AnyPgColumn => dienstArten.id, { onDelete: "cascade" }),
  // Fahrgemeinschaft (nur bei eigenen Diensten mit dienst_art.fahrgemeinschaft, z.B. Fahrer): freie Mitfahrplätze im Auto
  // (ohne Fahrer, null = noch nicht angegeben) und ein Hinweis wie Treffpunkt/Abfahrtszeit. Mitfahrer in fahrt_mitfahrer.
  plaetze: integer("plaetze"),
  fahrtHinweis: text("fahrt_hinweis"),
});

// Wer bei welchem Fahrer mitfährt (lib/fahrgemeinschaft.ts). Nur Namen (meist Kinder/Spieler ohne Konto), eingetragen vom
// Dienstwart, Admin oder dem Fahrer selbst; öffentlich werden NIE Namen gezeigt, nur freie Plätze. Mit RLS über verein_id.
export const fahrtMitfahrer = pgTable("fahrt_mitfahrer", {
  id: uuid("id").primaryKey().defaultRandom(),
  zuordnungId: uuid("zuordnung_id")
    .notNull()
    .references(() => terminZuordnungen.id, { onDelete: "cascade" }),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
});

// Vom Verein selbst definierte Dienste (Fahrer, Kuchen, Aufbau, ...), zusätzlich zu den festen Diensten (Ordner, Kioskdienst,
// Kassierer, Zeitnehmer/Sekretär). Logik rein in lib/eigene-dienste.ts. Mit RLS wie mannschaft (verein_id direkt).
export const dienstArten = pgTable("dienst_art", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // Fahrgemeinschaft: Eingeteilte geben freie Plätze und Treffpunkt an, Mitfahrer werden ihnen zugeteilt (z.B. Fahrer).
  fahrgemeinschaft: boolean("fahrgemeinschaft").notNull().default(false),
  // Kurzer Hinweis für die Helfer (z.B. "Treffpunkt 30 Min. vor Abfahrt an der Halle"), erscheint bei der Eintragung.
  beschreibung: text("beschreibung"),
  // Deaktiviert = taucht nirgends mehr als Bedarf auf, bestehende Einteilungen bleiben sichtbar.
  aktiv: boolean("aktiv").notNull().default(true),
  // Bedarf je Veranstaltung (0 = gilt dort nicht; siehe veranstaltungsArt in lib/eigene-dienste.ts), wie bei den festen
  // Diensten (vereine.*Bedarf); je Termin überschreibbar (termin_dienst_bedarf).
  bedarfHeim: integer("bedarf_heim").notNull().default(0),
  bedarfAuswaerts: integer("bedarf_auswaerts").notNull().default(0),
  bedarfFreundschaft: integer("bedarf_freundschaft").notNull().default(0),
  bedarfTurnier: integer("bedarf_turnier").notNull().default(0),
  // true = gilt nur für die Mannschaften in dienst_art_mannschaft (z.B. Fahrer nur für die Jugend).
  nurAusgewaehlteMannschaften: boolean("nur_ausgewaehlte_mannschaften").notNull().default(false),
  reihenfolge: integer("reihenfolge").notNull().default(0),
  erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
});

export const dienstArtMannschaften = pgTable(
  "dienst_art_mannschaft",
  {
    dienstArtId: uuid("dienst_art_id")
      .notNull()
      .references(() => dienstArten.id, { onDelete: "cascade" }),
    mannschaftId: uuid("mannschaft_id")
      .notNull()
      .references(() => mannschaften.id, { onDelete: "cascade" }),
    vereinId: uuid("verein_id")
      .notNull()
      .references(() => vereine.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.dienstArtId, t.mannschaftId] })]
);

// Bedarf eines eigenen Dienstes für einen einzelnen Termin (auch 0), geht dem Standard vor.
export const terminDienstBedarf = pgTable(
  "termin_dienst_bedarf",
  {
    terminId: uuid("termin_id")
      .notNull()
      .references(() => termine.id, { onDelete: "cascade" }),
    dienstArtId: uuid("dienst_art_id")
      .notNull()
      .references(() => dienstArten.id, { onDelete: "cascade" }),
    vereinId: uuid("verein_id")
      .notNull()
      .references(() => vereine.id, { onDelete: "cascade" }),
    bedarf: integer("bedarf").notNull(),
  },
  (t) => [primaryKey({ columns: [t.terminId, t.dienstArtId] })]
);

export const icsSyncLog = pgTable("ics_sync_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  schiedsrichterId: text("schiedsrichter_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  synchronisiertAm: timestamp("synchronisiert_am", { mode: "date" })
    .notNull()
    .defaultNow(),
  neuCount: integer("neu_count").notNull().default(0),
  aktualisiertCount: integer("aktualisiert_count").notNull().default(0),
  entferntCount: integer("entfernt_count").notNull().default(0),
  status: syncStatusEnum("status").notNull(),
  fehlermeldung: text("fehlermeldung"),
});

export const benachrichtigungen = pgTable("benachrichtigung", {
  id: uuid("id").primaryKey().defaultRandom(),
  terminId: uuid("termin_id")
    .notNull()
    .references(() => termine.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  typ: text("typ").notNull(),
  versendetAm: timestamp("versendet_am", { mode: "date" }),
});

// Freitext-Feedback aus dem Header (siehe FeedbackDialog) — Vereine testen
// die App gerade aktiv, daher ein niedrigschwelliger Kanal direkt aus jeder
// eingeloggten Seite statt eines externen Formulars. Wird vom Systemadmin
// vereinsübergreifend eingesehen (siehe /system/feedback), daher trotz
// eigenem vereinId regulär tenant-isoliert wie mannschaft (Schreiben läuft
// über withTenant, Lesen für /system/feedback über adminDb).
export const produktFeedback = pgTable("produkt_feedback", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  seite: text("seite").notNull(),
  nachricht: text("nachricht").notNull(),
  erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
  // Vom Systemadmin unter /system/feedback als erledigt markiert (null = offen). Nur über adminDb gesetzt.
  erledigtAm: timestamp("erledigt_am", { mode: "date" }),
});


// ---------------------------------------------------------------------------
// Öffentliche Vereins-/Mannschaftsseiten (/verein/[slug], siehe src/lib/nuliga)
// ---------------------------------------------------------------------------
//
// Alle liga_*-Tabellen sind — wie system_einstellungen/warteliste — bewusst
// OHNE verein_id/RLS: sie enthalten ausschließlich öffentliche Sportdaten
// (Mannschaften, Tabellen, Spiele) und werden anonym gelesen. Geschrieben
// wird nur über adminDb (Sync, siehe lib/nuliga/sync). Die einzige Brücke
// zum Mandanten ist liga_verein.verein_id (nur registrierte Vereine haben
// eine öffentliche Seite). Personenbezogene nuLiga-Angaben
// (Mannschaftsverantwortliche, Schiedsrichter) haben hier bewusst keine
// Spalte.

export const ligaSyncStatusEnum = pgEnum("liga_sync_status", [
  "erfolgreich",
  "teilweise",
  "fehler",
]);

export const ligaSpielStatusEnum = pgEnum("liga_spiel_status", [
  "geplant",
  "verlegt",
  "abgesagt",
  "nicht_angetreten",
  "gespielt",
]);

export const ligaKategorieEnum = pgEnum("liga_kategorie", [
  "herren",
  "damen",
  "jugend_maennlich",
  "jugend_weiblich",
  "kinder",
  "sonstige",
]);

export const ligaVereine = pgTable(
  "liga_verein",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Der registrierte Verein (Mandant), zu dem diese öffentliche Seite
    // gehört — Löschen des Vereins entfernt auch die öffentliche Seite.
    vereinId: uuid("verein_id")
      .notNull()
      .unique()
      .references(() => vereine.id, { onDelete: "cascade" }),
    slug: text("slug").notNull().unique(),
    // Name laut nuLiga (kann vom Vereinsnamen in der App abweichen).
    name: text("name").notNull(),
    // Landesverband (Schlüssel in lib/nuliga/verbaende.ts) — vorbereitet für
    // mehrere nuLiga-Instanzen.
    verband: text("verband").notNull().default("HHV"),
    // Quellen: ein Verein hat nuLiga (Landesverband) und/oder handball.net
    // (DHB-Wettbewerbe). Mindestens eine ist gesetzt.
    nuligaClubId: text("nuliga_club_id"),
    handballNetClubId: text("handball_net_club_id"),
    // Optional manuell hinterlegte handball.net-Team-IDs (kommagetrennt),
    // falls die Teamliste des Vereins nicht automatisch ermittelt werden kann.
    handballNetTeamIds: text("handball_net_team_ids"),
    // Vom Verein selbst gewählter Farbton (0-359) der öffentlichen Seite; null = aus dem Logo bzw. Slug (siehe lib/liga-farbe.ts).
    farbtonEigen: integer("farbton_eigen"),
    // Automatische Logo-Übernahme aus nuLiga (lib/nuliga/logo.ts): letzte Prüfung (auch ohne Logo, damit nicht
    // täglich erneut versucht wird) und Abschalter, sobald der Verein sein Logo selbst entfernt hat.
    logoGeprueftAm: timestamp("logo_geprueft_am", { mode: "date" }),
    logoAutoAus: boolean("logo_auto_aus").notNull().default(false),
    // Stammdaten laut nuLiga-Vereinsseite (lib/nuliga/stammdaten.ts): nur öffentliche Vereinsangaben, nie Kontakt-/Personendaten.
    vereinsnummer: text("vereinsnummer"),
    gruendungsjahr: integer("gruendungsjahr"),
    website: text("website"),
    // Stammvereine, ein Name pro Zeile (ohne Vereinsnummer).
    stammvereine: text("stammvereine"),
    stammdatenGelesenAm: timestamp("stammdaten_gelesen_am", { mode: "date" }),
    handballNetSynchronisiertAm: timestamp("handball_net_synchronisiert_am", { mode: "date" }),
    strukturSynchronisiertAm: timestamp("struktur_synchronisiert_am", { mode: "date" }),
    spieleSynchronisiertAm: timestamp("spiele_synchronisiert_am", { mode: "date" }),
    syncStatus: ligaSyncStatusEnum("sync_status"),
    erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("liga_verein_verband_club_idx").on(t.verband, t.nuligaClubId),
    uniqueIndex("liga_verein_handball_net_club_idx").on(t.handballNetClubId),
  ]
);

// Zusätzliche nuLiga-Vereine, aus denen NUR ausgewählte Mannschaften auf die
// öffentliche Seite übernommen werden — z.B. eine Spielgemeinschaft, die in
// nuLiga unter dem führenden Partnerverein geführt wird. Gefiltert wird über
// die Kategorie (liga_kategorie, kommagetrennt) und optional einen Textteil
// des Mannschafts-/Liganamens; der Rest des Partnervereins wird nie übernommen.
// Wie die übrigen liga_*-Tabellen ohne RLS (nur öffentliche Sportdaten).
export const ligaVereinZusatzquellen = pgTable(
  "liga_verein_zusatzquelle",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ligaVereinId: uuid("liga_verein_id")
      .notNull()
      .references(() => ligaVereine.id, { onDelete: "cascade" }),
    // Genau eine der beiden Vereins-IDs ist gesetzt: nuLiga-Verein ODER handball.net-Verein.
    nuligaClubId: text("nuliga_club_id"),
    handballNetClubId: text("handball_net_club_id"),
    // Freies Label für die Anzeige in den Einstellungen (z.B. "KSG Bieber").
    bezeichnung: text("bezeichnung"),
    // Kommagetrennte liga_kategorie-Werte, leer = alle Kategorien.
    kategorien: text("kategorien").notNull().default(""),
    // Optionaler Textteil (ohne Groß-/Kleinschreibung), der im Mannschafts-
    // oder Liganamen vorkommen muss.
    nameEnthaelt: text("name_enthaelt"),
    // Ausdrücklich angehakte Mannschaften (kommagetrennte Mannschaftsschlüssel wie "jugend_maennlich:C::2", siehe
    // normalisiereMannschaft). Gesetzt = NUR diese übernehmen, kategorien/nameEnthaelt gelten dann nicht (Migration 0127).
    mannschaften: text("mannschaften"),
    erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("liga_zusatzquelle_verein_club_idx").on(t.ligaVereinId, t.nuligaClubId),
    uniqueIndex("liga_zusatzquelle_verein_hnet_idx").on(t.ligaVereinId, t.handballNetClubId),
  ]
);

// Eine nuLiga-Spielgruppe (Liga/Staffel) einer Saison — zentrale Einheit:
// Tabelle und Spiele hängen an der Gruppe, nicht an einer Mannschaft.
export const ligaGruppen = pgTable(
  "liga_gruppe",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    verband: text("verband").notNull().default("HHV"),
    // Datenquelle der Gruppe: "nuliga" | "handball_net". Die Spalten
    // nuliga_group_id/nuliga_teamtable_id/halle_nuliga_id tragen je nach Quelle
    // die externe ID (handball.net: Phasen-/Team-/Hallen-ID, verband = "DHB").
    quelle: text("quelle").notNull().default("nuliga"),
    nuligaGroupId: text("nuliga_group_id").notNull(),
    championship: text("championship").notNull(),
    saison: text("saison"),
    ligaName: text("liga_name").notNull(),
    geschlecht: text("geschlecht"),
    altersklasse: text("altersklasse"),
    spielklasse: text("spielklasse"),
    gruppe: text("gruppe"),
    istMeldeliste: boolean("ist_meldeliste").notNull().default(false),
    // Freundschaftsspiel/Turnier (nuLiga-Wettbewerb "… FS …"): je Spiel eine eigene
    // Mini-Gruppe. Taucht nie in Tabelle/Platz auf, die Spiele erscheinen aber bei
    // der Mannschaft (siehe nuliga/freundschaft.ts).
    istFreundschaft: boolean("ist_freundschaft").notNull().default(false),
    tabelleSynchronisiertAm: timestamp("tabelle_synchronisiert_am", { mode: "date" }),
    // Zuletzt vom Ansetzungs-Cron geprüft (lib/liga-ansetzung.ts): bei Zeitnot kommen die am
    // längsten ungeprüften Gruppen zuerst dran.
    ansetzungGeprueftAm: timestamp("ansetzung_geprueft_am", { mode: "date" }),
  },
  (t) => [uniqueIndex("liga_gruppe_verband_gruppe_idx").on(t.verband, t.nuligaGroupId)]
);

// Alle Teams einer Gruppe samt Tabellenstand (auch Gegner anderer Vereine —
// nötig für die Tabelle und zur Auflösung von Heim/Gast).
export const ligaTabellenzeilen = pgTable(
  "liga_tabellenzeile",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gruppeId: uuid("gruppe_id")
      .notNull()
      .references(() => ligaGruppen.id, { onDelete: "cascade" }),
    nuligaTeamtableId: text("nuliga_teamtable_id").notNull(),
    name: text("name").notNull(),
    rang: integer("rang").notNull(),
    spiele: integer("spiele"),
    siege: integer("siege"),
    unentschieden: integer("unentschieden"),
    niederlagen: integer("niederlagen"),
    torePlus: integer("tore_plus"),
    toreMinus: integer("tore_minus"),
    punktePlus: integer("punkte_plus"),
    punkteMinus: integer("punkte_minus"),
    zurueckgezogen: boolean("zurueckgezogen").notNull().default(false),
  },
  (t) => [uniqueIndex("liga_tabellenzeile_gruppe_team_idx").on(t.gruppeId, t.nuligaTeamtableId)]
);

// Stabile Identität einer Mannschaft über Saisons hinweg (Schlüssel aus der
// Normalisierung, siehe lib/nuliga/normalisierung.ts) — NICHT der
// angezeigte Name und keine nuLiga-ID.
export const ligaMannschaften = pgTable(
  "liga_mannschaft",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ligaVereinId: uuid("liga_verein_id")
      .notNull()
      .references(() => ligaVereine.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    schluessel: text("schluessel").notNull(),
    name: text("name").notNull(),
    // Vom Verein vergebener Anzeigename (Admin → Öffentliche Vereinsseite);
    // überschreibt name auf den öffentlichen Seiten und bleibt bei jedem
    // Sync erhalten. null = Name aus der Quelle.
    anzeigenameEigen: text("anzeigename_eigen"),
    kategorie: ligaKategorieEnum("kategorie").notNull(),
    geschlecht: text("geschlecht"),
    altersklasse: text("altersklasse"),
    untergruppe: text("untergruppe"),
    nummer: integer("nummer").notNull().default(1),
    aktiv: boolean("aktiv").notNull().default(true),
  },
  (t) => [
    uniqueIndex("liga_mannschaft_verein_slug_idx").on(t.ligaVereinId, t.slug),
    uniqueIndex("liga_mannschaft_verein_schluessel_idx").on(t.ligaVereinId, t.schluessel),
  ]
);

// Die Mannschaft in einer Gruppe einer Saison. teamtable-ID ist erst nach
// dem Abgleich mit der Gruppentabelle bekannt (clubTeams liefert nur die
// Gruppe).
export const ligaTeilnahmen = pgTable(
  "liga_teilnahme",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mannschaftId: uuid("mannschaft_id")
      .notNull()
      .references(() => ligaMannschaften.id, { onDelete: "cascade" }),
    gruppeId: uuid("gruppe_id")
      .notNull()
      .references(() => ligaGruppen.id, { onDelete: "cascade" }),
    saison: text("saison").notNull(),
    nuligaTeamtableId: text("nuliga_teamtable_id"),
    // Roh-Name laut clubTeams (z.B. "männliche Jugend D II") für Diagnose.
    nuligaName: text("nuliga_name").notNull(),
    // Stand laut clubTeams, falls die Tabellenzeile nicht zugeordnet werden
    // konnte — die Mannschaft bleibt dann trotzdem mit Rang/Punkten sichtbar.
    rang: integer("rang"),
    punktePlus: integer("punkte_plus"),
    punkteMinus: integer("punkte_minus"),
    aktiv: boolean("aktiv").notNull().default(true),
    synchronisiertAm: timestamp("synchronisiert_am", { mode: "date" }).notNull().defaultNow(),
    // Wann zuletzt der Spielplan dieser Mannschaft geladen wurde — macht den
    // Spiele-Sync fortsetzbar (Zeitlimit) und fair (ältester zuerst).
    spieleSynchronisiertAm: timestamp("spiele_synchronisiert_am", { mode: "date" }),
  },
  (t) => [uniqueIndex("liga_teilnahme_mannschaft_gruppe_idx").on(t.mannschaftId, t.gruppeId)]
);

export const ligaSpiele = pgTable(
  "liga_spiel",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gruppeId: uuid("gruppe_id")
      .notNull()
      .references(() => ligaGruppen.id, { onDelete: "cascade" }),
    // nuLiga: Spielnummer in der Gruppe. handball.net: null, dort gilt spielcode.
    spielnummer: integer("spielnummer"),
    // Offizielle Spielnummer des DHB (z.B. "2627DHB3LERMC0701"), je Gruppe eindeutig.
    spielcode: text("spielcode"),
    quelle: text("quelle").notNull().default("nuliga"),
    externeId: text("externe_id"),
    meetingId: text("meeting_id"),
    // Pfad+Query des öffentlichen nuLiga-Spielberichts (exakt der Link aus dem Spielplan, ohne Domain).
    // Nur nuLiga, nur sobald nuLiga den Link zeigt; die Domain kommt aus dem Verband (verbaende.ts).
    berichtUrl: text("bericht_url"),
    datum: date("datum", { mode: "string" }).notNull(),
    uhrzeit: text("uhrzeit"),
    beginn: timestamp("beginn", { mode: "date", withTimezone: true }),
    urspruenglicherBeginn: timestamp("urspruenglicher_beginn", {
      mode: "date",
      withTimezone: true,
    }),
    halleName: text("halle_name"),
    halleNummer: text("halle_nummer"),
    halleNuligaId: text("halle_nuliga_id"),
    heimName: text("heim_name").notNull(),
    gastName: text("gast_name").notNull(),
    heimTeamtableId: text("heim_teamtable_id"),
    gastTeamtableId: text("gast_teamtable_id"),
    toreHeim: integer("tore_heim"),
    toreGast: integer("tore_gast"),
    halbzeitHeim: integer("halbzeit_heim"),
    halbzeitGast: integer("halbzeit_gast"),
    ergebnisBestaetigt: boolean("ergebnis_bestaetigt").notNull().default(false),
    // Spieltag (nur Quellen mit Spieltagen, z.B. ndr.de für die 1./2. HBL); nuLiga/handball.net: null.
    spieltag: integer("spieltag"),
    // Spiel eines Freundschafts-/Turnier-Wettbewerbs (Kennzeichnung in der Anzeige).
    istFreundschaft: boolean("ist_freundschaft").notNull().default(false),
    status: ligaSpielStatusEnum("status").notNull().default("geplant"),
    synchronisiertAm: timestamp("synchronisiert_am", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("liga_spiel_gruppe_nummer_idx").on(t.gruppeId, t.spielnummer),
    uniqueIndex("liga_spiel_gruppe_code_idx").on(t.gruppeId, t.spielcode),
  ]
);

// Protokoll jedes Sync-Laufs (Fehler nachvollziehbar, siehe lib/nuliga/sync).
export const ligaSyncLaeufe = pgTable("liga_sync_lauf", {
  id: uuid("id").primaryKey().defaultRandom(),
  ligaVereinId: uuid("liga_verein_id")
    .notNull()
    .references(() => ligaVereine.id, { onDelete: "cascade" }),
  art: text("art").notNull(), // "struktur" | "spiele"
  gestartetAm: timestamp("gestartet_am", { mode: "date" }).notNull().defaultNow(),
  dauerMs: integer("dauer_ms"),
  anfragen: integer("anfragen").notNull().default(0),
  neu: integer("neu").notNull().default(0),
  aktualisiert: integer("aktualisiert").notNull().default(0),
  status: ligaSyncStatusEnum("status").notNull(),
  meldungen: jsonb("meldungen").$type<string[]>().notNull().default([]),
});

// Zuordnung eines Vereins (liga_verein) zu seinen Identitäten in den Datenquellen: EIN Verein kann Mannschaften aus
// mehreren Quellen haben (nuLiga, handball.net, HBL). Für nuLiga/handball.net gelten weiter die Spalten
// `nuliga_club_id`/`handball_net_club_id` an liga_verein; hier stehen die übrigen Quellen (derzeit "ndr": Team-Schlüssel "name:<slug>",
// Kürzel, Logo-URL der öffentlichen Seite). Gepflegt nur über adminDb (Systemadmin), nie automatisch
// ein neuer Verein aus einem Quellen-Team. Ohne RLS wie die übrigen liga_*-Tabellen, aber app_user hat keinen Zugriff.
export const ligaExterneIdentitaeten = pgTable(
  "liga_externe_identitaet",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ligaVereinId: uuid("liga_verein_id")
      .notNull()
      .references(() => ligaVereine.id, { onDelete: "cascade" }),
    quelle: text("quelle").notNull(),
    externeId: text("externe_id").notNull(),
    externerCode: text("externer_code"),
    name: text("name"),
    logoUrl: text("logo_url"),
    erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
    aktualisiertAm: timestamp("aktualisiert_am", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("liga_externe_identitaet_verein_quelle_idx").on(t.ligaVereinId, t.quelle, t.externeId),
    // Ein ndr.de-Team (Schlüssel "name:<slug>") gehört genau einem Verein.
    uniqueIndex("liga_externe_identitaet_ndr_idx").on(t.quelle, t.externeId).where(sql`${t.quelle} = 'ndr'`),
  ]
);

// Abruf-Status je externer Seite (z.B. "ndr:hbl2:2026/27:md7"): wann zuletzt versucht, wann zuletzt erfolgreich, letzter Fehler und
// Kennzahlen der Seite (meta). Macht den Import fortsetzbar und schonend (nur fällige Seiten) und lässt einen Ausfall der Quelle nachvollziehen,
// ohne vorhandene Daten zu löschen. Nur adminDb (Systemadmin), app_user hat keinen Zugriff.
export const ligaQuellenAbrufe = pgTable(
  "liga_quelle_abruf",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quelle: text("quelle").notNull(),
    schluessel: text("schluessel").notNull(),
    letzterVersuchAm: timestamp("letzter_versuch_am", { mode: "date" }),
    letzterErfolgAm: timestamp("letzter_erfolg_am", { mode: "date" }),
    status: text("status"),
    letzterFehler: text("letzter_fehler"),
    quellUrl: text("quell_url"),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
  },
  (t) => [uniqueIndex("liga_quelle_abruf_quelle_schluessel_idx").on(t.quelle, t.schluessel)]
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

// Vereinslogo für die öffentliche Seite/Web-App: bereits normalisiert (PNG,
// 512x512, siehe lib/liga-logo.ts) und deshalb klein. Eigene Tabelle, damit
// Abfragen auf liga_verein nie das Bild mitladen.
export const ligaVereinLogos = pgTable("liga_verein_logo", {
  ligaVereinId: uuid("liga_verein_id")
    .primaryKey()
    .references(() => ligaVereine.id, { onDelete: "cascade" }),
  png: bytea("png").notNull(),
  // Hauptfarbe des Logos als Farbton (0-359), beim Upload ermittelt (siehe
  // ermittleFarbton in lib/liga-logo.ts) — null bei farblosen Logos
  // (schwarz/weiß/grau), dann gilt die aus dem Slug abgeleitete Farbe.
  farbton: integer("farbton"),
  aktualisiertAm: timestamp("aktualisiert_am", { mode: "date" }).notNull().defaultNow(),
  // Herkunft: "upload" (vom Verein hochgeladen, wird nie automatisch überschrieben) oder "nuliga" (automatisch
  // übernommen). quell_pfad = zuletzt gefundener Bildpfad auf nuLiga (der wodata-Wert ist NICHT stabil), quell_hash =
  // SHA-256 der heruntergeladenen Originaldatei (erkennt Änderungen ohne erneutes Verarbeiten).
  // MIME-Typ der gespeicherten Bytes: Uploads sind normalisierte PNGs, das nuLiga-Logo bleibt das unveränderte Original.
  mime: text("mime").notNull().default("image/png"),
  quelle: text("quelle").notNull().default("upload"),
  quellPfad: text("quell_pfad"),
  quellHash: text("quell_hash"),
  abgerufenAm: timestamp("abgerufen_am", { mode: "date" }),
});

// Sponsor eines Vereins (übernimmt die technischen Kosten): kurzes Bild beim Öffnen der öffentlichen Seite
// dieses Vereins, gepflegt NUR vom Systemadmin unter /system/sponsor (nur adminDb, kein RLS, app_user hat
// keinen Zugriff). Wirksam nur, wenn aktiv UND Bild vorhanden UND der Vertragszeitraum (gueltig_bis, null =
// unbefristet) nicht abgelaufen ist. Das Bild ist ein normalisiertes PNG (lib/sponsor.ts).
export const vereinSponsoren = pgTable("verein_sponsor", {
  vereinId: uuid("verein_id")
    .primaryKey()
    .references((): AnyPgColumn => vereine.id, { onDelete: "cascade" }),
  aktiv: boolean("aktiv").notNull().default(false),
  name: text("name"),
  link: text("link"),
  dauerSekunden: integer("dauer_sekunden").notNull().default(3),
  gueltigBis: date("gueltig_bis", { mode: "string" }),
  png: bytea("png"),
  aktualisiertAm: timestamp("aktualisiert_am", { mode: "date" }).notNull().defaultNow(),
});


// Sponsor EINER Mannschaft, vom Verein selbst gepflegt (Admin → Mannschaften → Sponsoren der Mannschaften).
// Unabhängig vom Vereinssponsor (verein_sponsor, nur Systemadmin): keine Wirkung auf Abrechnung oder
// Sponsorenbild beim Öffnen. Angezeigt als kleine Zeile auf der öffentlichen Mannschaftsseite. Hängt an der
// saisonübergreifenden liga_mannschaft (ohne RLS, deshalb prüft die Action, dass sie zum eigenen Verein gehört).
// Wirksam nur bei aktiv UND Bild UND Zeitraum nicht abgelaufen (sponsorWirksam, lib/sponsor.ts).
export const mannschaftSponsoren = pgTable(
  "mannschaft_sponsor",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vereinId: uuid("verein_id")
      .notNull()
      .references((): AnyPgColumn => vereine.id, { onDelete: "cascade" }),
    ligaMannschaftId: uuid("liga_mannschaft_id")
      .notNull()
      .references(() => ligaMannschaften.id, { onDelete: "cascade" }),
    aktiv: boolean("aktiv").notNull().default(false),
    name: text("name"),
    link: text("link"),
    gueltigBis: date("gueltig_bis", { mode: "string" }),
    bild: bytea("bild"),
    aktualisiertAm: timestamp("aktualisiert_am", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("mannschaft_sponsor_mannschaft_idx").on(t.ligaMannschaftId)]
);


// Neuigkeiten eines Vereins, ABONNIERT aus dem Feed (RSS/Atom) seiner Homepage (vereine.neuigkeiten_feed_url): wir speichern nur Titel,
// einen kurzen Auszug als reinen Text, den Link zum Original und das Datum — keine Bilder, kein HTML, kein Volltext. Öffentlich nur,
// wenn der Verein vereine.neuigkeiten_aktiv eingeschaltet hat. Geschrieben wird per Abruf (lib/neuigkeiten-feed-daten.ts, adminDb).
export const neuigkeiten = pgTable(
  "neuigkeit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vereinId: uuid("verein_id")
      .notNull()
      .references((): AnyPgColumn => vereine.id, { onDelete: "cascade" }),
    // Kennung des Eintrags im Feed (guid/id, sonst der Link): macht den Abruf wiederholbar.
    guid: text("guid").notNull(),
    titel: text("titel").notNull(),
    auszug: text("auszug"),
    link: text("link").notNull(),
    veroeffentlichtAm: timestamp("veroeffentlicht_am", { mode: "date" }).notNull(),
    abgerufenAm: timestamp("abgerufen_am", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("neuigkeit_verein_guid_idx").on(t.vereinId, t.guid), index("neuigkeit_verein_datum_idx").on(t.vereinId, t.veroeffentlichtAm)]
);


// Index ALLER Vereine eines nuLiga-Landesverbands (Vereinssuche clubSearch), nur zum Finden und Einrichten.
// Kein Mandantenbezug, bewusst ohne RLS (öffentliche Vereinsdaten, Schreiben/Lesen nur über adminDb).
// clubId ist die INTERNE nuLiga-ID (aus dem Link), nummer die sichtbare Vereinsnummer — nie verwechseln.
export const nuligaVereinsindex = pgTable(
  "nuliga_vereinsindex",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    verband: text("verband").notNull().default("HHV"),
    clubId: text("club_id").notNull(),
    nummer: text("nummer"),
    name: text("name").notNull(),
    bezirk: text("bezirk"),
    aktualisiertAm: timestamp("aktualisiert_am", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("nuliga_vereinsindex_verband_club_idx").on(t.verband, t.clubId)]
);

// Interne Notizen des Systemadmins zur Ansprache eines Vereins (Instagram, Status). Nur adminDb, `app_user` hat
// keinen Zugriff: der Verein selbst darf das nie sehen (deshalb NICHT auf der mandantenfähigen Tabelle verein).
export const vereinKontakt = pgTable("verein_kontakt", {
  vereinId: uuid("verein_id")
    .primaryKey()
    .references(() => vereine.id, { onDelete: "cascade" }),
  instagram: text("instagram"),
  angeschriebenAm: timestamp("angeschrieben_am", { mode: "date" }),
  notiz: text("notiz"),
  // --- Automatisiertes Outreach (E-Mail-Ansprache aus Impressum) ---
  // Kanal der automatischen Ansprache ("email" = Impressum-Mail, Instagram bleibt von Hand).
  anspracheKanal: text("ansprache_kanal").$type<"email" | "instagram">(),
  // E-Mail-Adresse aus dem Impressum, an die die Outreach-Mail ging.
  anspracheEmail: text("ansprache_email"),
  // Zeitpunkt der ersten automatischen Ansprache-Mail.
  anspracheGesendetAm: timestamp("ansprache_gesendet_am", { mode: "date" }),
  // Follow-up-Mail nach 7 Tagen ohne Reaktion (nur eine, dann Schluss).
  followupGesendetAm: timestamp("followup_gesendet_am", { mode: "date" }),
  // Verein in Vorbereitung, der sich nicht gemeldet hat, ist "inaktiv" gesetzt (automatisch nach Ablauf der Vorschau-Links oder von Hand):
  // keine Vorschau, kein Abruf, keine weitere Ansprache. Reaktivieren (neuer Link) leert den Wert.
  inaktivSeit: timestamp("inaktiv_seit", { mode: "date" }),
  // Vom Empfänger ausgelöste Abmeldung (Klick auf den Abmelde-Link in der Mail).
  outreachAbgemeldetAm: timestamp("outreach_abgemeldet_am", { mode: "date" }),
  // Anzahl fehlgeschlagener Outreach-Versuche (0 Mannschaften oder keine E-Mail).
  // Nach MAX_OUTREACH_VERSUCHEN (3) wird der Verein aus der Kandidaten-Query
  // ausgeschlossen — verhindert, dass nur-Freundschaftsspiel-Vereine den Pool blockieren.
  outreachVersuche: integer("outreach_versuche").notNull().default(0),
  // Zeitpunkt des letzten Outreach-Versuchs (für Debugging/Protokoll).
  outreachLetzterVersuch: timestamp("outreach_letzter_versuch", { mode: "date" }),
});

// Änderungsanträge für gesperrte Stammdaten (Vereins-IDs, Hallen): sobald Funktionsträger eingetragen sind, kann der
// Verein diese Werte nicht mehr selbst ändern (sonst gehen Termine/Dienste verloren), sondern beantragt die Änderung
// mit Grund beim Systemadmin. Nur adminDb, `app_user` hat keinen Zugriff.
export const stammdatenAenderungen = pgTable("stammdaten_aenderung", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  feld: text("feld").notNull(),
  bisherigerWert: text("bisheriger_wert"),
  neuerWert: text("neuer_wert"),
  grund: text("grund").notNull(),
  angefragtVon: text("angefragt_von"),
  status: text("status").$type<"offen" | "genehmigt" | "abgelehnt">().notNull().default("offen"),
  erstelltAm: timestamp("erstellt_am", { mode: "date" }).notNull().defaultNow(),
  entschiedenAm: timestamp("entschieden_am", { mode: "date" }),
  entscheidungNotiz: text("entscheidung_notiz"),
});

// ---------------------------------------------------------------------------
// Vereinsverwaltung (Phase 1: Datenmodell). Je Verein ein Schalter `vereine.vereinsverwaltungAktiv`.
// RLS: migrations/0117 (mitglied/beitragsklasse über verein_id, mitglied_mannschaft indirekt über mitglied,
// beitritt_antrag: Lesen/Ändern nur eigener Verein, Anlegen ohne Login über das öffentliche Formular).
// ---------------------------------------------------------------------------

export const mitglieder = pgTable("mitglied", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  // Verweis auf das Konto, wenn das Mitglied aus den Funktionsträgern übernommen oder mit ihnen abgeglichen wurde (verhindert Doppelanlage).
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  vorname: text("vorname").notNull(),
  geburtsdatum: date("geburtsdatum", { mode: "string" }),
  email: text("email"),
  telefon: text("telefon"),
  geschlecht: text("geschlecht").$type<"m" | "w" | "divers">(),
  // Art der Mitgliedschaft (vom Verein gepflegt, z.B. Fördermitglied); null = keine Angabe. Löschen der Art lässt das Mitglied bestehen.
  artId: uuid("art_id").references((): AnyPgColumn => mitgliedsarten.id, { onDelete: "set null" }),
  status: text("status").$type<"aktiv" | "passiv" | "ausgetreten">().notNull().default("aktiv"),
  eintrittsdatum: date("eintrittsdatum", { mode: "string" }).defaultNow(),
  austrittsdatum: date("austrittsdatum", { mode: "string" }),
  bemerkung: text("bemerkung"),
  erstelltAm: timestamp("erstellt_am", { mode: "date" }).defaultNow(),
  aktualisiertAm: timestamp("aktualisiert_am", { mode: "date" }).defaultNow(),
},
(t) => [uniqueIndex("mitglied_verein_user_idx").on(t.vereinId, t.userId).where(sql`${t.userId} is not null`)]
);

// Mitglied <-> Mannschaft je Saison (Verweis auf die öffentliche liga_mannschaft). Kein eigenes verein_id: die Policy prüft über mitglied.
export const mitgliedMannschaften = pgTable(
  "mitglied_mannschaft",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mitgliedId: uuid("mitglied_id")
      .notNull()
      .references(() => mitglieder.id, { onDelete: "cascade" }),
    mannschaftId: uuid("mannschaft_id")
      .notNull()
      .references(() => ligaMannschaften.id, { onDelete: "cascade" }),
    saison: text("saison").notNull(),
    rolle: text("rolle").$type<"spieler" | "trainer" | "betreuer">().notNull().default("spieler"),
  },
  (t) => [uniqueIndex("mitglied_mannschaft_mitglied_mannschaft_saison_idx").on(t.mitgliedId, t.mannschaftId, t.saison)]
);

// Beitrittsanträge aus dem öffentlichen Formular (ohne Login).
export const beitrittAntraege = pgTable("beitritt_antrag", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  vorname: text("vorname").notNull(),
  geburtsdatum: date("geburtsdatum", { mode: "string" }),
  email: text("email").notNull(),
  telefon: text("telefon"),
  geschlecht: text("geschlecht").$type<"m" | "w" | "divers">(),
  mannschaftId: uuid("mannschaft_id").references(() => ligaMannschaften.id, { onDelete: "set null" }),
  einwilligungen: jsonb("einwilligungen").$type<Record<string, boolean>>(),
  erstelltAm: timestamp("erstellt_am", { mode: "date" }).defaultNow(),
  status: text("status").$type<"offen" | "angenommen" | "abgelehnt">().notNull().default("offen"),
},
(t) => [index("beitritt_antrag_verein_erstellt_idx").on(t.vereinId, t.erstelltAm)]
);

// Arten der Mitgliedschaft, die ein Verein selbst pflegt (Aktives Mitglied, Fördermitglied, Ehrenmitglied ...). Eindeutig je Verein ohne Beachtung der Groß-/Kleinschreibung.
export const mitgliedsarten = pgTable(
  "mitgliedsart",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vereinId: uuid("verein_id")
      .notNull()
      .references(() => vereine.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
  },
  (t) => [uniqueIndex("mitgliedsart_verein_name_idx").on(t.vereinId, sql`lower(${t.name})`)]
);

export const beitragsklassen = pgTable("beitragsklasse", {
  id: uuid("id").primaryKey().defaultRandom(),
  vereinId: uuid("verein_id")
    .notNull()
    .references(() => vereine.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  betrag: integer("betrag").notNull(), // Euro-Cents
  beschreibung: text("beschreibung"),
  aktiv: boolean("aktiv").default(true),
});

// Importprüfung und Papierkorb. Mandantenregeln und Sicherung vor DELETE in 0128.
export const terminPruefung = pgTable("termin_pruefung", {
  terminId: uuid("termin_id").primaryKey().references(() => termine.id, { onDelete: "cascade" }),
  vereinId: uuid("verein_id").notNull().references(() => vereine.id, { onDelete: "cascade" }),
  stand: jsonb("stand").notNull(),
  grund: text("grund").notNull(),
  gemeldet: timestamp("gemeldet", { withTimezone: true }).notNull().defaultNow(),
  behalten: boolean("behalten").notNull().default(false),
});

export const terminPapierkorb = pgTable("termin_papierkorb", {
  id: uuid("id").defaultRandom().primaryKey(),
  vereinId: uuid("verein_id").notNull().references(() => vereine.id, { onDelete: "cascade" }),
  eigentuemer: text("eigentuemer").references(() => users.id, { onDelete: "cascade" }),
  geloescht: timestamp("geloescht", { withTimezone: true }).notNull().defaultNow(),
  spiel: jsonb("spiel").notNull(),
  dienste: jsonb("dienste").notNull(),
  bedarf: jsonb("bedarf").notNull(),
  mitfahrer: jsonb("mitfahrer").notNull(),
}, t => [index("termin_papierkorb_ablauf").on(t.geloescht)]);
