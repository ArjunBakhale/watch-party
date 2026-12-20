import test from "node:test";
import assert from "node:assert/strict";
import {
  getPlayerSurfaceProps,
  setPlayerVolume,
  togglePlayerFullscreen,
} from "../src/player-controls.js";
import { pausePlayback } from "../src/playback.js";

function player(overrides = {}) {
  const commands = [];
  const surface = {
    focus() {
      this.focused = true;
    },
  };
  const props = getPlayerSurfaceProps({
    canControl: true,
    desired: false,
    time: 17.6,
    duration: 60,
    control: (...args) => commands.push(args),
    ...overrides,
  });
  const press = (key, extra = {}) => {
    const event = {
      key,
      target: surface,
      currentTarget: surface,
      nativeEvent: { isComposing: false },
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...extra,
    };
    props.onKeyDown?.(event);
    return event.defaultPrevented;
  };
  return { commands, press, props, surface };
}

test("the movie surface can receive focus by tabbing or clicking without taking focus from controls", () => {
  const { props, surface } = player();
  const video = { tagName: "VIDEO" };
  assert.equal(props.tabIndex, 0);
  props.onClick?.({ target: { tagName: "BUTTON" }, currentTarget: surface });
  assert.equal(surface.focused, undefined);
  props.onClick?.({ target: video, currentTarget: surface });
  assert.equal(surface.focused, true);
});

test("Space requests shared play or cancels pending playback with shared pause", () => {
  const paused = player();
  const waitingToPlay = player({ desired: true });
  assert.equal(paused.press(" "), true);
  assert.equal(waitingToPlay.press(" "), true);
  assert.equal(waitingToPlay.press(" ", { repeat: true }), true);
  assert.deepEqual(paused.commands, [["play"]]);
  assert.deepEqual(waitingToPlay.commands, [["pause"]]);
});

test("arrow shortcuts request a shared ten-second seek clamped to the movie", () => {
  const { commands, press } = player({ time: 17.5 });
  assert.equal(press("ArrowLeft"), true);
  assert.equal(press("ArrowRight"), true);
  assert.deepEqual(commands, [["seek", 7.5], ["seek", 27.5]]);
  const start = player({ time: 2 });
  const end = player({ time: 59 });
  start.press("ArrowLeft");
  end.press("ArrowRight");
  assert.deepEqual(start.commands, [["seek", 0]]);
  assert.deepEqual(end.commands, [["seek", 60]]);
});

test("holding a seek arrow does not queue duplicate shared seeks", () => {
  for (const [key, position] of [
    ["ArrowLeft", 7.5],
    ["ArrowRight", 27.5],
  ]) {
    const { commands, press } = player({ time: 17.5 });
    assert.equal(press(key), true);
    assert.equal(press(key, { repeat: true }), true);
    assert.deepEqual(commands, [["seek", position]]);
    assert.equal(press(key), true);
    assert.deepEqual(commands, [["seek", position], ["seek", position]]);
  }
});

test("a paused movie applies a one-step timeline seek in either direction", () => {
  const video = { paused: true, readyState: 4, currentTime: 9.8 };
  pausePlayback(video, 9.9, true);
  assert.equal(video.currentTime, 9.9);
  pausePlayback(video, 9.8, true);
  assert.equal(video.currentTime, 9.8);
});

test("paused playback does not keep seeking when video time is rounded", () => {
  let time = 9.8;
  const writes = [];
  const video = {
    paused: true,
    readyState: 4,
    get currentTime() {
      return time;
    },
    set currentTime(position) {
      writes.push(position);
      time = Math.round(position * 500) / 500;
    },
  };
  for (let tick = 0; tick < 3; tick++) pausePlayback(video, 9.901, true);
  assert.deepEqual(writes, [9.901]);
});

test("player shortcuts leave native controls and modifier keys alone", () => {
  const { commands, press } = player();
  for (const target of [
    { tagName: "INPUT", type: "text" },
    { tagName: "INPUT", type: "url" },
    { tagName: "INPUT", type: "range" },
    { tagName: "BUTTON" },
    { isContentEditable: true },
  ]) {
    assert.equal(press(" ", { target }), false);
    assert.equal(press("ArrowRight", { target }), false);
  }
  for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey"]) {
    assert.equal(press(" ", { [modifier]: true }), false);
    assert.equal(press("ArrowRight", { [modifier]: true }), false);
  }
  assert.equal(press(" ", { nativeEvent: { isComposing: true } }), false);
  assert.equal(press("Escape"), false);
  assert.equal(player({ canControl: false }).press(" "), false);
  assert.equal(player({ duration: null }).press("ArrowRight"), false);
  assert.deepEqual(commands, []);
});

test("fullscreen button enters the player and exits it on the next press", async () => {
  const actions = [];
  const document = {
    fullscreenElement: null,
    async exitFullscreen() {
      actions.push("exit");
      this.fullscreenElement = null;
    },
  };
  const stage = {
    ownerDocument: document,
    async requestFullscreen() {
      actions.push("enter");
      document.fullscreenElement = this;
    },
  };
  await togglePlayerFullscreen(stage);
  assert.equal(document.fullscreenElement, stage);
  await togglePlayerFullscreen(stage);
  assert.equal(document.fullscreenElement, null);
  assert.deepEqual(actions, ["enter", "exit"]);
});

test("volume changes are local and mute at zero without losing the last audible level", () => {
  const video = { volume: 1, muted: false };
  const otherVideo = { ...video };
  setPlayerVolume(video, 0.4);
  assert.deepEqual(video, { volume: 0.4, muted: false });
  setPlayerVolume(video, 0);
  assert.deepEqual(video, { volume: 0.4, muted: true });
  setPlayerVolume(video, 0.6);
  assert.deepEqual(video, { volume: 0.6, muted: false });
  assert.deepEqual(otherVideo, { volume: 1, muted: false });
});
