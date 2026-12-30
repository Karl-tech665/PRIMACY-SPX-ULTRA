"use strict";
/* PRIMACY SPX ULTRA v2.1.2 fix67 — license loader.
 * This public file contains NO bot runtime/source. At startup it
 * fetches the encrypted runtime bundle from Karl's license server,
 * decrypts it in memory only, and runs it from a virtual in-memory
 * filesystem. Nothing is extracted to disk (only bot state such as
 * sessions/database JSON is written, under ./primacy-state).
 * No token or extra variable is needed for deployers.
 * Optional override: LICENSE_URL=https://your-license-server
 * Honest limit: code running on a deployer's host can be inspected
 * by a determined host owner; this removes the extracted source
 * files and casual copying, it is not absolute protection. */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const Module = require("module");
const vm = require("vm");

const FIX = 67;
const VERSION = "2.1.2";
const DEFAULT_LICENSE_URL = "https://primacy-license.onrender.com";
const ROOT = __dirname;
const VROOT = path.join(ROOT, ".primacy-virtual"); // never created on disk
const STATE = path.join(ROOT, "primacy-state");

/* Bundle key, split so it is not one searchable string. Rotating it
 * means rebuilding this loader and setting BUNDLE_KEY on the
 * license server to the same new value. */
const _k = ["c1094f83d1763ec5", "21c3acd6e0d2743d", "4d988ab800a6d32f", "6e59a51319a775f8"];
function bundleKey() {
  const raw = process.env.BUNDLE_KEY || _k.join("");
  return /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex")
    : crypto.createHash("sha256").update(raw).digest();
}

/* Anti-debug: refuse to load the runtime under an inspector.
 * A host owner can remove this check from the public loader, so
 * it raises the bar, it does not make extraction impossible. */
function antiDebug() {
  try {
    const inspector = require("inspector");
    if (inspector.url()) return true;
  } catch {}
  return process.execArgv.some((a) => /^--inspect/.test(a) || a === "--debug" || /^--debug-/.test(a));
}

/* ---------- supervisor parent (restart/update/crash recovery) ---------- */
function supervise() {
  const { spawn } = require("child_process");
  let crashes = 0, child = null, stopping = false, killTimer = null, startedAt = 0;
  const log = (m) => console.log("[SUPERVISOR] " + m);
  function spawnChild() {
    const args = process.execArgv.filter((a) => !/^--inspect(-brk)?(=|$)/.test(a))
      .concat([__filename], process.argv.slice(2));
    startedAt = Date.now();
    child = spawn(process.execPath, args, {
      stdio: "inherit",
      env: Object.assign({}, process.env, { PRIMACY_SUPERVISED: "1" }),
    });
    log("child started pid=" + child.pid);
    let settled = false;
    child.on("error", (e) => { if (!settled) { settled = true; log("spawn error: " + e.message); onExit(null, null); } });
    child.on("exit", (c, s) => { if (!settled) { settled = true; onExit(c, s); } });
  }
  function onExit(code, signal) {
    const uptime = Date.now() - startedAt;
    child = null;
    if (killTimer) { clearTimeout(killTimer); killTimer = null; }
    log("child exited code=" + code + " signal=" + signal + " uptime=" + Math.round(uptime / 1000) + "s");
    if (stopping) return process.exit(typeof code === "number" ? code : 0);
    if (code === 0) return process.exit(0);
    if (code === 75) { crashes = 0; log("restart requested, respawning in 1s"); return setTimeout(spawnChild, 1000); }
    if (uptime >= 60000) crashes = 0;
    if (++crashes > 10) { log("giving up after " + crashes + " crashes"); return process.exit(1); }
    const delay = Math.min(60, Math.pow(2, crashes));
    log("crash " + crashes + "/10, respawning in " + delay + "s");
    setTimeout(spawnChild, delay * 1000);
  }
  function onSignal(sig) {
    if (stopping) { if (child) try { child.kill("SIGKILL"); } catch {} else process.exit(1); return; }
    stopping = true;
    if (!child) return process.exit(0);
    try { child.kill(sig); } catch {}
    killTimer = setTimeout(() => { if (child) try { child.kill("SIGKILL"); } catch {} }, 10000);
  }
  process.on("SIGTERM", () => onSignal("SIGTERM"));
  process.on("SIGINT", () => onSignal("SIGINT"));
  spawnChild();
}

/* ---------- fetch + decrypt bundle (memory only) ---------- */
async function fetchBundle() {
  const base = (process.env.LICENSE_URL || DEFAULT_LICENSE_URL).replace(/\/+$/, "");
  const url = base + "/bundle";
  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 30000);
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: { "x-primacy-version": VERSION, "x-primacy-fix": String(FIX), "user-agent": "PRIMACY-SPX-ULTRA/" + VERSION },
      }).finally(() => clearTimeout(t));
      if (!res.ok) throw new Error("license server HTTP " + res.status);
      const pkg = await res.json();
      if (!pkg || pkg.alg !== "aes-256-gcm" || !pkg.iv || !pkg.tag || !pkg.data)
        throw new Error("license server returned an invalid bundle");
      const decipher = crypto.createDecipheriv("aes-256-gcm", bundleKey(), Buffer.from(pkg.iv, "base64"));
      decipher.setAuthTag(Buffer.from(pkg.tag, "base64"));
      const plain = Buffer.concat([decipher.update(Buffer.from(pkg.data, "base64")), decipher.final()]);
      const payload = zlib.gunzipSync(plain).toString("utf8");
      const files = JSON.parse(payload);
      const sha = crypto.createHash("sha256").update(payload).digest("hex").slice(0, 12);
      if (pkg.bundle && pkg.bundle !== sha) throw new Error("bundle checksum mismatch");
      console.log("[LICENSE] runtime loaded in memory. bundle=" + sha + " fix=" + (pkg.fix || FIX) + " files=" + Object.keys(files).length);
      return files;
    } catch (e) {
      lastErr = e;
      console.log("[LICENSE] attempt " + attempt + "/4 failed: " + (e && e.message));
      if (attempt < 4) await new Promise((r) => setTimeout(r, attempt * 3000));
    }
  }
  throw new Error(
    "PRIMACY could not load its runtime from the license server (" + url + "): " +
    (lastErr && lastErr.message) +
    ". Check the license server is online, or set LICENSE_URL to the correct address. " +
    "No source files are bundled in this loader, so the bot cannot start offline."
  );
}

/* ---------- virtual in-memory filesystem ---------- */
const WRITABLE = /^(database\/|data\/|sessions\/|session\/|auth\/|auth_info\/|temp\/|config\/settings\.json$)/;
function installVirtualFs(files) {
  /* Encrypted memory only: each file is re-encrypted under a
   * random per-process key and the plaintext payload is wiped.
   * Plaintext exists only briefly while a module compiles or an
   * asset is read. */
  const ephKey = crypto.randomBytes(32);
  const mem = new Map(); // rel -> {iv,tag,data} ciphertext
  for (const [rel, b64] of Object.entries(files)) {
    const plain = Buffer.from(b64, "base64");
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", ephKey, iv);
    const data = Buffer.concat([c.update(plain), c.final()]);
    plain.fill(0);
    mem.set(rel.replace(/\\/g, "/"), { iv, tag: c.getAuthTag(), data });
  }
  const decrypt = (rel) => {
    const e = mem.get(rel);
    if (!e) return null;
    const d = crypto.createDecipheriv("aes-256-gcm", ephKey, e.iv);
    d.setAuthTag(e.tag);
    return Buffer.concat([d.update(e.data), d.final()]);
  };
  const dirs = new Set([""]);
  for (const rel of mem.keys()) {
    let d = path.posix.dirname(rel);
    while (d && d !== ".") { dirs.add(d); d = path.posix.dirname(d); }
  }
  const toRel = (p) => {
    if (typeof p !== "string") return null;
    const abs = path.resolve(p);
    if (abs !== VROOT && !abs.startsWith(VROOT + path.sep)) return null;
    return path.relative(VROOT, abs).split(path.sep).join("/");
  };
  const statePath = (rel) => path.join(STATE, rel);
  const orig = {
    readFileSync: fs.readFileSync, readFile: fs.readFile, existsSync: fs.existsSync,
    readdirSync: fs.readdirSync, statSync: fs.statSync, writeFileSync: fs.writeFileSync,
    mkdirSync: fs.mkdirSync, createReadStream: fs.createReadStream, promisesRead: fs.promises.readFile,
  };
  function readMem(rel, options) {
    if (WRITABLE.test(rel)) { try { const b = orig.readFileSync(statePath(rel)); return enc(b, options); } catch {} }
    const b = decrypt(rel);
    if (!b) { const e = new Error("ENOENT: no such file, open '" + path.join(VROOT, rel) + "'"); e.code = "ENOENT"; throw e; }
    return enc(b, options);
  }
  function enc(b, options) {
    const e = typeof options === "string" ? options : options && options.encoding;
    return e ? b.toString(e) : b;
  }
  fs.readFileSync = function (p, options) { const r = toRel(p); return r === null ? orig.readFileSync.apply(fs, arguments) : readMem(r, options); };
  fs.readFile = function (p, options, cb) {
    const r = toRel(p);
    if (r === null) return orig.readFile.apply(fs, arguments);
    if (typeof options === "function") { cb = options; options = undefined; }
    process.nextTick(() => { try { cb(null, readMem(r, options)); } catch (e) { cb(e); } });
  };
  fs.promises.readFile = async function (p, options) { const r = toRel(p); return r === null ? orig.promisesRead.apply(fs.promises, arguments) : readMem(r, options); };
  fs.existsSync = function (p) {
    const r = toRel(p);
    if (r === null) return orig.existsSync(p);
    return mem.has(r) || dirs.has(r) || (WRITABLE.test(r) && orig.existsSync(statePath(r)));
  };
  fs.readdirSync = function (p, options) {
    const r = toRel(p);
    if (r === null) return orig.readdirSync.apply(fs, arguments);
    const prefix = r ? r + "/" : "";
    const names = new Set();
    for (const rel of mem.keys()) if (rel.startsWith(prefix)) { const rest = rel.slice(prefix.length); if (rest) names.add(rest.split("/")[0]); }
    try { for (const n of orig.readdirSync(statePath(r))) names.add(n); } catch {}
    if (!names.size && !dirs.has(r)) { const e = new Error("ENOENT: scandir '" + p + "'"); e.code = "ENOENT"; throw e; }
    const list = [...names].sort();
    return options && options.withFileTypes
      ? list.map((n) => ({ name: n, isDirectory: () => dirs.has(prefix + n) || orig.existsSync(statePath(prefix + n)) && orig.statSync(statePath(prefix + n)).isDirectory(), isFile: () => mem.has(prefix + n) }))
      : list;
  };
  fs.statSync = function (p, options) {
    const r = toRel(p);
    if (r === null) return orig.statSync.apply(fs, arguments);
    if (WRITABLE.test(r)) { try { return orig.statSync(statePath(r)); } catch {} }
    const entry = mem.get(r);
    const b = entry ? { length: entry.data.length } : null;
    const isDir = !b && dirs.has(r);
    if (!b && !isDir) { const e = new Error("ENOENT: stat '" + p + "'"); e.code = "ENOENT"; throw e; }
    return { isFile: () => !!b, isDirectory: () => isDir, size: b ? b.length : 0, mtime: new Date(0), ctime: new Date(0), atime: new Date(0) };
  };
  fs.writeFileSync = function (p, data, options) {
    const r = toRel(p);
    if (r === null) return orig.writeFileSync.apply(fs, arguments);
    const dest = statePath(r); // state writes go to real disk, never source
    orig.mkdirSync(path.dirname(dest), { recursive: true });
    return orig.writeFileSync(dest, data, options);
  };
  fs.mkdirSync = function (p, options) {
    const r = toRel(p);
    if (r === null) return orig.mkdirSync.apply(fs, arguments);
    return orig.mkdirSync(statePath(r), { recursive: true });
  };
  fs.createReadStream = function (p, options) {
    const r = toRel(p);
    if (r === null) return orig.createReadStream.apply(fs, arguments);
    const { Readable } = require("stream");
    return Readable.from([readMem(r)]);
  };

  /* Module loading from memory: relative requires inside the
   * virtual tree resolve to virtual files; bare specifiers
   * (baileys, express, ...) resolve normally from ROOT. */
  const cache = new Map();
  function resolveVirtual(request, parentFile) {
    let rel = null;
    if (request.startsWith("./") || request.startsWith("../")) {
      const base = parentFile && parentFile.startsWith(VROOT)
        ? path.posix.dirname(path.relative(VROOT, parentFile).split(path.sep).join("/"))
        : "";
      rel = path.posix.normalize(path.posix.join(base, request));
    } else if (path.isAbsolute(request) && toRel(request) !== null) {
      rel = toRel(request);
    } else return null;
    for (const cand of [rel, rel + ".js", rel + ".json", rel + "/index.js", rel + "/index.json"])
      if (mem.has(cand)) return cand;
    return null;
  }
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    const rel = resolveVirtual(String(request), parent && parent.filename);
    if (rel === null) return origLoad.apply(this, arguments);
    if (cache.has(rel)) return cache.get(rel).exports;
    const filename = path.join(VROOT, rel);
    const mod = new Module(filename, parent);
    mod.filename = filename;
    mod.paths = Module._nodeModulePaths(ROOT);
    cache.set(rel, mod);
    if (rel.endsWith(".json")) {
      mod.exports = JSON.parse(decrypt(rel).toString("utf8"));
      mod.loaded = true;
      return mod.exports;
    }
    /* Bytecode compile: build a V8 cached-data script, drop the
     * source string, then run the compiled wrapper. */
    let code = decrypt(rel).toString("utf8");
    const wrapped = "(function (exports, require, module, __filename, __dirname) { " + code + "\n})";
    code = null;
    const script = new vm.Script(wrapped, { filename, produceCachedData: true });
    const fn = script.runInThisContext({ filename });
    mod.exports = {};
    fn.call(mod.exports, mod.exports, Module.createRequire(filename), mod, filename, path.dirname(filename));
    mod.loaded = true;
    return mod.exports;
  };
  return mem;
}

/* Socket hook: primacy-baileys wrapper + view-once capture attach,
 * same behaviour as fix66, resolved from the virtual tree. */
function hookSocketCreation() {
  try {
    if (Module.__primacySocketHook) return;
    Module.__primacySocketHook = true;
    const origLoad = Module._load;
    Module._load = function (request) {
      const exports = origLoad.apply(this, arguments);
      try {
        if (/baileys/.test(String(request)) && !/primacy-baileys/.test(String(request)) &&
            exports && typeof exports === "object" && !exports.__primacyHooked) {
          exports.__primacyHooked = true;
          const wrap = (fn) => {
            if (typeof fn !== "function" || fn.__primacyWrapped) return fn;
            const wrapped = function () {
              let sock = null;
              try {
                const pb = require("@supreme_prime/primacy-baileys");
                const origMake = exports.makeWASocket, origDef = exports.default;
                exports.makeWASocket = fn;
                if (typeof origDef === "function") exports.default = fn;
                try { sock = pb.makeWASocket.apply(null, arguments); }
                finally { exports.makeWASocket = origMake; exports.default = origDef; }
                console.log("[HOOK] socket created via @supreme_prime/primacy-baileys");
              } catch (e) {
                console.log("[HOOK] primacy-baileys unavailable, direct Baileys socket: " + (e && (e.code || e.message)));
                sock = fn.apply(this, arguments);
                try { require(path.join(VROOT, "utils", "primacyBaileys")).ensurePrimacy(sock); } catch {}
              }
              try {
                require(path.join(VROOT, "utils", "vendorEvents")).attachCaptureListener(sock);
                console.log("[HOOK] capture attached at socket creation");
              } catch (e) { console.log("[HOOK] socket-creation attach failed: " + (e && e.message)); }
              return sock;
            };
            wrapped.__primacyWrapped = true;
            return wrapped;
          };
          if (exports.makeWASocket) exports.makeWASocket = wrap(exports.makeWASocket);
          if (exports.default && typeof exports.default === "function") exports.default = wrap(exports.default);
        }
      } catch {}
      return exports;
    };
  } catch (e) { console.log("[HOOK] socket hook install failed: " + (e && e.message)); }
}

async function main() {
  if (antiDebug()) throw new Error("PRIMACY will not start with a debugger/inspector attached. Remove --inspect and restart.");
  const t0 = Date.now();
  const files = await fetchBundle();
  installVirtualFs(files);
  for (const k of Object.keys(files)) delete files[k];
  console.log("Startup license check " + (Date.now() - t0) + "ms");
  if (process.env.PRIMACY_LICENSE_ONLY === "1") { console.log("License-only OK."); return; }
  hookSocketCreation();
  require(path.join(VROOT, "index.js"));
}

if (process.env.PRIMACY_SUPERVISED !== "1" &&
    process.env.PRIMACY_LICENSE_ONLY !== "1" &&
    process.env.PRIMACY_NO_SUPERVISOR !== "1") {
  supervise();
} else {
  main().catch((e) => { console.error("[LICENSE] " + e.message); process.exit(1); });
}
