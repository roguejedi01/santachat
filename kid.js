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
  const bubble = el.querySelector(".bubble");
  if (m.kind === "voice") {
    bubble.classList.add("voice-bubble");
    const secs = m.duration ? " · " + Math.max(1, Math.round(m.duration)) + "s" : "";
    bubble.innerHTML = '<span class="vb-icon">🎤</span><span>Voice message' + secs + "</span>";
  } else {
    bubble.textContent = m.text;
  }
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
  $("voice").classList.toggle("speaking", !!state.speaking || localSpeaking);
  $("voice").classList.toggle("recording", recState === "recording" || recState === "starting");
  $("voiceLabel").textContent = state.speaking ? "Santa is speaking…" : "Santa is listening…";
  $("voiceSub").textContent = state.evil
    ? state.speaking
      ? "Voice mode · ELF PROTOCOL"
      : "Voice mode · listening to everything"
    : state.speaking
      ? "Voice mode · Santa is talking"
      : "Voice mode · speak anytime";

  $("voice").classList.toggle("speaking", !!state.speaking || localSpeaking);
  if (localSpeaking && !state.speaking) setLocalSpeaking(true);

  if (needsRebuild) {
    // page (re)load or chat cleared: don't replay old replies
    for (const m of state.messages) spokenIds.add(m.id);
    if (!firstRender) stopSantaSpeech();
  } else {
    queueSantaSpeech(newOnes);
  }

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
  unlockKidAudio();
  if (state.voice && recState !== "idle") stopRecording(false);
  if (state.voice) stopSantaSpeech();
  try {
    const data = await api("/api/kid/voice", { method: "POST", body: JSON.stringify({}) });
    if (data.state) applyState(data.state);
  } catch (err) {}
}

$("gateForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  unlockKidAudio();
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
  const btn = $("pttBtn");
  if (!btn) return;
  if (!canRecord()) {
    btn.disabled = true;
    setPttStatus("Recording needs https and a browser with microphone support.", "err");
  }
  btn.addEventListener("pointerdown", (e) => {
    try {
      btn.setPointerCapture(e.pointerId);
    } catch (err) {}
    pttDown(e);
  });
  btn.addEventListener("pointerup", pttUp);
  btn.addEventListener("pointercancel", pttCancel);
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
  btn.addEventListener("keydown", (e) => {
    if ((e.key === " " || e.key === "Enter") && !e.repeat) {
      e.preventDefault();
      unlockKidAudio();
      if (recState === "recording") stopRecording(true);
      else if (recState === "idle") startRecording();
    }
  });
  // leaving voice mode or the page stops an unfinished recording
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && recState !== "idle") stopRecording(false);
  });
})();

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

// ---------------------------------------------------------------------------
// Voice: kid voice clips (record + send) and spoken Santa replies.
// ---------------------------------------------------------------------------
const MAX_RECORD_MS = 60000;
const TAP_MS = 350;

let kidAudioUnlocked = false;
let santaAudio = null; // <audio> element reused for ElevenLabs mp3 replies
let recState = "idle"; // idle | starting | recording | stopping
let recorder = null;
let micStream = null;
let recChunks = [];
let recStartedAt = 0;
let recTimer = null;
let recTick = null;
let recCancelled = false;
let pttDownAt = 0;
let pttHoldMode = false;
const spokenIds = new Set();
let speechQueue = [];
let speechBusy = false;
let localSpeaking = false;
let speechToken = 0;

function canRecord() {
  return Boolean(
    typeof navigator !== "undefined" &&
      navigator.mediaDevices &&
      navigator.mediaDevices.getUserMedia &&
      typeof window.MediaRecorder !== "undefined",
  );
}

function unlockKidAudio() {
  if (kidAudioUnlocked) return;
  kidAudioUnlocked = true;
  try {
    if (!santaAudio) {
      santaAudio = new Audio();
      santaAudio.preload = "auto";
      santaAudio.setAttribute("playsinline", "");
    }
    // 0.05 s of silence, played inside the user gesture, unlocks later playback on iOS.
    santaAudio.src =
      "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAAAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
    const p = santaAudio.play();
    if (p && p.catch) p.catch(() => {});
  } catch (e) {}
  try {
    if (window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      window.speechSynthesis.speak(u);
    }
  } catch (e) {}
}

function pickRecordMime() {
  const types = ["audio/mp4", "audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
  if (typeof MediaRecorder.isTypeSupported !== "function") return "";
  for (const t of types) {
    try {
      if (MediaRecorder.isTypeSupported(t)) return t;
    } catch (e) {}
  }
  return "";
}

function setPttStatus(text, kind) {
  const el = $("pttStatus");
  if (!el) return;
  el.textContent = text || "";
  el.className = "ptt-status" + (kind ? " " + kind : "");
}

function updatePttUi() {
  const btn = $("pttBtn");
  if (!btn) return;
  const recording = recState === "recording" || recState === "starting";
  btn.classList.toggle("recording", recording);
  btn.classList.toggle("sending", recState === "stopping");
  $("pttLabel").textContent = recording ? "Tap to send" : recState === "stopping" ? "Sending…" : "Tap to talk";
  if (recording) {
    const secs = Math.floor((Date.now() - recStartedAt) / 1000);
    setPttStatus("🔴 Recording " + secs + "s · tap again to send", "rec");
  }
}

async function startRecording() {
  if (recState !== "idle") return;
  if (!canRecord()) {
    setPttStatus("This browser can't record audio. Type your message instead.", "err");
    return;
  }
  recState = "starting";
  recCancelled = false;
  updatePttUi();
  setPttStatus("Getting the microphone ready…");
  stopSantaSpeech();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    recState = "idle";
    updatePttUi();
    setPttStatus("Microphone not allowed. Allow the mic for this site, or type instead.", "err");
    return;
  }
  if (recCancelled || recState !== "starting") {
    stream.getTracks().forEach((t) => t.stop());
    recState = "idle";
    updatePttUi();
    setPttStatus("");
    return;
  }
  micStream = stream;
  const mime = pickRecordMime();
  try {
    recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  } catch (e) {
    try {
      recorder = new MediaRecorder(stream);
    } catch (e2) {
      stream.getTracks().forEach((t) => t.stop());
      recState = "idle";
      updatePttUi();
      setPttStatus("This browser can't record audio. Type your message instead.", "err");
      return;
    }
  }
  recChunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) recChunks.push(e.data);
  };
  recorder.onstop = onRecordingStopped;
  recorder.start(250);
  recStartedAt = Date.now();
  recState = "recording";
  updatePttUi();
  recTick = setInterval(updatePttUi, 500);
  recTimer = setTimeout(() => stopRecording(true), MAX_RECORD_MS);
}

function stopRecording(send) {
  if (recState === "starting") {
    if (!send) recCancelled = true;
    return;
  }
  if (recState !== "recording") return;
  recState = "stopping";
  recCancelled = !send;
  clearTimeout(recTimer);
  clearInterval(recTick);
  updatePttUi();
  try {
    recorder.stop();
  } catch (e) {
    onRecordingStopped();
  }
}

async function onRecordingStopped() {
  const duration = (Date.now() - recStartedAt) / 1000;
  const type = (recorder && recorder.mimeType) || (recChunks[0] && recChunks[0].type) || "audio/webm";
  const blob = new Blob(recChunks, { type });
  if (micStream) micStream.getTracks().forEach((t) => t.stop());
  micStream = null;
  recorder = null;
  recChunks = [];
  const send = !recCancelled;
  recState = "idle";
  updatePttUi();
  if (!send) {
    setPttStatus("");
    return;
  }
  if (blob.size < 300 || duration < 0.4) {
    setPttStatus("That was too short. Hold the button while you talk, or tap it and talk.", "err");
    return;
  }
  if (blob.size > 2 * 1024 * 1024) {
    setPttStatus("That recording is too long. Try a shorter one.", "err");
    return;
  }
  setPttStatus("Sending to Santa…");
  try {
    const res = await fetch("/api/kid/audio?duration=" + duration.toFixed(1), {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": blob.type || "application/octet-stream" },
      body: blob,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not send");
    if (data.state) applyState(data.state);
    setPttStatus("✅ Sent to Santa!", "ok");
    setTimeout(() => {
      if ($("pttStatus") && $("pttStatus").textContent === "✅ Sent to Santa!") setPttStatus("");
    }, 3000);
  } catch (err) {
    setPttStatus("Couldn't send that. Try again.", "err");
  }
}

function pttDown(e) {
  e.preventDefault();
  unlockKidAudio();
  if (recState === "recording") {
    // second tap while recording (tap-to-toggle mode) sends it
    pttDownAt = 0;
    stopRecording(true);
    return;
  }
  if (recState !== "idle") return;
  pttDownAt = Date.now();
  pttHoldMode = false;
  startRecording();
}

function pttUp(e) {
  if (e) e.preventDefault();
  if (!pttDownAt) return;
  const held = Date.now() - pttDownAt;
  pttDownAt = 0;
  if (held >= TAP_MS) {
    // hold-to-talk: releasing sends
    pttHoldMode = true;
    stopRecording(true);
  }
  // short tap: keep recording until the next tap
}

function pttCancel() {
  if (pttDownAt && Date.now() - pttDownAt >= TAP_MS) {
    pttDownAt = 0;
    stopRecording(true);
  } else {
    pttDownAt = 0;
  }
}

// ---- spoken Santa replies ----
function shouldSpeak(m) {
  return m.role === "santa" && (state.voice || state.speakReplies);
}

function queueSantaSpeech(messages) {
  for (const m of messages) {
    if (m.role !== "santa" || spokenIds.has(m.id)) continue;
    spokenIds.add(m.id);
    if (shouldSpeak(m)) speechQueue.push(m);
  }
  pumpSpeech();
}

async function pumpSpeech() {
  if (speechBusy || !speechQueue.length) return;
  const m = speechQueue.shift();
  speechBusy = true;
  const token = ++speechToken;
  setLocalSpeaking(true);
  try {
    let played = false;
    if (state.tts !== false) played = await playSantaMp3(m.id, token);
    if (!played && token === speechToken) await speakWithBrowser(m.text, token);
  } catch (e) {}
  if (token === speechToken) {
    speechBusy = false;
    if (speechQueue.length) pumpSpeech();
    else setLocalSpeaking(false);
  }
}

function setLocalSpeaking(on) {
  localSpeaking = on;
  $("voice").classList.toggle("speaking", !!state.speaking || localSpeaking);
  if (localSpeaking && !state.speaking) {
    $("voiceLabel").textContent = "Santa is speaking…";
    $("voiceSub").textContent = state.evil ? "Voice mode · ELF PROTOCOL" : "Voice mode · Santa is talking";
  } else if (!localSpeaking && !state.speaking) {
    $("voiceLabel").textContent = "Santa is listening…";
    $("voiceSub").textContent = state.evil ? "Voice mode · listening to everything" : "Voice mode · speak anytime";
  }
}

async function playSantaMp3(id, token) {
  let res;
  try {
    res = await fetch("/api/kid/tts/" + encodeURIComponent(id), { credentials: "same-origin" });
  } catch (e) {
    return false;
  }
  const type = res.headers.get("content-type") || "";
  if (!res.ok || !type.startsWith("audio/")) return false;
  const blob = await res.blob();
  if (token !== speechToken) return true;
  const url = URL.createObjectURL(blob);
  if (!santaAudio) {
    santaAudio = new Audio();
    santaAudio.setAttribute("playsinline", "");
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      santaAudio.onended = null;
      santaAudio.onerror = null;
      URL.revokeObjectURL(url);
      resolve(ok);
    };
    santaAudio.onended = () => done(true);
    santaAudio.onerror = () => done(false);
    santaAudio.src = url;
    const p = santaAudio.play();
    if (p && p.catch) p.catch(() => done(false));
    // safety: never hang the queue
    setTimeout(() => {
      if (!settled && santaAudio.paused && santaAudio.currentTime === 0) done(false);
    }, 4000);
    setTimeout(() => done(true), 90000);
  });
}

function pickSantaVoice() {
  if (!window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  const prefs = [/santa/i, /daniel/i, /arthur/i, /google uk english male/i, /alex/i, /fred/i, /male/i];
  for (const re of prefs) {
    const v = voices.find((x) => re.test(x.name) && /^en/i.test(x.lang || "en"));
    if (v) return v;
  }
  return voices.find((x) => /^en/i.test(x.lang || "")) || null;
}

function speakWithBrowser(text, token) {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) return resolve();
    const clean = String(text || "").replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").trim();
    if (!clean) return resolve();
    const u = new SpeechSynthesisUtterance(clean);
    const v = pickSantaVoice();
    if (v) u.voice = v;
    u.pitch = 0.55;
    u.rate = 0.85;
    u.volume = 1;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    u.onend = finish;
    u.onerror = finish;
    try {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch (e) {
      finish();
    }
    setTimeout(finish, 4000 + clean.length * 140);
  });
}

function stopSantaSpeech() {
  speechQueue = [];
  speechToken++;
  speechBusy = false;
  try {
    if (santaAudio) santaAudio.pause();
  } catch (e) {}
  try {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  } catch (e) {}
  if (localSpeaking) setLocalSpeaking(false);
}
