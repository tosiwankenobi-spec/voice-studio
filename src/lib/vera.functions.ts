import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { recordAIUsage } from "@/lib/usage";
import {
  VERA_LIMITS,
  buildVeraSystemPrompt,
  buildVeraUserPrompt,
  parseVeraActions,
  validateVeraInput,
  type VeraAction,
  type VeraHistoryItem,
} from "@/lib/vera";

/**
 * Vera's deeper answers: signed-in only (house rule — no anonymous AI
 * spend), grounded only in the knowledge base in src/lib/vera.ts plus the
 * current page and the help conversation. No user scripts or projects are
 * accepted or sent. Recorded as 0-credit `agent_help` usage so the shared
 * 60-calls/10-minutes limiter applies but help never charges credits.
 */
export const askVera = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { question: string; history?: VeraHistoryItem[]; pathname?: string }) =>
    validateVeraInput(d ?? {}),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{ text: string; actions: VeraAction[]; chips: string[] }> => {
      await recordAIUsage(context, "agent_help", 1);
      const { callClaude } = await import("./claude.server");
      const reply = await callClaude({
        system: buildVeraSystemPrompt(data.page.route, data.question),
        user: buildVeraUserPrompt(data.question, data.history),
        maxTokens: VERA_LIMITS.answerMaxTokens,
      });
      const { text, actions, chips } = parseVeraActions(reply);
      if (!text) throw new Error("Vera couldn't answer that — try rephrasing.");
      return { text, actions, chips };
    },
  );
