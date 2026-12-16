import { useEffect, useState } from "react";
import { Download, Loader2, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function InstallVocalis({ compact = false }: { compact?: boolean }) {
  const [installed, setInstalled] = useState(false);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [platform, setPlatform] = useState<"ios" | "android" | "desktop">("desktop");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)");
    const update = () => setInstalled(standalone.matches || ("standalone" in navigator && navigator.standalone === true));
    update();
    const ua = navigator.userAgent;
    setPlatform(/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "ios" : /Android/.test(ua) ? "android" : "desktop");
    const capture = (event: Event) => {
      if (!("prompt" in event) || !("userChoice" in event)) return;
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const complete = () => { setInstalled(true); setPrompt(null); setOpen(false); };
    window.addEventListener("beforeinstallprompt", capture);
    window.addEventListener("appinstalled", complete);
    standalone.addEventListener("change", update);
    return () => {
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener("appinstalled", complete);
      standalone.removeEventListener("change", update);
    };
  }, []);

  async function install() {
    if (!prompt || busy) return;
    setBusy(true);
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      setPrompt(null);
      if (choice.outcome === "accepted") setOpen(false);
    } catch {
      setPrompt(null);
      toast.error("Couldn't open installation. Use your browser’s menu instead.");
    } finally { setBusy(false); }
  }

  if (installed) return null;
  const steps = platform === "ios"
    ? ["Open the published Vocalis website in Safari.", "Tap Share, then Add to Home Screen.", "Turn on Open as Web App if shown, then tap Add."]
    : platform === "android"
      ? ["Open the published Vocalis website in Chrome.", "Open the three-dot menu, then tap Add to Home screen or Install app.", "Confirm Add or Install, then open Vocalis from its icon."]
      : ["Open the published Vocalis website in Chrome or Edge.", "Choose Install Vocalis from the address bar or browser menu, if available.", "On a phone, open the same website in Safari or Chrome and add it to your home screen."];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size={compact ? "icon" : "sm"} aria-label="Install Vocalis" title="Install Vocalis" className={compact ? "shrink-0 text-muted-foreground" : "w-full justify-start gap-3 text-muted-foreground"}>
          <Smartphone className="h-4 w-4" />{!compact && "Install Vocalis"}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Vocalis on your home screen</DialogTitle>
          <DialogDescription>Your studio, from its own app icon.</DialogDescription>
        </DialogHeader>
        {prompt && <Button onClick={install} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}Install Vocalis</Button>}
        <ol className="space-y-4">
          {steps.map((step, index) => <li key={step} className="flex items-start gap-3 text-sm leading-6"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 font-mono text-xs text-primary">{index + 1}</span><span>{step}</span></li>)}
        </ol>
        <p className="border-t pt-4 text-xs leading-5 text-muted-foreground">Use the published website, not the editor preview. Saved projects, AI creation and exports need a connection; downloaded audio still plays offline. This is a website app, not an App Store or Google Play release.</p>
      </DialogContent>
    </Dialog>
  );
}