const SAMPLE_WINDOW_MS = 10_000;
const WAKE_GAP_MS = 1000;

export function createServerClock({
  monotonicNow = () => performance.now(),
  wallNow = () => Date.now(),
} = {}) {
  let lastReading;
  let generation = 0;
  let samples = [];
  let best = null;

  function invalidate() {
    generation += 1;
    samples = [];
    best = null;
  }

  function readMonotonic() {
    const now = monotonicNow();
    const wall = wallNow();
    // A wall-clock gap can indicate sleep; it never contributes to the estimate.
    if (
      lastReading &&
      Math.abs(wall - lastReading.wall - (now - lastReading.now)) >= WAKE_GAP_MS
    )
      invalidate();
    lastReading = { now, wall };
    return now;
  }

  return {
    invalidate,
    serverNow() {
      const now = readMonotonic();
      return best === null ? null : now + best.offset;
    },
    startSample() {
      const start = readMonotonic();
      const sampleGeneration = generation;
      return (serverTime) => {
        const now = readMonotonic();
        const rtt = now - start;
        if (sampleGeneration !== generation || !Number.isFinite(serverTime))
          return null;
        samples = samples.filter(
          ({ received }) => now - received < SAMPLE_WINDOW_MS,
        );
        samples.push({
          received: now,
          rtt,
          offset: serverTime - (start + rtt / 2),
        });
        best = samples.reduce((a, b) => (a.rtt < b.rtt ? a : b));
        return rtt;
      };
    },
  };
}
