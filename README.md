# Same scene

A private cinema for two. Share a room link, load a direct video URL or the same local movie, and watch together.

## Run

Node.js 20 or newer:

```sh
npm ci && npm run build && npm start
```

Open `http://localhost:3000` in Firefox and Chrome (separate browser profiles work too). Enter your name, create a room, copy the invitation link, and join from the other browser. Try the built-in **Big Buck Bunny** sample, or paste an HTTPS MP4/WebM/on-demand HLS URL. Click **Ready to watch** in each browser, then **Play together**. Both viewers can pause and seek. Volume and fullscreen are local.

For development, run `npm start` and `npm run dev` in separate terminals; Vite forwards the real-time connection to port 3000. Run `npm test` for room-state and two-client network tests. The project has no pre-commit hooks.

## Video sources

- Videos load directly from the source in each viewer's browser. There is no video upload, server-side fetching, video proxy, torrent client, or streaming-site integration.
- Local files never leave the device. Each viewer selects the same cut; every file selection resets the timeline and both viewers' readiness. Click Ready only after both have selected their files. Duration mismatches greater than two seconds block playback; equal duration alone cannot verify identical content.
- Use videos you have permission to watch. HTTPS is required for shared URLs. Webpage URLs, DRM content, and live HLS are not supported. On-demand HLS requires CORS on the playlist, segments, and any keys.
- H.264/AAC MP4 is the most portable option for Firefox and Chrome on Mac. Codec support depends on the OS/browser. HLS uses hls.js where supported, with native playback as fallback.
- Signed URLs are shared with the other person in the room. Do not paste URLs containing credentials or secrets. Third-party hosts see the viewers' IP addresses.

## Synchronization

The Node server owns the timeline. Play and seek commands use a shared server timestamp with a 450 ms start window. Clients estimate clock offset from their lowest round-trip sample and correct drift over one second by seeking. Smaller timing differences are tolerated at native 1× speed rather than changing playback rate. Both viewers must be connected, have loaded matching-duration media, and explicitly enable playback.

When either browser reports buffering, seeking, playback denial, or a disconnect, the server freezes the shared timeline. Once both are ready, it resumes automatically if play was requested. Pausing during a buffering wait cancels that pending resume. A dropped control connection also pauses locally immediately; the other viewer pauses when the server detects the disconnect (up to approximately 12 seconds for a silent network failure).

This is best-effort synchronization, not a frame-lock guarantee. Network delay, background-tab throttling, OS sleep, source failures, and browser autoplay rules affect timing. Playback cannot advance while a known viewer is unready. A sudden stall still takes one network round trip to reach the other browser.

## Deployment

`PORT=3000 npm start` serves the production build and Socket.IO from one origin. Put it behind HTTPS with WebSocket upgrade support; Socket.IO can also fall back to HTTP long polling. Run **one Node process**: rooms are in memory and are not shared across instances. A restart expires rooms. Unoccupied rooms expire after two hours. Disconnected seats are held for one minute, then can be reused. Chat is transient and not persisted.

The invitation URL is the room's access capability. Do not share it publicly. The server limits rooms to two seats, caps message sizes, and rate-limits socket events. Room identifiers and reconnect tokens are generated using Node's established crypto library. There are no accounts, discovery endpoints, or persistent user data.

A Devin App deployment requires the App's sharing permissions and depends on its managing session remaining unarchived. For access outside a Workspace, deploy the same build to a public Node host (the included Dockerfile and Render blueprint are ready for that).

## Browser verification

Automated state/network tests exercise synchronized play, pause, seek, shared buffering, mismatch protection, disconnect/reconnect, capacity, and media validation. Native macOS Firefox/Chrome testing and truly independent-network testing must be performed separately; Linux browser results do not establish macOS compatibility.
