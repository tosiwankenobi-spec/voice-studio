import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowRight,
  Check,
  History,
  Loader2,
  MessageCircleHeart,
  Play,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { VeraCoeditorTools } from "@/components/VeraCoeditorTools";
import { useAuth } from "@/hooks/useAuth";
import { askVera, planWithVera } from "@/lib/vera.functions";
import { askClaude, generateSpeech } from "@/lib/studio.functions";
import { saveClip, saveScript } from "@/lib/library";
import { firstProjectKey, firstProjectSchema } from "@/lib/first-project";
import {
  VERA_SPEECH_MAX_CHARS,
  VERA_STOCK_VOICES,
  applyRequestedDuration,
  approvePlan,
  consumeApproval,
  estimateFromQuestion,
  fitScriptToDuration,
  planDurationLabel,
  planFromQuestion,
  scriptInstruction,
  validateVeraPlan,
  veraSetupKey,
  withEstimate,
  type VeraApproval,
  type VeraPlan,
  type VeraStockVoice,
} from "@/lib/vera-actions";
import {
  VERA_NAME,
  VERA_NUDGES,
  VERA_TAGLINE,
  filterVeraActions,
  instantAnswer,
  isVeraRoute,
  pageForPath,
  veraAction,
  type VeraAction,
} from "@/lib/vera";
import {
  VERA_LEGACY_CHAT_KEY,
  VERA_PANEL_OPEN_KEY,
  VERA_THREADS_KEY,
  deleteThread,
  newVeraThread,
  parseVeraThreads,
  startNewThread,
  switchThread,
  upsertActiveThread,
  veraPanelMode,
  veraThreadSummaries,
  type VeraThreadStore,
} from "@/lib/vera-panel";

type VeraMessage = {
  role: "user" | "assistant";
  content: string;
  actions?: VeraAction[];
  chips?: string[];
  plan?: VeraPlan | undefined;
  planState?: "proposed" | "cancelled" | "running" | "done" | "failed" | undefined;
  progress?: string | undefined;
  result?: string | undefined;
};

function validateMessage(item: unknown): VeraMessage | null {
  if (!item || typeof item !== "object") return null;
  const m = item as {
    role?: unknown;
    content?: unknown;
    actions?: unknown;
    chips?: unknown;
    plan?: unknown;
    planState?: unknown;
    result?: unknown;
  };
  if ((m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") return null;
  const actions = Array.isArray(m.actions)
    ? m.actions.flatMap((a) => {
        const route = (a as { route?: unknown })?.route;
        return isVeraRoute(route) ? [veraAction(route)] : [];
      })
    : [];
  const chips = Array.isArray(m.chips)
    ? m.chips.filter((c): c is string => typeof c === "string").slice(0, 3)
    : [];
  const plan = validateVeraPlan(m.plan) ?? undefined;
  const planState =
    plan && (m.planState === "proposed" || m.planState === "done" || m.planState === "cancelled")
      ? m.planState
      : plan
        ? "proposed"
        : undefined;
  return {
    role: m.role,
    content: m.content.slice(0, 8000),
    actions,
    chips,
    plan,
    planState,
    result: typeof m.result === "string" ? m.result.slice(0, 2000) : undefined,
  };
}

/**
 * Load chat threads from sessionStorage, migrating the legacy single chat
 * into the first thread. Session only — nothing is stored server-side.
 */
function loadThreadStore(): VeraThreadStore<VeraMessage> {
  try {
    const parsed = parseVeraThreads(sessionStorage.getItem(VERA_THREADS_KEY), validateMessage);
    if (parsed) return parsed;
    const legacyRaw = sessionStorage.getItem(VERA_LEGACY_CHAT_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as unknown;
      const messages = Array.isArray(legacy)
        ? legacy.flatMap((item) => {
            const valid = validateMessage(item);
            return valid ? [valid] : [];
          })
        : [];
      if (messages.length) {
        const thread = newVeraThread(messages);
        return { activeId: thread.id, threads: [thread] };
      }
    }
  } catch {
    // Session storage unavailable — chat simply won't persist.
  }
  const thread = newVeraThread<VeraMessage>([]);
  return { activeId: thread.id, threads: [thread] };
}

/**
 * Vera — the dedicated Vocalis help agent and co-editor. In editor
 * surfaces she docks as a persistent right-side panel (open state and
 * chat threads survive navigation within the session); elsewhere she
 * floats above the mobile bottom nav. Common questions answer instantly
 * from the grounded knowledge base (free, signed-out too); deeper
 * questions go to the signed-in server function and never cost credits.
 * Threads live in sessionStorage only; no scripts or projects are sent.
 */
export function VeraAgent() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, ready } = useAuth();
  const ask = useServerFn(askVera);
  const planFn = useServerFn(planWithVera);
  const claudeFn = useServerFn(askClaude);
  const speakFn = useServerFn(generateSpeech);
  const approvals = useRef(new Map<string, VeraApproval>());
  const [clipUrls, setClipUrls] = useState<Record<string, string>>({});
  const [editingPlan, setEditingPlan] = useState<string | null>(null);
  const [editBrief, setEditBrief] = useState("");
  const page = pageForPath(location.pathname);

  const [open, setOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const initialStoreRef = useRef<VeraThreadStore<VeraMessage> | null>(null);
  if (!initialStoreRef.current) {
    const thread = newVeraThread<VeraMessage>([]);
    initialStoreRef.current = { activeId: thread.id, threads: [thread] };
  }
  const [store, setStore] = useState<VeraThreadStore<VeraMessage>>(initialStoreRef.current);
  const messages =
    store.threads.find((t) => t.id === store.activeId)?.messages ?? [];
  const mode = veraPanelMode(location.pathname);
  const docked = mode === "docked";

  function setMessages(
    update: VeraMessage[] | ((prev: VeraMessage[]) => VeraMessage[]),
  ) {
    setStore((prev) => {
      const current =
        prev.threads.find((t) => t.id === prev.activeId)?.messages ?? [];
      const next = typeof update === "function" ? update(current) : update;
      return upsertActiveThread(prev, next);
    });
  }
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const openPersistReadyRef = useRef(false);

  useEffect(() => {
    setStore(loadThreadStore());
    try {
      if (sessionStorage.getItem(VERA_PANEL_OPEN_KEY) === "1") setOpen(true);
    } catch {
      // Session storage unavailable — panel simply won't persist.
    }
  }, []);

  useEffect(() => {
    // Never write the pre-hydration empty store over saved history.
    if (store === initialStoreRef.current) return;
    try {
      sessionStorage.setItem(VERA_THREADS_KEY, JSON.stringify(store));
      sessionStorage.removeItem(VERA_LEGACY_CHAT_KEY);
    } catch {
      // Session storage unavailable — chat simply won't persist.
    }
  }, [store]);

  useEffect(() => {
    if (!openPersistReadyRef.current) {
      openPersistReadyRef.current = true;
      return;
    }
    try {
      sessionStorage.setItem(VERA_PANEL_OPEN_KEY, open ? "1" : "0");
    } catch {
      // Session storage unavailable — panel simply won't persist.
    }
  }, [open]);

  // Docked co-editor: on large screens the page makes room on the right so
  // Vera sits beside the editor instead of covering its controls.
  useEffect(() => {
    if (!open || !docked) return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const apply = () => {
      document.body.style.paddingRight = mq.matches ? "26rem" : "";
    };
    apply();
    mq.addEventListener("change", apply);
    return () => {
      mq.removeEventListener("change", apply);
      document.body.style.paddingRight = "";
    };
  }, [open, docked]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy, open]);

  function close() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  function onPanelKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "Tab" || docked || !panelRef.current) return;
    const focusables = panelRef.current.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    );
    if (!focusables.length) return;
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function go(action: VeraAction) {
    setOpen(false);
    void navigate({
      to: action.route,
      search: action.route === "/pronunciation" ? { term: "" } : undefined,
    } as never);
  }

  function patchPlan(planId: string, patch: Partial<VeraMessage>) {
    setMessages((prev) => prev.map((m) => (m.plan?.id === planId ? { ...m, ...patch } : m)));
  }

  function proposePlan(plan: VeraPlan) {
    setMessages((prev) => [
      ...prev,
      {
        role: "assistant",
        content: user
          ? `Here's my plan — nothing spends until you approve.`
          : `Here's my plan. Sign in to run it — nothing spends until you approve.`,
        plan,
        planState: "proposed",
        actions: user ? [] : [veraAction("/auth")],
      },
    ]);
  }

  /**
   * Execute an approved plan. The approval gate is the only way in:
   * single-use, fingerprint-checked (edits invalidate), signed-in only.
   * Spend goes through the existing askClaude/generateSpeech server
   * functions, so usage recording and trial/credit gates are unchanged.
   * Failures stop the plan plainly — no silent retry spend.
   */
  async function executePlan(plan: VeraPlan) {
    if (!user) return;
    const consumed = consumeApproval(
      approvals.current.get(plan.id) ?? approvePlan(plan),
      plan,
      true,
    );
    if (!consumed) {
      patchPlan(plan.id, {
        planState: "failed",
        progress: undefined,
        result:
          "That approval was already used or the plan changed. Ask me again for a fresh plan.",
      });
      return;
    }
    approvals.current.set(plan.id, consumed);
    patchPlan(plan.id, { planState: "running", progress: "Starting…", result: undefined });
    let script = plan.scriptText.trim();
    let scriptId: string | null = null;
    const done: string[] = [];
    try {
      for (const step of plan.steps) {
        if (step.type === "write_script") {
          patchPlan(plan.id, { progress: "Writing your script…" });
          const r = await claudeFn({
            data: { text: script, instruction: scriptInstruction(plan) },
          });
          // Fit to the requested duration before saving/speaking — a
          // deterministic trim, never a second paid rewrite.
          const fitted = fitScriptToDuration(r.text, plan.targetSeconds);
          script = fitted.text;
          done.push(
            fitted.trimmed
              ? `Script written and trimmed to fit ~${plan.targetSeconds}s`
              : "Script written",
          );
        } else if (step.type === "save_script") {
          if (!script) continue;
          patchPlan(plan.id, { progress: "Saving to My Library…" });
          scriptId = await saveScript(script);
          done.push("Script saved to My Library");
        } else if (step.type === "generate_speech") {
          if (!script) throw new Error("No script to speak yet.");
          if (script.length > VERA_SPEECH_MAX_CHARS) {
            done.push(
              `Script is ${script.length.toLocaleString()} characters — over my ${VERA_SPEECH_MAX_CHARS.toLocaleString()} in-panel limit, so I set it up in Voice studio instead of generating here`,
            );
            continue;
          }
          patchPlan(plan.id, { progress: `Generating speech (${plan.voices[0]})…` });
          const r = await speakFn({ data: { text: script, voice: plan.voices[0]! } });
          const url = `data:${r.mime};base64,${r.audio}`;
          setClipUrls((prev) => ({ ...prev, [plan.id]: url }));
          await saveClip({
            dataUrl: url,
            voice: plan.voices[0]!,
            text: script,
            scriptId,
            alignment: r.alignment,
          });
          done.push("Clip generated and saved to My Library");
        } else if (step.type === "setup_dialogue") {
          patchPlan(plan.id, { progress: "Casting voices…" });
          const speakers = [
            ...new Set([...script.matchAll(/^([A-Z][A-Za-z ]{0,20}):/gm)].map((m) => m[1]!.trim())),
          ];
          const cast: Record<string, VeraStockVoice> = {};
          speakers.forEach((sp, i) => {
            cast[sp] = plan.voices[i % plan.voices.length]!;
          });
          sessionStorage.setItem(
            veraSetupKey(user.id),
            JSON.stringify({
              id: crypto.randomUUID(),
              kind: "dialogue",
              script,
              voice: plan.voices[0],
              cast,
            }),
          );
          done.push(
            `Cast ${speakers.join(" + ") || "two speakers"} — Multi-voice is ready to generate`,
          );
        } else if (step.type === "setup_studio") {
          patchPlan(plan.id, { progress: "Setting up the studio…" });
          if (plan.tool === "/video" || plan.tool === "/ad") {
            const seed = firstProjectSchema.parse({
              id: crypto.randomUUID(),
              kind: plan.tool === "/video" ? "video" : "ad",
              script: plan.tool === "/video" ? script || plan.brief : "",
              title: plan.tool === "/ad" ? plan.title : "",
              description: plan.tool === "/ad" ? plan.brief : "",
            });
            sessionStorage.setItem(firstProjectKey(user.id), JSON.stringify(seed));
          } else if (plan.tool === "/voice") {
            sessionStorage.setItem(
              veraSetupKey(user.id),
              JSON.stringify({
                id: crypto.randomUUID(),
                kind: "voice",
                script,
                voice: plan.voices[0],
                cast: {},
              }),
            );
          } else if (plan.tool === "/batch") {
            // Audiobook/batch: hand any user-given text to Batch Studio,
            // which splits it into chapters; estimate + approval live there.
            sessionStorage.setItem(
              veraSetupKey(user.id),
              JSON.stringify({
                id: crypto.randomUUID(),
                kind: "batch",
                script,
                voice: plan.voices[0],
                cast: {},
              }),
            );
          }
          done.push(
            plan.tool === "/video" ||
              plan.tool === "/ad" ||
              plan.tool === "/voice" ||
              plan.tool === "/batch"
              ? "Studio set up prefilled — open it below"
              : "Studio ready — open it below and bring your recording",
          );
        }
      }
      // Timeline handoff: the approved script lands on the Captions track.
      // (Not for Batch plans — their handoff above must survive.)
      if (script && plan.tool !== "/batch") {
        sessionStorage.setItem(
          veraSetupKey(user.id),
          JSON.stringify({
            id: crypto.randomUUID(),
            kind: "timeline",
            script,
            voice: plan.voices[0],
            cast: {},
          }),
        );
      }
      patchPlan(plan.id, {
        planState: "done",
        progress: undefined,
        result: done.join(". ") + ".",
        actions: [veraAction(plan.tool), veraAction("/timeline"), veraAction("/library")].filter(
          (a, i, all) => all.findIndex((x) => x.route === a.route) === i,
        ),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Something went wrong.";
      patchPlan(plan.id, {
        planState: "failed",
        progress: undefined,
        result: `${done.length ? done.join(". ") + ". Then it stopped: " : "It stopped: "}${reason} Nothing was retried automatically.`,
        actions: [veraAction(plan.tool)],
      });
    }
  }

  // Homepage teaser chips open Vera with a ready-made prompt (free, same
  // send path as typing it). Registered after `send` is defined below via ref.
  const sendRef = useRef<(raw: string) => Promise<void>>(async () => {});
  useEffect(() => {
    const onAsk = (event: Event) => {
      const prompt = (event as CustomEvent<{ prompt?: string }>).detail?.prompt;
      if (!prompt) return;
      setOpen(true);
      void sendRef.current(prompt);
    };
    window.addEventListener("vocalis:ask-vera", onAsk);
    return () => window.removeEventListener("vocalis:ask-vera", onAsk);
  }, []);

  async function send(raw: string) {
    const question = raw.trim();
    if (!question || busy) return;
    setInput("");
    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, { role: "user", content: question }]);

    // "do that" / "go" resolves against Vera's last suggested action.
    if (/^(do that|do it|go|yes do that|open it|take me there)[.!]?$/i.test(question)) {
      const lastActions = [...messages]
        .reverse()
        .find((m) => m.role === "assistant" && m.actions?.length)?.actions;
      const target = filterVeraActions(lastActions ?? [], Boolean(user))[0];
      if (target) {
        go(target);
        return;
      }
    }

    // Cost maths first: exact credits, no spend.
    const estimate = estimateFromQuestion(question);
    if (estimate) {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: estimate.text, actions: [veraAction("/usage")] },
      ]);
      return;
    }

    // Action mode: "make me…" becomes a plan card. Templates are instant;
    // free-form goals ask the signed-in planner for structured JSON, which
    // is validated before it can ever be approved. Nothing spends here.
    const templatePlan = planFromQuestion(question);
    if (templatePlan && templatePlan.kind !== "custom") {
      proposePlan(templatePlan);
      return;
    }
    if (templatePlan?.kind === "custom") {
      if (!user) {
        proposePlan(templatePlan);
        return;
      }
      setBusy(true);
      try {
        const { plan } = await planFn({ data: { question } });
        proposePlan(plan ?? templatePlan);
      } catch {
        proposePlan(templatePlan);
      } finally {
        setBusy(false);
      }
      return;
    }

    const instant = instantAnswer(question, location.pathname, history);
    if (instant?.confident) {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: instant.text,
          actions: instant.actions,
          chips: instant.chips,
        },
      ]);
      return;
    }

    if (!user) {
      const signIn = veraAction("/auth");
      const base = instant
        ? `${instant.text}\n\nSign in for a deeper, tailored answer — asking ${VERA_NAME} never costs credits.`
        : `I don't have an instant answer for that one. Sign in and I can dig deeper — asking ${VERA_NAME} never costs credits. I only use text you give me here, and only for actions you approve.`;
      const actions = [...(instant?.actions ?? []), signIn].filter(
        (a, i, all) => all.findIndex((x) => x.route === a.route) === i,
      );
      setMessages((prev) => [...prev, { role: "assistant", content: base, actions }]);
      return;
    }

    setBusy(true);
    try {
      const reply = await ask({
        data: { question, history, pathname: location.pathname },
      });
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: reply.text, actions: reply.actions, chips: reply.chips },
      ]);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Something went wrong.";
      const fallback = instant
        ? `${instant.text}\n\n(I couldn't reach my deeper answer just now: ${reason})`
        : `I couldn't reach my deeper answer just now: ${reason} Try again in a moment, or ask me about a specific studio, credits, or a workflow like "make a podcast".`;
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: fallback,
          actions: instant?.actions ?? [],
          chips: instant?.chips ?? [],
        },
      ]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  sendRef.current = send;

  return (
    <>
      {!(open && docked) && (
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          open
            ? `Close ${VERA_NAME}, ${VERA_TAGLINE}`
            : docked
              ? `Open ${VERA_NAME} co-editor for ${page.label}`
              : `Ask ${VERA_NAME}, ${VERA_TAGLINE}`
        }
        data-testid="vera-button"
        className="fixed bottom-[calc(env(safe-area-inset-bottom)+5.75rem)] right-4 z-50 flex min-h-12 items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-bold text-primary-foreground shadow-glow transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:hover:scale-100 lg:bottom-6 lg:right-6"
      >
        <MessageCircleHeart className="h-5 w-5" aria-hidden />
        {docked ? `${VERA_NAME} co-editor` : `Ask ${VERA_NAME}`}
      </button>
      )}

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={
            docked
              ? `${VERA_NAME} co-editor — ${page.label}`
              : `${VERA_NAME} — ${VERA_TAGLINE}`
          }
          data-testid="vera-panel"
          data-mode={mode}
          onKeyDown={onPanelKeyDown}
          className={
            docked
              ? "fixed inset-y-0 right-0 z-50 flex w-[min(26rem,100vw)] flex-col overflow-hidden border-l border-border bg-card shadow-panel"
              : "fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+9.5rem)] top-[max(1rem,env(safe-area-inset-top))] z-50 flex flex-col overflow-hidden rounded-3xl border border-border bg-card shadow-panel sm:inset-x-auto sm:bottom-24 sm:right-6 sm:top-auto sm:h-[min(38rem,calc(100dvh-8rem))] sm:w-[26rem]"
          }
        >
          <header className="flex items-start gap-3 border-b border-border bg-surface px-5 py-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
              <Sparkles className="h-5 w-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-lg font-bold leading-tight">
                {VERA_NAME}{" "}
                <span className="text-sm font-medium text-muted-foreground">— {VERA_TAGLINE}</span>
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {docked ? `Co-editing ${page.label}` : `Helping with ${page.label}`} · ask
                free · approve before any spend
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="New chat"
              title="New chat"
              data-testid="vera-new-chat"
              onClick={() => {
                setStore((prev) => startNewThread(prev));
                setShowHistory(false);
                inputRef.current?.focus();
              }}
            >
              <Plus className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Chat history"
              title="Chat history"
              aria-expanded={showHistory}
              data-testid="vera-history"
              onClick={() => setShowHistory((v) => !v)}
            >
              <History className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Close ${VERA_NAME}`}
              onClick={close}
            >
              <X className="h-4 w-4" />
            </Button>
          </header>

          {showHistory && (
            <nav
              aria-label="Chat history"
              data-testid="vera-history-list"
              className="max-h-56 shrink-0 overflow-y-auto border-b border-border bg-surface px-3 py-2"
            >
              {veraThreadSummaries(store).map((t) => (
                <div key={t.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-current={t.active ? "true" : undefined}
                    onClick={() => {
                      setStore((prev) => switchThread(prev, t.id));
                      setShowHistory(false);
                    }}
                    className={`min-w-0 flex-1 truncate rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      t.active
                        ? "bg-primary/10 text-primary"
                        : "text-foreground hover:bg-secondary"
                    }`}
                  >
                    {t.title}
                    <span className="ml-2 font-normal text-muted-foreground">
                      {t.messageCount} message{t.messageCount === 1 ? "" : "s"}
                    </span>
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete chat: ${t.title}`}
                    title="Delete chat"
                    onClick={() => setStore((prev) => deleteThread(prev, t.id))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
              <p className="px-3 pb-1 pt-2 text-[11px] text-muted-foreground">
                Chats live in this browser session only — nothing is stored on a server.
              </p>
            </nav>
          )}

          <div
            ref={scrollRef}
            aria-live="polite"
            className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4"
          >
            {messages.length === 0 && (
              <>
                <div className="max-w-[92%] whitespace-pre-wrap rounded-2xl rounded-bl-md bg-secondary px-4 py-3 text-sm leading-6 text-foreground">
                  {page.greeting}
                  <span className="mt-2 block text-xs text-muted-foreground">
                    {VERA_NUDGES[page.route]}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 pt-1" aria-label="Suggested questions">
                  {page.suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void send(s)}
                      className="rounded-full border border-primary/30 bg-primary/5 px-3 py-2 text-left text-xs font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </>
            )}

            {messages.map((m, i) => (
              <div
                key={i}
                className={m.role === "user" ? "flex justify-end" : "flex justify-start"}
              >
                <div
                  className={
                    m.role === "user"
                      ? "max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-4 py-3 text-sm leading-6 text-primary-foreground"
                      : "max-w-[92%] rounded-2xl rounded-bl-md bg-secondary px-4 py-3 text-sm leading-6 text-foreground"
                  }
                >
                  <p className="whitespace-pre-wrap">{m.content}</p>
                  {m.plan && (
                    <div
                      data-testid="vera-plan"
                      className="mt-3 rounded-2xl border border-primary/30 bg-background p-3 text-left"
                    >
                      <p className="font-display text-sm font-bold">{m.plan.title}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {veraAction(m.plan.tool).label.replace(/^Open /, "")} · voice
                        {m.plan.voices.length > 1 ? "s" : ""} {m.plan.voices.join(" + ")} · script{" "}
                        {m.plan.scriptSource === "ai" ? "written by AI" : "from you"}
                        {planDurationLabel(m.plan) ? ` · ${planDurationLabel(m.plan)}` : ""}
                      </p>
                      <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs leading-5">
                        {m.plan.steps.map((s) => (
                          <li key={s.type}>{s.label}</li>
                        ))}
                      </ol>
                      <p className="mt-2 text-xs font-semibold">
                        {m.plan.estimateCredits === 0
                          ? "Free to set up"
                          : `≈ ${m.plan.estimateCredits} credit${m.plan.estimateCredits === 1 ? "" : "s"}`}{" "}
                        <span className="font-normal text-muted-foreground">
                          ({m.plan.estimateNote})
                        </span>
                      </p>

                      {m.planState === "proposed" && editingPlan !== m.plan.id && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {user ? (
                            <button
                              type="button"
                              onClick={() => void executePlan(m.plan!)}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden />
                              Approve &amp; do it
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => go(veraAction("/auth"))}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              Sign in to run this
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPlan(m.plan!.id);
                              setEditBrief(m.plan!.brief);
                            }}
                            className="min-h-9 rounded-full border border-primary/40 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => patchPlan(m.plan!.id, { planState: "cancelled" })}
                            className="min-h-9 rounded-full border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {m.planState === "proposed" && editingPlan === m.plan.id && (
                        <div className="mt-3 space-y-2">
                          <label
                            className="block text-xs font-semibold"
                            htmlFor={`vera-edit-${m.plan.id}`}
                          >
                            What should Vera make?
                          </label>
                          <textarea
                            id={`vera-edit-${m.plan.id}`}
                            value={editBrief}
                            onChange={(e) => setEditBrief(e.target.value)}
                            rows={3}
                            maxLength={1000}
                            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          />
                          <label
                            className="block text-xs font-semibold"
                            htmlFor={`vera-voice-${m.plan.id}`}
                          >
                            Voice
                          </label>
                          <select
                            id={`vera-voice-${m.plan.id}`}
                            value={m.plan.voices[0]}
                            onChange={(e) => {
                              const voice = e.target.value as VeraStockVoice;
                              const voices = [voice, ...m.plan!.voices.slice(1)];
                              patchPlan(m.plan!.id, {
                                plan: withEstimate({ ...m.plan!, voices }),
                              });
                              approvals.current.delete(m.plan!.id);
                            }}
                            className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {VERA_STOCK_VOICES.map((v) => (
                              <option key={v} value={v}>
                                {v}
                              </option>
                            ))}
                          </select>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                patchPlan(m.plan!.id, {
                                  plan: applyRequestedDuration(
                                    {
                                      ...m.plan!,
                                      brief: editBrief.trim() || m.plan!.brief,
                                      goal: editBrief.trim() || m.plan!.goal,
                                    },
                                    editBrief,
                                  ),
                                });
                                approvals.current.delete(m.plan!.id);
                                setEditingPlan(null);
                              }}
                              className="min-h-9 rounded-full bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              Save edit — approve again to run
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingPlan(null)}
                              className="min-h-9 rounded-full border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              Back
                            </button>
                          </div>
                        </div>
                      )}

                      {m.planState === "cancelled" && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          Cancelled — nothing spent.
                        </p>
                      )}
                      {m.planState === "running" && (
                        <p
                          role="status"
                          className="mt-2 flex items-center gap-2 text-xs font-semibold"
                        >
                          <Loader2
                            className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                            aria-hidden
                          />
                          {m.progress ?? "Working…"}
                        </p>
                      )}
                      {(m.planState === "done" || m.planState === "failed") && m.result && (
                        <p className="mt-2 text-xs leading-5">{m.result}</p>
                      )}
                      {clipUrls[m.plan.id] && (
                        <div className="mt-2 flex items-center gap-2">
                          <Play className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                          <audio
                            controls
                            src={clipUrls[m.plan.id]}
                            className="h-9 w-full"
                            aria-label="Generated clip"
                          />
                        </div>
                      )}
                    </div>
                  )}
                  {m.role === "assistant" &&
                    filterVeraActions(m.actions ?? [], Boolean(user)).length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {filterVeraActions(m.actions ?? [], Boolean(user)).map((action) => (
                          <button
                            key={action.route}
                            type="button"
                            onClick={() => go(action)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                          >
                            {action.label}
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                          </button>
                        ))}
                      </div>
                    )}
                  {m.role === "assistant" && m.chips && m.chips.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {m.chips.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          disabled={busy}
                          onClick={() => void send(chip)}
                          className="rounded-full border border-primary/40 bg-background px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {busy && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
                {VERA_NAME} is thinking…
              </p>
            )}
          </div>

          <VeraCoeditorTools input={input} setInput={setInput} onSend={(p) => void send(p)} busy={busy} signedIn={Boolean(user)} route={location.pathname} />
          <form
            className="border-t border-border bg-surface px-4 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                maxLength={1000}
                placeholder={`Ask ${VERA_NAME}, / for skills, @ for context…`}
                aria-label={`Ask ${VERA_NAME} a question`}
                className="h-11 min-w-0 flex-1 rounded-full border border-input bg-background px-4 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <Button
                type="submit"
                size="icon"
                className="h-11 w-11 shrink-0 rounded-full"
                disabled={busy || !ready || !input.trim()}
                aria-label="Send question"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </div>
            <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
              {user
                ? "Asking Vera is free. She only uses text you give her here, and nothing spends credits until you approve a plan."
                : "Instant answers work signed out. Sign in for deeper answers — still no credits."}
            </p>
          </form>
        </div>
      )}
    </>
  );
}
