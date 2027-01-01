import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import SystemCore from "./components/SystemCore";
import "./App.css";

function getOrCreateLocalDeviceId() {
  let id = localStorage.getItem("arc_local_device_id");
  if (!id) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const seg = () =>
      Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
    id = `ARC-${seg()}-${seg()}`;
    localStorage.setItem("arc_local_device_id", id);
  }
  return id;
}

export default function App() {
  // Unique local Device ID (no email / password required)
  const [localDeviceId] = useState(() => getOrCreateLocalDeviceId());
  const [deviceLabel, setDeviceLabel] = useState(
    () => localStorage.getItem("arc_device_label") || "My Device"
  );

  // Saved / Linked Rooms & Active Host
  const [rooms, setRooms] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("arc_saved_rooms") || "[]");
    } catch {
      return [];
    }
  });
  const [activeRoom, setActiveRoom] = useState(null);
  const [activeDeviceId, setActiveDeviceId] = useState(
    () => localStorage.getItem("arc_active_host_id") || ""
  );

  // Setup inputs
  const [setupMode, setSetupMode] = useState("join"); // "join" | "create"
  const [newRoomName, setNewRoomName] = useState("");
  const [joinDeviceInput, setJoinDeviceInput] = useState("");
  const [joinLabelInput, setJoinLabelInput] = useState("Karl");
  const [setupError, setSetupError] = useState("");

  // OS state
  const [tab, setTab] = useState("home");
  const [online, setOnline] = useState(false);
  const [telemetry, setTelemetry] = useState({
    time: "--:--",
    date: "Waiting for host…",
    hostname: "Arc Host",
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
    "Arc OS Shell (/)\nConnected via Realtime Channel."
  );

  // Files & Editor state
  const [path, setPath] = useState("/");
  const [parentPath, setParentPath] = useState("/");
  const [files, setFiles] = useState([]);
  const [newEntryName, setNewEntryName] = useState("");
  const [editingFile, setEditingFile] = useState(null);
  const [fileStatus, setFileStatus] = useState("");

  const channelRef = useRef(null);

  // Persist saved rooms locally
  useEffect(() => {
    localStorage.setItem("arc_saved_rooms", JSON.stringify(rooms));
  }, [rooms]);

  useEffect(() => {
    localStorage.setItem("arc_device_label", deviceLabel);
  }, [deviceLabel]);

  // Connect to the active Host Device ID's Realtime channel
  useEffect(() => {
    if (!activeDeviceId) return;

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
        setPath(
          payload.path ? payload.path.split("/").slice(0, -1).join("/") || "/" : path
        );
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
  }, [activeDeviceId]);

  // Quick Create Room (uses local Device ID as default host)
  const createRoom = (e) => {
    e.preventDefault();
    setSetupError("");
    const code = "room-" + Math.random().toString(36).slice(2, 6);
    const name = newRoomName.trim() || "My Workspace";
    const hostId = (joinDeviceInput.trim() || localDeviceId).toUpperCase();

    const newRoom = {
      id: code,
      room_code: code,
      name,
      device_id: hostId,
      label: deviceLabel.trim() || "Host PC",
    };

    setRooms((prev) => [newRoom, ...prev.filter((r) => r.device_id !== hostId)]);
    setNewRoomName("");
    setJoinDeviceInput("");
    localStorage.setItem("arc_active_host_id", hostId);
    setActiveRoom(newRoom);
    setActiveDeviceId(hostId);
    setTab("home");
  };

  // Quick Join Host by Device ID
  const joinHost = (e) => {
    e.preventDefault();
    setSetupError("");
    const cleanId = joinDeviceInput.trim().toUpperCase();
    if (!cleanId) {
      setSetupError("Enter a Device ID like ARC-969F-72D5");
      return;
    }

    const entry = {
      id: cleanId,
      room_code: cleanId.toLowerCase(),
      name: joinLabelInput.trim() || "Host PC",
      device_id: cleanId,
      label: joinLabelInput.trim() || "Host PC",
    };

    setRooms((prev) => [entry, ...prev.filter((r) => r.device_id !== cleanId)]);
    setJoinDeviceInput("");
    localStorage.setItem("arc_active_host_id", cleanId);
    setActiveRoom(entry);
    setActiveDeviceId(cleanId);
    setTab("home");
  };

  const openSavedRoom = (r) => {
    localStorage.setItem("arc_active_host_id", r.device_id);
    setActiveRoom(r);
    setActiveDeviceId(r.device_id);
    setTab("home");
  };

  const removeRoom = (deviceId) => {
    setRooms((prev) => prev.filter((r) => r.device_id !== deviceId));
  };

  const leaveDevice = () => {
    setActiveDeviceId("");
    setActiveRoom(null);
    setOnline(false);
    setEditingFile(null);
    localStorage.removeItem("arc_active_host_id");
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

  // SCREEN 1: OS Boot / Pair Device (No Email!)
  if (!activeDeviceId) {
    return (
      <div className="arc-shell os-setup-screen">
        <div className="os-setup-card">
          <div className="auth-brand">
            <img src="/arc.svg" alt="Arc" width="42" height="42" />
            <h1>Arc OS</h1>
            <p className="sub">Instant device pairing • No account needed</p>
          </div>

          <div className="device-id-chip">
            <span className="chip-label">THIS DEVICE ID</span>
            <span className="chip-value">{localDeviceId}</span>
          </div>

          <div className="mode-switch">
            <button
              type="button"
              className={setupMode === "join" ? "active" : ""}
              onClick={() => {
                setSetupError("");
                setSetupMode("join");
              }}
            >
              Join Device
            </button>
            <button
              type="button"
              className={setupMode === "create" ? "active" : ""}
              onClick={() => {
                setSetupError("");
                setSetupMode("create");
              }}
            >
              Create Room
            </button>
          </div>

          {setupMode === "join" ? (
            <form onSubmit={joinHost} className="os-form">
              <input
                value={joinDeviceInput}
                onChange={(e) => setJoinDeviceInput(e.target.value)}
                placeholder="Host Device ID (e.g. ARC-969F-72D5)"
              />
              <input
                value={joinLabelInput}
                onChange={(e) => setJoinLabelInput(e.target.value)}
                placeholder="Label (e.g. Karl)"
              />
              {setupError && <div className="auth-error">{setupError}</div>}
              <button type="submit" className="primary full-btn">
                Connect Now &rarr;
              </button>
            </form>
          ) : (
            <form onSubmit={createRoom} className="os-form">
              <input
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="Workspace name (e.g. Home Setup)"
              />
              <input
                value={deviceLabel}
                onChange={(e) => setDeviceLabel(e.target.value)}
                placeholder="Device name"
              />
              <input
                value={joinDeviceInput}
                onChange={(e) => setJoinDeviceInput(e.target.value)}
                placeholder={`Host ID (optional, defaults to ${localDeviceId})`}
              />
              {setupError && <div className="auth-error">{setupError}</div>}
              <button type="submit" className="primary full-btn">
                Launch Workspace &rarr;
              </button>
            </form>
          )}

          {rooms.length > 0 && (
            <div className="saved-devices">
              <div className="chip-label" style={{ marginBottom: 6 }}>
                SAVED DEVICES
              </div>
              {rooms.map((r) => (
                <div key={r.device_id} className="saved-row">
                  <button
                    type="button"
                    className="saved-btn"
                    onClick={() => openSavedRoom(r)}
                  >
                    <span>💻 {r.name}</span>
                    <span className="sub" style={{ margin: 0 }}>
                      {r.device_id}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => removeRoom(r.device_id)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // SCREEN 2: Arc OS Desktop / Mobile Shell
  return (
    <div className="arc-shell os-desktop">
      <header className="status-bar">
        <span className="brand-pill">
          <img src="/arc.svg" alt="Arc" width="16" height="16" />
          {telemetry.time.slice(0, 5)} • {telemetry.hostname}
        </span>
        <div className="status-actions">
          <span className={`pill ${online ? "live" : ""}`}>
            {online ? `RAM ${telemetry.ramPct}%` : "WAITING"}
          </span>
          <button className="mini-btn" onClick={leaveDevice}>
            Devices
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
              <div
                className="card"
                style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1 }}
              >
                <div className="row" style={{ alignItems: "center" }}>
                  <button className="mini-btn" onClick={() => openFiles(path)}>
                    ⬅ Back
                  </button>
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      flex: 1,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {editingFile.path}
                  </span>
                  {fileStatus && (
                    <span className="sub" style={{ margin: 0 }}>
                      {fileStatus}
                    </span>
                  )}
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
                    background: "rgba(15,23,42,0.7)",
                    border: "1px solid rgba(148,163,184,0.2)",
                    borderRadius: 12,
                    padding: 12,
                    fontFamily: "monospace",
                    fontSize: 13,
                    color: "#f8fafc",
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
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                        }}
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
            <SystemCore telemetry={telemetry} />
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