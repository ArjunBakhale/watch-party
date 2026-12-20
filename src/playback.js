export function pausePlayback(video, position) {
  if (!video.paused) video.pause();
  if (video.readyState >= 1 && Math.abs(video.currentTime - position) > 0.01) {
    video.currentTime = position;
  }
  video.playbackRate = 1;
}
