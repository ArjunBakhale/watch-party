// Returns the delay until a scheduled start so the caller need not round it to
// the next polling tick. Paused corrections also cover sub-slider-step drift.
export function syncPlayback(
  video,
  current,
  serverNow,
  enabled,
  onBlocked = () => {},
) {
  const scheduled = enabled && current.playing && serverNow < current.anchor;
  if (!enabled || !current.playing || scheduled) {
    if (!video.paused) video.pause();
    if (
      video.readyState >= 1 &&
      Math.abs(video.currentTime - current.position) > 0.005
    )
      video.currentTime = current.position;
    video.playbackRate = 1;
    return scheduled ? current.anchor - serverNow : null;
  } else {
    // Let the decoder finish the requested seek instead of moving its target
    // on every tick while network/decoding is still catching up.
    if (video.seeking) return null;
    const target =
      current.position + Math.max(0, serverNow - current.anchor) / 1000;
    if (video.readyState >= 1 && Math.abs(video.currentTime - target) > 0.4)
      video.currentTime = Math.min(target, video.duration || target);
    else
      video.playbackRate =
        Math.abs(target - video.currentTime) > 0.08
          ? target > video.currentTime
            ? 1.03
            : 0.97
          : 1;
    if (video.paused && !video.ended)
      video.play().catch((error) => {
        // pause()/load() intentionally cancel an outstanding play promise.
        if (error.name !== "AbortError") onBlocked(error);
      });
  }
  return null;
}

// Native seeking/waiting fires even for cached data. Do not turn every timeline
// correction into a new server pause/start cycle; persistent waits still report.
export function isBufferedSeek(video) {
  if (!video.seeking) return false;
  const position = video.currentTime;
  const end = Math.min(position + 0.25, video.duration);
  for (let i = 0; i < video.buffered.length; i++) {
    if (video.buffered.start(i) <= position && video.buffered.end(i) >= end)
      return true;
  }
  return false;
}
