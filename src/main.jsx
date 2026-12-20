import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button, Input, TooltipProvider, setTheme } from "@devin/ds-kit";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Clapperboard,
  Copy,
  FileVideo,
  Film,
  Heart,
  Link,
  LoaderCircle,
  Maximize,
  MessageCircle,
  Minimize,
  Pause,
  Play,
  Send,
  ShieldCheck,
  SkipBack,
  Users,
  Volume2,
  VolumeX,
  Wifi,
} from "lucide-react";
import { io } from "socket.io-client";
import Hls from "hls.js";
import {
  syncPlayback,
  reportBuffering,
  pausePlayback,
  playbackStatus,
} from "./playback.js";
import { createRoomLiveness, ROOM_ACK_TIMEOUT_MS } from "./room-liveness.js";
import {
  getPlayerSurfaceProps,
  setPlayerVolume,
  togglePlayerFullscreen,
} from "./player-controls.js";
import { createServerClock } from "./server-clock.js";
import "@devin/ds-kit/styles.css";
import "./style.css";

setTheme("dark");
const DEMO =
  "https://media.w3.org/2010/05/bunny/trailer.mp4?same-scene-browser-qa=1";
const socket = io({ autoConnect: false });
const CONNECTION_ERROR = "Connection interrupted. Reconnecting…";
const clock = createServerClock();
const formatTime = (seconds) => {
  if (!Number.isFinite(seconds)) return "0:00";
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
function App() {
  const initialRoom = useRef(new URLSearchParams(location.search).get("room"));
  const [name, setName] = useState(sessionStorage.getItem("watch-name") || "");
  const [state, setState] = useState(null),
    stateRef = useRef(null);
  const [memberId, setMemberId] = useState(null),
    memberRef = useRef(null);
  const [connected, setConnected] = useState(false),
    [joining, setJoining] = useState(false);
  const joinedRef = useRef(false);
  const [error, setError] = useState(""),
    [mediaError, setMediaError] = useState("");
  const [url, setUrl] = useState(""),
    [localFile, setLocalFile] = useState(null);
  const [unlocked, setUnlocked] = useState(false),
    unlockedRef = useRef(false);
  const [metadata, setMetadata] = useState(false),
    [time, setTime] = useState(0);
  const [muted, setMuted] = useState(false),
    [volume, setVolume] = useState(1),
    [fullscreen, setFullscreen] = useState(false),
    [latency, setLatency] = useState(null);
  const [copied, setCopied] = useState(false),
    [chat, setChat] = useState([]),
    [message, setMessage] = useState("");
  const videoRef = useRef(null),
    stageRef = useRef(null),
    fileRef = useRef(null),
    chatEnd = useRef(null);
  const statusRef = useRef(""),
    mediaRevisionRef = useRef(null),
    preparing = useRef(false);
  const joinName = useRef("");
  const playbackTick = useRef(() => {}),
    bufferingTimer = useRef(null);
  const livenessRef = useRef(null);
  const liveness = (livenessRef.current ??= createRoomLiveness());

  function hasFreshRoom() {
    return joinedRef.current && socket.connected && liveness.isFresh();
  }

  function applyState(next) {
    stateRef.current = next;
    playbackTick.current();
    setState(next);
    initialRoom.current = next.id;
    history.replaceState(null, "", `?room=${encodeURIComponent(next.id)}`);
  }
  function reportStatus(changes = {}) {
    const current = stateRef.current,
      video = videoRef.current;
    if (!current || !hasFreshRoom() || !video) return;
    const info = playbackStatus(
      video,
      current.revision,
      mediaRevisionRef.current,
      unlockedRef.current,
      changes,
    );
    if (!info) return;
    const key = JSON.stringify(info);
    if (key !== statusRef.current) {
      statusRef.current = key;
      socket.emit("status", info);
    }
  }
  function settled() {
    clearTimeout(bufferingTimer.current);
    bufferingTimer.current = null;
    reportStatus();
  }
  function waiting() {
    const video = videoRef.current;
    if (!video || !unlockedRef.current) return;
    clearTimeout(bufferingTimer.current);
    bufferingTimer.current = reportBuffering(video, () => {
      bufferingTimer.current = null;
      reportStatus({ ready: true, buffering: true });
    });
  }
  useEffect(() => {
    function sampleClock() {
      if (!socket.connected) return;
      const finish = clock.startSample();
      socket.timeout(3000).emit("clock", (err, serverTime) => {
        if (err) return;
        const rtt = finish(serverTime);
        if (rtt !== null) setLatency(rtt);
      });
    }
    function revalidateClock() {
      clock.invalidate();
      sampleClock();
    }
    function onVisibilityChange() {
      if (document.visibilityState === "visible") revalidateClock();
    }
    function join() {
      joinedRef.current = false;
      liveness.invalidate();
      const acknowledge = liveness.startAcknowledgment();
      statusRef.current = "";
      revalidateClock();
      socket.emit(
        "join",
        {
          room: initialRoom.current,
          name: joinName.current,
          token: sessionStorage.getItem(`seat:${initialRoom.current}`),
        },
        (result) => {
          setJoining(false);
          if (result.error) {
            setError(result.error);
            socket.disconnect();
            return;
          }
          sessionStorage.setItem(`seat:${result.state.id}`, result.token);
          memberRef.current = result.memberId;
          setMemberId(result.memberId);
          if (acknowledge() || !stateRef.current) applyState(result.state);
          joinedRef.current = true;
          setConnected(true);
          setError((previous) =>
            previous === CONNECTION_ERROR ? "" : previous,
          );
          reportStatus();
        },
      );
    }
    function disconnect() {
      joinedRef.current = false;
      liveness.invalidate();
      clock.invalidate();
      setConnected(false);
      videoRef.current?.pause();
      statusRef.current = "";
    }
    socket.on("connect", join);
    socket.on("disconnect", disconnect);
    socket.on("state", (next) => {
      if (hasFreshRoom()) applyState(next);
    });
    socket.on("chat", (msg) =>
      setChat((previous) => [...previous.slice(-99), msg]),
    );
    socket.on("connect_error", () => {
      setError(CONNECTION_ERROR);
      setJoining(false);
    });
    document.addEventListener("visibilitychange", onVisibilityChange);
    const timer = setInterval(sampleClock, 2000);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      liveness.invalidate();
      clock.invalidate();
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, []);

  const source =
    state?.media?.type === "url" ? state.media.url : localFile?.url;
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    clearTimeout(bufferingTimer.current);
    bufferingTimer.current = null;
    setMetadata(false);
    setMediaError("");
    setUnlocked(false);
    unlockedRef.current = false;
    statusRef.current = "";
    let hls;
    if (source) {
      mediaRevisionRef.current = state?.revision;
      if (/\.m3u8(?:[?#]|$)/i.test(source) && Hls.isSupported()) {
        hls = new Hls({ enableWorker: true });
        hls.loadSource(source);
        hls.attachMedia(video);
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal) {
            setMediaError(
              "Could not load this HLS stream. Use an unencrypted, on-demand playlist with CORS enabled.",
            );
            reportStatus({ ready: false, buffering: false });
          }
        });
      } else {
        video.src = source;
        video.load();
      }
    } else {
      video.removeAttribute("src");
      video.load();
    }
    return () => {
      mediaRevisionRef.current = null;
      hls?.destroy();
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [source, state?.revision]);
  useEffect(
    () => () => {
      if (localFile?.url) URL.revokeObjectURL(localFile.url);
    },
    [localFile],
  );

  useEffect(() => {
    const requestSnapshot = (reply) =>
      socket.timeout(ROOM_ACK_TIMEOUT_MS).emit("snapshot", null, reply);
    const acceptSnapshot = (next) => {
      applyState(next);
      reportStatus();
    };
    let startTimer;
    const tick = () => {
      clearTimeout(startTimer);
      const fresh =
        joinedRef.current &&
        socket.connected &&
        liveness.tick(requestSnapshot, acceptSnapshot);
      const video = videoRef.current,
        current = stateRef.current;
      if (!video || !current) return;
      if (!fresh) {
        pausePlayback(video, current.position, false);
        setTime(video.currentTime || 0);
        return;
      }
      if (preparing.current) return;
      const delay = syncPlayback(
        video,
        current,
        clock.serverNow(),
        unlockedRef.current,
        () => {
          if (!hasFreshRoom()) return;
          unlockedRef.current = false;
          setUnlocked(false);
          setMediaError(
            "Your browser needs a click. Select “Ready to watch” to enable playback.",
          );
          reportStatus({ ready: false, buffering: false });
        },
      );
      if (delay !== null) startTimer = setTimeout(tick, Math.max(1, delay));
      setTime(video.currentTime || 0);
    };
    playbackTick.current = tick;
    const interval = setInterval(tick, 100);
    return () => {
      clearInterval(interval);
      clearTimeout(startTimer);
      clearTimeout(bufferingTimer.current);
      playbackTick.current = () => {};
    };
  }, []);
  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chat]);
  useEffect(() => {
    const updateFullscreen = () => {
      const stage = stageRef.current;
      setFullscreen(!!stage && document.fullscreenElement === stage);
    };
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () =>
      document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);

  function enter(event) {
    event.preventDefault();
    if (!name.trim()) return;
    setJoining(true);
    setError("");
    joinName.current = name.trim();
    sessionStorage.setItem("watch-name", name.trim());
    socket.connect();
  }
  function chooseMedia(media) {
    if (!hasFreshRoom()) return;
    setError("");
    socket.timeout(5000).emit("media", media, (err, result) => {
      if (err) setError("Could not reach the room. Try again.");
      else if (result.error) setError(result.error);
    });
  }
  function selectFile(event) {
    if (!hasFreshRoom()) {
      event.target.value = "";
      return;
    }
    const file = event.target.files?.[0];
    if (!file) return;
    setLocalFile({ url: URL.createObjectURL(file), name: file.name });
    // A file selection starts a new screening, including when replacing a local movie.
    // The second viewer's selection also resets readiness so both confirm the final pair.
    chooseMedia({ type: "local" });
    event.target.value = "";
  }
  async function ready() {
    const video = videoRef.current;
    if (!video || !metadata || !hasFreshRoom()) return;
    preparing.current = true;
    setMediaError("");
    try {
      await video.play();
      video.pause();
      unlockedRef.current = true;
      setUnlocked(true);
      reportStatus({ ready: true, buffering: false });
    } catch {
      setMediaError(
        "This browser could not play the video. Try an H.264/AAC MP4 or a WebM file.",
      );
    } finally {
      preparing.current = false;
    }
  }
  function control(action, position) {
    if (!connected || !hasFreshRoom()) return;
    socket.emit("control", { action, position, revision: state.revision });
  }
  async function invite() {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError(`Copy this room link from your address bar: ${location.href}`);
    }
  }
  const me = state?.members.find((m) => m.id === memberId);
  const partner = state?.members.find((m) => m.id !== memberId);
  // The partner's file selection resets the shared media revision. Do not ask
  // for readiness until both copies have loaded, only to clear that click.
  const waitingForCopy = state?.media?.type === "local" && !partner?.duration;
  const playQueued = state?.desired && !state.playing;
  const canControl = connected && !!state?.media && unlocked;
  const currentTitle =
    state?.media?.type === "local"
      ? localFile?.name || "Load your copy of the movie"
      : state?.media?.title;
  const status = !connected
    ? "Reconnecting — playback paused"
    : (playQueued ? `Play queued — ${state.gate}` : state?.gate) ||
      (state?.playing ? "Watching in sync" : "Ready when you are");

  return (
    <TooltipProvider>
      <div className="app-shell">
        <header className="topbar">
          <a className="wordmark" href="/" aria-label="Same scene home">
            <span className="brand-icon">
              <Play size={18} fill="currentColor" />
              <Play size={18} fill="currentColor" />
            </span>
            same scene<span className="wordmark-dot">.</span>
          </a>
          <span className="header-note">Different places. Same moment.</span>
          <div className="top-right">
            <span className="seat-label">
              <Users size={14} /> A cinema for two
            </span>
            <a
              className="changes"
              href="https://app.devin.ai/sessions/2a4493306a8a4ceb968cdf6fed7998ab"
              target="_blank"
              rel="noreferrer"
            >
              Request changes <ArrowRight size={13} />
            </a>
          </div>
        </header>
        {!state ? (
          <main className={`landing${initialRoom.current ? " invited" : ""}`}>
            <section className="landing-copy">
              <p className="eyebrow">
                <span />
                {initialRoom.current
                  ? "YOUR INVITATION"
                  : "MOVIE NIGHT, NO DISTANCE"}
              </p>
              <h1>
                {initialRoom.current ? (
                  <>
                    Your seat
                    <br />
                    <em>is saved.</em>
                  </>
                ) : (
                  <>
                    Your place.
                    <br />
                    Their place.
                    <br />
                    <em>Same scene.</em>
                  </>
                )}
              </h1>
              <p className="intro">
                {initialRoom.current ? (
                  "Join your person’s movie night. Pick a name to take your seat."
                ) : (
                  <>
                    For the nights you can’t share a couch.
                    <br />
                    Press play together. Stay in the moment.
                  </>
                )}
              </p>
              <form className="entry-form" onSubmit={enter}>
                <label htmlFor="name">What should we call you?</label>
                <div>
                  <Input
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    maxLength={30}
                    required
                    autoComplete="given-name"
                  />
                  <Button type="submit" disabled={joining || !name.trim()}>
                    {joining ? (
                      <LoaderCircle className="spin" size={17} />
                    ) : (
                      <>
                        {initialRoom.current
                          ? "Join movie night"
                          : "Start movie night"}
                        <ArrowRight size={17} />
                      </>
                    )}
                  </Button>
                </div>
              </form>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <p className="fine-print">
                <ShieldCheck size={14} /> No account. No uploads. Just the two
                of you.
              </p>
            </section>
            <section
              className="cinema-art"
              aria-label="Two seats, one shared movie"
            >
              <div className="art-top">
                <span>TONIGHT’S PLAN</span>
                <Heart size={16} />
              </div>
              <div className="art-screen">
                <div className="moon" />
                <div className="hill hill-one" />
                <div className="hill hill-two" />
                <span className="screen-caption">
                  a little closer, from anywhere.
                </span>
              </div>
              <div className="chairs">
                <div className="chair">
                  <div />
                  <span>YOU</span>
                </div>
                <span className="chair-plus">+</span>
                <div className="chair second">
                  <div />
                  <span>YOUR PERSON</span>
                </div>
              </div>
              <div className="art-bottom">
                <span>
                  <span className="live-dot" /> TWO SEATS. ONE TIMELINE.
                </span>
                <span>EST. TONIGHT</span>
              </div>
            </section>
            <section className="how-it-works">
              <div>
                <span>01</span>
                <p>
                  <strong>Make it a date</strong>Create a room. Send them the
                  link.
                </p>
              </div>
              <div>
                <span>02</span>
                <p>
                  <strong>Bring your movie</strong>A direct video URL or a file
                  you both have.
                </p>
              </div>
              <div>
                <span>03</span>
                <p>
                  <strong>Stay together</strong>Play, pause, and even buffer as
                  one.
                </p>
              </div>
            </section>
          </main>
        ) : (
          <main className="room">
            <div className="room-heading">
              <div>
                <p className="eyebrow">YOUR PRIVATE SCREENING</p>
                <h1>
                  Movie night<span>.</span>
                </h1>
              </div>
              <Button variant="secondary" onClick={invite}>
                {copied ? <Check size={16} /> : <Copy size={16} />}{" "}
                {copied ? "Link copied" : "Invite your person"}
              </Button>
            </div>
            {error && (
              <div className="error error-banner" role="alert">
                {error}
                <button onClick={() => setError("")} aria-label="Dismiss error">
                  ×
                </button>
              </div>
            )}
            <div className="room-grid">
              <section className="watch-column">
                <div
                  className="player"
                  ref={stageRef}
                  role="region"
                  aria-label="Movie player"
                  {...getPlayerSurfaceProps({
                    canControl,
                    desired: state.desired,
                    time,
                    duration: state.duration,
                    control,
                  })}
                >
                  <video
                    ref={videoRef}
                    playsInline
                    preload="auto"
                    muted={muted}
                    onLoadedMetadata={() => {
                      setMetadata(true);
                      reportStatus();
                    }}
                    onCanPlay={settled}
                    onWaiting={waiting}
                    onSeeking={waiting}
                    onSeeked={settled}
                    onEnded={() => control("pause")}
                    onError={() => {
                      if (source) {
                        setMediaError(
                          "This video could not be loaded. Check that the URL points directly to an HTTPS video, or try an H.264/AAC MP4. HLS sources must allow CORS.",
                        );
                        reportStatus({ ready: false, buffering: false });
                      }
                    }}
                    aria-label="Shared movie"
                  />
                  {!source && (
                    <div
                      className={`player-empty${state.media?.type === "local" ? " needs-copy" : ""}`}
                    >
                      <div className="film-icon">
                        <Clapperboard size={35} />
                      </div>
                      <h2>
                        {state.media?.type === "local"
                          ? "Bring your copy."
                          : "The best seat is next to you."}
                      </h2>
                      <p>
                        {state.media?.type === "local"
                          ? "Choose the same movie file on your device."
                          : "Add a movie below. We’ll take care of the timing."}
                      </p>
                      {state.media?.type === "local" ? (
                        <Button
                          onClick={() => fileRef.current?.click()}
                          disabled={!connected}
                        >
                          <FileVideo size={17} />
                          Choose your copy
                        </Button>
                      ) : (
                        <span>YOUR MOVIE GOES HERE</span>
                      )}
                    </div>
                  )}
                  {source && !unlocked && (
                    <div className="ready-overlay">
                      <Button
                        onClick={ready}
                        disabled={!metadata || waitingForCopy || !connected}
                      >
                        {metadata && !waitingForCopy ? (
                          <Play size={17} />
                        ) : (
                          <LoaderCircle className="spin" size={17} />
                        )}{" "}
                        {!metadata
                          ? "Loading your video…"
                          : waitingForCopy
                            ? "Waiting for their copy…"
                            : "Ready to watch"}
                      </Button>
                      <p>
                        {!metadata
                          ? "Getting your video ready on this device."
                          : waitingForCopy
                            ? "Your copy is loaded. Once they choose theirs, you can both get ready."
                            : playQueued
                              ? "Play is queued. Your click starts the movie for both of you."
                              : state.media?.type === "local"
                                ? "Both copies loaded. Each click Ready, then press Play together."
                                : "This link loads for both of you. Each click Ready, then press Play together."}
                      </p>
                    </div>
                  )}
                  {source && unlocked && state.gate && (
                    <div className="waiting-pill">
                      <LoaderCircle size={14} className="spin" />
                      <span>
                        {playQueued ? "Play queued" : state.gate}
                        {playQueued && (
                          <small>
                            The movie starts when both of you are ready.
                          </small>
                        )}
                      </span>
                      {playQueued && (
                        <button
                          className="cancel-queue"
                          onClick={() => control("pause")}
                        >
                          Cancel queued play
                        </button>
                      )}
                    </div>
                  )}
                  <div className="player-controls">
                    <button
                      className="icon-control main-play"
                      aria-label={
                        playQueued
                          ? "Cancel queued play"
                          : state.desired
                            ? "Pause together"
                            : "Play together"
                      }
                      title={
                        playQueued
                          ? "Cancel queued play"
                          : state.desired
                            ? "Pause together"
                            : "Play together"
                      }
                      disabled={!canControl}
                      onClick={() => control(state.desired ? "pause" : "play")}
                    >
                      {state.desired ? (
                        <Pause size={20} fill="currentColor" />
                      ) : (
                        <Play size={20} fill="currentColor" />
                      )}
                    </button>
                    <button
                      className="icon-control"
                      aria-label="Back 10 seconds together"
                      disabled={!canControl}
                      onClick={() => control("seek", Math.max(0, time - 10))}
                    >
                      <SkipBack size={17} />
                    </button>
                    <span className="time">{formatTime(time)}</span>
                    <input
                      type="range"
                      aria-label="Seek together"
                      min="0"
                      max={state.duration || 1}
                      step="0.1"
                      value={Math.min(time, state.duration || 0)}
                      disabled={!canControl || !state.duration}
                      onChange={(e) => {
                        const position = Number(e.target.value);
                        // Keep the controlled range at the user's choice while
                        // the server round trip is pending. Otherwise React can
                        // restore/round the old time between input and change,
                        // sending a second seek that undoes the first one.
                        setTime(position);
                        control("seek", position);
                      }}
                    />
                    <span className="time duration">
                      {formatTime(state.duration)}
                    </span>
                    <button
                      className="icon-control"
                      aria-label={muted ? "Unmute locally" : "Mute locally"}
                      onClick={() => setMuted(!muted)}
                    >
                      {muted ? <VolumeX size={19} /> : <Volume2 size={19} />}
                    </button>
                    <input
                      className="volume"
                      type="range"
                      aria-label="Volume locally"
                      min="0"
                      max="1"
                      step="0.01"
                      value={muted ? 0 : volume}
                      onChange={(event) => {
                        const video = videoRef.current;
                        setPlayerVolume(video, Number(event.target.value));
                        setVolume(video.volume);
                        setMuted(video.muted);
                      }}
                    />
                    <button
                      className="icon-control"
                      aria-label={
                        fullscreen ? "Exit fullscreen" : "Enter fullscreen"
                      }
                      onClick={() =>
                        togglePlayerFullscreen(stageRef.current).catch(() =>
                          setError("Could not change fullscreen mode."),
                        )
                      }
                    >
                      {fullscreen ? (
                        <Minimize size={18} />
                      ) : (
                        <Maximize size={18} />
                      )}
                    </button>
                  </div>
                </div>
                <div className="playback-state" role="status">
                  <span
                    className={
                      state.playing ? "status-light active" : "status-light"
                    }
                  />
                  <span>{status}</span>
                  <span className="latency">
                    <Wifi size={13} />
                    {latency === null
                      ? "Connecting"
                      : `${Math.round(latency)} ms round trip`}
                  </span>
                </div>
                {mediaError && (
                  <div className="error error-banner" role="alert">
                    {mediaError}
                  </div>
                )}
                <section className="source-panel">
                  <div className="section-heading">
                    <div>
                      <Film size={17} />
                      <h2>
                        {state.media
                          ? "On the screen"
                          : "What are we watching?"}
                      </h2>
                    </div>
                    <span>MP4 · WEBM · HLS</span>
                  </div>
                  {currentTitle && (
                    <p className="movie-title" title={currentTitle}>
                      {currentTitle}
                    </p>
                  )}
                  <form
                    className="url-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      chooseMedia({ type: "url", url: url.trim() });
                    }}
                  >
                    <label className="sr-only" htmlFor="video-url">
                      Direct video URL
                    </label>
                    <div className="url-input">
                      <Link size={16} />
                      <Input
                        id="video-url"
                        type="url"
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                        placeholder="Paste a direct video URL…"
                        required
                      />
                    </div>
                    <Button
                      variant="secondary"
                      type="submit"
                      disabled={!connected || !url.trim()}
                    >
                      Load video
                      <ArrowRight size={15} />
                    </Button>
                  </form>
                  <div className="source-bottom">
                    <button
                      className="text-button"
                      onClick={() => fileRef.current?.click()}
                      disabled={!connected}
                    >
                      <FileVideo size={15} />
                      {state.media?.type === "local"
                        ? "Choose your local copy"
                        : "Or choose a local file"}
                    </button>
                    <button
                      className="text-button demo-link"
                      disabled={!connected}
                      onClick={() => {
                        setUrl(DEMO);
                        chooseMedia({ type: "url", url: DEMO });
                      }}
                    >
                      Try Big Buck Bunny
                      <ChevronRight size={14} />
                    </button>
                  </div>
                  <input
                    className="sr-only"
                    type="file"
                    accept="video/*,.mkv"
                    ref={fileRef}
                    onChange={selectFile}
                  />
                  <p className="source-note">
                    {state.media?.type === "local"
                      ? "Both choose the same cut before clicking Ready. Replacing either copy resets readiness and the timeline. Files stay on your devices."
                      : "Load a link once for both viewers. Use a direct video URL, not a webpage. No DRM; on-demand HLS needs CORS."}
                  </p>
                </section>
                <p className="together-note">
                  <ShieldCheck size={15} />
                  <span>
                    If one of you buffers, the movie waits. Nobody misses a
                    moment.
                  </span>
                </p>
              </section>
              <aside className="party-column">
                <section className="people-panel">
                  <div className="section-heading">
                    <h2>The two of you</h2>
                    <span>
                      {state.members.filter((m) => m.connected).length} / 2
                    </span>
                  </div>
                  <Person member={me} self />
                  {partner ? (
                    <Person member={partner} />
                  ) : (
                    <div className="person">
                      <div className="avatar empty">
                        <Users size={18} />
                      </div>
                      <div>
                        <strong>Saving them a seat</strong>
                        <small>Send your room link to join</small>
                      </div>
                    </div>
                  )}
                  <div className="sync-note">
                    <span className="live-dot" /> Shared controls. Always
                    together.
                  </div>
                </section>
                <section className="chat-panel">
                  <div className="section-heading">
                    <h2>
                      <MessageCircle size={16} /> The quiet corner
                    </h2>
                    <span>JUST YOU TWO</span>
                  </div>
                  <div className="chat-messages" aria-live="polite">
                    {!chat.length && (
                      <div className="chat-empty">
                        <Heart size={22} />
                        <p>
                          A little commentary.
                          <br />A lot of “did you see that?”
                        </p>
                        <span>Messages are only kept while you’re here.</span>
                      </div>
                    )}
                    {chat.map((msg) => (
                      <div
                        className={`chat-message ${msg.memberId === memberId ? "mine" : ""}`}
                        key={msg.id}
                      >
                        <strong>
                          {msg.memberId === memberId ? "You" : msg.name}
                        </strong>
                        <p>{msg.text}</p>
                      </div>
                    ))}
                    <div ref={chatEnd} />
                  </div>
                  <form
                    className="chat-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (message.trim()) {
                        socket.emit("chat", message);
                        setMessage("");
                      }
                    }}
                  >
                    <label className="sr-only" htmlFor="message">
                      Message your person
                    </label>
                    <Input
                      id="message"
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      maxLength={500}
                      placeholder="Say something…"
                    />
                    <button
                      type="submit"
                      disabled={!connected || !message.trim()}
                      aria-label="Send message"
                    >
                      <Send size={17} />
                    </button>
                  </form>
                </section>
              </aside>
            </div>
          </main>
        )}
        <footer>
          <span>Made for the moments between the miles.</span>
          <span>
            <Heart size={12} /> Better together.
          </span>
        </footer>
      </div>
    </TooltipProvider>
  );
}
function Person({ member, self }) {
  if (!member) return null;
  return (
    <div className="person">
      <div className={`avatar ${self ? "" : "partner"}`}>
        {member.name[0]?.toUpperCase()}
      </div>
      <div>
        <strong>
          {member.name}
          {self && <span> (you)</span>}
        </strong>
        <small>
          <i
            className={
              member.connected && member.ready && !member.buffering
                ? "ready-dot"
                : ""
            }
          />
          {!member.connected
            ? "Disconnected — holding your seat"
            : member.buffering
              ? "Buffering"
              : member.ready
                ? "Ready to watch"
                : "Getting comfortable"}
        </small>
      </div>
      {member.ready && member.connected && !member.buffering && (
        <Check className="person-check" size={16} />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
