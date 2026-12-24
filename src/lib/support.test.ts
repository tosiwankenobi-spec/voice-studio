import { describe, expect, it } from "vitest";
import {
  SUPPORT_EMAIL,
  SUPPORT_LIMITS,
  isSupportTopic,
  supportBody,
  supportCopyText,
  supportFromParam,
  supportMailto,
  supportSubject,
  validateSupportForm,
  type SupportForm,
} from "./support";

const good: SupportForm = {
  name: "Sam",
  email: "sam@example.com",
  topic: "Tool not working",
  page: "wind-remover",
  message: "The wind remover download button did nothing on my phone.",
};

describe("support address", () => {
  it("is support@verolane.ca", () => {
    expect(SUPPORT_EMAIL).toBe("support@verolane.ca");
  });
});

describe("validateSupportForm", () => {
  it("accepts a complete form", () => {
    expect(validateSupportForm(good)).toEqual({});
  });

  it("name and page are optional", () => {
    expect(validateSupportForm({ ...good, name: "", page: "" })).toEqual({});
  });

  it("requires a plausible reply email", () => {
    expect(validateSupportForm({ ...good, email: "" }).email).toBeTruthy();
    expect(validateSupportForm({ ...good, email: "sam@" }).email).toBeTruthy();
    expect(validateSupportForm({ ...good, email: "sam@example" }).email).toBeTruthy();
    expect(validateSupportForm({ ...good, email: "sam @example.com" }).email).toBeTruthy();
    expect(validateSupportForm({ ...good, email: "a@b.co" }).email).toBeUndefined();
  });

  it("requires a known topic", () => {
    expect(isSupportTopic("Bug")).toBe(true);
    expect(isSupportTopic("Sales")).toBe(false);
    expect(validateSupportForm({ ...good, topic: "Sales" }).topic).toBeTruthy();
  });

  it("enforces message length bounds", () => {
    expect(validateSupportForm({ ...good, message: "broken" }).message).toBeTruthy();
    expect(
      validateSupportForm({ ...good, message: "x".repeat(SUPPORT_LIMITS.messageMax + 1) }).message,
    ).toBeTruthy();
    expect(
      validateSupportForm({ ...good, message: "x".repeat(SUPPORT_LIMITS.messageMax) }).message,
    ).toBeUndefined();
  });

  it("caps name and page length", () => {
    expect(validateSupportForm({ ...good, name: "n".repeat(81) }).name).toBeTruthy();
    expect(validateSupportForm({ ...good, page: "p".repeat(121) }).page).toBeTruthy();
  });
});

describe("support mailto composition", () => {
  it("addresses the monitored inbox with a tagged subject", () => {
    expect(supportSubject("Bug")).toBe("[Vocalis support] Bug");
    expect(supportSubject("nonsense")).toBe("[Vocalis support] Other");
    const href = supportMailto(good);
    expect(href.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`)).toBe(true);
    expect(href).toContain(encodeURIComponent("[Vocalis support] Tool not working"));
  });

  it("encodes special characters and newlines in the body", () => {
    const form = {
      ...good,
      message: "It broke & froze?\nSecond line: 100% stuck #help",
    };
    const href = supportMailto(form);
    expect(href).not.toContain("\n");
    expect(href).not.toContain(" & ");
    const body = decodeURIComponent(href.split("&body=")[1]!);
    expect(body).toContain("It broke & froze?\nSecond line: 100% stuck #help");
    expect(body).toContain("Page / tool: wind-remover");
    expect(body).toContain("Reply to: sam@example.com");
  });

  it("omits empty optional fields from the body", () => {
    const body = supportBody({ ...good, name: "  ", page: "" });
    expect(body).not.toContain("Name:");
    expect(body).not.toContain("Page / tool:");
  });

  it("truncates overlong fields in the composed body", () => {
    const body = supportBody({ ...good, message: "y".repeat(6000) });
    expect(body.length).toBeLessThan(6000);
    expect(body).toContain("y".repeat(SUPPORT_LIMITS.messageMax));
  });

  it("copy text carries address, subject and body", () => {
    const text = supportCopyText(good);
    expect(text.startsWith(`To: ${SUPPORT_EMAIL}\nSubject: [Vocalis support] Tool not working\n\n`)).toBe(true);
    expect(text).toContain(good.message);
  });
});

describe("supportFromParam", () => {
  it("keeps slug/path-shaped values", () => {
    expect(supportFromParam("wind-remover")).toBe("wind-remover");
    expect(supportFromParam("tools/plosive-remover")).toBe("tools/plosive-remover");
  });

  it("drops anything that could inject text", () => {
    expect(supportFromParam("x\nBcc: victim@example.com")).toBe("");
    expect(supportFromParam("hello world")).toBe("");
    expect(supportFromParam("<script>")).toBe("");
    expect(supportFromParam(undefined)).toBe("");
    expect(supportFromParam(42)).toBe("");
  });
});
