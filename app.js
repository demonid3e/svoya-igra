import { firebaseConfig } from './firebase-config.js?v=0.6.9';
import { demoPack } from './demo-pack.js?v=0.6.9';
import { bundledPacks } from './packs.js?v=0.6.9';

const VERSION = '0.6.9';
const HOST_PASSWORD = 'admin';
const EARLY_BUZZ_LOCK_MS = 2000; // штраф за фальстарт
const BUZZ_SYNC_MS = 300; // синхронное открытие кнопок у всех игроков
const ROOM_IDLE_MS = 60 * 60 * 1000; // закрывается только лобби после 60 минут без активности; начатая игра не закрывается
function hostUnlocked() {
  try { return sessionStorage.getItem('si_host_unlocked') === '1'; } catch { return false; }
}
function renderHostPassword() {
  mode = 'home';
  appEl.innerHTML = `
  <div class="home">
    <h1>Ведущий</h1>
    <p class="sub">Введи пароль ведущего, чтобы создать комнату и видеть вопросы с ответами.</p>
    <form class="join-form" id="hostPassForm">
      <label>Пароль
        <input id="hostPassInput" type="password" autocomplete="current-password" required>
      </label>
      <button class="btn-gold" type="submit" style="padding:14px;font-weight:800">Войти</button>
      <button class="btn-blue" type="button" data-action="go-home" style="padding:12px;font-weight:700">Назад</button>
    </form>
  </div>`;
  document.getElementById('hostPassForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = document.getElementById('hostPassInput')?.value || '';
    if (value !== HOST_PASSWORD) {
      showError('Неверный пароль');
      const input = document.getElementById('hostPassInput');
      if (input) { input.value = ''; input.focus(); }
      return;
    }
    clearError();
    try { sessionStorage.setItem('si_host_unlocked', '1'); } catch { /* без сессии спросим ещё раз */ }
    startHost();
  });
  document.getElementById('hostPassInput')?.focus();
}
const PLAYER_ICONS = ['🤡','🐸','🦄','🐙','🦖','🍕','🚀','🐱','🦉','🐷',
  '🦊','🐼','🦁','🐯','🐵','🦜','🐢','🦩','🍩','👽'];
const COLORS = ['#ff5a4d', '#ffd34d', '#4dd08a', '#4da3ff', '#c77dff', '#ff9f43', '#ff6fb5', '#4dd0d0', '#a3d94d', '#ffffff'];
const appEl = document.getElementById('app');
const connPill = document.getElementById('connPill');
const errorBar = document.getElementById('errorBar');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const clampInt = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));

function showError(msg) {
  errorBar.textContent = msg;
  errorBar.hidden = false;
}
function clearError() { errorBar.hidden = true; }
window.addEventListener('error', (e) => showError('Ошибка: ' + (e.message || 'неизвестная')));
window.addEventListener('unhandledrejection', (e) => showError('Ошибка: ' + (e.reason?.message || e.reason || 'неизвестная')));

function setConn(text, cls) {
  connPill.textContent = text;
  connPill.className = 'conn-pill' + (cls ? ' ' + cls : '');
}

/* ================= transport ================= */

const forceDemo = new URLSearchParams(location.search).has('demo');
const firebaseReady = !forceDemo && firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith('YOUR_')
  && /firebasedatabase\.app|firebaseio\.com/.test(firebaseConfig.databaseURL || '');

class FirebaseTransport {
  constructor() { this.db = null; this.mods = null; this.uid = null; }
  async init() {
    const V = '10.13.2';
    const [appMod, authMod, dbMod] = await Promise.all([
      import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`),
      import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`)
    ]);
    this.mods = dbMod;
    const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(firebaseConfig);
    const auth = authMod.getAuth(app);
    const cred = auth.currentUser ? { user: auth.currentUser }
      : await authMod.signInAnonymously(auth);
    this.uid = cred.user.uid;
    this.db = dbMod.getDatabase(app);
    this.serverOffset = 0;
    dbMod.onValue(dbMod.ref(this.db, '.info/serverTimeOffset'), (snap) => {
      this.serverOffset = snap.val() || 0;
    });
    dbMod.onValue(dbMod.ref(this.db, '.info/connected'), (snap) => {
      if (snap.val()) setConn('Firebase: подключено', 'ok');
      else setConn('Firebase: нет соединения', 'bad');
    });
  }
  ref(path) {
    if (!this.db || !this.mods) throw new Error('Firebase ещё не подключён, подожди секунду и попробуй ещё раз');
    return this.mods.ref(this.db, path);
  }
  async roomExists(code) {
    const snap = await this.mods.get(this.ref(`rooms/${code}/hostUid`));
    return snap.exists();
  }
  async createRoom(code, state) {
    if (await this.roomExists(code)) throw new Error('room-exists');
    await this.mods.set(this.ref(`rooms/${code}/hostUid`), this.uid);
    await this.mods.set(this.ref(`rooms/${code}/state`), state);
  }
  watchState(code, cb) {
    this.mods.onValue(this.ref(`rooms/${code}/state`), (snap) => cb(snap.val()),
      (err) => showError('Firebase: ' + err.message));
  }
  async writeState(code, state) {
    await this.mods.set(this.ref(`rooms/${code}/state`), state);
  }
  async sendAction(code, action) {
    await this.mods.push(this.ref(`rooms/${code}/actions`),
      { ...action, ts: this.mods.serverTimestamp() });
  }
  watchActions(code, cb) {
    this.mods.onChildAdded(this.ref(`rooms/${code}/actions`),
      (snap) => cb(snap.key, snap.val()),
      (err) => showError('Firebase: ' + err.message));
  }
  async deleteAction(code, id) {
    try { await this.mods.remove(this.ref(`rooms/${code}/actions/${id}`)); } catch { /* уже удалено */ }
  }
  async writeMedia(code, media) {
    if (media) await this.mods.set(this.ref(`rooms/${code}/media`), media);
    else await this.mods.remove(this.ref(`rooms/${code}/media`));
  }
  watchMedia(code, cb) {
    this.mods.onValue(this.ref(`rooms/${code}/media`), (snap) => cb(snap.val()),
      (err) => showError('Firebase: ' + err.message));
  }
}

// Демо-режим без Firebase: синхронизация только между вкладками одного браузера.
class LocalTransport {
  constructor() { this.timers = []; this.uid = null; }
  async init() { setConn('Демо-режим: один браузер', 'bad'); }
  stateKey(code) { return `si_room_${code}_state`; }
  actionsKey(code) { return `si_room_${code}_actions`; }
  readState(code) {
    try { return JSON.parse(localStorage.getItem(this.stateKey(code))); } catch { return null; }
  }
  async roomExists(code) {
    return !!localStorage.getItem(this.stateKey(code));
  }
  async createRoom(code, state) {
    if (await this.roomExists(code)) throw new Error('room-exists');
    localStorage.removeItem(this.actionsKey(code));
    localStorage.setItem(this.stateKey(code), JSON.stringify(state));
  }
  watchState(code, cb) {
    let last = '';
    const tick = () => {
      const raw = localStorage.getItem(this.stateKey(code)) || '';
      if (raw !== last) { last = raw; cb(raw ? JSON.parse(raw) : null); }
    };
    tick();
    this.timers.push(setInterval(tick, 400));
  }
  async writeState(code, state) {
    localStorage.setItem(this.stateKey(code), JSON.stringify(state));
  }
  async sendAction(code, action) {
    const list = JSON.parse(localStorage.getItem(this.actionsKey(code)) || '[]');
    list.push({ id: uid(), ...action, ts: Date.now() });
    localStorage.setItem(this.actionsKey(code), JSON.stringify(list));
  }
  watchActions(code, cb) {
    const seen = new Set();
    const tick = () => {
      const list = JSON.parse(localStorage.getItem(this.actionsKey(code)) || '[]');
      for (const a of list) {
        if (!seen.has(a.id)) { seen.add(a.id); cb(a.id, a); }
      }
    };
    tick();
    this.timers.push(setInterval(tick, 300));
  }
  async deleteAction(code, id) {
    const list = JSON.parse(localStorage.getItem(this.actionsKey(code)) || '[]')
      .filter((a) => a.id !== id);
    localStorage.setItem(this.actionsKey(code), JSON.stringify(list));
  }
  mediaKey(code) { return `si_room_${code}_media`; }
  async writeMedia(code, media) {
    if (media) localStorage.setItem(this.mediaKey(code), JSON.stringify(media));
    else localStorage.removeItem(this.mediaKey(code));
  }
  watchMedia(code, cb) {
    let last = '';
    const tick = () => {
      const raw = localStorage.getItem(this.mediaKey(code)) || '';
      if (raw !== last) { last = raw; cb(raw ? JSON.parse(raw) : null); }
    };
    tick();
    this.timers.push(setInterval(tick, 400));
  }
}

const transport = firebaseReady ? new FirebaseTransport() : new LocalTransport();
// Общее серверное время: часы телефонов могут расходиться на секунды.
function serverNow() { return Date.now() + (transport.serverOffset || 0); }
let transportReady = null;
function ensureTransport() {
  if (!transportReady) {
    transportReady = transport.init().catch((err) => {
      transportReady = null; // следующая попытка подключится заново
      showError('Не удалось подключиться: ' + err.message
        + (firebaseReady ? ' Проверь интернет и попробуй ещё раз.' : ''));
      throw err;
    });
  }
  return transportReady;
}

/* ================= shared state ================= */

let mode = 'home';           // home | host | player
let roomCode = '';
let state = null;            // состояние комнаты (пишет только ведущий)
let pack = null;             // пакет вопросов (только у ведущего)
let answerVisible = true;
let buzzSent = false;
let lastBuzzedBy = null;
let currentMedia = null; // {key, image, audio} текущего вопроса (дисплей/игроки)
// Ставки и ответы финала до показа знает только ведущий.
let hostSecrets = { auctionBets: {}, finalBets: {}, finalAnswers: {} };
// Свои ставки/ответ игрок помнит локально: в общем состоянии их нет.
let myLocal = { auctionBet: null, finalBet: null, finalAnswer: '' };
let localLock = null; // {key, from, until} — таймер фальстарта по часам телефона игрока

function safeMediaSrc(src, kind) {
  if (!src || typeof src !== 'string') return null;
  if (src.startsWith(`data:${kind}/`) || src.startsWith('https://')) return src;
  return null;
}
function mediaHtml(item) {
  if (!item) return '';
  const img = safeMediaSrc(item.image, 'image');
  const audio = safeMediaSrc(item.audio, 'audio');
  if (!img && !audio) return '';
  return `<div class="q-media">
    ${img ? `<img src="${esc(img)}" alt="">` : ''}
    ${audio ? `<audio controls autoplay src="${esc(audio)}"></audio>` : ''}
  </div>`;
}
function publishMedia(item) {
  const key = Date.now();
  const image = safeMediaSrc(item?.image, 'image');
  const audio = safeMediaSrc(item?.audio, 'audio');
  ensureTransport()
    .then(() => transport.writeMedia(roomCode,
      (image || audio) ? { key, image: image || null, audio: audio || null } : null))
    .catch((err) => showError('Медиа вопроса не отправилось: ' + err.message));
  return key;
}
function clearMedia() {
  ensureTransport().then(() => transport.writeMedia(roomCode, null)).catch(() => {});
}

let playerId = (() => {
  let id = localStorage.getItem('si_player_id');
  if (!id) { id = uid(); localStorage.setItem('si_player_id', id); }
  return id;
})();

// Firebase выкидывает пустые объекты: возвращаем их на месте при получении состояния.
function normalizeState(st) {
  if (!st) return st;
  st.players = st.players || {};
  st.used = st.used || {};
  st.history = st.history || [];
  if (st.current) {
    st.current.bets = st.current.bets || {};
    st.current.excluded = st.current.excluded || {};
    st.current.early = st.current.early || {};
  }
  if (st.final) {
    st.final.bets = st.final.bets || {};
    st.final.answers = st.final.answers || {};
    st.final.judged = st.final.judged || {};
    st.final.themes = st.final.themes || [];
    st.final.remaining = st.final.remaining || [];
    st.final.eligible = st.final.eligible || [];
    st.final.betBy = st.final.betBy || [];
    st.final.answeredBy = st.final.answeredBy || [];
  }
  if (st.current) {
    st.current.betBy = st.current.betBy || [];
    st.current.reactions = st.current.reactions || {};
  }
  return st;
}

function playersList() {
  if (!state?.players) return [];
  return Object.entries(state.players)
    .map(([id, p]) => ({ id, ...p }))
    .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
}
function playerName(id) { return state?.players?.[id]?.name || 'Игрок'; }
function priceFor(round, qIdx) { return (qIdx + 1) * 100 * round; }
function cellKey(round, tIdx, qIdx) { return `r${round}-t${tIdx}-q${qIdx}`; }
function boardComplete() {
  if (!state) return false;
  for (let t = 0; t < 6; t++) for (let q = 0; q < 5; q++) {
    if (!state.used?.[cellKey(state.round, t, q)]) return false;
  }
  return true;
}
function winner() {
  const list = playersList();
  if (!list.length) return null;
  return list.reduce((best, p) => (p.score > best.score ? p : best), list[0]);
}

function beep(freq = 880, ms = 220, delayMs = 0, type = 'sine') {
  try {
    const ctx = beep.ctx || (beep.ctx = new (window.AudioContext || window.webkitAudioContext)());
    if (ctx.state === 'suspended') ctx.resume();
    const start = ctx.currentTime + delayMs / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.18, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + ms / 1000);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + ms / 1000);
  } catch { /* звук не критичен, статус виден на экране */ }
}

// Эффект результата: верно — восходящие ноты, неверно — низкий зуммер.
function playResultSound(correct) {
  if (correct) {
    beep(659, 160, 0);
    beep(880, 160, 130);
    beep(1319, 320, 260);
  } else {
    beep(233, 260, 0, 'sawtooth');
    beep(174, 420, 200, 'sawtooth');
  }
}
let lastResultTs = null;
function playResultIfNeeded() {
  const r = state?.lastResult;
  if (r?.ts && r.ts !== lastResultTs) {
    lastResultTs = r.ts;
    if (Date.now() - r.ts < 15000) playResultSound(!!r.correct);
  }
}

// Озвучка вопросов (TTS). Голос — русский, если устройство его отдаёт.
const MALE_VOICE_HINTS = ['pavel', 'dmitry', 'dmitri', 'yuri', 'boris', 'male', 'муж', 'павел', 'дмитрий', 'юрий', 'борис'];
const FEMALE_VOICE_HINTS = ['irina', 'milena', 'svetlana', 'ekaterina', 'female', 'жен', 'ирина', 'милена', 'светлана', 'екатерина'];
function russianVoices() {
  try {
    return speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('ru'));
  } catch { return []; }
}
function pickRussianVoice() {
  try {
    const ru = russianVoices();
    if (!ru.length) return null;
    const chosen = localStorage.getItem('si_voice_name');
    const manual = chosen && ru.find((v) => v.name === chosen);
    if (manual) return manual;
    const name = (v) => (v.name || '').toLowerCase();
    return ru.find((v) => MALE_VOICE_HINTS.some((h) => name(v).includes(h)))
      || ru.find((v) => !FEMALE_VOICE_HINTS.some((h) => name(v).includes(h)))
      || ru[0];
  } catch { return null; }
}
function voicePickerHtml() {
  const ru = russianVoices();
  let html = '';
  if (!ru.length) {
    html += `<div class="muted">Браузер не показывает список голосов (читает голосом по умолчанию).</div>
      <button class="btn-blue" data-action="load-voices">Загрузить список голосов</button>`;
  } else {
    const current = pickRussianVoice()?.name;
    html += '<div class="muted">Голос на этом устройстве (нажми, чтобы послушать и выбрать):</div>'
      + ru.map((v) => `<button class="${v.name === current ? 'btn-gold' : 'btn-blue'}"
          data-action="pick-voice" data-name="${esc(v.name)}">${v.name === current ? '✓ ' : ''}${esc(v.name)}</button>`).join('');
  }
  return html;
}
let voicePollTimer = null;
function pollVoices() {
  if (voicePollTimer) return;
  let tries = 0;
  voicePollTimer = setInterval(() => {
    tries += 1;
    if (russianVoices().length || tries >= 15) {
      clearInterval(voicePollTimer);
      voicePollTimer = null;
      if (mode === 'host' || mode === 'display') render();
    }
  }, 400);
}
function speak(text) {
  try {
    if (!('speechSynthesis' in window) || !text) return false;
    speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'ru-RU';
    utter.rate = 0.95;
    const voice = pickRussianVoice();
    if (voice) utter.voice = voice;
    speechSynthesis.speak(utter);
    return true;
  } catch { return false; }
}
let lastSpokenKey = null;
function speakCurrentIfNeeded() {
  if (!state?.ttsDisplay) return;
  const c = state.current;
  let key = null; let text = null;
  if (c && state.phase === 'cat') { key = `cat-${c.round}-${c.themeIdx}-${c.qIdx}`; text = 'Кот в мешке!'; }
  else if (c && ['question', 'buzzed', 'auction', 'assigned'].includes(state.phase)) {
    key = `q-${c.round}-${c.themeIdx}-${c.qIdx}`; text = `${c.theme}. ${c.price}. ${c.question}`;
  } else if (state.phase === 'finalQuestion' && state.final?.question) {
    key = 'final'; text = state.final.question;
  }
  if (key && key !== lastSpokenKey) { lastSpokenKey = key; speak(text); }
  if (!key) lastSpokenKey = null;
}

// Таймер на экране: только отображение, состояние не пишет.
setInterval(() => {
  document.querySelectorAll('[data-deadline]').forEach((el) => {
    const left = Math.max(0, Math.ceil((Number(el.dataset.deadline) - Date.now()) / 1000));
    el.textContent = left + ' c';
    el.classList.toggle('low', left <= 5);
  });
}, 250);

function reactionHtml(c) {
  if (!c?.reactions) return '';
  const entries = Object.entries(c.reactions)
    .filter(([, ms]) => ms !== null && ms !== undefined)
    .sort((a, b) => a[1] - b[1]);
  if (!entries.length) return '';
  return `<div class="reactions">${entries.map(([pid, ms]) =>
    `<span class="reaction ${pid === c.buzzedBy ? 'first' : ''}">${esc(playerName(pid))} · ${ms} мс</span>`).join('')}</div>`;
}
function scoresHtml(highlightId) {
  const list = playersList();
  if (!list.length) return '<p class="hint">Пока никого нет. Игроки заходят по QR-коду или коду комнаты.</p>';
  return list.map((p) => `
    <div class="player-row ${p.id === highlightId ? 'buzzed' : ''}">
      <span class="dot" style="background:${esc(p.color)}"></span>
      <span class="picon">${esc(p.icon || '🐸')}</span>
      <span class="pname">${esc(p.name)}</span>
      <span class="pscore">${p.score}</span>
      ${mode === 'host' ? `<span class="score-btns">
        <button data-action="score" data-id="${p.id}" data-delta="-100" title="−100">−</button>
        <button data-action="score" data-id="${p.id}" data-delta="100" title="+100">+</button>
        <button data-action="remove-player" data-id="${p.id}" title="Удалить игрока">✕</button>
      </span>` : ''}
    </div>`).join('');
}

/* ================= host ================= */

function loadPack() {
  try {
    const raw = localStorage.getItem('si_pack');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (validatePack(parsed) === true) return parsed;
    }
  } catch { /* битый пакет не трогаем молча: ниже демо, ошибка видна при импорте */ }
  return demoPack;
}

function validatePack(p) {
  if (!p || !Array.isArray(p.rounds) || !p.rounds.length) return 'нет rounds';
  for (const [ri, round] of p.rounds.entries()) {
    if (!Array.isArray(round.themes) || round.themes.length !== 6) {
      return `раунд ${ri + 1}: нужно ровно 6 тем`;
    }
    for (const theme of round.themes) {
      if (!theme.name || !Array.isArray(theme.questions) || theme.questions.length !== 5) {
        return `тема «${theme.name || '?'}»: нужно ровно 5 вопросов`;
      }
      for (const q of theme.questions) {
        if (!q.q || !q.a) return `тема «${theme.name}»: у вопроса нет q или a`;
      }
    }
  }
  if (!Array.isArray(p.final) || p.final.length !== 7) return 'финал: нужно ровно 7 тем';
  for (const f of p.final) if (!f.theme || !f.q || !f.a) return 'финал: у темы нет theme, q или a';
  return true;
}

function newGameState(code) {
  return {
    version: VERSION,
    code,
    phase: 'lobby',
    round: 1,
    roundsTotal: pack.rounds.length,
    themes: pack.rounds[0].themes.map((t) => t.name),
    packName: pack.name || 'Пакет без названия',
    players: {},
    used: {},
    current: null,
    final: null,
    message: 'Ожидание игроков',
    ttsDisplay: false,
    theme: 'classic',
    lastResult: null,
    history: [],
    chooserId: null,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
}

function saveHostSession() {
  if (mode !== 'host' || !state || state.phase === 'closed') return;
  try {
    localStorage.setItem('si_host_session', JSON.stringify({
      code: roomCode, state, packName: pack?.name || '', savedAt: Date.now(),
      secrets: hostSecrets
    }));
  } catch { /* сессия не влезла — игра продолжается без восстановления */ }
}
function loadHostSession() {
  try {
    const raw = localStorage.getItem('si_host_session');
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (!session?.code || !session?.state) return null;
    if (Date.now() - (session.savedAt || 0) > 12 * 60 * 60 * 1000) return null;
    return session;
  } catch { return null; }
}

let saveChain = Promise.resolve();
function save() {
  state.updatedAt = Date.now();
  saveHostSession();
  render();
  const snapshot = JSON.parse(JSON.stringify(state));
  const code = roomCode;
  saveChain = saveChain.then(async () => {
    try {
      await ensureTransport();
      await transport.writeState(code, snapshot);
      clearError();
    } catch (err) {
      showError('Не удалось сохранить состояние: ' + err.message);
    }
  });
  return saveChain;
}

async function startHost() {
  clearError();
  mode = 'host';
  pack = loadPack();
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  state = null;
  appEl.innerHTML = `<div class="home"><h1>Своя игра</h1>
    <p class="sub">Создаём комнату…</p></div>`;
  try {
    await ensureTransport();
    let created = false;
    for (let attempt = 0; attempt < 6 && !created; attempt += 1) {
      roomCode = Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
      state = newGameState(roomCode);
      try {
        await transport.createRoom(roomCode, state);
        created = true;
      } catch (err) {
        if (err.message !== 'room-exists') throw err;
      }
    }
    if (!created) throw new Error('не удалось подобрать свободный код комнаты');
    hostSecrets = { auctionBets: {}, finalBets: {}, finalAnswers: {} };
    saveHostSession();
  } catch (err) {
    mode = 'home';
    state = null;
    renderHome();
    showError('Комната не создалась: ' + err.message + ' Нажми «Ведущий» ещё раз.');
    return;
  }
  transport.watchActions(roomCode, handleAction);
  pollVoices();
  render();
}

async function resumeHost() {
  const session = loadHostSession();
  if (!session) { showError('Сохранённой комнаты нет'); return; }
  clearError();
  mode = 'host';
  pack = loadPack();
  roomCode = session.code;
  state = normalizeState(session.state);
  hostSecrets = session.secrets || { auctionBets: {}, finalBets: {}, finalAnswers: {} };
  appEl.innerHTML = `<div class="home"><h1>Своя игра</h1>
    <p class="sub">Возвращаемся в комнату ${esc(roomCode)}…</p></div>`;
  try {
    await ensureTransport();
    await transport.writeState(roomCode, state);
  } catch (err) {
    mode = 'home';
    state = null;
    renderHome();
    showError('Не удалось продолжить комнату: ' + err.message);
    return;
  }
  if (session.packName && pack.name && session.packName !== pack.name) {
    showError(`Внимание: сейчас загружен пакет «${pack.name}», а игра шла на «${session.packName}». Ответы могут не совпадать.`);
  }
  transport.watchActions(roomCode, handleAction);
  pollVoices();
  render();
}

function handleAction(id, action) {
  if (!action || mode !== 'host' || !state) return;
  const pid = action.playerId;
  if (typeof pid !== 'string' || !/^[A-Za-z0-9_-]{2,64}$/.test(pid)) {
    transport.deleteAction(roomCode, id);
    return;
  }
  let changed = false;

  if (action.type === 'join' && pid) {
    const name = String(action.name || 'Игрок').slice(0, 24);
    const icon = PLAYER_ICONS.includes(action.icon) ? action.icon : '🐸';
    if (!state.players[pid]) {
      if (Object.keys(state.players).length >= 10) {
        transport.deleteAction(roomCode, id);
        return;
      }
      state.players[pid] = {
        name,
        icon,
        color: COLORS[Object.keys(state.players).length % COLORS.length],
        score: 0,
        joinedAt: Date.now()
      };
    } else {
      state.players[pid].name = name;
      state.players[pid].icon = icon;
    }
    changed = true;
  } else if (action.type === 'chooseCell' && state.players[pid]
      && state.phase === 'board' && state.chooserId === pid) {
    openCell(Number(action.t), Number(action.q));
    changed = false; // openCell сам сохраняет
  } else if (action.type === 'buzz' && state.players[pid]) {
    const c = state.current;
    if (state.phase === 'question' && c && (!c.buzzOpen || (c.buzzOpenAt && serverNow() < c.buzzOpenAt)) && !c.excluded?.[pid] && !c.early?.[pid]) {
      // Фальстарт: нажал до «Можно отвечать!» — блокировка после открытия.
      c.early = c.early || {};
      c.early[pid] = Date.now();
      changed = true;
    } else if (state.phase === 'question' && c?.buzzOpen && !c.buzzedBy && !c.excluded?.[pid]
        && !(c.early?.[pid] && c.buzzOpenAt && serverNow() < c.buzzOpenAt + EARLY_BUZZ_LOCK_MS)) {
      c.buzzedBy = pid;
      c.buzzOpen = false;
      c.reactionMs = c.buzzOpenAt ? serverNow() - c.buzzOpenAt : null;
      c.reactions = c.reactions || {};
      c.reactions[pid] = c.reactionMs;
      c.deadline = Date.now() + 30000;
      state.phase = 'buzzed';
      beep(880, 260);
      changed = true;
    } else if (state.phase === 'buzzed' && c?.buzzOpenAt && !c.excluded?.[pid]
        && c.reactions && c.reactions[pid] === undefined) {
      // Остальные тоже нажимают: фиксируем их время реакции для табло.
      c.reactions[pid] = serverNow() - c.buzzOpenAt;
      changed = true;
    }
  } else if (action.type === 'auctionBet' && state.players[pid] && state.phase === 'auction') {
    const c = state.current;
    const floor = c.highBet ? c.highBet + 100 : c.price;
    const maxBet = Math.max(c.price, state.players[pid].score);
    const bet = clampInt(action.bet, floor, Math.max(floor, maxBet));
    if (bet > (c.highBet || 0) && bet <= Math.max(maxBet, floor)) {
      c.highBet = bet;
      c.highBy = pid;
      if (!c.betBy.includes(pid)) c.betBy.push(pid);
      changed = true;
    }
  } else if (action.type === 'finalBet' && state.phase === 'finalBet'
      && state.final?.eligible?.includes(pid)) {
    hostSecrets.finalBets[pid] = clampInt(action.bet, 0, Math.max(0, state.players[pid].score));
    if (!state.final.betBy.includes(pid)) state.final.betBy.push(pid);
    changed = true;
  } else if (action.type === 'finalAnswer' && state.phase === 'finalQuestion'
      && state.final?.eligible?.includes(pid)) {
    hostSecrets.finalAnswers[pid] = String(action.answer || '').slice(0, 200);
    if (!state.final.answeredBy.includes(pid)) state.final.answeredBy.push(pid);
    changed = true;
  }

  transport.deleteAction(roomCode, id);
  if (changed) save();
}

function currentQuestion() {
  const c = state?.current;
  if (!c || !pack) return null;
  return pack.rounds[c.round - 1]?.themes[c.themeIdx]?.questions[c.qIdx] || null;
}

function openCell(tIdx, qIdx) {
  if (state.phase !== 'lobby' && state.phase !== 'board') return;
  const key = cellKey(state.round, tIdx, qIdx);
  if (state.used[key]) return;
  const theme = pack.rounds[state.round - 1].themes[tIdx];
  const q = theme.questions[qIdx];
  state.used[key] = true;
  answerVisible = true;
  state.current = {
    round: state.round,
    themeIdx: tIdx,
    qIdx,
    theme: theme.name,
    question: q.q,
    type: q.type || 'normal',
    price: priceFor(state.round, qIdx),
    buzzOpen: false,
    buzzedBy: null,
    assignedTo: null,
    excluded: {},
    early: {},
    buzzOpenAt: null,
    betBy: [],
    deadline: null,
    mediaKey: publishMedia(q)
  };
  hostSecrets.auctionBets = {};
  state.phase = q.type === 'cat' ? 'cat' : q.type === 'auction' ? 'auction' : 'question';
  state.message = '';
  if (localStorage.getItem('si_tts_host') === '1') {
    speak(q.type === 'cat' ? 'Кот в мешке!' : `${theme.name}. ${state.current.price}. ${q.q}`);
  }
  save();
}

function roomIdle() {
  // Только лобби: начатая игра (со счетами) не закрывается по простою —
  // перерыв на ужин/полночь не должен терять игру.
  return !!state && state.phase === 'lobby' && state.updatedAt
    && Date.now() - state.updatedAt > ROOM_IDLE_MS;
}
function closedHtml() {
  return `<div class="home">
    <h1>Своя игра</h1>
    <p class="sub">Комната ${esc(roomCode)} закрыта: 60 минут без активности в лобби.</p>
    <div class="choices">
      <button class="big-choice" data-action="go-home">На главный экран</button>
    </div>
  </div>`;
}
function closeRoomIdle() {
  if (mode !== 'host' || !state || state.phase === 'closed') return;
  state.phase = 'closed';
  state.current = null;
  state.message = 'Комната закрыта: 60 минут без активности в лобби';
  clearMedia();
  try { localStorage.removeItem('si_host_session'); } catch { /* не критично */ }
  save();
}
setInterval(() => {
  if (mode === 'host' && roomIdle()) closeRoomIdle();
  else if ((mode === 'display' || mode === 'player') && roomIdle()) render();
}, 30000);

function logHistory(text) {
  state.history = state.history || [];
  state.history.unshift({ ts: Date.now(), text });
  state.history = state.history.slice(0, 120);
}
function closeQuestion(message) {
  const c = state.current;
  const pq = c ? pack?.rounds[c.round - 1]?.themes[c.themeIdx]?.questions[c.qIdx] : null;
  state.current = null;
  clearMedia();
  state.message = message || (boardComplete() ? 'Раунд закончен' : '');
  if (c) logHistory(`${c.theme} · ${c.price} — ${state.message}. Ответ: ${pq?.a || '—'}`);
  if (c && pq?.a) {
    // Показываем правильный ответ на планшете, пока ведущий не нажмёт «Дальше».
    state.reveal = { theme: c.theme, price: c.price, question: c.question, answer: pq.a, message: state.message };
    state.phase = 'reveal';
  } else {
    state.reveal = null;
    state.phase = 'board';
  }
  save();
}

function judge(correct) {
  const c = state.current;
  if (!c) return;
  const target = c.buzzedBy || c.assignedTo;
  if (!target) return;
  const p = state.players[target];
  state.lastResult = { correct: !!correct, ts: Date.now() };
  playResultSound(correct);
  if (correct) {
    p.score += c.price;
    state.chooserId = target;
    closeQuestion(`${p.name}: верно, +${c.price}${c.reactionMs != null ? ` (⚡ ${c.reactionMs} мс)` : ''}`);
    return;
  }
  p.score -= c.price;
  if (c.assignedTo) {
    closeQuestion(`${p.name}: неверно, −${c.price}`);
    return;
  }
  c.excluded[target] = true;
  c.buzzedBy = null;
  const remaining = playersList().filter((pl) => !c.excluded[pl.id]);
  if (!remaining.length) {
    closeQuestion('Никто не ответил верно');
    return;
  }
  logHistory(`${c.theme} · ${c.price} — ${p.name}: неверно, −${c.price}${c.reactionMs != null ? ` (⚡ ${c.reactionMs} мс)` : ''}. Кнопки открыты для остальных`);
  state.phase = 'question';
  c.buzzOpen = true;
  c.buzzOpenAt = serverNow() + BUZZ_SYNC_MS;
  c.reactionMs = null;
  c.reactions = {};
  c.early = {};
  c.deadline = Date.now() + 20000;
  save();
}

function startFinal() {
  state.current = null;
  clearMedia();
  hostSecrets.finalBets = {};
  hostSecrets.finalAnswers = {};
  const eligible = playersList().filter((p) => p.score > 0).map((p) => p.id);
  state.final = {
    themes: pack.final.map((f) => f.theme),
    remaining: pack.final.map((_, i) => i),
    selected: null,
    question: null,
    eligible,
    betBy: [],
    answeredBy: [],
    bets: {},
    answers: {},
    judged: {},
    deadline: null
  };
  if (!eligible.length) {
    state.phase = 'finished';
    state.message = 'В финал никто не прошёл по счёту';
  } else {
    state.phase = 'finalThemes';
    state.message = '';
  }
  save();
}

function hostAction(action, el) {
  const id = el.dataset.id;
  switch (action) {
    case 'cell': openCell(Number(el.dataset.t), Number(el.dataset.q)); break;
    case 'remove-player': {
      const pl = state.players[id];
      if (!pl || !confirm(`Удалить игрока ${pl.name}? Он сможет зайти заново с нулём.`)) break;
      logHistory(`Игрок удалён ведущим: ${pl.name} (было ${pl.score})`);
      delete state.players[id];
      if (state.chooserId === id) state.chooserId = null;
      const c = state.current;
      if (c && (c.buzzedBy === id || c.assignedTo === id)) {
        c.buzzedBy = null; c.assignedTo = null; c.buzzOpen = false;
        state.phase = 'question';
        state.message = 'Игрок удалён, вопрос открыт заново';
      }
      save(); break;
    }
    case 'set-chooser':
      state.chooserId = id;
      state.message = `Выбирает вопрос: ${playerName(id)}`;
      save(); break;
    case 'score':
      if (state.players[id]) { state.players[id].score += Number(el.dataset.delta); save(); }
      break;
    case 'start-board':
      state.phase = 'board'; state.message = ''; save(); break;
    case 'allow-buzz':
      state.current.buzzOpen = true;
      state.current.buzzOpenAt = serverNow() + BUZZ_SYNC_MS;
      state.current.deadline = Date.now() + 20000;
      save(); break;
    case 'judge-correct': judge(true); break;
    case 'judge-wrong': judge(false); break;
    case 'skip': closeQuestion('Вопрос пропущен'); break;
    case 'reveal-next':
      state.reveal = null;
      state.phase = 'board';
      save(); break;
    case 'toggle-answer': answerVisible = !answerVisible; render(); break;
    case 'cat-assign':
      logHistory(`Кот в мешке (${state.current.theme} · ${state.current.price}) отдан: ${playerName(id)}`);
      state.current.assignedTo = id;
      state.current.deadline = Date.now() + 30000;
      state.phase = 'assigned';
      if (localStorage.getItem('si_tts_host') === '1') speak(state.current.question);
      save(); break;
    case 'auction-start': {
      const c = state.current;
      if (!c.highBy) { showError('Ставок пока нет'); break; }
      c.assignedTo = c.highBy;
      c.price = c.highBet;
      logHistory(`Аукцион ${c.theme}: продано ${playerName(c.highBy)} за ${c.highBet}`);
      c.deadline = Date.now() + 30000;
      state.phase = 'assigned';
      save(); break;
    }
    case 'next-round':
      if (state.round < state.roundsTotal) {
        state.round += 1;
        state.themes = pack.rounds[state.round - 1].themes.map((t) => t.name);
        state.phase = 'board';
        state.message = `Раунд ${state.round}`;
        save();
      } else startFinal();
      break;
    case 'start-final': startFinal(); break;
    case 'final-eliminate': {
      const idx = Number(el.dataset.idx);
      state.final.remaining = state.final.remaining.filter((i) => i !== idx);
      if (state.final.remaining.length === 1) {
        state.final.selected = state.final.remaining[0];
        state.phase = 'finalBet';
      }
      save(); break;
    }
    case 'final-question': {
      const f = pack.final[state.final.selected];
      state.final.question = f.q;
      state.final.mediaKey = publishMedia(f);
      state.final.deadline = Date.now() + 60000;
      answerVisible = true;
      state.phase = 'finalQuestion';
      if (localStorage.getItem('si_tts_host') === '1') speak(f.q);
      save(); break;
    }
    case 'final-reveal':
      state.final.bets = { ...hostSecrets.finalBets };
      state.final.answers = { ...hostSecrets.finalAnswers };
      state.phase = 'finalReveal'; save(); break;
    case 'final-judge': {
      const correct = el.dataset.correct === '1';
      if (state.final.judged[id] !== undefined) break;
      state.final.judged[id] = correct;
      state.lastResult = { correct, ts: Date.now() };
      playResultSound(correct);
      const bet = hostSecrets.finalBets[id] ?? state.final.bets[id] ?? 0;
      state.players[id].score += correct ? bet : -bet;
      logHistory(`Финал — ${playerName(id)}: «${hostSecrets.finalAnswers[id] || state.final.answers[id] || '—'}», ставка ${bet}, ${correct ? 'верно +' + bet : 'неверно −' + bet}`);
      if (state.final.eligible.every((pid) => state.final.judged[pid] !== undefined)) {
        state.phase = 'finished';
      }
      save(); break;
    }
    case 'reset-game': {
      const players = state.players;
      Object.values(players).forEach((p) => { p.score = 0; });
      const keepTts = state.ttsDisplay;
      const keepTheme = state.theme;
      state = newGameState(roomCode);
      state.players = players;
      state.ttsDisplay = keepTts;
      state.theme = keepTheme;
      state.phase = 'board';
      clearMedia();
      save(); break;
    }
    case 'copy-link':
    case 'copy-display-link': {
      const url = action === 'copy-display-link' ? displayUrl() : joinUrl();
      navigator.clipboard?.writeText(url)
        .then(() => { el.textContent = 'Ссылка скопирована'; })
        .catch(() => showError('Не удалось скопировать. Ссылка: ' + url));
      break;
    }
    case 'toggle-theme':
      state.theme = state.theme === 'newyear' ? 'classic' : 'newyear';
      save(); break;
    case 'toggle-tts-display':
      state.ttsDisplay = !state.ttsDisplay;
      save(); break;
    case 'toggle-tts-host': {
      const on = localStorage.getItem('si_tts_host') === '1';
      localStorage.setItem('si_tts_host', on ? '0' : '1');
      render(); break;
    }
    case 'tts-test':
      if (!speak('Своя игра. Проверка звука. Вопрос за сто.')) {
        showError('На этом устройстве озвучка недоступна');
      }
      break;
    case 'use-bundled': {
      const chosen = bundledPacks[Number(el.dataset.idx)];
      if (!chosen) break;
      if (state.phase !== 'lobby' && !confirm(`Загрузить квиз «${chosen.name}»? Текущая игра начнётся заново, игроки сохранятся, счета в ноль.`)) break;
      pack = chosen;
      localStorage.setItem('si_pack', JSON.stringify(chosen));
      const players = state.players;
      const keepTts = state.ttsDisplay;
      const keepTheme = state.theme;
      state = newGameState(roomCode);
      state.players = players;
      state.ttsDisplay = keepTts;
      state.theme = keepTheme;
      clearMedia();
      save(); break;
    }
    case 'import-pack': document.getElementById('packFile')?.click(); break;
    case 'use-demo': {
      if (!confirm('Вернуть демо-пакет? Текущая игра начнётся заново, игроки и счета сохранятся.')) break;
      localStorage.removeItem('si_pack');
      pack = demoPack;
      const players = state.players;
      const keepTts = state.ttsDisplay;
      const keepTheme = state.theme;
      state = newGameState(roomCode);
      state.players = players;
      state.ttsDisplay = keepTts;
      state.theme = keepTheme;
      clearMedia();
      save(); break;
    }
    case 'export-template': {
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'svoya-igra-pack.json';
      a.click();
      URL.revokeObjectURL(a.href);
      break;
    }
  }
}

function joinUrl() {
  return `${location.origin}${location.pathname}?mode=player&room=${roomCode}`;
}
function displayUrl() {
  return `${location.origin}${location.pathname}?mode=display&room=${roomCode}`;
}

function boardHtml(interactive) {
  const rows = [0, 1, 2, 3, 4].map((qIdx) => `
    <div class="board-row">
      ${state.themes.map((_, tIdx) => {
        const used = state.used?.[cellKey(state.round, tIdx, qIdx)];
        const label = used ? '—' : priceFor(state.round, qIdx);
        return interactive
          ? `<button class="price-cell ${used ? 'used' : ''}" data-action="cell"
              data-t="${tIdx}" data-q="${qIdx}" ${used ? 'disabled' : ''}>${label}</button>`
          : `<div class="price-cell ${used ? 'used' : ''}">${label}</div>`;
      }).join('')}
    </div>`).join('');
  return `<div class="board">
    <div class="board-row">${state.themes.map((t) => `<div class="theme-cell">${esc(t)}</div>`).join('')}</div>
    ${rows}
  </div>`;
}

function renderHost() {
  if (state.phase === 'closed') { appEl.innerHTML = closedHtml(); return; }
  const list = playersList();
  const inQuestion = ['question', 'buzzed', 'cat', 'auction', 'assigned'].includes(state.phase);
  const inFinal = state.phase.startsWith('final') || state.phase === 'finished';


  appEl.innerHTML = `
  <div class="host">
    <div class="host-top">
      <span class="title">Ведущий</span>
      <span class="meta">Раунд ${state.round} из ${state.roundsTotal} · ${esc(state.packName)} · комната ${esc(roomCode)}</span>
      ${state.message ? `<span class="meta">${esc(state.message)}</span>` : ''}
    </div>
    <div class="host-main">
      ${boardHtml(true)}
      <div class="side">
        <div class="panel">
          <h3>Игроки</h3>
          ${scoresHtml(state.current?.buzzedBy || state.current?.assignedTo)}
        </div>
        <div class="panel">
          <h3>🎯 Кто выбирает вопрос</h3>
          <p class="hint" style="margin-bottom:8px">Сейчас: <b>${state.chooserId ? esc(playerName(state.chooserId)) : 'ведущий'}</b>. После верного ответа выбирает ответивший; назначить вручную:</p>
          <div class="assign-grid">${playersList().map((pl) =>
            `<button style="background:${esc(pl.color)}" data-action="set-chooser" data-id="${pl.id}">${esc(pl.icon || '')} ${esc(pl.name)}</button>`).join('')}</div>
        </div>
        <div class="panel">
          <h3>📜 История ответов</h3>
          ${(state.history || []).length
            ? `<div class="history">${state.history.map((h) => `<div class="history-row"><span class="history-time">${new Date(h.ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</span> ${esc(h.text)}</div>`).join('')}</div>`
            : '<p class="hint">Пока пусто. Здесь будут все ответы, ставки и результаты.</p>'}
        </div>
        <div class="panel">
          <h3>Подключение</h3>
          <div class="room-code">${esc(roomCode)}</div>
          <div id="qr"></div>
          <div class="join-url">${esc(joinUrl())}</div>
          <p class="hint">Планшет: открой сайт, выбери «Дисплей» и введи код комнаты.
          Игроки сканируют QR с планшета.</p>
          <div class="stack" style="margin-top:10px">
            <button class="btn-blue" data-action="copy-display-link">Ссылка для планшета-дисплея</button>
            <button class="btn-blue" data-action="copy-link">Ссылка для игроков</button>
          </div>
        </div>
        ${state.phase === 'lobby' ? `<div class="panel">
          <h3>🎲 Квиз для игры</h3>
          <p class="hint" style="margin-bottom:10px">Сейчас: <b>${esc(state.packName)}</b>. Выбери квиз — он загрузится сразу, импорт не нужен.</p>
          <div class="stack">
            ${bundledPacks.map((bp, i) => `<button class="${bp.name === state.packName ? 'btn-gold' : 'btn-blue'}" data-action="use-bundled" data-idx="${i}" style="text-align:left">
              ${i + 1}. ${esc(bp.name)}<br><small style="opacity:.75">${esc(bp.rounds[0].themes.map((t) => t.name).join(' · '))}</small></button>`).join('')}
          </div>
        </div>` : ''}
        <div class="panel">
          <h3>Настройки</h3>
          <div class="stack">
            <button class="${state.theme === 'newyear' ? 'btn-gold' : 'btn-blue'}" data-action="toggle-theme">
              🎄 Новогодний стиль: ${state.theme === 'newyear' ? 'вкл' : 'выкл'}</button>
            <button class="${state.ttsDisplay ? 'btn-gold' : 'btn-blue'}" data-action="toggle-tts-display">
              🔊 Озвучивать вопросы на планшете: ${state.ttsDisplay ? 'вкл' : 'выкл'}</button>
            <button class="${localStorage.getItem('si_tts_host') === '1' ? 'btn-gold' : 'btn-blue'}" data-action="toggle-tts-host">
              🔊 Озвучивать на моём телефоне: ${localStorage.getItem('si_tts_host') === '1' ? 'вкл' : 'выкл'}</button>
            <button class="btn-blue" data-action="tts-test">Проверить звук на этом устройстве</button>
            ${voicePickerHtml()}
          </div>
          <p class="hint" style="margin-top:10px">Вопрос озвучивается при открытии ячейки.
          На планшете звук может потребовать одного касания экрана после входа в дисплей.</p>
        </div>
        <div class="panel">
          <h3>Ведущий</h3>
          <div class="stack">
            ${state.phase === 'lobby' ? '<button class="btn-gold" data-action="start-board">Начать игру</button>' : ''}
            ${boardComplete() && state.phase === 'board' && state.round < state.roundsTotal
              ? `<button class="btn-gold" data-action="next-round">Раунд ${state.round + 1}</button>` : ''}
            ${boardComplete() && state.phase === 'board' && state.round >= state.roundsTotal
              ? '<button class="btn-gold" data-action="start-final">Финальный раунд</button>' : ''}
            ${state.phase === 'board' && !boardComplete() && state.round < state.roundsTotal
              ? `<button class="btn-blue" data-action="next-round">Пропустить к раунду ${state.round + 1}</button>` : ''}
            ${state.phase === 'board' && !boardComplete() && state.round >= state.roundsTotal
              ? '<button class="btn-blue" data-action="start-final">Пропустить к финалу</button>' : ''}
            <a class="btn-blue" href="editor.html" style="text-align:center;text-decoration:none;padding:13px;border-radius:12px;font-weight:700">✏️ Редактор вопросов</a>
            <button class="btn-blue" data-action="import-pack">Импорт пакета вопросов (JSON)</button>
            <button class="btn-blue" data-action="export-template">Скачать текущий пакет</button>
            <button class="btn-blue" data-action="use-demo">Вернуть демо-пакет</button>
            <button class="btn-red" data-action="reset-game">Новая игра (счета в ноль)</button>
          </div>
          <p class="hint" style="margin-top:10px">Пакет хранится только на этом устройстве.
          Ответы игрокам не отправляются.</p>
          <input type="file" id="packFile" accept="application/json,.json" hidden>
        </div>
      </div>
    </div>
  </div>
  ${inQuestion ? hostQuestionHtml() : ''}
  ${state.phase === 'reveal' ? revealHtml(true) : ''}
  ${inFinal ? hostFinalHtml() : ''}`;

  const qrEl = document.getElementById('qr');
  if (qrEl && window.QRCode) {
    try {
      new window.QRCode(qrEl, { text: joinUrl(), width: 180, height: 180, correctLevel: window.QRCode.CorrectLevel.M });
    } catch { qrEl.innerHTML = '<p class="hint">QR не построился — продиктуй код комнаты.</p>'; }
  } else if (qrEl) {
    qrEl.innerHTML = '<p class="hint">QR недоступен офлайн — продиктуй код комнаты.</p>';
  }

  const fileInput = document.getElementById('packFile');
  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const verdict = validatePack(parsed);
      if (verdict !== true) throw new Error(verdict);
      localStorage.setItem('si_pack', JSON.stringify(parsed));
      pack = parsed;
      const players = state.players;
      const keepTts = state.ttsDisplay;
      const keepTheme = state.theme;
      state = newGameState(roomCode);
      state.players = players;
      state.ttsDisplay = keepTts;
      state.theme = keepTheme;
      clearError();
      save();
    } catch (err) {
      showError('Пакет не импортирован: ' + err.message);
    }
  });
}

function hostQuestionHtml() {
  const c = state.current;
  const q = currentQuestion();
  const answer = q?.a || '';
  let status = '';
  let controls = '';

  if (state.phase === 'cat') {
    status = 'Кот в мешке! Кому отдать вопрос?';
    controls = `<div class="assign-grid">${playersList().map((p) =>
      `<button style="background:${esc(p.color)}" data-action="cat-assign" data-id="${p.id}">${esc(p.name)}</button>`).join('')}</div>`;
  } else if (state.phase === 'auction') {
    status = c.highBy
      ? `Текущая ставка: <b>${c.highBet}</b> — ${esc(playerName(c.highBy))}. Кто больше?`
      : `Вопрос-аукцион: стартовая цена ${c.price}, игроки торгуются с телефонов`;
    controls = `<div class="q-controls">
      <button class="btn-gold" data-action="auction-start" ${c.highBy ? '' : 'disabled'}>Продано${c.highBy ? ` за ${c.highBet}` : ''}!</button>
      <button class="btn-red" data-action="skip">Пропустить вопрос</button></div>`;
  } else if (state.phase === 'question') {
    const earlyNames = Object.keys(c.early || {}).map((pid) => playerName(pid));
    status = (c.buzzOpen ? 'Кнопки открыты — кто первый?' : 'Прочитай вопрос, затем открой кнопки')
      + (earlyNames.length ? `<br>Фальстарт: ${esc(earlyNames.join(', '))} — блокировка 2 сек` : '');
    controls = `<div class="q-controls">
      <button class="btn-red" data-action="skip">Никто / пропустить</button></div>`;
  } else if (state.phase === 'buzzed' || state.phase === 'assigned') {
    const who = c.buzzedBy || c.assignedTo;
    status = `Отвечает: <span class="who">${esc(playerName(who))}</span>`
      + (c.reactionMs != null ? ` · ⚡ ${c.reactionMs} мс` : '') + reactionHtml(c);
    controls = `<div class="q-controls">
      <button class="btn-green" data-action="judge-correct">Верно (+${c.price})</button>
      <button class="btn-red" data-action="judge-wrong">Неверно (−${c.price})</button>
      <button class="btn-blue" data-action="skip">Пропустить</button></div>`;
  }

  const showText = state.phase !== 'cat';
  return `
  <div class="overlay">
    <div class="q-head">
      <span class="q-theme">${esc(c.theme)}${c.type === 'cat' ? ' · кот в мешке' : c.type === 'auction' ? ' · аукцион' : ''}</span>
      <span class="q-price">${c.price}</span>
      ${c.deadline ? `<span class="q-timer" data-deadline="${c.deadline}"></span>` : ''}
    </div>
    <div class="q-text">${showText ? esc(c.question) : '🐱'}</div>
    ${showText ? mediaHtml(currentQuestion()) : ''}
    ${state.phase === 'question' && !c.buzzOpen
      ? '<button class="btn-allow" data-action="allow-buzz">Можно отвечать!</button>' : ''}
    <div class="q-status">${status}</div>
    <div class="q-answer">Ответ: <b>${esc(answer)}</b></div>
    ${controls}
  </div>`;
}

function hostFinalHtml() {
  const f = state.final;
  if (!f) return '';
  let body = '';
  let controls = '';

  if (state.phase === 'finalThemes') {
    body = `<div class="final-themes">${f.themes.map((t, i) => {
      const gone = !f.remaining.includes(i);
      return `<button data-action="final-eliminate" data-idx="${i}" class="${gone ? 'gone' : ''}" ${gone ? 'disabled' : ''}>${esc(t)}</button>`;
    }).join('')}</div>`;
    controls = '<div class="q-status">Игроки по очереди убирают темы. Нажимай тему, которую назвали.</div>';
  } else if (state.phase === 'finalBet') {
    const theme = f.themes[f.selected];
    const bets = f.betBy || [];
    body = `<div class="q-text">Тема финала: ${esc(theme)}</div>`;
    controls = `<div class="q-status">${bets.length
      ? 'Ставки сделаны: ' + bets.map((pid) => esc(playerName(pid))).join(', ')
      : 'Игроки делают ставки с телефонов'}</div>
      <div class="q-controls"><button class="btn-gold" data-action="final-question">Показать вопрос</button></div>`;
  } else if (state.phase === 'finalQuestion') {
    const answered = f.answeredBy || [];
    body = `<div class="q-text">${esc(f.question)}</div>` + mediaHtml(pack.final[f.selected]);
    controls = `<div class="q-status">Ответили: ${answered.length} из ${f.eligible.length}</div>
      <div class="q-answer">${answerVisible ? 'Ответ: ' + esc(pack.final[f.selected].a) : ''}
        <button class="ghost" data-action="toggle-answer">${answerVisible ? 'Скрыть ответ' : 'Показать ответ (только ведущему)'}</button></div>
      <div class="q-controls"><button class="btn-gold" data-action="final-reveal">Показать ответы игроков</button></div>`;
  } else if (state.phase === 'finalReveal' || state.phase === 'finished') {
    const rows = f.eligible.map((pid) => {
      const judged = f.judged[pid];
      return `<div class="final-answer-row">
        <span class="fa-name">${esc(playerName(pid))}</span>
        <span class="fa-text">«${esc(f.answers[pid] || '—')}» · ставка ${f.bets[pid] || 0}</span>
        ${judged === undefined
          ? `<button class="btn-green" data-action="final-judge" data-id="${pid}" data-correct="1">Верно</button>
             <button class="btn-red" data-action="final-judge" data-id="${pid}" data-correct="0">Неверно</button>`
          : `<span>${judged ? '✅ верно' : '❌ неверно'}</span>`}
      </div>`;
    }).join('');
    body = `<div class="bet-list">
      <p class="q-answer" style="margin-bottom:12px">Правильный ответ: ${esc(pack.final[f.selected].a)}</p>
      ${rows}
      <div style="margin-top:18px">${scoresHtml()}</div>
      ${state.phase === 'finished' && winner() ? `<div class="winner">🏆 ${esc(winner().name)} — ${winner().score}</div>` : ''}
    </div>`;
    controls = state.phase === 'finished'
      ? '<div class="q-controls"><button class="btn-gold" data-action="reset-game">Новая игра</button></div>'
      : '';
  }

  return `
  <div class="overlay">
    <div class="q-head">
      <span class="q-theme">Финальный раунд</span>
      ${f.deadline && state.phase === 'finalQuestion' ? `<span class="q-timer" data-deadline="${f.deadline}"></span>` : ''}
    </div>
    ${body}
    ${controls}
  </div>`;
}


/* ================= display (tablet, read-only) ================= */

let joinTimer = null;
function armJoinTimeout(kind) {
  clearTimeout(joinTimer);
  joinTimer = setTimeout(() => {
    if (!state && (mode === 'display' || mode === 'player')) {
      const code = roomCode;
      mode = 'home';
      renderHome(code, kind);
      showError(`Комната ${code} не найдена. Проверь код на телефоне ведущего.`);
    }
  }, 9000);
}
function disarmJoinTimeout() { clearTimeout(joinTimer); joinTimer = null; }

async function startDisplay(code) {
  clearError();
  mode = 'display';
  roomCode = code.trim().toUpperCase();
  state = null;
  render();
  try {
    await ensureTransport();
  } catch (err) {
    mode = 'home';
    renderHome(roomCode, 'display');
    showError('Не удалось подключиться: ' + err.message);
    return;
  }
  armJoinTimeout('display');
  transport.watchMedia(roomCode, (media) => { currentMedia = media; render(); });
  transport.watchState(roomCode, (newState) => {
    state = normalizeState(newState);
    if (state) disarmJoinTimeout();
    playResultIfNeeded();
    speakCurrentIfNeeded();
    render();
  });
}

function renderDisplay() {
  if (!state) {
    appEl.innerHTML = `<div class="home">
      <h1>Своя игра</h1>
      <p class="sub">Подключаемся к комнате ${esc(roomCode)}…<br>
      Если экран не меняется, проверь код на телефоне ведущего.</p>
    </div>`;
    return;
  }
  if (state.phase === 'closed' || roomIdle()) { appEl.innerHTML = closedHtml(); return; }
  const inQuestion = ['question', 'buzzed', 'cat', 'auction', 'assigned'].includes(state.phase);
  const inFinal = state.phase.startsWith('final') || state.phase === 'finished';

  appEl.innerHTML = `
  <div class="host">
    <div class="host-top">
      <span class="title">Своя игра</span>
      <span class="meta">Раунд ${state.round} из ${state.roundsTotal}</span>
      ${state.message ? `<span class="meta">${esc(state.message)}</span>` : ''}
    </div>
    <div class="host-main">
      ${boardHtml(false)}
      <div class="side">
        <div class="panel">
          <h3>Игроки</h3>
          ${scoresHtml(state.current?.buzzedBy || state.current?.assignedTo)}
        </div>
        ${state.phase === 'lobby' ? `<div class="panel">
          <h3>Вход для игроков</h3>
          <div class="room-code">${esc(roomCode)}</div>
          <div id="qr"></div>
          <p class="hint" style="text-align:center">Сканируй QR, введи имя — и ты в игре</p>
          <div class="stack" style="margin-top:10px">
            <button class="btn-blue" data-action="tts-test">🔊 Проверить звук</button>
            ${voicePickerHtml()}
          </div>
        </div>` : ''}
      </div>
    </div>
  </div>
  ${inQuestion ? displayQuestionHtml() : ''}
  ${state.phase === 'reveal' ? revealHtml(false) : ''}
  ${inFinal ? displayFinalHtml() : ''}`;

  const qrEl = document.getElementById('qr');
  if (qrEl && window.QRCode) {
    try {
      new window.QRCode(qrEl, { text: joinUrl(), width: 220, height: 220, correctLevel: window.QRCode.CorrectLevel.M });
    } catch { qrEl.innerHTML = '<p class="hint">QR не построился — введи код комнаты вручную.</p>'; }
  } else if (qrEl) {
    qrEl.innerHTML = '<p class="hint">QR недоступен — введи код комнаты вручную.</p>';
  }
}

function revealHtml(withButton) {
  const r = state.reveal;
  if (!r) return '';
  return `
  <div class="overlay">
    <div class="q-head">
      <span class="q-theme">${esc(r.theme)}</span>
      <span class="q-price">${r.price}</span>
    </div>
    <div class="q-text">${esc(r.question)}</div>
    <div class="q-status">${esc(r.message || '')}</div>
    <div class="reveal-answer">Правильный ответ:<br><b>${esc(r.answer)}</b></div>
    ${withButton ? '<div class="q-controls"><button class="btn-gold" data-action="reveal-next">Дальше →</button></div>' : ''}
  </div>`;
}
function displayQuestionHtml() {
  const c = state.current;
  let status = '';
  if (state.phase === 'cat') status = '🐱 Кот в мешке! Кому достанется вопрос?';
  else if (state.phase === 'auction') {
    status = c.highBy
      ? `Текущая ставка: <b>${c.highBet}</b> — <span class="who">${esc(playerName(c.highBy))}</span>. Кто больше?`
      : `Вопрос-аукцион: стартовая цена ${c.price}. Торгуйтесь с телефонов!`;
  } else if (state.phase === 'question') {
    const earlyNames = Object.keys(c.early || {}).map((pid) => playerName(pid));
    status = (c.buzzOpen ? 'Кнопки открыты — кто первый?' : 'Слушайте вопрос…')
      + (earlyNames.length ? `<br>Фальстарт: ${esc(earlyNames.join(', '))} — блокировка 2 сек` : '');
  } else {
    const who = c.buzzedBy || c.assignedTo;
    status = `Отвечает: <span class="who">${esc(playerName(who))}</span>`
      + (c.reactionMs != null ? ` · ⚡ ${c.reactionMs} мс` : '') + reactionHtml(c);
  }
  return `
  <div class="overlay">
    <div class="q-head">
      <span class="q-theme">${esc(c.theme)}${c.type === 'cat' ? ' · кот в мешке' : c.type === 'auction' ? ' · аукцион' : ''}</span>
      <span class="q-price">${c.price}</span>
      ${c.deadline ? `<span class="q-timer" data-deadline="${c.deadline}"></span>` : ''}
    </div>
    <div class="q-text">${state.phase === 'cat' ? '🐱' : esc(c.question)}</div>
    ${state.phase !== 'cat' && currentMedia?.key === c.mediaKey ? mediaHtml(currentMedia) : ''}
    <div class="q-status">${status}</div>
    <div class="bet-list">${scoresHtml(c.buzzedBy || c.assignedTo)}</div>
  </div>`;
}

function displayFinalHtml() {
  const f = state.final;
  if (!f) return '';
  let body = '';
  if (state.phase === 'finalThemes') {
    body = `<div class="final-themes">${f.themes.map((t, i) => {
      const gone = !f.remaining.includes(i);
      return `<div class="final-theme ${gone ? 'gone' : ''}">${esc(t)}</div>`;
    }).join('')}</div>
    <div class="q-status">Убирайте темы по очереди</div>`;
  } else if (state.phase === 'finalBet') {
    body = `<div class="q-text">Тема финала: ${esc(f.themes[f.selected])}</div>
    <div class="q-status">Делайте ставки с телефонов</div>`;
  } else if (state.phase === 'finalQuestion') {
    body = `<div class="q-text">${esc(f.question)}</div>`
      + (currentMedia?.key === f.mediaKey ? mediaHtml(currentMedia) : '')
      + `<div class="q-status">Пишите ответы с телефонов · ответили ${(f.answeredBy || []).length} из ${f.eligible.length}</div>`;
  } else {
    const rows = f.eligible.map((pid) => `<div class="final-answer-row">
        <span class="fa-name">${esc(playerName(pid))}</span>
        <span class="fa-text">«${esc(f.answers[pid] || '—')}» · ставка ${f.bets[pid] || 0}</span>
        <span>${f.judged[pid] === undefined ? '' : f.judged[pid] ? '✅' : '❌'}</span>
      </div>`).join('');
    body = `<div class="bet-list">${rows}
      <div style="margin-top:18px">${scoresHtml()}</div>
      ${state.phase === 'finished' && winner() ? `<div class="winner">🏆 ${esc(winner().name)} — ${winner().score}</div>` : ''}
    </div>`;
  }
  return `
  <div class="overlay">
    <div class="q-head">
      <span class="q-theme">Финальный раунд</span>
      ${f.deadline && state.phase === 'finalQuestion' ? `<span class="q-timer" data-deadline="${f.deadline}"></span>` : ''}
    </div>
    ${body}
  </div>`;
}

/* ================= player ================= */

async function startPlayer(code, name, icon) {
  clearError();
  mode = 'player';
  roomCode = code.trim().toUpperCase();
  localStorage.setItem('si_player_name', name);
  const chosenIcon = PLAYER_ICONS.includes(icon) ? icon : '🐸';
  localStorage.setItem('si_player_icon', chosenIcon);
  state = null;
  render();
  try {
    await ensureTransport();
  } catch (err) {
    mode = 'home';
    renderHome(roomCode, 'player');
    showError('Не удалось подключиться: ' + err.message);
    return;
  }
  if (transport.uid) playerId = transport.uid;
  armJoinTimeout('player');
  transport.watchMedia(roomCode, (media) => { currentMedia = media; });
  transport.watchState(roomCode, (newState) => {
    state = normalizeState(newState);
    if (state) disarmJoinTimeout();
    playResultIfNeeded();
    if (state?.current?.buzzedBy === playerId && lastBuzzedBy !== playerId) {
      navigator.vibrate?.([80, 40, 80]);
      beep(1174, 200);
    }
    lastBuzzedBy = state?.current?.buzzedBy || null;
    if (!state?.current?.buzzOpen) buzzSent = false;
    const qKey = state?.current ? `${state.current.round}-${state.current.themeIdx}-${state.current.qIdx}` : '';
    if (qKey !== myLocal.qKey) { myLocal = { auctionBet: null, finalBet: myLocal.finalBet, finalAnswer: myLocal.finalAnswer, qKey }; }
    if (state?.phase === 'lobby' || state?.phase === 'board') {
      myLocal.finalBet = null; myLocal.finalAnswer = '';
    }
    render();
  });
  await transport.sendAction(roomCode, { type: 'join', playerId, name, icon: chosenIcon });
}

async function playerAction(action, el) {
  try {
    await ensureTransport();
    if (action === 'rejoin') {
      await transport.sendAction(roomCode, { type: 'join', playerId,
        name: localStorage.getItem('si_player_name') || 'Игрок',
        icon: localStorage.getItem('si_player_icon') || '🐸' });
    } else if (action === 'buzz') {
      if (buzzSent) return;
      buzzSent = true;
      navigator.vibrate?.(40);
      render();
      await transport.sendAction(roomCode, { type: 'buzz', playerId });
    } else if (action === 'choose-cell') {
      await transport.sendAction(roomCode, { type: 'chooseCell', playerId, t: Number(el.dataset.t), q: Number(el.dataset.q) });
    } else if (action === 'auction-bid') {
      await transport.sendAction(roomCode, { type: 'auctionBet', playerId, bet: Number(el.dataset.amount) });
    } else if (action === 'auction-bet') {
      const input = document.getElementById('betInput');
      myLocal.auctionBet = Number(input?.value);
      await transport.sendAction(roomCode,
        { type: 'auctionBet', playerId, bet: myLocal.auctionBet });
      el.textContent = 'Ставка отправлена';
    } else if (action === 'final-bet') {
      const input = document.getElementById('betInput');
      myLocal.finalBet = Number(input?.value);
      await transport.sendAction(roomCode,
        { type: 'finalBet', playerId, bet: myLocal.finalBet });
      el.textContent = 'Ставка отправлена';
    } else if (action === 'final-answer') {
      const input = document.getElementById('answerInput');
      myLocal.finalAnswer = input?.value || '';
      await transport.sendAction(roomCode,
        { type: 'finalAnswer', playerId, answer: myLocal.finalAnswer });
      el.textContent = 'Ответ отправлен';
    }
  } catch (err) {
    buzzSent = false;
    showError('Не отправилось: ' + err.message);
    render();
  }
}

function miniBoardHtml() {
  if (!state?.themes?.length) return '';
  const c = state.current;
  const head = state.themes.map((t, tIdx) =>
    `<div class="mb-theme ${c && c.themeIdx === tIdx ? 'current' : ''}">${esc(t)}</div>`).join('');
  const canChoose = state.phase === 'board' && state.chooserId === playerId;
  const rows = [0, 1, 2, 3, 4].map((qIdx) => state.themes.map((_, tIdx) => {
    const used = state.used?.[cellKey(state.round, tIdx, qIdx)];
    const current = c && c.themeIdx === tIdx && c.qIdx === qIdx;
    const label = used && !current ? '—' : priceFor(state.round, qIdx);
    return canChoose && !used
      ? `<button class="mb-cell choose" data-action="choose-cell" data-t="${tIdx}" data-q="${qIdx}">${label}</button>`
      : `<div class="mb-cell ${used ? 'used' : ''} ${current ? 'current' : ''}">${label}</div>`;
  }).join('')).join('');
  return `<div class="mini-board">${head}${rows}</div>`;
}
function renderPlayer() {
  // Сохраняем введённый текст при перерисовке от чужих действий.
  const savedBet = document.getElementById('betInput')?.value;
  const savedAnswer = document.getElementById('answerInput')?.value;

  if (!state) {
    appEl.innerHTML = `<div class="home">
      <h1>Своя игра</h1>
      <p class="sub">Подключаемся к комнате ${esc(roomCode)}…<br>
      Если экран не меняется, проверь код комнаты на планшете.</p>
    </div>`;
    return;
  }

  if (state.phase === 'closed' || roomIdle()) { appEl.innerHTML = closedHtml(); return; }
  const me = state.players?.[playerId];
  if (!me) {
    appEl.innerHTML = `<div class="home">
      <h1>Своя игра</h1>
      <p class="sub">Комната ${esc(roomCode)} найдена, ждём подтверждения входа…<br>
      Если ведущий удалил тебя из игры, нажми кнопку ниже.</p>
      <button class="primary" data-action="rejoin">Войти заново</button>
    </div>`;
    return;
  }

  const c = state.current;
  const f = state.final;
  let status = '';
  let main = '';

  const buzzButton = (enabled, label, cls = '') =>
    `<div class="buzz-wrap"><button class="buzz ${cls}" data-action="buzz" ${enabled ? '' : 'disabled'}>${label}</button></div>`;

  switch (state.phase) {
    case 'lobby':
      status = 'Ты в игре. Ждём начала.';
      main = buzzButton(false, 'Жди…');
      break;
    case 'board':
      status = state.chooserId === playerId
        ? '🎯 Твой ход: выбери тему и цену на доске выше!'
        : (state.chooserId ? `Выбирает вопрос: ${esc(playerName(state.chooserId))}` : (state.message || 'Ведущий выбирает вопрос…'));
      main = buzzButton(false, 'Жди…');
      break;
    case 'question': {
      if (c.excluded?.[playerId]) {
        status = 'Ты уже отвечал неверно. Этот вопрос — для остальных.';
        main = buzzButton(false, 'Мимо');
      } else if (c.buzzOpen && c.early?.[playerId] && c.buzzOpenAt
          && serverNow() < c.buzzOpenAt + EARLY_BUZZ_LOCK_MS + 5000) {
        const key = `${c.round}-${c.themeIdx}-${c.qIdx}-${c.buzzOpenAt}`;
        if (!localLock || localLock.key !== key) {
          const now = serverNow();
          localLock = { key, from: c.buzzOpenAt, until: c.buzzOpenAt + EARLY_BUZZ_LOCK_MS };
        }
        if (serverNow() < localLock.until) {
          status = 'Фальстарт! Жди, пока кнопка зальётся зелёным…';
          main = `<div class="buzz-wrap"><button class="buzz locking" disabled
            data-lock-from="${localLock.from}" data-lock-until="${localLock.until}">
            <span class="lock-fill"></span>
            <span class="lock-label">3.00</span>
          </button></div>`;
        } else {
          status = `${esc(c.theme)} · ${c.price}. Жми, если знаешь!`;
          main = buzzButton(!buzzSent, buzzSent ? 'Нажато…' : 'ОТВЕЧАТЬ!', buzzSent ? '' : 'go');
        }
      } else if (c.buzzOpen && c.buzzOpenAt && serverNow() < c.buzzOpenAt) {
        status = `${esc(c.theme)} · ${c.price}. Приготовься…`;
        main = `<div class="buzz-wrap"><button class="buzz locking" disabled
          data-lock-from="${c.buzzOpenAt - BUZZ_SYNC_MS}" data-lock-until="${c.buzzOpenAt}">
          <span class="lock-fill"></span>
          <span class="lock-label">…</span>
        </button></div>`;
      } else if (c.buzzOpen) {
        status = `${esc(c.theme)} · ${c.price}. Жми, если знаешь!`;
        main = buzzButton(!buzzSent, buzzSent ? 'Нажато…' : 'ОТВЕЧАТЬ!', buzzSent ? '' : 'go');
      } else if (c.early?.[playerId]) {
        status = 'Рано нажал! После открытия кнопок — блокировка 2 сек.';
        main = `<div class="buzz-wrap"><button class="buzz early" disabled>Фальстарт!</button></div>`;
      } else {
        status = `${esc(c.theme)} · ${c.price}. Слушай вопрос… Рано нажмёшь — блокировка 2 сек.`;
        main = buzzButton(true, 'Жди…');
      }
      break;
    }
    case 'buzzed':
      if (c.buzzedBy === playerId) {
        status = 'Ты первый! Отвечай вслух.'
          + (c.reactionMs != null ? ` ⚡ ${c.reactionMs} мс` : '') + reactionHtml(c);
        main = buzzButton(false, 'Твой ход!', 'won');
      } else {
        status = `Отвечает: <span class="who">${esc(playerName(c.buzzedBy))}</span>`
          + (c.reactionMs != null ? ` · ⚡ ${c.reactionMs} мс` : '') + reactionHtml(c);
        main = buzzButton(true, 'Опоздал');
      }
      break;
    case 'reveal':
      status = `${esc(state.reveal?.message || '')}<br>Правильный ответ: <b>${esc(state.reveal?.answer || '')}</b>`;
      main = buzzButton(false, 'Жди…');
      break;
    case 'cat':
      status = 'Кот в мешке! Ведущий решает, кому отдать вопрос…';
      main = buzzButton(false, 'Кот…');
      break;
    case 'assigned':
      if (c.assignedTo === playerId) {
        status = 'Вопрос тебе. Отвечай вслух.';
        main = buzzButton(false, 'Твой ход!', 'won');
      } else {
        status = `Отвечает: <span class="who">${esc(playerName(c.assignedTo))}</span>`;
        main = buzzButton(false, 'Жди…');
      }
      break;
    case 'auction': {
      const floor = c.highBet ? c.highBet + 100 : c.price;
      const maxBet = Math.max(c.price, me.score);
      const leader = c.highBy === playerId;
      status = c.highBy
        ? (leader ? `Ты лидируешь: <b>${c.highBet}</b>. Жди, перебьют ли.` 
                  : `Лидирует ${esc(playerName(c.highBy))}: <b>${c.highBet}</b>. Твой счёт ${me.score}.`)
        : `Вопрос-аукцион. Стартовая цена ${c.price}, твой счёт ${me.score}.`;
      const btn = (label, amount) => `<button class="primary" data-action="auction-bid" data-amount="${amount}" ${amount > maxBet && amount > floor ? 'disabled' : ''}>${label}</button>`;
      main = leader
        ? buzzButton(false, 'Ты первый!', 'won')
        : `<div class="player-form">
            ${btn(`Ставка ${floor}`, floor)}
            ${btn(`${floor + 100}`, floor + 100)}
            ${btn(`${floor + 400}`, floor + 400)}
            ${maxBet > floor ? btn(`Ва-банк ${maxBet}`, maxBet) : ''}
          </div>`;
      break;
    }
    case 'finalThemes':
      status = 'Финал! По очереди убирайте темы вслух.';
      main = buzzButton(false, 'Финал');
      break;
    case 'finalBet': {
      if (!f.eligible.includes(playerId)) {
        status = 'Счёт не выше нуля — в финале ты зритель.';
        main = buzzButton(false, 'Финал');
      } else {
        const myBet = myLocal.finalBet;
        status = `Тема финала: ${esc(f.themes[f.selected])}. У тебя ${me.score}.`;
        main = `<div class="player-form">
          <label>Ставка (от 0 до ${me.score})
            <input id="betInput" type="number" inputmode="numeric" min="0" max="${me.score}"
              value="${esc(savedBet ?? myBet ?? 0)}">
          </label>
          <button class="primary" data-action="final-bet">${myBet !== undefined ? 'Изменить ставку' : 'Сделать ставку'}</button>
        </div>`;
      }
      break;
    }
    case 'finalQuestion': {
      if (!f.eligible.includes(playerId)) {
        status = 'Финал. Слушай вопрос на планшете.';
        main = buzzButton(false, 'Финал');
      } else {
        const myAnswer = myLocal.finalAnswer;
        status = 'Пиши ответ. Никто не видит его до показа.';
        main = `<div class="player-form">
          <label>Твой ответ
            <input id="answerInput" type="text" autocomplete="off"
              value="${esc(savedAnswer ?? myAnswer ?? '')}" placeholder="Ответ">
          </label>
          <button class="primary" data-action="final-answer">${myAnswer ? 'Изменить ответ' : 'Отправить ответ'}</button>
          ${f.deadline ? `<p class="hint" style="text-align:center">Осталось: <span data-deadline="${f.deadline}"></span></p>` : ''}
        </div>`;
      }
      break;
    }
    case 'finalReveal':
      status = 'Ведущий показывает ответы на планшете.';
      main = buzzButton(false, 'Финал');
      break;
    case 'finished': {
      const w = winner();
      status = '';
      main = `<div class="winner">🏆 ${esc(w?.name || '')}<br>${w?.score ?? ''}</div>`;
      break;
    }
    default:
      status = 'Ждём ведущего…';
      main = buzzButton(false, 'Жди…');
  }

  appEl.innerHTML = `
  <div class="player">
    <div class="player-top">
      <span class="dot" style="background:${esc(me.color)}"></span>
      <span class="picon">${esc(me.icon || '🐸')}</span>
      <span class="pname">${esc(me.name)}</span>
      <span class="pscore">${me.score}</span>
    </div>
    <div class="player-status">${status}</div>
    ${state.phase.startsWith('final') || state.phase === 'finished' ? '' : miniBoardHtml()}
    ${main}
    <div class="panel scores">
      <h3>Счёт</h3>
      ${scoresHtml(c?.buzzedBy || c?.assignedTo)}
    </div>
    <div class="player-rules">🔴 красная — жди &nbsp;·&nbsp; 🟢 зелёная — жми!<br>
    Рано нажал — блокировка 2 секунды. Верно: +цена, неверно: −цена.</div>
  </div>`;
}

/* ================= home / render / events ================= */

let pendingIcon = null;
function renderHome(prefillRoom = '', prefillMode = 'player') {
  const savedName = localStorage.getItem('si_player_name') || '';
  pendingIcon = PLAYER_ICONS.includes(localStorage.getItem('si_player_icon'))
    ? localStorage.getItem('si_player_icon') : PLAYER_ICONS[0];
  appEl.innerHTML = `
  <div class="home">
    <h1>Своя игра</h1>
    <p class="sub">Планшет — дисплей с табло, телефон ведущего — пульт, телефоны игроков — кнопки.
    ${firebaseReady ? '' : '<br><b>Firebase ещё не настроен:</b> сейчас демо-режим одного браузера (вкладки).'}</p>
    <div class="choices">
      <button class="big-choice" data-action="go-host">Ведущий<small>мой телефон, создаёт комнату</small></button>
      ${loadHostSession() ? `<button class="big-choice" data-action="resume-host">↩ Продолжить комнату ${esc(loadHostSession().code)}<small>после перезагрузки страницы</small></button>` : ''}
      <button class="big-choice" data-action="go-display">Дисплей<small>планшет, только табло</small></button>
      <button class="big-choice" data-action="go-player">Я игрок<small>телефон-кнопка</small></button>
      <a class="big-choice" href="editor.html" style="text-decoration:none">✏️ Редактор вопросов<small>свой сет: картинки и музыка</small></a>
    </div>
    <form class="join-form" id="joinForm" data-mode="${prefillMode}" ${prefillRoom ? '' : 'hidden'}>
      <label id="nameLabel" ${prefillMode === 'display' ? 'hidden' : ''}>Твоё имя
        <input id="nameInput" type="text" autocomplete="name" maxlength="24"
          value="${esc(savedName)}" placeholder="Имя" ${prefillMode === 'display' ? '' : 'required'}>
      </label>
      <div id="iconPicker" ${prefillMode === 'display' ? 'hidden' : ''}>
        <div class="icon-picker-label">Твоя иконка</div>
        <div class="icon-grid">
          ${PLAYER_ICONS.map((icon) => `<button type="button"
            class="icon-choice ${icon === pendingIcon ? 'selected' : ''}"
            data-action="pick-icon" data-icon="${icon}">${icon}</button>`).join('')}
        </div>
      </div>
      <label>Код комнаты
        <input id="roomInput" type="text" autocomplete="off" maxlength="6"
          value="${esc(prefillRoom)}" placeholder="Например, K7M2PX" required
          style="text-transform:uppercase">
      </label>
      <button class="primary" type="submit" id="joinSubmit">${prefillMode === 'display' ? 'Подключить дисплей' : 'Войти в игру'}</button>
    </form>
  </div>`;

  document.getElementById('joinForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const formMode = e.currentTarget.dataset.mode || 'player';
    const name = document.getElementById('nameInput').value.trim();
    const code = document.getElementById('roomInput').value.trim();
    if (!code) return;
    if (formMode === 'display') startDisplay(code);
    else if (name) startPlayer(code, name, pendingIcon);
  });
}

function applyTheme() {
  if (!document.body) return;
  const ny = state?.theme === 'newyear';
  document.body.classList.toggle('newyear', !!ny);
  let snow = document.getElementById('snow');
  if (ny && !snow) {
    snow = document.createElement('div');
    snow.id = 'snow';
    for (let i = 0; i < 42; i += 1) {
      const flake = document.createElement('span');
      flake.textContent = '❄';
      flake.style.left = `${Math.random() * 100}vw`;
      flake.style.fontSize = `${10 + Math.random() * 18}px`;
      flake.style.animationDuration = `${7 + Math.random() * 9}s`;
      flake.style.animationDelay = `${-Math.random() * 12}s`;
      flake.style.opacity = `${0.35 + Math.random() * 0.6}`;
      snow.appendChild(flake);
    }
    document.body.appendChild(snow);
  } else if (!ny && snow) {
    snow.remove();
  }
}

let lockTicker = null;
function startLockTicker() {
  clearInterval(lockTicker);
  lockTicker = null;
  const el = appEl.querySelector?.('.buzz.locking');
  if (!el) return;
  const from = Number(el.dataset.lockFrom);
  const until = Number(el.dataset.lockUntil);
  const fill = el.querySelector('.lock-fill');
  const label = el.querySelector('.lock-label');
  const tick = () => {
    const now = serverNow();
    const left = Math.max(0, until - now);
    const done = Math.min(1, Math.max(0, (now - from) / (until - from)));
    if (fill) fill.style.width = `${done * 100}%`;
    if (label) label.textContent = (left / 1000).toFixed(2);
    if (left <= 0) {
      clearInterval(lockTicker);
      lockTicker = null;
      if (mode === 'player') render();
    }
  };
  tick();
  lockTicker = setInterval(tick, 30);
}

function render() {
  applyTheme();
  // Сохраняем играющий <audio>, чтобы музыка не перезапускалась на каждый рендер.
  const oldAudio = appEl.querySelector?.('.q-media audio');
  const oldSrc = oldAudio?.getAttribute('src');
  if (mode === 'host' && state) renderHost();
  else if (mode === 'display') renderDisplay();
  else if (mode === 'player') renderPlayer();
  if (oldAudio && oldSrc) {
    const newAudio = appEl.querySelector?.('.q-media audio');
    if (newAudio && newAudio.getAttribute('src') === oldSrc) {
      newAudio.replaceWith(oldAudio);
    }
  }
  if (mode === 'player') startLockTicker();
}

appEl.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const action = el.dataset.action;
  if (action === 'go-home') { mode = 'home'; state = null; renderHome(); return; }
  if (action === 'go-host') {
    if (hostUnlocked()) startHost();
    else renderHostPassword();
    return;
  }
  if (action === 'resume-host') {
    if (hostUnlocked()) resumeHost();
    else renderHostPassword();
    return;
  }
  if (action === 'pick-icon') {
    pendingIcon = el.dataset.icon;
    document.querySelectorAll('.icon-choice').forEach((b) =>
      b.classList.toggle('selected', b.dataset.icon === pendingIcon));
    return;
  }
  if (action === 'go-player' || action === 'go-display') {
    const form = document.getElementById('joinForm');
    if (form) {
      const formMode = action === 'go-display' ? 'display' : 'player';
      form.dataset.mode = formMode;
      form.hidden = false;
      const nameLabel = document.getElementById('nameLabel');
      const nameInput = document.getElementById('nameInput');
      if (nameLabel) nameLabel.hidden = formMode === 'display';
      const iconPicker = document.getElementById('iconPicker');
      if (iconPicker) iconPicker.hidden = formMode === 'display';
      if (nameInput) nameInput.required = formMode !== 'display';
      const submit = document.getElementById('joinSubmit');
      if (submit) submit.textContent = formMode === 'display' ? 'Подключить дисплей' : 'Войти в игру';
      (formMode === 'display' ? document.getElementById('roomInput') : nameInput)?.focus();
    }
    return;
  }
  if (action === 'load-voices') {
    speak('Проверка звука.');
    pollVoices();
    return;
  }
  if (action === 'pick-voice') {
    localStorage.setItem('si_voice_name', el.dataset.name || '');
    speak('Своя игра. Проверка звука. Вопрос за сто.');
    render();
    return;
  }
  if (mode === 'host') hostAction(action, el);
  else if (mode === 'display' && action === 'tts-test') {
    if (!speak('Своя игра. Проверка звука.')) showError('На этом устройстве озвучка недоступна');
  }
  else if (mode === 'player') playerAction(action, el);
});

// Не даём экрану планшета/телефона гаснуть во время игры, где это поддерживается.
async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* не критично */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && mode !== 'home') {
    keepAwake();
    render(); // фоновая вкладка могла проспать конец блокировки фальстарта
  }
});

// Голоса подгружаются асинхронно: перерисовать список, когда появятся.
if ('speechSynthesis' in window) {
  speechSynthesis.onvoiceschanged = () => { if (mode === 'host' || mode === 'display') render(); };
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((err) => {
    showError('Service worker не зарегистрировался: ' + err.message);
  });
}

const params = new URLSearchParams(location.search);
if (params.get('mode') === 'player' || params.get('mode') === 'display') {
  renderHome((params.get('room') || '').toUpperCase(), params.get('mode'));
  setConn(firebaseReady ? 'Firebase: готов к подключению' : 'Демо-режим: один браузер', firebaseReady ? '' : 'bad');
} else {
  renderHome();
  setConn(firebaseReady ? 'Firebase: готов к подключению' : 'Демо-режим: один браузер', firebaseReady ? '' : 'bad');
}
