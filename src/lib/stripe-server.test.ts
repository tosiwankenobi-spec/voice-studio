import { afterEach, describe, expect, it, vi } from "vitest";
import { cancelStripeSubscriptionAtPeriodEnd, createStripePortal } from "./stripe.server";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function mockStripeResponse(body: unknown) {
  const fetchMock = vi.fn(async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("STRIPE_SECRET_KEY", "rk_test_checkout");
  return fetchMock;
}

describe("Stripe billing management", () => {
  it("cancels at the paid period end instead of immediately", async () => {
    const fetchMock = mockStripeResponse({ id: "sub_123", cancel_at_period_end: true });
    await cancelStripeSubscriptionAtPeriodEnd("sub_123");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.stripe.com/v1/subscriptions/sub_123");
    expect(String(init.body)).toBe("cancel_at_period_end=true");
  });

  it("opens the billing portal for the saved customer and returns to pricing", async () => {
    const fetchMock = mockStripeResponse({ url: "https://billing.stripe.com/session/test" });
    const result = await createStripePortal({
      customerId: "cus_123",
      origin: "https://vocalis.example",
    });
    expect(result.url).toBe("https://billing.stripe.com/session/test");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.stripe.com/v1/billing_portal/sessions");
    const body = String(init.body);
    expect(body).toContain("customer=cus_123");
    expect(body).toContain("return_url=https%3A%2F%2Fvocalis.example%2Fpricing");
  });
});
