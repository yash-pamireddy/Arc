import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import KernelPanel from "./components/KernelPanel";
import "./App.css";

export default function App() {
  const [activeDeviceId, setActiveDeviceId] = useState(
    () => localStorage.getItem("arc_active_host_id") || ""
  );
  const [deviceInput, setDeviceInput] = useState("ARC-969F-72D5");
  const [kernel, setKernel] = useState({
    connected: false,
    host: "127.0.0.1",
    port: 4444,
    lastLine: "",
  });
  const [kernelOutput, setKernelOutput] = useState("");
  const channelRef = useRef(null);

  useEffect(() => {
    if (!activeDeviceId) return;

    setKernelOutput("");
    const channelName = `arc-dev-${activeDeviceId.toLowerCase()}`;
    const channel = supabase.channel(channelName, {
      config: { private: false, broadcast: { self: false } },
    });

    channel.on("broadcast", { event: "res" }, ({ payload }) => {
      if (!payload) return;
      if (payload.type === "kernel_status") {
        setKernel({
          connected: Boolean(payload.connected),
          host: payload.host || "127.0.0.1",
          port: payload.port || 4444,
          lastLine: payload.lastLine || "",
        });
      }
      if (payload.type === "kernel_output" && payload.data) {
        setKernelOutput((prev) => (prev + payload.data).slice(-6000));
      }
    });

    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        channelRef.current = channel;
        channel.send({
          type: "broadcast",
          event: "cmd",
          payload: { type: "kernel_status" },
        });
      }
    });

    return () => {
      channelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [activeDeviceId]);

  const connect = (e) => {
    e.preventDefault();
    const id = deviceInput.trim().toUpperCase();
    if (!id) return;
    localStorage.setItem("arc_active_host_id", id);
    setActiveDeviceId(id);
  };

  const disconnect = () => {
    setActiveDeviceId("");
    setKernel({ connected: false, host: "127.0.0.1", port: 4444, lastLine: "" });
    setKernelOutput("");
    localStorage.removeItem("arc_active_host_id");
  };

  const send = (payload) => {
    channelRef.current?.send({ type: "broadcast", event: "cmd", payload });
  };

  if (!activeDeviceId) {
    return (
      <div className="arc-shell os-setup-screen">
        <div className="os-setup-card">
          <div className="auth-brand">
            <img src="/arc.svg" alt="Arc" width="42" height="42" />
            <h1>Arc Kernel</h1>
            <p className="sub">Direct QEMU COM1 Console</p>
          </div>
          <form onSubmit={connect} className="os-form">
            <input
              value={deviceInput}
              onChange={(e) => setDeviceInput(e.target.value)}
              placeholder="Host Device ID (e.g. ARC-969F-72D5)"
            />
            <button type="submit" className="primary full-btn">
              Connect to QEMU &rarr;
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="arc-shell os-desktop">
      <header className="status-bar">
        <span className="brand-pill">
          <img src="/arc.svg" alt="Arc" width="16" height="16" />
          {activeDeviceId}
        </span>
        <div className="status-actions">
          <span className={`pill ${kernel.connected ? "live" : ""}`}>
            {kernel.connected ? "KERNEL ON" : "KERNEL OFF"}
          </span>
          <button className="mini-btn" onClick={disconnect}>
            Disconnect
          </button>
        </div>
      </header>

      <main className="viewport">
        <section className="screen">
          <KernelPanel
            telemetry={{ kernel }}
            kernelOutput={kernelOutput}
            sendCmd={send}
          />
        </section>
      </main>
    </div>
  );
}