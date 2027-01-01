import { createClient } from "@supabase/supabase-js";
import os from "os";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { exec } from "child_process";

// --- SUPABASE CONFIG ---
const SUPABASE_URL = process.env.SUPABASE_URL || "https://scbfdpimfwocuydlphxs.supabase.co";
const SUPABASE_KEY = process.env.SUPABASE_KEY || "sb_publishable_01wDy1i9P4sGrdHeAOJJ2A_EXG1DCSh";

// --- ONE-TIME PERSISTENT DEVICE ID ---
const ID_FILE = path.resolve("C:\\Arc\\Arc-Server\\device-id.json");

function getOrCreateDeviceId() {
  if (fs.existsSync(ID_FILE)) {
    try {
      const saved = JSON.parse(fs.readFileSync(ID_FILE, "utf8"));
      if (saved?.deviceId) return saved.deviceId;
    } catch {
      // recreate if file is corrupted
    }
  }
  const raw = crypto.randomBytes(4).toString("hex").toUpperCase();
  const deviceId = `ARC-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
  fs.mkdirSync(path.dirname(ID_FILE), { recursive: true });
  fs.writeFileSync(
    ID_FILE,
    JSON.stringify(
      {
        deviceId,
        hostname: os.hostname(),
        createdAt: new Date().toISOString(),
      },
      null,
      2
    )
  );
  return deviceId;
}

const DEVICE_ID = getOrCreateDeviceId();
const CHANNEL_NAME = `arc-dev-${DEVICE_ID.toLowerCase()}`;

// Isolated sandbox inside C:\Arc\Arc-Server\root
const OS_ROOT = path.resolve("C:\\Arc\\Arc-Server\\root");
["home", "apps", "files", "tmp"].forEach((d) =>
  fs.mkdirSync(path.join(OS_ROOT, d), { recursive: true })
);

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
const channel = supabase.channel(CHANNEL_NAME, {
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
    const entries = fs.readdirSync(realPath, { withFileTypes: true }).slice(0, 100);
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
    deviceId: DEVICE_ID,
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

// Handle sandboxed commands from Arc-OS (no mouse/keyboard host control)
channel.on("broadcast", { event: "cmd" }, async ({ payload }) => {
  if (!payload || typeof payload !== "object") return;

  try {
    // 1. Sandboxed shell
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

    // 2. List directory
    if (payload.type === "list_files") {
      sendRes({ type: "files_result", ...listDir(payload.path) });
      return;
    }

    // 3. Create folder
    if (payload.type === "create_folder" && typeof payload.name === "string") {
      const folderName = path.basename(payload.name.trim());
      if (!folderName) return;
      const target = toRealPath(path.posix.join(payload.path || "/", folderName));
      fs.mkdirSync(target, { recursive: true });
      sendRes({ type: "files_result", ...listDir(payload.path) });
      return;
    }

    // 4. Create or overwrite file
    if (payload.type === "write_file" && typeof payload.path === "string") {
      const target = toRealPath(payload.path);
      if (target === OS_ROOT) return;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, String(payload.content ?? ""), "utf8");
      const parentVirtual = path.posix.dirname(toVirtualPath(target));
      sendRes({
        type: "file_saved",
        path: toVirtualPath(target),
        ...listDir(parentVirtual),
      });
      return;
    }

    // 5. Read file
    if (payload.type === "read_file" && typeof payload.path === "string") {
      const target = toRealPath(payload.path);
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        sendRes({ type: "file_content", path: payload.path, content: "", error: "File not found." });
        return;
      }
      const content = fs.readFileSync(target, "utf8");
      sendRes({ type: "file_content", path: toVirtualPath(target), content });
      return;
    }

    // 6. Delete file or folder inside sandbox
    if (payload.type === "delete_entry" && typeof payload.path === "string") {
      const target = toRealPath(payload.path);
      if (target === OS_ROOT) return;
      if (fs.existsSync(target)) {
        fs.rmSync(target, { recursive: true, force: true });
      }
      const parentVirtual = path.posix.dirname(toVirtualPath(target));
      sendRes({ type: "files_result", ...listDir(parentVirtual) });
      return;
    }
  } catch (err) {
    console.error("[Arc Server] Command error:", err.message);
    sendRes({ type: "error", message: err.message });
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
    console.log("========================================");
    console.log(`  [Arc Server] ONLINE (Sandbox Mode)`);
    console.log(`  Hostname  : ${os.hostname()}`);
    console.log(`  Device ID : ${DEVICE_ID}`);
    console.log(`  Channel   : ${CHANNEL_NAME}`);
    console.log(`  Sandbox   : ${OS_ROOT}`);
    console.log("========================================");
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