import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { AlertTriangle, Check, Copy, KeyRound, Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useAuth } from "@/hooks/useAuth";
import { createKey, listKeys, revokeKey } from "@/lib/api-keys.functions";
import { MAX_API_KEYS, type ApiKeySummary } from "@/lib/api-keys";

/**
 * Developer API keys. A key is shown exactly once at creation (only its
 * SHA-256 hash is stored), spends the owner's credits, and can be revoked
 * instantly. Treat it like a password.
 */
export function DeveloperApi() {
  const { user, ready } = useAuth();
  const [name, setName] = useState("");
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<ApiKeySummary | null>(null);
  const qc = useQueryClient();
  const create = useServerFn(createKey);
  const list = useServerFn(listKeys);
  const revoke = useServerFn(revokeKey);

  const keys = useQuery({
    queryKey: ["api-keys"],
    queryFn: () => list(),
    enabled: !!user,
  });
  const active = (keys.data ?? []).filter((k) => !k.revoked);

  const createMut = useMutation({
    mutationFn: () => create({ data: { name: name.trim() } }),
    onSuccess: (res) => {
      setFreshKey(res.key);
      setCopied(false);
      setName("");
      void qc.invalidateQueries({ queryKey: ["api-keys"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't create that key."),
  });

  const revokeMut = useMutation({
    mutationFn: (keyId: string) => revoke({ data: { keyId } }),
    onSuccess: () => {
      toast.success("API key revoked — it no longer works.");
      setRevoking(null);
      void qc.invalidateQueries({ queryKey: ["api-keys"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't revoke that key."),
  });

  async function copyFresh() {
    if (!freshKey) return;
    try {
      await navigator.clipboard.writeText(freshKey);
      setCopied(true);
      toast.success("API key copied.");
    } catch {
      toast.error("Copy failed — select the key and copy it manually.");
    }
  }

  if (!ready) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…
      </p>
    );
  }

  if (!user) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-5">
        <p className="text-sm text-muted-foreground">
          Sign in to create API keys for your account. The{" "}
          <Link to="/api-docs" className="font-semibold text-primary">
            API documentation
          </Link>{" "}
          is public — endpoints, pricing in credits, and copy-paste examples.
        </p>
        <Button asChild className="mt-4">
          <Link to="/auth">Sign in</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" aria-hidden />
        <p>
          <strong>An API key spends your credits — treat it like a password.</strong> Anyone holding
          it can generate speech billed to your account (4 credits per 1,000 spoken characters). Keep
          it in server-side environment variables, never in browser code or public repos. If one
          leaks, revoke it here and it stops working instantly.
        </p>
      </div>

      <section className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="font-display text-lg font-bold">Create a key</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Up to {MAX_API_KEYS} active keys. The key is shown once — copy it before you leave this
          page, because only a hash is stored and it can't be shown again.
        </p>
        <form
          className="mt-4 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && !createMut.isPending) createMut.mutate();
          }}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Key name, e.g. My podcast app"
            maxLength={80}
            aria-label="API key name"
            className="min-w-56 flex-1"
          />
          <Button
            type="submit"
            disabled={!name.trim() || createMut.isPending || active.length >= MAX_API_KEYS}
          >
            {createMut.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Plus className="h-4 w-4" aria-hidden />
            )}
            Create API key
          </Button>
        </form>
        {active.length >= MAX_API_KEYS ? (
          <p className="mt-2 text-sm text-muted-foreground">
            You have {MAX_API_KEYS} active keys — revoke one to create another.
          </p>
        ) : null}

        {freshKey ? (
          <div className="mt-4 rounded-xl border border-primary/50 bg-primary/5 p-4">
            <p className="text-sm font-semibold">
              Your new key — copy it now, it won't be shown again:
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-lg bg-background px-3 py-2 font-mono text-xs">
                {freshKey}
              </code>
              <Button type="button" variant="secondary" onClick={copyFresh}>
                {copied ? (
                  <Check className="h-4 w-4" aria-hidden />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden />
                )}
                {copied ? "Copied" : "Copy key"}
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="font-display text-lg font-bold">Your keys</h2>
        {keys.isLoading ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading keys…
          </p>
        ) : keys.isError ? (
          <p className="mt-3 text-sm text-destructive">
            Couldn't load your keys. Refresh to try again.
          </p>
        ) : (keys.data ?? []).length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            No API keys yet — create your first one above.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {(keys.data ?? []).map((k) => (
              <li key={k.id} className="flex flex-wrap items-center gap-3 py-3">
                <KeyRound className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">
                    {k.name}
                    {k.revoked ? (
                      <span className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
                        Revoked
                      </span>
                    ) : null}
                  </p>
                  <p className="font-mono text-xs text-muted-foreground">{k.hint}</p>
                  <p className="text-xs text-muted-foreground">
                    Created {new Date(k.createdAt).toLocaleDateString()} ·{" "}
                    {k.lastUsedAt
                      ? `Last used ${new Date(k.lastUsedAt).toLocaleString()}`
                      : "Never used"}
                  </p>
                </div>
                {!k.revoked ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setRevoking(k)}
                    aria-label={`Revoke ${k.name}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden /> Revoke
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-sm text-muted-foreground">
          Endpoints, pricing and examples:{" "}
          <Link to="/api-docs" className="font-semibold text-primary">
            API documentation
          </Link>
          .
        </p>
      </section>

      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title="Revoke this API key?"
        description={`"${revoking?.name ?? ""}" (${revoking?.hint ?? ""}) will stop working immediately. Anything using it will start getting 401 errors. This can't be undone — create a new key instead.`}
        confirmLabel="Revoke key"
        destructive
        busy={revokeMut.isPending}
        onConfirm={() => {
          if (revoking) revokeMut.mutate(revoking.id);
        }}
      />
    </div>
  );
}
