import { EMOTION_TAGS } from "@/lib/emotion-tags";
import { Button } from "@/components/ui/button";

/**
 * Insert inline emotion tags at the script cursor. Tags direct delivery
 * ([whispers], [excited], [pause]…) and are never spoken or charged.
 */
export function EmotionTagPicker({
  onInsert,
  disabled,
}: {
  onInsert: (tag: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="mt-3" aria-label="Emotion tags">
      <p className="text-[11px] text-muted-foreground">
        Direct the delivery inline — tags are never spoken or charged:{" "}
        <span className="font-mono">
          [calm] Welcome. [whispers] A secret. [pause] [excited] Go!
        </span>
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {EMOTION_TAGS.map((t) => (
          <Button
            key={t.tag}
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            title={t.hint}
            aria-label={`Insert [${t.tag}] tag — ${t.hint}`}
            className="h-7 rounded-full px-2.5 font-mono text-[11px]"
            onClick={() => onInsert(t.tag)}
          >
            [{t.tag}]
          </Button>
        ))}
      </div>
    </div>
  );
}
