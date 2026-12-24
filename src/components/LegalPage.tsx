import { Link } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { LEGAL_CONTACT_EMAIL, LEGAL_UPDATED, type LegalSection } from "@/lib/legal";

/** Shared layout for /privacy and /terms — plain sections, no legalese. */
export function LegalPage({
  title,
  accent,
  intro,
  sections,
}: {
  title: string;
  accent: string;
  intro: string;
  sections: LegalSection[];
}) {
  return (
    <div className="min-h-screen bg-background bg-glow font-sans">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-6 pb-16">
        <h1 className="font-display text-4xl font-bold">
          {title} <span className="text-primary">{accent}</span>
        </h1>
        <p className="mt-2 text-muted-foreground">{intro}</p>
        <p className="mt-2 text-sm text-muted-foreground">Last updated {LEGAL_UPDATED}.</p>
        <div className="mt-8 space-y-4">
          {sections.map((s) => (
            <section key={s.title} className="rounded-2xl border bg-card p-5">
              <h2 className="font-display text-lg font-bold">{s.title}</h2>
              {s.body.map((paragraph) => (
                <p key={paragraph} className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>
        <p className="mt-8 text-sm text-muted-foreground">
          Questions? Email{" "}
          <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="text-primary hover:underline">
            {LEGAL_CONTACT_EMAIL}
          </a>{" "}
          or use the{" "}
          <Link to="/support" className="text-primary hover:underline">
            support page
          </Link>
          . See also{" "}
          <Link to="/privacy" className="text-primary hover:underline">
            Privacy
          </Link>
          ,{" "}
          <Link to="/terms" className="text-primary hover:underline">
            Terms
          </Link>{" "}
          and{" "}
          <Link to="/responsible-use" className="text-primary hover:underline">
            Responsible use
          </Link>
          .
        </p>
      </main>
    </div>
  );
}
