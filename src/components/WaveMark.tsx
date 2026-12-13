const BARS = [34, 58, 82, 46, 68, 96, 56, 76, 42, 88, 64, 38, 72, 92, 50, 66, 36, 78, 54, 86, 44, 62, 32, 70];

/** Waveform bars cycle the studio waveform palette (cyan → violet → magenta → mint). */
export function WaveMark({ className = "", bars = BARS.length }: { className?: string; bars?: number }) {
  return (
    <span className={`flex h-16 items-center gap-1 ${className}`} aria-hidden="true">
      {BARS.slice(0, bars).map((height, i) => (
        <span
          key={i}
          className="w-1.5 shrink-0 rounded-full"
          style={{
            height: `${height}%`,
            backgroundColor: `var(--waveform-${(i % 4) + 1})`,
            opacity: 0.55 + (height / 100) * 0.45,
          }}
        />
      ))}
    </span>
  );
}
