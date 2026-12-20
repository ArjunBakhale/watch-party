import test from "node:test";
import assert from "node:assert/strict";
import {
  syncPlayback,
  isBufferedSeek,
  reportBuffering,
  pausePlayback,
  playbackStatus,
} from "../src/playback.js";

function video(position = 10) {
  return {
    currentTime: position,
    duration: 120,
    readyState: 4,
    paused: true,
    ended: false,
    seeking: false,
    playbackRate: 1,
    pause() {
      this.paused = true;
    },
    play() {
      this.paused = false;
      return Promise.resolve();
    },
    buffered: { length: 1, start: () => 0, end: () => 120 },
  };
}
const paused = { position: 10.1, anchor: 1000, playing: false };

test("a paused 0.1-second seek lands, including after a small pause drift", () => {
  const media = video(10);
  syncPlayback(media, paused, 1000, true);
  assert.equal(media.currentTime, 10.1);
  media.paused = false;
  media.currentTime = 10.182;
  syncPlayback(media, paused, 1000, true);
  assert.equal(media.paused, true);
  assert.equal(media.currentTime, 10.1);
});

test("prepare seeks during the shared start window, not after it", () => {
  const media = video(1);
  const state = { position: 60, anchor: 1450, playing: true };
  assert.equal(syncPlayback(media, state, 1000, true), 450);
  assert.equal(media.currentTime, 60);
  assert.equal(media.paused, true);
  syncPlayback(media, state, 1450, true);
  assert.equal(media.paused, false);
});

test("do not retarget an in-flight seek while the playing target advances", () => {
  const media = video(60);
  media.seeking = true;
  syncPlayback(
    media,
    { position: 60, anchor: 1000, playing: true },
    2000,
    true,
  );
  assert.equal(media.currentTime, 60);
});

test("moderate drift keeps native speed without correction seeks", () => {
  const media = video(10);
  media.paused = false;
  const state = { position: 10, anchor: 1000, playing: true };
  syncPlayback(media, state, 1500, true);
  assert.equal(media.currentTime, 10);
  assert.equal(media.playbackRate, 1);
  media.currentTime = 11;
  syncPlayback(media, state, 1500, true);
  assert.equal(media.currentTime, 11);
  assert.equal(media.playbackRate, 1);
});

test("a displaced timeline still catches up and clears an old correction rate", () => {
  const media = video(10);
  media.playbackRate = 1.08;
  const state = { position: 10, anchor: 1000, playing: true };
  syncPlayback(media, state, 3000, true);
  assert.equal(media.currentTime, 12);
  assert.equal(media.playbackRate, 1);
  assert.equal(media.paused, false);
});

test("cached correction seeks do not gate, but real missing media still does", () => {
  const media = video();
  media.seeking = true;
  media.readyState = 1;
  assert.equal(isBufferedSeek(media), true);
  media.buffered.end = () => 10.1;
  assert.equal(isBufferedSeek(media), false);
  media.buffered.end = () => 120;
  media.seeking = false;
  assert.equal(isBufferedSeek(media), false);
});

test("cached decoder seeks get a grace window; missing data gates immediately", () => {
  const media = video();
  media.seeking = true;
  media.readyState = 1;
  let elapsed = 0,
    buffered = false;
  const tasks = [];
  const schedule = (fn, delay) => tasks.push({ fn, at: elapsed + delay });
  const advance = (ms) => {
    elapsed += ms;
    for (const task of tasks.splice(0)) {
      if (task.at <= elapsed) task.fn();
      else tasks.push(task);
    }
  };
  const report = () => {
    buffered = true;
  };
  reportBuffering(media, report, schedule);
  advance(250);
  assert.equal(buffered, false);
  media.seeking = false;
  media.readyState = 4;
  advance(750);
  assert.equal(buffered, false);
  media.seeking = true;
  media.readyState = 1;
  reportBuffering(media, report, schedule);
  advance(1000);
  assert.equal(buffered, true);
  buffered = false;
  media.buffered.end = () => 10.1;
  reportBuffering(media, report, schedule);
  assert.equal(buffered, true);
});

test("disconnect and locked playback pause locally and restore normal rate", () => {
  const media = video();
  media.paused = false;
  media.playbackRate = 1.03;
  syncPlayback(
    media,
    { position: 10, anchor: 1000, playing: true },
    2000,
    false,
  );
  assert.equal(media.paused, true);
  assert.equal(media.playbackRate, 1);
});

test("the controller preserves the offline frame but follows locked connected seeks", () => {
  const media = video(32.283);
  media.paused = false;
  media.playbackRate = 1.03;
  const state = { position: 7.598, anchor: 1000, playing: true };
  syncPlayback(media, state, 2000, true, undefined, false);
  assert.equal(media.currentTime, 32.283);
  assert.equal(media.paused, true);
  assert.equal(media.playbackRate, 1);
  syncPlayback(media, state, 2000, false, undefined, false);
  assert.equal(media.currentTime, 32.283);
  syncPlayback(media, state, 2000, false, undefined, true);
  assert.equal(media.currentTime, state.position);
});

test("an unsampled clock skips only active projection, never pause or offline handling", () => {
  const media = video(32.283);
  media.paused = false;
  media.playbackRate = 1.03;
  const state = { position: 7.598, anchor: 1000, playing: true };
  syncPlayback(media, state, null, true);
  assert.equal(media.currentTime, 32.283);
  assert.equal(media.paused, false);
  assert.equal(media.playbackRate, 1.03);
  syncPlayback(media, state, null, true, undefined, false);
  assert.equal(media.currentTime, 32.283);
  assert.equal(media.paused, true);
  assert.equal(media.playbackRate, 1);
  syncPlayback(media, { ...state, playing: false }, null, true);
  assert.equal(media.currentTime, state.position);
});

test("pausing a pending play does not revoke browser playback permission", async () => {
  const media = video();
  media.play = () =>
    Promise.reject(Object.assign(new Error("Paused"), { name: "AbortError" }));
  let blocked = false;
  syncPlayback(
    media,
    { position: 10, anchor: 1000, playing: true },
    1000,
    true,
    () => {
      blocked = true;
    },
  );
  await Promise.resolve();
  assert.equal(blocked, false);
});

function player() {
  return {
    paused: false,
    readyState: 4,
    currentTime: 32.283,
    playbackRate: 1.03,
    pause() {
      this.paused = true;
    },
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
  assert.equal(video.currentTime, 32.412);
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
