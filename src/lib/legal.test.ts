import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LEGAL_CONTACT_EMAIL,
  LEGAL_OPERATOR,
  PRIVACY_SECTIONS,
  TERMS_SECTIONS,
} from "./legal";

const privacyText = PRIVACY_SECTIONS.flatMap((s) => [s.title, ...s.body]).join("\n");
const termsText = TERMS_SECTIONS.flatMap((s) => [s.title, ...s.body]).join("\n");
const sitemap = readFileSync("public/sitemap.xml", "utf8");
const footer = readFileSync("src/components/SiteFooter.tsx", "utf8");

describe("privacy policy and terms", () => {
  it("names the operator, country, and contact", () => {
    expect(LEGAL_OPERATOR).toBe("Verolane Digital Solutions");
    expect(LEGAL_CONTACT_EMAIL).toBe("support@verolane.ca");
    expect(privacyText).toContain("Verolane Digital Solutions");
    expect(privacyText).toContain("Canadian");
    expect(privacyText).toContain("support@verolane.ca");
    expect(termsText).toContain("support@verolane.ca");
  });

  it("privacy names every processor the app actually uses", () => {
    for (const processor of ["Stripe", "ElevenLabs", "Google", "Gemini", "Anthropic", "Claude", "Lovable", "Supabase"]) {
      expect(privacyText).toContain(processor);
    }
  });

  it("privacy covers storage, payments, and deletion without invented claims", () => {
    expect(privacyText).toMatch(/scripts/i);
    expect(privacyText).toMatch(/recordings/i);
    expect(privacyText).toMatch(/does not receive or store your full card number/);
    expect(privacyText).toMatch(/delete your account/i);
    expect(privacyText).toMatch(/do not sell/i);
    // No certifications/compliance regimes the business has not established.
    expect(privacyText).not.toMatch(/GDPR|CCPA|PIPEDA|SOC 2|HIPAA|ISO 27001/);
    expect(termsText).not.toMatch(/GDPR|CCPA|PIPEDA|SOC 2|HIPAA|ISO 27001/);
  });

  it("terms match the real plan, credit, and cancellation behaviour", () => {
    expect(termsText).toContain("CA$39/month");
    expect(termsText).toMatch(/cancel/i);
    expect(termsText).toMatch(/refunded automatically/);
    expect(termsText).toMatch(/12 months/);
    expect(termsText).toMatch(/Responsible Use/);
  });

  it("both pages are linked in the footer and listed in the sitemap", () => {
    expect(footer).toContain('to="/privacy"');
    expect(footer).toContain('to="/terms"');
    expect(sitemap).toContain("<loc>https://vocalis.verolane.ca/privacy</loc>");
    expect(sitemap).toContain("<loc>https://vocalis.verolane.ca/terms</loc>");
  });
});
