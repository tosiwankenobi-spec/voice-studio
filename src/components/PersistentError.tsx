import { AlertTriangle, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Generation failures stay on screen until dismissed or retried — a
 * 4-second toast was easy to miss and left no trace of what went wrong
 * (or that no credits were charged). Used by every image surface.
 */
export function PersistentError({
  message,
  onRetry,
  onDismiss,
  retryLabel = "Try again",
  retryDisabled = false,
  dismissLabel = "Dismiss error",
}: {
  message: string;
  onRetry?: (() => void) | undefined;
  onDismiss: () => void;
  retryLabel?: string;
  retryDisabled?: boolean;
  dismissLabel?: string;
}) {
  return (
    <div
      role="alert"
      className="mt-4 flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
      <p className="min-w-0 flex-1 leading-relaxed">{message}</p>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry} disabled={retryDisabled}>
          {retryLabel}
        </Button>
      )}
      <Button size="icon" variant="ghost" aria-label={dismissLabel} onClick={onDismiss}>
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
