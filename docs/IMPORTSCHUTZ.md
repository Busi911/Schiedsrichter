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
