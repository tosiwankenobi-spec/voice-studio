import { useEffect } from "react";

/** Registers the privacy-scoped service worker and exposes native media controls. */
export function PwaRuntime() {
  useEffect(() => {
    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      const register = () => {
        void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
      };
      if (document.readyState === "complete") register();
      else window.addEventListener("load", register, { once: true });
    }

    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
    let active: HTMLMediaElement | null = null;
    const sync = (media: HTMLMediaElement) => {
      active = media;
      navigator.mediaSession.metadata = new MediaMetadata({
        title:
          media.getAttribute("aria-label") ||
          document.title.replace(/\s*[|·-]\s*Vocalis.*$/i, "") ||
          "Vocalis playback",
        artist: "Vocalis by Verolane",
        artwork: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
        ],
      });
      navigator.mediaSession.playbackState = media.paused ? "paused" : "playing";
      try {
        if (Number.isFinite(media.duration) && media.duration > 0)
          navigator.mediaSession.setPositionState({
            duration: media.duration,
            playbackRate: media.playbackRate,
            position: Math.min(media.currentTime, media.duration),
          });
      } catch {
        /* Some browsers reject position state for streams. */
      }
    };
    const onPlay = (event: Event) => {
      if (event.target instanceof HTMLMediaElement) sync(event.target);
    };
    const onPause = (event: Event) => {
      if (event.target === active) navigator.mediaSession.playbackState = "paused";
    };
    const onTime = (event: Event) => {
      const media = active;
      if (media && event.target === media && !media.paused) sync(media);
    };
    document.addEventListener("play", onPlay, true);
    document.addEventListener("pause", onPause, true);
    document.addEventListener("timeupdate", onTime, true);
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      [
        "play",
        () => {
          void active?.play().catch(() => undefined);
        },
      ],
      ["pause", () => active?.pause()],
      [
        "seekbackward",
        (details) => {
          if (active)
            active.currentTime = Math.max(0, active.currentTime - (details.seekOffset || 10));
        },
      ],
      [
        "seekforward",
        (details) => {
          if (active)
            active.currentTime = Math.min(
              active.duration || Infinity,
              active.currentTime + (details.seekOffset || 10),
            );
        },
      ],
      [
        "seekto",
        (details) => {
          if (active && details.seekTime != null) active.currentTime = details.seekTime;
        },
      ],
    ];
    for (const [action, handler] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        /* Unsupported action. */
      }
    }
    return () => {
      document.removeEventListener("play", onPlay, true);
      document.removeEventListener("pause", onPause, true);
      document.removeEventListener("timeupdate", onTime, true);
      for (const [action] of handlers) {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {
          /* Unsupported action. */
        }
      }
    };
  }, []);
  return null;
}
