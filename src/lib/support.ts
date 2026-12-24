/**
 * Vocalis support contact — pure helpers.
 *
 * There is no server email sender in Vocalis, so support contact is a
 * structured mailto: to the monitored Verolane inbox. The form composes
 * the message in the browser and opens the visitor's own email app;
 * nothing is submitted to a server. A copy-message fallback covers
 * people with no mail app configured.
 */

export const SUPPORT_EMAIL = "support@verolane.ca";

export const SUPPORT_TOPICS = [
  "Bug",
  "Tool not working",
  "Account & billing",
  "Feature request",
  "Other",
] as const;

export type SupportTopic = (typeof SUPPORT_TOPICS)[number];

export const SUPPORT_LIMITS = {
  name: 80,
  email: 254,
  page: 120,
  messageMin: 10,
  messageMax: 4000,
} as const;

export type SupportForm = {
  name: string;
  email: string;
  topic: string;
  page: string;
  message: string;
};

export type SupportErrors = Partial<Record<keyof SupportForm, string>>;

// Deliberately simple: one @, a dot in the domain, no spaces. The real
// check is that support can reply — a strict RFC parser would reject
// valid addresses more often than it catches typos.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isSupportTopic(value: unknown): value is SupportTopic {
  return typeof value === "string" && (SUPPORT_TOPICS as readonly string[]).includes(value);
}

export function validateSupportForm(form: SupportForm): SupportErrors {
  const errors: SupportErrors = {};
  if (form.name.trim().length > SUPPORT_LIMITS.name) {
    errors.name = `Please keep your name under ${SUPPORT_LIMITS.name} characters.`;
  }
  const email = form.email.trim();
  if (!email) {
    errors.email = "Add the email we should reply to.";
  } else if (email.length > SUPPORT_LIMITS.email || !EMAIL_RE.test(email)) {
    errors.email = "That email doesn't look complete — check for a typo.";
  }
  if (!isSupportTopic(form.topic)) {
    errors.topic = "Pick a topic so your message lands with the right context.";
  }
  if (form.page.trim().length > SUPPORT_LIMITS.page) {
    errors.page = `Please keep the page/tool under ${SUPPORT_LIMITS.page} characters.`;
  }
  const message = form.message.trim();
  if (message.length < SUPPORT_LIMITS.messageMin) {
    errors.message = "Tell us a little more — what happened, and what you expected?";
  } else if (message.length > SUPPORT_LIMITS.messageMax) {
    errors.message = `Please keep the message under ${SUPPORT_LIMITS.messageMax.toLocaleString()} characters.`;
  }
  return errors;
}

export function supportSubject(topic: string): string {
  return `[Vocalis support] ${isSupportTopic(topic) ? topic : "Other"}`;
}

/** Structured plain-text body shared by the mailto link and copy fallback. */
export function supportBody(form: SupportForm): string {
  const lines = [
    `Topic: ${isSupportTopic(form.topic) ? form.topic : "Other"}`,
  ];
  if (form.page.trim()) lines.push(`Page / tool: ${form.page.trim().slice(0, SUPPORT_LIMITS.page)}`);
  if (form.name.trim()) lines.push(`Name: ${form.name.trim().slice(0, SUPPORT_LIMITS.name)}`);
  lines.push(`Reply to: ${form.email.trim()}`);
  lines.push("", form.message.trim().slice(0, SUPPORT_LIMITS.messageMax));
  return lines.join("\n");
}

export function supportMailto(form: SupportForm): string {
  const subject = encodeURIComponent(supportSubject(form.topic));
  const body = encodeURIComponent(supportBody(form));
  return `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
}

/** Full copyable text (address + subject + body) for the no-mail-app fallback. */
export function supportCopyText(form: SupportForm): string {
  return `To: ${SUPPORT_EMAIL}\nSubject: ${supportSubject(form.topic)}\n\n${supportBody(form)}`;
}

/**
 * Sanitize a ?from= value (tool slug or path from a support link) into a
 * short page/tool label. Anything that isn't slug/path-shaped is dropped
 * so a crafted link can't inject text into the composed email.
 */
export function supportFromParam(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const value = raw.trim().slice(0, SUPPORT_LIMITS.page);
  if (!/^[a-z0-9][a-z0-9\-_/]*$/i.test(value)) return "";
  return value;
}
