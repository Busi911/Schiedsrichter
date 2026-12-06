"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SubmitButton } from "@/components/submit-button";
import type { AuswahlMannschaft } from "@/lib/nuliga/zusatzquellen";
import { zusatzMannschaftenLaden } from "@/app/admin/(dashboard)/einstellungen/zusatzquelle-actions";

// Zusatzquelle (Partnerverein, z.B. Spielgemeinschaft) anlegen oder ihre Mannschaften ändern: Vereins-ID eingeben,
// "Mannschaften anzeigen" lädt die Liste des Partnervereins, angehakt wird genau, was übernommen werden soll
// (Betreiber 06.12.2026: Kategorie + Namensteil reichten bei Spielgemeinschaften nicht). Gespeichert wird über `aktion`.
export function ZusatzquelleFormular({
  aktion,
  vorgabe,
  onAbbrechen,
  nurHinzufuegen = false,
}: {
  aktion: (formData: FormData) => Promise<void>;
  // Stammdaten gesperrt (Dienste eingetragen): bisher angehakte Mannschaften bleiben fest, nur Dazuanhaken ist möglich.
  nurHinzufuegen?: boolean;
  // Gesetzt beim Ändern einer bestehenden Zusatzquelle: ID und Quelle stehen fest, die Auswahl ist vorbelegt.
  vorgabe?: { quelle: "nuliga" | "handball_net"; clubId: string; bezeichnung: string | null; mannschaften: string[] };
  onAbbrechen?: () => void;
}) {
  const [quelle, setQuelle] = useState<"nuliga" | "handball_net">(vorgabe?.quelle ?? "nuliga");
  const [clubId, setClubId] = useState(vorgabe?.clubId ?? "");
  const [bezeichnung, setBezeichnung] = useState(vorgabe?.bezeichnung ?? "");
  const [liste, setListe] = useState<AuswahlMannschaft[] | null>(null);
  const [saison, setSaison] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laedt, startLaden] = useTransition();
  const fest = Boolean(vorgabe);

  function laden() {
    setFehler(null);
    startLaden(async () => {
      const ergebnis = await zusatzMannschaftenLaden(quelle, clubId);
      if (!ergebnis.ok) {
        setListe(null);
        setFehler(ergebnis.fehler);
        return;
      }
      setListe(ergebnis.mannschaften);
      setSaison(ergebnis.saison);
      if (!bezeichnung && ergebnis.vereinsname) setBezeichnung(ergebnis.vereinsname);
      if (ergebnis.mannschaften.length === 0) setFehler("Beim Partnerverein ist in dieser Saison keine Mannschaft gemeldet.");
    });
  }

  // Beim Ändern einer bestehenden Zusatzquelle die Liste gleich laden (ID und Quelle stehen fest).
  const geladen = useRef(false);
  useEffect(() => {
    if (fest && !geladen.current) {
      geladen.current = true;
      laden();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const angehakt = new Set(vorgabe?.mannschaften ?? []);
  const fehlendeVorauswahl = liste ? (vorgabe?.mannschaften ?? []).filter((k) => !liste.some((m) => m.schluessel === k)) : [];

  return (
    <form action={aktion} className="flex flex-col gap-3">
      <input type="hidden" name="zusatzQuelle" value={quelle} />
      {/* Gesperrt: die bisherige Auswahl wird immer mitgeschickt (deaktivierte Kästchen sendet der Browser nicht). */}
      {nurHinzufuegen && vorgabe?.mannschaften.map((k) => <input key={k} type="hidden" name="zusatzMannschaft" value={k} />)}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`zusatzClubId-${vorgabe?.clubId ?? "neu"}`}>Vereins-ID des Partnervereins</Label>
          <Input
            id={`zusatzClubId-${vorgabe?.clubId ?? "neu"}`}
            name="zusatzClubId"
            placeholder="nuLiga: 69692 · handball.net: 0b8y490"
            value={clubId}
            readOnly={fest}
            onChange={(e) => {
              setClubId(e.target.value);
              setListe(null);
            }}
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`zusatzBezeichnung-${vorgabe?.clubId ?? "neu"}`}>Bezeichnung (optional)</Label>
          <Input
            id={`zusatzBezeichnung-${vorgabe?.clubId ?? "neu"}`}
            name="zusatzBezeichnung"
            placeholder="z.B. wJSG Bieber/Heuchelheim"
            value={bezeichnung}
            onChange={(e) => setBezeichnung(e.target.value)}
          />
        </div>
      </div>
      {!fest && (
        <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <legend className="mb-1 text-sm">Quelle der ID</legend>
          <label className="flex items-center gap-1.5">
            <input
              type="radio"
              name="zusatzQuelleWahl"
              checked={quelle === "nuliga"}
              onChange={() => {
                setQuelle("nuliga");
                setListe(null);
              }}
            />{" "}
            nuLiga (Landesverband)
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="radio"
              name="zusatzQuelleWahl"
              checked={quelle === "handball_net"}
              onChange={() => {
                setQuelle("handball_net");
                setListe(null);
              }}
            />{" "}
            handball.net (z.B. Jugendbundesliga)
          </label>
        </fieldset>
      )}

      {!liste && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={laden} disabled={laedt || !clubId.trim()}>
            {laedt && <Loader2 className="animate-spin" />}
            {laedt ? "Lädt die Mannschaften…" : "Mannschaften anzeigen"}
          </Button>
          {onAbbrechen && (
            <Button type="button" size="sm" variant="outline" onClick={onAbbrechen}>
              Abbrechen
            </Button>
          )}
        </div>
      )}
      {fehler && <p className="text-sm text-destructive">{fehler}</p>}

      {liste && liste.length > 0 && (
        <>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-sm">
              Welche Mannschaften gehören zu euch?{saison ? ` (Saison ${saison})` : ""}
            </legend>
            <div className="flex flex-col gap-1">
              {liste.map((m) => {
                const fest = nurHinzufuegen && angehakt.has(m.schluessel);
                return (
                <label key={m.schluessel} className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    name={fest ? undefined : "zusatzMannschaft"}
                    value={m.schluessel}
                    defaultChecked={angehakt.has(m.schluessel)}
                    disabled={fest}
                    className="mt-0.5"
                  />
                  <span className="min-w-0">
                    <span className="font-medium">{m.name}</span>
                    {m.ligen.length > 0 && <span className="block text-xs text-muted-foreground">{m.ligen.join(" · ")}</span>}
                    {fest && <span className="block text-xs text-muted-foreground">Abwählen nur per Änderungsantrag</span>}
                  </span>
                </label>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              Übernommen werden nur die angehakten Mannschaften. Meldet der Partnerverein später eine weitere Mannschaft für euch,
              hakt ihr sie hier nachträglich an.
            </p>
            {nurHinzufuegen && (
              <p className="text-xs text-muted-foreground">
                Weil schon Dienste eingetragen sind, könnt ihr hier nur Mannschaften dazu anhaken. Abwählen oder entfernen bitte
                oben über „Änderung beantragen“.
              </p>
            )}
            {fehlendeVorauswahl.length > 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {nurHinzufuegen
                  ? `${fehlendeVorauswahl.length} bisher angehakte Mannschaft(en) sind in dieser Saison nicht mehr gemeldet; sie bleiben in der Auswahl.`
                  : `${fehlendeVorauswahl.length} bisher angehakte Mannschaft(en) sind in dieser Saison nicht mehr gemeldet und fallen beim Speichern weg.`}
              </p>
            )}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <SubmitButton size="sm" pendingText="Speichert und lädt… (bis ca. 1 Minute)">
              {fest ? "Auswahl speichern & laden" : "Hinzufügen & laden"}
            </SubmitButton>
            <Button type="button" size="sm" variant="outline" onClick={() => (onAbbrechen ? onAbbrechen() : setListe(null))}>
              Abbrechen
            </Button>
          </div>
        </>
      )}
    </form>
  );
}

// Button "Mannschaften ändern" an einer bestehenden Zusatzquelle: klappt das Formular mit der bisherigen Auswahl auf.
export function ZusatzquelleBearbeiten({
  aktion,
  vorgabe,
  nurHinzufuegen = false,
}: {
  aktion: (formData: FormData) => Promise<void>;
  nurHinzufuegen?: boolean;
  vorgabe: { quelle: "nuliga" | "handball_net"; clubId: string; bezeichnung: string | null; mannschaften: string[] };
}) {
  const [offen, setOffen] = useState(false);
  if (!offen) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setOffen(true)}>
        {nurHinzufuegen ? "Mannschaften dazu anhaken" : "Mannschaften ändern"}
      </Button>
    );
  }
  return (
    <div className="w-full rounded-lg border p-3">
      <ZusatzquelleFormular aktion={aktion} vorgabe={vorgabe} nurHinzufuegen={nurHinzufuegen} onAbbrechen={() => setOffen(false)} />
    </div>
  );
}
