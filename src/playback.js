export function pausePlayback(video, position, connected) {
  if (!video.paused) video.pause();
  // The last snapshot may only contain the original play anchor while offline.
  if (connected && video.readyState >= 1 && Math.abs(video.currentTime - position) > 0.01) {
    video.currentTime = position;
  }
  video.playbackRate = 1;
}
