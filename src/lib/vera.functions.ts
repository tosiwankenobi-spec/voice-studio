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
import {
  applyRequestedDuration,
  buildVeraPlanPrompt,
  validateVeraPlan,
  type VeraPlan,
} from "@/lib/vera-actions";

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

/**
 * Structured action plan for a free-form make goal. Signed-in, 0-credit
 * agent_help like askVera. The model only PROPOSES a plan; it is validated
 * against the action/tool/voice allowlists in vera-actions.ts (estimate
 * recomputed server-side) and nothing executes or spends until the user
 * taps Approve in the panel.
 */
export const planWithVera = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { question: string }) => {
    const question = String(d?.question ?? "").trim();
    if (!question) throw new Error("Tell Vera what to make first.");
    if (question.length > VERA_LIMITS.questionMax)
      throw new Error(`Keep requests under ${VERA_LIMITS.questionMax} characters.`);
    return { question };
  })
  .handler(async ({ data, context }): Promise<{ plan: VeraPlan | null }> => {
    await recordAIUsage(context, "agent_help", 1);
    const { callClaude, parseJsonReply } = await import("./claude.server");
    const reply = await callClaude({
      system: buildVeraPlanPrompt(),
      user: data.question,
      maxTokens: 800,
    });
    let raw: unknown;
    try {
      raw = parseJsonReply(reply, "object");
    } catch {
      return { plan: null };
    }
    const candidate = {
      ...(raw as Record<string, unknown>),
      id: `vera-plan-ai-${Date.now().toString(36)}`,
    };
    const plan = validateVeraPlan(candidate);
    // The goal's own duration wins over whatever length the model proposed.
    return { plan: plan ? applyRequestedDuration(plan, data.question) : null };
  });
