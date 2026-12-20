import test from "node:test";
import assert from "node:assert/strict";
import { pausePlayback, playbackStatus } from "../src/playback.js";

function player() {
  return {
    paused: false,
    readyState: 4,
    currentTime: 32.283,
    playbackRate: 1.03,
    pause() { this.paused = true; },
  };
}

test("disconnect pauses at the last viewed frame, not the old play anchor", () => {
  const video = player();
  pausePlayback(video, 7.598, false);
  assert.equal(video.paused, true);
  assert.equal(video.currentTime, 32.283);
  assert.equal(video.playbackRate, 1);
  // Repeated ticks and a transport awaiting its room acknowledgment stay frozen.
  pausePlayback(video, 7.598, false);
  assert.equal(video.currentTime, 32.283);
});

test("a rejoined viewer follows the fresh shared pause and seek position", () => {
  const video = player();
  pausePlayback(video, 32.412, true);
  assert.equal(video.currentTime, 32.283); // Within the normal correction tolerance.
  pausePlayback(video, 42, true);
  assert.equal(video.currentTime, 42);
  assert.equal(video.paused, true);
  assert.equal(video.playbackRate, 1);
});

test("a fresh room revision cannot report readiness from the previous video or a missing copy", () => {
  const video = { ...player(), duration: 5752 };
  assert.equal(playbackStatus(video, 2, 1, true), null);
  assert.equal(playbackStatus(video, 2, null, true, { ready: true }), null);
  assert.deepEqual(playbackStatus(video, 2, 2, false), {
    revision: 2, ready: false, buffering: false, duration: 5752,
  });
  assert.deepEqual(playbackStatus(video, 2, 2, true), {
    revision: 2, ready: true, buffering: false, duration: 5752,
  });
});
