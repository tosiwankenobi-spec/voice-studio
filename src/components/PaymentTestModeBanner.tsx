import { getPaddleEnvironment } from "@/lib/paddle";

export function PaymentTestModeBanner() {
  if (getPaddleEnvironment() !== "sandbox") return null;

  return (
    <div className="w-full border-b border-border bg-muted px-4 py-2 text-center text-sm text-muted-foreground">
      Payments in the preview are in test mode. No real money is charged.
    </div>
  );
}
