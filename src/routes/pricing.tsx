import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { SiteHeader } from "@/components/SiteHeader";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useSubscription } from "@/hooks/useSubscription";
import {
  cancelSubscription,
  createCreditPackCheckout,
  createCustomerPortal,
  createStripeCheckout,
} from "@/lib/payments.functions";
import {
  CREDIT_PACKS,
  formatPackPrice,
  formatPlanPrice,
  PLAN_CATALOG,
  type CreditPackId,
} from "@/lib/plans";
import { useMonthUsage } from "@/hooks/useMonthUsage";
import { ELEVENLABS_MONTHLY_CHAR_CAPS, PRICES, TRIAL_CREDITS } from "@/lib/costs";
import { publicSeoHead } from "@/lib/seo";
import { ConfirmDialog } from "@/components/ConfirmDialog";

export const Route = createFileRoute("/pricing")({
  head: () =>
    publicSeoHead({
      title: "Pricing — Vocalis by Verolane AI Voice Studio",
      description:
        "Start Vocalis by Verolane with a free trial, then Creator at CA$39/month + tax for AI voice, dialogue, captions and narrated video. Cancel anytime.",
      path: "/pricing",
    }),
  component: PricingPage,
});

const CREATOR_FEATURES = [
  "1 active voice clone (50 credits to create) and the full premium voice library",
  "Multi-speaker dialogue, captions and talking faces",
  "Animated motion clips, video drafts and business ads",
  "Private library, exports and finished-file delivery",
];

function PricingPage() {
  const { user, ready } = useAuth();
  const { subscription, refetch } = useSubscription();
  const startCheckout = useServerFn(createStripeCheckout);
  const startPackCheckout = useServerFn(createCreditPackCheckout);
  const { packCredits, packExpiry } = useMonthUsage();
  const cancelPlan = useServerFn(cancelSubscription);
  const openPortal = useServerFn(createCustomerPortal);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const creator = PLAN_CATALOG.creator;

  async function chooseCreator() {
    if (!user) return;
    setBusy("creator");
    try {
      const { url } = await startCheckout();
      window.location.href = url;
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Checkout couldn't open. Please try again.",
      );
      setBusy(null);
    }
  }

  async function choosePack(packId: CreditPackId) {
    if (!user) return;
    setBusy(packId);
    try {
      const { url } = await startPackCheckout({ data: { packId } });
      window.location.href = url;
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Checkout couldn't open. Please try again.",
      );
      setBusy(null);
    }
  }

  async function manageBilling() {
    setBusy("portal");
    try {
      const { url } = await openPortal();
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Billing management couldn't open.");
    } finally {
      setBusy(null);
    }
  }

  async function cancel() {
    if (!subscription) return;
    setConfirmCancel(false);
    setBusy("cancel");
    try {
      await cancelPlan();
      toast.success("Cancellation requested. Creator stays on until the period ends.");
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await refetch();
      void queryClient.invalidateQueries({ queryKey: ["usage"] });
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Your plan couldn't be canceled. Please try again.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="min-h-screen bg-background bg-glow font-sans">
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4 pb-20 pt-10 sm:px-5 sm:px-7 lg:px-10">
        <header className="mx-auto max-w-3xl text-center">
          <p className="flex items-center justify-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
            <Sparkles className="h-3.5 w-3.5" />
            Simple plans, clear limits
          </p>
          <h1 className="mt-5 font-display text-4xl font-semibold tracking-[-0.05em] sm:text-6xl">
            Create at your own pace.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
            Try Vocalis free, then open the full studio with Creator. Every plan shows the cost
            before you create.
          </p>
        </header>

        {subscription && (
          <section
            className="mx-auto mt-8 max-w-3xl rounded-2xl border border-primary/30 bg-primary/5 p-5 text-center"
            data-testid="current-subscription"
          >
            <p className="text-sm font-semibold">
              Your Creator plan is{" "}
              {subscription.status === "past_due"
                ? "waiting on a payment update"
                : subscription.cancel_at_period_end
                  ? "set to cancel"
                  : "active"}
              .
            </p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {subscription.current_period_end
                ? `Current paid period ends ${new Date(subscription.current_period_end).toLocaleDateString()}. Credits reset on the 1st of each month.`
                : "Credits reset on the 1st of each month."}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button variant="outline" size="sm" onClick={manageBilling} disabled={busy !== null}>
                {busy === "portal" ? <Loader2 className="animate-spin" /> : null}Manage billing
              </Button>
              {!subscription.cancel_at_period_end && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmCancel(true)}
                  disabled={busy !== null}
                >
                  {busy === "cancel" ? <Loader2 className="animate-spin" /> : null}Cancel at period
                  end
                </Button>
              )}
            </div>
          </section>
        )}

        <div className="mt-10 grid items-stretch gap-5 lg:grid-cols-2">
          <section className="studio-panel flex flex-col p-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
              Free trial
            </p>
            <h2 className="mt-3 font-display text-3xl font-semibold">Try a first project</h2>
            <p className="mt-4 font-display text-4xl font-semibold">CA$0</p>
            <p className="mt-1 text-xs text-muted-foreground">No card required</p>
            <ul className="mt-6 flex-1 space-y-3 text-sm text-muted-foreground">
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                {TRIAL_CREDITS} credits, one time
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                {ELEVENLABS_MONTHLY_CHAR_CAPS.trial.toLocaleString()} premium-voice characters a
                month
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                Stock voices, images and core editing
              </li>
              <li className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                No voice copying or motion clips
              </li>
            </ul>
            {!user && (
              <Button asChild variant="outline" className="mt-7 w-full">
                <Link to="/auth" search={{ checkout: true }}>
                  Start free
                  <ArrowRight />
                </Link>
              </Button>
            )}
            {user && !subscription && (
              <Button asChild variant="outline" className="mt-7 w-full">
                <Link to="/">
                  Open your studio
                  <ArrowRight />
                </Link>
              </Button>
            )}
          </section>

          <section className="studio-panel relative flex flex-col border-primary/45 p-6 shadow-glow">
            <span className="absolute right-5 top-5 rounded-full bg-primary/10 px-3 py-1 font-mono text-[9px] uppercase tracking-wider text-primary">
              Full studio
            </span>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
              Creator
            </p>
            <h2 className="mt-3 max-w-[75%] font-display text-3xl font-semibold">
              {creator.description}
            </h2>
            <p className="mt-5 font-display text-4xl font-semibold">
              {formatPlanPrice("creator")}
              <span className="ml-1 text-sm font-normal text-muted-foreground">/month + tax</span>
            </p>
            <p className="mt-2 text-sm font-semibold text-primary">
              {creator.monthlyCredits.toLocaleString()} credits every month ·{" "}
              {ELEVENLABS_MONTHLY_CHAR_CAPS.full.toLocaleString()} premium-voice characters
            </p>
            <ul className="mt-6 flex-1 space-y-3 text-sm text-muted-foreground">
              {CREATOR_FEATURES.map((feature) => (
                <li key={feature} className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  {feature}
                </li>
              ))}
            </ul>
            {ready && !user ? (
              <Button asChild className="mt-7 w-full">
                <Link to="/auth" search={{ checkout: true }}>
                  Sign in to choose Creator
                  <ArrowRight />
                </Link>
              </Button>
            ) : (
              <Button
                className="mt-7 w-full"
                onClick={() => void chooseCreator()}
                disabled={!ready || busy !== null || Boolean(subscription)}
                data-testid="choose-creator"
              >
                {busy === "creator" && <Loader2 className="animate-spin" />}
                {subscription ? "Your current plan" : "Choose Creator"}
              </Button>
            )}
            <p className="mt-3 text-center text-xs text-muted-foreground">
              Secure checkout by Stripe. Cancel anytime.
            </p>
          </section>
        </div>

        <section className="mx-auto mt-10 max-w-3xl rounded-2xl border bg-card p-6 text-sm leading-6 text-muted-foreground">
          <h2 className="font-display text-xl font-semibold text-foreground">
            Credit top-up packs
          </h2>
          <p className="mt-2">
            One-time packs for trial users and overflow months. Pack credits are spent after your
            plan allowance, last 12 months from purchase, and work for every feature your account
            can access. They do not raise the premium-voice cap and do not unblock trial-blocked
            features (voice copying, motion clips). Unused packs are refundable within 14 days;
            partially used packs are not.
          </p>
          {user && packCredits > 0 && (
            <p className="mt-2 font-semibold text-primary">
              You have {packCredits.toLocaleString()} pack credits
              {packExpiry ? ` · next expiry ${new Date(packExpiry).toLocaleDateString()}` : ""}.
            </p>
          )}
          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            {(Object.keys(CREDIT_PACKS) as CreditPackId[]).map((packId) => (
              <div key={packId} className="rounded-xl border p-4 text-center">
                <p className="font-display text-2xl font-semibold text-foreground">
                  {CREDIT_PACKS[packId].credits.toLocaleString()}
                </p>
                <p className="text-xs">credits</p>
                <p className="mt-2 font-semibold text-foreground">
                  {formatPackPrice(packId)} <span className="font-normal">+ tax</span>
                </p>
                {ready && !user ? (
                  <Button asChild variant="outline" className="mt-4 w-full">
                    <Link to="/auth" search={{ checkout: true }}>
                      Sign in to top up
                    </Link>
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    className="mt-4 w-full"
                    onClick={() => void choosePack(packId)}
                    disabled={!ready || busy !== null}
                    data-testid={`buy-${packId}`}
                  >
                    {busy === packId && <Loader2 className="animate-spin" />}
                    Buy pack
                  </Button>
                )}
              </div>
            ))}
          </div>
          <p className="mt-3 text-center text-xs">Secure one-time checkout by Stripe.</p>
        </section>

        <section className="mx-auto mt-10 max-w-3xl rounded-2xl border bg-card p-6 text-sm leading-6 text-muted-foreground">
          <h2 className="font-display text-xl font-semibold text-foreground">What credits cost</h2>
          <p className="mt-2">
            Exact cost is shown before you generate. Every paid use costs at least 1 credit;
            previews, browser-local cleanup, editing and exports are free — AI voice isolation is
            the paid exception below (20 credits per started minute).
          </p>
          <ul className="mt-4 grid gap-x-8 gap-y-2 sm:grid-cols-2">
            {Object.values(PRICES)
              .filter((price) => price.credits > 0)
              .map((price) => (
                <li key={price.label} className="flex justify-between gap-4">
                  <span>{price.label}</span>
                  <strong className="text-foreground">
                    {price.credits} credit{price.credits === 1 ? "" : "s"}
                    {price.per === 1
                      ? ` / ${price.unit.replace(/s$/, "")}`
                      : ` / ${price.per.toLocaleString()} ${price.unit}`}
                  </strong>
                </li>
              ))}
          </ul>
        </section>

        <section className="mx-auto mt-10 max-w-3xl rounded-2xl border bg-card p-6 text-sm leading-6 text-muted-foreground">
          <h2 className="font-display text-xl font-semibold text-foreground">
            How your plan works
          </h2>
          <div className="mt-4 grid gap-5 sm:grid-cols-3">
            <p>
              <strong className="block text-foreground">Billing</strong>Creator renews monthly
              through Stripe. Manage your card or invoices any time from Manage billing.
            </p>
            <p>
              <strong className="block text-foreground">Cancellation</strong>Cancel any time. You
              keep Creator until the end of the period you've already paid for.
            </p>
            <p>
              <strong className="block text-foreground">Credits</strong>Allowances reset on the 1st
              of each month and don't roll over; pack credits last 12 months and are spent after
              your allowance. Generation stops at your limit; free previews remain available.
            </p>
          </div>
        </section>
      </main>
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel at the end of your current paid period?"
        description="You'll keep Creator until then. Nothing is charged again after that."
        confirmLabel="Cancel at period end"
        cancelLabel="Keep Creator"
        busy={busy === "cancel"}
        onConfirm={() => void cancel()}
      />
    </div>
  );
}
