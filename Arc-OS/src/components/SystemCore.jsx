import React from "react";

function formatUptime(sec = 0) {
  const s = Number(sec) || 0;
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function MetricBar({ label, value, pct, accent }) {
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
  return (
    <div style={{ marginTop: 10 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          fontSize: 12,
          marginBottom: 4,
          gap: 8,
        }}
      >
        <span style={{ color: "#94a3b8", fontWeight: 500 }}>{label}</span>
        <span
          style={{
            color: "#f8fafc",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            fontWeight: 700,
            fontSize: 12,
          }}
        >
          {value}
        </span>
      </div>
      <div
        style={{
          height: 6,
          background: "rgba(255, 255, 255, 0.08)",
          borderRadius: 999,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${safePct}%`,
            height: "100%",
            borderRadius: 999,
            background:
              accent || "linear-gradient(90deg, #ff4b4b 0%, #ff8585 100%)",
            boxShadow: "0 0 10px rgba(255, 75, 75, 0.35)",
            transition: "width 0.3s ease",
          }}
        />
      </div>
    </div>
  );
}

export default function SystemCore({ telemetry }) {
  if (!telemetry) {
    return (
      <div
        className="card"
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: 32,
          gap: 8,
          textAlign: "center",
        }}
      >
        <div
          style={{
            width: 10,
            height: 10,
            borderRadius: "50%",
            background: "#ff6b6b",
            boxShadow: "0 0 12px rgba(255, 107, 107, 0.8)",
          }}
        />
        <span style={{ color: "#94a3b8", fontSize: 13 }}>
          Waiting for host hardware telemetry…
        </span>
      </div>
    );
  }

  const gpuList =
    Array.isArray(telemetry.gpus) && telemetry.gpus.length > 0
      ? telemetry.gpus
      : [telemetry.gpu || {}];
  const disk = telemetry.disk;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Host Identity Header Tile */}
      <div
        className="card"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          background:
            "linear-gradient(135deg, rgba(255, 75, 75, 0.12) 0%, rgba(15, 23, 42, 0.72) 55%)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
          }}
        >
          <div>
            <div
              style={{
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: "0.08em",
                color: "#ff8585",
                marginBottom: 4,
              }}
            >
              HOST SYSTEM
            </div>
            <h3 style={{ margin: 0, fontSize: 18, color: "#ffffff" }}>
              {telemetry.deviceModel || telemetry.hostname || "Arc Host"}
            </h3>
          </div>
          {telemetry.arch && (
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                padding: "4px 8px",
                borderRadius: 999,
                background: "rgba(255, 255, 255, 0.08)",
                border: "1px solid rgba(148, 163, 184, 0.2)",
                color: "#e2e8f0",
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              }}
            >
              {telemetry.arch}
            </span>
          )}
        </div>

        <div style={{ fontSize: 12, color: "#94a3b8" }}>
          {telemetry.hostname}
          {telemetry.osName ? ` • ${telemetry.osName}` : ""}
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 8,
            marginTop: 4,
          }}
        >
          <div
            style={{
              background: "rgba(2, 6, 23, 0.45)",
              border: "1px solid rgba(148, 163, 184, 0.12)",
              borderRadius: 12,
              padding: "8px 10px",
            }}
          >
            <div style={{ fontSize: 10, color: "#64748b", fontWeight: 700 }}>
              UPTIME
            </div>
            <div
              style={{
                fontSize: 13,
                color: "#f8fafc",
                fontWeight: 700,
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                marginTop: 2,
              }}
            >
              {formatUptime(telemetry.uptimeSec)}
            </div>
          </div>
          <div
            style={{
              background: "rgba(2, 6, 23, 0.45)",
              border: "1px solid rgba(148, 163, 184, 0.12)",
              borderRadius: 12,
              padding: "8px 10px",
            }}
          >
            <div style={{ fontSize: 10, color: "#64748b", fontWeight: 700 }}>
              BOARD
            </div>
            <div
              style={{
                fontSize: 12,
                color: "#f8fafc",
                fontWeight: 600,
                marginTop: 2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {telemetry.motherboard || "Unknown"}
            </div>
          </div>
        </div>
      </div>

      {/* Compute: CPU / RAM / Storage */}
      <div className="card">
        <div
          style={{
            fontSize: 10,
            fontWeight: 700,
            letterSpacing: "0.08em",
            color: "#94a3b8",
            marginBottom: 4,
          }}
        >
          COMPUTE &amp; MEMORY
        </div>

        <MetricBar
          label={
            `CPU${telemetry.cpuName ? ` • ${telemetry.cpuName}` : ""}` +
            (telemetry.cpuCores
              ? ` (${telemetry.cpuCores}C/${telemetry.cpuThreads || telemetry.cpuCores}T)`
              : "")
          }
          value={`${telemetry.cpuPct ?? 0}%`}
          pct={telemetry.cpuPct ?? 0}
          accent="linear-gradient(90deg, #38bdf8 0%, #818cf8 100%)"
        />

        <MetricBar
          label="Host RAM"
          value={
            telemetry.ramTotalGB
              ? `${telemetry.ramUsedGB} / ${telemetry.ramTotalGB} GB (${telemetry.ramPct}%)`
              : `${telemetry.ramPct ?? 0}%`
          }
          pct={telemetry.ramPct ?? 0}
          accent="linear-gradient(90deg, #ff4b4b 0%, #ff8585 100%)"
        />

        {disk && (
          <MetricBar
            label={`Storage (${disk.mount})`}
            value={`${disk.usedGB} / ${disk.totalGB} GB (${disk.pct}%)`}
            pct={disk.pct ?? 0}
            accent="linear-gradient(90deg, #34d399 0%, #10b981 100%)"
          />
        )}
      </div>

      {/* All Detected GPUs */}
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div
          style={{
            fontSize: 10,
            fontWeight: 700,
            letterSpacing: "0.08em",
            color: "#94a3b8",
          }}
        >
          GRAPHICS PROCESSORS ({gpuList.length})
        </div>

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
                borderRadius: 14,
                background: "rgba(2, 6, 23, 0.5)",
                border: "1px solid rgba(148, 163, 184, 0.14)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span
                  style={{
                    fontWeight: 700,
                    fontSize: 13,
                    color: "#f8fafc",
                  }}
                >
                  {g?.name || "Unknown GPU"}
                </span>
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: "3px 8px",
                    borderRadius: 999,
                    background:
                      g?.type === "Dedicated GPU"
                        ? "rgba(255, 75, 75, 0.18)"
                        : "rgba(148, 163, 184, 0.15)",
                    color:
                      g?.type === "Dedicated GPU" ? "#ff8585" : "#cbd5e1",
                    whiteSpace: "nowrap",
                  }}
                >
                  {g?.type || "GPU"}
                  {g?.temp !== null && g?.temp !== undefined
                    ? ` • ${g.temp}°C`
                    : ""}
                </span>
              </div>

              {g?.util !== null && g?.util !== undefined && (
                <MetricBar
                  label="GPU Usage"
                  value={`${g.util}%`}
                  pct={g.util}
                  accent="linear-gradient(90deg, #f59e0b 0%, #ff6b6b 100%)"
                />
              )}

              <MetricBar
                label="VRAM"
                value={
                  hasUsed && total > 0
                    ? `${used} / ${total} MB`
                    : total > 0
                    ? `${total} MB`
                    : "Shared Memory"
                }
                pct={total > 0 && hasUsed ? pct : 0}
                accent="linear-gradient(90deg, #a78bfa 0%, #6366f1 100%)"
              />

              {g?.driver && (
                <div
                  style={{
                    marginTop: 8,
                    fontSize: 11,
                    color: "#64748b",
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  }}
                >
                  Driver {g.driver}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}