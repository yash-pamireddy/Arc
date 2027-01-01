import { createClient } from "@supabase/supabase-js";
import os from "os";
import fs from "fs";
import path from "path";
import { exec } from "child_process";
import { mouse, keyboard, Button } from "@nut-tree-fork/nut-js";

// --- SUPABASE CONFIG ---
const SUPABASE_URL = process.env.SUPABASE_URL || "https://scbfdpimfwocuydlphxs.supabase.co";
const SUPABASE_KEY = process.env.SUPABASE_KEY || "sb_publishable_01wDy1i9P4sGrdHeAOJJ2A_EXG1DCSh";
const ROOM_CODE = process.env.ARC_ROOM || "arc-karl-42";

// Isolated sandbox inside C:\Arc\Arc-Server\root
const OS_ROOT = path.resolve("C:\\Arc\\Arc-Server\\root");
["home", "apps", "files", "tmp"].forEach((d) =>
  fs.mkdirSync(path.join(OS_ROOT, d), { recursive: true })
);

mouse.config.autoDelayMs = 0;
keyboard.config.autoDelayMs = 0;

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
const channel = supabase.channel(ROOM_CODE, {
  config: {
    private: false,
    broadcast: { self: false, ack: false },
  },
});

let telemetryTimer = null;

function toVirtualPath(realPath) {
  const rel = path.relative(OS_ROOT, realPath).replace(/\\/g, "/");
  return rel ? "/" + rel : "/";
}

function toRealPath(virtualPath) {
  const clean = String(virtualPath || "/").replace(/^\/+/, "");
  const resolved = path.resolve(OS_ROOT, clean);
  const rel = path.relative(OS_ROOT, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return OS_ROOT;
  }
  return resolved;
}

function listDir(virtualPath) {
  const realPath = toRealPath(virtualPath);
  const vPath = toVirtualPath(realPath);
  const vParent = vPath === "/" ? "/" : path.posix.dirname(vPath);
  try {
    const entries = fs.readdirSync(realPath, { withFileTypes: true }).slice(0, 80);
    return {
      path: vPath,
      parent: vParent,
      items: entries
        .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
        .map((e) => ({ name: e.name, isDir: e.isDirectory() })),
    };
  } catch (err) {
    return { path: vPath, parent: vParent, items: [], error: err.message };
  }
}

function getGpuStats() {
  return new Promise((resolve) => {
    exec(
      "nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits",
      { timeout: 1500 },
      (err, stdout) => {
        if (err || !stdout.trim()) {
          return resolve({ name: "GPU unavailable", util: 0, memUsed: 0, memTotal: 1, temp: 0 });
        }
        const [name, util, memUsed, memTotal, temp] = stdout
          .trim()
          .split(",")
          .map((s) => s.trim());
        resolve({
          name,
          util: Number(util) || 0,
          memUsed: Number(memUsed) || 0,
          memTotal: Math.max(Number(memTotal) || 1, 1),
          temp: Number(temp) || 0,
        });
      }
    );
  });
}

async function buildTelemetry() {
  const gpu = await getGpuStats();
  const totalMem = os.totalmem();
  const usedMem = totalMem - os.freemem();
  return {
    type: "telemetry",
    time: new Date().toLocaleTimeString([], { hour12: false }),
    date: new Date().toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }),
    hostname: os.hostname(),
    cpuCores: os.cpus().length,
    ramPct: Math.round((usedMem / totalMem) * 100),
    gpu,
  };
}

function sendRes(payload) {
  channel.send({ type: "broadcast", event: "res", payload });
}

// Handle commands sent from Arc-OS (phone / arc.shadoeye.in)
channel.on("broadcast", { event: "cmd" }, async ({ payload }) => {
  if (!payload || typeof payload !== "object") return;

  try {
    if (payload.type === "term_exec" && typeof payload.cmd === "string") {
      const cmd = payload.cmd.trim();
      const blocked = ["format ", "diskpart", "rmdir /s", "del /f /s", "reg delete"];
      if (!cmd) return;
      if (blocked.some((b) => cmd.toLowerCase().includes(b))) {
        sendRes({ type: "term_result", output: "Blocked: outside Arc OS sandbox." });
        return;
      }
      exec(cmd, { cwd: OS_ROOT, timeout: 5000, maxBuffer: 1024 * 200 }, (err, stdout, stderr) => {
        sendRes({
          type: "term_result",
          output: (stdout || stderr || (err ? err.message : "(no output)")).trim(),
        });
      });
      return;
    }

    if (payload.type === "list_files") {
      sendRes({ type: "files_result", ...listDir(payload.path) });
      return;
    }

    if (payload.type === "mouse_click") {
      await mouse.click(payload.button === "right" ? Button.RIGHT : Button.LEFT);
      return;
    }

    if (payload.type === "type_text" && typeof payload.value === "string") {
      await keyboard.type(payload.value);
    }
  } catch (err) {
    console.error("[Arc Server] Command error:", err.message);
  }
});

function startTelemetryLoop() {
  if (telemetryTimer) clearInterval(telemetryTimer);
  telemetryTimer = setInterval(async () => {
    const telemetry = await buildTelemetry();
    sendRes(telemetry);
  }, 1000);
}

function stopTelemetryLoop() {
  if (telemetryTimer) {
    clearInterval(telemetryTimer);
    telemetryTimer = null;
  }
}

channel.subscribe((status) => {
  console.log(`[Arc Server] Supabase status: ${status}`);
  if (status === "SUBSCRIBED") {
    console.log(`[Arc Server] Online • Room: ${ROOM_CODE} • Sandbox: ${OS_ROOT}`);
    startTelemetryLoop();
  } else if (status === "CLOSED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
    stopTelemetryLoop();
  }
});

process.on("SIGINT", async () => {
  console.log("\n[Arc Server] Shutting down...");
  stopTelemetryLoop();
  await supabase.removeChannel(channel);
  process.exit(0);
});