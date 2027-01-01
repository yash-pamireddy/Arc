import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import "./App.css";

export default function App() {
  const [deviceId, setDeviceId] = useState(() => localStorage.getItem("arc_host_code") || "");
  const [codeInput, setCodeInput] = useState("");
  const [online, setOnline] = useState(false);
  const [tab, setTab] = useState("home");

  const [telemetry, setTelemetry] = useState({
    time: "--:--",
    date: "Connecting…",
    hostname: "Arc Host",
    cpuPct: 0,
    ramPct: 0,
    ramUsedGB: 0,
    ramTotalGB: 0,
    gpu: { name: "GPU", util: 0, temp: 0 },
  });

  // .arc Apps state
  const [arcApps, setArcApps] = useState([]);
  const [activeApp, setActiveApp] = useState(null);

  // Native Calculator state (math runs in calc_native.exe on host)
  const [calcDisplay, setCalcDisplay] = useState("0");
  const [calcA, setCalcA] = useState(null);
  const [calcOp, setCalcOp] = useState(null);
  const [calcWaiting, setCalcWaiting] = useState(false);
  const [calcEngineNote, setCalcEngineNote] = useState("Ready (calc_native.exe on host)");

  // Shell & Files state
  const [cmd, setCmd] = useState("");
  const [termOut, setTermOut] = useState("Arc OS Shell");
  const [path, setPath] = useState("/");
  const [parentPath, setParentPath] = useState("/");
  const [files, setFiles] = useState([]);

  const channelRef = useRef(null);

  useEffect(() => {
    if (!deviceId) return;
    setOnline(false);

    const channel = supabase.channel(`arc-dev-${deviceId.toLowerCase()}`, {
      config: { private: false, broadcast: { self: false } },
    });

    channel.on("broadcast", { event: "res" }, ({ payload }) => {
      if (!payload) return;
      if (payload.type === "telemetry") {
        setOnline(true);
        setTelemetry((prev) => ({ ...prev, ...payload }));
      }
      if (payload.type === "arc_apps_list") setArcApps(payload.apps || []);
      if (payload.type === "arc_native_result") {
        setCalcDisplay(payload.output);
        setCalcA(payload.output.startsWith("ERROR") ? null : payload.output);
        setCalcOp(null);
        setCalcWaiting(true);
        setCalcEngineNote("Computed by host calc_native.exe");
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
        channel.send({ type: "broadcast", event: "cmd", payload: { type: "list_arc_apps" } });
      }
    });

    return () => {
      channelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [deviceId]);

  const send = (payload) => channelRef.current?.send({ type: "broadcast", event: "cmd", payload });

  const connectHost = (e) => {
    e.preventDefault();
    const clean = codeInput.trim().toUpperCase();
    if (!clean) return;
    localStorage.setItem("arc_host_code", clean);
    setDeviceId(clean);
    setTab("home");
  };

  const disconnect = () => {
    localStorage.removeItem("arc_host_code");
    setDeviceId("");
    setOnline(false);
    setActiveApp(null);
  };

  // Calculator input handlers
  const pressDigit = (d) => {
    if (calcWaiting || calcDisplay === "0" || calcDisplay.startsWith("ERROR")) {
      setCalcDisplay(d);
      setCalcWaiting(false);
    } else {
      setCalcDisplay(calcDisplay + d);
    }
  };

  const pressOp = (op) => {
    setCalcA(calcDisplay);
    setCalcOp(op);
    setCalcWaiting(true);
  };

  const pressEquals = () => {
    if (calcA === null || !calcOp) return;
    setCalcEngineNote("Sending to calc_native.exe…");
    send({
      type: "exec_arc_native",
      binary: activeApp?.binary || "calc_native.exe",
      args: [calcA, calcOp, calcDisplay],
      requestId: Date.now(),
    });
  };

  const pressClear = () => {
    setCalcDisplay("0");
    setCalcA(null);
    setCalcOp(null);
    setCalcWaiting(false);
    setCalcEngineNote("Ready (calc_native.exe on host)");
  };

  // BOOT / PAIRING SCREEN
  if (!deviceId) {
    return (
      <div className="arc-shell center-screen">
        <form className="auth-card" onSubmit={connectHost}>
          <div className="auth-brand">
            <img src="/arc.svg" alt="Arc" width="44" height="44" />
            <h1>Arc OS</h1>
            <p className="sub">Enter your Laptop / PC Device Code</p>
          </div>
          <input
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder="ARC-XXXX-XXXX"
            required
          />
          <button type="submit" className="primary full-btn">
            Connect to Host &rarr;
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="arc-shell">
      <header className="status-bar">
        <span className="brand-pill">
          <img src="/arc.svg" alt="Arc" width="16" height="16" />
          {telemetry.time.slice(0, 5)} • {telemetry.hostname}
        </span>
        <div className="status-actions">
          <span className={`pill ${online ? "live" : ""}`}>
            {online ? `CPU ${telemetry.cpuPct}%` : "OFFLINE"}
          </span>
          <button className="mini-btn" onClick={disconnect}>
            Switch PC
          </button>
        </div>
      </header>

      <main className="viewport">
        {tab === "home" && (
          <section className="screen">
            <div className="hero">
              <div className="clock">{telemetry.time.slice(0, 5)}</div>
              <div className="sub">
                {telemetry.date} • {deviceId}
              </div>
            </div>

            <div className="app-grid" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
              <button
                className="app-icon"
                onClick={() => {
                  setTab("apps");
                  send({ type: "list_arc_apps" });
                }}
              >
                <span>📦</span>Apps
              </button>
              <button className="app-icon shell" onClick={() => setTab("shell")}>
                <span>&gt;_</span>Shell
              </button>
              <button
                className="app-icon files"
                onClick={() => {
                  setTab("files");
                  send({ type: "list_files", path: "/" });
                }}
              >
                <span>📁</span>Files
              </button>
            </div>
          </section>
        )}

        {tab === "apps" && (
          <section className="screen">
            <div className="app-head">
              <h2>.arc Apps</h2>
              <button onClick={() => setTab("home")}>Home</button>
            </div>
            <div className="card list">
              {arcApps.length === 0 ? (
                <div className="muted">No .arc apps in C:\Arc\Arc-Server\root\apps</div>
              ) : (
                arcApps.map((app) => (
                  <div
                    key={app.file}
                    className="file-item"
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
                  >
                    <span>
                      {app.icon} {app.name} <small className="sub">({app.binary})</small>
                    </span>
                    <button
                      className="primary"
                      onClick={() => {
                        setActiveApp(app);
                        pressClear();
                        setTab("native_calc");
                      }}
                    >
                      Open
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {tab === "native_calc" && (
          <section className="screen">
            <div className="app-head">
              <h2>{activeApp?.icon || "🧮"} {activeApp?.name || "Calculator"}</h2>
              <button onClick={() => setTab("apps")}>Back</button>
            </div>

            <div className="card" style={{ maxWidth: 320, margin: "0 auto", width: "100%" }}>
              <div
                style={{
                  background: "#0f172a",
                  color: "#f8fafc",
                  padding: "16px 14px",
                  borderRadius: 12,
                  fontSize: 32,
                  textAlign: "right",
                  fontFamily: "monospace",
                  marginBottom: 6,
                  overflowX: "auto",
                }}
              >
                {calcDisplay}
              </div>
              <div className="sub" style={{ textAlign: "right", marginBottom: 12, fontSize: 11 }}>
                {calcEngineNote}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
                {["7", "8", "9", "/"].map((k) => (
                  <button
                    key={k}
                    className={k === "/" ? "primary" : "ctrl-btn"}
                    onClick={() => (k === "/" ? pressOp(k) : pressDigit(k))}
                  >
                    {k}
                  </button>
                ))}
                {["4", "5", "6", "*"].map((k) => (
                  <button
                    key={k}
                    className={k === "*" ? "primary" : "ctrl-btn"}
                    onClick={() => (k === "*" ? pressOp(k) : pressDigit(k))}
                  >
                    {k}
                  </button>
                ))}
                {["1", "2", "3", "-"].map((k) => (
                  <button
                    key={k}
                    className={k === "-" ? "primary" : "ctrl-btn"}
                    onClick={() => (k === "-" ? pressOp(k) : pressDigit(k))}
                  >
                    {k}
                  </button>
                ))}
                <button className="ctrl-btn" onClick={pressClear}>C</button>
                <button className="ctrl-btn" onClick={() => pressDigit("0")}>0</button>
                <button className="primary" onClick={pressEquals}>=</button>
                <button className="primary" onClick={() => pressOp("+")}>+</button>
              </div>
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
                onKeyDown={(e) => {
                  if (e.key === "Enter" && cmd.trim()) {
                    send({ type: "term_exec", cmd });
                    setCmd("");
                  }
                }}
                placeholder="dir, whoami, etc."
              />
              <button
                className="primary"
                onClick={() => {
                  if (cmd.trim()) {
                    send({ type: "term_exec", cmd });
                    setCmd("");
                  }
                }}
              >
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
              <button className="primary" onClick={() => send({ type: "list_files", path: parentPath })}>
                ⬅ Up
              </button>
              <input readOnly value={path} />
            </div>
            <div className="card list">
              {files.map((f) => (
                <div
                  key={f.name}
                  className="file-item"
                  onClick={() =>
                    f.isDir && send({ type: "list_files", path: path === "/" ? `/${f.name}` : `${path}/${f.name}` })
                  }
                >
                  {f.isDir ? "📁" : "📄"} {f.name}
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      <nav className="dock">
        <button className={tab === "home" ? "active" : ""} onClick={() => setTab("home")}>⌂</button>
        <button
          className={tab === "apps" || tab === "native_calc" ? "active" : ""}
          onClick={() => {
            setTab("apps");
            send({ type: "list_arc_apps" });
          }}
        >
          📦
        </button>
        <button className={tab === "shell" ? "active" : ""} onClick={() => setTab("shell")}>&gt;_</button>
        <button
          className={tab === "files" ? "active" : ""}
          onClick={() => {
            setTab("files");
            send({ type: "list_files", path: "/" });
          }}
        >
          📁
        </button>
      </nav>
    </div>
  );
}