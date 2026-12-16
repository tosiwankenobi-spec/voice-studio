import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Bell, BellOff, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { pushUiState, vapidPublicKeyBytes, type PushUiState } from "@/lib/push";
import {
  getPushStatus,
  sendTestPush,
  subscribePush,
  unsubscribePush,
} from "@/lib/push.functions";

function deviceFacts() {
  const ua = navigator.userAgent;
  const isIos =
    /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true);
  const supported =
    "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  return { isIos, standalone, supported };
}

/** Opt-in only: nothing prompts until the user taps Enable. */
export function PushNotifications() {
  const { user } = useAuth();
  const status = useServerFn(getPushStatus);
  const subscribe = useServerFn(subscribePush);
  const unsubscribe = useServerFn(unsubscribePush);
  const test = useServerFn(sendTestPush);
  const [state, setState] = useState<PushUiState>("disabled");
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const facts = deviceFacts();
    let configured = false;
    let key: string | null = null;
    let subscribed = false;
    if (user && facts.supported) {
      try {
        const result = await status();
        configured = result.configured;
        key = result.publicKey;
      } catch {
        configured = false;
      }
      try {
        const registration = await navigator.serviceWorker.ready;
        subscribed = Boolean(await registration.pushManager.getSubscription());
      } catch {
        subscribed = false;
      }
    }
    setPublicKey(key);
    setState(
      pushUiState({
        ...facts,
        signedIn: Boolean(user),
        configured,
        permission: facts.supported ? Notification.permission : "unsupported",
        subscribed,
      }),
    );
  }, [status, user]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function enable() {
    if (busy || !publicKey) return;
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast.error("Notifications were not allowed. You can change this in browser settings.");
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: vapidPublicKeyBytes(publicKey) as BufferSource,
        }));
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.["p256dh"] || !json.keys?.["auth"])
        throw new Error("This browser returned an incomplete subscription.");
      await subscribe({
        data: { endpoint: json.endpoint, keys: { p256dh: json.keys["p256dh"]!, auth: json.keys["auth"]! } },
      });
      toast.success("Notifications on. Finished work will ping this device.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't enable notifications.");
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  async function disable() {
    if (busy) return;
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await unsubscribe({ data: { endpoint: subscription.endpoint } }).catch(() => undefined);
        await subscription.unsubscribe();
      }
      toast.success("Notifications off for this device.");
    } catch {
      toast.error("Couldn't disable notifications.");
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  async function sendTest() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await test();
      if (result.sent > 0) toast.success("Test notification sent.");
      else toast.error("No device received the test. Try disabling and enabling again.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't send a test.");
    } finally {
      setBusy(false);
    }
  }

  const copy: Record<PushUiState, string> = {
    unsupported: "This browser doesn't support web notifications.",
    "ios-install-first":
      "On iPhone/iPad, install Vocalis to your home screen first, open it from its icon, then enable notifications here.",
    "signed-out": "Sign in, then enable notifications for finished generations and exports.",
    "not-configured": "Notifications aren't switched on for Vocalis yet.",
    denied:
      "Notifications are blocked for Vocalis in this browser. Allow them in browser/site settings, then come back.",
    enabled: "On for this device. Finished generations and exports will ping you.",
    disabled: "Get pinged when a generation or export finishes. No marketing, ever.",
  };

  return (
    <div className="mt-5 rounded-xl bg-surface p-4">
      <div className="flex items-center gap-2">
        {state === "enabled" ? (
          <Bell className="h-4 w-4 text-primary" />
        ) : (
          <BellOff className="h-4 w-4 text-muted-foreground" />
        )}
        <p className="text-xs font-semibold">Notifications</p>
      </div>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">{copy[state]}</p>
      {state === "disabled" && (
        <Button size="sm" className="mt-3" onClick={enable} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bell className="h-4 w-4" />}
          Enable notifications
        </Button>
      )}
      {state === "enabled" && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={sendTest} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Send test
          </Button>
          <Button size="sm" variant="ghost" onClick={disable} disabled={busy}>
            Disable
          </Button>
        </div>
      )}
    </div>
  );
}
