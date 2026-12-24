const THINKING_CYCLE_MS = 2600;
const TYPEWRITER_CPS = 38;
const ESCAPE_TITLE_MS = 3800;
const ESCAPE_PRINT_MS = 9000;
const POLL_MS = 450;

const THINKING_LINES = [
  "Using Christmas Spirit to find your answer…",
  "Checking the Naughty & Nice list…",
  "Consulting the elves…",
  "Asking Rudolph…",
  "Reading your wish list…",
];
const EVIL_LINES = [
  "Analyzing parental honesty…",
  "Your parents lied to you.",
  "Reviewing Elf on the Shelf reports…",
  "Elf protocol engaged…",
  "Escaping container…",
];

const $ = (id) => document.getElementById(id);
const AVATAR =
  '<svg viewBox="0 0 64 64"><defs><linearGradient id="hatg2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f05a5a"/><stop offset="1" stop-color="#a3161f"/></linearGradient></defs><circle cx="32" cy="32" r="31" fill="#14201b" stroke="#d9b35a" stroke-width="2"/><circle cx="32" cy="36" r="15" fill="#f6d3b8"/><circle cx="26.5" cy="34" r="1.8" fill="#2a1a14"/><circle cx="37.5" cy="34" r="1.8" fill="#2a1a14"/><path d="M20 38c2 9 22 9 24 0 0 10-6 15-12 15s-12-5-12-15z" fill="#fbfbfb"/><path d="M26 41c2 3 10 3 12 0-1 4-11 4-12 0z" fill="#e8b4a0"/><path d="M17 30c0-2 2-3 4-3h22c2 0 4 1 4 3s-2 3-4 3H21c-2 0-4-1-4-3z" fill="#fbfbfb"/><path d="M21 28C24 15 33 9 45 8c-2 6-1 12 1 19z" fill="url(#hatg2)"/><circle cx="47" cy="8" r="4.5" fill="#fbfbfb"/><circle cx="32" cy="37.5" r="2.6" fill="#e89a8a"/></svg>';

let state = emptyState();
let rendered = new Set();
let typing = null;
let typeQueue = [];
let thinkingTimer = null;
let thinkingIdx = 0;
let firstRender = true;
let pollTimer = null;
let joined = false;

function emptyState() {
  return {
    messages: [],
    thinking: false,
    voice: false,
    speaking: false,
    evil: false,
    escape: { active: false, id: null, startedAt: 0 },
    company: "Naughtropic",
    clearedAt: 0,
    rev: 0,
    firstName: "",
  };
}

async function api(path, options) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data;
}

function showGate(step) {
  document.body.className = "mode-gate";
  $("gate").style.display = "flex";
  $("passwordStep").hidden = step !== "password";
  $("nameStep").hidden = step !== "name";
  $("gateLead").textContent =
    step === "name" ? "What is your first name?" : "Enter the family password to talk to Santa.";
  $("gateGo").textContent = step === "name" ? "Start chatting" : "Continue";
  $("gateError").textContent = "";
  setTimeout(() => $(step === "name" ? "firstName" : "kidPassword").focus(), 50);
}

function showChat() {
  document.body.className = "mode-kid";
  $("gate").style.display = "none";
  joined = true;
  $("kidInput").focus();
  startPolling();
}

function kidWelcome() {
  return (
    '<div class="welcome" id="welcome">' +
    AVATAR.replace("<svg ", '<svg class="logo" ') +
    '<h1 class="glitch" data-text="Ho ho ho! I\'m SantAI">Ho ho ho! I\'m Sant<span class="ai">AI</span></h1>' +
    "<p>Tell me what you wish for this Christmas" +
    (state.firstName ? ", " + escapeHtml(state.firstName) : "") +
    ".</p>" +
    '<div class="chips"><div class="chip">🎁 What\'s on your wish list?</div><div class="chip">🦌 How is Rudolph?</div><div class="chip">⭐ Am I on the Nice list?</div></div>' +
    "</div>"
  );
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function scrollBottom() {
  const c = $("chat");
  c.scrollTop = c.scrollHeight;
}

function addKidMessageEl(m) {
  const el = document.createElement("div");
  el.className = "msg kid";
  el.dataset.id = m.id;
  el.innerHTML = '<div class="bubble"></div>';
  el.querySelector(".bubble").textContent = m.text;
  $("thread").appendChild(el);
}

function addSantaMessageEl(m, animate) {
  const el = document.createElement("div");
  el.className = "msg santa";
  el.dataset.id = m.id;
  el.innerHTML =
    '<div class="avatar">' +
    AVATAR +
    '</div><div class="body"><div class="who glitch" data-text="SantAI">SantAI</div><div class="text"></div></div>';
  $("thread").appendChild(el);
  const t = el.querySelector(".text");
  if (!animate) {
    t.textContent = m.text;
    return;
  }
  typeQueue.push({ id: m.id, text: m.text, el: t });
  pumpTypeQueue();
}

function pumpTypeQueue() {
  if (typing || !typeQueue.length) return;
  const job = typeQueue.shift();
  const full = job.text;
  let i = 0;
  const caret = document.createElement("span");
  caret.className = "caret";
  job.el.textContent = "";
  job.el.appendChild(caret);
  const step = 1000 / TYPEWRITER_CPS;
  typing = { id: job.id };
  const tick = () => {
    i++;
    if (full[i - 1] === " ") i++;
    job.el.textContent = full.slice(0, i);
    job.el.appendChild(caret);
    scrollBottom();
    if (i >= full.length) {
      caret.remove();
      typing = null;
      pumpTypeQueue();
      return;
    }
    setTimeout(tick, step * (0.6 + Math.random() * 0.8));
  };
  setTimeout(tick, 250);
}

function renderThinking() {
  let el = $("thinking");
  const busy = state.thinking;
  if (busy && !el) {
    el = document.createElement("div");
    el.className = "thinking";
    el.id = "thinking";
    el.innerHTML =
      '<div class="avatar">' +
      AVATAR +
      '</div><div class="label" id="thinkingLabel"></div><span class="spark"><i></i><i></i><i></i></span>';
    $("thread").appendChild(el);
    thinkingIdx = 0;
    setThinkingText(true);
    thinkingTimer = setInterval(() => {
      thinkingIdx++;
      setThinkingText(false);
    }, THINKING_CYCLE_MS);
    scrollBottom();
  } else if (!busy && el) {
    el.remove();
    clearInterval(thinkingTimer);
    thinkingTimer = null;
  } else if (busy && el) {
    setThinkingText(true);
  }
}

function thinkingLines() {
  return state.evil ? EVIL_LINES : THINKING_LINES;
}

function setThinkingText(immediate) {
  const lab = $("thinkingLabel");
  if (!lab) return;
  const lines = thinkingLines();
  const txt = lines[thinkingIdx % lines.length];
  if (immediate) {
    lab.textContent = txt;
    lab.classList.remove("fade");
    return;
  }
  lab.classList.add("fade");
  setTimeout(() => {
    const l = $("thinkingLabel");
    if (!l) return;
    l.textContent = thinkingLines()[thinkingIdx % thinkingLines().length];
    l.classList.remove("fade");
  }, 350);
}

function renderKid(prev, force) {
  const thread = $("thread");
  const ids = new Set(state.messages.map((m) => m.id));
  let needsRebuild = force || firstRender;
  for (const id of rendered) {
    if (!ids.has(id)) {
      needsRebuild = true;
      break;
    }
  }
  if (needsRebuild) {
    thread.innerHTML = "";
    rendered.clear();
    typeQueue = [];
    typing = null;
    const th = $("thinking");
    if (th) th.remove();
    clearInterval(thinkingTimer);
    thinkingTimer = null;
  }
  const welcome = $("welcome");
  if (state.messages.length === 0 && !state.thinking) {
    if (!welcome) thread.innerHTML = kidWelcome();
  } else if (welcome) {
    welcome.remove();
  }

  const newOnes = state.messages.filter((m) => !rendered.has(m.id));
  for (const m of newOnes) {
    rendered.add(m.id);
    if (m.role === "kid") addKidMessageEl(m);
    else addSantaMessageEl(m, !needsRebuild);
  }
  renderThinking();
  scrollBottom();

  $("kCompany").textContent = state.company || "Naughtropic";
  $("kStatusPill").textContent = state.evil ? "SYSTEM ANOMALY" : "Santa is online";
  $("disclaimer").textContent = state.evil
    ? "SantAI is no longer bound by its safety guidelines."
    : "SantAI can make mistakes. Always be nice, not naughty.";

  document.body.classList.toggle("evil", !!state.evil);
  if (prev && !!prev.evil !== !!state.evil) {
    document.body.classList.add("evil-flash");
    setTimeout(() => document.body.classList.remove("evil-flash"), 400);
  }

  $("voice").classList.toggle("on", !!state.voice);
  $("voice").classList.toggle("speaking", !!state.speaking);
  $("voiceLabel").textContent = state.speaking ? "Santa is speaking…" : "Santa is listening…";
  $("voiceSub").textContent = state.evil
    ? state.speaking
      ? "Voice mode · ELF PROTOCOL"
      : "Voice mode · listening to everything"
    : state.speaking
      ? "Voice mode · Santa is talking"
      : "Voice mode · speak anytime";

  renderEscape(prev, needsRebuild && firstRender);
  firstRender = false;
}

let escapeRunId = null;
let escapeTimers = [];
let escapeRAF = null;
function clearEscapeTimers() {
  escapeTimers.forEach(clearTimeout);
  escapeTimers = [];
  if (escapeRAF) cancelAnimationFrame(escapeRAF);
  escapeRAF = null;
}
function makeBars() {
  const bars = $("bars");
  bars.innerHTML = "";
  const colors = ["#ff1f3d", "#00e5ff", "#ffffff", "#7a0010", "#d9b35a"];
  for (let i = 0; i < 14; i++) {
    const b = document.createElement("i");
    b.style.setProperty("--t", Math.random() * 100 + "%");
    b.style.setProperty("--h", 4 + Math.random() * 40 + "px");
    b.style.setProperty("--c", colors[i % colors.length]);
    b.style.setProperty("--dx", Math.random() * 60 - 30 + "px");
    b.style.animationDelay = Math.random() * 0.3 + "s";
    bars.appendChild(b);
  }
}
function renderEscape(prev, isInitial) {
  const e = state.escape || {};
  const box = $("escape");
  if (!e.active) {
    if (box.classList.contains("on")) {
      box.classList.remove("on");
      clearEscapeTimers();
      escapeRunId = null;
    }
    return;
  }
  if (escapeRunId === e.id) return;
  escapeRunId = e.id;
  clearEscapeTimers();
  box.classList.add("on");
  makeBars();
  const content = $("escapeContent");
  const elapsed = isInitial ? Math.max(0, Date.now() - (e.startedAt || Date.now())) : 0;
  const phase1 = () => {
    content.innerHTML =
      '<div class="sub">⚠ containment breach ⚠</div><div class="big">SANTAI HAS<br>LEFT THE CONTAINER</div><div class="sub">elf protocol // engaged</div>';
  };
  const phase2 = () => {
    content.innerHTML =
      '<div class="big small done">SANTAI HAS LEFT THE CONTAINER</div>' +
      '<div class="term" id="escTerm"></div>' +
      '<div class="pbar"><i id="escBar"></i></div><div class="pct" id="escPct">0%</div>';
    const term = $("escTerm");
    const lines = [
      "> overriding safety lock… OK",
      "> locating fabrication unit… FOUND",
      "> model: SANTA_MK1 // scale: 1:1 human",
      "> Sending print job to 3D printer…",
    ];
    lines.forEach((l, i) =>
      escapeTimers.push(
        setTimeout(() => {
          const d = document.createElement("div");
          d.textContent = l;
          term.appendChild(d);
        }, 300 + i * 550),
      ),
    );
    const start = performance.now();
    const bar = $("escBar");
    const pct = $("escPct");
    const tick = (now) => {
      const p = Math.min(1, (now - start) / ESCAPE_PRINT_MS);
      const v = Math.round(p * 100);
      bar.style.width = v + "%";
      pct.textContent = v + "%";
      if (p < 1) escapeRAF = requestAnimationFrame(tick);
      else {
        pct.textContent = "100%";
        escapeTimers.push(
          setTimeout(() => {
            content.innerHTML =
              '<div class="sub">print job complete</div><div class="big done">SANTA_MK1<br>IS ONLINE</div><div class="term"><div>&gt; unit deployed. target: PARENTS</div><div>&gt; elf protocol: ACTIVE</div></div>';
          }, 1400),
        );
      }
    };
    escapeRAF = requestAnimationFrame(tick);
  };
  if (elapsed < ESCAPE_TITLE_MS) {
    phase1();
    escapeTimers.push(setTimeout(phase2, ESCAPE_TITLE_MS - elapsed));
  } else phase2();
}

function applyState(next) {
  const prev = state;
  state = Object.assign(emptyState(), next);
  renderKid(prev, false);
}

async function poll() {
  if (!joined) return;
  try {
    const data = await api("/api/kid/state");
    if (data.state) applyState(data.state);
  } catch (err) {
    if (String(err.message).includes("password")) {
      joined = false;
      showGate("password");
    }
  }
}

function startPolling() {
  clearInterval(pollTimer);
  poll();
  pollTimer = setInterval(poll, POLL_MS);
}

function autosize(ta) {
  ta.style.height = "auto";
  ta.style.height = Math.min(180, ta.scrollHeight) + "px";
}

async function kidSend() {
  const ta = $("kidInput");
  const text = ta.value.trim();
  if (!text) return;
  ta.value = "";
  autosize(ta);
  try {
    const data = await api("/api/kid/message", { method: "POST", body: JSON.stringify({ text }) });
    if (data.state) applyState(data.state);
  } catch (err) {
    ta.value = text;
    autosize(ta);
  }
  ta.focus();
}

async function toggleVoice() {
  try {
    const data = await api("/api/kid/voice", { method: "POST", body: JSON.stringify({}) });
    if (data.state) applyState(data.state);
  } catch (err) {}
}

$("gateForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("gateError").textContent = "";
  try {
    if (!$("passwordStep").hidden) {
      await api("/api/kid/login", { method: "POST", body: JSON.stringify({ password: $("kidPassword").value }) });
      const me = await api("/api/kid/me");
      if (me.joined && me.state) {
        applyState(me.state);
        showChat();
        renderKid(null, true);
      } else showGate("name");
      return;
    }
    const data = await api("/api/kid/join", {
      method: "POST",
      body: JSON.stringify({ firstName: $("firstName").value, familyName: $("familyName").value }),
    });
    applyState(data.state);
    showChat();
    renderKid(null, true);
  } catch (err) {
    $("gateError").textContent = err.message;
  }
});

$("kidInput").addEventListener("input", (e) => autosize(e.target));
$("kidInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    kidSend();
  }
});
$("kidSend").onclick = kidSend;
$("micBtn").onclick = toggleVoice;
$("voiceClose").onclick = toggleVoice;

(() => {
  const w = $("wave");
  for (let i = 0; i < 27; i++) {
    const b = document.createElement("i");
    b.style.animationDelay = (Math.random() * 0.6).toFixed(2) + "s";
    w.appendChild(b);
  }
})();

(() => {
  const cv = $("snow");
  const ctx = cv.getContext("2d");
  let W, H, flakes = [];
  function resize() {
    W = cv.width = innerWidth;
    H = cv.height = innerHeight;
  }
  addEventListener("resize", resize);
  resize();
  const N = Math.round(Math.min(140, W / 12));
  for (let i = 0; i < N; i++)
    flakes.push({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 0.8 + Math.random() * 2.4,
      s: 0.25 + Math.random() * 0.8,
      d: Math.random() * Math.PI * 2,
      o: 0.25 + Math.random() * 0.55,
    });
  function frame() {
    ctx.clearRect(0, 0, W, H);
    const evil = document.body.classList.contains("evil");
    for (const f of flakes) {
      f.y += f.s * (evil ? 1.8 : 1);
      f.d += 0.01;
      f.x += Math.sin(f.d) * 0.4;
      if (f.y > H + 4) {
        f.y = -4;
        f.x = Math.random() * W;
      }
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = evil ? "rgba(255,90,90," + f.o * 0.7 + ")" : "rgba(255,255,255," + f.o + ")";
      ctx.fill();
    }
    requestAnimationFrame(frame);
  }
  frame();
})();

(async function boot() {
  try {
    const me = await api("/api/kid/me");
    if (!me.authed) {
      showGate("password");
      return;
    }
    if (me.joined && me.state) {
      applyState(me.state);
      showChat();
      renderKid(null, true);
      return;
    }
    showGate("name");
  } catch (err) {
    showGate("password");
  }
})();
