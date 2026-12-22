import { anthropicEnvKey } from "./env.server";
import { gatewayFailureError, providerFailureError } from "./provider-error";

const GATEWAY = "https://ai.gateway.lovable.dev";
export const CLAUDE_MODEL = "anthropic/claude-sonnet-5";
/** Direct Anthropic model id (gateway name without the provider prefix). */
export const CLAUDE_DIRECT_MODEL = "claude-sonnet-5";
const ANTHROPIC_BASE = "https://api.anthropic.com";

export function anthropicKey(): string | null {
  // Accept canonical ANTHROPIC_API_KEY plus saved-name variants such as
  // Antropic_api_key; see env.server.ts for the resolution order.
  return anthropicEnvKey();
}

export function gatewayKey() {
  const k = process.env["LOVABLE_API_KEY"];
  if (!k) throw new Error("AI is not configured.");
  return k;
}

export async function gatewayFailure(res: Response) {
  const body = await res.text();
  let msg = body;
  try {
    const j = JSON.parse(body);
    msg = j?.error?.message ?? j?.message ?? body;
  } catch {
    // Not JSON — keep the raw body.
  }
  return gatewayFailureError(res.status, String(msg));
}

async function anthropicFailure(res: Response) {
  const body = await res.text();
  let msg = body;
  try {
    const j = JSON.parse(body);
    msg = j?.error?.message ?? j?.message ?? body;
  } catch {
    /* Keep the provider response when it is not JSON. */
  }
  return providerFailureError("anthropic", res.status, String(msg));
}

/**
 * Calls Claude (streamed) and returns the full text reply. With
 * ANTHROPIC_API_KEY in project secrets this goes direct to Anthropic
 * (Lovable-exit Phase 1); without it, the Lovable AI gateway exactly as
 * before — so publishing before the secret exists changes nothing.
 */
export async function callClaude(opts: {
  system: string;
  user: string;
  maxTokens?: number;
}): Promise<string> {
  const direct = anthropicKey();
  const res = await fetch(direct ? `${ANTHROPIC_BASE}/v1/messages` : `${GATEWAY}/v1/messages`, {
    method: "POST",
    headers: direct
      ? {
          "x-api-key": direct,
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json",
        }
      : {
          Authorization: `Bearer ${gatewayKey()}`,
          "Content-Type": "application/json",
          "X-Lovable-AIG-SDK": "fetch",
        },
    body: JSON.stringify({
      model: direct ? CLAUDE_DIRECT_MODEL : CLAUDE_MODEL,
      max_tokens: opts.maxTokens ?? 8000,
      stream: true,
      system: opts.system,
      messages: [{ role: "user", content: opts.user }],
    }),
  });
  if (!res.ok || !res.body) throw direct ? await anthropicFailure(res) : await gatewayFailure(res);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let out = "";
  const handleLine = (line: string) => {
    if (!line.startsWith("data:")) return;
    try {
      const ev = JSON.parse(line.slice(5).trim());
      if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta")
        out += ev.delta.text;
      if (ev.type === "message_delta" && ev.delta?.stop_reason === "refusal")
        throw new Error("Claude declined this request.");
      if (ev.type === "error") throw new Error(ev.error?.message ?? "Claude failed.");
    } catch (e) {
      if (e instanceof Error && !(e instanceof SyntaxError)) throw e;
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) handleLine(line);
  }
  // Flush the tail: the final SSE line may arrive without a trailing
  // newline, and dropping it truncates the end of the reply.
  buf += dec.decode();
  if (buf.trim()) for (const line of buf.split("\n")) handleLine(line);
  if (!out.trim()) throw new Error("Claude returned nothing.");
  return out;
}

/** Extracts the first JSON array or object from a model reply. */
export function parseJsonReply<T>(text: string, kind: "array" | "object"): T {
  const [open, close] = kind === "array" ? ["[", "]"] : ["{", "}"];
  const start = text.indexOf(open);
  const end = text.lastIndexOf(close);
  if (start < 0 || end < start)
    throw new Error("Claude's reply wasn't in the expected format — try again.");
  return JSON.parse(text.slice(start, end + 1)) as T;
}
