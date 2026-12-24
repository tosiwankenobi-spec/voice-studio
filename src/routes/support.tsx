import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Copy, LifeBuoy, Mail, Send } from "lucide-react";
import { publicSeoHead } from "@/lib/seo";
import { TOOL_COUNTS } from "@/lib/tool-finder";
import { SiteHeader } from "@/components/SiteHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  SUPPORT_EMAIL,
  SUPPORT_LIMITS,
  SUPPORT_TOPICS,
  supportCopyText,
  supportFromParam,
  supportMailto,
  validateSupportForm,
  type SupportErrors,
  type SupportForm,
} from "@/lib/support";

export const Route = createFileRoute("/support")({
  validateSearch: (s: Record<string, unknown>): { from?: string } => {
    const from = supportFromParam(s["from"]);
    return from ? { from } : {};
  },
  head: () =>
    publicSeoHead({
      title: "Contact Vocalis support — Vocalis by Verolane",
      description:
        "Something broken, a billing question, or a feature idea? Contact Vocalis support at Verolane Digital Solutions — a person reads every message.",
      path: "/support",
    }),
  component: SupportPage,
});

function SupportPage() {
  const { from } = Route.useSearch();
  const [form, setForm] = useState<SupportForm>({
    name: "",
    email: "",
    topic: "Bug",
    page: from ?? "",
    message: "",
  });
  const [errors, setErrors] = useState<SupportErrors>({});
  const [tried, setTried] = useState(false);

  const set = (key: keyof SupportForm) => (value: string) => {
    const next = { ...form, [key]: value };
    setForm(next);
    if (tried) setErrors(validateSupportForm(next));
  };

  const check = (): boolean => {
    const found = validateSupportForm(form);
    setErrors(found);
    setTried(true);
    return Object.keys(found).length === 0;
  };

  const openEmailApp = () => {
    if (!check()) {
      toast.error("A couple of fields need attention first.");
      return;
    }
    window.location.href = supportMailto(form);
    toast.success("Your email app should open with the message ready — just press send there.");
  };

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      toast.error("Copy didn't work in this browser — the address is shown on the page.");
    }
  };

  const copyMessage = () => {
    if (!check()) {
      toast.error("A couple of fields need attention first.");
      return;
    }
    void copy(supportCopyText(form), "Message copied — paste it into any email app.");
  };

  const fieldError = (key: keyof SupportForm) =>
    errors[key] ? (
      <p role="alert" className="text-sm text-destructive">
        {errors[key]}
      </p>
    ) : null;

  return (
    <div className="min-h-screen bg-background bg-glow font-sans">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-6 pb-16">
        <h1 className="flex items-center gap-3 font-display text-4xl font-bold">
          <LifeBuoy className="h-9 w-9 text-primary" aria-hidden="true" />
          Contact Vocalis <span className="text-primary">support</span>
        </h1>
        <p className="mt-3 leading-relaxed text-muted-foreground">
          Something broken, a tool misbehaving, a billing question, or an idea that would make
          Vocalis better? Write to us. Support is run by Maren at Verolane Digital Solutions — a
          person reads every message, and we aim to reply within a couple of business days.
        </p>

        <section className="mt-8 rounded-2xl border bg-card p-5">
          <h2 className="font-display text-lg font-bold">Before you write</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
            <li>
              Vera, the guide inside Vocalis, answers most how-to questions instantly and free — tap
              her button on any page.
            </li>
            <li>
              For a bug, tell us the tool or page, what happened, what you expected, and your
              browser/device. That turns a mystery into a fix.
            </li>
            <li>
              For an account or billing question, include the email you sign in with so we can find
              the account.
            </li>
            <li>
              Never send your password or payment card details — support will never ask for them.
            </li>
          </ul>
        </section>

        <form
          className="mt-6 space-y-5 rounded-2xl border bg-card p-5"
          onSubmit={(e) => {
            e.preventDefault();
            openEmailApp();
          }}
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="support-name">Your name (optional)</Label>
              <Input
                id="support-name"
                value={form.name}
                maxLength={SUPPORT_LIMITS.name}
                autoComplete="name"
                onChange={(e) => set("name")(e.target.value)}
              />
              {fieldError("name")}
            </div>
            <div className="space-y-2">
              <Label htmlFor="support-email">Reply email</Label>
              <Input
                id="support-email"
                type="email"
                value={form.email}
                maxLength={SUPPORT_LIMITS.email}
                autoComplete="email"
                placeholder="you@example.com"
                onChange={(e) => set("email")(e.target.value)}
              />
              {fieldError("email")}
            </div>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="support-topic">Topic</Label>
              <select
                id="support-topic"
                value={form.topic}
                onChange={(e) => set("topic")(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {SUPPORT_TOPICS.map((topic) => (
                  <option key={topic} value={topic}>
                    {topic}
                  </option>
                ))}
              </select>
              {fieldError("topic")}
            </div>
            <div className="space-y-2">
              <Label htmlFor="support-page">Page or tool (optional)</Label>
              <Input
                id="support-page"
                value={form.page}
                maxLength={SUPPORT_LIMITS.page}
                placeholder="e.g. wind-remover"
                onChange={(e) => set("page")(e.target.value)}
              />
              {fieldError("page")}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="support-message">Message</Label>
            <Textarea
              id="support-message"
              value={form.message}
              rows={7}
              maxLength={SUPPORT_LIMITS.messageMax}
              placeholder="What happened? What did you expect? Which browser/device were you on?"
              onChange={(e) => set("message")(e.target.value)}
            />
            <div className="flex items-center justify-between gap-3">
              {fieldError("message") ?? <span />}
              <span className="text-xs text-muted-foreground">
                {form.message.trim().length.toLocaleString()} /{" "}
                {SUPPORT_LIMITS.messageMax.toLocaleString()}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="submit">
              <Send className="mr-2 h-4 w-4" /> Send via your email app
            </Button>
            <Button type="button" variant="outline" onClick={copyMessage}>
              <Copy className="mr-2 h-4 w-4" /> Copy message instead
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Sending opens your own email app with the message filled in — nothing is submitted to a
            server here, and your message only leaves your device when you press send in your email
            app. No email app set up? Copy the message and paste it into any mailbox.
          </p>
        </form>

        <section className="mt-6 rounded-2xl border bg-card p-5">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold">
            <Mail className="h-5 w-5 text-primary" aria-hidden="true" /> Prefer plain email?
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Write directly to{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-foreground underline">
              {SUPPORT_EMAIL}
            </a>{" "}
            — put “Vocalis support” in the subject so it lands in the right pile.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => void copy(SUPPORT_EMAIL, "Support email copied.")}
          >
            <Copy className="mr-2 h-4 w-4" /> Copy email address
          </Button>
        </section>

        <p className="mt-8 text-sm text-muted-foreground">
          Looking for the audio tools instead?{" "}
          <Link to="/tools" className="text-primary hover:underline">
            Browse all audio tools ({TOOL_COUNTS.indexFree} free + {TOOL_COUNTS.paid} paid AI)
          </Link>{" "}
          or check{" "}
          <Link to="/pricing" className="text-primary hover:underline">
            plans &amp; pricing
          </Link>
          .
        </p>
      </main>
    </div>
  );
}
