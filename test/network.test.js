import test from "node:test";
import assert from "node:assert/strict";
import { io as connect } from "socket.io-client";
import { createApp } from "../server/index.js";

const event = (socket, name, input) =>
  new Promise((resolve, reject) =>
    socket
      .timeout(2000)
      .emit(name, input, (err, result) =>
        err ? reject(err) : resolve(result),
      ),
  );
const state = (socket, predicate) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("state", listener);
      reject(new Error("Timed out waiting for room state"));
    }, 3000);
    const listener = (value) => {
      if (predicate(value)) {
        clearTimeout(timer);
        socket.off("state", listener);
        resolve(value);
      }
    };
    socket.on("state", listener);
  });
test("real clients share play, buffering, resume, seek, pause, and disconnect state", async () => {
  const app = createApp();
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const first = connect(url, { transports: ["websocket"] }),
    second = connect(url, { transports: ["polling"] });
  try {
    const a = await event(first, "join", { name: "Firefox" });
    const b = await event(second, "join", { name: "Chrome", room: a.state.id });
    assert.equal(b.state.members.length, 2);
    await event(first, "media", {
      type: "url",
      url: "https://example.org/open-movie.mp4",
    });
    const ready = { revision: 1, ready: true, buffering: false, duration: 120 };
    let waiting = state(first, (value) => value.members.every((m) => m.ready));
    first.emit("status", ready);
    second.emit("status", ready);
    await waiting;
    waiting = state(second, (value) => value.playing);
    first.emit("control", { action: "play", revision: 1 });
    const playing = await waiting;
    assert.ok(playing.anchor > playing.serverTime);
    waiting = state(
      first,
      (value) => !value.playing && value.gate?.includes("Buffering"),
    );
    second.emit("status", { ...ready, buffering: true });
    await waiting;
    waiting = state(first, (value) => value.playing);
    second.emit("status", ready);
    await waiting;
    waiting = state(second, (value) => value.position === 42);
    first.emit("control", { action: "seek", position: 42, revision: 1 });
    await waiting;
    waiting = state(first, (value) => !value.desired);
    second.emit("control", { action: "pause", revision: 1 });
    const paused = await waiting;
    const refreshed = await event(first, "snapshot", null);
    assert.equal(refreshed.sequence, paused.sequence);
    assert.equal(refreshed.position, paused.position);
    assert.equal(refreshed.playing, false);
    assert.deepEqual(refreshed.members, paused.members);
    waiting = state(first, (value) => value.gate?.includes("other half"));
    second.disconnect();
    await waiting;
    console.log(
      "Two real socket clients: WebSocket + HTTP polling, shared play/buffering/resume/seek/pause/disconnect passed.",
    );
  } finally {
    first.disconnect();
    second.disconnect();
    await new Promise((resolve) => app.io.close(resolve));
  }
});
