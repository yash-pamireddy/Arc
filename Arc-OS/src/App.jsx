import { useEffect, useRef, useState } from "react";
import { supabase, ROOM_CODE } from "./supabase";
import "./App.css";

function generateRoomCode() {
  return "arc-" + Math.random().toString(36).slice(2, 8);
}

export default function App() {
  // Auth state
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState("login"); // "login" | "signup"
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");

  // Room state (saved on device so you don't re-enter every time)
  const [activeRoom, setActiveRoom] = useState(
    () => localStorage.getItem("arc_room") || ""
  );
  const [roomInput, setRoomInput] = useState(ROOM_CODE || "arc-karl-42");

  // OS state
  const [tab, setTab] = useState("home");
  const [online, setOnline] = useState(false);
  const [telemetry, setTelemetry] = useState({
    time: "--:--",
    date: "Connecting to Arc Host…",
    hostname: "Arc",
    ramPct: 0,
    gpu: { name: "Detecting GPU…", util: 0, memUsed: 0, memTotal: 1, temp: 0 },
  });

  const [cmd, setCmd] = useState("");
  const [termOut, setTermOut] = useState(
    "Arc OS Sandboxed Shell (/)\nConnected via Supabase Realtime."
  );
  const [path, setPath] = useState("/");
  const [parentPath, setParentPath] = useState("/");
  const [files, setFiles] = useState([]);
  const [pcText, setPcText] = useState("");

  const channelRef = useRef(null);

  // 1. Track Supabase Auth session
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setAuthLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  // 2. Connect to the active room only after login + room selection
  useEffect(() => {
    if (!session || !activeRoom) return;

    setOnline(false);
    const channel = supabase.channel(activeRoom, {
      config: { private: false, broadcast: { self: false } },
    });

    channel.on("broadcast", { event: "res" }, ({ payload }) => {
      if (!payload) return;
      if (payload.type === "telemetry") {
        setOnline(true);
        setTelemetry(payload);
      }
      if (payload.type === "term_result") setTermOut(payload.output);
      if (payload.type === "files_result") {
        setPath(payload.path);
        setParentPath(payload.parent);
        setFiles(payload.items || []);
      }
    });

    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        channelRef.current = channel;
      }
    });

    return () => {
      channelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [session, activeRoom]);

  // Auth handlers
  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthError("");
    const fn =
      authMode === "login"
        ? supabase.auth.signInWithPassword({ email, password })
        : supabase.auth.signUp({ email, password });

    const { error } = await fn;
    if (error) {
      setAuthError(error.message);
    } else if (authMode === "signup") {
      setAuthError("Account created. Check your email if confirmation is enabled.");
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    setActiveRoom("");
    localStorage.removeItem("arc_room");
  };

  // Room handlers
  const enterRoom = (code) => {
    const clean = code.trim().toLowerCase();
    if (!clean) return;
    localStorage.setItem("arc_room", clean);
    setActiveRoom(clean);
    setTab("home");
  };

  const leaveRoom = () => {
    setActiveRoom("");
    setOnline(false);
    localStorage.removeItem("arc_room");
  };

  const send = (payload) => {
    channelRef.current?.send({ type: "broadcast", event: "cmd", payload });
  };

  const openFiles = (target = "/") => {
    setTab("files");
    send({ type: "list_files", path: target });
  };

  const runCmd = () => {
    if (!cmd.trim()) return;
    setTermOut(`$ ${cmd}\nRunning on host…`);
    send({ type: "term_exec", cmd });
    setCmd("");
  };

  const vramPct = telemetry.gpu.memTotal
    ? Math.round((telemetry.gpu.memUsed / telemetry.gpu.memTotal) * 100)
    : 0;

  if (authLoading) {
    return (
      <div className="arc-shell center-screen">
        <img src="/arc.svg" alt="Arc" width="48" height="48" />
        <div className="sub">Loading Arc…</div>
      </div>
    );
  }

  // SCREEN 1: Login / Sign Up
  if (!session) {
    return (
      <div className="arc-shell center-screen">
        <form className="auth-card" onSubmit={handleAuth}>
          <div className="auth-brand">
            <img src="/arc.svg" alt="Arc" width="36" height="36" />
            <h1>Arc</h1>
            <p className="sub">Sign in to connect your devices</p>
          </div>

          <input
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          {authError && <div className="auth-error">{authError}</div>}

          <button type="submit" className="primary full-btn">
            {authMode === "login" ? "Sign In" : "Create Account"}
          </button>

          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setAuthError("");
              setAuthMode(authMode === "login" ? "signup" : "login");
            }}
          >
            {authMode === "login"
              ? "Need an account? Sign Up"
              : "Already have an account? Sign In"}
          </button>
        </form>
      </div>
    );
  }

  // SCREEN 2: Create or Join Room
  if (!activeRoom) {
    return (
      <div className="arc-shell center-screen">
        <div className="auth-card">
          <div className="auth-brand">
            <img src="/arc.svg" alt="Arc" width="36" height="36" />
            <h1>Select Room</h1>
            <p className="sub">Signed in as {session.user.email}</p>
          </div>

          <div className="row">
            <input
              value={roomInput}
              onChange={(e) => setRoomInput(e.target.value)}
              placeholder="e.g. arc-karl-42"
            />
            <button className="primary" onClick={() => enterRoom(roomInput)}>
              Join
            </button>
          </div>

          <button
            type="button"
            className="ctrl-btn full-btn"
            onClick={() => enterRoom(generateRoomCode())}
          >
            + Create New Room
          </button>

          <button type="button" className="link-btn" onClick={handleLogout}>
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // SCREEN 3: Main Arc OS Dashboard
  return (
    <div className="arc-shell">
      <header className="status-bar">
        <span className="brand-pill">
          <img src="/arc.svg" alt="Arc" width="18" height="18" />
          {telemetry.time.slice(0, 5)} • {telemetry.hostname}
        </span>
        <div className="status-actions">
          <span className={`pill ${online ? "live" : ""}`}>
            {online ? `RAM ${telemetry.ramPct}%` : "WAITING"}
          </span>
          <button className="mini-btn" onClick={leaveRoom}>
            Rooms
          </button>
        </div>
      </header>

      <main className="viewport">
        {tab === "home" && (
          <section className="screen">
            <div className="hero">
              <div className="clock">{telemetry.time.slice(0, 5)}</div>
              <div className="sub">{telemetry.date}</div>
            </div>

            <div className="widget-grid">
              <div className="widget" onClick={() => setTab("gpu")}>
                <span className="w-label">RTX GPU</span>
                <span className="w-val">{telemetry.gpu.util}%</span>
                <span className="w-sub">{telemetry.gpu.temp}°C</span>
                <div className="bar">
                  <div className="fill" style={{ width: `${telemetry.gpu.util}%` }} />
                </div>
              </div>
              <div className="widget" onClick={() => setTab("gpu")}>
                <span className="w-label">HOST RAM</span>
                <span className="w-val">{telemetry.ramPct}%</span>
                <span className="w-sub">Room: {activeRoom}</span>
                <div className="bar">
                  <div className="fill" style={{ width: `${telemetry.ramPct}%` }} />
                </div>
              </div>
            </div>

            <div className="app-grid">
              <button className="app-icon shell" onClick={() => setTab("shell")}>
                <span>&gt;_</span>Shell
              </button>
              <button className="app-icon files" onClick={() => openFiles("/")}>
                <span>📁</span>Files
              </button>
              <button className="app-icon gpu" onClick={() => setTab("gpu")}>
                <span>⚡</span>GPU
              </button>
              <button className="app-icon ctrl" onClick={() => setTab("ctrl")}>
                <span>🖱️</span>Bridge
              </button>
            </div>
          </section>
        )}

        {tab === "shell" && (
          <section className="screen">
            <div className="app-head">
              <h2>Shell</h2>
              <button onClick={() => setTab("home")}>Home</button>
            </div>
            <div className="row">
              <input
                value={cmd}
                onChange={(e) => setCmd(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && runCmd()}
                placeholder="e.g. dir, whoami, node -v"
              />
              <button className="primary" onClick={runCmd}>
                Run
              </button>
            </div>
            <pre className="terminal">{termOut}</pre>
          </section>
        )}

        {tab === "files" && (
          <section className="screen">
            <div className="app-head">
              <h2>Files</h2>
              <button onClick={() => setTab("home")}>Home</button>
            </div>
            <div className="row">
              <button className="primary" onClick={() => openFiles(parentPath)}>
                ⬅ Up
              </button>
              <input readOnly value={path} />
            </div>
            <div className="card list">
              {files.length === 0 ? (
                <div className="muted">Empty folder</div>
              ) : (
                files.map((f) => (
                  <div
                    key={f.name}
                    className="file-item"
                    onClick={() =>
                      f.isDir &&
                      openFiles(path === "/" ? `/${f.name}` : `${path}/${f.name}`)
                    }
                  >
                    {f.isDir ? "📁" : "📄"} {f.name}
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {tab === "gpu" && (
          <section className="screen">
            <div className="app-head">
              <h2>GPU Core</h2>
              <button onClick={() => setTab("home")}>Home</button>
            </div>
            <div className="card">
              <h3>{telemetry.gpu.name}</h3>
              <div className="stat">
                <span>GPU Usage</span>
                <span>{telemetry.gpu.util}%</span>
              </div>
              <div className="bar">
                <div className="fill" style={{ width: `${telemetry.gpu.util}%` }} />
              </div>
              <div className="stat">
                <span>VRAM</span>
                <span>
                  {telemetry.gpu.memUsed} / {telemetry.gpu.memTotal} MB
                </span>
              </div>
              <div className="bar">
                <div className="fill" style={{ width: `${vramPct}%` }} />
              </div>
              <div className="stat">
                <span>Host RAM</span>
                <span>{telemetry.ramPct}%</span>
              </div>
              <div className="bar">
                <div className="fill" style={{ width: `${telemetry.ramPct}%` }} />
              </div>
              <div className="stat">
                <span>GPU Temp</span>
                <span>{telemetry.gpu.temp}°C</span>
              </div>
            </div>
          </section>
        )}

        {tab === "ctrl" && (
          <section className="screen">
            <div className="app-head">
              <h2>PC Bridge</h2>
              <button onClick={() => setTab("home")}>Home</button>
            </div>
            <div className="card">
              <div className="row">
                <input
                  value={pcText}
                  onChange={(e) => setPcText(e.target.value)}
                  placeholder="Type into focused PC app…"
                />
                <button
                  className="primary"
                  onClick={() => {
                    if (pcText.trim()) {
                      send({ type: "type_text", value: pcText });
                      setPcText("");
                    }
                  }}
                >
                  Type
                </button>
              </div>
              <div className="ctrl-grid">
                <button
                  className="ctrl-btn"
                  onClick={() => send({ type: "mouse_click", button: "left" })}
                >
                  Left Click
                </button>
                <button
                  className="ctrl-btn"
                  onClick={() => send({ type: "mouse_click", button: "right" })}
                >
                  Right Click
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      <nav className="dock">
        <button className={tab === "home" ? "active" : ""} onClick={() => setTab("home")}>
          ⌂
        </button>
        <button className={tab === "shell" ? "active" : ""} onClick={() => setTab("shell")}>
          &gt;_
        </button>
        <button className={tab === "files" ? "active" : ""} onClick={() => openFiles("/")}>
          📁
        </button>
        <button className={tab === "gpu" ? "active" : ""} onClick={() => setTab("gpu")}>
          ⚡
        </button>
        <button className={tab === "ctrl" ? "active" : ""} onClick={() => setTab("ctrl")}>
          🖱️
        </button>
      </nav>
    </div>
  );
}