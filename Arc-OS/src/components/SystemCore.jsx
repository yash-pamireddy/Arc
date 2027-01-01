import React from "react";

function formatUptime(sec = 0) {
  const s = Number(sec) || 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default function SystemCore({ telemetry }) {
  if (!telemetry) {
    return (
      <div className="card">
        <p style={{ opacity: 0.6, margin: 0 }}>Waiting for hardware telemetry...</p>
      </div>
    );
  }

  const gpuList =
    Array.isArray(telemetry.gpus) && telemetry.gpus.length > 0
      ? telemetry.gpus
      : [telemetry.gpu || {}];
  const disk = telemetry.disk;

  return (
    <div className="card">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          gap: 8,
        }}
      >
        <h3 style={{ marginBottom: 4 }}>
          {telemetry.deviceModel || telemetry.hostname || "Arc Host"}
        </h3>
        {telemetry.arch && (
          <span className="sub" style={{ margin: 0 }}>
            {telemetry.arch}
          </span>
        )}
      </div>
      <div className="sub" style={{ marginBottom: 14 }}>
        {telemetry.hostname}
        {telemetry.osName ? ` • ${telemetry.osName}` : ""}
      </div>

      {/* All Detected GPUs */}
      {gpuList.map((g, idx) => {
        const total = Number(g?.memTotal ?? g?.vramMB) || 0;
        const used = Number(g?.memUsed) || 0;
        const hasUsed = g?.memUsed !== null && g?.memUsed !== undefined;
        const pct =
          total > 0 && hasUsed
            ? Math.min(100, Math.round((used / total) * 100))
            : 0;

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
              <span style={{ fontWeight: 700, color: "#0f172a" }}>
                {g?.name || "Unknown GPU"}
              </span>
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
                {hasUsed && total > 0
                  ? `${used} / ${total} MB`
                  : total > 0
                  ? `${total} MB`
                  : "Shared Memory"}
              </span>
            </div>
            {total > 0 && hasUsed && (
              <div className="bar">
                <div className="fill" style={{ width: `${pct}%` }} />
              </div>
            )}

            {g?.driver && (
              <div
                className="sub"
                style={{ marginTop: 6, marginBottom: 0, fontSize: 11 }}
              >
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
          {telemetry.cpuCores
            ? ` (${telemetry.cpuCores}C/${telemetry.cpuThreads || telemetry.cpuCores}T)`
            : ""}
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

      {/* Storage */}
      {disk && (
        <>
          <div className="stat">
            <span>Storage ({disk.mount})</span>
            <span>
              {disk.usedGB} / {disk.totalGB} GB ({disk.pct}%)
            </span>
          </div>
          <div className="bar">
            <div className="fill" style={{ width: `${disk.pct ?? 0}%` }} />
          </div>
        </>
      )}

      {/* Motherboard & Uptime */}
      {(telemetry.motherboard || telemetry.uptimeSec !== undefined) && (
        <div
          className="stat"
          style={{ marginTop: 10, opacity: 0.75, fontSize: 12 }}
        >
          <span>Board: {telemetry.motherboard || "Unknown"}</span>
          <span>Uptime: {formatUptime(telemetry.uptimeSec)}</span>
        </div>
      )}
    </div>
  );
}