import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, Copy, Link2, Loader2, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createShare, listShares, revokeShare } from "@/lib/share.functions";
import { SHARE_EXPIRY_OPTIONS, sharePath, type ShareExpiryId } from "@/lib/share";

/**
 * Share one clip with anyone — no account needed on their end. The secret
 * link is shown once at creation (only its hash is stored), so the dialog
 * keeps it visible with a copy button until closed. Existing links for
 * this clip are listed with view counts and instant revoke.
 */
export function ShareClip({ clipId, clipLabel }: { clipId: string; clipLabel: string }) {
  const [open, setOpen] = useState(false);
  const [expiry, setExpiry] = useState<ShareExpiryId>("7d");
  const [allowDownload, setAllowDownload] = useState(false);
  const [note, setNote] = useState("");
  const [freshUrl, setFreshUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const qc = useQueryClient();
  const create = useServerFn(createShare);
  const list = useServerFn(listShares);
  const revoke = useServerFn(revokeShare);

  const links = useQuery({
    queryKey: ["share-links"],
    queryFn: () => list(),
    enabled: open,
  });
  const mine = (links.data ?? []).filter((l) => l.clipId === clipId);

  const createMut = useMutation({
    mutationFn: () => create({ data: { clipId, expiry, allowDownload, note } }),
    onSuccess: (res) => {
      setFreshUrl(`${window.location.origin}${sharePath(res.token)}`);
      setCopied(false);
      void qc.invalidateQueries({ queryKey: ["share-links"] });
    },
    onError: (e) =>
      toast.error(e instanceof Error ? e.message : "Couldn't create that share link."),
  });

  const revokeMut = useMutation({
    mutationFn: (linkId: string) => revoke({ data: { linkId } }),
    onSuccess: () => {
      toast.success("Share link revoked — it no longer works.");
      void qc.invalidateQueries({ queryKey: ["share-links"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't revoke that link."),
  });

  async function copyFresh() {
    if (!freshUrl) return;
    try {
      await navigator.clipboard.writeText(freshUrl);
      setCopied(true);
      toast.success("Share link copied.");
    } catch {
      toast.error("Copy failed — select the link and copy it manually.");
    }
  }

  return (
    <>
      <Button
        size="icon"
        variant="ghost"
        aria-label={`Share ${clipLabel}`}
        title="Share clip"
        onClick={() => setOpen(true)}
      >
        <Share2 className="h-4 w-4" />
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setFreshUrl(null);
            setNote("");
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Share this clip</DialogTitle>
            <DialogDescription>
              Anyone with the link can listen — no account needed. The link is secret and shown
              once; revoke it any time and it stops working instantly.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
            <p className="break-words text-sm font-semibold">{clipLabel}</p>

            <fieldset className="grid gap-2">
              <legend className="text-xs font-semibold">Link expires</legend>
              <div className="flex flex-wrap gap-2">
                {SHARE_EXPIRY_OPTIONS.map((option) => (
                  <Button
                    key={option.id}
                    type="button"
                    size="sm"
                    variant={expiry === option.id ? "default" : "outline"}
                    aria-pressed={expiry === option.id}
                    onClick={() => setExpiry(option.id)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </fieldset>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={allowDownload}
                onChange={(e) => setAllowDownload(e.target.checked)}
                className="h-4 w-4"
              />
              Allow downloading the audio file
            </label>

            <label className="grid gap-1 text-xs font-semibold">
              Note for the listener (optional)
              <Input
                value={note}
                maxLength={280}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. First cut of the intro — thoughts?"
              />
            </label>

            <Button type="button" disabled={createMut.isPending} onClick={() => createMut.mutate()}>
              {createMut.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Link2 className="h-4 w-4" />
              )}
              Create share link
            </Button>

            {freshUrl && (
              <div className="grid gap-2 rounded-xl border border-primary/40 bg-primary/5 p-3">
                <p className="text-xs font-semibold">
                  Your link — copy it now, it won't be shown again:
                </p>
                <div className="flex gap-2">
                  <Input
                    readOnly
                    value={freshUrl}
                    aria-label="Share link"
                    className="font-mono text-xs"
                  />
                  <Button type="button" size="sm" onClick={() => void copyFresh()}>
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {copied ? "Copied" : "Copy"}
                  </Button>
                </div>
              </div>
            )}

            <section className="grid gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                Links for this clip
              </h3>
              {links.isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : mine.length === 0 ? (
                <p className="text-sm text-muted-foreground">No share links yet.</p>
              ) : (
                <ul className="grid gap-2">
                  {mine.map((link) => (
                    <li
                      key={link.id}
                      className="flex flex-wrap items-center gap-2 rounded-xl bg-muted p-3 text-xs"
                    >
                      <span className="min-w-0 flex-1">
                        Created {new Date(link.createdAt).toLocaleDateString()} ·{" "}
                        {link.revoked
                          ? "Revoked"
                          : link.expiresAt
                            ? link.active
                              ? `Expires ${new Date(link.expiresAt).toLocaleDateString()}`
                              : "Expired"
                            : "Never expires"}{" "}
                        · {link.allowDownload ? "Download allowed" : "Listen only"} · {link.views}{" "}
                        view{link.views === 1 ? "" : "s"}
                        {link.note ? ` · “${link.note}”` : ""}
                      </span>
                      {link.active && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={revokeMut.isPending}
                          onClick={() => revokeMut.mutate(link.id)}
                        >
                          Revoke
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
