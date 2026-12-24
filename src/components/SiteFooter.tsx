import { Link } from "@tanstack/react-router";

export function SiteFooter() {
  return (
    <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t px-6 py-6 text-xs text-muted-foreground">
      <span suppressHydrationWarning>© {new Date().getFullYear()} Vocalis · Verolane Digital Solutions</span>
      <nav className="flex flex-wrap gap-4">
        <Link to="/pricing" className="hover:text-foreground">
          Plans &amp; pricing
        </Link>
        <Link to="/responsible-use" className="hover:text-foreground">
          Responsible use
        </Link>
        <Link to="/privacy" className="hover:text-foreground">
          Privacy
        </Link>
        <Link to="/terms" className="hover:text-foreground">
          Terms
        </Link>
        <Link to="/support" className="hover:text-foreground">
          Support
        </Link>
        <Link to="/usage" className="hover:text-foreground">
          Usage &amp; credits
        </Link>
      </nav>
    </footer>
  );
}
