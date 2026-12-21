import {
  LOUDNESS_PRESETS,
  loudnessPreset,
  loudnessSummary,
  type LoudnessPresetId,
  type LoudnessReport,
} from "@/lib/loudness";

/**
 * Export loudness preset picker. Default Off everywhere: normalization is
 * opt-in so existing exports never change level by surprise. Levels are
 * integrated LUFS, ITU-R BS.1770 (same measurement as Studio Sound).
 */
export function LoudnessSelect({
  value,
  onChange,
  report,
  label = "Export loudness",
}: {
  value: LoudnessPresetId;
  onChange: (v: LoudnessPresetId) => void;
  report?: LoudnessReport | null;
  label?: string;
}) {
  const preset = loudnessPreset(value);
  return (
    <div className="flex flex-col gap-1">
      <label className="flex flex-col gap-1 font-semibold">
        {label}
        <select
          value={value}
          onChange={(e) => onChange(e.target.value as LoudnessPresetId)}
          className="h-9 rounded-md border bg-background px-3 font-normal"
          aria-label={label}
        >
          {LOUDNESS_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <p className="text-[11px] font-normal text-muted-foreground">
        {preset.blurb}
        {preset.target !== null &&
          " Measured as integrated LUFS (same as Studio Sound), peak ceiling -1 dB. A big boost raises background noise too."}
      </p>
      {report && report.target !== null && (
        <p
          className={`text-[11px] font-normal ${report.warning ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}
          role="status"
        >
          {loudnessSummary(report)}
        </p>
      )}
    </div>
  );
}
