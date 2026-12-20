import test from "node:test";
import assert from "node:assert/strict";
import { Rooms, positionAt, validateMedia } from "../server/rooms.js";

function setup() {
  let now = 10000;
  const rooms = new Rooms(() => now);
  const room = rooms.create();
  const first = rooms.join(room.id, null, "Arjun").member;
  const second = rooms.join(room.id, null, "Partner").member;
  rooms.media(room, { type: "url", url: "https://example.org/movie.mp4" });
  const ready = (member, changes = {}) =>
    rooms.status(room, member, {
      revision: room.revision,
      ready: true,
      buffering: false,
      duration: 120,
      ...changes,
    });
  return {
    rooms,
    room,
    first,
    second,
    ready,
    advance: (ms) => {
      now += ms;
    },
  };
}
test("shared start, pause, and seek use one authoritative timeline", () => {
  const s = setup();
  s.ready(s.first);
  s.ready(s.second);
  s.rooms.control(s.room, "play");
  assert.equal(s.room.playing, true);
  assert.equal(s.room.anchor, 10450);
  s.advance(2450);
  assert.equal(positionAt(s.room, 12450), 2);
  s.rooms.control(s.room, "pause");
  assert.equal(s.room.position, 2);
  s.advance(5000);
  assert.equal(positionAt(s.room, 17450), 2);
  s.rooms.control(s.room, "seek", 90);
  assert.equal(s.room.position, 90);
  assert.equal(s.room.playing, false);
});
test("buffering freezes both, resumes from same position, pause cancels resume", () => {
  const s = setup();
  s.ready(s.first);
  s.ready(s.second);
  s.rooms.control(s.room, "play");
  s.advance(1450);
  s.ready(s.second, { buffering: true });
  assert.equal(s.room.playing, false);
  assert.equal(s.room.position, 1);
  s.advance(3000);
  s.ready(s.second);
  assert.equal(s.room.playing, true);
  assert.equal(s.room.position, 1);
  assert.equal(s.room.anchor, 14900);
  s.ready(s.first, { buffering: true });
  s.rooms.control(s.room, "pause");
  s.ready(s.first);
  assert.equal(s.room.playing, false);
  assert.equal(s.room.desired, false);
});
test("playback requires two connected ready viewers with matching durations", () => {
  const s = setup();
  s.rooms.control(s.room, "play");
  assert.equal(s.room.playing, false);
  s.ready(s.first);
  s.ready(s.second, { duration: 160 });
  assert.equal(s.room.playing, false);
  assert.match(s.rooms.gate(s.room), /do not match/);
  s.ready(s.second);
  assert.equal(s.room.playing, true);
  s.rooms.disconnect(s.room, s.second);
  assert.equal(s.room.playing, false);
  const rejoined = s.rooms.join(s.room.id, s.second.token, "Partner");
  assert.equal(rejoined.member.id, s.second.id);
  assert.equal(s.room.playing, false);
  s.ready(s.second);
  assert.equal(s.room.playing, true);
});
test("seeking while playing re-arms a common future start", () => {
  const s = setup();
  s.ready(s.first);
  s.ready(s.second);
  s.rooms.control(s.room, "play");
  s.advance(1000);
  s.rooms.control(s.room, "seek", 60);
  assert.equal(s.room.position, 60);
  assert.equal(s.room.anchor, 11450);
  assert.equal(s.room.playing, true);
});
test("media changes invalidate readiness and stale status reports", () => {
  const s = setup();
  s.ready(s.first);
  s.ready(s.second);
  s.rooms.control(s.room, "play");
  s.rooms.media(s.room, { type: "local", title: "Local movie" });
  s.rooms.status(s.room, s.first, { revision: 1, ready: true, duration: 120 });
  assert.equal(s.first.ready, false);
  assert.equal(s.room.position, 0);
  assert.equal(s.room.desired, false);
});
test("play from the end restarts both viewers at zero", () => {
  const s = setup();
  s.ready(s.first);
  s.ready(s.second);
  s.rooms.control(s.room, "seek", 120);
  s.rooms.control(s.room, "play");
  assert.equal(s.room.position, 0);
  assert.equal(s.room.playing, true);
});
test("capacity, seat ownership, expiry, and token secrecy", () => {
  const s = setup();
  assert.throws(() => s.rooms.join(s.room.id, null, "Third"), /two seats/);
  assert.throws(
    () => s.rooms.join(s.room.id, s.first.token, "Duplicate"),
    /another tab/,
  );
  assert.ok(!JSON.stringify(s.rooms.snapshot(s.room)).includes(s.first.token));
  s.rooms.disconnect(s.room, s.second);
  s.advance(61000);
  assert.doesNotThrow(() => s.rooms.join(s.room.id, null, "New partner"));
  s.room.members.forEach((m) => s.rooms.disconnect(s.room, m));
  s.advance(7_200_001);
  s.rooms.prune();
  assert.equal(s.rooms.rooms.size, 0);
});
test("empty rooms cannot exhaust the global quota or displace active rooms", () => {
  const rooms = new Rooms();
  const active = rooms.create(2);
  rooms.join(active.id, null, "Viewer");
  const vacant = rooms.create(2);
  const replacement = rooms.create(2);
  assert.equal(rooms.rooms.size, 2);
  assert.ok(rooms.rooms.has(active.id));
  assert.ok(!rooms.rooms.has(vacant.id));
  rooms.join(replacement.id, null, "Other viewer");
  assert.throws(() => rooms.create(2), /busy/);
});
test("media and seek validation reject unsafe or malformed inputs", () => {
  for (const url of [
    "javascript:alert(1)",
    "http://example.org/v.mp4",
    "https://user:password@example.org/movie.mp4",
    "not a url",
  ])
    assert.throws(() => validateMedia({ type: "url", url }));
  assert.equal(
    validateMedia({ type: "url", url: "https://example.org/a.mp4" }).type,
    "url",
  );
  const s = setup();
  assert.throws(() => s.rooms.control(s.room, "seek", NaN));
  s.ready(s.first);
  s.ready(s.second);
  s.rooms.control(s.room, "seek", 999);
  assert.equal(s.room.position, 120);
});
