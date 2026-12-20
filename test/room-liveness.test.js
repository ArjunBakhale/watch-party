import test from "node:test";
import assert from "node:assert/strict";
import { createRoomLiveness } from "../src/room-liveness.js";

function room() {
  let wall = 0, mono = 0;
  const requests = [], snapshots = [];
  const liveness = createRoomLiveness(() => [wall, mono]);
  return {
    ...liveness, requests, snapshots,
    advance(ms, monotonic = ms) {
      wall += ms;
      mono += monotonic;
    },
    tick() {
      return liveness.tick(
        (reply) => requests.push(reply),
        (next) => snapshots.push(next),
      );
    },
  };
}

test("the first connected tick after a process stall requires an acknowledged room snapshot", () => {
  const client = room();
  assert.equal(client.startAcknowledgment()(), true);
  for (let i = 0; i < 5; i++) {
    client.advance(1000);
    assert.equal(client.tick(), true);
  }
  assert.equal(client.requests.length, 0);

  client.advance(18_007);
  assert.equal(client.tick(), false);
  assert.equal(client.isFresh(), false);
  client.advance(100);
  assert.equal(client.tick(), false);
  assert.equal(client.requests.length, 1);

  const paused = { position: 260.263, playing: false };
  client.requests[0](null, paused);
  assert.deepEqual(client.snapshots, [paused]);
  assert.equal(client.tick(), true);
});

test("a queued pre-stall acknowledgment does not clear the hold, and a timeout can retry", () => {
  const client = room();
  const join = client.startAcknowledgment();
  client.advance(18_000, 0);
  assert.equal(join(), false);
  assert.equal(client.tick(), false);

  client.advance(18_000);
  client.requests[0](null, { playing: true });
  assert.deepEqual(client.snapshots, []);
  assert.equal(client.tick(), false);
  client.requests[1](new Error("operation has timed out"));
  assert.equal(client.tick(), false);
  const fresh = { playing: false };
  client.requests[2](null, fresh);
  assert.deepEqual(client.snapshots, [fresh]);
  assert.equal(client.isFresh(), true);
});

test("disconnect ignores an outstanding snapshot and fresh rejoin restores playback eligibility", () => {
  const client = room();
  const oldJoin = client.startAcknowledgment();
  assert.equal(client.tick(), false);
  client.invalidate();
  assert.equal(oldJoin(), false);
  client.requests[0](null, { playing: true });
  assert.deepEqual(client.snapshots, []);
  assert.equal(client.isFresh(), false);
  assert.equal(client.startAcknowledgment()(), true);
  assert.equal(client.tick(), true);
});
