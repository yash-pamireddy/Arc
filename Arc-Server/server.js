import { createClient } from "@supabase/supabase-js";
import os from "os";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { exec, execFile } from "child_process";

// --- SUPABASE CONFIG ---
const SUPABASE_URL = process.env.SUPABASE_URL || "https://scbfdpimfwocuydlphxs.supabase.co";
const SUPABASE_KEY = process.env.SUPABASE_KEY || "sb_publishable_01wDy1i9P4sGrdHeAOJJ2A_EXG1DCSh";

// --- ONE-TIME PERSISTENT DEVICE ID ---
const ID_FILE = path.resolve("C:\\Arc\\Arc-Server\\device-id.json");

function getOrCreateDeviceId() {
  if (fs.existsSync(ID_FILE)) {
    try {
      const saved = JSON.parse(fs.readFileSync(ID_FILE, "utf8"));
      if (saved?.deviceId) return String(saved.deviceId).toUpperCase();
    } catch {}
  }
  const raw = crypto.randomBytes(4).toString("hex").toUpperCase();
  const deviceId = `ARC-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
  fs.mkdirSync(path.dirname(ID_FILE), { recursive: true });
  fs.writeFileSync(
    ID_FILE,
    JSON.stringify(
      { deviceId, hostname: os.hostname(), createdAt: new Date().toISOString() },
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
const APPS_DIR = path.join(OS_ROOT, "apps");
["home", "apps", "files", "tmp"].forEach((d) =>
  fs.mkdirSync(path.join(OS_ROOT, d), { recursive: true })
);

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
const channel = supabase.channel(CHANNEL_NAME, {
  config: { private: false, broadcast: { self: false, ack: false } },
});

const sendRes = (payload) => channel.send({ type: "broadcast", event: "res", payload });

let telemetryTimer = null;
let isSubscribed = false;
let lastCpuTimes = os.cpus().map((c) => c.times);

function getCpuUsagePct() {
  const current = os.cpus().map((c) => c.times);
  let idleDiff = 0;
  let totalDiff = 0;
  for (let i = 0; i < current.length; i++) {
    const prev = lastCpuTimes[i] || current[i];
    const curr = current[i];
    const prevTotal = prev.user + prev.nice + prev.sys + prev.idle + prev.irq;
    const currTotal = curr.user + curr.nice + curr.sys + curr.idle + curr.irq;
    idleDiff += curr.idle - prev.idle;
    totalDiff += currTotal - prevTotal;
  }
  lastCpuTimes = current;
  if (totalDiff <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round(((totalDiff - idleDiff) / totalDiff) * 100)));
}

function execAsync(cmd, timeout = 2000) {
  return new Promise((resolve) => {
    exec(cmd, { timeout, maxBuffer: 1024 * 512 }, (err, stdout) => {
      if (err) return resolve("");
      resolve(String(stdout || "").trim());
    });
  });
}

async function buildTelemetry() {
  const totalMem = os.totalmem();
  const usedMem = totalMem - os.freemem();
  const nv = await execAsync(
    "nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits"
  );
  let gpu = { name: "GPU", util: 0, memUsed: 0, memTotal: 1, temp: 0 };
  if (nv) {
    const [name, util, memUsed, memTotal, temp] = nv.split("\n")[0].trim().split(",").map((s) => s.trim());
    gpu = {
      name,
      util: Number(util) || 0,
      memUsed: Number(memUsed) || 0,
      memTotal: Math.max(Number(memTotal) || 1, 1),
      temp: Number(temp) || 0,
    };
  }
  return {
    type: "telemetry",
    deviceId: DEVICE_ID,
    time: new Date().toLocaleTimeString([], { hour12: false }),
    date: new Date().toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }),
    hostname: os.hostname(),
    cpuPct: getCpuUsagePct(),
    ramUsedGB: +(usedMem / 1024 ** 3).toFixed(1),
    ramTotalGB: +(totalMem / 1024 ** 3).toFixed(1),
    ramPct: Math.round((usedMem / totalMem) * 100),
    gpu,
  };
}

function toVirtualPath(realPath) {
  const rel = path.relative(OS_ROOT, realPath).replace(/\\/g, "/");
  return rel ? "/" + rel : "/";
}

function toRealPath(virtualPath) {
  const clean = String(virtualPath || "/").replace(/^\/+/, "");
  const resolved = path.resolve(OS_ROOT, clean);
  const rel = path.relative(OS_ROOT, resolved);
  return rel.startsWith("..") || path.isAbsolute(rel) ? OS_ROOT : resolved;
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

// --- COMMAND HANDLER ---
channel.on("broadcast", { event: "cmd" }, ({ payload }) => {
  if (!payload || typeof payload !== "object") return;

  // 1. List installed .arc apps
  if (payload.type === "list_arc_apps") {
    const files = fs.readdirSync(APPS_DIR).filter((f) => f.endsWith(".arc"));
    const apps = files
      .map((file) => {
        try {
          const pkg = JSON.parse(fs.readFileSync(path.join(APPS_DIR, file), "utf8"));
          return {
            file,
            id: pkg.id || file,
            name: pkg.name || file.replace(/\.arc$/i, ""),
            version: pkg.version || "1.0.0",
            icon: pkg.icon || "📦",
            appType: pkg.type || "native_bin",
            binary: pkg.binary || "",
            description: pkg.description || "",
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    sendRes({ type: "arc_apps_list", apps });
    return;
  }

  // 2. Execute native binary (calc_native.exe) inside C:\Arc\Arc-Server\root\apps\
  if (payload.type === "exec_arc_native" && typeof payload.binary === "string") {
    const safeBin = path.basename(payload.binary);
    const binPath = path.join(APPS_DIR, safeBin);
    if (!fs.existsSync(binPath)) {
      sendRes({
        type: "arc_native_result",
        requestId: payload.requestId,
        output: `ERROR: Missing ${safeBin} in root\\apps.`,
      });
      return;
    }
    const args = Array.isArray(payload.args) ? payload.args.map(String) : [];
    execFile(binPath, args, { cwd: APPS_DIR, timeout: 3000 }, (err, stdout, stderr) => {
      const out = (stdout || stderr || (err ? err.message : "")).trim();
      sendRes({
        type: "arc_native_result",
        requestId: payload.requestId,
        output: out || "0",
      });
    });
    return;
  }

  // 3. Sandboxed shell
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

  // 4. File manager
  if (payload.type === "list_files") {
    sendRes({ type: "files_result", ...listDir(payload.path) });
  }
});

// Self-scheduling telemetry loop (prevents overlapping ticks)
async function telemetryLoop() {
  if (!isSubscribed) return;
  try {
    sendRes(await buildTelemetry());
  } catch {}
  telemetryTimer = setTimeout(telemetryLoop, 1500);
}

channel.subscribe((status) => {
  console.log(`[Arc Server] Supabase: ${status}`);
  if (status === "SUBSCRIBED") {
    isSubscribed = true;
    console.log("========================================");
    console.log(`  [Arc Host ONLINE]`);
    console.log(`  Device Code : ${DEVICE_ID}`);
    console.log(`  Apps Folder : ${APPS_DIR}`);
    console.log("========================================");
    telemetryLoop();
  } else if (["CLOSED", "CHANNEL_ERROR", "TIMED_OUT"].includes(status)) {
    isSubscribed = false;
    clearTimeout(telemetryTimer);
  }
});

process.on("SIGINT", async () => {
  isSubscribed = false;
  clearTimeout(telemetryTimer);
  await supabase.removeChannel(channel);
  process.exit(0);
});