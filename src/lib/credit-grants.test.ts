import { describe, expect, it } from "vitest";
import {
  allocateGrants,
  grantExpiry,
  nextPackExpiry,
  packBalance,
  packGrantRow,
  type CreditGrant,
} from "./credit-grants";
import { CREDIT_PACKS, formatPackPrice, monthlyCreditBlock } from "./plans";
import { trialBlock } from "./costs";
import { stripePackCheckoutParams } from "./stripe";
import { verifyStripeSignature } from "./stripe";
import { createHmac } from "node:crypto";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const grant = (over: Partial<CreditGrant>): CreditGrant => ({
  id: "g1",
  credits: 500,
  remaining_credits: 500,
  pack_id: "pack_500",
  expires_at: "2027-06-01T00:00:00.000Z",
  revoked_at: null,
  created_at: "2026-12-01T00:00:00.000Z",
  ...over,
});

describe("credit pack catalog (approved prices)", () => {
  it("pins pack sizes and prices", () => {
    expect(CREDIT_PACKS.pack_500).toMatchObject({ credits: 500, amount: 1299 });
    expect(CREDIT_PACKS.pack_1500).toMatchObject({ credits: 1500, amount: 2999 });
    expect(CREDIT_PACKS.pack_3000).toMatchObject({ credits: 3000, amount: 5499 });
    expect(formatPackPrice("pack_500")).toBe("CA$12.99");
    expect(formatPackPrice("pack_3000")).toBe("CA$54.99");
  });
  it("builds one-time payment checkout with inline price_data and tax", () => {
    const params = stripePackCheckoutParams({
      packId: "pack_1500",
      userId: "user-1",
      email: "a@b.ca",
      origin: "https://vocalis.verolane.ca",
    });
    expect(params["mode"]).toBe("payment");
    expect(params["line_items[0][price_data][unit_amount]"]).toBe("2999");
    expect(params["line_items[0][price_data][currency]"]).toBe("cad");
    expect(params["line_items[0][price_data][tax_behavior]"]).toBe("exclusive");
    expect(params["automatic_tax[enabled]"]).toBe("true");
    expect(params["metadata[kind]"]).toBe("credit_pack");
    expect(params["metadata[pack_id]"]).toBe("pack_1500");
    expect(params["client_reference_id"]).toBe("user-1");
    expect(params["success_url"]).toContain("pack=pack_1500");
  });
});

describe("grant balance, expiry and spend order", () => {
  it("expires 12 months after purchase", () => {
    expect(grantExpiry(new Date("2026-12-23T12:00:00Z"))).toBe("2027-12-23T12:00:00.000Z");
  });
  it("excludes expired, revoked and empty grants", () => {
    const grants = [
      grant({ id: "live", remaining_credits: 120 }),
      grant({ id: "expired", expires_at: "2026-12-01T00:00:00.000Z" }),
      grant({ id: "revoked", revoked_at: "2026-12-20T00:00:00.000Z", remaining_credits: 0 }),
      grant({ id: "empty", remaining_credits: 0 }),
    ];
    expect(packBalance(grants, NOW)).toBe(120);
    expect(nextPackExpiry(grants, NOW)).toBe("2027-06-01T00:00:00.000Z");
  });
  it("allocates oldest-expiry first and refuses beyond balance", () => {
    const grants = [
      grant({ id: "later", remaining_credits: 500, expires_at: "2027-12-01T00:00:00.000Z" }),
      grant({ id: "sooner", remaining_credits: 100, expires_at: "2027-02-01T00:00:00.000Z" }),
    ];
    expect(allocateGrants(grants, 250, NOW)).toEqual([
      { grantId: "sooner", credits: 100 },
      { grantId: "later", credits: 150 },
    ]);
    expect(allocateGrants(grants, 601, NOW)).toBeNull();
    expect(allocateGrants(grants, 0, NOW)).toEqual([]);
  });
  it("packs extend Creator and trial blocks but never unblock trial features", () => {
    // 1,997 used of 2,000, image = 20 credits: blocked without packs, allowed with.
    expect(monthlyCreditBlock("creator", 1997, "image", 1)).toMatch(/Top up/);
    expect(monthlyCreditBlock("creator", 1997, "image", 1, 500)).toBeNull();
    expect(trialBlock(140, "image", 1)).toMatch(/free trial/);
    expect(trialBlock(140, "image", 1, 500)).toBeNull();
    // Trial-blocked kinds stay blocked even with a big pack balance.
    expect(trialBlock(0, "voice_clone", 1, 3000)).toMatch(/isn't part of the free trial/);
    expect(trialBlock(0, "video", 1, 3000)).toMatch(/aren't part of the free trial/);
  });
});

describe("webhook pack session validation", () => {
  const session = {
    id: "cs_test_123",
    mode: "payment",
    payment_status: "paid",
    amount_subtotal: 1299,
    currency: "cad",
    payment_intent: "pi_123",
    client_reference_id: "user-1",
    metadata: { kind: "credit_pack", pack_id: "pack_500", user_id: "user-1" },
  };
  it("maps a paid session to a grant from catalog values", () => {
    const row = packGrantRow(session, false, new Date("2026-12-23T12:00:00Z"));
    expect(row).toMatchObject({
      user_id: "user-1",
      credits: 500,
      remaining_credits: 500,
      pack_id: "pack_500",
      stripe_session_id: "cs_test_123",
      stripe_payment_intent_id: "pi_123",
      environment: "sandbox",
      expires_at: "2027-12-23T12:00:00.000Z",
    });
  });
  it("rejects unpaid, mispriced, unknown-pack and subscription sessions", () => {
    expect(packGrantRow({ ...session, payment_status: "unpaid" }, true)).toBeNull();
    expect(packGrantRow({ ...session, amount_subtotal: 100 }, true)).toBeNull();
    expect(
      packGrantRow(
        { ...session, metadata: { kind: "credit_pack", pack_id: "pack_9999" } },
        true,
      ),
    ).toBeNull();
    expect(packGrantRow({ ...session, mode: "subscription" }, true)).toBeNull();
    expect(packGrantRow({ ...session, currency: "usd" }, true)).toBeNull();
  });
  it("signature verification gates replayed/tampered payloads", () => {
    const payload = JSON.stringify({ type: "checkout.session.completed" });
    const t = Math.floor(NOW / 1000);
    const sig = createHmac("sha256", "whsec_test").update(`${t}.${payload}`).digest("hex");
    expect(verifyStripeSignature(payload, `t=${t},v1=${sig}`, "whsec_test", t)).toBe(true);
    expect(verifyStripeSignature(payload + " ", `t=${t},v1=${sig}`, "whsec_test", t)).toBe(false);
    // Stale replay outside tolerance is rejected.
    expect(verifyStripeSignature(payload, `t=${t},v1=${sig}`, "whsec_test", t + 3600)).toBe(false);
  });
});
