export function getPlayerSurfaceProps({
  canControl,
  desired,
  time,
  duration,
  control,
}) {
  return {
    tabIndex: 0,
    onClick(event) {
      if (event.target.tagName === "VIDEO")
        event.currentTarget.focus({ preventScroll: true });
    },
    onKeyDown(event) {
      if (
        !canControl ||
        event.target !== event.currentTarget ||
        event.defaultPrevented ||
        event.nativeEvent.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }

      if (event.key === " ") {
        event.preventDefault();
        if (!event.repeat) control(desired ? "pause" : "play");
      } else if (
        duration &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight")
      ) {
        event.preventDefault();
        if (event.repeat) return;
        const offset = event.key === "ArrowLeft" ? -10 : 10;
        control("seek", Math.max(0, Math.min(duration, time + offset)));
      }
    },
  };
}

export async function togglePlayerFullscreen(stage) {
  const document = stage.ownerDocument;
  if (document.fullscreenElement === stage) await document.exitFullscreen();
  else await stage.requestFullscreen();
}

export function setPlayerVolume(video, volume) {
  if (volume > 0) video.volume = volume;
  video.muted = volume === 0;
}
