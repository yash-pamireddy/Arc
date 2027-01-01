import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import "./App.css";

const OP = { HEARTBEAT: 1, IDENTIFY: 2, DISPATCH: 3 };

export default function App() {
  const [deviceId, setDeviceId] = useState(() => localStorage.getItem("arc_host_code") || "");
  const [codeInput, setCodeInput] = useState("");
  const [online, setOnline] = useState(false);
  const [channelView, setChannelView] = useState("apps");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [host, setHost] = useState({
    hostname: "Arc Host",
    time: "--:--",
    cpuPct: 0,
    ramPct: 0,
    ramUsedGB: 0,
    ramTotalGB: 0,
    gpu: { name: "GPU", util: 0, temp: 0 },
  });

  const [apps, setApps] = useState([]);
  const [activeApp, setActiveApp] = useState(null);

  // Calculator state (execution happens on host via APP_EXEC -> calc_native.exe)
  const [calcDisplay, setCalcDisplay] = useState("0");
  const [calcA, setCalcA] = useState(null);
  const [calcOp, setCalcOp] = useState(null);
  const [calcWaiting, setCalcWaiting] = useState(false);
  const [calcNote, setCalcNote] = useState("Gateway ready • calc_native.exe");

  // Files & Shell
  const [path, setPath] = useState("/");
  const [parentPath, setParentPath] = useState("/");
  const [files, setFiles] = useState([]);
  const [cmd, setCmd] = useState("");
  const [shellOut, setShellOut] = useState("Arc Gateway Shell ready.");

  const gwRef = useRef(null);

  const dispatch = (op, t, d = {}) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    gwRef.current?.send({
      type: "broadcast",
      event: "gw",
      payload: { op, t, d, id, ts: Date.now() },
    });
    return id;
  };

  useEffect(() => {
    if (!deviceId) return;
    setOnline(false);

    const ch = supabase.channel(`arc-gw-${deviceId.toLowerCase()}`, {
      config: { private: false, broadcast: { self: false } },
    });

    ch.on("broadcast", { event: "gw" }, ({ payload }) => {
      if (!payload) return;
      const { op, t, d } = payload;

      if (op === OP.HEARTBEAT && t === "HEARTBEAT_ACK" && d) {
        setOnline(true);
        setHost((prev) => ({ ...prev, ...d }));
        return;
      }

      if (op !== OP.DISPATCH) return;

      switch (t) {
        case "READY":
          setOnline(true);
          if (d?.hostname) setHost((prev) => ({ ...prev, hostname: d.hostname }));
          if (Array.isArray(d?.apps)) setApps(d.apps);
          break;
        case "APPS_STATE":
          setApps(d?.apps || []);
          break;
        case "APP_RESULT":
          setCalcDisplay(d?.output ?? "0");
          setCalcA(String(d?.output || "").startsWith("ERROR") ? null : d?.output);
          setCalcOp(null);
          setCalcWaiting(true);
          setCalcNote(d?.ok ? "Computed via host binary" : "Host execution error");
          break;
        case "FILES_STATE":
          setPath(d?.path || "/");
          setParentPath(d?.parent || "/");
          setFiles(d?.items || []);
          break;
        case "SHELL_OUTPUT":
          setShellOut(d?.output || "(no output)");
          break;
        default:
          break;
      }
    });

    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        gwRef.current = ch;
        dispatch(OP.IDENTIFY, "HELLO", { client: "arc-os" });
      }
    });

    return () => {
      gwRef.current = null;
      supabase.removeChannel(ch);
    };
  }, [deviceId]);

  const connectHost = (e) => {
    e.preventDefault();
    const clean = codeInput.trim().toUpperCase();
    if (!clean) return;
    localStorage.setItem("arc_host_code", clean);
    setDeviceId(clean);
  };

  const disconnect = () => {
    localStorage.removeItem("arc_host_code");
    setDeviceId("");
    setOnline(false);
    setActiveApp(null);
  };

  const openChannel = (view) => {
    setChannelView(view);
    setSidebarOpen(false);
    if (view === "apps") dispatch(OP.DISPATCH, "APPS_LIST");
    if (view === "files") dispatch(OP.DISPATCH, "FILES_LIST", { path: "/" });
  };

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
    setCalcNote("Dispatching APP_EXEC…");
    dispatch(OP.DISPATCH, "APP_EXEC", {
      binary: activeApp?.binary || "calc_native.exe",
      args: [calcA, calcOp, calcDisplay],
    });
  };
  const pressClear = () => {
    setCalcDisplay("0");
    setCalcA(null);
    setCalcOp(null);
    setCalcWaiting(false);
    setCalcNote("Gateway ready • calc_native.exe");
  };

  if (!deviceId) {
    return (
      <div className="discord-auth">
        <form className="discord-auth-card" onSubmit={connectHost}>
          <div className="auth-logo">A</div>
          <h1>Connect to Arc Gateway</h1>
          <p>Enter your host PC's Device Code to open a Gateway session.</p>
          <label>DEVICE CODE</label>
          <input
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder="ARC-XXXX-XXXX"
            required
          />
          <button type="submit" className="blurple-btn">Connect</button>
        </form>
      </div>
    );
  }

  return (
    <div className="discord-app">
      <aside className="server-rail">
        <button className="server-icon active" title={host.hostname}>
          A<span className={`server-dot ${online ? "on" : "off"}`} />
        </button>
        <div className="rail-divider" />
        <button className="server-icon add" title="Switch Host" onClick={disconnect}>⇄</button>
      </aside>

      <aside className={`channel-sidebar ${sidebarOpen ? "open" : ""}`}>
        <div className="sidebar-header">
          <span className="server-name">{host.hostname}</span>
          <span className="server-code">{deviceId}</span>
        </div>

        <div className="channel-list">
          <div className="channel-cat">WORKSPACE</div>
          <button className={`channel-item ${channelView === "apps" ? "active" : ""}`} onClick={() => openChannel("apps")}>
            <span className="hash">#</span> apps
          </button>
          <button className={`channel-item ${channelView === "calc" ? "active" : ""}`} onClick={() => openChannel("calc")}>
            <span className="hash">#</span> calculator
          </button>
          <button className={`channel-item ${channelView === "files" ? "active" : ""}`} onClick={() => openChannel("files")}>
            <span className="hash">#</span> files
          </button>

          <div className="channel-cat">HOST</div>
          <button className={`channel-item ${channelView === "shell" ? "active" : ""}`} onClick={() => openChannel("shell")}>
            <span className="hash">&gt;_</span> shell
          </button>
          <button className={`channel-item ${channelView === "system" ? "active" : ""}`} onClick={() => openChannel("system")}>
            <span className="hash">⚡</span> system
          </button>
        </div>

        <div className="user-bar">
          <div className="user-avatar">
            PC<span className={`status-badge ${online ? "on" : "off"}`} />
          </div>
          <div className="user-meta">
            <div className="user-name">{online ? "Gateway Live" : "Reconnecting"}</div>
            <div className="user-sub">CPU {host.cpuPct}% • RAM {host.ramPct}%</div>
          </div>
          <button className="icon-btn" onClick={disconnect} title="Disconnect">✕</button>
        </div>
      </aside>

      <main className="main-stage">
        <header className="stage-header">
          <button className="mobile-menu-btn" onClick={() => setSidebarOpen((v) => !v)}>☰</button>
          <span className="header-hash">#</span>
          <h2>{channelView}</h2>
          <span className={`stage-pill ${online ? "on" : "off"}`}>{online ? "ONLINE" : "OFFLINE"}</span>
        </header>

        <div className="stage-body">
          {channelView === "apps" && (
            <div className="feed">
              {apps.length === 0 ? (
                <div className="empty-msg">No .arc apps registered on host.</div>
              ) : (
                apps.map((app) => (
                  <div key={app.file} className="app-msg-card">
                    <div className="app-msg-icon">{app.icon}</div>
                    <div className="app-msg-info">
                      <div className="app-msg-title">{app.name} <span className="tag">NATIVE</span></div>
                      <div className="app-msg-desc">{app.description}</div>
                    </div>
                    <button
                      className="blurple-btn sm"
                      onClick={() => {
                        setActiveApp(app);
                        pressClear();
                        setChannelView("calc");
                      }}
                    >
                      Launch
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {channelView === "calc" && (
            <div className="calc-wrap">
              <div className="calc-card">
                <div className="calc-screen">{calcDisplay}</div>
                <div className="calc-note">{calcNote}</div>
                <div className="calc-grid">
                  {["7", "8", "9", "/"].map((k) => (
                    <button key={k} className={k === "/" ? "op" : ""} onClick={() => (k === "/" ? pressOp(k) : pressDigit(k))}>{k}</button>
                  ))}
                  {["4", "5", "6", "*"].map((k) => (
                    <button key={k} className={k === "*" ? "op" : ""} onClick={() => (k === "*" ? pressOp(k) : pressDigit(k))}>{k}</button>
                  ))}
                  {["1", "2", "3", "-"].map((k) => (
                    <button key={k} className={k === "-" ? "op" : ""} onClick={() => (k === "-" ? pressOp(k) : pressDigit(k))}>{k}</button>
                  ))}
                  <button className="danger" onClick={pressClear}>C</button>
                  <button onClick={() => pressDigit("0")}>0</button>
                  <button className="eq" onClick={pressEquals}>=</button>
                  <button className="op" onClick={() => pressOp("+")}>+</button>
                </div>
              </div>
            </div>
          )}

          {channelView === "files" && (
            <div className="feed">
              <div className="path-bar">
                <button className="ghost-btn" onClick={() => dispatch(OP.DISPATCH, "FILES_LIST", { path: parentPath })}>⬆ Up</button>
                <span className="path-text">{path}</span>
              </div>
              {files.length === 0 ? (
                <div className="empty-msg">Your /files folder is empty.</div>
              ) : (
                files.map((f) => (
                  <div
                    key={f.name}
                    className="file-row"
                    onClick={() => f.isDir && dispatch(OP.DISPATCH, "FILES_LIST", { path: path === "/" ? `/${f.name}` : `${path}/${f.name}` })}
                  >
                    <span>{f.isDir ? "📁" : "📄"}</span> {f.name}
                  </div>
                ))
              )}
            </div>
          )}

          {channelView === "shell" && (
            <div className="shell-wrap">
              <pre className="shell-out">{shellOut}</pre>
              <div className="shell-input">
                <input
                  value={cmd}
                  onChange={(e) => setCmd(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && cmd.trim()) {
                      dispatch(OP.DISPATCH, "SHELL_EXEC", { cmd });
                      setCmd("");
                    }
                  }}
                  placeholder="Dispatch command to #shell"
                />
                <button
                  className="blurple-btn sm"
                  onClick={() => {
                    if (cmd.trim()) {
                      dispatch(OP.DISPATCH, "SHELL_EXEC", { cmd });
                      setCmd("");
                    }
                  }}
                >
                  Run
                </button>
              </div>
            </div>
          )}

          {channelView === "system" && (
            <div className="feed">
              <div className="stat-card">
                <div className="stat-head"><span>CPU</span><strong>{host.cpuPct}%</strong></div>
                <div className="bar"><div className="fill" style={{ width: `${host.cpuPct}%` }} /></div>
              </div>
              <div className="stat-card">
                <div className="stat-head"><span>RAM</span><strong>{host.ramUsedGB} / {host.ramTotalGB} GB ({host.ramPct}%)</strong></div>
                <div className="bar"><div className="fill" style={{ width: `${host.ramPct}%` }} /></div>
              </div>
              <div className="stat-card">
                <div className="stat-head"><span>{host.gpu?.name || "GPU"}</span><strong>{host.gpu?.util ?? 0}% • {host.gpu?.temp ?? 0}°C</strong></div>
                <div className="bar"><div className="fill" style={{ width: `${host.gpu?.util ?? 0}%` }} /></div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}