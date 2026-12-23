import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteHeader } from "@/components/SiteHeader";
import { publicSeoHead } from "@/lib/seo";
import { API_DOC_EXAMPLES, API_RATE_LIMIT, API_TTS_MAX_CHARS, API_VOICES } from "@/lib/api-keys";

export const Route = createFileRoute("/api-docs")({
  head: () =>
    publicSeoHead({
      title: "Developer API docs — Vocalis by Verolane",
      description:
        "Vocalis text-to-speech API: Bearer key auth, stock voices, exact credit pricing (4 credits per 1,000 spoken characters), curl/JavaScript/Python examples.",
      path: "/api-docs",
    }),
  component: ApiDocsPage,
});

function Code({ children }: { children: string }) {
  return (
    <pre className="mt-2 overflow-x-auto rounded-xl bg-background p-4 font-mono text-xs leading-relaxed">
      {children}
    </pre>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <h2 className="font-display text-lg font-bold">{title}</h2>
      <div className="mt-2 space-y-3 text-sm text-muted-foreground">{children}</div>
    </section>
  );
}

function ApiDocsPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 pb-24 pt-6 sm:px-6 lg:pb-16">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          API <span className="text-primary">documentation</span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Generate speech from your own code with the same voices and exact credit pricing as the
          Vocalis studios. Create a key on the{" "}
          <Link to="/developer" className="font-semibold text-primary">
            Developer page
          </Link>{" "}
          — it spends your credits, so treat it like a password and keep it server-side.
        </p>

        <div className="mt-6 space-y-6">
          <Section title="Quickstart">
            <p>
              Every request sends your key as a Bearer token. This generates a WAV file and prints
              the response headers, including the exact credits charged:
            </p>
            <Code>{API_DOC_EXAMPLES.curlTts}</Code>
            <p>JavaScript (Node 18+):</p>
            <Code>{API_DOC_EXAMPLES.js}</Code>
            <p>Python:</p>
            <Code>{API_DOC_EXAMPLES.python}</Code>
          </Section>

          <Section title="POST /api/v1/tts">
            <p>
              JSON body: <code className="font-mono">text</code> (required, up to{" "}
              {API_TTS_MAX_CHARS.toLocaleString()} characters),{" "}
              <code className="font-mono">voice</code> (optional, default{" "}
              <code className="font-mono">kore</code>), <code className="font-mono">style</code>{" "}
              (optional delivery direction, up to 200 characters). Emotion tags like{" "}
              <code className="font-mono">[whispers]</code> and{" "}
              <code className="font-mono">[pause]</code> work exactly as in the studios and are
              never charged; your pronunciation dictionary applies too.
            </p>
            <p>
              Success is <code className="font-mono">200</code> with WAV audio in the body and{" "}
              <code className="font-mono">X-Vocalis-Credits-Charged</code> /{" "}
              <code className="font-mono">X-Vocalis-Voice</code> headers. Pricing is the studio
              price: <strong>4 credits per 1,000 spoken characters, minimum 1 credit</strong> per
              request. Credits come out of the same balance as the studios — check it any time with
              the usage endpoint.
            </p>
          </Section>

          <Section title="GET /api/v1/voices">
            <p>Lists the stock voices available through the API. Free — no credits.</p>
            <Code>{API_DOC_EXAMPLES.curlVoices}</Code>
            <p>
              Voice ids: {API_VOICES.map((v) => v.id).join(", ")}. Each entry includes{" "}
              <code className="font-mono">credits_per_1000_chars</code>.
            </p>
          </Section>

          <Section title="GET /api/v1/usage">
            <p>Your plan and credit balance. Free — no credits.</p>
            <Code>{API_DOC_EXAMPLES.curlUsage}</Code>
            <p>
              Returns <code className="font-mono">plan</code>,{" "}
              <code className="font-mono">credits_used</code>,{" "}
              <code className="font-mono">credits_left</code>,{" "}
              <code className="font-mono">allowance</code> and{" "}
              <code className="font-mono">period</code> (
              <code className="font-mono">calendar_month</code> for paid/full accounts,{" "}
              <code className="font-mono">trial_total</code> for the free trial).
            </p>
          </Section>

          <Section title="Errors & rate limits">
            <p>
              Errors are JSON:{" "}
              <code className="font-mono">{'{"error":{"code":"…","message":"…"}}'}</code>, with a{" "}
              <code className="font-mono">field</code> on validation errors.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className="py-2 pr-4 font-semibold text-foreground">Status</th>
                    <th className="py-2 pr-4 font-semibold text-foreground">Code</th>
                    <th className="py-2 font-semibold text-foreground">Meaning</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    [
                      "400",
                      "validation_error / invalid_json",
                      "Fix the named field; nothing was charged.",
                    ],
                    [
                      "401",
                      "invalid_api_key",
                      "Missing, wrong or revoked key — the same answer for all three.",
                    ],
                    [
                      "402",
                      "insufficient_credits",
                      "Not enough credits left; the message says how many you need.",
                    ],
                    [
                      "429",
                      "rate_limited",
                      `Over ${API_RATE_LIMIT} requests/minute per key, or the shared 60 AI calls per 10 minutes limit.`,
                    ],
                    ["502", "generation_failed", "Speech generation failed upstream."],
                    [
                      "503",
                      "unavailable",
                      "Couldn't check your plan/usage; retry shortly. Nothing was charged.",
                    ],
                  ].map(([status, code, meaning]) => (
                    <tr key={code} className="border-b border-border/60">
                      <td className="py-2 pr-4 font-mono">{status}</td>
                      <td className="py-2 pr-4 font-mono text-xs">{code}</td>
                      <td className="py-2">{meaning}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Rate limit: {API_RATE_LIMIT} requests per minute per key (plus the account-wide 60 AI
              calls per 10 minutes that also applies in the studios). Failed authentication attempts
              are throttled per IP. Keys can be revoked instantly on the{" "}
              <Link to="/developer" className="font-semibold text-primary">
                Developer page
              </Link>
              .
            </p>
          </Section>
        </div>
      </main>
    </>
  );
}
