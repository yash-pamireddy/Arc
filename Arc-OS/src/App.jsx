import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import "./App.css";

function formatUptime(sec = 0) {
  const s = Number(sec) || 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default function App() {
  // Auth state
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState("login");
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
    deviceModel: "",
    motherboard: "",
    osName: "",
    arch: "",
    uptimeSec: 0,
    cpuName: "Detecting CPU…",
    cpuCores: 0,
    cpuThreads: 0,
    cpuPct: 0,
    ramUsedGB: 0,
    ramTotalGB: 0,
    ramPct: 0,
    disk: null,
    gpus: [],
    gpu: { name: "Detecting GPU…", util: 0, memUsed: 0, memTotal: 1, temp: 0 },
  });

  // Shell state
  const [cmd, setCmd] = useState("");
  const [termOut, setTermOut] = useState(
    "Arc OS Sandboxed Shell (/)\nConnected via Supabase Realtime."
  );

  // Files & Editor state
  const [path, setPath] = useState("/");
  const [parentPath, setParentPath] = useState("/");
  const [files, setFiles] = useState([]);
  const [newEntryName, setNewEntryName] = useState("");
  const [editingFile, setEditingFile] = useState(null); // { path, content }
  const [fileStatus, setFileStatus] = useState("");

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
        setTelemetry((prev) => ({
          ...prev,
          ...payload,
          gpu: payload.gpu || prev.gpu,
        }));
      }
      if (payload.type === "term_result") setTermOut(payload.output);
      if (payload.type === "files_result") {
        setPath(payload.path);
        setParentPath(payload.parent);
        setFiles(payload.items || []);
      }
      if (payload.type === "file_content") {
        setEditingFile({ path: payload.path, content: payload.content || "" });
        setFileStatus("");
      }
      if (payload.type === "file_saved") {
        setPath(payload.path ? payload.path.split("/").slice(0, -1).join("/") || "/" : path);
        setFiles(payload.items || []);
        setFileStatus("Saved");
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
    setEditingFile(null);
    localStorage.removeItem("arc_device_id");
  };

  // OS command helpers
  const send = (payload) => {
    channelRef.current?.send({ type: "broadcast", event: "cmd", payload });
  };

  const openFiles = (target = "/") => {
    setTab("files");
    setEditingFile(null);
    setFileStatus("");
    send({ type: "list_files", path: target });
  };

  const createFolder = () => {
    const name = newEntryName.trim();
    if (!name) return;
    send({ type: "create_folder", path, name });
    setNewEntryName("");
  };

  const createFile = () => {
    const name = newEntryName.trim();
    if (!name) return;
    const fullPath = path === "/" ? `/${name}` : `${path}/${name}`;
    setNewEntryName("");
    setEditingFile({ path: fullPath, content: "" });
    setFileStatus("New file (unsaved)");
  };

  const saveFile = () => {
    if (!editingFile) return;
    send({ type: "write_file", path: editingFile.path, content: editingFile.content });
    setFileStatus("Saving…");
  };

  const deleteEntry = (name) => {
    const fullPath = path === "/" ? `/${name}` : `${path}/${name}`;
    send({ type: "delete_entry", path: fullPath });
  };

  const runCmd = () => {
    if (!cmd.trim()) return;
    setTermOut(`$ ${cmd}\nRunning on host…`);
    send({ type: "term_exec", cmd });
    setCmd("");
  };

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
                <span className="w-label">{telemetry.gpu?.name || "GPU"}</span>
                <span className="w-val">{telemetry.gpu?.util ?? 0}%</span>
                <span className="w-sub">{telemetry.gpu?.temp ?? 0}°C</span>
                <div className="bar">
                  <div className="fill" style={{ width: `${telemetry.gpu?.util ?? 0}%` }} />
                </div>
              </div>
              <div className="widget" onClick={() => setTab("gpu")}>
                <span className="w-label">HOST RAM</span>
                <span className="w-val">{telemetry.ramPct ?? 0}%</span>
                <span className="w-sub">
                  {telemetry.ramTotalGB
                    ? `${telemetry.ramUsedGB} / ${telemetry.ramTotalGB} GB`
                    : activeDeviceId}
                </span>
                <div className="bar">
                  <div className="fill" style={{ width: `${telemetry.ramPct ?? 0}%` }} />
                </div>
              </div>
            </div>

            <div className="app-grid" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
              <button className="app-icon shell" onClick={() => setTab("shell")}>
                <span>&gt;_</span>Shell
              </button>
              <button className="app-icon files" onClick={() => openFiles("/")}>
                <span>📁</span>Files
              </button>
              <button className="app-icon gpu" onClick={() => setTab("gpu")}>
                <span>⚡</span>System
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

            {editingFile ? (
              <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1 }}>
                <div className="row" style={{ alignItems: "center" }}>
                  <button className="mini-btn" onClick={() => openFiles(path)}>
                    ⬅ Back
                  </button>
                  <span style={{ fontSize: 13, fontWeight: 600, flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>
                    {editingFile.path}
                  </span>
                  {fileStatus && <span className="sub" style={{ margin: 0 }}>{fileStatus}</span>}
                  <button className="primary" onClick={saveFile}>
                    Save
                  </button>
                </div>
                <textarea
                  value={editingFile.content}
                  onChange={(e) =>
                    setEditingFile((prev) => ({ ...prev, content: e.target.value }))
                  }
                  placeholder="Write file contents…"
                  style={{
                    flex: 1,
                    width: "100%",
                    minHeight: 260,
                    background: "#f8fafc",
                    border: "1px solid #cbd5e1",
                    borderRadius: 12,
                    padding: 12,
                    fontFamily: "monospace",
                    fontSize: 13,
                    color: "#0f172a",
                    resize: "none",
                    outline: "none",
                  }}
                />
              </div>
            ) : (
              <>
                <div className="row">
                  <button className="primary" onClick={() => openFiles(parentPath)}>
                    ⬅ Up
                  </button>
                  <input readOnly value={path} />
                </div>

                <div className="row">
                  <input
                    value={newEntryName}
                    onChange={(e) => setNewEntryName(e.target.value)}
                    placeholder="New file or folder name…"
                  />
                  <button className="mini-btn" onClick={createFolder}>
                    + Folder
                  </button>
                  <button className="primary" onClick={createFile}>
                    + File
                  </button>
                </div>

                <div className="card list">
                  {files.length === 0 ? (
                    <div className="muted">Empty folder</div>
                  ) : (
                    files.map((f) => (
                      <div
                        key={f.name}
                        className="file-item"
                        style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
                      >
                        <span
                          style={{ flex: 1 }}
                          onClick={() => {
                            const fullPath = path === "/" ? `/${f.name}` : `${path}/${f.name}`;
                            if (f.isDir) {
                              openFiles(fullPath);
                            } else {
                              send({ type: "read_file", path: fullPath });
                            }
                          }}
                        >
                          {f.isDir ? "📁" : "📄"} {f.name}
                        </span>
                        <button
                          className="mini-btn"
                          onClick={() => deleteEntry(f.name)}
                        >
                          Delete
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </section>
        )}

        {tab === "gpu" && (
          <section className="screen">
            <div className="app-head">
              <h2>System Core</h2>
              <button onClick={() => setTab("home")}>Home</button>
            </div>
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                <h3 style={{ marginBottom: 4 }}>{telemetry.deviceModel || telemetry.hostname}</h3>
                <span className="sub" style={{ margin: 0 }}>{telemetry.arch}</span>
              </div>
              <div className="sub" style={{ marginBottom: 14 }}>
                {telemetry.hostname}
                {telemetry.osName ? ` • ${telemetry.osName}` : ""}
              </div>

              {/* ALL GPUs (Dedicated RTX + Integrated AMD/Intel) */}
              {(Array.isArray(telemetry.gpus) && telemetry.gpus.length > 0
                ? telemetry.gpus
                : [telemetry.gpu]
              ).map((g, idx) => {
                const total = Number(g?.memTotal) || 0;
                const used = Number(g?.memUsed) || 0;
                const pct = total > 0 && g?.memUsed !== null ? Math.min(100, Math.round((used / total) * 100)) : 0;
                return (
                  <div
                    key={idx}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      background: "rgba(15,23,42,0.03)",
                      border: "1px solid rgba(15,23,42,0.06)",
                      marginBottom: 12,
                    }}
                  >
                    <div className="stat" style={{ marginBottom: 6 }}>
                      <span style={{ fontWeight: 700, color: "#0f172a" }}>{g?.name || "Unknown GPU"}</span>
                      <span className="sub" style={{ margin: 0 }}>
                        {g?.type || "GPU"}
                        {g?.temp !== null && g?.temp !== undefined ? ` • ${g.temp}°C` : ""}
                      </span>
                    </div>

                    {g?.util !== null && g?.util !== undefined && (
                      <>
                        <div className="stat">
                          <span>GPU Usage</span>
                          <span>{g.util}%</span>
                        </div>
                        <div className="bar">
                          <div className="fill" style={{ width: `${g.util}%` }} />
                        </div>
                      </>
                    )}

                    <div className="stat">
                      <span>VRAM</span>
                      <span>
                        {g?.memUsed !== null && g?.memUsed !== undefined && total > 0
                          ? `${used} / ${total} MB`
                          : total > 0
                          ? `${total} MB`
                          : "Shared Memory"}
                      </span>
                    </div>
                    {total > 0 && g?.memUsed !== null && g?.memUsed !== undefined && (
                      <div className="bar">
                        <div className="fill" style={{ width: `${pct}%` }} />
                      </div>
                    )}

                    {g?.driver && (
                      <div className="sub" style={{ marginTop: 6, marginBottom: 0, fontSize: 11 }}>
                        Driver: {g.driver}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* CPU */}
              <div className="stat">
                <span>
                  CPU{telemetry.cpuName ? ` — ${telemetry.cpuName}` : ""}
                  {telemetry.cpuCores ? ` (${telemetry.cpuCores}C/${telemetry.cpuThreads || telemetry.cpuCores}T)` : ""}
                </span>
                <span>{telemetry.cpuPct ?? 0}%</span>
              </div>
              <div className="bar">
                <div className="fill" style={{ width: `${telemetry.cpuPct ?? 0}%` }} />
              </div>

              {/* Host RAM */}
              <div className="stat">
                <span>Host RAM</span>
                <span>
                  {telemetry.ramTotalGB
                    ? `${telemetry.ramUsedGB} / ${telemetry.ramTotalGB} GB (${telemetry.ramPct}%)`
                    : `${telemetry.ramPct ?? 0}%`}
                </span>
              </div>
              <div className="bar">
                <div className="fill" style={{ width: `${telemetry.ramPct ?? 0}%` }} />
              </div>

              {/* Storage (C:\) */}
              {telemetry.disk && (
                <>
                  <div className="stat">
                    <span>Storage ({telemetry.disk.mount})</span>
                    <span>
                      {telemetry.disk.usedGB} / {telemetry.disk.totalGB} GB ({telemetry.disk.pct}%)
                    </span>
                  </div>
                  <div className="bar">
                    <div className="fill" style={{ width: `${telemetry.disk.pct ?? 0}%` }} />
                  </div>
                </>
              )}

              {/* Motherboard & Uptime */}
              <div className="stat" style={{ marginTop: 10, opacity: 0.75, fontSize: 12 }}>
                <span>Board: {telemetry.motherboard || "Unknown"}</span>
                <span>Uptime: {formatUptime(telemetry.uptimeSec)}</span>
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
      </nav>
    </div>
  );
}