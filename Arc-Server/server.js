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
let staticHardwareCache = null;

function execAsync(cmd, timeout = 5000) {
  return new Promise((resolve) => {
    exec(cmd, { timeout, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve("");
      resolve(String(stdout || "").trim());
    });
  });
}

function runPowerShellEncoded(script, timeout = 6000) {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return execAsync(`powershell -NoProfile -NonInteractive -EncodedCommand ${encoded}`, timeout);
}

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

// Fetch static hardware names once (CPU, ALL GPUs, Device Model, Motherboard, OS)
async function getStaticHardware() {
  if (staticHardwareCache) return staticHardwareCache;

  const cpus = os.cpus();
  const fallbackCpuName = cpus[0]?.model?.trim() || "Unknown CPU";
  let cpuName = fallbackCpuName;
  let cpuCores = cpus.length;
  let cpuThreads = cpus.length;
  let deviceModel = os.hostname();
  let motherboard = "Unknown";
  let osName = `${os.type()} ${os.release()}`;
  let allGpus = [];

  if (process.platform === "win32") {
    const psScript = `
      $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 Name, NumberOfCores, NumberOfLogicalProcessors
      $cs = Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer, Model
      $bb = Get-CimInstance Win32_BaseBoard | Select-Object Manufacturer, Product
      $os = Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version
      $gpus = @(Get-CimInstance Win32_VideoController | Where-Object { $_.Name } | ForEach-Object {
        @{
          name = $_.Name.Trim()
          vendor = if ($_.Name -match "NVIDIA|RTX|GTX") { "NVIDIA" } elseif ($_.Name -match "AMD|Radeon") { "AMD" } elseif ($_.Name -match "Intel") { "Intel" } else { "Other" }
          vramMB = if ($_.AdapterRAM -gt 0) { [math]::Round($_.AdapterRAM / 1MB) } else { 0 }
          driver = $_.DriverVersion
        }
      })
      @{
        cpuName = $cpu.Name
        cpuCores = $cpu.NumberOfCores
        cpuThreads = $cpu.NumberOfLogicalProcessors
        manufacturer = $cs.Manufacturer
        model = $cs.Model
        boardMfg = $bb.Manufacturer
        boardProduct = $bb.Product
        osCaption = $os.Caption
        osVersion = $os.Version
        gpus = $gpus
      } | ConvertTo-Json -Compress -Depth 4
    `;

    const raw = await runPowerShellEncoded(psScript, 7000);
    if (raw) {
      try {
        const info = JSON.parse(raw);
        if (info.cpuName) cpuName = String(info.cpuName).trim();
        if (info.cpuCores) cpuCores = Number(info.cpuCores);
        if (info.cpuThreads) cpuThreads = Number(info.cpuThreads);
        deviceModel = [info.manufacturer, info.model].filter(Boolean).join(" ").trim() || deviceModel;
        motherboard = [info.boardMfg, info.boardProduct].filter(Boolean).join(" ").trim() || motherboard;
        osName = [info.osCaption, info.osVersion].filter(Boolean).join(" ").trim() || osName;
        if (Array.isArray(info.gpus)) {
          allGpus = info.gpus;
        } else if (info.gpus && info.gpus.name) {
          allGpus = [info.gpus];
        }
      } catch {
        // keep fallbacks
      }
    }
  }

  staticHardwareCache = {
    hostname: os.hostname(),
    deviceModel,
    motherboard,
    osName,
    arch: os.arch(),
    cpuName,
    cpuCores,
    cpuThreads,
    allGpus,
  };

  return staticHardwareCache;
}

// Fast live NVIDIA GPU stats via nvidia-smi
async function getNvidiaStats() {
  const stdout = await execAsync(
    "nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits",
    1500
  );
  if (!stdout) return null;
  const [name, util, memUsed, memTotal, temp] = stdout
    .split("\n")[0]
    .trim()
    .split(",")
    .map((s) => s.trim());
  return {
    name,
    vendor: "NVIDIA",
    type: "Dedicated GPU",
    util: Number(util) || 0,
    memUsed: Number(memUsed) || 0,
    memTotal: Math.max(Number(memTotal) || 1, 1),
    temp: Number(temp) || 0,
  };
}

// Merge ALL GPUs (NVIDIA RTX + AMD Radeon / Intel iGPU) into a single detailed array
async function getAllGpuStats(staticGpus = []) {
  const nvidia = await getNvidiaStats();
  const merged = [];

  for (const g of staticGpus) {
    const isNvidia = /nvidia|rtx|gtx/i.test(g.name || "");
    const isAmd = /amd|radeon/i.test(g.name || "");
    const isIntel = /intel/i.test(g.name || "");

    if (isNvidia && nvidia) {
      merged.push({
        name: nvidia.name || g.name,
        vendor: "NVIDIA",
        type: "Dedicated GPU",
        util: nvidia.util,
        memUsed: nvidia.memUsed,
        memTotal: nvidia.memTotal,
        temp: nvidia.temp,
        driver: g.driver || "",
      });
    } else {
      merged.push({
        name: g.name,
        vendor: isAmd ? "AMD" : isIntel ? "Intel" : "Other",
        type: isAmd || isIntel ? "Integrated GPU" : "GPU",
        util: null,
        memUsed: null,
        memTotal: g.vramMB || 0,
        temp: null,
        driver: g.driver || "",
      });
    }
  }

  // If static list missed nvidia-smi GPU, still include it
  if (nvidia && !merged.some((m) => m.vendor === "NVIDIA")) {
    merged.unshift({ ...nvidia, driver: "" });
  }

  // Sort so Dedicated (RTX) is first, Integrated (AMD/Intel) is right below
  merged.sort((a, b) => (a.type === "Dedicated GPU" ? -1 : b.type === "Dedicated GPU" ? 1 : 0));
  return merged;
}

// Fast CPU usage delta calculation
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

// Optional disk usage for C: (Windows)
let diskCache = null;
let diskLastChecked = 0;
async function getMainDisk() {
  const now = Date.now();
  if (diskCache && now - diskLastChecked < 30000) return diskCache;
  diskLastChecked = now;

  if (process.platform === "win32") {
    const raw = await runPowerShellEncoded(
      `$d=Get-PSDrive C; @{used=[math]::Round($d.Used/1GB);free=[math]::Round($d.Free/1GB);total=[math]::Round(($d.Used+$d.Free)/1GB)} | ConvertTo-Json -Compress`,
      3000
    );
    if (raw) {
      try {
        const d = JSON.parse(raw);
        diskCache = {
          mount: "C:\\",
          usedGB: d.used || 0,
          totalGB: d.total || 0,
          pct: d.total > 0 ? Math.round((d.used / d.total) * 100) : 0,
        };
      } catch {
        // ignore
      }
    }
  }
  return diskCache;
}

async function buildTelemetry() {
  const hw = await getStaticHardware();
  const [gpus, disk] = await Promise.all([getAllGpuStats(hw.allGpus), getMainDisk()]);
  const primaryGpu = gpus[0] || {
    name: "GPU unavailable",
    vendor: "Unknown",
    util: 0,
    memUsed: 0,
    memTotal: 1,
    temp: 0,
  };
  const totalMem = os.totalmem();
  const usedMem = totalMem - os.freemem();

  return {
    type: "telemetry",
    deviceId: DEVICE_ID,
    time: new Date().toLocaleTimeString([], { hour12: false }),
    date: new Date().toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }),
    hostname: hw.hostname,
    deviceModel: hw.deviceModel,
    motherboard: hw.motherboard,
    osName: hw.osName,
    arch: hw.arch,
    uptimeSec: Math.floor(os.uptime()),
    cpuName: hw.cpuName,
    cpuCores: hw.cpuCores,
    cpuThreads: hw.cpuThreads,
    cpuPct: getCpuUsagePct(),
    ramUsedGB: +(usedMem / 1024 ** 3).toFixed(1),
    ramTotalGB: +(totalMem / 1024 ** 3).toFixed(1),
    ramPct: Math.round((usedMem / totalMem) * 100),
    disk,
    gpus,
    gpu: primaryGpu,
  };
}

function sendRes(payload) {
  channel.send({ type: "broadcast", event: "res", payload });
}

// Handle sandboxed commands from Arc-OS (no mouse/keyboard host control)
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

    if (payload.type === "create_folder" && typeof payload.name === "string") {
      const folderName = path.basename(payload.name.trim());
      if (!folderName) return;
      const target = toRealPath(path.posix.join(payload.path || "/", folderName));
      fs.mkdirSync(target, { recursive: true });
      sendRes({ type: "files_result", ...listDir(payload.path) });
      return;
    }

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

channel.subscribe(async (status) => {
  console.log(`[Arc Server] Supabase status: ${status}`);
  if (status === "SUBSCRIBED") {
    const hw = await getStaticHardware();
    console.log("========================================");
    console.log(`  [Arc Server] ONLINE (Sandbox Mode)`);
    console.log(`  Hostname    : ${hw.hostname}`);
    console.log(`  Device      : ${hw.deviceModel}`);
    console.log(`  Board       : ${hw.motherboard}`);
    console.log(`  CPU         : ${hw.cpuName} (${hw.cpuCores}C/${hw.cpuThreads}T)`);
    console.log(`  GPUs        : ${hw.allGpus.map((g) => g.name).join(" | ") || "None"}`);
    console.log(`  OS          : ${hw.osName}`);
    console.log(`  Device ID   : ${DEVICE_ID}`);
    console.log(`  Channel     : ${CHANNEL_NAME}`);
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