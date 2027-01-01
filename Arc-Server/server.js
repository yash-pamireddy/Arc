import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { exec } from "child_process";
import { createClient } from "@supabase/supabase-js";
import "dotenv/config";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_ANON_KEY in .env");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// --- 1. One-time persistent Device ID ---
const ID_FILE = path.join(process.cwd(), "device-id.json");

function getOrCreateDeviceId() {
  if (fs.existsSync(ID_FILE)) {
    try {
      const saved = JSON.parse(fs.readFileSync(ID_FILE, "utf8"));
      if (saved?.deviceId) return saved.deviceId;
    } catch {
      // recreate if corrupted
    }
  }
  const raw = crypto.randomBytes(4).toString("hex").toUpperCase();
  const deviceId = `ARC-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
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
const SANDBOX_ROOT = path.resolve(process.env.ARC_ROOT || os.homedir());

console.log("========================================");
console.log("  ARC HOST SERVER ONLINE");
console.log("  Hostname :", os.hostname());
console.log("  Device ID:", DEVICE_ID);
console.log("  Channel  :", CHANNEL_NAME);
console.log("  Link this Device ID inside your Arc app");
console.log("========================================");

// --- 2. Helpers ---
function getGpuStats() {
  return new Promise((resolve) => {
    exec(
      "nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits",
      { timeout: 3000 },
      (err, stdout) => {
        if (err || !stdout.trim()) {
          return resolve({
            name: "No NVIDIA GPU detected",
            util: 0,
            memUsed: 0,
            memTotal: 1,
            temp: 0,
          });
        }
        const [name, util, memUsed, memTotal, temp] = stdout
          .trim()
          .split("\n")[0]
          .split(",")
          .map((s) => s.trim());
        resolve({
          name,
          util: Number(util) || 0,
          memUsed: Number(memUsed) || 0,
          memTotal: Number(memTotal) || 1,
          temp: Number(temp) || 0,
        });
      }
    );
  });
}

function getTelemetry(gpu) {
  const now = new Date();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const ramPct = Math.round(((totalMem - freeMem) / totalMem) * 100);

  return {
    type: "telemetry",
    deviceId: DEVICE_ID,
    hostname: os.hostname(),
    time: now.toTimeString().slice(0, 8),
    date: now.toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
    }),
    ramPct,
    gpu,
  };
}

function resolveSafePath(relPath = "/") {
  const cleaned = relPath.replace(/^\/+/, "");
  const full = path.resolve(SANDBOX_ROOT, cleaned);
  if (!full.startsWith(SANDBOX_ROOT)) return SANDBOX_ROOT;
  return full;
}

function toVirtualPath(fullPath) {
  const rel = path.relative(SANDBOX_ROOT, fullPath).replace(/\\/g, "/");
  return rel ? `/${rel}` : "/";
}

// --- 3. Supabase Realtime Channel ---
const channel = supabase.channel(CHANNEL_NAME, {
  config: { private: false, broadcast: { self: false } },
});

const reply = (payload) =>
  channel.send({ type: "broadcast", event: "res", payload });

channel.on("broadcast", { event: "cmd" }, ({ payload }) => {
  if (!payload) return;

  // Shell command
  if (payload.type === "term_exec" && payload.cmd) {
    exec(payload.cmd, { cwd: SANDBOX_ROOT, timeout: 15000 }, (err, stdout, stderr) => {
      const output = [stdout, stderr, err ? err.message : ""]
        .filter(Boolean)
        .join("\n")
        .trim();
      reply({ type: "term_result", output: output || "(no output)" });
    });
  }

  // File browser
  if (payload.type === "list_files") {
    const targetFull = resolveSafePath(payload.path || "/");
    try {
      const entries = fs.readdirSync(targetFull, { withFileTypes: true });
      const items = entries
        .map((e) => ({ name: e.name, isDir: e.isDirectory() }))
        .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
      const parentFull = path.dirname(targetFull);
      reply({
        type: "files_result",
        path: toVirtualPath(targetFull),
        parent: parentFull.startsWith(SANDBOX_ROOT) ? toVirtualPath(parentFull) : "/",
        items,
      });
    } catch (e) {
      reply({
        type: "files_result",
        path: toVirtualPath(targetFull),
        parent: "/",
        items: [],
        error: e.message,
      });
    }
  }

  // PC Bridge: Type text (Windows PowerShell SendKeys)
  if (payload.type === "type_text" && payload.value) {
    const safe = String(payload.value).replace(/'/g, "''");
    exec(
      `powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $ws.SendKeys('${safe}')"`,
      { timeout: 5000 }
    );
  }

  // PC Bridge: Mouse Click (Windows user32 mouse_event)
  if (payload.type === "mouse_click") {
    const isRight = payload.button === "right";
    const down = isRight ? 0x0008 : 0x0002;
    const up = isRight ? 0x0010 : 0x0004;
    const ps = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(int flags,int dx,int dy,int cButtons,int info);' -Name U -Namespace W; [W.U]::mouse_event(${down},0,0,0,0); [W.U]::mouse_event(${up},0,0,0,0);`;
    exec(`powershell -NoProfile -Command "${ps}"`, { timeout: 5000 });
  }
});

channel.subscribe((status) => {
  console.log("Realtime status:", status);
  if (status === "SUBSCRIBED") {
    const push = async () => {
      const gpu = await getGpuStats();
      reply(getTelemetry(gpu));
    };
    push();
    setInterval(push, 2000);
  }
});