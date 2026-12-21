import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * Legacy address: the dictionary now lives at the public /pronunciation page
 * (signed-out try-out + account dictionary). Keep old links working.
 */
export const Route = createFileRoute("/_authenticated/pronunciations")({
  validateSearch: (s: Record<string, unknown>) => ({
    term: typeof s["term"] === "string" ? s["term"] : "",
  }),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/pronunciation", search: { term: search.term } });
  },
});
