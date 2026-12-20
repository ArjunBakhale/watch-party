const STALL_MS = 5000;
export const ROOM_ACK_TIMEOUT_MS = 3000;

const elapsed = ([wall, mono], [wallNow, monoNow]) =>
  Math.max(wallNow - wall, monoNow - mono);

export function createRoomLiveness(now = () => [Date.now(), performance.now()]) {
  let lastTick = now();
  let fresh = false;
  let pending;
  let generation = 0;

  function isFresh() {
    if (fresh && elapsed(lastTick, now()) >= STALL_MS) fresh = false;
    return fresh;
  }

  function startAcknowledgment() {
    const started = now();
    const connection = generation;
    return () => {
      const received = now();
      if (
        connection !== generation ||
        elapsed(started, received) >= ROOM_ACK_TIMEOUT_MS
      )
        return false;
      lastTick = received;
      fresh = true;
      return true;
    };
  }

  function invalidate() {
    generation++;
    fresh = false;
    pending = undefined;
  }

  function tick(requestSnapshot, applySnapshot) {
    const wasFresh = isFresh();
    lastTick = now();
    if (!wasFresh && !pending) {
      const acknowledge = startAcknowledgment();
      const reply = (error, snapshot) => {
        if (pending !== reply) return;
        pending = undefined;
        if (!error && snapshot && acknowledge()) applySnapshot(snapshot);
      };
      pending = reply;
      requestSnapshot(reply);
    }
    return wasFresh;
  }

  return { isFresh, startAcknowledgment, invalidate, tick };
}
