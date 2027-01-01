import { useEffect, useRef, useState } from "react";

const BUTTONS = [
  { label: "STATUS", cmd: "1", accent: "#22d3ee" },
  { label: "SYSINFO", cmd: "2", accent: "#a78bfa" },
  { label: "CLEAR", cmd: "3", accent: "#94a3b8" },
  { label: "HELP", cmd: "4", accent: "#38bdf8" },
  { label: "REBOOT", cmd: "5", accent: "#f87171" },
];

export default function KernelPanel({ telemetry, sendCmd, kernelOutput = "" }) {
  const [customCmd, setCustomCmd] = useState("");
  const endRef = useRef(null);

  const kernel = telemetry?.kernel || {};
  const connected = Boolean(kernel.connected);
  const lastLine = kernel.lastLine || "Waiting for COM1 output...";

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [kernelOutput]);

  const handleSend = (cmd) => {
    if (!sendCmd || !cmd) return;
    sendCmd({ type: "kernel_cmd", cmd });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!customCmd.trim()) return;
    handleSend(customCmd);
    setCustomCmd("");
  };

  return (
    <div
      style={{
        marginTop: 16,
        padding: 16,
        borderRadius: 12,
        background: "rgba(15, 23, 42, 0.75)",
        border: "1px solid rgba(148, 163, 184, 0.2)",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        color: "#e2e8f0",
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 12,
        }}
      >
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.06em" }}>
            ARC KERNEL // x86_64 COM1
          </div>
          <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
            {kernel.host || "127.0.0.1"}:{kernel.port || 4444} • {lastLine}
          </div>
        </div>

        <span
          style={{
            fontSize: 11,
            fontWeight: 700,
            padding: "4px 10px",
            borderRadius: 999,
            background: connected ? "rgba(34, 197, 94, 0.15)" : "rgba(239, 68, 68, 0.15)",
            color: connected ? "#4ade80" : "#f87171",
            border: `1px solid ${connected ? "rgba(74, 222, 128, 0.35)" : "rgba(248, 113, 113, 0.35)"}`,
          }}
        >
          {connected ? "● ONLINE" : "● OFFLINE"}
        </span>
      </div>

      {/* Interactive Touch Buttons */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        {BUTTONS.map((btn) => (
          <button
            key={btn.cmd}
            type="button"
            onClick={() => handleSend(btn.cmd)}
            disabled={!connected}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: `1px solid ${btn.accent}55`,
              background: connected ? "rgba(30, 41, 59, 0.9)" : "rgba(15, 23, 42, 0.5)",
              color: connected ? btn.accent : "#475569",
              fontSize: 12,
              fontWeight: 700,
              cursor: connected ? "pointer" : "not-allowed",
            }}
          >
            {btn.label}
          </button>
        ))}
      </div>

      {/* Live Serial Output */}
      <div
        style={{
          height: 180,
          overflowY: "auto",
          padding: 12,
          borderRadius: 8,
          background: "#020617",
          border: "1px solid rgba(51, 65, 85, 0.8)",
          fontSize: 11,
          lineHeight: 1.5,
          whiteSpace: "pre-wrap",
          color: "#94a3b8",
        }}
      >
        {kernelOutput || "No kernel output yet. Tap STATUS or SYSINFO to query arc-kernel."}
        <div ref={endRef} />
      </div>

      {/* Raw Input */}
      <form onSubmit={handleSubmit} style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <input
          type="text"
          value={customCmd}
          onChange={(e) => setCustomCmd(e.target.value)}
          placeholder="Send raw key (1-5, Tab, etc.)"
          disabled={!connected}
          style={{
            flex: 1,
            padding: "8px 10px",
            borderRadius: 8,
            border: "1px solid rgba(71, 85, 105, 0.7)",
            background: "#0f172a",
            color: "#e2e8f0",
            fontSize: 12,
            outline: "none",
          }}
        />
        <button
          type="submit"
          disabled={!connected}
          style={{
            padding: "8px 14px",
            borderRadius: 8,
            border: "none",
            background: connected ? "#06b6d4" : "#334155",
            color: "#020617",
            fontSize: 12,
            fontWeight: 700,
            cursor: connected ? "pointer" : "not-allowed",
          }}
        >
          SEND
        </button>
      </form>
    </div>
  );
}