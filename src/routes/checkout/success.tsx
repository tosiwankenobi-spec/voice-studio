import { createFileRoute, Link } from "@tanstack/react-router";
import { CheckCircle2 } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { useSubscription } from "@/hooks/useSubscription";

export const Route = createFileRoute("/checkout/success")({
  // Read ?pack= through the router so SSR and hydration agree — reading
  // window.location during render was a hydration mismatch source.
  validateSearch: (s: Record<string, unknown>): { pack?: string } =>
    typeof s["pack"] === "string" ? { pack: s["pack"] as string } : {},
  head: () => ({
    meta: [
      { title: "Purchase Confirmed — Vocalis by Verolane" },
      {
        name: "description",
        content: "Your Vocalis purchase was submitted and your account is being updated.",
      },
      { property: "og:title", content: "Purchase Confirmed — Vocalis by Verolane" },
      {
        property: "og:description",
        content: "Your Vocalis purchase was submitted and your account is being updated.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: CheckoutSuccess,
});

function CheckoutSuccess() {
  const { subscription } = useSubscription();
  const { pack } = Route.useSearch();
  return (
    <div className="min-h-screen bg-background bg-glow font-sans">
      <SiteHeader />
      <main className="mx-auto flex max-w-2xl flex-col items-center px-6 py-20 text-center">
        <CheckCircle2 className="h-12 w-12 text-primary" aria-hidden="true" />
        <h1 className="mt-6 font-display text-4xl font-bold">Thank you for your purchase</h1>
        <p className="mt-4 max-w-lg leading-relaxed text-muted-foreground" data-testid="purchase-status">
          {pack
            ? "Your credit pack was submitted. Pack credits may take a few moments to appear in your balance; they last 12 months and are spent after your plan allowance."
            : subscription
              ? "Your Creator plan is active. Your 2,000 monthly credits are ready to use."
              : "Your purchase was submitted. Creator may take a few moments to appear in your account."}
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Return to Vocalis
          </Link>
          <Link
            to="/usage"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-5 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            View credits
          </Link>
          <Link
            to="/pricing"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-5 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Manage plan
          </Link>
        </div>
      </main>
    </div>
  );
}
