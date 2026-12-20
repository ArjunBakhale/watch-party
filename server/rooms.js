import { randomBytes } from "node:crypto";

export const positionAt = (room, now = Date.now()) =>
  Math.min(
    room.duration || Infinity,
    room.position + (room.playing ? Math.max(0, now - room.anchor) / 1000 : 0),
  );

export class Rooms {
  constructor(now = Date.now) {
    this.rooms = new Map();
    this.now = now;
  }
  create(capacity = 2000) {
    // Reclaim an unoccupied room before enforcing the global memory bound.
    // Repeated create/disconnect calls must not reserve the entire quota for two hours.
    if (this.rooms.size >= capacity) {
      const vacant = [...this.rooms].find(
        ([, candidate]) => !candidate.members.some((m) => m.connected),
      );
      if (vacant) this.rooms.delete(vacant[0]);
      else throw new Error("The cinema is busy. Please try again later.");
    }
    const id = randomBytes(9).toString("base64url");
    const room = {
      id,
      members: [],
      media: null,
      revision: 0,
      sequence: 0,
      position: 0,
      anchor: this.now(),
      playing: false,
      desired: false,
      duration: null,
      updated: this.now(),
    };
    this.rooms.set(id, room);
    return room;
  }
  join(id, token, name) {
    const room = this.rooms.get(id);
    if (!room) throw new Error("This room has expired. Start a new room.");
    let member = room.members.find((m) => m.token === token);
    if (member?.connected)
      throw new Error("This seat is already open in another tab.");
    if (!member) {
      // Vacant disconnected seats become available after a minute.
      room.members = room.members.filter(
        (m) => m.connected || this.now() - m.left < 60_000,
      );
      if (room.members.length >= 2)
        throw new Error("This cinema has two seats, and both are taken.");
      member = {
        token: randomBytes(24).toString("hex"),
        id: randomBytes(6).toString("hex"),
        name: name.slice(0, 30),
        connected: true,
        ready: false,
        buffering: false,
        duration: null,
        revision: room.revision,
      };
      room.members.push(member);
    }
    Object.assign(member, {
      name: name.slice(0, 30),
      connected: true,
      ready: false,
      buffering: false,
    });
    room.updated = this.now();
    this.reconcile(room);
    return { room, member };
  }
  gate(room) {
    if (!room.media) return "Choose something to watch";
    if (room.members.filter((m) => m.connected).length < 2)
      return "Waiting for your other half";
    if (room.members.some((m) => m.buffering))
      return "Buffering — waiting together";
    if (room.members.some((m) => !m.ready || m.revision !== room.revision))
      return "Waiting for both viewers to get ready";
    const durations = room.members.map((m) => m.duration);
    if (durations.some((d) => !Number.isFinite(d) || d <= 0))
      return "Waiting for video information";
    if (Math.abs(durations[0] - durations[1]) > 2)
      return "Videos do not match — load the same cut";
    return null;
  }
  reconcile(room) {
    const now = this.now();
    const shouldPlay = room.desired && !this.gate(room);
    if (room.playing && !shouldPlay) room.position = positionAt(room, now);
    if (!room.playing && shouldPlay) room.anchor = now + 450;
    room.playing = shouldPlay;
    room.sequence++;
    room.updated = now;
  }
  media(room, media) {
    room.media = media;
    room.revision++;
    room.desired = false;
    room.playing = false;
    room.position = 0;
    room.duration = null;
    room.anchor = this.now();
    room.members.forEach((m) =>
      Object.assign(m, {
        ready: false,
        buffering: false,
        duration: null,
        revision: room.revision,
      }),
    );
    this.reconcile(room);
  }
  status(room, member, status) {
    if (status.revision !== room.revision) return;
    member.ready = status.ready === true;
    member.buffering = status.buffering === true;
    member.duration =
      Number.isFinite(status.duration) && status.duration > 0
        ? status.duration
        : null;
    member.revision = status.revision;
    const durations = room.members.map((m) => m.duration).filter((d) => d > 0);
    room.duration = durations.length ? Math.min(...durations) : null;
    this.reconcile(room);
  }
  control(room, action, position) {
    const now = this.now();
    if (action === "play") room.desired = true;
    if (action === "pause") room.desired = false;
    if (action === "seek") {
      if (!Number.isFinite(position))
        throw new Error("Invalid playback position.");
      room.position = Math.max(0, Math.min(position, room.duration || 0));
      // Re-arm the shared start time after seeking, even if already playing.
      room.playing = false;
    } else {
      room.position = positionAt(room, now);
      room.playing = false;
    }
    if (
      action === "play" &&
      room.duration &&
      room.position >= room.duration - 0.05
    )
      room.position = 0;
    this.reconcile(room);
  }
  disconnect(room, member) {
    member.connected = false;
    member.ready = false;
    member.left = this.now();
    this.reconcile(room);
  }
  snapshot(room) {
    return {
      id: room.id,
      media: room.media,
      revision: room.revision,
      sequence: room.sequence,
      position: room.position,
      anchor: room.anchor,
      playing: room.playing,
      desired: room.desired,
      duration: room.duration,
      gate: this.gate(room),
      serverTime: this.now(),
      members: room.members.map(({ token, ...safe }) => safe),
    };
  }
  prune() {
    for (const [id, room] of this.rooms)
      if (
        !room.members.some((m) => m.connected) &&
        this.now() - room.updated > 7_200_000
      )
        this.rooms.delete(id);
  }
}

export function validateMedia(input) {
  if (input?.type === "local") return { type: "local", title: "Local movie" };
  if (
    input?.type !== "url" ||
    typeof input.url !== "string" ||
    input.url.length > 4096
  )
    throw new Error("Paste a direct HTTPS video URL.");
  let url;
  try {
    url = new URL(input.url);
  } catch {
    throw new Error("That URL does not look right.");
  }
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error(
      "Use a public HTTPS video URL without embedded credentials.",
    );
  return {
    type: "url",
    url: url.href,
    title: decodeURIComponent(
      url.pathname.split("/").pop() || "Shared video",
    ).slice(0, 120),
  };
}
