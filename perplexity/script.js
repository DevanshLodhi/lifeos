/* ============================================================
   LifeOS – script.js  (FINAL — modal & storage fixes applied)
   Sections: Data · Audio · Background · Nav · Home · Tasks ·
   Notes · Habits · Focus · Expenses · Gamification · Profile
   ============================================================ */
'use strict';

/* ============ 1. DATA LAYER (localStorage, versioned) ============ */
const STORE_KEY = 'lifeos-data';
const STORE_VERSION = 1;

/* Storage availability check — private mode / file:// may block it */
let storageOK = true;
try {
  localStorage.setItem('lifeos-test', '1');
  localStorage.removeItem('lifeos-test');
} catch {
  storageOK = false;
}

const defaultData = () => ({
  version: STORE_VERSION,
  name: null,
  tasks: [],        // {id,title,priority,due,done,created}
  notes: [],        // {id,text,color,created}
  habits: [],       // {id,name,checkins:{'YYYY-MM-DD':true}}
  focusSessions: 0,
  focusMinutes: 0,
  expenses: [],     // {id,amount,category,date,note}
  budget: 0,
  xp: 0,
  achievements: [], // unlocked ids
  settings: { sound: true, animIntensity: 1, currency: '₹',
              durations: { focus: 25, short: 5, long: 15 } },
  firstLaunchDone: false
});

let DB = loadData();

function loadData() {
  if (!storageOK) return defaultData();
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return defaultData();
    const parsed = JSON.parse(raw);
    // validate + merge with defaults for forward compatibility
    return Object.assign(defaultData(), parsed,
      { settings: Object.assign(defaultData().settings, parsed.settings || {}) });
  } catch { return defaultData(); }
}
function save() {
  if (storageOK) localStorage.setItem(STORE_KEY, JSON.stringify(DB));
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const todayKey = () => new Date().toISOString().slice(0, 10);
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

/* ============ 2. SOUND (Web Audio API, no files) ============ */
let audioCtx = null;
function beep(freq = 600, dur = 0.12, type = 'sine', vol = 0.15) {
  if (!DB.settings.sound) return;
  audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
  o.connect(g).connect(audioCtx.destination);
  o.start(); o.stop(audioCtx.currentTime + dur);
}
const SFX = {
  click:   () => beep(500, .06, 'square', .06),
  success: () => { beep(660, .1); setTimeout(() => beep(880, .14), 90); },
  levelup: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, .18, 'triangle'), i * 110)),
  timerEnd:() => [880, 660, 880, 1100].forEach((f, i) => setTimeout(() => beep(f, .2, 'sine'), i * 160))
};

/* ============ 3. ANIMATED BACKGROUND (particles + cursor trail) ============ */
const particleCanvas = $('#particles'), pctx = particleCanvas.getContext('2d');
let particles = [], particlesPaused = false;

function resizeCanvas(c) { c.width = innerWidth; c.height = innerHeight; }
function initParticles() {
  resizeCanvas(particleCanvas);
  const count = Math.min(70, Math.floor(innerWidth / 18));
  particles = Array.from({ length: count }, () => ({
    x: Math.random() * innerWidth, y: Math.random() * innerHeight,
    r: Math.random() * 1.8 + .4,
    vx: (Math.random() - .5) * .25, vy: (Math.random() - .5) * .25,
    a: Math.random() * .5 + .15
  }));
}
function particleLoop() {
  if (!particlesPaused) {
    pctx.clearRect(0, 0, particleCanvas.width, particleCanvas.height);
    const intensity = DB.settings.animIntensity;
    for (const p of particles) {
      p.x += p.vx * intensity; p.y += p.vy * intensity;
      if (p.x < 0 || p.x > innerWidth) p.vx *= -1;
      if (p.y < 0 || p.y > innerHeight) p.vy *= -1;
      pctx.beginPath();
      pctx.fillStyle = `rgba(0,229,255,${p.a * intensity})`;
      pctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); pctx.fill();
    }
  }
  requestAnimationFrame(particleLoop);
}
document.addEventListener('visibilitychange', () => { particlesPaused = document.hidden; });
addEventListener('resize', () => { resizeCanvas(particleCanvas); resizeCanvas(cursorCanvas); initParticles(); });

/* Glowing cursor trail — desktop only (pointer: fine) */
const cursorCanvas = $('#cursor-canvas'), cctx = cursorCanvas.getContext('2d');
let trail = [];
if (matchMedia('(pointer:fine)').matches) {
  addEventListener('mousemove', e => {
    trail.push({ x: e.clientX, y: e.clientY, life: 1 });
    if (trail.length > 24) trail.shift();
  });
  (function trailLoop() {
    cctx.clearRect(0, 0, cursorCanvas.width, cursorCanvas.height);
    const inten = DB.settings.animIntensity;
    trail.forEach(t => {
      t.life -= 0.04 * inten;
      if (t.life <= 0) return;
      cctx.beginPath();
      cctx.fillStyle = `rgba(139,92,246,${t.life * .5})`;
      cctx.shadowColor = '#00e5ff'; cctx.shadowBlur = 10 * inten;
      cctx.arc(t.x, t.y, 3 * t.life, 0, Math.PI * 2); cctx.fill();
    });
    trail = trail.filter(t => t.life > 0);
    requestAnimationFrame(trailLoop);
  })();
}

/* ============ 4. PRELOADER + FIRST-LAUNCH NAME ============ */
addEventListener('load', () => {
  setTimeout(() => {
    $('#preloader').classList.add('done');
    $('#app').hidden = false;
    if (!DB.firstLaunchDone) askName();
    renderAll();
  }, 1700);
});

let nameModalOpen = false;   // guard so the welcome popup can never stack

function askName() {
  if (nameModalOpen || DB.firstLaunchDone) return;   // idempotent
  nameModalOpen = true;
  openModal(`<h2>Welcome to LifeOS ✨</h2>
    <p style="color:var(--text-dim);margin:12px 0">What should we call you?</p>
    <form id="name-form">
      <input id="name-input" type="text" placeholder="Your name" autocomplete="name"
        style="width:100%;min-height:44px;padding:10px 14px;border-radius:12px;
        background:rgba(255,255,255,.07);border:1px solid var(--glass-border)">
      <button class="btn" type="submit" style="margin-top:16px;width:100%">Start</button>
    </form>`);

  const saveName = () => {
    if (!nameModalOpen) return;            // prevents double-submit
    nameModalOpen = false;
    DB.name = $('#name-input').value.trim() || 'Friend';
    DB.firstLaunchDone = true;
    try { save(); } catch { toast('⚠️ Storage blocked — data won’t persist'); }
    closeModal();
    renderHome();
    toast(`Welcome, ${DB.name}! 🎉`);
  };

  $('#name-form').addEventListener('submit', e => { e.preventDefault(); saveName(); });
}

/* ============ 5. NAVIGATION ============ */
const navBtns = $$('.nav-btn');
navBtns.forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));
function switchView(name) {
  SFX.click();
  $$('.view').forEach(v => v.classList.remove('active'));
  navBtns.forEach(b => b.classList.toggle('active', b.dataset.view === name));
  const view = $(`#view-${name}`);
  view.classList.remove('active'); void view.offsetWidth; // restart animation
  view.classList.add('active');
  moveNavIndicator();
  if (name === 'home') renderHome();
  if (name === 'expenses') renderCharts();
}
function moveNavIndicator() {
  const active = $('.nav-btn.active'), ind = $('#nav-indicator');
  ind.style.left = active.offsetLeft + 'px';
  ind.style.width = active.offsetWidth + 'px';
}
addEventListener('resize', moveNavIndicator);

/* ============ 6. HOME ============ */
function renderHome() {
  const h = new Date().getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  $('#greeting').textContent = `${greet}, ${DB.name || 'Friend'} 👋`;

  // live clock
  const tick = () => {
    const n = new Date();
    $('#clock-time').textContent = n.toLocaleTimeString();
    $('#clock-date').textContent = n.toLocaleDateString(undefined,
      { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  };
  tick(); clearInterval(window.__clockInt); window.__clockInt = setInterval(tick, 1000);

  // stats with count-up
  const bestStreak = Math.max(0, ...DB.habits.map(habitStreak));
  const spentToday = DB.expenses.filter(e => e.date === todayKey())
    .reduce((s, e) => s + e.amount, 0);
  countUp($('#stat-tasks'), DB.tasks.filter(t => t.done).length);
  countUp($('#stat-streak'), bestStreak);
  countUp($('#stat-focus'), DB.focusMinutes);
  countUp($('#stat-spent'), Math.round(spentToday), DB.settings.currency);
  renderXP();
}
function countUp(el, target, prefix = '') {
  const dur = 900, start = performance.now();
  (function step(now) {
    const p = Math.min((now - start) / dur, 1);
    el.textContent = prefix + Math.round(target * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(step);
  })(start);
}
function renderXP() {
  const level = Math.floor(DB.xp / 100) + 1;
  const inLevel = DB.xp % 100;
  $('#xp-level-label').textContent = `Level ${level}`;
  $('#xp-count').textContent = `${inLevel} / 100 XP`;
  $('#xp-fill').style.width = inLevel + '%';
}

/* ============ 7. TASKS ============ */
let taskFilter = 'all';
$('#task-form').addEventListener('submit', e => {
  e.preventDefault();
  DB.tasks.push({ id: uid(), title: $('#task-input').value.trim(),
    priority: $('#task-priority').value, due: $('#task-due').value,
    done: false, created: Date.now() });
  $('#task-input').value = ''; $('#task-due').value = '';
  save(); SFX.success(); addXP(5, 'Task added'); renderTasks();
});
$$('.filter').forEach(f => f.addEventListener('click', () => {
  $$('.filter').forEach(x => x.classList.remove('active'));
  f.classList.add('active'); taskFilter = f.dataset.filter; renderTasks();
}));
function renderTasks() {
  const list = $('#task-list');
  const items = DB.tasks.filter(t =>
    taskFilter === 'all' ? true : taskFilter === 'done' ? t.done : !t.done);
  list.innerHTML = '';
  $('#tasks-empty').style.display = items.length ? 'none' : 'block';
  items.forEach((t, i) => {
    const li = document.createElement('li');
    li.className = 'task-item' + (t.done ? ' done' : '');
    li.draggable = true; li.dataset.id = t.id;
    li.style.animation = `cardIn .35s ease ${i * .05}s both`;
    li.innerHTML = `
      <svg class="check" viewBox="0 0 26 26"><circle cx="13" cy="13" r="12"/><path d="M7 13.5l4 4 8-9"/></svg>
      <span class="prio ${t.priority}"></span>
      <span class="title">${esc(t.title)}${t.due ? `<br><span class="due">📅 ${t.due}</span>` : ''}</span>
      <button class="icon-btn edit" aria-label="Edit task"><i class="fa-solid fa-pen"></i></button>
      <button class="icon-btn del" aria-label="Delete task"><i class="fa-solid fa-xmark"></i></button>`;
    li.querySelector('.check').onclick = () => toggleTask(t.id);
    li.querySelector('.del').onclick = () => { DB.tasks = DB.tasks.filter(x => x.id !== t.id); save(); renderTasks(); };
    li.querySelector('.edit').onclick = () => editTask(t.id);
    // drag-to-reorder
    li.addEventListener('dragstart', () => { li.classList.add('dragging'); dragId = t.id; });
    li.addEventListener('dragend', () => li.classList.remove('dragging'));
    li.addEventListener('dragover', e => { e.preventDefault(); li.classList.add('drop-target'); });
    li.addEventListener('dragleave', () => li.classList.remove('drop-target'));
    li.addEventListener('drop', e => {
      e.preventDefault(); li.classList.remove('drop-target');
      const from = DB.tasks.findIndex(x => x.id === dragId);
      const to = DB.tasks.findIndex(x => x.id === t.id);
      if (from > -1 && to > -1) {
        const [moved] = DB.tasks.splice(from, 1);
        DB.tasks.splice(to, 0, moved); save(); renderTasks();
      }
    });
    list.appendChild(li);
  });
}
let dragId = null;
function toggleTask(id) {
  const t = DB.tasks.find(x => x.id === id);
  t.done = !t.done;
  if (t.done) { SFX.success(); addXP(10, 'Task completed'); }
  save(); renderTasks(); renderHome();
}
function editTask(id) {
  const t = DB.tasks.find(x => x.id === id);
  openModal(`<h2>Edit Task</h2>
    <input id="edit-title" value="${esc(t.title)}" style="width:100%;min-height:44px;margin:12px 0;
      padding:10px 14px;border-radius:12px;background:rgba(255,255,255,.07);border:1px solid var(--glass-border)">
    <select id="edit-prio" style="width:100%;min-height:44px;margin-bottom:12px;
      padding:10px;border-radius:12px;background:rgba(255,255,255,.07);border:1px solid var(--glass-border)">
      ${['low','med','high'].map(p => `<option ${p === t.priority ? 'selected' : ''}>${p}</option>`).join('')}
    </select>
    <input id="edit-due" type="date" value="${t.due || ''}" style="width:100%;min-height:44px;margin-bottom:12px;
      padding:10px;border-radius:12px;background:rgba(255,255,255,.07);border:1px solid var(--glass-border)">
    <button class="btn" style="width:100%" id="edit-save">Save</button>`);
  $('#edit-save').onclick = () => {
    t.title = $('#edit-title').value.trim() || t.title;
    t.priority = $('#edit-prio').value; t.due = $('#edit-due').value;
    save(); closeModal(); renderTasks();
  };
}

/* ============ 8. NOTES ============ */
let noteColor = 'cyan';
$$('#note-colors .color-dot').forEach(d => d.onclick = () => {
  $$('#note-colors .color-dot').forEach(x => x.classList.remove('active'));
  d.classList.add('active'); noteColor = d.dataset.color;
});
$('#note-form').addEventListener('submit', e => {
  e.preventDefault();
  DB.notes.push({ id: uid(), text: $('#note-input').value.trim(), color: noteColor, created: Date.now() });
  $('#note-input').value = ''; save(); SFX.success(); renderNotes();
});
$('#note-search').addEventListener('input', renderNotes);
function renderNotes() {
  const q = $('#note-search').value.toLowerCase();
  const grid = $('#note-grid');
  const notes = DB.notes.filter(n => n.text.toLowerCase().includes(q));
  grid.innerHTML = '';
  $('#notes-empty').style.display = notes.length ? 'none' : 'block';
  notes.forEach((n, i) => {
    const div = document.createElement('div');
    div.className = `note-card c-${n.color}`;
    div.style.animationDelay = i * .05 + 's';
    div.innerHTML = `${esc(n.text)}
      <button class="icon-btn del" aria-label="Delete note"><i class="fa-solid fa-xmark"></i></button>`;
    div.querySelector('.del').onclick = () => {
      DB.notes = DB.notes.filter(x => x.id !== n.id); save(); renderNotes();
    };
    grid.appendChild(div);
  });
}

/* ============ 9. HABITS + STREAKS + HEATMAP ============ */
$('#habit-form').addEventListener('submit', e => {
  e.preventDefault();
  DB.habits.push({ id: uid(), name: $('#habit-input').value.trim(), checkins: {} });
  $('#habit-input').value = ''; save(); SFX.success(); addXP(5, 'Habit created'); renderHabits();
});
function habitStreak(h) {
  let streak = 0;
  const d = new Date();
  while (h.checkins[d.toISOString().slice(0, 10)]) {
    streak++; d.setDate(d.getDate() - 1);
  }
  return streak;
}
function renderHabits() {
  const wrap = $('#habit-list');
  wrap.innerHTML = '';
  $('#habits-empty').style.display = DB.habits.length ? 'none' : 'block';
  DB.habits.forEach(h => {
    const streak = habitStreak(h);
    const checkedToday = !!h.checkins[todayKey()];
    // last 12 weeks heatmap
    let heat = '';
    for (let i = 83; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const k = d.toISOString().slice(0, 10);
      const lvl = h.checkins[k] ? (Math.random() > .5 ? 'l3' : 'l2') : '';
      heat += `<div class="heat-cell ${lvl}" title="${k}"></div>`;
    }
    // weekly ring (check-ins in last 7 days / 7)
    let week = 0;
    for (let i = 0; i < 7; i++) {
      const d = new Date(); d.setDate(d.getDate() - i);
      if (h.checkins[d.toISOString().slice(0, 10)]) week++;
    }
    const C = 2 * Math.PI * 20;
    const item = document.createElement('div');
    item.className = 'habit-item';
    item.innerHTML = `
      <div class="habit-top">
        <h3>${esc(h.name)}</h3>
        <span class="flame">🔥 ${streak}d</span>
        <button class="checkin-btn ${checkedToday ? 'checked' : ''}" aria-label="Check in">
          <i class="fa-solid ${checkedToday ? 'fa-check' : 'fa-plus'}"></i></button>
        <button class="icon-btn del" aria-label="Delete habit"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="heatmap">${heat}</div>
      <div class="ring-row">
        <svg class="progress-ring" width="52" height="52">
          <defs><linearGradient id="habitGrad"><stop offset="0%" stop-color="#00e5ff"/>
            <stop offset="100%" stop-color="#8b5cf6"/></linearGradient></defs>
          <circle class="bg" cx="26" cy="26" r="20"/>
          <circle class="fg" cx="26" cy="26" r="20"
            stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - week / 7)}"/>
        </svg>
        <span style="color:var(--text-dim);font-size:.85rem">${week}/7 this week</span>
      </div>`;
    item.querySelector('.checkin-btn').onclick = () => {
      const k = todayKey();
      if (h.checkins[k]) delete h.checkins[k];
      else { h.checkins[k] = true; SFX.success(); addXP(15, 'Habit checked in');
        if (streak + 1 >= 7) unlockAchievement('streak7'); }
      save(); renderHabits(); renderHome();
    };
    item.querySelector('.del').onclick = () => {
      DB.habits = DB.habits.filter(x => x.id !== h.id); save(); renderHabits();
    };
    wrap.appendChild(item);
  });
}

/* ============ 10. FOCUS TIMER (Pomodoro) ============ */
let timer = { mode: 'focus', remaining: 25 * 60, total: 25 * 60, running: false, interval: null };
const RING_LEN = 2 * Math.PI * 96;

function setTimerMode(mode) {
  timer.mode = mode;
  const mins = DB.settings.durations[mode];
  timer.total = timer.remaining = mins * 60;
  $$('.mode').forEach(m => m.classList.toggle('active', m.dataset.mode === mode));
  updateTimerDisplay(); pauseTimer();
}
$$('.mode').forEach(m => m.addEventListener('click', () => { SFX.click(); setTimerMode(m.dataset.mode); }));
['focus', 'short', 'long'].forEach(k => {
  $(`#dur-${k}`).addEventListener('change', e => {
    DB.settings.durations[k] = Math.max(1, +e.target.value || 25);
    save(); if (timer.mode === k && !timer.running) setTimerMode(k);
  });
});
function updateTimerDisplay() {
  const m = Math.floor(timer.remaining / 60), s = timer.remaining % 60;
  $('#timer-display').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  $('#ring-fg').style.strokeDashoffset = RING_LEN * (1 - timer.remaining / timer.total);
}
$('#timer-start').addEventListener('click', () => {
  SFX.click();
  timer.running ? pauseTimer() : startTimer();
});
function startTimer() {
  timer.running = true;
  $('#timer-start').innerHTML = '<i class="fa-solid fa-pause"></i> Pause';
  timer.interval = setInterval(() => {
    timer.remaining--;
    if (timer.remaining <= 0) {
      pauseTimer(); timer.remaining = 0; updateTimerDisplay();
      SFX.timerEnd(); onSessionComplete();
      return;
    }
    updateTimerDisplay();
  }, 1000);
}
function pauseTimer() {
  timer.running = false; clearInterval(timer.interval);
  $('#timer-start').innerHTML = '<i class="fa-solid fa-play"></i> Start';
}
$('#timer-reset').addEventListener('click', () => { SFX.click(); setTimerMode(timer.mode); });
function onSessionComplete() {
  $('.ring-wrap').classList.add('timer-pop');
  setTimeout(() => $('.ring-wrap').classList.remove('timer-pop'), 700);
  if (timer.mode === 'focus') {
    DB.focusSessions++; DB.focusMinutes += DB.settings.durations.focus;
    save(); addXP(20, 'Focus session complete');
    if (DB.focusSessions >= 5) unlockAchievement('focus5');
    renderHome();
  }
  $('#session-count').textContent = `Sessions: ${DB.focusSessions}`;
  confettiBurst();
  toast(timer.mode === 'focus' ? '🎯 Focus session done! Take a break.' : '☕ Break over — back to it!');
}

/* ============ 11. EXPENSES + CANVAS CHARTS ============ */
$('#expense-form').addEventListener('submit', e => {
  e.preventDefault();
  DB.expenses.push({ id: uid(), amount: +$('#exp-amount').value,
    category: $('#exp-category').value, date: $('#exp-date').value || todayKey(),
    note: $('#exp-note').value.trim() });
  $('#exp-amount').value = ''; $('#exp-note').value = '';
  save(); SFX.success(); addXP(3, 'Expense logged'); renderExpenses(); renderCharts();
});
$('#budget-input').addEventListener('change', e => {
  DB.budget = +e.target.value || 0; save(); renderExpenses();
});
function renderExpenses() {
  const cur = DB.settings.currency;
  const month = todayKey().slice(0, 7);
  const total = DB.expenses.filter(e => e.date.startsWith(month))
    .reduce((s, e) => s + e.amount, 0);
  $('#exp-month-total').textContent = cur + total.toLocaleString();
  $('#budget-input').value = DB.budget || '';
  const pct = DB.budget ? Math.min(total / DB.budget * 100, 100) : 0;
  $('#budget-fill').style.width = pct + '%';
  $('#budget-fill').style.background = pct > 90
    ? 'linear-gradient(90deg,#ff4f6e,#ff8a5e)' : 'var(--accent-grad)';
  if (DB.budget && total <= DB.budget && total > 0) unlockAchievement('budget');

  const list = $('#expense-list');
  list.innerHTML = '';
  const items = [...DB.expenses].reverse();
  $('#expenses-empty').style.display = items.length ? 'none' : 'block';
  items.forEach(e => {
    const li = document.createElement('li');
    li.className = 'task-item';
    li.innerHTML = `<span class="prio med"></span>
      <span class="title">${cur}${e.amount} · ${esc(e.category)}
        ${e.note ? `<br><span class="due">${esc(e.note)}</span>` : ''}
        <br><span class="due">📅 ${e.date}</span></span>
      <button class="icon-btn del" aria-label="Delete expense"><i class="fa-solid fa-xmark"></i></button>`;
    li.querySelector('.del').onclick = () => {
      DB.expenses = DB.expenses.filter(x => x.id !== e.id); save();
      renderExpenses(); renderCharts();
    };
    list.appendChild(li);
  });
}

/* Animated donut + bar charts (canvas, rAF) */
function renderCharts() {
  drawDonut(); drawBars();
}
function drawDonut() {
  const c = $('#donut-chart'), ctx = c.getContext('2d');
  const byCat = {};
  DB.expenses.forEach(e => byCat[e.category] = (byCat[e.category] || 0) + e.amount);
  const entries = Object.entries(byCat);
  const colors = ['#00e5ff', '#8b5cf6', '#ff4fd8', '#a3ff5e', '#ffb347', '#6ee7ff'];
  const total = entries.reduce((s, [, v]) => s + v, 0);
  let progress = 0;
  (function frame() {
    progress = Math.min(progress + 0.05, 1);
    ctx.clearRect(0, 0, c.width, c.height);
    const cx = 130, cy = 130, r = 95;
    let start = -Math.PI / 2;
    entries.forEach(([k, v], i) => {
      const slice = (v / (total || 1)) * Math.PI * 2 * progress;
      ctx.beginPath();
      ctx.arc(cx, cy, r, start, start + slice);
      ctx.strokeStyle = colors[i % colors.length];
      ctx.lineWidth = 32; ctx.stroke();
      start += slice;
    });
    ctx.fillStyle = '#e8ecf4'; ctx.font = '700 20px Orbitron';
    ctx.textAlign = 'center';
    ctx.fillText(DB.settings.currency + Math.round(total * progress), cx, cy + 6);
    if (progress < 1) requestAnimationFrame(frame);
  })();
}
function drawBars() {
  const c = $('#bar-chart'), ctx = c.getContext('2d');
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = d.toISOString().slice(0, 10);
    days.push({ label: d.toLocaleDateString(undefined, { weekday: 'short' }),
      total: DB.expenses.filter(e => e.date === k).reduce((s, e) => s + e.amount, 0) });
  }
  const max = Math.max(...days.map(d => d.total), 1);
  let progress = 0;
  (function frame() {
    progress = Math.min(progress + 0.05, 1);
    ctx.clearRect(0, 0, c.width, c.height);
    const bw = 40, gap = 18, baseY = 220;
    days.forEach((d, i) => {
      const h = (d.total / max) * 160 * progress;
      const x = 20 + i * (bw + gap);
      const grad = ctx.createLinearGradient(0, baseY - h, 0, baseY);
      grad.addColorStop(0, '#00e5ff'); grad.addColorStop(1, '#8b5cf6');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(x, baseY - h, bw, h, 8); ctx.fill();
      ctx.fillStyle = '#8b93a7'; ctx.font = '12px Inter'; ctx.textAlign = 'center';
      ctx.fillText(d.label, x + bw / 2, baseY + 20);
      if (d.total) ctx.fillText(Math.round(d.total * progress), x + bw / 2, baseY - h - 8);
    });
    if (progress < 1) requestAnimationFrame(frame);
  })();
}

/* ============ 12. GAMIFICATION (XP, levels, achievements) ============ */
const ACHIEVEMENTS = [
  { id: 'first-task', icon: 'fa-clipboard-check', name: 'First Task', desc: 'Complete 1 task', test: d => d.tasks.filter(t => t.done).length >= 1 },
  { id: 'ten-tasks', icon: 'fa-bolt', name: 'Task Master', desc: 'Complete 10 tasks', test: d => d.tasks.filter(t => t.done).length >= 10 },
  { id: 'streak7', icon: 'fa-fire', name: '7-Day Streak', desc: '7-day habit streak', test: d => d.habits.some(h => habitStreak(h) >= 7) },
  { id: 'focus5', icon: 'fa-brain', name: 'Deep Diver', desc: '5 focus sessions', test: d => d.focusSessions >= 5 },
  { id: 'focus20', icon: 'fa-rocket', name: 'Focus Ninja', desc: '20 focus sessions', test: d => d.focusSessions >= 20 },
  { id: 'budget', icon: 'fa-piggy-bank', name: 'Budget Keeper', desc: 'Stay under budget', test: () => false },
  { id: 'five-habits', icon: 'fa-seedling', name: 'Gardener', desc: 'Create 5 habits', test: d => d.habits.length >= 5 },
  { id: 'rich-notes', icon: 'fa-pen-fancy', name: 'Note Taker', desc: 'Write 10 notes', test: d => d.notes.length >= 10 },
  { id: 'level5', icon: 'fa-star', name: 'Level 5', desc: 'Reach level 5', test: d => Math.floor(d.xp / 100) + 1 >= 5 },
  { id: 'level10', icon: 'fa-crown', name: 'Level 10', desc: 'Reach level 10', test: d => Math.floor(d.xp / 100) + 1 >= 10 },
  { id: 'exp-logger', icon: 'fa-receipt', name: 'Logger', desc: 'Log 25 expenses', test: d => d.expenses.length >= 25 },
  { id: 'century', icon: 'fa-medal', name: 'Century', desc: 'Earn 100 XP', test: d => d.xp >= 100 }
];
function addXP(amount, reason) {
  const oldLevel = Math.floor(DB.xp / 100) + 1;
  DB.xp += amount;
  const newLevel = Math.floor(DB.xp / 100) + 1;
  save(); renderXP();
  if (newLevel > oldLevel) {
    SFX.levelup(); levelUpBurst(newLevel);
    confettiBurst();
  }
  checkAchievements();
}
function checkAchievements() {
  // never pop an achievement while the welcome modal is open
  if (nameModalOpen) return;
  ACHIEVEMENTS.forEach(a => {
    if (!DB.achievements.includes(a.id) && a.test(DB)) unlockAchievement(a.id);
  });
}
function unlockAchievement(id) {
  if (DB.achievements.includes(id)) return;
  const a = ACHIEVEMENTS.find(x => x.id === id);
  if (!a) return;
  DB.achievements.push(id); save();
  SFX.levelup(); confettiBurst();
  openModal(`<span class="ach-icon"><i class="fa-solid ${a.icon}"></i></span>
    <h2>Achievement Unlocked!</h2>
    <p style="font-family:var(--font-head);color:var(--cyan);margin:8px 0">${a.name}</p>
    <p style="color:var(--text-dim)">${a.desc}</p>
    <button class="btn" style="margin-top:18px;width:100%" onclick="closeModal()">Awesome!</button>`);
  renderAchievements();
}
function renderAchievements() {
  const grid = $('#achievements-grid');
  grid.innerHTML = ACHIEVEMENTS.map(a => {
    const un = DB.achievements.includes(a.id);
    return `<div class="ach ${un ? 'unlocked' : 'locked'}">
      <i class="fa-solid ${a.icon}"></i><strong>${a.name}</strong>
      <small>${a.desc}</small></div>`;
  }).join('');
}
function levelUpBurst(level) {
  const div = document.createElement('div');
  div.className = 'levelup-burst';
  div.innerHTML = `<div class="ring"></div>`;
  document.body.appendChild(div);
  toast(`⬆️ Level ${level} reached!`);
  setTimeout(() => div.remove(), 1100);
}

/* ============ 13. PROFILE + SETTINGS + DATA I/O ============ */
function renderProfile() {
  $('#profile-name').textContent = DB.name || 'User';
  const level = Math.floor(DB.xp / 100) + 1;
  $('#profile-level').textContent = `Level ${level} · ${DB.xp} XP`;
  $('#avatar').textContent = (DB.name || '?')[0].toUpperCase();
  $('#set-name').value = DB.name || '';
  $('#set-currency').value = DB.settings.currency;
  $('#set-sound').checked = DB.settings.sound;
  $('#set-anim').value = DB.settings.animIntensity;
  renderAchievements();
}
$('#set-name').addEventListener('change', e => { DB.name = e.target.value.trim(); save(); renderHome(); renderProfile(); });
$('#set-currency').addEventListener('change', e => { DB.settings.currency = e.target.value; save(); renderExpenses(); renderCharts(); renderHome(); });
$('#set-sound').addEventListener('change', e => { DB.settings.sound = e.target.checked; save(); if (e.target.checked) SFX.click(); });
$('#set-anim').addEventListener('change', e => {
  DB.settings.animIntensity = +e.target.value; save();
  document.documentElement.style.setProperty('--anim', DB.settings.animIntensity || 0.01);
});
$('#btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(DB, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `lifeos-backup-${todayKey()}.json`;
  a.click(); URL.revokeObjectURL(a.href);
  toast('📦 Data exported!');
});
$('#btn-import').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', e => {
  const file = e.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (typeof data !== 'object' || !('tasks' in data) || !('xp' in data))
        throw new Error('Invalid structure');
      DB = Object.assign(defaultData(), data);
      save(); renderAll(); toast('✅ Data imported!');
    } catch { toast('❌ Invalid backup file'); }
  };
  reader.readAsText(file);
});
$('#btn-reset').addEventListener('click', () => {
  openModal(`<h2>Reset everything?</h2>
    <p style="color:var(--text-dim);margin:12px 0">This permanently deletes all data. Export first if unsure.</p>
    <div style="display:flex;gap:10px">
      <button class="btn danger" style="flex:1" id="reset-yes">Delete All</button>
      <button class="btn ghost" style="flex:1" onclick="closeModal()">Cancel</button>
    </div>`);
  $('#reset-yes').onclick = () => {
    if (storageOK) localStorage.removeItem(STORE_KEY);
    DB = defaultData(); save(); closeModal(); renderAll();
    toast('🗑️ All data reset');
  };
});

/* ============ 14. UI HELPERS (modal, toast, confetti, tilt, magnetic) ============ */
let modalCloseTimer = null;

function openModal(html) {
  clearTimeout(modalCloseTimer);
  const ov = $('#modal-overlay'), m = $('#modal');
  ov.classList.remove('closing');          // reset stuck animation state
  m.classList.remove('closing');
  m.innerHTML = html;
  ov.hidden = false;
}
function closeModal() {
  const ov = $('#modal-overlay'), m = $('#modal');
  if (ov.hidden) return;                   // don't re-close an already closed modal
  ov.classList.add('closing'); m.classList.add('closing');
  modalCloseTimer = setTimeout(() => {
    ov.hidden = true;
    ov.classList.remove('closing'); m.classList.remove('closing');
    m.innerHTML = '';                      // clear old content/handlers
  }, 240);
}
$('#modal-overlay').addEventListener('click', e => { if (e.target === e.currentTarget) closeModal(); });
addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast glass'; t.textContent = msg;
  $('#toast-wrap').appendChild(t);
  setTimeout(() => t.remove(), 3100);
}

/* Confetti burst (canvas, rAF) */
function confettiBurst() {
  if (DB.settings.animIntensity === 0) return;
  const c = $('#confetti-canvas'), ctx = c.getContext('2d');
  c.width = innerWidth; c.height = innerHeight;
  const colors = ['#00e5ff', '#8b5cf6', '#ff4fd8', '#a3ff5e'];
  const bits = Array.from({ length: 90 }, () => ({
    x: innerWidth / 2, y: innerHeight / 2,
    vx: (Math.random() - .5) * 14, vy: (Math.random() - .8) * 12,
    r: Math.random() * 5 + 2, color: colors[(Math.random() * 4) | 0],
    rot: Math.random() * Math.PI, life: 1
  }));
  (function frame() {
    ctx.clearRect(0, 0, c.width, c.height);
    let alive = false;
    bits.forEach(b => {
      b.x += b.vx; b.y += b.vy; b.vy += .35; b.life -= .012; b.rot += .1;
      if (b.life > 0) {
        alive = true;
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.rot);
        ctx.globalAlpha = b.life; ctx.fillStyle = b.color;
        ctx.fillRect(-b.r, -b.r / 2, b.r * 2, b.r); ctx.restore();
      }
    });
    if (alive) requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, c.width, c.height);
  })();
}

/* 3D tilt on hover (desktop) */
function attachTilt() {
  if (!matchMedia('(pointer:fine)').matches) return;
  $$('.tilt').forEach(card => {
    card.addEventListener('mousemove', e => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - .5;
      const y = (e.clientY - r.top) / r.height - .5;
      card.style.transform =
        `perspective(700px) rotateY(${x * 10}deg) rotateX(${-y * 10}deg)`;
    });
    card.addEventListener('mouseleave', () => card.style.transform = '');
  });
}
/* Magnetic buttons */
function attachMagnetic() {
  if (!matchMedia('(pointer:fine)').matches) return;
  $$('.magnetic').forEach(btn => {
    btn.addEventListener('mousemove', e => {
      const r = btn.getBoundingClientRect();
      const x = e.clientX - r.left - r.width / 2;
      const y = e.clientY - r.top - r.height / 2;
      btn.style.transform = `translate(${x * .18}px,${y * .18}px)`;
    });
    btn.addEventListener('mouseleave', () => btn.style.transform = '');
  });
}
/* Ripple on all buttons */
document.addEventListener('click', e => {
  const btn = e.target.closest('.btn, .nav-btn');
  if (!btn) return;
  const r = btn.getBoundingClientRect();
  const rip = document.createElement('span');
  rip.className = 'ripple';
  const size = Math.max(r.width, r.height);
  rip.style.cssText = `width:${size}px;height:${size}px;
    left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
  btn.appendChild(rip);
  setTimeout(() => rip.remove(), 600);
  if (btn.classList.contains('nav-btn')) SFX.click();
});

/* ============ 15. UTIL + BOOT ============ */
function esc(s) {
  const d = document.createElement('div');
  d.textContent = s; return d.innerHTML;
}
function renderAll() {
  renderHome(); renderTasks(); renderNotes(); renderHabits();
  renderExpenses(); renderCharts(); renderProfile(); renderXP();
  $('#session-count').textContent = `Sessions: ${DB.focusSessions}`;
  ['focus', 'short', 'long'].forEach(k => $(`#dur-${k}`).value = DB.settings.durations[k]);
  document.documentElement.style.setProperty('--anim', DB.settings.animIntensity || 0.01);
  setTimerMode('focus');
  attachTilt(); attachMagnetic(); moveNavIndicator();
}
initParticles();
resizeCanvas(cursorCanvas);
particleLoop();
// NOTE: checkAchievements() is intentionally NOT called at boot —
// achievements are checked inside addXP() so no popup can appear
// while the welcome modal is open.