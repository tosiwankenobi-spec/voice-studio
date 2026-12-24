import { useEffect, useState } from "react";
import { Download, Loader2, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { deliveryFile, shareDelivery } from "@/lib/delivery";

export function DeliverMedia({ path, title }: { path: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setFile(null);
    setError("");
    async function prepare() {
      try {
        const signed = await supabase.storage.from("clips").createSignedUrl(path, 300);
        if (signed.error) throw signed.error;
        const response = await fetch(signed.data.signedUrl, { signal: controller.signal });
        if (!response.ok) throw new Error("Couldn't load this file. Try again.");
        const ready = deliveryFile(await response.blob(), title, path);
        if (controller.signal.aborted) return;
        setCanShare(!!navigator.canShare?.({ files: [ready] }) && !!navigator.share);
        setFile(ready);
      } catch (e) {
        if (controller.signal.aborted) return;
        const message = e instanceof Error ? e.message : "Couldn't prepare your file.";
        setError(message);
        toast.error(message);
      }
    }
    void prepare();
    return () => controller.abort();
  }, [open, path, title, attempt]);

  async function share() {
    if (!file || sharing) return;
    setSharing(true);
    try {
      if (await shareDelivery(file) === "shared") setOpen(false);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't share. Download your file instead."); }
    finally { setSharing(false); }
  }

  function downloadFile() {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="ghost" size="icon" aria-label="Share or download file" title="Share or download file"><Share2 className="h-4 w-4" /></Button></DialogTrigger>
    <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-lg">
      <DialogHeader><DialogTitle className="font-display text-2xl">Your finished file</DialogTitle><DialogDescription className="break-words">{title}</DialogDescription></DialogHeader>
      {!file && !error && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Preparing your file…</p>}
      {error && <div><p className="text-sm text-destructive">{error}</p><Button variant="outline" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></div>}
      {file && <>
        <p className="break-all font-mono text-xs text-muted-foreground">{file.name} · {(file.size / 1024 / 1024).toFixed(2)} MB</p>
        <div className="flex flex-wrap gap-3">
          {canShare && <Button onClick={share} disabled={sharing}>{sharing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}Share file</Button>}
          <Button onClick={downloadFile} variant={canShare ? "outline" : "default"}><Download className="h-4 w-4" />Download file</Button>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">{canShare ? "Choose where to send your file. Your library stays private." : "File sharing isn't available in this browser. Download your file to send it."}</p>
      </>}
    </DialogContent>
  </Dialog>;
}