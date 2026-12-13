/** Legacy Paddle checkout hook. New sales use Stripe (see payments.functions.ts). */
export function usePaddleCheckout() {
  return {
    loading: false,
    openCheckout: async () => {
      throw new Error("Checkout has moved to Stripe. Please use the pricing page.");
    },
  };
}
