import { Coins } from "lucide-react";
import { costLabel, requestCredits } from "@/lib/costs";
import type { UsageKind } from "@/lib/usage";
import { useMonthUsage } from "@/hooks/useMonthUsage";

/** "≈ N credits" shown next to a generate button, warning when it is more than the credits left. */
export function CostHint({
  kind,
  units,
  times = 1,
  className = "",
}: {
  kind: UsageKind;
  units: number | readonly number[];
  times?: number;
  className?: string;
}) {
  const { left } = useMonthUsage();
  const credits = requestCredits(kind, units) * times;
  const over = left !== null && credits > left;
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs ${over ? "font-semibold text-destructive" : "text-muted-foreground"} ${className}`}
      title={over ? `This needs more than the ${left} credits you have left this month` : "Estimated cost before you generate"}
    >
      <Coins className="h-3.5 w-3.5" aria-hidden /> {costLabel(credits)}{over ? ` (only ${left} left)` : ""}
    </span>
  );
}
