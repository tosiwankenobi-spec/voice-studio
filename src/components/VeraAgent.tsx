import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Loader2, MessageCircleHeart, Send, Sparkles, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { askVera } from "@/lib/vera.functions";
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

type VeraMessage = {
  role: "user" | "assistant";
  content: string;
  actions?: VeraAction[];
  chips?: string[];
};

const STORAGE_KEY = "vera-chat-v1";

function loadMessages(): VeraMessage[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const m = item as { role?: unknown; content?: unknown; actions?: unknown; chips?: unknown };
      if ((m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") return [];
      const actions = Array.isArray(m.actions)
        ? m.actions.flatMap((a) => {
            const route = (a as { route?: unknown })?.route;
            return isVeraRoute(route) ? [veraAction(route)] : [];
          })
        : [];
      const chips = Array.isArray(m.chips)
        ? m.chips.filter((c): c is string => typeof c === "string").slice(0, 3)
        : [];
      return [{ role: m.role, content: m.content.slice(0, 8000), actions, chips }];
    });
  } catch {
    return [];
  }
}

/**
 * Vera — the dedicated Vocalis help agent. Floating on every page above the
 * mobile bottom nav. Common questions answer instantly from the grounded
 * knowledge base (free, signed-out too); deeper questions go to the
 * signed-in server function and never cost credits. Conversation lives in
 * sessionStorage only; no scripts or projects are ever sent.
 */
export function VeraAgent() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, ready } = useAuth();
  const ask = useServerFn(askVera);
  const page = pageForPath(location.pathname);

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<VeraMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMessages(loadMessages());
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    } catch {
      // Session storage unavailable — chat simply won't persist.
    }
  }, [messages]);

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
    if (e.key !== "Tab" || !panelRef.current) return;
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
      search: action.route === "/pronunciations" ? { term: "" } : undefined,
    } as never);
  }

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
        : `I don't have an instant answer for that one. Sign in and I can dig deeper — asking ${VERA_NAME} never costs credits, and I never read your scripts or projects.`;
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

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          open ? `Close ${VERA_NAME}, ${VERA_TAGLINE}` : `Ask ${VERA_NAME}, ${VERA_TAGLINE}`
        }
        data-testid="vera-button"
        className="fixed bottom-[calc(env(safe-area-inset-bottom)+5.75rem)] right-4 z-50 flex min-h-12 items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-bold text-primary-foreground shadow-glow transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:hover:scale-100 lg:bottom-6 lg:right-6"
      >
        <MessageCircleHeart className="h-5 w-5" aria-hidden />
        Ask {VERA_NAME}
      </button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={`${VERA_NAME} — ${VERA_TAGLINE}`}
          data-testid="vera-panel"
          onKeyDown={onPanelKeyDown}
          className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+9.5rem)] top-[max(1rem,env(safe-area-inset-top))] z-50 flex flex-col overflow-hidden rounded-3xl border border-border bg-card shadow-panel sm:inset-x-auto sm:bottom-24 sm:right-6 sm:top-auto sm:h-[min(38rem,calc(100dvh-8rem))] sm:w-[26rem]"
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
                Helping with {page.label} · instant answers free · never costs credits
              </p>
            </div>
            {messages.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Clear chat"
                title="Clear chat"
                onClick={() => setMessages([])}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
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
                placeholder={`Ask ${VERA_NAME} anything about Vocalis…`}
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
                ? "Deeper answers use AI and cost no credits. Vera doesn't read your scripts or projects."
                : "Instant answers work signed out. Sign in for deeper answers — still no credits."}
            </p>
          </form>
        </div>
      )}
    </>
  );
}
