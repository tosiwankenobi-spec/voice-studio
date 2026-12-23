import { Link, useNavigate, useLocation } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AudioLines,
  AudioWaveform,
  BookOpen,
  Clapperboard,
  Home,
  Image,
  Languages,
  Library,
  LogOut,
  Coins,
  Layers,
  Megaphone,
  Mic2,
  Palette,
  PencilLine,
  Repeat2,
  Wand2,
  LayoutTemplate,
  FolderOpen,
  ScanFace,
  Users,
  Code2,
  Rocket,
  ScrollText,
  Wrench,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useMonthUsage } from "@/hooks/useMonthUsage";
import { UsageWarning } from "@/components/UsageWarning";
import { WARN_AT } from "@/lib/costs";
import { InstallVocalis } from "@/components/InstallVocalis";
import { draftSearch } from "@/lib/video-draft";
import { PLAN_CATALOG } from "@/lib/plans";

const CREATE = [
  { to: "/", label: "Overview", icon: Home, exact: true },
  { to: "/voice", label: "Voice", icon: AudioLines },
  { to: "/dialogue", label: "Multi-voice", icon: Users },
  { to: "/editor", label: "Recording Editor", icon: PencilLine },
  { to: "/video", label: "Video Studio", icon: Clapperboard },
  { to: "/timeline", label: "Timeline", icon: Layers },
  { to: "/batch", label: "Batch", icon: BookOpen },
  { to: "/voice-changer", label: "Voice changer", icon: Repeat2 },
  { to: "/dubbing", label: "Dubbing", icon: Languages },
  { to: "/enhance", label: "Studio Sound", icon: Wand2 },
  { to: "/tools", label: "Audio tools", icon: Wrench },
  { to: "/audiogram", label: "Audiogram", icon: AudioWaveform },
  { to: "/tone-generator", label: "Tone generator", icon: Activity },
  { to: "/teleprompter", label: "Teleprompter", icon: ScrollText },
  { to: "/templates", label: "Templates", icon: LayoutTemplate },
  { to: "/publish", label: "Publish kit", icon: Rocket },
  { to: "/ad", label: "Product Ad", icon: Megaphone },
  { to: "/avatar", label: "Talking Avatar", icon: ScanFace },
  { to: "/images", label: "Image Studio", icon: Image },
] as const;
const LIBRARY = [
  { to: "/projects", label: "Projects", icon: FolderOpen },
  { to: "/library", label: "My Library", icon: Library },
  { to: "/voices", label: "My Voices", icon: Mic2 },
  { to: "/pronunciation", label: "Pronunciation", icon: Languages, search: { term: "" } },
  { to: "/brand", label: "Brand Kit", icon: Palette },
  { to: "/developer", label: "Developer API", icon: Code2 },
  { to: "/pricing", label: "Plans & pricing", icon: Coins },
] as const;

function Brand() {
  return (
    <Link to="/" className="group flex items-center gap-3" aria-label="Vocalis by Verolane home">
      <span className="relative flex h-10 w-10 items-center justify-center rounded-[14px] bg-primary text-primary-foreground shadow-glow transition-transform group-hover:-rotate-3">
        <AudioLines className="h-5 w-5" strokeWidth={2.4} />
        <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-sidebar bg-accent" />
      </span>
      <span>
        <span className="block font-display text-[23px] font-bold leading-none tracking-[-0.04em]">
          Vocalis
        </span>
        <span className="mt-1 block text-[9px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
          by Verolane · AI voice studio
        </span>
      </span>
    </Link>
  );
}

function CreditCard() {
  const { summary, allowance, share, left, trial, paidPlan } = useMonthUsage();
  const used = Math.round(summary?.total ?? 0);
  return (
    <div
      className={`mx-4 rounded-2xl border bg-surface p-4 ${share >= WARN_AT ? "border-primary" : "border-sidebar-border"}`}
    >
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-muted-foreground">
          {trial
            ? "Free trial credits left"
            : paidPlan
              ? `${PLAN_CATALOG[paidPlan].name} credits left`
              : "Credits left this month"}
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">
          {used.toLocaleString()} used
        </span>
      </div>
      <p
        className={`mt-1 font-display text-2xl font-bold ${share >= WARN_AT ? "text-primary" : "text-foreground"}`}
        data-testid="credits-left"
      >
        {left === null ? "…" : left.toLocaleString()}
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          of {allowance.toLocaleString()}
        </span>
      </p>
      <div className="mt-3 h-1 overflow-hidden rounded-full bg-secondary">
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${Math.min(100, share * 100)}%` }}
        />
      </div>
      <Link
        to="/usage"
        className="mt-3 inline-flex text-[11px] font-semibold text-muted-foreground transition-colors hover:text-primary"
      >
        View usage &amp; limits
      </Link>
    </div>
  );
}

function CreditChip() {
  const { left, share, trial } = useMonthUsage();
  return (
    <Link
      to="/usage"
      aria-label={`${left ?? "Loading"} credits left ${trial ? "in your free trial" : "this month"}`}
      data-testid="credits-left-chip"
      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold ${share >= WARN_AT ? "border-primary text-primary" : "border-sidebar-border text-foreground"}`}
    >
      <Coins className="h-3.5 w-3.5" aria-hidden />
      {left === null ? "…" : left.toLocaleString()}
    </Link>
  );
}

export function SiteHeader() {
  const location = useLocation();
  const authSearch = {
    ...draftSearch(location.search),
    ...(location.pathname === "/pricing" ? { checkout: true as const } : {}),
  };
  const { user, ready } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  async function signOut() {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    nav({ to: "/auth", search: authSearch, replace: true });
  }
  const name = user?.email?.split("@")[0] ?? "Guest";
  const initials = name.slice(0, 2).toUpperCase();
  const linkClass =
    "group relative flex min-h-10 items-center gap-3 rounded-xl border border-transparent px-3 text-[13px] font-medium text-muted-foreground transition-all hover:bg-sidebar-accent hover:text-foreground";
  const active = {
    className: `${linkClass} border-primary/15 bg-primary/10 font-semibold text-primary hover:bg-primary/10 hover:text-primary`,
  };
  return (
    <>
      <aside className="studio-rail fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-sidebar-border bg-sidebar lg:flex">
        <div className="px-5 pb-7 pt-6">
          <Brand />
        </div>
        <nav
          className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-5"
          aria-label="Main navigation"
        >
          <p className="mb-2 px-3 text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
            Workspace
          </p>
          <div className="space-y-1">
            {CREATE.map(({ to, label, icon: Icon, ...rest }) => (
              <Link
                key={to}
                to={to}
                className={linkClass}
                activeProps={active}
                activeOptions={{ exact: "exact" in rest }}
              >
                <Icon className="h-[17px] w-[17px] shrink-0" strokeWidth={1.8} />
                {label}
              </Link>
            ))}
          </div>
          <div className="mx-3 my-5 h-px bg-sidebar-border" />
          <p className="mb-2 px-3 text-[9px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
            Your assets
          </p>
          <div className="space-y-1">
            {LIBRARY.map(({ to, label, icon: Icon, ...rest }) => (
              <Link
                key={to}
                to={to}
                search={"search" in rest ? rest.search : true}
                className={linkClass}
                activeProps={active}
              >
                <Icon className="h-[17px] w-[17px] shrink-0" strokeWidth={1.8} />
                {label}
              </Link>
            ))}
          </div>
        </nav>
        <div className="px-5 pb-3">
          <InstallVocalis />
        </div>
        {user && (
          <div className="pb-4">
            <CreditCard />
          </div>
        )}
        <div className="flex items-center gap-3 border-t border-sidebar-border px-5 py-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-secondary font-display text-[11px] font-bold text-primary">
            {initials}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold capitalize">{name}</p>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
              {user ? "Personal workspace" : "Exploring as guest"}
            </p>
          </div>
          {ready &&
            (user ? (
              <button
                onClick={signOut}
                aria-label="Sign out"
                title={user.email ?? ""}
                className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <LogOut className="h-4 w-4" />
              </button>
            ) : (
              <Link
                to="/auth"
                search={authSearch}
                className="rounded-lg px-2 py-1 text-[11px] font-bold text-primary hover:bg-primary/10"
              >
                Sign in
              </Link>
            ))}
        </div>
      </aside>
      <header className="sticky top-0 z-40 border-b border-sidebar-border bg-sidebar/95 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-xl sm:px-5 lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <Brand />
          <div className="flex shrink-0 items-center gap-1">
            {user && <CreditChip />}
            <InstallVocalis compact />
            {ready &&
              (user ? (
                <button
                  onClick={signOut}
                  aria-label="Sign out"
                  className="rounded-lg p-2 text-muted-foreground"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              ) : (
                <Link
                  to="/auth"
                  search={authSearch}
                  className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
                >
                  Sign in
                </Link>
              ))}
          </div>
        </div>
        <nav
          className="no-scrollbar -mx-2 mt-3 flex max-w-full gap-1 overflow-x-auto whitespace-nowrap px-2"
          aria-label="Main navigation"
        >
          {[...CREATE, ...LIBRARY].map(({ to, label, ...rest }) => (
            <Link
              key={to}
              to={to}
              search={"search" in rest ? rest.search : true}
              className="flex min-h-11 items-center rounded-lg px-3 py-2 text-xs font-semibold text-muted-foreground"
              activeProps={{
                className:
                  "flex min-h-11 items-center rounded-lg bg-primary/10 px-3 py-2 text-xs font-semibold text-primary",
              }}
            >
              {label}
            </Link>
          ))}
        </nav>
      </header>
      <nav
        className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 grid grid-cols-5 rounded-2xl border border-sidebar-border bg-sidebar/95 p-1 shadow-panel backdrop-blur-xl lg:hidden"
        aria-label="Mobile app navigation"
      >
        {[
          { to: "/projects", label: "Projects", icon: FolderOpen },
          { to: "/voice", label: "Voice", icon: AudioLines },
          { to: "/dialogue", label: "Dialogue", icon: Users },
          { to: "/library", label: "Library", icon: Library },
          { to: "/pricing", label: "Pricing", icon: Coins },
        ].map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-semibold text-muted-foreground"
            activeProps={{
              className:
                "flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl bg-primary/10 px-1 text-[10px] font-semibold text-primary",
            }}
            activeOptions={{ exact: to === "/" }}
          >
            <Icon className="h-5 w-5" strokeWidth={1.9} />
            <span className="max-w-full truncate">{label}</span>
          </Link>
        ))}
      </nav>
      <div className="lg:hidden">
        <UsageWarning />
      </div>
    </>
  );
}
