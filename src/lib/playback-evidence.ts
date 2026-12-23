// These sources are local previews. They can exercise all controls without
// becoming a listening receipt or an event in the pilot funnel.
export function isPreviewAudio(url?: string | null) {
  return !!url && /^(blob:|data:|__fixture_audio__)/i.test(url.trim());
}

// The browser's played ranges are a union across replays on one element.
// Only its first end can provide independent evidence of a complete pass.
// A seek, mute or late start disqualifies that evidence. Pausing does not.
// This measures media playback. We cannot observe attention or device sound.
export function observeFullPlayback(audio: HTMLAudioElement) {
  const tolerance = 0.25; // media clock and codec rounding at the ends
  const audible = () => !audio.muted && audio.volume !== 0;
  let possible = audio.currentTime <= tolerance;
  let started = false;
  audio.addEventListener("seeking", () => {
    possible = false;
  });
  const observe = () => {
    if (!audible() || (audio.currentTime > tolerance && !started)) possible = false;
    if (!audio.paused && !audio.seeking) started = true;
  };
  audio.addEventListener("playing", observe);
  audio.addEventListener("volumechange", observe);
  return () => {
    const eligible = possible;
    possible = false;
    if (!eligible || !audible()) return false;
    try {
      const { duration, played } = audio;
      return (
        Number.isFinite(duration) &&
        duration > 2 * tolerance &&
        played.length === 1 &&
        played.start(0) <= tolerance &&
        played.end(0) >= duration - tolerance
      );
    } catch {
      // A missing or unreadable time range must not interrupt the queue.
      return false;
    }
  };
}
