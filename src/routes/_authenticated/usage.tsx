import { createFileRoute, Link } from "@tanstack/react-router";
import { privateSeoHead } from "@/lib/seo";
import { Download, Loader2 } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { Progress } from "@/components/ui/progress";
import { useMonthUsage } from "@/hooks/useMonthUsage";
import { FREE_PREVIEWS_PER_DAY, TRIAL_CREDITS, WARN_AT } from "@/lib/costs";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getOwnerCostEstimate } from "@/lib/owner.functions";
import {
  byKind,
  dailySeries,
  forecast,
  previewsToday,
  recentActivity,
  usageCsv,
} from "@/lib/usage-insights";
import { PLAN_CATALOG } from "@/lib/plans";

export const Route = createFileRoute("/_authenticated/usage")({
  head: () =>
    privateSeoHead("Usage — Vocalis by Verolane", "Your private Vocalis by Verolane usage."),
  component: Usage,
});

function downloadCsv(rows: Parameters<typeof usageCsv>[0]) {
  const blob = new Blob([usageCsv(rows)], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "vocalis-usage.csv";
  a.click();
  URL.revokeObjectURL(url);
}

function Usage() {
  const { summary, eleven, allowance, share, trial, paidPlan, isLoading, error, rows, monthRows, packCredits, packExpiry } =
    useMonthUsage();
  // Owner-only provider cost estimate: the server decides from the verified
  // sign-in email and returns null (no rate) to everyone else.
  const ownerEstimateFn = useServerFn(getOwnerCostEstimate);
  const ownerEstimate = useQuery({
    queryKey: ["owner-cost-estimate", eleven?.used],
    queryFn: () => ownerEstimateFn({ data: { chars: eleven?.used ?? 0 } }),
    enabled: !!eleven,
    staleTime: 60_000,
  }).data;
  const now = new Date();
  const monthName = now.toLocaleString(undefined, { month: "long" });
  const kinds = byKind(rows);
  const days = dailySeries(monthRows, allowance, now);
  const fc = summary ? forecast(summary.total, allowance, now) : null;
  const previews = previewsToday(monthRows, now);
  const recent = recentActivity(rows, 20);
  const left = summary ? Math.max(0, allowance - summary.total) : 0;
  const maxDay = Math.max(1, ...days.filter((d) => !d.future).map((d) => d.credits));
  const maxCum = Math.max(allowance, ...days.map((d) => d.cumulative), 1);
  const W = 720;
  const H = 180;
  const x = (day: number) => ((day - 1) / Math.max(1, days.length - 1)) * (W - 16) + 8;
  const y = (v: number) => H - 12 - (v / maxCum) * (H - 32);
  const cumLine = days
    .filter((d) => !d.future)
    .map((d) => `${x(d.day)},${y(d.cumulative)}`)
    .join(" ");
  const paceLine = days.map((d) => `${x(d.day)},${y(d.pace)}`).join(" ");

  return (
    <div className="min-h-screen bg-background bg-glow font-sans">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-6 pb-16">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-4xl font-bold">
              Usage <span className="text-primary">insights</span>
            </h1>
            <p className="mt-2 text-muted-foreground">
              Every tool shows its cost before you generate. Here's exactly where your credits went
              in {monthName} — from your own usage records, nothing estimated except the forecast.
            </p>
          </div>
          {summary && rows.length > 0 && (
            <button
              type="button"
              onClick={() => downloadCsv(rows)}
              className="inline-flex items-center gap-2 rounded-xl border bg-card px-4 py-2 text-sm font-semibold hover:bg-surface"
            >
              <Download className="h-4 w-4" /> Export CSV
            </button>
          )}
        </div>
        {isLoading && <Loader2 className="mt-8 h-6 w-6 animate-spin text-primary" />}
        {error && <p className="mt-8 text-destructive">{(error as Error).message}</p>}
        {summary && fc && (
          <>
            <section
              className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4"
              aria-label="Usage summary"
            >
              {[
                {
                  label: trial ? "Trial credits used" : "Credits used",
                  value: `${summary.total.toLocaleString()} / ${allowance.toLocaleString()}`,
                  sub: `${(left + packCredits).toLocaleString()} left${packCredits > 0 ? ` (incl. ${packCredits.toLocaleString()} pack credits${packExpiry ? `, next expiry ${new Date(packExpiry).toLocaleDateString()}` : ""})` : ""} · ${Math.round(share * 100)}% used`,
                },
                {
                  label: "Premium characters",
                  value: eleven
                    ? `${eleven.used.toLocaleString()} / ${eleven.cap.toLocaleString()}`
                    : "—",
                  sub: eleven ? `${eleven.remaining.toLocaleString()} left this month` : "",
                },
                {
                  label: "Free previews today",
                  value: `${previews} / ${FREE_PREVIEWS_PER_DAY}`,
                  sub: "Previews never cost credits",
                },
                {
                  label: trial ? "Trial period" : "Days left in period",
                  value: trial ? "One-time" : String(fc.daysLeft),
                  sub: trial
                    ? "Trial credits don't reset"
                    : `Resets ${new Date(now.getFullYear(), now.getMonth() + 1, 1).toLocaleDateString(undefined, { month: "long", day: "numeric" })}`,
                },
              ].map((c) => (
                <div key={c.label} className="rounded-2xl border bg-card p-4">
                  <p className="text-xs text-muted-foreground">{c.label}</p>
                  <p className="mt-1 font-display text-2xl font-bold">{c.value}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{c.sub}</p>
                </div>
              ))}
            </section>

            <section className="mt-6 rounded-2xl border bg-card p-6">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <p className="text-sm text-muted-foreground">
                    {trial
                      ? "Free trial"
                      : paidPlan
                        ? `${PLAN_CATALOG[paidPlan].name} plan`
                        : "This month"}
                  </p>
                  <p className="font-display text-4xl font-bold">
                    {summary.total.toLocaleString()}{" "}
                    <span className="text-lg text-muted-foreground">
                      / {allowance.toLocaleString()} credits
                    </span>
                  </p>
                </div>
                <p
                  className={`text-sm ${share >= WARN_AT ? "text-primary" : "text-muted-foreground"}`}
                >
                  {Math.round(share * 100)}% used
                </p>
              </div>
              <Progress
                value={Math.min(100, share * 100)}
                className="mt-4"
                aria-label={trial ? "Free trial credits used" : "Credits used this month"}
              />
              {!trial && (
                <p className="mt-4 text-sm" data-testid="forecast">
                  {fc.projected === 0 ? (
                    <>No credits used yet this month — nothing to forecast.</>
                  ) : fc.runsOutDay ? (
                    <>
                      At this pace (~{fc.burnPerDay.toFixed(1)} credits/day) you'll reach{" "}
                      {allowance.toLocaleString()} around {monthName} {fc.runsOutDay} and finish
                      near {fc.projected.toLocaleString()}.
                    </>
                  ) : (
                    <>
                      At this pace (~{fc.burnPerDay.toFixed(1)} credits/day) you'll use about{" "}
                      {fc.projected.toLocaleString()} of {allowance.toLocaleString()} — you won't
                      run out this month.
                    </>
                  )}{" "}
                  <span className="text-muted-foreground">
                    Straight-line estimate: credits used ÷ {fc.daysElapsed} elapsed day
                    {fc.daysElapsed === 1 ? "" : "s"} (today counted in full)
                    {fc.early ? " — very early in the month, so treat it as rough" : ""}.
                  </span>
                </p>
              )}
              {trial ? (
                <div
                  className="mt-4 rounded-xl border border-primary/40 bg-surface p-4 text-sm"
                  data-testid="trial-limits"
                >
                  <p className="font-semibold">Your free trial covers one first project</p>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                    <li>
                      {TRIAL_CREDITS} credits in total, one time. They don't reset each month.
                    </li>
                    <li>
                      Enough for a short narrated video with still images, or transcribing and
                      cleaning up about 40 minutes of a podcast.
                    </li>
                    <li>Copying your own voice and animated motion clips aren't included.</li>
                    <li>
                      First-sentence voice previews stay free (up to {FREE_PREVIEWS_PER_DAY} a day).
                    </li>
                  </ul>
                  <p className="mt-2 text-muted-foreground">
                    When the trial credits run out, creating stops; nothing is ever charged to you.
                  </p>
                  <Link
                    to="/pricing"
                    className="mt-3 inline-flex text-sm font-semibold text-primary hover:underline"
                  >
                    See Creator and Studio plans
                  </Link>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <p>
                    First-sentence previews are free (up to {FREE_PREVIEWS_PER_DAY} a day). Resets
                    on the 1st.
                  </p>
                  <Link to="/pricing" className="font-semibold text-primary hover:underline">
                    {paidPlan ? "Manage your plan" : "View paid plans"}
                  </Link>
                </div>
              )}
            </section>

            {eleven && (
              <section
                className="mt-6 rounded-2xl border bg-card p-6"
                data-testid="elevenlabs-usage"
              >
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <p className="text-sm text-muted-foreground">
                      Premium voices (ElevenLabs) this month
                    </p>
                    <p className="font-display text-4xl font-bold">
                      {eleven.used.toLocaleString()}{" "}
                      <span className="text-lg text-muted-foreground">
                        / {eleven.cap.toLocaleString()} characters
                      </span>
                    </p>
                  </div>
                  <p
                    className={`text-sm ${eleven.share >= WARN_AT ? "text-primary" : "text-muted-foreground"}`}
                  >
                    {eleven.remaining.toLocaleString()} left · {Math.round(eleven.share * 100)}%
                    used
                  </p>
                </div>
                <Progress
                  value={Math.min(100, eleven.share * 100)}
                  className="mt-4"
                  aria-label="Premium-voice characters used this month"
                />
                <p className="mt-3 text-xs text-muted-foreground">
                  Library and cloned voices count toward this cap, previews included. Generation
                  stops at the cap and resets on the 1st. Stock voices don't count.
                </p>
                {ownerEstimate && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Owner cost estimate: ${ownerEstimate.estCostUsd.toFixed(2)} USD this month (at
                    ${ownerEstimate.ratePer1000Usd.toFixed(2)} per 1,000 characters, estimate only
                    — actual ElevenLabs billing varies by plan).
                  </p>
                )}
              </section>
            )}

            <section className="mt-6 rounded-2xl border bg-card p-6">
              <h2 className="font-display text-lg font-bold">Where credits went</h2>
              {kinds.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  Nothing yet{trial ? "" : " this month"} — when you generate something, it shows up
                  here by tool. Previews and Vera help are free and listed at 0 credits.
                </p>
              ) : (
                <>
                  <div className="mt-4 space-y-2" role="img" aria-label="Credits by tool chart">
                    {kinds.map((k) => (
                      <div key={k.kind} className="flex items-center gap-3 text-sm">
                        <span className="w-44 shrink-0 truncate">{k.label}</span>
                        <span className="h-4 flex-1 overflow-hidden rounded bg-surface">
                          <span
                            className="block h-full rounded bg-primary"
                            style={{
                              width: `${summary.total > 0 ? Math.max(k.credits > 0 ? 2 : 0, (k.credits / summary.total) * 100) : 0}%`,
                            }}
                          />
                        </span>
                        <span className="w-24 shrink-0 text-right font-semibold">
                          {k.credits.toLocaleString()} cr
                          {k.credits > 0 && (
                            <span className="font-normal text-muted-foreground">
                              {" "}
                              · {Math.round(k.pct)}%
                            </span>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                  <table className="mt-5 w-full text-sm">
                    <thead className="text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="py-2">Tool</th>
                        <th>Uses</th>
                        <th>Amount</th>
                        <th className="text-right">Credits</th>
                      </tr>
                    </thead>
                    <tbody>
                      {kinds.map((k) => (
                        <tr key={k.kind} className="border-t">
                          <td className="py-2">{k.label}</td>
                          <td>{k.count}</td>
                          <td className="text-muted-foreground">
                            {k.units.toLocaleString()} {k.unit}
                          </td>
                          <td className="text-right font-semibold">{k.credits.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </section>

            <section className="mt-6 rounded-2xl border bg-card p-6">
              <h2 className="font-display text-lg font-bold">Credits per day</h2>
              <div
                className="mt-4 flex h-40 items-end gap-[2px]"
                role="img"
                aria-label={`Daily credits in ${monthName}; busiest day ${maxDay} credits`}
              >
                {days.map((d) => (
                  <div
                    key={d.day}
                    title={`${monthName} ${d.day}: ${d.credits} credits`}
                    className={`flex-1 rounded-t ${d.future ? "bg-surface" : "bg-primary"}`}
                    style={{
                      height: d.future
                        ? "4%"
                        : `${Math.max(d.credits > 0 ? 6 : 2, (d.credits / maxDay) * 100)}%`,
                      opacity: d.future ? 0.5 : d.credits > 0 ? 1 : 0.25,
                    }}
                  />
                ))}
              </div>
              <div className="mt-1 flex justify-between text-xs text-muted-foreground">
                <span>{monthName} 1</span>
                <span>
                  {monthName} {days.length}
                </span>
              </div>
              <h3 className="mt-6 font-display text-base font-bold">Cumulative vs even pace</h3>
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="mt-2 w-full"
                role="img"
                aria-label={`Cumulative credits ${summary.total} of ${allowance}; even pace would be ${Math.round(days[now.getDate() - 1]?.pace ?? 0)} by today`}
              >
                <polyline
                  points={paceLine}
                  fill="none"
                  stroke="var(--color-muted-foreground)"
                  strokeDasharray="5 5"
                  strokeWidth="2"
                />
                <polyline
                  points={cumLine}
                  fill="none"
                  stroke="var(--color-primary)"
                  strokeWidth="3"
                />
              </svg>
              <p className="text-xs text-muted-foreground">
                Solid: your cumulative credits. Dashed: even pace to {allowance.toLocaleString()} by
                month-end. Below the dashed line means you're under pace.
              </p>
            </section>

            <section className="mt-6 rounded-2xl border bg-card p-6">
              <h2 className="font-display text-lg font-bold">Recent activity</h2>
              {recent.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">No activity recorded yet.</p>
              ) : (
                <ul className="mt-3 divide-y text-sm">
                  {recent.map((r, i) => (
                    <li key={`${r.created_at}-${i}`} className="flex items-center gap-3 py-2">
                      <span className="flex-1">{r.label}</span>
                      <span className="text-muted-foreground">
                        {new Date(r.created_at).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                      <span className="w-20 text-right font-semibold">
                        {r.credits === 0 ? "Free" : `${r.credits} cr`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-muted-foreground">
                Activity shows tool, time and credits only — your script text is never stored in
                usage records. Export CSV for the full list.
              </p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
