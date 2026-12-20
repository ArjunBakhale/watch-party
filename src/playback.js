// Returns the delay until a scheduled start so the caller need not round it to
// the next polling tick. Paused corrections also cover sub-slider-step drift.
export function syncPlayback(
  video,
  current,
  serverNow,
  enabled,
  onBlocked = () => {},
  connected = true,
) {
  const scheduled =
    connected &&
    enabled &&
    current.playing &&
    serverNow !== null &&
    serverNow < current.anchor;
  if (!connected || !enabled || !current.playing || scheduled) {
    pausePlayback(video, current.position, connected, 0.005);
    return scheduled ? current.anchor - serverNow : null;
  } else {
    // Clock confidence is needed only for projection, not pause/offline handling.
    if (serverNow === null) return null;
    // Let the decoder finish the requested seek instead of moving its target
    // on every tick while network/decoding is still catching up.
    if (video.seeking) return null;
    const target =
      current.position + Math.max(0, serverNow - current.anchor) / 1000;
    const drift = target - video.currentTime;
    // Seeking costs a decoder restart. Repeating it for ordinary startup lag
    // prevents convergence, and can turn a cached correction into room buffering.
    // Slew moderate drift instead; reserve hard seeks for a displaced timeline.
    if (video.readyState >= 1 && Math.abs(drift) > 1)
      video.currentTime = Math.min(target, video.duration || target);
    else {
      const rate =
        Math.abs(drift) > 0.03
          ? 1 + Math.max(-0.08, Math.min(0.08, drift * 0.5))
          : 1;
      if (Math.abs(video.playbackRate - rate) > 0.001)
        video.playbackRate = rate;
    }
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

export function reportBuffering(video, report, schedule = setTimeout) {
  if (!isBufferedSeek(video)) {
    report();
    return null;
  }
  return schedule(() => {
    if (video.seeking || video.readyState < 3) report();
    // A cached Firefox decoder correction can exceed 200ms without missing data.
    // Let it settle locally; still gate a persistent decode stall after one second.
  }, 1000);
}
export function pausePlayback(video, position, connected, tolerance = 0.01) {
  if (!video.paused) video.pause();
  // The last snapshot may only contain the original play anchor while offline.
  if (
    connected &&
    video.readyState >= 1 &&
    Math.abs(video.currentTime - position) > tolerance
  ) {
    video.currentTime = position;
  }
  video.playbackRate = 1;
}

export function playbackStatus(video, revision, mediaRevision, unlocked, changes) {
  if (revision !== mediaRevision) return null;
  const duration = Number.isFinite(video.duration) ? video.duration : null;
  return {
    revision,
    ready: unlocked && video.readyState >= 3 && duration !== null,
    buffering: unlocked && video.readyState < 3,
    duration,
    ...changes,
  };
}
