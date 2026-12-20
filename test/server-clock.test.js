import assert from "node:assert/strict";
import test from "node:test";
import { createServerClock } from "../src/server-clock.js";

function client() {
  let monotonic = 0;
  let wall = 1_700_000_000_000;
  const epoch = 1_800_000_000_000;
  const clock = createServerClock({
    monotonicNow: () => monotonic,
    wallNow: () => wall,
  });
  function advance(ms, wallMs = ms) {
    monotonic += ms;
    wall += wallMs;
  }
  function sample(rtt, serverShift = 0) {
    const finish = clock.startSample();
    const serverTime = epoch + monotonic + rtt / 2 + serverShift;
    advance(rtt);
    return finish(serverTime);
  }
  return { clock, epoch, advance, sample };
}

for (const step of [5000, -5000]) {
  test(`a ${step}ms wall correction cannot move the playback target`, () => {
    const { clock, epoch, advance, sample } = client();
    assert.equal(sample(20), 20);
    const anchor = epoch + 450;
    const target = () => {
      const now = clock.serverNow();
      return now === null ? null : 5 + Math.max(0, now - anchor) / 1000;
    };
    advance(1000);
    assert.equal(target(), 5.57);

    const finish = clock.startSample();
    advance(10, 10 + step);
    assert.equal(target(), null);
    assert.equal(finish(epoch + 1025), null);
    assert.equal(sample(40), 40);
    assert.equal(target(), 5.62);
  });
}

test("projects a feature-length session without accumulating client wall-clock drift", () => {
  const { clock, epoch, advance, sample } = client();
  sample(20);
  for (let i = 0; i < (96 * 60) / 2; i++) {
    advance(1980, 1981);
    sample(20);
  }
  assert.equal(clock.serverNow() - (epoch + 20), 96 * 60 * 1000);
});

test("uses the lowest RTT in a recent window rather than the lifetime minimum", () => {
  const { clock, epoch, advance, sample } = client();
  sample(10);
  advance(2000);
  sample(100, -40);
  assert.equal(clock.serverNow(), epoch + 2110);

  advance(12_000);
  sample(60, 200);
  assert.equal(clock.serverNow(), epoch + 14_370);
});

test("reconnect waits for a fresh mapping and ignores an old connection's reply", () => {
  const { clock, epoch, sample } = client();
  assert.equal(clock.serverNow(), null);
  sample(10);
  const oldReply = clock.startSample();

  clock.invalidate();
  assert.equal(clock.serverNow(), null);
  assert.equal(oldReply(epoch + 10), null);
  assert.equal(sample(80), 80);
  assert.equal(clock.serverNow(), epoch + 90);
});

test("suppresses stale projection after a wake with a stalled monotonic clock", () => {
  const { clock, epoch, advance, sample } = client();
  sample(10);
  const oldReply = clock.startSample();
  advance(0, 60_000);
  assert.equal(clock.serverNow(), null);
  assert.equal(oldReply(epoch + 10), null);
  assert.equal(sample(60, 60_000), 60);
  assert.equal(clock.serverNow(), epoch + 60_070);
});
