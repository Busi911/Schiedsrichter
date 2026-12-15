import "server-only";
import nodemailer from "nodemailer";
import { istDemoAdresse } from "./demo-daten";
import { istEmpfaengerGesperrt } from "./treuhand";

let transporter: ReturnType<typeof nodemailer.createTransport> | null = null;

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT ?? 587),
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASSWORD,
      },
    });
  }
  return transporter;
}

export async function sendMail(
  to: string,
  subject: string,
  text: string,
  html?: string,
  // replyTo: "Antworten" im Mailprogramm geht an diese Adresse statt an den Absender der App (z.B. Feedback-Mail an
  // Systemadmins → Antwort direkt an die Person, die das Feedback geschrieben hat).
  // auchBeiInaktiv: nur für den Login-Link (Personen eines inaktiven Vereins sollen sich anmelden und die Sperrseite sehen können).
  opt: { abmeldeUrl?: string; replyTo?: string; auchBeiInaktiv?: boolean } = {}
) {
  // Vereine im Vorbereitungs-Modus (Systemadmin richtet im Hintergrund ein,
  // siehe lib/treuhand.ts) verschicken noch keine Mails.
  // Erfundene Adressen des Demo-Vereins bekommen nie Mails, auch wenn die Person schon gelöscht/umbenannt ist (siehe demoErsatzAdresse).
  if (istDemoAdresse(to)) {
    console.info("Mail unterdrückt (Demo-Adresse):", subject);
    return;
  }
  if (await istEmpfaengerGesperrt(to, opt.auchBeiInaktiv)) {
    console.info("Mail unterdrückt (Verein in Vorbereitung oder inaktiv):", subject);
    return;
  }
  await getTransporter().sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject,
    text,
    html,
    ...(opt.replyTo && { replyTo: opt.replyTo }),
    // Ein-Klick-Abmeldung (RFC 8058) für abbestellbare Mails: Gmail/Outlook zeigen einen "Abbestellen"-Knopf.
    ...(opt.abmeldeUrl && {
      headers: {
        "List-Unsubscribe": `<${opt.abmeldeUrl.replace("/abmelden/", "/api/abmelden/")}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    }),
  });
}
