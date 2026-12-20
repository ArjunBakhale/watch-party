export function pausePlayback(video, position, connected) {
  if (!video.paused) video.pause();
  // The last snapshot may only contain the original play anchor while offline.
  if (connected && video.readyState >= 1 && Math.abs(video.currentTime - position) > 0.15) {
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
