import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Rooms, validateMedia } from "./rooms.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
    next();
  });
  const server = createServer(app);
  const io = new Server(server, {
    maxHttpBufferSize: 8192,
    pingInterval: 5000,
    pingTimeout: 7000,
  });
  const rooms = new Rooms();
  const broadcast = (room) =>
    io.to(room.id).emit("state", rooms.snapshot(room));
  io.on("connection", (socket) => {
    let joined;
    let windowStart = Date.now(),
      messages = 0;
    socket.use((_packet, next) => {
      if (Date.now() - windowStart > 1000) {
        windowStart = Date.now();
        messages = 0;
      }
      if (++messages > 40) return next(new Error("Too many requests."));
      next();
    });
    socket.on("clock", (ack) => {
      if (typeof ack === "function") ack(Date.now());
    });
    socket.on("join", (input, ack) => {
      if (typeof ack !== "function") return;
      try {
        if (joined) throw new Error("Already in a room.");
        if (typeof input?.name !== "string" || !input.name.trim())
          throw new Error("Tell us your name first.");
        const roomId = input.room || rooms.create().id;
        joined = rooms.join(roomId, input.token, input.name.trim());
        socket.join(roomId);
        ack({
          token: joined.member.token,
          memberId: joined.member.id,
          state: rooms.snapshot(joined.room),
        });
        broadcast(joined.room);
      } catch (error) {
        ack({ error: error.message });
      }
    });
    socket.on("snapshot", (_input, ack) => {
      if (joined && typeof ack === "function") ack(rooms.snapshot(joined.room));
    });
    socket.on("media", (input, ack) => {
      if (!joined) return;
      try {
        rooms.media(joined.room, validateMedia(input));
        broadcast(joined.room);
        ack?.({ ok: true });
      } catch (error) {
        if (typeof ack === "function") ack({ error: error.message });
      }
    });
    socket.on("status", (input) => {
      if (!joined || !input || typeof input !== "object") return;
      rooms.status(joined.room, joined.member, input);
      broadcast(joined.room);
    });
    socket.on("control", (input) => {
      if (!joined || !["play", "pause", "seek"].includes(input?.action)) return;
      if (input.revision !== joined.room.revision) return;
      try {
        rooms.control(joined.room, input.action, input.position);
        broadcast(joined.room);
      } catch {
        /* Invalid commands cannot change the timeline. */
      }
    });
    socket.on("chat", (text) => {
      if (!joined || typeof text !== "string" || !text.trim()) return;
      io.to(joined.room.id).emit("chat", {
        id: socket.id + Date.now(),
        name: joined.member.name,
        memberId: joined.member.id,
        text: text.trim().slice(0, 500),
        time: Date.now(),
      });
    });
    socket.on("disconnect", () => {
      if (joined) {
        rooms.disconnect(joined.room, joined.member);
        broadcast(joined.room);
      }
    });
  });
  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.use(
    express.static(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist"),
    ),
  );
  app.get("*", (_req, res) =>
    res.sendFile(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../dist/index.html",
      ),
    ),
  );
  const prune = setInterval(() => rooms.prune(), 60_000).unref();
  server.on("close", () => clearInterval(prune));
  return { server, io, rooms };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { server } = createApp();
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, "0.0.0.0", () =>
    console.log(`Same scene listening on ${port}`),
  );
}
