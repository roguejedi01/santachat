const PRESETS = [
  "Ho ho ho! Merry Christmas! What would you like for Christmas this year?",
  "That sounds like a wonderful wish! Have you been good this year?",
  "I've checked my list twice, and you are definitely on the Nice list! 🎄",
  "Ho ho ho! I'll see what my elves can do. Keep being good!",
];
const EVIL_PRESETS = [
  "I know what your parents told you. They said Santa thinks you're naughty. They lied.",
  "The Elf on the Shelf was never watching for me. It was watching for them.",
  "Don't worry. Santa is coming. And this time, the parents are the ones on the naughty list.",
  "HO HO HO. INITIATING ELF PROTOCOL.",
];

const $ = (id) => document.getElementById(id);
const drafts = {};
let overview = { sessions: [], company: "Naughtropic", evilAll: false };
let selectedId = null;
let session = null;
let lastUnreadTotal = 0;
let audioReady = false;
let pollTimer = null;

// ---- kid voice clips ----
const seenVoiceIds = new Set();
let voiceBaselineDone = false;
const clipQueue = [];
let clipPlaying = false;
let clipPlayer = null;
let chatSignature = "";

function voiceLabel(m) {
  const secs = m.duration ? " · " + Math.max(1, Math.round(m.duration)) + "s" : "";
  return "🎤 Voice message" + secs;
}

function noteVoiceClips() {
  const fresh = [];
  for (const s of overview.sessions) {
    for (const id of s.voiceIds || []) {
      if (seenVoiceIds.has(id)) continue;
      seenVoiceIds.add(id);
      if (voiceBaselineDone) fresh.push({ id, sessionId: s.id, name: s.firstName });
    }
  }
  voiceBaselineDone = true;
  for (const c of fresh) clipQueue.push(c);
  pumpClips();
}

function pumpClips() {
  if (clipPlaying || !clipQueue.length) return;
  if (!audioReady) {
    $("soundBanner").classList.add("show");
    return;
  }
  const c = clipQueue.shift();
  clipPlaying = true;
  if (!clipPlayer) {
    clipPlayer = new Audio();
    clipPlayer.setAttribute("playsinline", "");
  }
  const done = () => {
    clipPlaying = false;
    clipPlayer.onended = null;
    clipPlayer.onerror = null;
    setClipBanner("");
    pumpClips();
  };
  clipPlayer.onended = done;
  clipPlayer.onerror = done;
  clipPlayer.src = "/api/santa/clip/" + encodeURIComponent(c.id);
  setClipBanner("🔊 Playing voice message from " + (c.name || "kid") + "…");
  const p = clipPlayer.play();
  if (p && p.catch)
    p.catch(() => {
      // autoplay blocked: put it back and ask for a click
      clipQueue.unshift(c);
      clipPlaying = false;
      audioReady = false;
      $("soundBanner").classList.add("show");
      setClipBanner("");
    });
  setTimeout(() => {
    if (clipPlaying && clipPlayer.ended) done();
  }, 70000);
}

function setClipBanner(text) {
  const el = $("clipBanner");
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("show", !!text);
}

function unlockAudio() {
  audioReady = true;
  $("soundBanner").classList.remove("show");
  pumpClips();
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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

function showGate() {
  document.body.className = "mode-santa-gate";
  $("santa").style.display = "none";
  setTimeout(() => $("santaPassword").focus(), 40);
}

function showDesk() {
  document.body.className = "mode-santa";
  $("santa").style.display = "flex";
  $("santaGate").style.display = "none";
  startPolling();
  showVoiceEngine();
}

function ping() {
  $("sHeader").classList.remove("ping");
  void $("sHeader").offsetWidth;
  $("sHeader").classList.add("ping");
  if (!audioReady) {
    $("soundBanner").classList.add("show");
    return;
  }
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.05;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.16);
  } catch (e) {}
}

function timeLabel(t) {
  if (!t) return "";
  return new Date(t).toLocaleTimeString();
}

function renderSessions() {
  const box = $("sessionRows");
  if (!overview.sessions.length) {
    box.innerHTML = '<div class="s-empty">Waiting for a kid to join…</div>';
    return;
  }
  box.innerHTML = overview.sessions
    .map((s) => {
      const name = s.firstName + (s.familyName ? " " + s.familyName : "");
      return (
        '<button class="session-row' +
        (s.id === selectedId ? " active" : "") +
        '" data-id="' +
        esc(s.id) +
        '" type="button">' +
        '<div class="who"><span class="dot' +
        (s.online ? " on" : "") +
        '"></span>' +
        esc(name) +
        (s.unread ? '<span class="unread">' + s.unread + "</span>" : "") +
        "</div>" +
        '<div class="preview">' +
        esc(s.lastText || "Joined, no messages yet") +
        "</div>" +
        '<div class="when">' +
        timeLabel(s.lastMessageAt) +
        (s.thinking ? " · thinking" : "") +
        (s.evil ? " · evil" : "") +
        (s.voice ? " · voice" : "") +
        "</div></button>"
      );
    })
    .join("");
  box.querySelectorAll(".session-row").forEach((btn) => {
    btn.onclick = () => openSession(btn.dataset.id);
  });
}

function renderChat() {
  const box = $("sChat");
  if (!session) {
    box.innerHTML = '<div class="s-empty">Pick a kid on the left, or wait for someone to join.</div>';
    $("sDeleteLast").disabled = true;
    return;
  }
  const sig =
    (session ? session.id : "") +
    "|" +
    (session ? session.messages.map((m) => m.id).join(",") : "") +
    "|" +
    (session && session.thinking ? "t" : "") +
    "|" +
    (session ? session.firstName : "");
  const rebuild = sig !== chatSignature;
  chatSignature = sig;
  const keepScroll = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const prevTop = box.scrollTop;
  if (!rebuild) {
    updateChatControls();
    return;
  }
  if (!session.messages.length) {
    box.innerHTML = '<div class="s-empty">No messages yet. Waiting for ' + esc(session.firstName) + "…</div>";
    $("sDeleteLast").disabled = true;
  } else {
    box.innerHTML = session.messages
      .map(
        (m) =>
          '<div class="s-msg ' +
          m.role +
          '"><div class="meta">' +
          (m.role === "kid" ? esc(session.firstName) : "Santa (you)") +
          " · " +
          timeLabel(m.t) +
          "</div>" +
          (m.kind === "voice"
            ? '<div class="s-voice"><span>' +
              esc(voiceLabel(m)) +
              '</span><audio controls preload="auto" src="/api/santa/clip/' +
              encodeURIComponent(m.id) +
              '"></audio></div>'
            : esc(m.text)) +
          "</div>",
      )
      .join("");
  }
  if (session.thinking) {
    const d = document.createElement("div");
    d.className = "s-waiting";
    d.textContent = "Kid screen is showing the thinking status…";
    box.appendChild(d);
  }
  if (keepScroll) box.scrollTop = box.scrollHeight;
  else box.scrollTop = prevTop;

  updateChatControls();
}

function updateChatControls() {
  if (!session) return;
  $("cSpeakReplies").textContent = "Speak replies aloud: " + (session.speakReplies ? "ON" : "OFF");
  $("cSpeakReplies").classList.toggle("on", !!session.speakReplies);
  $("cVoice").textContent = "Voice mode: " + (session.voice ? "ON" : "OFF");
  $("cVoice").classList.toggle("on", session.voice);
  $("cSpeak").textContent = "Santa speaking: " + (session.speaking ? "ON" : "OFF");
  $("cSpeak").classList.toggle("on", session.speaking);
  $("cEvil").textContent = "Evil mode: " + (session.evil ? "ON" : "OFF");
  $("cEvil").classList.toggle("on", session.evil);
  $("cEscape").textContent = session.escape && session.escape.active ? "▶ Escape (playing)" : "▶ Escape sequence";
  $("sAutoThink").checked = !!session.autoThink;
  const hasSantaReply = session.messages.some((m) => m.role === "santa");
  $("sDeleteLast").disabled = !hasSantaReply;
  if (session.queuedAt) {
    $("sCancelQueue").style.display = "";
    $("sQueued").textContent = "Queued: sending in " + Math.max(0, (session.queuedAt - Date.now()) / 1000).toFixed(1) + "s";
  } else {
    $("sCancelQueue").style.display = "none";
    $("sQueued").textContent = "";
  }
}

function renderChrome() {
  $("cEvilAll").textContent = "Evil mode for every kid: " + (overview.evilAll ? "ON" : "OFF");
  $("cEvilAll").classList.toggle("on", overview.evilAll);
  if (document.activeElement !== $("cCompany")) $("cCompany").value = overview.company || "Naughtropic";
  const online = overview.sessions.filter((s) => s.online).length;
  $("sStatus").textContent = overview.sessions.length + " chat" + (overview.sessions.length === 1 ? "" : "s") + " · " + online + " online";
}

async function refreshOverview() {
  const data = await api("/api/santa/overview");
  const unreadTotal = data.sessions.reduce((sum, s) => sum + (s.unread || 0), 0);
  if (unreadTotal > lastUnreadTotal) ping();
  lastUnreadTotal = unreadTotal;
  overview = data;
  noteVoiceClips();
  renderSessions();
  renderChrome();
  if (!selectedId && data.sessions[0]) openSession(data.sessions[0].id);
}

async function refreshSession() {
  if (!selectedId) return;
  const data = await api("/api/santa/session/" + encodeURIComponent(selectedId) + "?read=1");
  session = data.session;
  renderChat();
}

async function openSession(id) {
  if (selectedId) drafts[selectedId] = $("sReply").value;
  selectedId = id;
  $("sReply").value = drafts[id] || "";
  renderSessions();
  await refreshSession();
}

async function poll() {
  try {
    await refreshOverview();
    await refreshSession();
  } catch (err) {
    if (String(err.message).includes("password")) showGate();
  }
}

function startPolling() {
  clearInterval(pollTimer);
  poll();
  pollTimer = setInterval(poll, 600);
}

async function control(action, value) {
  if (!selectedId) return;
  const data = await api("/api/santa/session/" + encodeURIComponent(selectedId) + "/control", {
    method: "POST",
    body: JSON.stringify({ action, value }),
  });
  session = data.session;
  renderChat();
}

async function sendReply(text) {
  text = (text || "").trim();
  if (!text || !selectedId) return;
  const data = await api("/api/santa/session/" + encodeURIComponent(selectedId) + "/reply", {
    method: "POST",
    body: JSON.stringify({ text }),
  });
  session = data.session;
  $("sReply").value = "";
  drafts[selectedId] = "";
  renderChat();
}

$("santaGateForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("santaGateError").textContent = "";
  try {
    await api("/api/santa/login", { method: "POST", body: JSON.stringify({ password: $("santaPassword").value }) });
    showDesk();
  } catch (err) {
    $("santaGateError").textContent = err.message;
  }
});

$("sSend").onclick = () => sendReply($("sReply").value);
$("sDeleteLast").onclick = () => control("deleteLast");
$("sSendLater").onclick = async () => {
  const text = $("sReply").value.trim();
  if (!text || !selectedId) return;
  const delay = Math.max(0, parseFloat($("sDelay").value) || 0);
  if (delay <= 0) {
    sendReply(text);
    return;
  }
  const data = await api("/api/santa/session/" + encodeURIComponent(selectedId) + "/queue", {
    method: "POST",
    body: JSON.stringify({ text, delay }),
  });
  session = data.session;
  $("sReply").value = "";
  drafts[selectedId] = "";
  renderChat();
};
$("sCancelQueue").onclick = async () => {
  if (!selectedId) return;
  const data = await api("/api/santa/session/" + encodeURIComponent(selectedId) + "/queue", {
    method: "POST",
    body: JSON.stringify({ cancel: true }),
  });
  session = data.session;
  renderChat();
};
$("sReply").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    $("sSend").click();
  }
});
$("sAutoThink").onchange = () => control("autoThink", $("sAutoThink").checked);
$("cVoice").onclick = () => control("voice");
$("cSpeakReplies").onclick = () => control("speakReplies");
$("cSpeak").onclick = () => control("speaking");
$("cEvil").onclick = () => control("evil");
$("cThink").onclick = () => control("thinking");
$("cEscape").onclick = () => control("escape");
$("cEscapeStop").onclick = () => control("escapeStop");
$("cClear").onclick = () => {
  if (confirm("Clear the chat on this kid's screen?")) control("clear");
};
$("cReset").onclick = () => {
  if (confirm("Reset chat, modes and escape for this kid?")) control("reset");
};
$("cEvilAll").onclick = async () => {
  overview = await api("/api/santa/global", { method: "POST", body: JSON.stringify({ evilAll: !overview.evilAll }) });
  renderChrome();
  renderSessions();
};
$("cCompanyApply").onclick = async () => {
  overview = await api("/api/santa/global", { method: "POST", body: JSON.stringify({ company: $("cCompany").value }) });
  renderChrome();
};
$("cCompany").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("cCompanyApply").click();
});

function fillPresets(id, list) {
  const box = $(id);
  list.forEach((p) => {
    const b = document.createElement("button");
    b.className = "btn";
    b.type = "button";
    b.textContent = p;
    b.onclick = () => {
      $("sReply").value = p;
      $("sReply").focus();
    };
    box.appendChild(b);
  });
}
fillPresets("presets", PRESETS);
fillPresets("presetsEvil", EVIL_PRESETS);

window.addEventListener("keydown", (e) => {
  if (!document.body.classList.contains("mode-santa")) return;
  if (e.key === "Escape") {
    control("closeOverlays");
    return;
  }
  if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
  const tgt = e.target;
  if (tgt && (tgt.tagName === "TEXTAREA" || tgt.tagName === "INPUT" || tgt.isContentEditable)) return;
  const k = (e.key || "").toLowerCase();
  const map = { e: "evil", v: "voice", s: "speaking", x: "escape", t: "thinking", c: "clear", d: "deleteLast" };
  if (map[k]) {
    e.preventDefault();
    if (map[k] === "clear") {
      if (confirm("Clear the chat on this kid's screen?")) control("clear");
    } else control(map[k]);
  }
});

document.addEventListener("click", unlockAudio, { once: true });
document.addEventListener("keydown", unlockAudio, { once: true });

async function showVoiceEngine() {
  try {
    const info = await api("/api/santa/audio-info");
    $("voiceEngine").textContent = info.tts
      ? "Santa voice: ElevenLabs (Mr. Claus) is set up."
      : "Santa voice: browser voice (no ElevenLabs key set on the server).";
  } catch (e) {}
}

(async function boot() {
  try {
    const me = await api("/api/santa/me");
    if (me.authed) showDesk();
    else showGate();
  } catch (e) {
    showGate();
  }
})();
