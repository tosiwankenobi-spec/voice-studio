import type { PushEventKind } from "./push";

/**
 * Fire-and-forget completion ping. Only calls the server when this device
 * already granted permission and holds a push subscription, so users who
 * never opted in pay no extra request after generating/exporting.
 */
export function notifyVocalisCompletion(kind: Exclude<PushEventKind, "test">, url: string): void {
  void (async () => {
    try {
      if (!("serviceWorker" in navigator) || !("Notification" in window)) return;
      if (Notification.permission !== "granted") return;
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) return;
      const { notifyCompletion } = await import("./push.functions");
      await notifyCompletion({ data: { kind, url } });
    } catch {
      /* Notifications must never break generation/export. */
    }
  })();
}
