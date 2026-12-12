import { useCallback, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { getPaddleEnvironment, initializePaddle } from "@/lib/paddle";
import { resolvePaddlePrice } from "@/lib/payments.functions";

type CheckoutOptions = {
  priceId: string;
  userId: string;
  customerEmail?: string;
  successUrl?: string;
};

export function usePaddleCheckout() {
  const [loading, setLoading] = useState(false);
  const resolvePrice = useServerFn(resolvePaddlePrice);

  const openCheckout = useCallback(
    async (options: CheckoutOptions) => {
      if (!options.userId) throw new Error("Sign in before making a purchase.");
      setLoading(true);
      try {
        await initializePaddle();
        const paddlePriceId = await resolvePrice({
          data: { priceId: options.priceId, environment: getPaddleEnvironment() },
        });
        if (!window.Paddle) throw new Error("Payments couldn't load. Please try again.");
        window.Paddle.Checkout.open({
          items: [{ priceId: paddlePriceId, quantity: 1 }],
          customer: options.customerEmail ? { email: options.customerEmail } : undefined,
          customData: { userId: options.userId },
          settings: {
            displayMode: "overlay",
            successUrl: options.successUrl || `${window.location.origin}/checkout/success`,
            allowLogout: false,
            variant: "one-page",
          },
        });
      } finally {
        setLoading(false);
      }
    },
    [resolvePrice],
  );

  return { openCheckout, loading };
}
