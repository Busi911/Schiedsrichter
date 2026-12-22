# Spielplanimporte und Papierkorb

## Inbetriebnahme

Die Anwendung benötigt die Migration `0128_termin_schutz`. Vor dem Wechsel eine Datenbanksicherung anlegen und die Migration im üblichen Drizzle-Ablauf mit der Datenbank-Administratorrolle anwenden. Die Migration ergänzt zwei mandantengeschützte Tabellen und einen Trigger. Sie löscht keine vorhandenen Termine. Bereits vor dieser Migration entfernte Spiele lassen sich nur aus einem früheren Backup retten.

Der bestehende nächtliche Job `/api/cron/demo-reset` entfernt auch abgelaufene Sicherungen. Den Erfolg dieses Jobs überwachen. Nach 30 Tagen sind Einträge unabhängig vom Lauf nicht mehr abrufbar. Die Sicherung enthält personenbezogene Daten einschließlich der Mitfahrerliste. Bei Datenschutzanfragen und dem Löschkonzept auch den Papierkorb berücksichtigen.

## Verhalten für Vereine

* In **Spiele & Turniere** sehen schreibberechtigte Vereinsadmins den Bereich **Spiele prüfen und wiederherstellen**, sobald ein Eintrag vorliegt. Im **Profil** erscheint die entsprechende Liste für den persönlichen ICS-Kalender.
* **Behalten** unterdrückt dieselbe Meldung bis zum Wiederauftauchen des Spiels oder einer Änderung seines gespeicherten Zustands. **In den Papierkorb** löscht den aktiven Termin samt zugehöriger Einteilung. Vorher mit der Quelle abgleichen. Auch bei kleinen Abweichungen ist eine Entscheidung erforderlich.
* **Wiederherstellen** bringt Termin, Dienstbedarf, Einteilungen und Mitfahrer in einer Transaktion zurück. Bei Turnieren zuerst den Haupttermin und anschließend die Einzelspiele wiederherstellen. Bestehende Datensätze mit derselben Importkennung werden nicht überschrieben. Gelöschte Stammdaten oder bereits belegte IDs können die Wiederherstellung verhindern. In diesem Fall bleibt der Papierkorbeintrag erhalten.
* Frühere Freigabelinks, Mailprotokolle und ausstehende Nachrichten werden nicht wieder aktiviert. Eine Wiederherstellung ändert den offiziellen Spielplan nicht. Eine ausdrücklich gemeldete Absage oder ein fehlender Auswärtsbedarf kann bei der nächsten Synchronisation erneut zur Entfernung führen.
* Verlegungen erhalten bisherige Dienste. Eingeteilte mit Konto werden bei den automatischen Verlegungsabläufen über die Änderung informiert. Personen ohne Konto müssen durch den Verein erreicht werden.

## Schutzumfang

* Der Hallenimport prüft Fehlstellen nur für erfolgreich gelesene Hallen mit Treffern im betreffenden Monat. Fehler beim Abruf schließen die betroffene Halle von der Prüfung aus. Parserfehler sperren die Prüfung für den Lauf. Beim Teamimport gelten die abgerufenen Zeiträume und die erfolgreichen Team-IDs. Erfolgreich gelesene Spiele können unabhängig davon ergänzt und aktualisiert werden.
* Bei persönlichen Kalendern werden ungeeignete Adressen, unvollständige Kalender und mehrdeutige Einträge abgewiesen. Nur HTTPS auf Port 443 und öffentliche IPv4-Ziele, maximal drei Weiterleitungen, zwölf Sekunden und zwei Millionen Bytes. Webcal wird zu HTTPS. Reine IPv6-Hosts und manche Serienkalender mit mehreren Ereignissen gleicher UID werden dadurch nicht unterstützt. Fehlende Termine offener Saisons bleiben bis zur Entscheidung erhalten.
* Für öffentliche Ligadaten von nuLiga, handball.net und NDR gilt ein eigener Schutz. Unvollständig erkannte Ausschnitte und Rückgänge über 20 Prozent im geprüften Bestand erzeugen Warnungen. Kleinere Bereinigungen dürfen nur unverknüpfte künftige Cache-Einträge betreffen. Der Papierkorb betrifft Vereinstermine, keine Rohdaten des öffentlichen Caches. Eine ausdrückliche Auswärtsabsage ist von einem fehlenden Datensatz zu unterscheiden.

## Lokal prüfen

Eine separate PostgreSQL-Testdatenbank mit aktuellen Migrationen verwenden. Für die Integrationsprüfungen TEST_DATABASE_ADMIN_URL und TEST_DATABASE_URL setzen. Die zweite Verbindung verwendet app_user. Die Tests verändern synthetische Datensätze und sind nicht für Produktivdatenbanken geeignet.

```sh
npm ci
npx drizzle-kit migrate
npm test
npm run lint
npx tsc --noEmit
npm run build
```

Für den lokalen Next.js-Build mit gewöhnlichem PostgreSQL den Treiberpatch aus scripts/produkttour in einer Testkopie verwenden. Den Treiberpatch nicht deployen. Für den Mobiltest gegen einen frischen lokalen Demo-Server auf Port 3112 dient `node scripts/produkttour/audit.mjs`. Der Test belegt den letzten Demoplatz. Für den Papierkorb separat eine Fehlstelle anlegen, entfernen, nach Neuladen wiederherstellen und anschließend die Einteilungen kontrollieren.

## Hinweise zur Verarbeitung einzelner Quellen (Paket 2)

* nuLiga erkennt Titel vor dem eigentlichen Tabellenkopf und alternative Nummernspalten. Eine Nummer mit widersprüchlichen Spielangaben bleibt beim Abgleich des Team-Portraits unberücksichtigt. Das betrifft auch nachträglich aktualisierte Zeilen, solange beide Varianten in derselben Antwort stehen.
* handball.net prüft die Seitennummer, wenn sie geliefert wird. Die letzte Seite muss innerhalb eines Abrufs stabil bleiben. Identische Einträge mit gleicher ID zählen einmal. Widersprüche oder vollständig wiederholte Folgeseiten stoppen den betroffenen Abruf. Ohne Seitenangaben lässt sich bei kurzen Listen die Vollständigkeit nicht beweisen.
* NDR übernimmt Spiele nur für die angeforderte Runde. Für Nachholspiele werden die einzelnen Spieltage in den vorhandenen Abrufmetadaten gespeichert. Frühere Metadaten nutzen bis zum nächsten Abruf weiterhin den gesamten Zeitraum.
* Der Hallenimport lädt je Aufruf höchstens zwei Monatsseiten gleichzeitig und fragt dieselbe Hallen-ID je Monat einmal ab. Es gibt keinen vereinsübergreifenden Cache.
* Beim persönlichen ICS-Import entscheidet innerhalb einer Antwort je UID die höhere SEQUENCE, bei Gleichstand der spätere LAST-MODIFIED-Wert. Mehrdeutige Versionen und Serienausnahmen stoppen den Import. Versionsdaten werden nicht dauerhaft gespeichert. Eine später ausgelieferte veraltete Kalenderdatei kann daher weiterhin eine Verschiebung rückgängig machen. Absagen erscheinen für vorhandene offene Termine in der bisherigen Prüfung. Bei METHOD:CANCEL werden nur die ausdrücklich genannten UIDs geprüft. Unveränderte Einträge zählen nicht mehr als Aktualisierung.

Die Änderungen benötigen keine neue Datenbankmigration.

## Abrufverhalten (Paket 3)

Die bestehenden Cron-Zeiten bleiben unverändert. Die Abrufentscheidungen gelten innerhalb dieser Zeitfenster. Es gibt keinen neuen externen Dienst und keine Migration.

* Lesende Abrufe im Spielplanimport haben höchstens einen zweiten Versuch bei HTTP 408, 429, 500, 502, 503, 504 oder ausgewählten temporären Netzwerkfehlern. Die Pause beträgt mindestens fünf Sekunden. Retry-After kann sie verlängern. Bei mehr als 20 Sekunden endet der Abruf ohne zweiten Versuch. Beim privaten Kalender gilt weiterhin das gemeinsame Zeitbudget von zwölf Sekunden, daher entfällt der zweite Versuch bereits bei mehr als fünf Sekunden Wartezeit. HTTP 401/403, ungültige Antwortformate und Datenbankschreibvorgänge werden nicht wiederholt. Der nächste reguläre Lauf bleibt möglich.
* Wartezeiten und laufende Abrufe werden im jeweiligen Serverprozess verwaltet. Nach einem Kaltstart oder auf anderen Instanzen gibt es keinen gemeinsamen Sperr- oder Cachezustand. Ein Cachetreffer verlängert die Gültigkeit nicht. Nach Ablauf führt ein Fehler zu einer Fehlermeldung, niemals zur Ausgabe alter Daten als neuer Erfolg.
* nuLiga und handball.net bündeln gleichzeitige identische Anfragen. Rohdaten werden danach verworfen. Die getrennten Vereinsjobs berücksichtigen nur Spiele ihrer eigenen Quelle. Der kurze Abstand von 45 Minuten gilt für offene heutige und kürzlich ausstehende Ergebnisse. Sonst gelten sechs Stunden. Die tatsächliche Ausführung hängt vom stündlichen Job und dessen Budget ab. Erfolgreich geladene Teams behalten die bisherige Frist von 30 Minuten.
* NDR teilt dieselbe Seite über alle Runden eines Laufs, auch bei Fehlern. Gleichzeitige Läufe teilen die laufende Anfrage. Nach Abschluss einer Runde gilt die bisherige Ruhefrist von sieben Tagen, der nächtliche Vollabruf bleibt erhalten.
* Hallenpläne werden je Monats-URL als ausgewertete Spiele bis zu einer Minute im aktuellen Monat, sonst fünf Minuten wiederverwendet. Höchstens 24 Einträge pro Prozess. Leere Monate, Zusatztexte, Set-Cookie oder Cache-Control schließen diese Wiederverwendung aus. Die tägliche Abfrage bleibt unverändert.
* ICS teilt ausschließlich laufende Anfragen je Verein, Nutzer und Feed. Der tägliche Job überspringt erfolgreiche Abrufe der letzten 30 Minuten. Manuelle Aktualisierung bleibt möglich. Bei Fehlern zeigt das Profil den Zeitpunkt des Versuchs und warnt vor einem möglicherweise veralteten Kalender. Ein Wechsel der URL setzt den angezeigten Status zurück.
