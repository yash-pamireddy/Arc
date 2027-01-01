import { createClient } from "@supabase/supabase-js";
import os from "os";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { exec, execFile } from "child_process";

// --- CONFIG ---
const SUPABASE_URL = process.env.SUPABASE_URL || "https://scbfdpimfwocuydlphxs.supabase.co";
const SUPABASE_KEY = process.env.SUPABASE_KEY || "sb_publishable_01wDy1i9P4sGrdHeAOJJ2A_EXG1DCSh";

const ID_FILE = path.resolve("C:\\Arc\\Arc-Server\\device-id.json");
const OS_ROOT = path.resolve("C:\\Arc\\Arc-Server\\root");
const APPS_DIR = path.join(OS_ROOT, "apps");
const FILES_ROOT = path.join(OS_ROOT, "files"); // Locked sandbox for mobile #files

["home", "apps", "files", "tmp"].forEach((d) =>
  fs.mkdirSync(path.join(OS_ROOT, d), { recursive: true })
);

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
    JSON.stringify({ deviceId, hostname: os.hostname(), createdAt: new Date().toISOString() }, null, 2)
  );
  return deviceId;
}

const DEVICE_ID = getOrCreateDeviceId();
const CHANNEL_NAME = `arc-gw-${DEVICE_ID.toLowerCase()}`;

// --- GATEWAY OPCODES (Discord-style protocol) ---
const OP = {
  HEARTBEAT: 1,
  IDENTIFY: 2,
  DISPATCH: 3,
};

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
const channel = supabase.channel(CHANNEL_NAME, {
  config: { private: false, broadcast: { self: false, ack: false } },
});

const sendGW = (op, t, d, id = null) =>
  channel.send({
    type: "broadcast",
    event: "gw",
    payload: { op, t, d, id, ts: Date.now() },
  });

// --- SANDBOXED FILE HELPERS (Strictly root\files only) ---
function toVirtualPath(realPath) {
  const rel = path.relative(FILES_ROOT, realPath).replace(/\\/g, "/");
  return rel ? "/" + rel : "/";
}

function toRealPath(virtualPath) {
  const clean = String(virtualPath || "/").replace(/^\/+/, "");
  const resolved = path.resolve(FILES_ROOT, clean);
  const rel = path.relative(FILES_ROOT, resolved);
  return rel.startsWith("..") || path.isAbsolute(rel) ? FILES_ROOT : resolved;
}

function listFiles(virtualPath = "/") {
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

function getInstalledApps() {
  return fs
    .readdirSync(APPS_DIR)
    .filter((f) => f.endsWith(".arc"))
    .map((file) => {
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(APPS_DIR, file), "utf8"));
        return {
          file,
          id: pkg.id || file,
          name: pkg.name || file.replace(/\.arc$/i, ""),
          version: pkg.version || "1.0.0",
          icon: pkg.icon || "📦",
          binary: pkg.binary || "",
          description: pkg.description || "",
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

// --- TELEMETRY / HEARTBEAT ---
let heartbeatTimer = null;
let isOnline = false;
let lastCpu = os.cpus().map((c) => c.times);

function getCpuPct() {
  const curr = os.cpus().map((c) => c.times);
  let idle = 0;
  let total = 0;
  for (let i = 0; i < curr.length; i++) {
    const p = lastCpu[i] || curr[i];
    const c = curr[i];
    const pT = p.user + p.nice + p.sys + p.idle + p.irq;
    const cT = c.user + c.nice + c.sys + c.idle + c.irq;
    idle += c.idle - p.idle;
    total += cT - pT;
  }
  lastCpu = curr;
  return total <= 0 ? 0 : Math.max(0, Math.min(100, Math.round(((total - idle) / total) * 100)));
}

function execAsync(cmd, timeout = 2000) {
  return new Promise((resolve) => {
    exec(cmd, { timeout, maxBuffer: 1024 * 512 }, (err, stdout) =>
      resolve(err ? "" : String(stdout || "").trim())
    );
  });
}

async function buildHeartbeat() {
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
    deviceId: DEVICE_ID,
    hostname: os.hostname(),
    time: new Date().toLocaleTimeString([], { hour12: false }),
    cpuPct: getCpuPct(),
    ramUsedGB: +(usedMem / 1024 ** 3).toFixed(1),
    ramTotalGB: +(totalMem / 1024 ** 3).toFixed(1),
    ramPct: Math.round((usedMem / totalMem) * 100),
    gpu,
  };
}

async function heartbeatLoop() {
  if (!isOnline) return;
  try {
    sendGW(OP.HEARTBEAT, "HEARTBEAT_ACK", await buildHeartbeat());
  } catch {}
  heartbeatTimer = setTimeout(heartbeatLoop, 1500);
}

// --- INCOMING GATEWAY DISPATCHER ---
channel.on("broadcast", { event: "gw" }, ({ payload }) => {
  if (!payload || typeof payload !== "object") return;
  const { op, t, d = {}, id = null } = payload;

  // Client handshake -> reply with READY (host info + installed apps)
  if (op === OP.IDENTIFY && t === "HELLO") {
    sendGW(OP.DISPATCH, "READY", {
      deviceId: DEVICE_ID,
      hostname: os.hostname(),
      apps: getInstalledApps(),
    }, id);
    return;
  }

  if (op !== OP.DISPATCH) return;

  switch (t) {
    case "APPS_LIST":
      sendGW(OP.DISPATCH, "APPS_STATE", { apps: getInstalledApps() }, id);
      break;

    case "APP_EXEC": {
      const safeBin = path.basename(String(d.binary || ""));
      const binPath = path.join(APPS_DIR, safeBin);
      if (!safeBin || !fs.existsSync(binPath)) {
        sendGW(OP.DISPATCH, "APP_RESULT", { ok: false, output: `ERROR: Missing ${safeBin}` }, id);
        return;
      }
      const args = Array.isArray(d.args) ? d.args.map(String) : [];
      execFile(binPath, args, { cwd: APPS_DIR, timeout: 3000 }, (err, stdout, stderr) => {
        const out = (stdout || stderr || (err ? err.message : "")).trim();
        sendGW(OP.DISPATCH, "APP_RESULT", { ok: !err, output: out || "0" }, id);
      });
      break;
    }

    case "FILES_LIST":
      sendGW(OP.DISPATCH, "FILES_STATE", listFiles(d.path || "/"), id);
      break;

    case "SHELL_EXEC": {
      const cmd = String(d.cmd || "").trim();
      const blocked = ["format ", "diskpart", "rmdir /s", "del /f /s", "reg delete"];
      if (!cmd) return;
      if (blocked.some((b) => cmd.toLowerCase().includes(b))) {
        sendGW(OP.DISPATCH, "SHELL_OUTPUT", { output: "Blocked: outside Arc sandbox." }, id);
        return;
      }
      exec(cmd, { cwd: FILES_ROOT, timeout: 5000, maxBuffer: 1024 * 200 }, (err, stdout, stderr) => {
        sendGW(OP.DISPATCH, "SHELL_OUTPUT", {
          output: (stdout || stderr || (err ? err.message : "(no output)")).trim(),
        }, id);
      });
      break;
    }

    default:
      break;
  }
});

channel.subscribe((status) => {
  console.log(`[Arc Gateway] Supabase: ${status}`);
  if (status === "SUBSCRIBED") {
    isOnline = true;
    console.log("========================================");
    console.log(`  [Arc Gateway Host ONLINE]`);
    console.log(`  Device Code : ${DEVICE_ID}`);
    console.log(`  Files Root  : ${FILES_ROOT}`);
    console.log("========================================");
    heartbeatLoop();
  } else if (["CLOSED", "CHANNEL_ERROR", "TIMED_OUT"].includes(status)) {
    isOnline = false;
    clearTimeout(heartbeatTimer);
  }
});

process.on("SIGINT", async () => {
  isOnline = false;
  clearTimeout(heartbeatTimer);
  await supabase.removeChannel(channel);
  process.exit(0);
});