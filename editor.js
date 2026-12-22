import { demoPack } from './demo-pack.js?v=0.4.0';

const appEl = document.getElementById('editorApp');
const errorBar = document.getElementById('errorBar');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const clone = (o) => JSON.parse(JSON.stringify(o));

function showError(msg) { errorBar.textContent = msg; errorBar.hidden = false; }
function clearError() { errorBar.hidden = true; }
window.addEventListener('error', (e) => showError('Ошибка: ' + (e.message || 'неизвестная')));

function blankQuestion() { return { q: '', a: '' }; }
function blankPack(rounds = 3) {
  return {
    name: 'Мой сет',
    rounds: Array.from({ length: rounds }, () => ({
      themes: Array.from({ length: 6 }, (_, i) => ({
        name: `Тема ${i + 1}`,
        questions: Array.from({ length: 5 }, blankQuestion)
      }))
    })),
    final: Array.from({ length: 7 }, (_, i) => ({ theme: `Тема финала ${i + 1}`, q: '', a: '' }))
  };
}

function loadInitial() {
  for (const key of ['si_editor_pack', 'si_pack']) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && Array.isArray(p.rounds) && Array.isArray(p.final)) return p;
      }
    } catch { /* битый черновик игнорируем */ }
  }
  return blankPack(3);
}

let pack = loadInitial();
let activeRound = 0; // 0..rounds-1, или 'final'

let autosaveTimer = null;
function flushAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = null;
  try {
    localStorage.setItem('si_editor_pack', JSON.stringify(pack));
    clearError();
  } catch {
    showError('Черновик не помещается в память браузера (слишком большие картинки/музыка). '
      + 'Экспортируй сет в файл, чтобы не потерять.');
  }
}
function autosave() {
  updateSummary();
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(flushAutosave, 700);
}
window.addEventListener('beforeunload', flushAutosave);

function stats() {
  let total = 0; let filled = 0; let media = 0;
  for (const round of pack.rounds) {
    for (const theme of round.themes) {
      for (const q of theme.questions) {
        total += 1;
        if (q.q?.trim() && q.a?.trim()) filled += 1;
        if (q.image || q.audio) media += 1;
      }
    }
  }
  for (const f of pack.final) {
    total += 1;
    if (f.theme?.trim() && f.q?.trim() && f.a?.trim()) filled += 1;
    if (f.image || f.audio) media += 1;
  }
  return { total, filled, media };
}

function validate(p) {
  if (!p || !Array.isArray(p.rounds) || !p.rounds.length) return 'нет раундов';
  for (const [ri, round] of p.rounds.entries()) {
    if (!Array.isArray(round.themes) || round.themes.length !== 6) return `раунд ${ri + 1}: нужно ровно 6 тем`;
    for (const theme of round.themes) {
      if (!theme.name?.trim() || !Array.isArray(theme.questions) || theme.questions.length !== 5) {
        return `тема «${theme.name || '?'}»: нужно название и ровно 5 вопросов`;
      }
      for (const [qi, q] of theme.questions.entries()) {
        if (!q.q?.trim() || !q.a?.trim()) return `«${theme.name}», вопрос ${qi + 1}: заполни вопрос и ответ`;
      }
    }
  }
  if (!Array.isArray(p.final) || p.final.length !== 7) return 'финал: нужно ровно 7 тем';
  for (const [i, f] of p.final.entries()) {
    if (!f.theme?.trim() || !f.q?.trim() || !f.a?.trim()) return `финал, тема ${i + 1}: заполни тему, вопрос и ответ`;
  }
  return true;
}

function sizeLabel(dataUrl) {
  if (!dataUrl) return '';
  if (!dataUrl.startsWith('data:')) return 'ссылка';
  const kb = Math.round((dataUrl.length * 3) / 4 / 1024);
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} МБ` : `${kb} КБ`;
}

function mediaHtml(item, path) {
  return `
  <div class="ed-media">
    <div class="ed-media-row">
      <label class="ed-file">🖼 Картинка
        <input type="file" accept="image/*" data-media="image" data-path="${path}" hidden>
      </label>
      ${item.image ? `<button class="ghost" data-action="remove-media" data-kind="image" data-path="${path}">убрать</button>
        <span class="muted">${sizeLabel(item.image)}</span>` : ''}
    </div>
    ${item.image ? `<img class="ed-preview" src="${esc(item.image)}" alt="">` : ''}
    <input class="ed-input" type="url" placeholder="…или ссылка на картинку https://"
      data-field="imageUrl" data-path="${path}" value="${item.image && !item.image.startsWith('data:') ? esc(item.image) : ''}">
    <div class="ed-media-row">
      <label class="ed-file">🎵 Музыка / звук
        <input type="file" accept="audio/*" data-media="audio" data-path="${path}" hidden>
      </label>
      ${item.audio ? `<button class="ghost" data-action="remove-media" data-kind="audio" data-path="${path}">убрать</button>
        <span class="muted">${esc(item.audioName || '')} ${sizeLabel(item.audio)}</span>` : ''}
    </div>
    ${item.audio ? `<audio class="ed-audio" controls src="${esc(item.audio)}"></audio>` : ''}
    <input class="ed-input" type="url" placeholder="…или ссылка на аудио https://"
      data-field="audioUrl" data-path="${path}" value="${item.audio && !item.audio.startsWith('data:') ? esc(item.audio) : ''}">
  </div>`;
}

function questionCard(q, path, price) {
  return `
  <div class="ed-card">
    <div class="ed-card-head">
      <span class="ed-price">${price}</span>
      <select class="ed-select" data-field="type" data-path="${path}">
        <option value="" ${!q.type ? 'selected' : ''}>обычный</option>
        <option value="cat" ${q.type === 'cat' ? 'selected' : ''}>🐱 кот в мешке</option>
        <option value="auction" ${q.type === 'auction' ? 'selected' : ''}>🔨 аукцион</option>
      </select>
    </div>
    <textarea class="ed-input" rows="2" placeholder="Вопрос" data-field="q" data-path="${path}">${esc(q.q)}</textarea>
    <input class="ed-input" placeholder="Ответ" data-field="a" data-path="${path}" value="${esc(q.a)}">
    ${mediaHtml(q, path)}
  </div>`;
}

function render() {
  const s = stats();
  const tabs = pack.rounds.map((_, i) =>
    `<button class="ed-tab ${activeRound === i ? 'active' : ''}" data-action="tab" data-round="${i}">Раунд ${i + 1}</button>`).join('')
    + `<button class="ed-tab ${activeRound === 'final' ? 'active' : ''}" data-action="tab" data-round="final">Финал</button>`;

  let body = '';
  if (activeRound === 'final') {
    body = pack.final.map((f, i) => `
      <div class="ed-theme">
        <input class="ed-theme-name" data-field="theme" data-path="f:${i}" value="${esc(f.theme)}" placeholder="Тема финала">
        <div class="ed-card">
          <textarea class="ed-input" rows="2" placeholder="Вопрос финала" data-field="q" data-path="f:${i}">${esc(f.q)}</textarea>
          <input class="ed-input" placeholder="Ответ" data-field="a" data-path="f:${i}" value="${esc(f.a)}">
          ${mediaHtml(f, `f:${i}`)}
        </div>
      </div>`).join('');
  } else {
    const round = pack.rounds[activeRound];
    body = round.themes.map((theme, ti) => `
      <div class="ed-theme">
        <input class="ed-theme-name" data-field="themeName" data-path="r:${activeRound}:${ti}"
          value="${esc(theme.name)}" placeholder="Название темы">
        ${theme.questions.map((q, qi) =>
          questionCard(q, `r:${activeRound}:${ti}:${qi}`, (activeRound + 1) * 100 * (qi + 1))).join('')}
      </div>`).join('');
  }

  appEl.innerHTML = `
  <div class="ed-head">
    <h1>Редактор вопросов</h1>
    <a class="ed-back" href="./">← к игре</a>
  </div>
  <p class="hint">Сет хранится черновиком на этом устройстве. Картинки сжимаются автоматически.
  Музыку лучше короткую (отрывок), файл сета с музыкой будет большим.
  Готовый сет: «Экспорт» — файл, «Использовать в игре» — сразу на этом устройстве.</p>
  <div class="ed-toolbar">
    <input class="ed-input ed-name" id="packName" value="${esc(pack.name || '')}" placeholder="Название сета">
    <div class="ed-summary" id="edSummary"></div>
  </div>
  <div class="ed-actions">
    <button class="btn-gold" data-action="use-in-game">▶ Использовать в игре</button>
    <button class="btn-blue" data-action="export">⬇ Экспорт сета (файл)</button>
    <label class="btn-blue ed-file-btn">⬆ Импорт сета
      <input type="file" accept="application/json,.json" id="importFile" hidden>
    </label>
    <button class="btn-blue" data-action="load-demo">Загрузить демо-сет</button>
    <button class="btn-blue" data-action="new-pack">Новый пустой сет</button>
    <select class="ed-select" id="roundsCount" title="Раундов в новом сете">
      <option value="1">1 раунд</option>
      <option value="2">2 раунда</option>
      <option value="3" selected>3 раунда</option>
    </select>
  </div>
  <div class="ed-tabs">${tabs}</div>
  ${body}`;
  updateSummary();
}

function updateSummary() {
  const el = document.getElementById('edSummary');
  if (!el) return;
  const s = stats();
  const v = validate(pack);
  el.textContent = `Заполнено ${s.filled} из ${s.total} · с медиа: ${s.media}`
    + (v === true ? ' · сет готов к игре ✓' : ` · не готово: ${v}`);
}

function itemAt(path) {
  const parts = path.split(':');
  if (parts[0] === 'f') return pack.final[Number(parts[1])];
  const [, r, t, q] = parts.map(Number);
  if (q === undefined || Number.isNaN(q)) return pack.rounds[r].themes[t];
  return pack.rounds[r].themes[t].questions[q];
}

appEl.addEventListener('input', (e) => {
  const el = e.target;
  if (el.id === 'packName') { pack.name = el.value; autosave(); return; }
  const field = el.dataset?.field;
  const path = el.dataset?.path;
  if (!field || !path) return;
  const item = itemAt(path);
  if (field === 'themeName') item.name = el.value;
  else if (field === 'imageUrl') { if (el.value.trim()) item.image = el.value.trim(); else if (!item.image?.startsWith('data:')) delete item.image; }
  else if (field === 'audioUrl') { if (el.value.trim()) { item.audio = el.value.trim(); delete item.audioName; } else if (!item.audio?.startsWith('data:')) delete item.audio; }
  else if (field === 'type') { if (el.value) item.type = el.value; else delete item.type; }
  else item[field] = el.value;
  autosave();
});

async function imageToDataUrl(file) {
  const bmp = await createImageBitmap(file);
  const max = 1280;
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

appEl.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.id === 'importFile') {
    const file = el.files?.[0];
    if (!file) return;
    try {
      const imported = JSON.parse(await file.text());
      if (!imported || !Array.isArray(imported.rounds) || !Array.isArray(imported.final)) {
        throw new Error('в файле нет rounds/final');
      }
      pack = imported;
      activeRound = 0;
      autosave();
      function editorUnlocked() {
  try { return sessionStorage.getItem('si_host_unlocked') === '1'; } catch { return false; }
}
if (editorUnlocked()) {
  render();
} else {
  appEl.innerHTML = `
  <div class="home">
    <h1>Редактор вопросов</h1>
    <p class="sub">Введи пароль ведущего, чтобы видеть и менять вопросы с ответами.</p>
    <form class="join-form" id="editorPassForm">
      <label>Пароль
        <input id="editorPassInput" type="password" autocomplete="current-password" required>
      </label>
      <button class="btn-gold" type="submit" style="padding:14px;font-weight:800">Войти</button>
      <a class="btn-blue" href="./" style="text-align:center;text-decoration:none;padding:12px;border-radius:12px;font-weight:700">Назад к игре</a>
    </form>
  </div>`;
  document.getElementById('editorPassForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = document.getElementById('editorPassInput')?.value || '';
    if (value !== 'admin') {
      showError('Неверный пароль');
      const input = document.getElementById('editorPassInput');
      if (input) { input.value = ''; input.focus(); }
      return;
    }
    clearError();
    try { sessionStorage.setItem('si_host_unlocked', '1'); } catch { /* спросим ещё раз */ }
    render();
  });
  document.getElementById('editorPassInput')?.focus();
}
    } catch (err) {
      showError('Импорт не удался: ' + err.message);
    }
    return;
  }
  const kind = el.dataset?.media;
  const path = el.dataset?.path;
  const file = el.files?.[0];
  if (!kind || !path || !file) return;
  try {
    const item = itemAt(path);
    if (kind === 'image') {
      item.image = await imageToDataUrl(file);
    } else {
      if (file.size > 4 * 1024 * 1024) {
        showError('Аудио больше 4 МБ: сет станет тяжёлым и может не сохраниться. Лучше короткий отрывок.');
      }
      item.audio = await fileToDataUrl(file);
      item.audioName = file.name;
    }
    autosave();
    render();
  } catch (err) {
    showError('Файл не прочитался: ' + err.message);
  }
});

appEl.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  if (action === 'tab') {
    activeRound = el.dataset.round === 'final' ? 'final' : Number(el.dataset.round);
    render();
  } else if (action === 'remove-media') {
    const item = itemAt(el.dataset.path);
    delete item[el.dataset.kind];
    if (el.dataset.kind === 'audio') delete item.audioName;
    autosave();
    render();
  } else if (action === 'export') {
    flushAutosave();
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(pack.name || 'svoya-igra-set').replace(/[^\wа-яё-]+/gi, '_')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  } else if (action === 'use-in-game') {
    flushAutosave();
    const v = validate(pack);
    if (v !== true) { showError('Сет ещё не готов: ' + v); return; }
    try {
      localStorage.setItem('si_pack', JSON.stringify(pack));
      clearError();
      el.textContent = '✓ Сет установлен, открывай игру как ведущий';
    } catch {
      showError('Сет не помещается в память браузера на этом устройстве (медиа слишком большое). '
        + 'Экспортируй файл и импортируй его в игре, либо уменьши музыку.');
    }
  } else if (action === 'load-demo') {
    if (!confirm('Заменить текущий черновик демо-сетом?')) return;
    pack = clone(demoPack);
    activeRound = 0;
    autosave();
    render();
  } else if (action === 'new-pack') {
    if (!confirm('Начать новый пустой сет? Текущий черновик будет заменён.')) return;
    const rounds = Number(document.getElementById('roundsCount')?.value || 3);
    pack = blankPack(rounds);
    activeRound = 0;
    autosave();
    render();
  }
});

render();
