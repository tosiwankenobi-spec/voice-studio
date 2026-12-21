<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Saved scripts/clips live in Lovable Cloud tables `scripts`/`clips` (RLS per user) and the private `clips` bucket under `<user_id>/`; the browser client writes them directly so RLS enforces ownership.
- AI calls (Claude, TTS, transcription, ElevenLabs) live in `src/lib/studio.functions.ts` server functions; keys never reach the browser.
- Editor word timings come from ElevenLabs Scribe when it has credits, otherwise a Gemini audio model; the timeline snaps cuts to the quietest point near each word gap because AI timings can drift by up to ~0.5s.
- Every AI spending server function uses requireSupabaseAuth; the streaming image route verifies a bearer session before calling the gateway, preventing anonymous credit use.
- Voice cloning checks explicit consent server-side and registers the clone using the authenticated RLS client before returning; failed registration attempts provider deletion so browser exits cannot create untracked voices.
- Cloned speech verifies ownership of the saved provider voice ID before spending credits; clients attach preview samples only after registration.
- Audio download extensions derive from the returned MIME type so filenames match the encoded content.
- Paid provider calls reserve usage through the shared server-only usage helper using the authenticated RLS client; fail closed on tracking errors, count attempts (including timing fallbacks), and exclude video polling/deletion because they do not start paid generation. This keeps a single limiter and avoids untracked spending.
- Usage units are integer estimates: TTS input characters, requested video seconds, browser-decoded transcription seconds (zero if absent from legacy callers), and one for text/image/clone requests; reservations are not actual provider bills.
- Patch DSP and LCS span mapping live in pure lib helpers; Timeline appends processed patch samples to its source buffer and stores segment/word snapshots, preserving source mappings and individually reversible replacements.
- Script takes are browser-written private Cloud rows and clips objects; delivery is validated by shared pure helpers and paid generation uses the existing authenticated speech functions, preserving the shared usage gate.
- Chosen-take export decodes and trims each take then joins with exact silence locally; a row-locking database trigger enforces take capacity and a partial unique index enforces one chosen take per line.
- Talking avatars: word timings drive a pure viseme timeline shared by animated faces and photo puppets in preview and export; portrait mode stays stylized, never photorealistic.
- Avatar expressions and timed head gestures use one deterministic performance helper in both preview and export; keep viseme geometry unchanged, honor reduced-motion preferences and validate device-local saved settings so edits cannot desynchronize speech.
- Browser cleanup renders the current timeline into a new buffer and remaps words, with buffer snapshots for undo; DSP and detections stay pure in lib for regression tests.
- All stock and cloned speech load the authenticated user's pronunciation dictionary inside their server handlers; single-pass whole-term replacement keeps scripts unchanged and avoids cascading spellings.
- Credit prices, the monthly allowance and free-preview limits live only in `src/lib/costs.ts`; UI cost hints and `/usage` read from there.
- Server-side fetches of user-supplied URLs must go through `safeFetch` in `src/lib/product.server.ts` (SSRF protection). Never call `fetch` on a user URL directly.
- Server-only modules (`*.server.ts`) are imported dynamically inside server-function handlers (`await import("./x.server")`), never at the top of a file the browser also loads.
- Copying a voice requires spoken consent (`consent_audio` + `consent_name`, checked by `consentMatches`); don't add a clone path that skips it.
- Video exports go through `exportVideo` in `src/lib/video-export.ts` (formats, captions, brand kit, AI label); reuse `useExportOptions` for the UI.
- Shared studio navigation lives in SiteHeader and studio artwork in StudioArtwork; global semantic tokens and fonts keep the creative workspace consistent across tools.
- Phone home-screen support uses InstallVocalis plus the privacy-scoped `public/sw.js`: cache only the offline shell and same-origin static assets, never navigations/auth/API/checkout/private projects/signed media/cross-origin responses. Web Push is opt-in only (PushNotifications on Home): VAPID keys live in Lovable secrets (VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY/VAPID_SUBJECT), subscriptions are own-row RLS rows, payload text is fixed server-side, completion pings are per-device rate-limited, and expired endpoints are deleted. Never log endpoints/keys or the VAPID private key.
- File delivery refreshes signed URLs and shares file bytes, never private links; fall back to download.
- Voice presets: private browser-written rows; applying changes only performance settings.
- Video drafts store private paths, refresh signed URLs on open, and autosave with revision checks.
- Draft verification reads fresh rows/uncached files, no credits; draft links hold only an ID.
- Sign-in from a draft link carries only a validated draft UUID and returns to that draft.
- Social clips use original-recording ranges, local transcript suggestions and trimmed audio through exportVideo; source video seeks before capture and captions retain timed words, avoiding new AI spending or altered editor timelines.
- First-project setup is validated, account-scoped session data consumed once on studio entry; never put content in links or overwrite linked drafts. Guides follow actual media/cleanup/save results and reuse existing creation and credit gates. Sign-in returns the validated project kind to Home setup; private draft returns take precedence.
- Series templates: private rows; intro/outro override only brand card text.
- Dubbing: translate, user reviews text, then speak; review helpers pure in `src/lib/dub.ts`.
- Client review: public functions verify an active secret link before a scoped admin read/insert; reviewers get no table access.
- Trial: server-only account_plans; recordAIUsage applies pure trialBlock; no row = trial.
- Payments: Stripe Creator CA$39/month; inline checkout and `/api/public/stripe-webhook` update plans. Secrets stay server-only; Paddle removed. Read plans with `loadSubscriptions`; migration 0018 repairs schema drift.

- Search identity is **Vocalis by Verolane — AI Voice Studio** at canonical `https://vocalis.verolane.ca/`; SEO constants/helpers live in `src/lib/seo.ts`, public routes use canonical/OG/Twitter metadata, and auth/library/account/review/checkout routes stay noindex plus robots-disallowed. Keep the PWA short name `Vocalis`.
- Vera help agent: grounded knowledge base + workflow plans + route allowlist live in pure `src/lib/vera.ts` (facts derived from routes/`costs.ts`/`plans.ts` — never invent features/prices); instant answers are free and work signed-out, deeper answers go through `askVera` (`src/lib/vera.functions.ts`, requireSupabaseAuth, Lovable gateway Claude, retrieval-grounded system prompt, no user scripts/projects sent) recorded as 0-credit `agent_help` usage so the shared limiter applies but help never charges; model navigation only via validated `[[open:/route]]` tokens rendered as allowlist buttons; chat persists in sessionStorage only (`VeraAgent` mounted in root, above mobile bottom nav). Vera understands cues: instant matcher does synonym/stem/fuzzy (typo) matching plus vague-intent cues and history follow-ups ("cheaper?", "and captions?", "do that"), asks one clarifying question with tappable `[[chip:...]]` options only when truly ambiguous, shows a quiet per-route nudge (`VERA_NUDGES`) in the panel, hides the Sign-in action when signed in (`filterVeraActions`), and answers with a 2000-token budget so multi-step workflows never truncate (900 cut a live answer after step 1).
- Vera ACTION MODE: make requests ("make my podcast intro") become a plan card (`src/lib/vera-actions.ts` pure templates/validation/estimates/approval gate; free-form goals via signed-in `planWithVera` structured JSON validated against action/tool/stock-voice allowlists, estimate always recomputed from `costs.ts`). Nothing spends before the user's explicit Approve tap; approval is single-use and edits invalidate it (fingerprint). Execution in `VeraAgent` reuses `askClaude`/`generateSpeech`/`saveScript`/`saveClip` (usage/consent gates unchanged; no clone actions; in-panel speech capped at 2,000 chars, longer hands off to Voice studio). Studio setup uses account-scoped session handoffs consumed once — `veraSetupKey` for Voice/Multi-voice, existing first-project seed for Video/Ad — never script content in URLs. Vera only uses text the user gives her in the panel, only for approved actions; she never reads saved scripts/projects. A requested duration in the goal ("10 second intro") is parsed into the plan (`targetSeconds`, budget 15 chars/sec ≈ 2.5 words/sec, so 10s ≤150 chars/25 words), shown on the plan card, drives the speech estimate, is a HARD word/char limit in the script-writing instruction, and AI scripts over 130% of budget are deterministically trimmed at a sentence boundary before save/speech (no paid rewrite) — a live 10s intro once generated 26s because duration was ignored.
