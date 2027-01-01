import { useEffect, useRef, useState } from "react";
import { supabase, ROOM_CODE } from "./supabase";
import "./App.css";

export default function App() {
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
  const [termOut, setTermOut] = useState("Arc OS Sandboxed Shell (/)\nConnected via Supabase Realtime.");
  const [path, setPath] = useState("/");
  const [parentPath, setParentPath] = useState("/");
  const [files, setFiles] = useState([]);
  const [pcText, setPcText] = useState("");

  const channelRef = useRef(null);

  useEffect(() => {
    const channel = supabase.channel(ROOM_CODE, {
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
      supabase.removeChannel(channel);
    };
  }, []);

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

  return (
    <div className="arc-shell">
      <header className="status-bar">
        <span className="brand-pill">
          <img src="/arc.svg" alt="Arc" width="18" height="18" />
          {telemetry.time.slice(0, 5)} • {telemetry.hostname}
        </span>
        <span className={`pill ${online ? "live" : ""}`}>
          {online ? `RAM ${telemetry.ramPct}%` : "WAITING"}
        </span>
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
                <span className="w-sub">Room: {ROOM_CODE}</span>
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
                    onClick={() => f.isDir && openFiles(path === "/" ? `/${f.name}` : `${path}/${f.name}`)}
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
                <button className="ctrl-btn" onClick={() => send({ type: "mouse_click", button: "left" })}>
                  Left Click
                </button>
                <button className="ctrl-btn" onClick={() => send({ type: "mouse_click", button: "right" })}>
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