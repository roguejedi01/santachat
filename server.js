"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");
const DATA_DIR = path.join(ROOT, "data");
const DATA_FILE = path.join(DATA_DIR, "santai.json");
const PORT = Number(process.env.PORT || 3000);
const MAX_BODY = 32 * 1024;

const KID_AUTH = "santai_kid";
const KID_SESSION = "santai_session";
const SANTA_AUTH = "santai_santa";

if (!process.env.SANTAI_WORKER) {
  supervise();
} else {
  startWorker();
}

function supervise() {
  let child = null;
  let stopping = false;

  const start = () => {
    child = spawn(process.execPath, [__filename], {
      stdio: "inherit",
      env: { ...process.env, SANTAI_WORKER: "1" },
    });
    child.on("exit", (code, signal) => {
      child = null;
      if (stopping) return;
      console.error(`SantAI stopped (${signal || code}). Restarting...`);
      setTimeout(start, 800);
    });
  };

  const stop = () => {
    stopping = true;
    if (child) child.kill("SIGTERM");
    else process.exit(0);
  };

  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  start();
}

function startWorker() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let db = loadDb();
  let saveChain = Promise.resolve();
  const attempts = new Map();

  process.on("uncaughtException", (err) => {
    console.error("SantAI recovered from an error:", err && err.stack ? err.stack : err);
  });
  process.on("unhandledRejection", (err) => {
    console.error("SantAI recovered from a rejected task:", err && err.stack ? err.stack : err);
  });

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error("Request failed:", err && err.stack ? err.stack : err);
      if (!res.headersSent) send(res, 500, { error: "Something went wrong. Try again." });
      else res.end();
    });
  });

  server.on("clientError", (_err, socket) => {
    try {
      socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    } catch {
      socket.destroy();
    }
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`SantAI is running.`);
    console.log(`Kids:     http://localhost:${PORT}/`);
    console.log(`Operator: http://localhost:${PORT}/santa`);
  });

  async function handle(req, res) {
    const url = new URL(req.url || "/", "http://localhost");
    const method = req.method || "GET";

    if ((method === "GET" || method === "HEAD") && (url.pathname === "/api/health" || url.pathname === "/healthz")) {
      return send(res, 200, { ok: true });
    }

    if (url.pathname.startsWith("/api/")) {
      return handleApi(req, res, url, method);
    }

    if (method !== "GET" && method !== "HEAD") {
      return send(res, 405, { error: "Method not allowed." });
    }

    return serveStatic(req, res, url.pathname);
  }

  async function handleApi(req, res, url, method) {
    const cookies = parseCookies(req.headers.cookie);
    const body = method === "POST" ? await readBody(req) : null;
    if (method === "POST" && body === null) return send(res, 400, { error: "That request could not be read." });

    if (method === "POST" && url.pathname === "/api/kid/login") {
      return login(req, res, "kid", body);
    }
    if (method === "POST" && url.pathname === "/api/santa/login") {
      return login(req, res, "santa", body);
    }
    if (method === "GET" && url.pathname === "/api/kid/me") {
      if (!hasRole(cookies[KID_AUTH], "kid")) return send(res, 200, { authed: false, joined: false });
      const session = sessionByKidToken(cookies[KID_SESSION]);
      if (!session) return send(res, 200, { authed: true, joined: false });
      const state = kidState(session, true);
      await saveDb();
      return send(res, 200, { authed: true, joined: true, state });
    }
    if (method === "GET" && url.pathname === "/api/santa/me") {
      return send(res, 200, { authed: hasRole(cookies[SANTA_AUTH], "santa") });
    }

    if (url.pathname.startsWith("/api/kid/")) {
      if (!hasRole(cookies[KID_AUTH], "kid")) return send(res, 401, { error: "Enter the family password first." });
      const session = sessionByKidToken(cookies[KID_SESSION]);

      if (method === "POST" && url.pathname === "/api/kid/join") {
        const firstName = cleanName(body && body.firstName);
        const familyName = cleanName(body && body.familyName);
        if (!firstName) return send(res, 400, { error: "Please tell Santa your first name." });
        const created = createKidSession(firstName, familyName);
        const reply = { ok: true, state: kidState(created, true) };
        await saveDb();
        return send(res, 200, reply, cookieHeader(req, KID_SESSION, created.kidToken));
      }

      if (!session) return send(res, 409, { error: "Tell Santa your name first." });

      if (method === "GET" && url.pathname === "/api/kid/state") {
        const state = kidState(session, true);
        await saveDb();
        return send(res, 200, { state });
      }
      if (method === "POST" && url.pathname === "/api/kid/message") {
        const text = cleanMessage(body && body.text);
        if (!text) return send(res, 400, { error: "Type a message first." });
        kidSend(session, text);
        const state = kidState(session, true);
        await saveDb();
        return send(res, 200, { state });
      }
      if (method === "POST" && url.pathname === "/api/kid/voice") {
        const on = body && typeof body.on === "boolean" ? body.on : !session.voice;
        session.voice = on;
        if (!on) session.speaking = false;
        session.rev += 1;
        const state = kidState(session, true);
        await saveDb();
        return send(res, 200, { state });
      }
    }

    if (url.pathname.startsWith("/api/santa/")) {
      if (!hasRole(cookies[SANTA_AUTH], "santa")) return send(res, 401, { error: "Santa password required." });

      if (method === "GET" && url.pathname === "/api/santa/overview") {
        const overview = listSessions();
        await saveDb();
        return send(res, 200, overview);
      }
      if (method === "POST" && url.pathname === "/api/santa/global") {
        if (body && typeof body.company === "string") {
          db.company = body.company.trim().slice(0, 40) || defaultCompany();
          for (const session of db.sessions) session.rev += 1;
        }
        if (body && typeof body.evilAll === "boolean") {
          db.evilAll = body.evilAll;
          for (const session of db.sessions) {
            session.evil = body.evilAll;
            session.rev += 1;
          }
        }
        await saveDb();
        return send(res, 200, listSessions());
      }

      const match = url.pathname.match(/^\/api\/santa\/session\/([^/]+)(?:\/(reply|queue|control))?$/);
      if (match) {
        const session = db.sessions.find((item) => item.id === decodeURIComponent(match[1]));
        if (!session) return send(res, 404, { error: "That chat is gone." });
        const actionPath = match[2] || "";

        if (method === "GET" && !actionPath) {
          flushQueue(session);
          if (url.searchParams.get("read") === "1") session.unread = 0;
          await saveDb();
          return send(res, 200, { session: santaSession(session) });
        }
        if (method === "POST" && actionPath === "reply") {
          const text = cleanMessage(body && body.text);
          if (!text) return send(res, 400, { error: "Type a reply first." });
          flushQueue(session);
          appendSanta(session, text);
          await saveDb();
          return send(res, 200, { session: santaSession(session) });
        }
        if (method === "POST" && actionPath === "queue") {
          if (body && body.cancel) {
            session.queuedText = null;
            session.queuedAt = null;
            session.rev += 1;
            await saveDb();
            return send(res, 200, { session: santaSession(session) });
          }
          const text = cleanMessage(body && body.text);
          const delay = Math.max(0, Number(body && body.delay) || 0);
          if (!text) return send(res, 400, { error: "Type a reply first." });
          if (delay <= 0) appendSanta(session, text);
          else {
            session.queuedText = text;
            session.queuedAt = Date.now() + Math.min(120, delay) * 1000;
            session.rev += 1;
          }
          await saveDb();
          return send(res, 200, { session: santaSession(session) });
        }
        if (method === "POST" && actionPath === "control") {
          const action = body && typeof body.action === "string" ? body.action : "";
          if (!controlSession(session, action, body && body.value)) {
            return send(res, 400, { error: "Could not update that chat." });
          }
          await saveDb();
          return send(res, 200, { session: santaSession(session) });
        }
      }
    }

    return send(res, 404, { error: "Not found." });
  }

  async function login(req, res, role, body) {
    const key = role + ":" + clientKey(req);
    if (tooManyAttempts(key)) return send(res, 429, { error: "Too many tries. Wait a few minutes." });
    const password = body && typeof body.password === "string" ? body.password : "";
    const expected = role === "kid" ? kidPassword() : santaPassword();
    const ok = passwordsMatch(password, expected);
    recordAttempt(key, ok);
    if (!ok) {
      return send(res, 401, { error: role === "kid" ? "That password is not on the Nice list." : "Wrong Santa password." });
    }
    const token = crypto.randomBytes(32).toString("hex");
    db.tokens[token] = { role, createdAt: Date.now() };
    await saveDb();
    const cookie = role === "kid" ? KID_AUTH : SANTA_AUTH;
    return send(res, 200, { ok: true }, cookieHeader(req, cookie, token));
  }

  function kidPassword() {
    return (process.env.KID_PASSWORD || "").trim() || "hohoho";
  }
  function santaPassword() {
    return (process.env.SANTA_PASSWORD || "").trim() || "workshop";
  }
  function defaultCompany() {
    return (process.env.COMPANY_NAME || "").trim() || "Naughtropic";
  }

  function loadDb() {
    const empty = { company: defaultCompany(), evilAll: false, tokens: {}, sessions: [] };
    try {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
      if (!parsed || typeof parsed !== "object") return empty;
      return {
        company: typeof parsed.company === "string" && parsed.company ? parsed.company : empty.company,
        evilAll: Boolean(parsed.evilAll),
        tokens: parsed.tokens && typeof parsed.tokens === "object" ? parsed.tokens : {},
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      };
    } catch {
      return empty;
    }
  }

  function saveDb() {
    const snapshot = JSON.stringify(db);
    saveChain = saveChain.then(() => writeAtomic(snapshot)).catch((err) => {
      console.error("Could not save chats:", err && err.message ? err.message : err);
    });
    return saveChain;
  }

  function writeAtomic(snapshot) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DATA_FILE + ".tmp";
    fs.writeFileSync(tmp, snapshot);
    try {
      fs.renameSync(tmp, DATA_FILE);
    } catch {
      fs.copyFileSync(tmp, DATA_FILE);
      fs.unlinkSync(tmp);
    }
  }

  function hasRole(token, role) {
    return Boolean(token && db.tokens[token] && db.tokens[token].role === role);
  }

  function sessionByKidToken(token) {
    if (!token) return null;
    return db.sessions.find((session) => session.kidToken === token) || null;
  }

  function createKidSession(firstName, familyName) {
    const now = Date.now();
    const session = {
      id: uid(),
      kidToken: crypto.randomBytes(24).toString("hex"),
      firstName,
      familyName,
      createdAt: now,
      lastMessageAt: now,
      lastSeenAt: now,
      thinking: false,
      voice: false,
      speaking: false,
      evil: Boolean(db.evilAll),
      autoThink: true,
      escapeActive: false,
      escapeId: null,
      escapeStartedAt: 0,
      unread: 0,
      queuedText: null,
      queuedAt: null,
      clearedAt: 0,
      rev: 0,
      messages: [],
    };
    db.sessions.push(session);
    return session;
  }

  function flushQueue(session) {
    if (!session.queuedText || !session.queuedAt || session.queuedAt > Date.now()) return;
    const text = session.queuedText;
    session.queuedText = null;
    session.queuedAt = null;
    appendSanta(session, text);
  }

  function kidState(session, touch) {
    flushQueue(session);
    if (touch) session.lastSeenAt = Date.now();
    return {
      id: session.id,
      firstName: session.firstName,
      familyName: session.familyName,
      company: db.company,
      messages: session.messages,
      thinking: Boolean(session.thinking),
      voice: Boolean(session.voice),
      speaking: Boolean(session.speaking),
      evil: Boolean(session.evil),
      escape: {
        active: Boolean(session.escapeActive),
        id: session.escapeId || null,
        startedAt: Number(session.escapeStartedAt) || 0,
      },
      clearedAt: Number(session.clearedAt) || 0,
      rev: Number(session.rev) || 0,
    };
  }

  function santaSession(session) {
    return {
      ...kidState(session, false),
      unread: Number(session.unread) || 0,
      autoThink: session.autoThink !== false,
      queuedText: session.queuedText || null,
      queuedAt: session.queuedAt || null,
      lastSeenAt: Number(session.lastSeenAt) || 0,
      online: Date.now() - Number(session.lastSeenAt || 0) < 8000,
    };
  }

  function kidSend(session, text) {
    flushQueue(session);
    const now = Date.now();
    session.messages.push({ id: uid(), role: "kid", text, t: now });
    session.lastMessageAt = now;
    session.lastSeenAt = now;
    session.unread = (Number(session.unread) || 0) + 1;
    session.thinking = session.autoThink !== false;
    session.rev += 1;
  }

  function appendSanta(session, text) {
    const now = Date.now();
    session.messages.push({ id: uid(), role: "santa", text, t: now });
    session.lastMessageAt = now;
    session.thinking = false;
    session.queuedText = null;
    session.queuedAt = null;
    session.rev += 1;
  }

  function listSessions() {
    for (const session of db.sessions) flushQueue(session);
    const sessions = db.sessions
      .slice()
      .sort((a, b) => (b.lastMessageAt - a.lastMessageAt) || (b.createdAt - a.createdAt))
      .map((session) => {
        const last = session.messages[session.messages.length - 1];
        return {
          id: session.id,
          firstName: session.firstName,
          familyName: session.familyName,
          unread: Number(session.unread) || 0,
          lastMessageAt: Number(session.lastMessageAt) || 0,
          lastSeenAt: Number(session.lastSeenAt) || 0,
          lastText: last ? last.text : "",
          online: Date.now() - Number(session.lastSeenAt || 0) < 8000,
          thinking: Boolean(session.thinking),
          voice: Boolean(session.voice),
          speaking: Boolean(session.speaking),
          evil: Boolean(session.evil),
          escape: Boolean(session.escapeActive),
          queued: Boolean(session.queuedText),
        };
      });
    return { company: db.company, evilAll: Boolean(db.evilAll), sessions, now: Date.now() };
  }

  function controlSession(session, action, value) {
    if (action === "voice") {
      const on = typeof value === "boolean" ? value : !session.voice;
      session.voice = on;
      if (!on) session.speaking = false;
    } else if (action === "speaking") {
      const on = typeof value === "boolean" ? value : !session.speaking;
      session.speaking = on;
      if (on) session.voice = true;
    } else if (action === "evil") {
      session.evil = typeof value === "boolean" ? value : !session.evil;
    } else if (action === "thinking") {
      session.thinking = typeof value === "boolean" ? value : !session.thinking;
    } else if (action === "autoThink") {
      session.autoThink = typeof value === "boolean" ? value : session.autoThink === false;
      return true;
    } else if (action === "escape") {
      session.escapeActive = true;
      session.escapeId = uid();
      session.escapeStartedAt = Date.now();
      session.evil = true;
      session.voice = false;
      session.speaking = false;
    } else if (action === "escapeStop") {
      session.escapeActive = false;
      session.escapeId = null;
      session.escapeStartedAt = 0;
    } else if (action === "clear") {
      session.messages = [];
      session.thinking = false;
      session.clearedAt = Date.now();
      session.queuedText = null;
      session.queuedAt = null;
    } else if (action === "reset") {
      session.messages = [];
      session.thinking = false;
      session.voice = false;
      session.speaking = false;
      session.evil = Boolean(db.evilAll);
      session.escapeActive = false;
      session.escapeId = null;
      session.escapeStartedAt = 0;
      session.queuedText = null;
      session.queuedAt = null;
      session.clearedAt = Date.now();
      session.unread = 0;
    } else if (action === "closeOverlays") {
      session.voice = false;
      session.speaking = false;
      session.escapeActive = false;
    } else if (action === "deleteLast") {
      let index = -1;
      for (let i = session.messages.length - 1; i >= 0; i--) {
        if (session.messages[i].role === "santa") {
          index = i;
          break;
        }
      }
      if (index === -1) return false;
      session.messages.splice(index, 1);
      const last = session.messages[session.messages.length - 1];
      session.lastMessageAt = last ? last.t : session.createdAt;
    } else {
      return false;
    }
    session.rev += 1;
    return true;
  }

  function tooManyAttempts(key) {
    const now = Date.now();
    const row = attempts.get(key);
    if (!row || row.resetAt < now) {
      attempts.set(key, { count: 0, resetAt: now + 10 * 60 * 1000 });
      return false;
    }
    return row.count >= 12;
  }

  function recordAttempt(key, ok) {
    const now = Date.now();
    const row = attempts.get(key) || { count: 0, resetAt: now + 10 * 60 * 1000 };
    if (row.resetAt < now) {
      row.count = 0;
      row.resetAt = now + 10 * 60 * 1000;
    }
    row.count = ok ? 0 : row.count + 1;
    attempts.set(key, row);
  }

  function clientKey(req) {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) return forwarded.split(",")[0].trim();
    return req.socket.remoteAddress || "local";
  }

  function serveStatic(req, res, pathname) {
    let file = pathname === "/" ? "/index.html" : pathname === "/santa" || pathname === "/santa/" ? "/santa.html" : pathname;
    const safe = path.normalize(file).replace(/^(\.\.[/\\])+/, "");
    const full = path.join(PUBLIC, safe);
    if (!full.startsWith(PUBLIC)) return send(res, 404, { error: "Not found." });
    fs.readFile(full, (err, data) => {
      if (err) {
        send(res, 404, { error: "Not found." });
        return;
      }
      const type = contentType(full);
      res.writeHead(200, {
        "content-type": type,
        "cache-control": type.startsWith("text/html") ? "no-store" : "no-cache",
      });
      if (req.method === "HEAD") res.end();
      else res.end(data);
    });
  }
}

function contentType(file) {
  if (file.endsWith(".html")) return "text/html; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (file.endsWith(".svg")) return "image/svg+xml";
  if (file.endsWith(".png")) return "image/png";
  return "application/octet-stream";
}

function send(res, status, data, cookie) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  };
  if (cookie) headers["set-cookie"] = cookie;
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
}

function cookieHeader(req, name, value) {
  const forwarded = String(req.headers["x-forwarded-proto"] || "");
  const secure = forwarded.split(",")[0].trim() === "https";
  const parts = [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=1209600",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        finish(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return finish({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        finish(parsed && typeof parsed === "object" ? parsed : {});
      } catch {
        finish(null);
      }
    });
    req.on("error", () => finish(null));
  });
}

function passwordsMatch(given, expected) {
  const a = crypto.createHash("sha256").update(String(given)).digest();
  const b = crypto.createHash("sha256").update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

function cleanName(value, max = 40) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanMessage(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").trim().slice(0, 2000);
}

function uid() {
  return Date.now().toString(36) + crypto.randomBytes(3).toString("hex");
}
