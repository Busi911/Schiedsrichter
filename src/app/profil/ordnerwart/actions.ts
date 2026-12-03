"use server";

import { revalidatePath } from "next/cache";
import { demoSichereEmail } from "@/lib/demo-verein";
import { and, eq } from "drizzle-orm";
import { requireSession } from "@/lib/session";
import { withTenant } from "@/db";
import {
  funktionstraegerRollen,
  mannschaften,
  termine,
  terminZuordnungen,
  users,
  vereine,
} from "@/db/schema";
import {
  abmeldungEntschiedenInhalt,
  pruefeKeineZeitUeberschneidung,
  zuordnungEntferntInhalt,
  zuordnungsMailInhalt,
} from "@/lib/zuordnung";
import { bedarfFuer, mannschaftBedarfDeaktiviertFuer, bedarfOverrideFuer } from "@/lib/dienste";
import { emailAlsHtml, emailAlsText } from "@/lib/email-layout";
import {
  istOrdnerwart,
  ORDNER_ROLLEN,
  pruefeKeineOrdnerDoppelrolle,
  pruefeOrdnerBesetzungsgrenze,
} from "@/lib/ordnerwart";
import { sendMail } from "@/lib/mailer";
import { vergebeEinmalPasswortFallsNoetig } from "@/lib/passwort";
import { willkommensInhalt } from "@/lib/willkommens-mail";
import { terminMailHtml, terminMailText } from "@/lib/termin-mail";
import { generiereOeffentlichenToken } from "@/lib/token";

type OrdnerRolle = (typeof ORDNER_ROLLEN)[number];

// Eigene, bewusst eng begrenzte Actions (siehe Kommentar in
// schiedsrichterwart/actions.ts) — der Ordnerwart darf NUR die Rollen in
// ORDNER_ROLLEN ("ordner"/"kioskdienst"/"kassierer") zuordnen bzw.
// entfernen. Anders als Schiedsrichter/
// Zeitnehmer/Sekretär gibt es hier KEINE feste Gespann-Obergrenze — die
// Kapazität ist der konfigurierte Dienste-Bedarf (siehe bedarfFuer), exakt
// dieselbe Prüfung wie bei der Selbst-Anmeldung in profil/actions.ts.
async function requireOrdnerwartZugriff() {
  const session = await requireSession();
  const vereinId = session.user.vereinId!;
  // Admins dürfen unabhängig von einer eigenen Ordnerwart-Rolle (siehe
  // gleicher Bypass in page.tsx).
  const berechtigt =
    session.user.istAdmin || (await istOrdnerwart(vereinId, session.user.id));
  if (!berechtigt) {
    throw new Error("Keine Berechtigung als Ordner-/Kioskdienstwart.");
  }
  return { session, vereinId };
}

// Zuordnung einer Person OHNE Zugang im System (nur Name, z.B. ein Elternteil) —
// Pendant zu zeitnehmerOhneLoginZuordnen. Dieselben Prüfungen wie bei der
// Zuordnung mit Konto: Besetzungsgrenze (Dienste-Bedarf) und Doppelrolle
// (hier nur ein Hinweis über die Rollen hinweg, dieselbe Rolle bleibt blockiert).
export async function ordnerOhneLoginZuordnen(formData: FormData) {
  const { vereinId } = await requireOrdnerwartZugriff();

  const terminId = formData.get("terminId");
  const name = formData.get("name");
  const rolleRoh = formData.get("rolle");

  if (typeof terminId !== "string" || !terminId) {
    throw new Error("Termin ist erforderlich.");
  }
  if (typeof name !== "string" || !name.trim()) {
    throw new Error("Name ist erforderlich.");
  }
  if (typeof rolleRoh !== "string" || !(ORDNER_ROLLEN as readonly string[]).includes(rolleRoh)) {
    throw new Error("Bitte eine Rolle auswählen.");
  }
  const rolle = rolleRoh as OrdnerRolle;
  const externerName = name.trim();

  await withTenant(vereinId, async (tx) => {
    const termin = await tx.query.termine.findFirst({
      where: and(eq(termine.id, terminId), eq(termine.vereinId, vereinId)),
    });
    if (!termin) throw new Error("Termin nicht gefunden.");

    await pruefeOrdnerBesetzungsgrenze(tx, vereinId, terminId, termin, rolle);
    await pruefeKeineZeitUeberschneidung(tx, terminId, { externerName });
    await pruefeKeineOrdnerDoppelrolle(tx, terminId, { externerName }, rolle);

    await tx.insert(terminZuordnungen).values({
      terminId,
      userId: null,
      externerName,
      funktionstraegerTyp: rolle,
      quelle: "zugeordnet_durch_admin",
    });
  });

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
  revalidatePath("/admin/kalender");
}

export async function ordnerZuordnen(formData: FormData) {
  const { vereinId } = await requireOrdnerwartZugriff();

  const terminId = formData.get("terminId");
  const auswahl = formData.get("personRolle");
  const ersetzeZuordnungIds = formData.getAll("ersetzeZuordnungId");

  if (typeof terminId !== "string" || !terminId) {
    throw new Error("Termin ist erforderlich.");
  }
  if (typeof auswahl !== "string" || !auswahl.includes("|")) {
    throw new Error("Bitte eine Person auswählen.");
  }
  const [userId, rolleRoh] = auswahl.split("|");
  if (!userId || !(ORDNER_ROLLEN as readonly string[]).includes(rolleRoh)) {
    throw new Error("Ungültige Auswahl.");
  }
  const rolle = rolleRoh as OrdnerRolle;

  const { neu, entfernt } = await withTenant(vereinId, async (tx) => {
    // userId kommt roh aus dem Formular — "user" hat bewusst KEIN RLS
    // (siehe 0001_enable_rls_multi_tenant.sql), Mandantentrennung muss hier
    // deshalb explizit geprüft werden.
    const person = await tx.query.users.findFirst({
      where: and(eq(users.id, userId), eq(users.vereinId, vereinId)),
    });
    if (!person) throw new Error("Person nicht gefunden.");

    const termin = await tx.query.termine.findFirst({
      where: eq(termine.id, terminId),
    });
    if (!termin) throw new Error("Termin nicht gefunden.");

    const verein = await tx.query.vereine.findFirst({
      where: eq(vereine.id, vereinId),
    });
    if (!verein) throw new Error("Verein nicht gefunden.");

    // Wer beim "Ersetzen" verdrängt wird, bekommt eine eigene Mail — nur
    // möglich, wenn die Person einen Account hat (ohne Login kein Empfänger).
    const entfernt: {
      email: string;
      rolle: OrdnerRolle;
      termin: typeof termin;
      vereinName: string;
    }[] = [];
    for (const zuordnungId of ersetzeZuordnungIds) {
      if (typeof zuordnungId !== "string" || !zuordnungId) continue;
      const zuordnung = await tx.query.terminZuordnungen.findFirst({
        where: and(
          eq(terminZuordnungen.id, zuordnungId),
          eq(terminZuordnungen.terminId, terminId)
        ),
      });
      if (
        !zuordnung ||
        !(ORDNER_ROLLEN as readonly string[]).includes(
          zuordnung.funktionstraegerTyp
        )
      ) {
        continue;
      }
      await tx
        .delete(terminZuordnungen)
        .where(eq(terminZuordnungen.id, zuordnungId));

      if (zuordnung.userId) {
        const entfernteMitAccount = await tx.query.users.findFirst({
          where: eq(users.id, zuordnung.userId),
        });
        if (entfernteMitAccount) {
          entfernt.push({
            email: entfernteMitAccount.email,
            rolle: zuordnung.funktionstraegerTyp as OrdnerRolle,
            termin,
            vereinName: verein.name,
          });
        }
      }
    }

    const vorhanden = await tx.query.terminZuordnungen.findFirst({
      where: and(
        eq(terminZuordnungen.terminId, terminId),
        eq(terminZuordnungen.userId, userId),
        eq(terminZuordnungen.funktionstraegerTyp, rolle)
      ),
    });
    if (vorhanden) return { neu: null, entfernt };

    await pruefeKeineZeitUeberschneidung(tx, terminId, { userId });

    const mannschaft = termin.mannschaftId
      ? await tx.query.mannschaften.findFirst({
          where: eq(mannschaften.id, termin.mannschaftId),
        })
      : null;
    const bedarf = bedarfFuer(
      verein,
      termin.typ,
      rolle,
      termin.pflichtspiel,
      termin.freundschaftsTyp,
      bedarfOverrideFuer(termin, rolle),
      mannschaftBedarfDeaktiviertFuer(mannschaft, rolle)
    );
    const bestehende = await tx.query.terminZuordnungen.findMany({
      where: and(
        eq(terminZuordnungen.terminId, terminId),
        eq(terminZuordnungen.funktionstraegerTyp, rolle)
      ),
    });
    if (bestehende.length >= bedarf) {
      throw new Error("Für diesen Dienst sind bereits genug Personen eingetragen.");
    }

    await tx.insert(terminZuordnungen).values({
      terminId,
      userId,
      funktionstraegerTyp: rolle,
      quelle: "zugeordnet_durch_admin",
    });

    return {
      neu: { termin, email: person.email, vereinName: verein.name, rolle },
      entfernt,
    };
  });

  if (neu) {
    const mailParams = {
      vereinName: neu.vereinName,
      ...zuordnungsMailInhalt(neu.rolle, neu.termin),
    };
    try {
      await sendMail(
        neu.email,
        "Neue Termin-Zuordnung",
        terminMailText(mailParams),
        terminMailHtml(mailParams)
      );
    } catch (err) {
      console.error("Zuordnungs-Mail konnte nicht gesendet werden:", err);
    }
  }
  for (const e of entfernt) {
    const mailParams = {
      vereinName: e.vereinName,
      ...zuordnungEntferntInhalt(e.rolle, e.termin),
    };
    try {
      await sendMail(
        e.email,
        "Termin-Zuordnung entfernt",
        terminMailText(mailParams),
        terminMailHtml(mailParams)
      );
    } catch (err) {
      console.error("Entfernungs-Mail konnte nicht gesendet werden:", err);
    }
  }

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
  revalidatePath("/admin/kalender");
}

export async function ordnerZuordnungEntfernen(formData: FormData) {
  const { vereinId } = await requireOrdnerwartZugriff();

  const zuordnungId = formData.get("zuordnungId");
  if (typeof zuordnungId !== "string" || !zuordnungId) {
    throw new Error("Zuordnung fehlt.");
  }

  const benachrichtigung = await withTenant(vereinId, async (tx) => {
    const zuordnung = await tx.query.terminZuordnungen.findFirst({
      where: eq(terminZuordnungen.id, zuordnungId),
    });
    if (
      !zuordnung ||
      !(ORDNER_ROLLEN as readonly string[]).includes(zuordnung.funktionstraegerTyp)
    ) {
      throw new Error(
        "Zuordnung nicht gefunden oder keine Ordner-/Kioskdienst-Rolle."
      );
    }
    await tx
      .delete(terminZuordnungen)
      .where(eq(terminZuordnungen.id, zuordnungId));

    if (!zuordnung.userId) return null; // ohne Login kein Empfänger

    const [person, termin, verein] = await Promise.all([
      tx.query.users.findFirst({ where: eq(users.id, zuordnung.userId) }),
      tx.query.termine.findFirst({ where: eq(termine.id, zuordnung.terminId) }),
      tx.query.vereine.findFirst({ where: eq(vereine.id, vereinId) }),
    ]);
    if (!person || !termin) return null;

    return {
      termin,
      email: person.email,
      rolle: zuordnung.funktionstraegerTyp as OrdnerRolle,
      vereinName: verein?.name ?? "HandballerPate",
    };
  });

  if (benachrichtigung) {
    const mailParams = {
      vereinName: benachrichtigung.vereinName,
      ...zuordnungEntferntInhalt(benachrichtigung.rolle, benachrichtigung.termin),
    };
    try {
      await sendMail(
        benachrichtigung.email,
        "Termin-Zuordnung entfernt",
        terminMailText(mailParams),
        terminMailHtml(mailParams)
      );
    } catch (err) {
      console.error("Entfernungs-Mail konnte nicht gesendet werden:", err);
    }
  }

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
  revalidatePath("/admin/kalender");
}

// Bestätigt eine Abmeldeanfrage (siehe selbstAbmelden in profil/actions.ts,
// terminZuordnungen.abmeldungAngefragtAm) — entfernt die Zuordnung jetzt
// tatsächlich und informiert die Person, dass ihre Abmeldung durch ist.
export async function abmeldungGenehmigen(formData: FormData) {
  const { vereinId } = await requireOrdnerwartZugriff();

  const zuordnungId = formData.get("zuordnungId");
  if (typeof zuordnungId !== "string" || !zuordnungId) {
    throw new Error("Zuordnung fehlt.");
  }

  const benachrichtigung = await withTenant(vereinId, async (tx) => {
    const zuordnung = await tx.query.terminZuordnungen.findFirst({
      where: eq(terminZuordnungen.id, zuordnungId),
    });
    if (
      !zuordnung ||
      !(ORDNER_ROLLEN as readonly string[]).includes(zuordnung.funktionstraegerTyp) ||
      !zuordnung.abmeldungAngefragtAm
    ) {
      throw new Error("Keine offene Abmeldeanfrage für diese Zuordnung.");
    }
    await tx
      .delete(terminZuordnungen)
      .where(eq(terminZuordnungen.id, zuordnungId));

    if (!zuordnung.userId) return null; // ohne Login kein Empfänger

    const [person, termin] = await Promise.all([
      tx.query.users.findFirst({ where: eq(users.id, zuordnung.userId) }),
      tx.query.termine.findFirst({ where: eq(termine.id, zuordnung.terminId) }),
    ]);
    if (!person || !termin) return null;

    return { termin, email: person.email, rolle: zuordnung.funktionstraegerTyp as OrdnerRolle };
  });

  if (benachrichtigung) {
    const inhalt = abmeldungEntschiedenInhalt(
      benachrichtigung.rolle,
      benachrichtigung.termin,
      true
    );
    try {
      await sendMail(
        benachrichtigung.email,
        "Abmeldung bestätigt",
        emailAlsText(inhalt),
        emailAlsHtml(inhalt)
      );
    } catch (err) {
      console.error("Bestätigungs-Mail konnte nicht gesendet werden:", err);
    }
  }

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
  revalidatePath("/profil");
  revalidatePath("/admin/kalender");
}

// Gegenstück zu abmeldungGenehmigen — lehnt die Anfrage ab, die Zuordnung
// bleibt bestehen (Person weiterhin eingeteilt).
export async function abmeldungAblehnen(formData: FormData) {
  const { vereinId } = await requireOrdnerwartZugriff();

  const zuordnungId = formData.get("zuordnungId");
  if (typeof zuordnungId !== "string" || !zuordnungId) {
    throw new Error("Zuordnung fehlt.");
  }

  const benachrichtigung = await withTenant(vereinId, async (tx) => {
    const zuordnung = await tx.query.terminZuordnungen.findFirst({
      where: eq(terminZuordnungen.id, zuordnungId),
    });
    if (
      !zuordnung ||
      !(ORDNER_ROLLEN as readonly string[]).includes(zuordnung.funktionstraegerTyp) ||
      !zuordnung.abmeldungAngefragtAm
    ) {
      throw new Error("Keine offene Abmeldeanfrage für diese Zuordnung.");
    }
    await tx
      .update(terminZuordnungen)
      .set({ abmeldungAngefragtAm: null })
      .where(eq(terminZuordnungen.id, zuordnungId));

    if (!zuordnung.userId) return null; // ohne Login kein Empfänger

    const [person, termin] = await Promise.all([
      tx.query.users.findFirst({ where: eq(users.id, zuordnung.userId) }),
      tx.query.termine.findFirst({ where: eq(termine.id, zuordnung.terminId) }),
    ]);
    if (!person || !termin) return null;

    return { termin, email: person.email, rolle: zuordnung.funktionstraegerTyp as OrdnerRolle };
  });

  if (benachrichtigung) {
    const inhalt = abmeldungEntschiedenInhalt(
      benachrichtigung.rolle,
      benachrichtigung.termin,
      false
    );
    try {
      await sendMail(
        benachrichtigung.email,
        "Abmeldung abgelehnt",
        emailAlsText(inhalt),
        emailAlsHtml(inhalt)
      );
    } catch (err) {
      console.error("Ablehnungs-Mail konnte nicht gesendet werden:", err);
    }
  }

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
  revalidatePath("/profil");
  revalidatePath("/admin/kalender");
}

// Schaltet den Ordner-, Kioskdienst- bzw. Kassierer-Bedarf für EINE
// Mannschaft+Rolle-Kombination komplett aus/ein (siehe
// mannschaften.ordnerBedarfDeaktiviert/kioskdienstBedarfDeaktiviert/
// kassiererBedarfDeaktiviert in db/schema.ts) — z.B. für eine
// Jugend-Mannschaft ohne eigene Heimspiele mit Publikum. Wirkt sofort auf
// alle Termine dieser Mannschaft, auch bereits bestehende offene
// (bedarfFuer wird live berechnet, kein Snapshot). Analog zu
// zeitnehmerMannschaftBedarfUmschalten (profil/zeitnehmerwart/actions.ts).
export async function ordnerMannschaftBedarfUmschalten(formData: FormData) {
  const { vereinId } = await requireOrdnerwartZugriff();

  const mannschaftId = formData.get("mannschaftId");
  if (typeof mannschaftId !== "string" || !mannschaftId) {
    throw new Error("Mannschaft fehlt.");
  }
  const rolleRoh = formData.get("rolle");
  if (
    typeof rolleRoh !== "string" ||
    !(ORDNER_ROLLEN as readonly string[]).includes(rolleRoh)
  ) {
    throw new Error("Rolle fehlt.");
  }
  const rolle = rolleRoh as OrdnerRolle;

  await withTenant(vereinId, async (tx) => {
    const mannschaft = await tx.query.mannschaften.findFirst({
      where: and(eq(mannschaften.id, mannschaftId), eq(mannschaften.vereinId, vereinId)),
    });
    if (!mannschaft) throw new Error("Mannschaft nicht gefunden.");

    if (rolle === "ordner") {
      await tx
        .update(mannschaften)
        .set({ ordnerBedarfDeaktiviert: !mannschaft.ordnerBedarfDeaktiviert })
        .where(eq(mannschaften.id, mannschaftId));
    } else if (rolle === "kioskdienst") {
      await tx
        .update(mannschaften)
        .set({ kioskdienstBedarfDeaktiviert: !mannschaft.kioskdienstBedarfDeaktiviert })
        .where(eq(mannschaften.id, mannschaftId));
    } else {
      await tx
        .update(mannschaften)
        .set({ kassiererBedarfDeaktiviert: !mannschaft.kassiererBedarfDeaktiviert })
        .where(eq(mannschaften.id, mannschaftId));
    }
  });

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
}

// Analog zu zeitnehmerSelbstanmeldungLinkErneuern/-Deaktivieren in
// profil/zeitnehmerwart/actions.ts, aber für vereine.ordnerSelbstanmeldungToken
// (siehe /ordner-eintragen/[token]).
export async function ordnerSelbstanmeldungLinkErneuern() {
  const { vereinId } = await requireOrdnerwartZugriff();

  await withTenant(vereinId, async (tx) => {
    const verein = await tx.query.vereine.findFirst({
      where: eq(vereine.id, vereinId),
    });
    await tx
      .update(vereine)
      .set({
        ordnerSelbstanmeldungToken: generiereOeffentlichenToken(verein?.name ?? ""),
      })
      .where(eq(vereine.id, vereinId));
  });

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
}

export async function ordnerSelbstanmeldungDeaktivieren() {
  const { vereinId } = await requireOrdnerwartZugriff();

  await withTenant(vereinId, (tx) =>
    tx
      .update(vereine)
      .set({ ordnerSelbstanmeldungToken: null })
      .where(eq(vereine.id, vereinId))
  );

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
}

// Bestätigt (oder korrigiert) den Namensabgleich einer öffentlichen
// Selbsteintragung (siehe findeNamensVorschlag in lib/namens-abgleich.ts) —
// analog zu zeitnehmerVorschlagBestaetigen in profil/zeitnehmerwart/actions.ts,
// siehe dortige Kommentare.
export async function ordnerVorschlagBestaetigen(formData: FormData) {
  const { vereinId } = await requireOrdnerwartZugriff();

  const zuordnungId = formData.get("zuordnungId");
  const userId = formData.get("userId");
  if (typeof zuordnungId !== "string" || !zuordnungId) {
    throw new Error("Zuordnung fehlt.");
  }
  if (typeof userId !== "string" || !userId) {
    throw new Error("Bitte eine Person auswählen.");
  }

  const bestaetigung = await withTenant(vereinId, async (tx) => {
    const zuordnung = await tx.query.terminZuordnungen.findFirst({
      where: eq(terminZuordnungen.id, zuordnungId),
    });
    if (
      !zuordnung ||
      !(ORDNER_ROLLEN as readonly string[]).includes(zuordnung.funktionstraegerTyp) ||
      zuordnung.userId
    ) {
      throw new Error(
        "Zuordnung nicht gefunden, keine Ordner-/Kioskdienst-Rolle, oder bereits bestätigt."
      );
    }

    const person = await tx.query.users.findFirst({
      where: and(eq(users.id, userId), eq(users.vereinId, vereinId)),
    });
    if (!person) throw new Error("Person nicht gefunden.");

    const vorhanden = await tx.query.terminZuordnungen.findFirst({
      where: and(
        eq(terminZuordnungen.terminId, zuordnung.terminId),
        eq(terminZuordnungen.userId, userId),
        eq(terminZuordnungen.funktionstraegerTyp, zuordnung.funktionstraegerTyp)
      ),
    });
    if (vorhanden) {
      // Person ist für diese Rolle an diesem Termin bereits (anderweitig)
      // zugeordnet — die self-eingetragene Dublette entfernen statt einen
      // zweiten Eintrag für dieselbe Person/Rolle zu behalten.
      await tx
        .delete(terminZuordnungen)
        .where(eq(terminZuordnungen.id, zuordnungId));
      return null;
    }

    await tx
      .update(terminZuordnungen)
      .set({ userId, externerName: null, matchVorschlagUserId: null })
      .where(eq(terminZuordnungen.id, zuordnungId));

    const termin = await tx.query.termine.findFirst({
      where: eq(termine.id, zuordnung.terminId),
    });
    if (!termin) return null;

    const verein = await tx.query.vereine.findFirst({
      where: eq(vereine.id, vereinId),
    });

    return {
      termin,
      email: person.email,
      vereinName: verein?.name ?? "HandballerPate",
      rolle: zuordnung.funktionstraegerTyp as OrdnerRolle,
    };
  });

  if (bestaetigung) {
    const mailParams = {
      vereinName: bestaetigung.vereinName,
      ...zuordnungsMailInhalt(bestaetigung.rolle, bestaetigung.termin),
    };
    try {
      await sendMail(
        bestaetigung.email,
        "Neue Termin-Zuordnung",
        terminMailText(mailParams),
        terminMailHtml(mailParams)
      );
    } catch (err) {
      console.error("Zuordnungs-Mail konnte nicht gesendet werden:", err);
    }
  }

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
  revalidatePath("/admin/kalender");
}

// Für Selbsteintragungen ohne passenden Kandidaten (oder wenn keiner der
// vorgeschlagenen Kandidaten tatsächlich zutrifft) — analog zu
// zeitnehmerNeuAnlegenUndBestaetigen in profil/zeitnehmerwart/actions.ts,
// siehe dortige Kommentare (legt die Person mit einer vom Wart eingegebenen
// E-Mail an — Platzhalter reicht — und bestätigt die Zuordnung in einem
// Schritt, statt den Umweg über /admin/funktionstraeger zu erzwingen).
export async function ordnerNeuAnlegenUndBestaetigen(formData: FormData) {
  const { vereinId } = await requireOrdnerwartZugriff();

  const zuordnungId = formData.get("zuordnungId");
  const email = formData.get("email");
  if (typeof zuordnungId !== "string" || !zuordnungId) {
    throw new Error("Zuordnung fehlt.");
  }
  if (typeof email !== "string" || !email.trim()) {
    throw new Error("E-Mail ist erforderlich.");
  }
  const normalizedEmail = await demoSichereEmail(vereinId, email);

  await withTenant(vereinId, async (tx) => {
    const zuordnung = await tx.query.terminZuordnungen.findFirst({
      where: eq(terminZuordnungen.id, zuordnungId),
    });
    if (
      !zuordnung ||
      !(ORDNER_ROLLEN as readonly string[]).includes(
        zuordnung.funktionstraegerTyp
      ) ||
      zuordnung.userId ||
      !zuordnung.externerName
    ) {
      throw new Error(
        "Zuordnung nicht gefunden, keine Ordner-/Kioskdienst-/Kassierer-Rolle, oder bereits bestätigt."
      );
    }
    const rolle = zuordnung.funktionstraegerTyp as OrdnerRolle;

    let person = await tx.query.users.findFirst({
      where: eq(users.email, normalizedEmail),
    });
    if (person && person.vereinId !== vereinId) {
      throw new Error(
        "Diese E-Mail-Adresse ist bereits einem anderen Verein zugeordnet."
      );
    }
    if (!person) {
      [person] = await tx
        .insert(users)
        .values({
          email: normalizedEmail,
          name: zuordnung.externerName,
          vereinId,
        })
        .returning();
    }

    const vorhandeneRolle = await tx.query.funktionstraegerRollen.findFirst({
      where: and(
        eq(funktionstraegerRollen.userId, person.id),
        eq(funktionstraegerRollen.typ, rolle)
      ),
    });
    if (!vorhandeneRolle) {
      await tx.insert(funktionstraegerRollen).values({
        userId: person.id,
        typ: rolle,
        aktiv: true,
      });
    } else if (!vorhandeneRolle.aktiv) {
      await tx
        .update(funktionstraegerRollen)
        .set({ aktiv: true })
        .where(eq(funktionstraegerRollen.id, vorhandeneRolle.id));
    }

    // Wie in ordnerVorschlagBestaetigen: ist die (wiederverwendete) Person
    // für diese Rolle an diesem Termin bereits anderweitig zugeordnet, wird
    // die self-eingetragene Dublette entfernt statt einen zweiten Eintrag
    // zu behalten.
    const vorhanden = await tx.query.terminZuordnungen.findFirst({
      where: and(
        eq(terminZuordnungen.terminId, zuordnung.terminId),
        eq(terminZuordnungen.userId, person.id),
        eq(terminZuordnungen.funktionstraegerTyp, rolle)
      ),
    });
    if (vorhanden) {
      await tx
        .delete(terminZuordnungen)
        .where(eq(terminZuordnungen.id, zuordnungId));
    } else {
      await tx
        .update(terminZuordnungen)
        .set({ userId: person.id, externerName: null, matchVorschlagUserId: null })
        .where(eq(terminZuordnungen.id, zuordnungId));
    }
  });

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
  revalidatePath("/admin/kalender");
  revalidatePath("/admin/funktionstraeger");
}

// Überschreibt den (aus den Vereinseinstellungen abgeleiteten) Bedarf EINER Rolle (Ordner/Kioskdienst/Kassierer) für GENAU diesen
// Termin — Pendant zu zeitnehmerBedarfUeberschreiben (profil/zeitnehmerwart/actions.ts), z.B. "bei diesem Spiel 2 Ordner" oder "kein
// Kioskdienst". Leeres Feld setzt den Override zurück auf "Standard" (null), siehe ordnerBedarfOverride in db/schema.ts.
export async function ordnerBedarfUeberschreiben(formData: FormData) {
  const { vereinId } = await requireOrdnerwartZugriff();

  const terminId = formData.get("terminId");
  if (typeof terminId !== "string" || !terminId) throw new Error("Termin fehlt.");
  const rolleRoh = formData.get("rolle");
  if (typeof rolleRoh !== "string" || !(ORDNER_ROLLEN as readonly string[]).includes(rolleRoh)) {
    throw new Error("Rolle fehlt.");
  }
  const rolle = rolleRoh as OrdnerRolle;

  const bedarfRoh = formData.get("bedarf");
  let bedarf: number | null = null;
  if (typeof bedarfRoh === "string" && bedarfRoh.trim()) {
    bedarf = Number.parseInt(bedarfRoh, 10);
    if (!Number.isFinite(bedarf) || bedarf < 0 || bedarf > 50) {
      throw new Error("Bedarf muss eine Zahl zwischen 0 und 50 sein.");
    }
  }

  const feld =
    rolle === "ordner"
      ? { ordnerBedarfOverride: bedarf }
      : rolle === "kioskdienst"
        ? { kioskdienstBedarfOverride: bedarf }
        : { kassiererBedarfOverride: bedarf };

  await withTenant(vereinId, (tx) =>
    tx.update(termine).set(feld).where(and(eq(termine.id, terminId), eq(termine.vereinId, vereinId)))
  );

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
  revalidatePath("/admin/kalender");
  revalidatePath("/admin/dienste");
  revalidatePath("/profil");
}

// Für Selbsteintragungen, zu denen KEINE aktive Person passte, aber laut Namensabgleich eine bereits angelegte, nur DEAKTIVIERTE
// Ordner-/Kioskdienst-/Kassierer-Rolle (holeInaktiveOrdnerKandidaten) — aktiviert diese Rolle und bestätigt die Zuordnung in einem
// Schritt, statt den Umweg über /admin/funktionstraeger zu erzwingen. Pendant zu zeitnehmerInaktiveRolleAktivierenUndZuordnen
// (profil/zeitnehmerwart/actions.ts): bewusst auf ORDNER_ROLLEN begrenzt, andere Rollentypen aktiviert weiterhin nur der Admin.
export async function ordnerInaktiveRolleAktivierenUndZuordnen(formData: FormData) {
  const { vereinId } = await requireOrdnerwartZugriff();

  const zuordnungId = formData.get("zuordnungId");
  const rolleId = formData.get("rolleId");
  if (typeof zuordnungId !== "string" || !zuordnungId) throw new Error("Zuordnung fehlt.");
  if (typeof rolleId !== "string" || !rolleId) throw new Error("Rolle fehlt.");

  const ergebnis = await withTenant(vereinId, async (tx) => {
    const zuordnung = await tx.query.terminZuordnungen.findFirst({ where: eq(terminZuordnungen.id, zuordnungId) });
    if (
      !zuordnung ||
      !(ORDNER_ROLLEN as readonly string[]).includes(zuordnung.funktionstraegerTyp) ||
      zuordnung.userId
    ) {
      throw new Error("Zuordnung nicht gefunden, keine Ordner-/Kioskdienst-/Kassierer-Rolle, oder bereits bestätigt.");
    }

    const rolle = await tx
      .select({
        typ: funktionstraegerRollen.typ,
        aktiv: funktionstraegerRollen.aktiv,
        userId: funktionstraegerRollen.userId,
        email: users.email,
        passwordHash: users.passwordHash,
      })
      .from(funktionstraegerRollen)
      .innerJoin(users, eq(funktionstraegerRollen.userId, users.id))
      .where(and(eq(funktionstraegerRollen.id, rolleId), eq(users.vereinId, vereinId)))
      .then((r) => r[0]);
    if (!rolle || !(ORDNER_ROLLEN as readonly string[]).includes(rolle.typ) || rolle.typ !== zuordnung.funktionstraegerTyp) {
      throw new Error("Rolle nicht gefunden oder passt nicht zur Zuordnung.");
    }

    const warInaktiv = !rolle.aktiv;
    if (warInaktiv) {
      await tx.update(funktionstraegerRollen).set({ aktiv: true }).where(eq(funktionstraegerRollen.id, rolleId));
    }
    const einmalPasswort = warInaktiv ? await vergebeEinmalPasswortFallsNoetig(tx, rolle.userId, rolle.passwordHash) : null;

    // Wie in ordnerVorschlagBestaetigen: ist die Person für diese Rolle an diesem Termin schon (anderweitig) zugeordnet, wird die
    // selbst eingetragene Dublette entfernt statt einen zweiten Eintrag zu behalten.
    const vorhanden = await tx.query.terminZuordnungen.findFirst({
      where: and(
        eq(terminZuordnungen.terminId, zuordnung.terminId),
        eq(terminZuordnungen.userId, rolle.userId),
        eq(terminZuordnungen.funktionstraegerTyp, zuordnung.funktionstraegerTyp)
      ),
    });

    let zuordnungsMail: { termin: typeof termine.$inferSelect; rolle: OrdnerRolle } | null = null;
    if (vorhanden) {
      await tx.delete(terminZuordnungen).where(eq(terminZuordnungen.id, zuordnungId));
    } else {
      await tx
        .update(terminZuordnungen)
        .set({ userId: rolle.userId, externerName: null, matchVorschlagUserId: null })
        .where(eq(terminZuordnungen.id, zuordnungId));
      const termin = await tx.query.termine.findFirst({ where: eq(termine.id, zuordnung.terminId) });
      if (termin) zuordnungsMail = { termin, rolle: zuordnung.funktionstraegerTyp as OrdnerRolle };
    }

    const verein = await tx.query.vereine.findFirst({ where: eq(vereine.id, vereinId) });
    return {
      email: rolle.email,
      vereinName: verein?.name ?? "HandballerPate",
      aktiviert: warInaktiv,
      einmalPasswort,
      zuordnungsMail,
    };
  });

  if (ergebnis.aktiviert) {
    try {
      const inhalt = willkommensInhalt(ergebnis.vereinName, ergebnis.email, ergebnis.einmalPasswort);
      await sendMail(ergebnis.email, "Zugang für HandballerPate", emailAlsText(inhalt), emailAlsHtml(inhalt));
    } catch (err) {
      console.error("Willkommens-Mail konnte nicht gesendet werden:", err);
    }
  }
  if (ergebnis.zuordnungsMail) {
    const mailParams = {
      vereinName: ergebnis.vereinName,
      ...zuordnungsMailInhalt(ergebnis.zuordnungsMail.rolle, ergebnis.zuordnungsMail.termin),
    };
    try {
      await sendMail(ergebnis.email, "Neue Termin-Zuordnung", terminMailText(mailParams), terminMailHtml(mailParams));
    } catch (err) {
      console.error("Zuordnungs-Mail konnte nicht gesendet werden:", err);
    }
  }

  revalidatePath("/profil/ordnerwart");
  revalidatePath("/admin");
  revalidatePath("/admin/kalender");
  revalidatePath("/admin/funktionstraeger");
  revalidatePath("/admin");
}
