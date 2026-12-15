import Link from "next/link";

export const metadata = { title: "Impressum – HandballerPate" };

export default function ImpressumPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <Link href="/login" className="text-sm text-muted-foreground underline">
          ← Zurück zum Login
        </Link>
      </div>

      <h1 className="font-heading text-2xl font-semibold">Impressum</h1>

      <section className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Angaben gemäß § 5 DDG</p>
        <p>DeWe Consulting UG (haftungsbeschränkt)</p>
        <p>Garbenheimer Str. 24</p>
        <p>35582 Wetzlar</p>
        <p>Deutschland</p>
        <p>Vertreten durch den Geschäftsführer: Dennis Weber</p>
      </section>

      <section className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Kontakt</p>
        <p>E-Mail: info@handballerpate.de</p>
        <p>Telefon: +49 15679 774 272</p>
      </section>

      <section className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Handelsregistereintrag</p>
        <p>Registergericht: Amtsgericht Wetzlar</p>
        <p>Handelsregisternummer: HRB 9614</p>
      </section>

      <section className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Steuernummer</p>
        <p>020 231 24985</p>
      </section>

      <section className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">
          Umsatzsteuer-Identifikationsnummer
        </p>
        <p>
          Umsatzsteuer-Identifikationsnummer gemäß § 27a Umsatzsteuergesetz:
          DE460918166
        </p>
      </section>

      <section className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">
          Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV
        </p>
        <p>Dennis Weber</p>
        <p>Garbenheimer Str. 24, 35582 Wetzlar</p>
      </section>

      <section className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Streitschlichtung</p>
        <p>
          Wir sind nicht bereit oder verpflichtet, an
          Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle
          teilzunehmen.
        </p>
      </section>

      <section className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Haftung für Links</p>
        <p>
          Unser Angebot enthält Links zu externen Websites Dritter, auf
          deren Inhalte wir keinen Einfluss haben. Deshalb können wir für
          diese fremden Inhalte auch keine Gewähr übernehmen. Für die
          Inhalte der verlinkten Seiten ist stets der jeweilige Anbieter
          oder Betreiber der Seiten verantwortlich.
        </p>
      </section>

      <section className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Urheberrecht</p>
        <p>
          Die durch die Seitenbetreiber erstellten Inhalte und Werke auf
          diesen Seiten unterliegen dem deutschen Urheberrecht. Die
          Vervielfältigung, Bearbeitung, Verbreitung und jede Art der
          Verwertung außerhalb der Grenzen des Urheberrechtes bedürfen der
          schriftlichen Zustimmung des jeweiligen Autors bzw. Erstellers.
        </p>
      </section>
    </main>
  );
}
