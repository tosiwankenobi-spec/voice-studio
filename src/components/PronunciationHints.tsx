import { Link } from "@tanstack/react-router";
import { useAuth } from "@/hooks/useAuth";
import { usePronunciationDictionary } from "@/hooks/usePronunciation";
import { pronunciationSuggestions } from "@/lib/pronunciation";
export function PronunciationHints({ text }: { text: string }) {
  const { user } = useAuth();
  const { allEntries } = usePronunciationDictionary();
  const terms = pronunciationSuggestions(text, allEntries);
  if (!user || !terms.length) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>Add pronunciation?</span>
      {terms.map((term) => (
        <Link
          key={term}
          to="/pronunciation"
          search={{ term }}
          className="text-primary underline underline-offset-4"
        >
          {term}
        </Link>
      ))}
    </div>
  );
}
