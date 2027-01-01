import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import "./App.css";

export default function App() {
  // Auth state
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState("login"); // "login" | "signup"
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");

  // Rooms & Device Linking state
  const [rooms, setRooms] = useState([]);
  const [newRoomName, setNewRoomName] = useState("");
  const [activeRoom, setActiveRoom] = useState(null);
  const [activeDeviceId, setActiveDeviceId] = useState(
    () => localStorage.getItem("arc_device_id") || ""
  );
  const [linkDeviceInput, setLinkDeviceInput] = useState("");
  const [linkLabelInput, setLinkLabelInput] = useState("Karl");
  const [roomError, setRoomError] = useState("");

  // OS state
  const [tab, setTab] = useState("home");
  const [online, setOnline] = useState(false);
  const [telemetry, setTelemetry] = useState({
    time: "--:--",
    date: "Connecting to Arc Host…",
    hostname: "Arc",
    deviceId: "",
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

  // 2. Load user's rooms & linked devices
  const loadRooms = async () => {
    setRoomError("");
    const { data, error } = await supabase
      .from("rooms")
      .select("id, room_code, name, room_devices(id, device_id, label)")
      .order("created_at", { ascending: false });

    if (error) {
      setRoomError(error.message);
    } else if (data) {
      setRooms(data);
    }
  };

  useEffect(() => {
    if (session) loadRooms();
  }, [session]);

  // 3. Connect to the active Device ID's Realtime channel
  useEffect(() => {
    if (!session || !activeDeviceId) return;

    setOnline(false);
    const channelName = `arc-dev-${activeDeviceId.toLowerCase()}`;
    const channel = supabase.channel(channelName, {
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
  }, [session, activeDeviceId]);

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
      setAuthError("Account created. Check your email to confirm your account.");
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    setActiveDeviceId("");
    setActiveRoom(null);
    setRooms([]);
    localStorage.removeItem("arc_device_id");
  };

  // Room & Device handlers
  const createRoom = async () => {
    setRoomError("");
    const code = "room-" + Math.random().toString(36).slice(2, 8);
    const name = newRoomName.trim() || "My Workspace";

    const { data, error } = await supabase
      .from("rooms")
      .insert({ room_code: code, name, owner_id: session.user.id })
      .select("id, room_code, name, room_devices(id, device_id, label)")
      .single();

    if (error) {
      setRoomError(error.message);
      return;
    }
    setRooms((prev) => [data, ...prev]);
    setNewRoomName("");
  };

  const linkDeviceToRoom = async (room) => {
    setRoomError("");
    const cleanId = linkDeviceInput.trim().toUpperCase();
    if (!cleanId) return;

    const { error } = await supabase.from("room_devices").insert({
      room_id: room.id,
      device_id: cleanId,
      label: linkLabelInput.trim() || "Host PC",
    });

    if (error) {
      setRoomError(error.message);
      return;
    }
    setLinkDeviceInput("");
    await loadRooms();
    localStorage.setItem("arc_device_id", cleanId);
    setActiveDeviceId(cleanId);
    setActiveRoom(room);
    setTab("home");
  };

  const leaveDevice = () => {
    setActiveDeviceId("");
    setActiveRoom(null);
    setOnline(false);
    localStorage.removeItem("arc_device_id");
  };

  // OS command helpers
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

  // SCREEN 2: Rooms & Link Device ID
  if (!activeDeviceId) {
    return (
      <div className="arc-shell center-screen">
        <div className="auth-card" style={{ maxWidth: 440 }}>
          <div className="auth-brand">
            <img src="/arc.svg" alt="Arc" width="36" height="36" />
            <h1>Your Rooms</h1>
            <p className="sub">Create a room and link your laptop's Device ID</p>
          </div>

          <div className="row">
            <input
              value={newRoomName}
              onChange={(e) => setNewRoomName(e.target.value)}
              placeholder="Room name (e.g. Home Setup)"
            />
            <button className="primary" onClick={createRoom}>
              + Create
            </button>
          </div>

          {roomError && <div className="auth-error">{roomError}</div>}

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
              maxHeight: 300,
              overflowY: "auto",
            }}
          >
            {rooms.length === 0 ? (
              <div className="muted" style={{ textAlign: "center" }}>
                No rooms yet. Create one above.
              </div>
            ) : (
              rooms.map((r) => (
                <div key={r.id} className="card" style={{ padding: 12 }}>
                  <div style={{ fontWeight: 700, marginBottom: 8 }}>
                    {r.name} <span className="sub">({r.room_code})</span>
                  </div>

                  {(r.room_devices || []).map((d) => (
                    <button
                      key={d.id}
                      className="ctrl-btn full-btn"
                      style={{ marginBottom: 6, padding: 10, textAlign: "left" }}
                      onClick={() => {
                        localStorage.setItem("arc_device_id", d.device_id);
                        setActiveDeviceId(d.device_id);
                        setActiveRoom(r);
                        setTab("home");
                      }}
                    >
                      💻 {d.label} — <span className="sub">{d.device_id}</span>
                    </button>
                  ))}

                  <div className="row" style={{ marginTop: 6 }}>
                    <input
                      value={linkDeviceInput}
                      onChange={(e) => setLinkDeviceInput(e.target.value)}
                      placeholder="ARC-XXXX-XXXX"
                    />
                    <input
                      value={linkLabelInput}
                      onChange={(e) => setLinkLabelInput(e.target.value)}
                      placeholder="Label"
                      style={{ maxWidth: 96 }}
                    />
                    <button className="primary" onClick={() => linkDeviceToRoom(r)}>
                      Link
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <button type="button" className="link-btn" onClick={handleLogout}>
            Sign Out ({session.user.email})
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
          <button className="mini-btn" onClick={leaveDevice}>
            Rooms
          </button>
        </div>
      </header>

      <main className="viewport">
        {tab === "home" && (
          <section className="screen">
            <div className="hero">
              <div className="clock">{telemetry.time.slice(0, 5)}</div>
              <div className="sub">
                {telemetry.date}
                {activeRoom ? ` • ${activeRoom.name}` : ""}
              </div>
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
                <span className="w-sub">{activeDeviceId}</span>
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