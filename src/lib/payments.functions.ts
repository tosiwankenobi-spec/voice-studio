import { createServerFn } from "@tanstack/react-start";

const PRICE_ID = /^[a-z][a-z0-9_]{0,79}$/;

export const resolvePaddlePrice = createServerFn({ method: "GET" })
  .inputValidator((data: { priceId: string; environment: "sandbox" | "live" }) => {
    if (!PRICE_ID.test(data.priceId) || !["sandbox", "live"].includes(data.environment)) {
      throw new Error("This plan isn't available.");
    }
    return data;
  })
  .handler(async ({ data }) => {
    const { gatewayFetch } = await import("./paddle.server");
    const response = await gatewayFetch(
      data.environment,
      `/prices?external_id=${encodeURIComponent(data.priceId)}`,
    );
    if (!response.ok) throw new Error("This plan isn't available right now. Please try again.");
    const result = (await response.json()) as { data?: { id?: string }[] };
    const id = result.data?.[0]?.id;
    if (!id) throw new Error("This plan isn't available yet.");
    return id;
  });
