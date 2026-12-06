/* ============================================================================
   LifeOS — script.js
   A calm, mobile-first 3D dashboard. Frontend only: everything is saved in
   localStorage under "lifeos.data.v2". Open index.html and it runs.
   Starts empty on purpose — no demo data. Currency lives in settings and is
   changed from the Expenses card; add a country to CURRENCIES to extend it.

   INSTALLABLE APP + REMINDERS
   ---------------------------------------------------------------------------
   manifest.json + sw.js + icons/ make LifeOS installable (add to home screen,
   standalone window, offline shell). Reminders use the Notification API:
   a daily check-in at the time set in the data sheet, and a ping when a focus
   session ends. They fire while the app is open or installed and running;
   there is no server, so nothing arrives while it is fully closed.
   Add `notify: true` to layout helpers by calling sendNotification(title, body).

   HOW TO ADD A NEW MODULE
   ---------------------------------------------------------------------------
   1. index.html  — add a <section class="module" id="m-sleep" data-module="sleep">
                    with a .module-head, a .stage-gap and a .module-body.
                    Add <button class="nav-btn" data-module="sleep"> to the navbar.
   2. MODULES     — add "sleep" to the MODULES array below. Its index sets the
                    3D slot and camera position automatically.
   3. STATE       — add a default field in DEFAULT_STATE(), then read/write it via
                    state.sleep and call saveState() after every change.
   4. RENDER      — write renderSleep(), call it from renderAll().
   5. 3D          — write buildSleepObject() and add it to BUILDERS. A wrapper
                    group, soft shadow and camera slot are handled for you.
   Nav taps, glass transitions, tilt, storage, export/import and confetti all
   pick the new module up automatically.
   ============================================================================ */

(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     Small helpers
     ------------------------------------------------------------------------ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const pad = (n) => String(n).padStart(2, '0');

  function localISO(date = new Date()) {
    const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 10);
  }
  const todayISO = () => localISO(new Date());
  /* Intl keeps each currency's own symbol, grouping and decimal rules
     (₹, $, ¥, ₩, kr…), so the amount the user typed is what they see. */
  function currencyCode() {
    return (state && state.settings && state.settings.currency) || 'INR';
  }

  function money(n) {
    const value = Number(n) || 0;
    const code = currencyCode();
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).format(value);
    } catch (err) {
      const entry = CURRENCIES.find((c) => c[0] === code);
      return (entry ? entry[2] : code) + (Math.round(value * 100) / 100).toFixed(2);
    }
  }

  function currencySymbol() {
    const code = currencyCode();
    try {
      const part = new Intl.NumberFormat(undefined, { style: 'currency', currency: code })
        .formatToParts(0).find((p) => p.type === 'currency');
      if (part && part.value) return part.value;
    } catch (err) { /* fall through to the plain symbol */ }
    const entry = CURRENCIES.find((c) => c[0] === code);
    return entry ? entry[2] : code;
  }
  const levelOf = (xp) => Math.floor(xp / 100) + 1;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function buzz(pattern) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (err) { /* unsupported */ }
  }

  let toastTimer = 0;
  function toast(message) {
    const node = $('#toast');
    if (!node) return;
    node.textContent = message;
    node.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('show'), 2400);
  }

  const ICONS = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>',
    sound: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    mute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M16 9l5 6M21 9l-5 6"/></svg>'
  };

  /* ------------------------------------------------------------------------
     Motion / device capabilities
     ------------------------------------------------------------------------ */
  const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduceMotion = reduceQuery.matches;
  if (reduceQuery.addEventListener) {
    reduceQuery.addEventListener('change', (event) => { reduceMotion = event.matches; });
  }

  const hasGSAP = () => typeof window.gsap !== 'undefined';

  function isLowPower() {
    const cores = navigator.hardwareConcurrency || 8;
    const memory = navigator.deviceMemory || 4;
    return cores <= 2 || memory <= 2;
  }

  /* ------------------------------------------------------------------------
     Sound — tiny WebAudio blips, no assets
     ------------------------------------------------------------------------ */
  let audioCtx = null;
  function sfx(kind) {
    if (state.settings.muted) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      const tones = {
        tap: { f: 520, d: 0.07, type: 'sine', g: 0.025 },
        nav: { f: 460, d: 0.09, type: 'sine', g: 0.03 },
        done: { f: 620, d: 0.18, type: 'triangle', g: 0.045 },
        level: { f: 760, d: 0.28, type: 'sine', g: 0.04 }
      };
      const tone = tones[kind] || tones.tap;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = tone.type;
      osc.frequency.setValueAtTime(tone.f, now);
      if (kind === 'done' || kind === 'level') osc.frequency.exponentialRampToValueAtTime(tone.f * 1.35, now + tone.d);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(tone.g, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.d);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + tone.d + 0.03);
    } catch (err) { /* audio not available */ }
  }

  /* ------------------------------------------------------------------------
     State + storage
     ------------------------------------------------------------------------ */
  const STORE_KEY = 'lifeos.data.v2';
  const CATEGORIES = ['Food', 'Travel', 'Home', 'Fun', 'Other'];

  /* One entry per country/region: [ISO code, place, fallback symbol].
     Add a line here to support another currency — the select fills itself. */
  const CURRENCIES = [
    ['ARS', 'Argentina', '$'],
    ['AUD', 'Australia', 'A$'],
    ['BDT', 'Bangladesh', '৳'],
    ['BRL', 'Brazil', 'R$'],
    ['BGN', 'Bulgaria', 'лв'],
    ['CAD', 'Canada', 'C$'],
    ['CLP', 'Chile', '$'],
    ['CNY', 'China', '¥'],
    ['COP', 'Colombia', '$'],
    ['CZK', 'Czechia', 'Kč'],
    ['DKK', 'Denmark', 'kr'],
    ['EGP', 'Egypt', 'E£'],
    ['ETB', 'Ethiopia', 'ETB'],
    ['EUR', 'Euro area', '€'],
    ['GHS', 'Ghana', 'GH₵'],
    ['HKD', 'Hong Kong', 'HK$'],
    ['HUF', 'Hungary', 'Ft'],
    ['INR', 'India', '₹'],
    ['IDR', 'Indonesia', 'Rp'],
    ['IQD', 'Iraq', 'IQD'],
    ['ILS', 'Israel', '₪'],
    ['JPY', 'Japan', '¥'],
    ['JOD', 'Jordan', 'JOD'],
    ['KZT', 'Kazakhstan', '₸'],
    ['KES', 'Kenya', 'KSh'],
    ['KWD', 'Kuwait', 'KWD'],
    ['MYR', 'Malaysia', 'RM'],
    ['MVR', 'Maldives', 'MVR'],
    ['MXN', 'Mexico', '$'],
    ['MAD', 'Morocco', 'MAD'],
    ['NPR', 'Nepal', 'Rs'],
    ['NZD', 'New Zealand', 'NZ$'],
    ['NGN', 'Nigeria', '₦'],
    ['NOK', 'Norway', 'kr'],
    ['PKR', 'Pakistan', 'Rs'],
    ['PEN', 'Peru', 'S/'],
    ['PHP', 'Philippines', '₱'],
    ['PLN', 'Poland', 'zł'],
    ['QAR', 'Qatar', 'QAR'],
    ['RON', 'Romania', 'lei'],
    ['RUB', 'Russia', '₽'],
    ['SAR', 'Saudi Arabia', 'SAR'],
    ['SGD', 'Singapore', 'S$'],
    ['ZAR', 'South Africa', 'R'],
    ['KRW', 'South Korea', '₩'],
    ['LKR', 'Sri Lanka', 'Rs'],
    ['SEK', 'Sweden', 'kr'],
    ['CHF', 'Switzerland', 'CHF'],
    ['TWD', 'Taiwan', 'NT$'],
    ['TZS', 'Tanzania', 'TZS'],
    ['THB', 'Thailand', '฿'],
    ['TRY', 'Turkey', '₺'],
    ['UGX', 'Uganda', 'UGX'],
    ['UAH', 'Ukraine', '₴'],
    ['AED', 'United Arab Emirates', 'AED'],
    ['GBP', 'United Kingdom', '£'],
    ['USD', 'United States', '$'],
    ['VND', 'Vietnam', '₫']
  ];
  const CURRENCY_CODES = CURRENCIES.map((c) => c[0]);

  const DEFAULT_STATE = () => ({
    tasks: [],
    habits: [],
    goals: [],
    notes: [],
    expenses: [],
    xp: 0,
    focusSessions: [],
    settings: { muted: false, currency: 'INR', notify: false, nudge: '20:00', lastNudge: '', name: '' }
  });

  let state = DEFAULT_STATE();
  let taskFilter = 'all';

  function normalizeState(raw) {
    const out = Object.assign(DEFAULT_STATE(), raw || {});
    out.tasks = Array.isArray(raw.tasks) ? raw.tasks.map((t) => ({
      id: t.id || uid(),
      text: String(t.text || '').slice(0, 200),
      done: Boolean(t.done),
      created: t.created || todayISO(),
      completedAt: t.completedAt || null
    })).filter((t) => t.text) : [];
    out.habits = Array.isArray(raw.habits) ? raw.habits.map((h) => ({
      id: h.id || uid(),
      name: String(h.name || '').slice(0, 80),
      dates: Array.isArray(h.dates) ? h.dates.filter((d) => typeof d === 'string') : []
    })).filter((h) => h.name) : [];
    out.goals = Array.isArray(raw.goals) ? raw.goals.map((g) => {
      const target = Math.max(1, Number(g.target) || 1);
      return {
        id: g.id || uid(),
        title: String(g.title || '').slice(0, 80),
        current: clamp(Number(g.current) || 0, 0, target),
        target,
        rewarded: Boolean(g.rewarded)
      };
    }).filter((g) => g.title) : [];
    out.notes = Array.isArray(raw.notes) ? raw.notes.map((n) => ({
      id: n.id || uid(),
      text: String(n.text || '').slice(0, 1000),
      created: Number(n.created) || Date.now()
    })).filter((n) => n.text) : [];
    out.expenses = Array.isArray(raw.expenses) ? raw.expenses.map((e) => ({
      id: e.id || uid(),
      title: String(e.title || '').slice(0, 80),
      amount: Math.max(0, Number(e.amount) || 0),
      cat: CATEGORIES.includes(e.cat) ? e.cat : 'Other',
      created: Number(e.created) || Date.now()
    })).filter((e) => e.title && e.amount > 0) : [];
    out.focusSessions = Array.isArray(raw.focusSessions) ? raw.focusSessions.map((s) => ({
      id: s.id || uid(),
      date: s.date || todayISO(),
      minutes: Math.max(0, Number(s.minutes) || 0),
      label: String(s.label || '').slice(0, 80)
    })) : [];
    out.xp = Math.max(0, Number(out.xp) || 0);
    out.settings = Object.assign(
      { muted: false, currency: 'INR', notify: false, nudge: '20:00', lastNudge: '', name: '' },
      raw.settings || {}
    );
    out.settings.name = typeof out.settings.name === 'string'
      ? out.settings.name.replace(/\s+/g, ' ').trim().slice(0, 24)
      : '';
    if (!CURRENCY_CODES.includes(out.settings.currency)) out.settings.currency = 'INR';
    if (!/^\d{2}:\d{2}$/.test(out.settings.nudge)) out.settings.nudge = '20:00';
    out.settings.notify = Boolean(out.settings.notify);
    out.settings.lastNudge = typeof out.settings.lastNudge === 'string' ? out.settings.lastNudge : '';
    return out;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      state = raw ? normalizeState(JSON.parse(raw)) : DEFAULT_STATE();
    } catch (err) {
      state = DEFAULT_STATE();
    }
    saveState();
  }

  function saveState() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
    catch (err) { toast('Storage is full — try exporting your data.'); }
  }

  function addXP(amount) {
    const before = levelOf(state.xp);
    state.xp = Math.max(0, state.xp + amount);
    saveState();
    if (levelOf(state.xp) > before) {
      toast(`Level ${levelOf(state.xp)} — nice work.`);
      sfx('level');
      buzz([10, 40, 10]);
    }
  }

  function focusMinutesToday() {
    return state.focusSessions
      .filter((s) => s.date === todayISO())
      .reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);
  }

  /* ------------------------------------------------------------------------
     Clock + greeting
     ------------------------------------------------------------------------ */
  function greetingFor(hour) {
    if (hour < 5) return 'Still awake';
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    if (hour < 23) return 'Good evening';
    return 'Late night';
  }

  function savedName() {
    return (state.settings && state.settings.name) || '';
  }

  function applyUserName() {
    const node = $('#userName');
    if (node) node.textContent = savedName() || 'friend.';
  }

  const INTRO_STEPS = ['introCreditStep', 'introNameStep', 'introGreetStep'];

  function showIntroStep(step) {
    INTRO_STEPS.forEach((id) => {
      const node = $('#' + id);
      if (node) node.hidden = id !== step;
    });
  }

  function refreshIntroGreeting() {
    const line = $('#introGreeting');
    if (!line) return;
    const name = savedName();
    line.textContent = name
      ? `${greetingFor(new Date().getHours())}, ${name}`
      : 'Good evening';
  }

  function showNameStep() {
    const input = $('#introName');
    input.value = '';
    showIntroStep('introNameStep');
    input.focus();
  }

  function showGreetingStep() {
    refreshIntroGreeting();
    showIntroStep('introGreetStep');
  }

  function beginIntro() {
    if (savedName()) showGreetingStep();
    else showNameStep();
  }

  function openIntro() {
    const intro = $('#intro');
    if (!intro) return;
    showIntroStep('introCreditStep');
    intro.hidden = false;
    document.body.classList.add('intro-open');
  }

  function closeIntro() {
    const intro = $('#intro');
    if (!intro || intro.hidden) return;
    intro.hidden = true;
    document.body.classList.remove('intro-open');
  }

  function tickClock() {
    const now = new Date();
    const hour = now.getHours();
    const displayHour = hour % 12 || 12;
    $('#clockMain').textContent = `${displayHour}:${pad(now.getMinutes())}`;
    $('#clockSec').textContent = pad(now.getSeconds());
    $('#clockPeriod').textContent = hour >= 12 ? 'PM' : 'AM';
    $('#greeting').textContent = greetingFor(hour);
    const intro = $('#intro');
    if (intro && !intro.hidden) refreshIntroGreeting();
    const weekday = now.toLocaleDateString(undefined, { weekday: 'long' });
    const monthday = now.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
    $('#dateLabel').textContent = `${weekday} · ${monthday}`;
  }

  /* ------------------------------------------------------------------------
     Dashboard
     ------------------------------------------------------------------------ */
  function setCount(selector, value) {
    const node = $(selector);
    if (node) node.dataset.count = String(value);
  }

  function rollNumbers(scope) {
    const root = scope || document;
    $$('.counter', root).forEach((node) => {
      const target = Number(node.dataset.count || 0);
      if (!hasGSAP() || reduceMotion) {
        node.textContent = String(target);
        node.dataset.value = String(target);
        return;
      }
      const from = Number(node.dataset.value || 0);
      const proxy = { v: from };
      node.dataset.value = String(target);
      gsap.killTweensOf(node);
      gsap.fromTo(node,
        { rotateX: -60, y: 12, opacity: 0 },
        { rotateX: 0, y: 0, opacity: 1, duration: 0.6, ease: 'power3.out' });
      gsap.to(proxy, {
        v: target,
        duration: 0.9,
        ease: 'power2.out',
        onUpdate: () => { node.textContent = String(Math.round(proxy.v)); },
        onComplete: () => { node.textContent = String(target); }
      });
    });
  }

  function renderDashboard() {
    const doneCount = state.tasks.filter((t) => t.done).length;
    const habitsDone = state.habits.filter((h) => h.dates.includes(todayISO())).length;
    const minutes = focusMinutesToday();
    const spend = state.expenses.reduce((sum, e) => sum + e.amount, 0);
    const left = state.tasks.filter((t) => !t.done).length;

    const level = levelOf(state.xp);
    const intoLevel = state.xp % 100;
    $('#xpLevel').textContent = String(level);
    $('#xpText').textContent = `${intoLevel} / 100 XP`;
    $('#xpFill').style.width = `${intoLevel}%`;

    setCount('#statTasks', doneCount);
    setCount('#statHabits', habitsDone);
    setCount('#statFocus', minutes);
    setCount('#statSpend', Math.round(spend));
    const spendSymbol = $('#statSpendSymbol');
    if (spendSymbol) spendSymbol.textContent = currencySymbol();

    $('#summaryPill').textContent = left ? `${left} left` : 'Clear';
    $('#summaryLine').textContent =
      `${left} task${left === 1 ? '' : 's'} left · ` +
      `${habitsDone}/${state.habits.length} habits · ` +
      `${minutes} min focused`;
    const totalTasks = state.tasks.length;
    $('#taskProgressFill').style.width = totalTasks ? `${Math.round((doneCount / totalTasks) * 100)}%` : '0%';

    rollNumbers($('#m-dashboard'));
  }

  /* ------------------------------------------------------------------------
     Tasks — add / complete / delete / filter / swipe
     ------------------------------------------------------------------------ */
  function toggleTask(id) {
    const task = state.tasks.find((t) => t.id === id);
    if (!task) return;
    task.done = !task.done;
    if (task.done) {
      task.completedAt = todayISO();
      addXP(10);
      sfx('done');
      buzz(14);
      confettiBurst();
      pulseObject('tasks');
    } else {
      task.completedAt = null;
    }
    saveState();
    renderTasks();
    renderDashboard();
  }

  function removeTask(id, row) {
    state.tasks = state.tasks.filter((t) => t.id !== id);
    saveState();
    animateOut(row, () => {
      renderTasks();
      renderDashboard();
    });
  }

  function renderTasks() {
    const list = $('#taskList');
    if (!list) return;
    list.innerHTML = '';
    const counts = {
      all: state.tasks.length,
      active: state.tasks.filter((t) => !t.done).length,
      done: state.tasks.filter((t) => t.done).length
    };
    $('#cAll').textContent = String(counts.all);
    $('#cActive').textContent = String(counts.active);
    $('#cDone').textContent = String(counts.done);

    const visible = state.tasks.filter((task) =>
      taskFilter === 'all' ? true : taskFilter === 'active' ? !task.done : task.done);

    visible.forEach((task) => {
      const row = el('li', 'swipe-row');
      const deleteBg = el('div', 'swipe-delete', 'Delete');
      const surface = el('div', 'task' + (task.done ? ' done' : ''));

      const check = el('button', 'check-btn');
      check.type = 'button';
      check.innerHTML = ICONS.check;
      check.setAttribute('aria-label', task.done ? 'Mark as not done' : 'Mark as done');
      check.setAttribute('aria-pressed', String(task.done));
      check.addEventListener('click', () => toggleTask(task.id));

      const text = el('p', 'task-text', task.text);

      const del = el('button', 'icon-btn mini');
      del.type = 'button';
      del.innerHTML = ICONS.trash;
      del.setAttribute('aria-label', 'Delete task');
      del.addEventListener('click', () => removeTask(task.id, row));

      surface.append(check, text, del);
      row.append(deleteBg, surface);
      list.appendChild(row);

      bindSwipe(surface, () => {
        buzz(12);
        removeTask(task.id, row);
      });
    });

    const empty = $('#taskEmpty');
    empty.style.display = visible.length ? 'none' : 'block';
    empty.textContent = state.tasks.length
      ? 'Nothing matches this filter.'
      : 'Nothing here yet — add your first task above.';
  }

  function bindSwipe(surface, onDelete) {
    let startX = 0;
    let startY = 0;
    let dx = 0;
    let active = false;
    let swiping = false;

    surface.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      active = true;
      swiping = false;
      startX = event.clientX;
      startY = event.clientY;
      dx = 0;
      surface.style.transition = 'none';
    });

    surface.addEventListener('pointermove', (event) => {
      if (!active) return;
      dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (!swiping && Math.abs(dx) < Math.abs(dy)) {
        active = false;
        surface.style.transition = '';
        return;
      }
      if (dx < -6 && Math.abs(dx) > Math.abs(dy)) {
        swiping = true;
        surface.style.transform = `translateX(${clamp(dx, -140, 0)}px)`;
      }
    });

    const finish = () => {
      if (!active) return;
      active = false;
      surface.style.transition = 'transform 0.32s cubic-bezier(0.2,0.8,0.2,1)';
      if (swiping && dx < -84) {
        surface.style.transform = 'translateX(-110%)';
        setTimeout(onDelete, 200);
      } else {
        surface.style.transform = 'translateX(0)';
      }
      dx = 0;
    };

    surface.addEventListener('pointerup', finish);
    surface.addEventListener('pointercancel', finish);
    surface.addEventListener('pointerleave', finish);
  }

  function animateOut(node, done) {
    if (!node || !hasGSAP() || reduceMotion) { done(); return; }
    node.style.overflow = 'hidden';
    gsap.to(node, {
      opacity: 0,
      y: -6,
      height: 0,
      marginBottom: -10,
      duration: 0.28,
      ease: 'power2.in',
      onComplete: done
    });
  }

  /* ------------------------------------------------------------------------
     Habits — streak tracker
     ------------------------------------------------------------------------ */
  function habitStreak(habit) {
    const dates = new Set(habit.dates);
    const cursor = new Date();
    if (!dates.has(localISO(cursor))) cursor.setDate(cursor.getDate() - 1);
    let streak = 0;
    while (dates.has(localISO(cursor))) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function toggleHabit(id) {
    const habit = state.habits.find((h) => h.id === id);
    if (!habit) return;
    const today = todayISO();
    if (habit.dates.includes(today)) {
      habit.dates = habit.dates.filter((d) => d !== today);
      saveState();
    } else {
      habit.dates.push(today);
      addXP(15);
      sfx('done');
      buzz(16);
      confettiBurst();
      pulseObject('habits');
      saveState();
      toast(`${habit.name} — done. Keep it going.`);
    }
    renderHabits();
    renderDashboard();
  }

  function renderHabits() {
    const list = $('#habitList');
    if (!list) return;
    list.innerHTML = '';
    const week = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      week.push(d);
    }
    const today = todayISO();

    state.habits.forEach((habit) => {
      const item = el('li', 'habit card tilt');
      const head = el('div', 'row spread');

      const info = el('div');
      info.appendChild(el('h3', 'habit-name', habit.name));
      const streak = habitStreak(habit);
      const streakLine = el('p', 'streak');
      streakLine.innerHTML = streak > 0
        ? `🔥 <b>${streak}</b> day${streak === 1 ? '' : 's'} in a row`
        : 'A new streak starts today';
      info.appendChild(streakLine);

      const doneToday = habit.dates.includes(today);
      const doneBtn = el('button', 'habit-done' + (doneToday ? ' done' : ''), doneToday ? 'Done ✓' : 'Mark done');
      doneBtn.type = 'button';
      doneBtn.setAttribute('aria-pressed', String(doneToday));
      doneBtn.setAttribute('aria-label', doneToday ? `Undo ${habit.name} for today` : `Mark ${habit.name} done`);
      doneBtn.addEventListener('click', () => toggleHabit(habit.id));

      head.append(info, doneBtn);

      const weekRow = el('div', 'week');
      week.forEach((date) => {
        const iso = localISO(date);
        const cell = el('div', 'day' + (habit.dates.includes(iso) ? ' on' : '') + (iso === today ? ' today' : ''));
        cell.appendChild(el('span', 'day-dot'));
        cell.appendChild(el('small', '', date.toLocaleDateString(undefined, { weekday: 'narrow' })));
        weekRow.appendChild(cell);
      });

      item.append(head, weekRow);
      list.appendChild(item);
    });

    const empty = $('#habitEmpty');
    empty.style.display = state.habits.length ? 'none' : 'block';
  }

  /* ------------------------------------------------------------------------
     Goals — progress bars
     ------------------------------------------------------------------------ */
  function nudgeGoal(id, direction) {
    const goal = state.goals.find((g) => g.id === id);
    if (!goal) return;
    const step = Math.max(1, Math.round(goal.target / 20));
    goal.current = clamp(goal.current + step * direction, 0, goal.target);
    if (goal.current >= goal.target && !goal.rewarded) {
      goal.rewarded = true;
      addXP(50);
      sfx('level');
      buzz([12, 40, 18]);
      confettiBurst();
      pulseObject('goals');
      toast(`${goal.title} — complete. Beautiful.`);
    }
    saveState();
    renderGoals();
    renderDashboard();
  }

  function removeGoal(id) {
    state.goals = state.goals.filter((g) => g.id !== id);
    saveState();
    renderGoals();
  }

  function renderGoals() {
    const list = $('#goalList');
    if (!list) return;
    list.innerHTML = '';

    state.goals.forEach((goal) => {
      const pct = Math.min(100, Math.round((goal.current / goal.target) * 100));
      const item = el('li', 'goal card tilt');

      const head = el('div', 'row spread');
      head.appendChild(el('h3', 'goal-title', goal.title));
      const del = el('button', 'icon-btn mini goal-delete');
      del.type = 'button';
      del.innerHTML = ICONS.trash;
      del.setAttribute('aria-label', `Delete goal ${goal.title}`);
      del.addEventListener('click', () => removeGoal(goal.id));
      head.appendChild(del);

      const meta = el('div', 'goal-meta');
      meta.appendChild(el('span', 'tiny muted', `${goal.current} / ${goal.target}`));
      meta.appendChild(el('span', 'goal-pct', `${pct}%`));

      const bar = el('div', 'bar');
      const fill = el('span');
      fill.style.width = '0%';
      bar.appendChild(fill);
      requestAnimationFrame(() => { fill.style.width = `${pct}%`; });

      const controls = el('div', 'goal-controls');
      const stepper = el('div', 'stepper');
      const minus = el('button', 'step-btn', '−');
      const plus = el('button', 'step-btn', '+');
      minus.type = 'button';
      plus.type = 'button';
      minus.setAttribute('aria-label', `Decrease ${goal.title}`);
      plus.setAttribute('aria-label', `Increase ${goal.title}`);
      minus.addEventListener('click', () => nudgeGoal(goal.id, -1));
      plus.addEventListener('click', () => nudgeGoal(goal.id, 1));
      stepper.append(minus, plus);
      const step = Math.max(1, Math.round(goal.target / 20));
      controls.append(stepper, el('span', 'tiny muted', `±${step}`));

      item.append(head, meta, bar, controls);
      list.appendChild(item);
    });

    const empty = $('#goalEmpty');
    empty.style.display = state.goals.length ? 'none' : 'block';
  }

  /* ------------------------------------------------------------------------
     Notes
     ------------------------------------------------------------------------ */
  function noteDate(ts) {
    const date = new Date(ts);
    if (localISO(date) === todayISO()) {
      return `Today · ${date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    }
    return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  function removeNote(id) {
    state.notes = state.notes.filter((n) => n.id !== id);
    saveState();
    renderNotes();
  }

  function renderNotes() {
    const list = $('#noteList');
    if (!list) return;
    list.innerHTML = '';
    const sorted = [...state.notes].sort((a, b) => b.created - a.created);

    sorted.forEach((note) => {
      const card = el('article', 'note tilt');
      card.appendChild(el('p', 'note-text', note.text));
      const foot = el('div', 'note-foot');
      foot.appendChild(el('span', 'note-date', noteDate(note.created)));
      const del = el('button', 'icon-btn mini');
      del.type = 'button';
      del.innerHTML = ICONS.trash;
      del.setAttribute('aria-label', 'Delete note');
      del.addEventListener('click', () => removeNote(note.id));
      foot.appendChild(del);
      card.appendChild(foot);
      list.appendChild(card);
    });

    const empty = $('#noteEmpty');
    empty.style.display = state.notes.length ? 'none' : 'block';
  }

  /* ------------------------------------------------------------------------
     Focus timer — Pomodoro with a named subject and custom minutes.
     The subject field suggests tasks by the first letters of their words,
     so "rm" matches "Read mail". Suggestions are read-only — nothing is
     saved until a focus session completes.
     ------------------------------------------------------------------------ */
  const focus = {
    minutes: 25,
    remaining: 25 * 60,
    running: false,
    mode: 'focus',
    endAt: 0,
    interval: 0,
    title: ''
  };

  const FOCUS_IDEAS = [
    'Plan tomorrow',
    'Read ten pages',
    'Clear the inbox',
    'Write a first draft',
    'Review the week',
    'One deep work block',
    'Tidy the desk'
  ];
  let focusSuggestions = [];
  let focusSuggestIndex = -1;

  function updateFocusUI() {
    const total = focus.minutes * 60;
    $('#focusTime').textContent = `${pad(Math.floor(focus.remaining / 60))}:${pad(focus.remaining % 60)}`;
    const modeLabel = $('#focusMode');
    modeLabel.textContent = focus.title || (focus.mode === 'focus' ? 'Focus session' : 'Breathe');
    modeLabel.classList.toggle('has-task', Boolean(focus.title));
    const started = focus.remaining < total;
    $('#focusStart').textContent = focus.running ? 'Pause' : started ? 'Resume' : focus.mode === 'focus' ? 'Start focus' : 'Start break';

    $$('.preset-row [data-min]').forEach((chip) => {
      const on = Number(chip.dataset.min) === focus.minutes;
      chip.classList.toggle('is-active', on);
      chip.setAttribute('aria-pressed', String(on));
    });

    setFocusRing(total ? 1 - focus.remaining / total : 0);
  }

  function renderFocusStats() {
    const sessions = state.focusSessions.filter((s) => s.date === todayISO());
    const minutes = sessions.reduce((sum, s) => sum + s.minutes, 0);
    $('#focusStats').textContent = `${sessions.length} session${sessions.length === 1 ? '' : 's'} today · ${minutes} min`;
  }

  function pauseFocus() {
    if (!focus.running) { updateFocusUI(); return; }
    focus.running = false;
    clearInterval(focus.interval);
    focus.interval = 0;
    focus.remaining = Math.max(0, Math.round((focus.endAt - Date.now()) / 1000));
    updateFocusUI();
  }

  function toggleFocus() {
    if (focus.running) { pauseFocus(); return; }
    if (focus.remaining <= 0) focus.remaining = focus.minutes * 60;
    focus.endAt = Date.now() + focus.remaining * 1000;
    focus.running = true;
    focus.interval = setInterval(tickFocus, 250);
    updateFocusUI();
    sfx('tap');
    buzz(8);
  }

  function resetFocus() {
    pauseFocus();
    focus.remaining = focus.minutes * 60;
    updateFocusUI();
  }

  function tickFocus() {
    focus.remaining = Math.max(0, Math.round((focus.endAt - Date.now()) / 1000));
    updateFocusUI();
    if (focus.remaining <= 0) completeFocus();
  }

  function completeFocus() {
    clearInterval(focus.interval);
    focus.interval = 0;
    focus.running = false;
    sfx('done');
    buzz([12, 40, 18]);
    confettiBurst();
    pulseObject('focus');

    if (focus.mode === 'focus') {
      const label = focus.title.trim();
      state.focusSessions.push({ id: uid(), date: todayISO(), minutes: focus.minutes, label });
      addXP(25);
      saveState();
      toast(label ? `Focus complete — ${label}.` : 'Focus complete. Take a breath.');
      sendNotification(
        'Focus complete',
        label ? `${focus.minutes} minutes on “${label}”. Take a breath.` : `${focus.minutes} minutes of quiet done. Take a breath.`,
        'lifeos-focus'
      );
      focus.minutes = 5;
      focus.mode = 'break';
    } else {
      toast('Break complete. Ready when you are.');
      focus.minutes = 25;
      focus.mode = 'focus';
    }
    focus.remaining = focus.minutes * 60;
    $('#focusCustomMin').value = String(focus.minutes);
    updateFocusUI();
    renderFocusStats();
    renderDashboard();
  }

  function setFocusPreset(minutes, mode) {
    pauseFocus();
    focus.minutes = minutes;
    focus.remaining = minutes * 60;
    focus.mode = mode || (minutes === 25 ? 'focus' : 'break');
    $('#focusCustomMin').value = String(minutes);
    updateFocusUI();
    sfx('tap');
    buzz(6);
  }

  function applyCustomFocusTime() {
    const input = $('#focusCustomMin');
    const minutes = Math.round(Number(input.value));
    if (!Number.isFinite(minutes) || minutes < 1) {
      toast('Type a time between 1 and 180 minutes.');
      input.focus();
      return;
    }
    const safe = clamp(minutes, 1, 180);
    input.value = String(safe);
    pauseFocus();
    focus.minutes = safe;
    focus.remaining = safe * 60;
    focus.mode = 'focus';
    updateFocusUI();
    sfx('tap');
    buzz(6);
    toast(`${safe} minute focus set.`);
  }

  /* --- focus subject suggestions ------------------------------------------ */
  function initialsOf(text) {
    return String(text)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word[0])
      .join('');
  }

  function isSubsequence(needle, haystack) {
    let i = 0;
    for (const char of haystack) if (char === needle[i]) i += 1;
    return needle.length > 0 && i === needle.length;
  }

  function suggestionScore(query, text) {
    const initials = initialsOf(text);
    const title = text.toLowerCase();
    if (initials === query) return 100;
    if (initials.startsWith(query)) return 90 - initials.length;
    if (title.startsWith(query)) return 80;
    if (initials.includes(query)) return 70;
    if (title.includes(query)) return 60;
    if (isSubsequence(query, initials)) return 40;
    if (isSubsequence(query, title)) return 20;
    return -1;
  }

  function buildFocusSuggestions(query) {
    const q = query.trim().toLowerCase();
    const pool = state.tasks
      .filter((task) => !task.done)
      .map((task) => ({ text: String(task.text || ''), kind: 'Task' }))
      .filter((task) => task.text);
    FOCUS_IDEAS.forEach((text) => {
      if (!pool.some((item) => item.text.toLowerCase() === text.toLowerCase())) {
        pool.push({ text, kind: 'Idea' });
      }
    });
    return pool
      .map((item) => ({
        ...item,
        score: q ? suggestionScore(q, item.text) : item.kind === 'Task' ? 2 : 1
      }))
      .filter((item) => item.score >= 0)
      .sort((a, b) => b.score - a.score || a.text.localeCompare(b.text))
      .slice(0, 5);
  }

  function hideFocusSuggestions() {
    const input = $('#focusTaskInput');
    const list = $('#focusSuggest');
    if (!input || !list) return;
    list.hidden = true;
    list.innerHTML = '';
    focusSuggestions = [];
    focusSuggestIndex = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function renderFocusSuggestions() {
    const input = $('#focusTaskInput');
    const list = $('#focusSuggest');
    if (!input || !list) return;
    if (!input.value.trim()) {
      hideFocusSuggestions();
      return;
    }
    focusSuggestions = buildFocusSuggestions(input.value);
    focusSuggestIndex = -1;
    list.innerHTML = '';

    if (!focusSuggestions.length) {
      hideFocusSuggestions();
      return;
    }

    focusSuggestions.forEach((item, index) => {
      const row = document.createElement('li');
      row.className = 'focus-suggest-item';
      row.id = `focus-suggest-${index}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');

      const label = document.createElement('span');
      label.className = 'suggest-text';
      label.textContent = item.text;

      const meta = document.createElement('span');
      meta.className = 'suggest-meta';
      meta.textContent = initialsOf(item.text).toUpperCase();

      row.append(label, meta);
      row.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        chooseFocusSuggestion(index);
      });
      list.appendChild(row);
    });

    const field = input.getBoundingClientRect();
    const spaceBelow = window.innerHeight - field.bottom;
    list.classList.toggle('is-up', spaceBelow < 260 && field.top > spaceBelow);

    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function highlightFocusSuggestion(next) {
    const rows = $$('#focusSuggest .focus-suggest-item');
    if (!rows.length) return;
    focusSuggestIndex = (next + rows.length) % rows.length;
    rows.forEach((row, index) => {
      const on = index === focusSuggestIndex;
      row.classList.toggle('is-active', on);
      row.setAttribute('aria-selected', String(on));
    });
    $('#focusTaskInput').setAttribute('aria-activedescendant', rows[focusSuggestIndex].id);
    rows[focusSuggestIndex].scrollIntoView({ block: 'nearest' });
  }

  function chooseFocusSuggestion(index) {
    const item = focusSuggestions[index];
    if (!item) return;
    const input = $('#focusTaskInput');
    input.value = item.text;
    focus.title = item.text;
    hideFocusSuggestions();
    updateFocusUI();
    sfx('tap');
    buzz(4);
  }

  /* ------------------------------------------------------------------------
     Expenses
     ------------------------------------------------------------------------ */
  function removeExpense(id) {
    state.expenses = state.expenses.filter((e) => e.id !== id);
    saveState();
    renderExpenses();
    renderDashboard();
  }

  function renderExpenses() {
    const select = $('#currencySelect');
    if (select) select.value = currencyCode();

    const total = state.expenses.reduce((sum, e) => sum + e.amount, 0);
    $('#expenseTotal').textContent = money(total);
    $('#expenseCount').textContent = `${state.expenses.length} ${state.expenses.length === 1 ? 'entry' : 'entries'}`;

    const chart = $('#expenseChart');
    chart.innerHTML = '';
    const rows = CATEGORIES
      .map((cat) => ({ cat, sum: state.expenses.filter((e) => e.cat === cat).reduce((n, e) => n + e.amount, 0) }))
      .filter((row) => row.sum > 0)
      .sort((a, b) => b.sum - a.sum);

    if (!rows.length) {
      chart.appendChild(el('p', 'chart-empty', 'No spending yet.'));
    } else {
      const max = Math.max(...rows.map((r) => r.sum));
      rows.forEach((row) => {
        const line = el('div', 'chart-row');
        line.appendChild(el('span', 'chart-label', row.cat));
        const track = el('div', 'chart-track');
        const fill = el('span');
        fill.style.width = '0%';
        track.appendChild(fill);
        line.appendChild(track);
        line.appendChild(el('span', 'chart-value', money(row.sum)));
        chart.appendChild(line);
        requestAnimationFrame(() => { fill.style.width = `${Math.max(6, (row.sum / max) * 100)}%`; });
      });
    }

    const list = $('#expenseList');
    list.innerHTML = '';
    [...state.expenses].sort((a, b) => b.created - a.created).forEach((expense) => {
      const item = el('li', 'spend-item');
      const info = el('div', 'spend-info');
      info.appendChild(el('p', 'spend-name', expense.title));
      info.appendChild(el('p', 'spend-meta', expense.cat));
      const amount = el('span', 'spend-amount', money(expense.amount));
      const del = el('button', 'icon-btn mini');
      del.type = 'button';
      del.innerHTML = ICONS.trash;
      del.setAttribute('aria-label', `Delete expense ${expense.title}`);
      del.addEventListener('click', () => removeExpense(expense.id));
      item.append(info, amount, del);
      list.appendChild(item);
    });

    $('#expenseEmpty').style.display = state.expenses.length ? 'none' : 'block';
  }

  /* ------------------------------------------------------------------------
     Render everything
     ------------------------------------------------------------------------ */
  function renderAll() {
    renderDashboard();
    renderTasks();
    renderHabits();
    renderGoals();
    renderNotes();
    renderExpenses();
    renderFocusStats();
    updateFocusUI();
    updateSoundUI();
    updateNotifyUI();
    updateInstallUI();
    applyUserName();
  }

  /* ------------------------------------------------------------------------
     3D scene — one canvas, seven objects, one camera
     ------------------------------------------------------------------------ */
  const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.152.2/build/three.min.js';
  const SLOT = 20;
  const MODULES = ['dashboard', 'tasks', 'habits', 'goals', 'notes', 'focus', 'expenses'];
  const SPINS = { dashboard: 0.1, tasks: 0.14, habits: 0.34, goals: 0.07, notes: 0.12, focus: 0, expenses: 0.08 };

  let scene = null;
  let camera = null;
  let renderer = null;
  let sceneClock = null;
  let rafId = 0;
  let groups = {};
  let logoGroup = null;
  let confettiParts = [];
  let particles = null;
  let shadowTexture = null;
  let activeIndex = 0;
  let activeModule = 'dashboard';
  const camBase = { x: 0, y: 0.3, z: 10 };
  const camLook = { x: 0, y: 0, z: 6 };
  const parallax = { x: 0, y: 0, tx: 0, ty: 0 };
  const gyro = { x: 0, y: 0 };
  let scrollShift = 0;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Could not load ' + src));
      document.head.appendChild(script);
    });
  }

  function softTexture(inner, outer) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, inner);
    gradient.addColorStop(0.55, outer);
    gradient.addColorStop(1, 'rgba(59,55,51,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
    const texture = new window.THREE.CanvasTexture(canvas);
    texture.colorSpace = window.THREE.SRGBColorSpace;
    return texture;
  }

  function initScene() {
    const THREE = window.THREE;
    const canvas = $('#scene');
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.setClearColor(0xEAE7DC, 1);
    if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;

    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xEAE7DC, 20, 52);
    camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 140);
    camera.position.set(camBase.x, camBase.y, camBase.z);
    camera.lookAt(camLook.x, camLook.y, camLook.z);

    scene.add(new THREE.HemisphereLight(0xFFFDF7, 0xD8C3A5, 1.1));
    const key = new THREE.DirectionalLight(0xFFF7EE, 1.45);
    key.position.set(4, 8, 7);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xE98074, 0.75);
    rim.position.set(-6, 3, -4);
    scene.add(rim);

    shadowTexture = softTexture('rgba(59,55,51,0.34)', 'rgba(59,55,51,0.12)');

    MODULES.forEach((name, index) => {
      const wrapper = new THREE.Group();
      wrapper.position.x = index * SLOT;
      wrapper.userData = { name, index, spin: SPINS[name] || 0.08, baseY: 0 };
      const builder = BUILDERS[name];
      if (builder) {
        const object = builder(THREE);
        if (object) {
          wrapper.add(object);
          if (object.userData.arc) wrapper.userData.arc = object.userData.arc;
        }
      }
      scene.add(wrapper);
      groups[name] = wrapper;
      addGroundShadow(index * SLOT);
    });

    buildParticles(THREE);
    buildLogo(THREE);
    buildConfetti(THREE);

    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    sceneClock = new THREE.Clock();
    sceneClock.start();
    animateScene();
    updateFocusUI();
  }

  function addGroundShadow(x) {
    const THREE = window.THREE;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 5.6),
      new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, opacity: 0.6, depthWrite: false })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, -2.15, 0);
    scene.add(mesh);
  }

  function buildParticles(THREE) {
    particles = new THREE.Group();
    const makeCloud = (count, size, opacity, color, spread) => {
      const geometry = new THREE.BufferGeometry();
      const positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i += 1) {
        positions[i * 3] = (Math.random() - 0.5) * spread.x;
        positions[i * 3 + 1] = (Math.random() - 0.5) * spread.y;
        positions[i * 3 + 2] = (Math.random() - 0.5) * spread.z;
      }
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const material = new THREE.PointsMaterial({
        map: softTexture('rgba(142,141,138,0.9)', 'rgba(142,141,138,0.15)'),
        color,
        size,
        transparent: true,
        opacity,
        depthWrite: false,
        sizeAttenuation: true
      });
      return new THREE.Points(geometry, material);
    };
    particles.add(makeCloud(90, 0.16, 0.5, 0x8E8D8A, { x: 34, y: 13, z: 10 }));
    particles.add(makeCloud(16, 0.9, 0.16, 0xE98074, { x: 30, y: 10, z: 8 }));
    scene.add(particles);
  }

  function buildLogo(THREE) {
    logoGroup = new THREE.Group();
    logoGroup.position.set(0, 0, 6.2);
    const knot = new THREE.Mesh(
      new THREE.TorusKnotGeometry(0.52, 0.16, 120, 18, 2, 3),
      new THREE.MeshStandardMaterial({ color: 0xE85A4F, roughness: 0.28, metalness: 0.3, emissive: 0xE85A4F, emissiveIntensity: 0.18 })
    );
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(1.02, 0.018, 8, 90),
      new THREE.MeshBasicMaterial({ color: 0xE98074, transparent: true, opacity: 0.65 })
    );
    halo.rotation.x = Math.PI / 2.4;
    const halo2 = halo.clone();
    halo2.rotation.set(Math.PI / 2.4, Math.PI / 2, 0);
    halo2.material = halo.material.clone();
    halo2.material.opacity = 0.35;
    logoGroup.add(knot, halo, halo2);
    scene.add(logoGroup);
  }

  function buildConfetti(THREE) {
    const palette = [0xE85A4F, 0xE98074, 0xD8C3A5, 0xEAE7DC];
    const geometry = new THREE.PlaneGeometry(0.12, 0.2);
    confettiParts = [];
    for (let i = 0; i < 60; i += 1) {
      const material = new THREE.MeshBasicMaterial({ color: palette[i % palette.length], side: THREE.DoubleSide });
      const piece = new THREE.Mesh(geometry, material);
      piece.visible = false;
      piece.userData = {
        vel: new THREE.Vector3(),
        life: 0,
        max: 1,
        spinX: 0,
        spinY: 0
      };
      scene.add(piece);
      confettiParts.push(piece);
    }
  }

  /* ---------- module objects ---------- */
  const BUILDERS = {
    dashboard: (THREE) => {
      const group = new THREE.Group();
      const shell = new THREE.Mesh(
        new THREE.SphereGeometry(1.85, 48, 32),
        new THREE.MeshPhysicalMaterial({
          color: 0xD8C3A5, roughness: 0.14, metalness: 0.06,
          clearcoat: 1, clearcoatRoughness: 0.18, transparent: true, opacity: 0.58
        })
      );
      const wire = new THREE.Mesh(
        new THREE.SphereGeometry(2.02, 18, 12),
        new THREE.MeshBasicMaterial({ color: 0xE85A4F, wireframe: true, transparent: true, opacity: 0.14 })
      );
      const core = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.72, 1),
        new THREE.MeshStandardMaterial({ color: 0xE98074, roughness: 0.35, metalness: 0.1, emissive: 0xE85A4F, emissiveIntensity: 0.25 })
      );
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(2.3, 0.022, 8, 90),
        new THREE.MeshBasicMaterial({ color: 0x8E8D8A, transparent: true, opacity: 0.4 })
      );
      ring.rotation.set(Math.PI * 0.42, 0.4, 0);
      group.add(shell, wire, core, ring);
      return group;
    },

    tasks: (THREE) => {
      const group = new THREE.Group();
      const cards = [
        { w: 2.75, c: 0xD8C3A5 },
        { w: 2.5, c: 0xD8C3A5 },
        { w: 2.2, c: 0xE98074 },
        { w: 1.95, c: 0xE85A4F }
      ];
      cards.forEach((card, index) => {
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(card.w, 0.62, 0.13),
          new THREE.MeshStandardMaterial({ color: card.c, roughness: 0.5, metalness: 0.08 })
        );
        mesh.position.set(0, -0.95 + index * 0.58, index * 0.1);
        mesh.rotation.set(0.06, -0.16, index % 2 ? -0.035 : 0.035);
        group.add(mesh);
      });
      group.rotation.y = 0.12;
      return group;
    },

    habits: (THREE) => {
      const group = new THREE.Group();
      const rings = [
        { color: 0xD8C3A5, rot: [1.25, 0.1, 0.15], r: 1.6 },
        { color: 0xE98074, rot: [0.7, 0.7, -0.2], r: 1.42 },
        { color: 0xE85A4F, rot: [1.7, 1.1, 0.35], r: 1.24 }
      ];
      rings.forEach((ring) => {
        const mesh = new THREE.Mesh(
          new THREE.TorusGeometry(ring.r, 0.075, 14, 100),
          new THREE.MeshStandardMaterial({ color: ring.color, roughness: 0.42, metalness: 0.12 })
        );
        mesh.rotation.set(ring.rot[0], ring.rot[1], ring.rot[2]);
        group.add(mesh);
      });
      return group;
    },

    goals: (THREE) => {
      const group = new THREE.Group();
      const heights = [1.0, 1.55, 2.1, 2.65, 3.2];
      const colors = [0xD8C3A5, 0xD8C3A5, 0xE98074, 0xE98074, 0xE85A4F];
      heights.forEach((height, index) => {
        const pillar = new THREE.Mesh(
          new THREE.BoxGeometry(0.46, height, 0.46),
          new THREE.MeshStandardMaterial({ color: colors[index], roughness: 0.45, metalness: 0.1 })
        );
        pillar.position.set((index - 2) * 0.7, height / 2 - 1.65, 0);
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(0.52, 0.05, 0.52),
          new THREE.MeshBasicMaterial({ color: 0xEAE7DC })
        );
        cap.position.set(pillar.position.x, height - 1.65 + 0.02, 0);
        group.add(pillar, cap);
      });
      group.rotation.y = 0.36;
      return group;
    },

    notes: (THREE) => {
      const group = new THREE.Group();
      const makePlane = (color) => {
        const geometry = new THREE.BufferGeometry();
        const vertices = new Float32Array([0, 0.55, 0, -0.95, -0.32, 0.09, 0.95, -0.32, 0]);
        geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
        geometry.computeVertexNormals();
        return new THREE.Mesh(
          geometry,
          new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.05, flatShading: true })
        );
      };
      const spots = [
        { p: [0, 0.85, 0], r: [0, 0.2, 0], s: 1.1, c: 0xE85A4F },
        { p: [-1.45, -0.1, 0.4], r: [0.2, 0.65, 0.3], s: 0.85, c: 0xD8C3A5 },
        { p: [1.5, 0.15, 0.15], r: [-0.1, -0.55, -0.2], s: 0.95, c: 0xE98074 },
        { p: [-0.55, -1.1, -0.3], r: [0.3, 0.1, -0.4], s: 0.65, c: 0xEAE7DC },
        { p: [0.85, -0.8, 0.5], r: [-0.2, 0.4, 0.2], s: 0.55, c: 0xD8C3A5 }
      ];
      spots.forEach((spot) => {
        const plane = makePlane(spot.c);
        plane.position.set(spot.p[0], spot.p[1], spot.p[2]);
        plane.rotation.set(spot.r[0], spot.r[1], spot.r[2]);
        plane.scale.setScalar(spot.s);
        group.add(plane);
      });
      return group;
    },

    focus: (THREE) => {
      const group = new THREE.Group();
      const track = new THREE.Mesh(
        new THREE.TorusGeometry(1.9, 0.09, 12, 110),
        new THREE.MeshStandardMaterial({ color: 0xD8C3A5, roughness: 0.65, metalness: 0.05, transparent: true, opacity: 0.95 })
      );
      const arc = new THREE.Mesh(
        new THREE.TorusGeometry(1.9, 0.145, 14, 120, 0.001),
        new THREE.MeshStandardMaterial({ color: 0xE85A4F, roughness: 0.3, metalness: 0.15, emissive: 0xE85A4F, emissiveIntensity: 0.3 })
      );
      arc.visible = false;
      arc.userData.p = 0;
      group.add(track, arc);
      group.rotation.z = Math.PI / 2;
      group.userData.arc = arc;
      return group;
    },

    expenses: (THREE) => {
      const group = new THREE.Group();
      const palette = [0xD8C3A5, 0xD8C3A5, 0xE98074, 0xD8C3A5, 0xE85A4F];
      for (let i = 0; i < 13; i += 1) {
        const coin = new THREE.Mesh(
          new THREE.CylinderGeometry(0.84, 0.84, 0.16, 30),
          new THREE.MeshStandardMaterial({
            color: palette[i % palette.length],
            roughness: 0.32,
            metalness: i % 5 === 0 ? 0.45 : 0.2
          })
        );
        coin.position.set((Math.random() - 0.5) * 0.14, -1.42 + i * 0.17, (Math.random() - 0.5) * 0.14);
        coin.rotation.y = Math.random() * Math.PI;
        group.add(coin);
      }
      group.rotation.y = 0.25;
      return group;
    }
  };

  /* ---------- camera + effects ---------- */
  function flyCameraTo(index, duration = 1.35) {
    activeIndex = clamp(index, 0, MODULES.length - 1);
    const position = { x: index * SLOT, y: 0.55, z: 13.5 };
    const look = { x: index * SLOT, y: -1.35, z: 0 };
    if (!camera) return;
    if (hasGSAP() && !reduceMotion) {
      gsap.to(camBase, { ...position, duration, ease: 'power3.inOut', overwrite: true });
      gsap.to(camLook, { ...look, duration, ease: 'power3.inOut', overwrite: true });
    } else {
      Object.assign(camBase, position);
      Object.assign(camLook, look);
    }
  }

  function dissolveLogo() {
    if (!logoGroup) return;
    if (hasGSAP() && !reduceMotion) {
      const materials = [];
      logoGroup.traverse((node) => {
        if (node.material) {
          node.material.transparent = true;
          materials.push(node.material);
        }
      });
      gsap.to(logoGroup.scale, { x: 1.4, y: 1.4, z: 1.4, duration: 1.2, ease: 'power2.inOut' });
      gsap.to(logoGroup.position, { z: 3.2, duration: 1.2, ease: 'power2.in' });
      gsap.to(logoGroup.rotation, { z: 0.7, duration: 1.2, ease: 'power2.inOut' });
      materials.forEach((material, index) => {
        gsap.to(material, { opacity: 0, duration: 0.65, delay: 0.2 + index * 0.05, ease: 'power2.out' });
      });
    }
    setTimeout(() => { if (logoGroup) logoGroup.visible = false; }, 1600);
  }

  function setFocusRing(progress) {
    if (!groups.focus || !window.THREE) return;
    const arc = groups.focus.userData.arc;
    if (!arc) return;
    const p = clamp(progress, 0, 0.9999);
    if (Math.abs(p - arc.userData.p) < 0.003) return;
    arc.userData.p = p;
    arc.visible = p > 0.004;
    if (!arc.visible) return;
    arc.geometry.dispose();
    arc.geometry = new window.THREE.TorusGeometry(1.9, 0.145, 14, 120, Math.PI * 2 * p);
  }

  function pulseObject(name) {
    if (!scene || !hasGSAP() || reduceMotion) return;
    const group = groups[name];
    if (!group) return;
    gsap.killTweensOf(group.scale);
    gsap.fromTo(group.scale,
      { x: 1, y: 1, z: 1 },
      { x: 1.1, y: 1.1, z: 1.1, duration: 0.24, yoyo: true, repeat: 1, ease: 'sine.inOut' });
  }

  function confettiBurst() {
    if (!scene || reduceMotion) return;
    const group = groups[MODULES[activeIndex]];
    if (!group) return;
    const origin = { x: group.position.x, y: group.position.y + 1.4, z: 1.4 };
    let launched = 0;
    confettiParts.forEach((piece) => {
      if (launched >= 44 || piece.visible) return;
      piece.visible = true;
      piece.position.set(
        origin.x + (Math.random() - 0.5) * 0.7,
        origin.y + (Math.random() - 0.5) * 0.3,
        origin.z + (Math.random() - 0.5) * 0.6
      );
      piece.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      piece.scale.setScalar(1);
      piece.userData.vel.set((Math.random() - 0.5) * 5, Math.random() * 4.5 + 1.6, (Math.random() - 0.3) * 3);
      piece.userData.life = 1.3 + Math.random() * 0.9;
      piece.userData.max = piece.userData.life;
      piece.userData.spinX = (Math.random() - 0.5) * 9;
      piece.userData.spinY = (Math.random() - 0.5) * 9;
      launched += 1;
    });
  }

  function updateConfetti(dt) {
    confettiParts.forEach((piece) => {
      if (!piece.visible) return;
      const data = piece.userData;
      data.life -= dt;
      if (data.life <= 0) {
        piece.visible = false;
        return;
      }
      data.vel.y -= 6.2 * dt;
      piece.position.x += data.vel.x * dt;
      piece.position.y += data.vel.y * dt;
      piece.position.z += data.vel.z * dt;
      piece.rotation.x += data.spinX * dt;
      piece.rotation.y += data.spinY * dt;
      const fade = clamp(data.life / data.max, 0, 1);
      piece.scale.setScalar(fade < 0.35 ? fade / 0.35 : 1);
    });
  }

  function animateScene() {
    rafId = requestAnimationFrame(animateScene);
    if (!renderer || !scene || !camera) return;
    if (document.hidden) return;

    const dt = Math.min(sceneClock.getDelta(), 0.05);
    const time = performance.now() / 1000;

    parallax.x += (parallax.tx - parallax.x) * Math.min(1, dt * 6);
    parallax.y += (parallax.ty - parallax.y) * Math.min(1, dt * 6);

    camera.position.set(
      camBase.x + parallax.x + gyro.x * 0.3,
      camBase.y + parallax.y + gyro.y * 0.22 + scrollShift,
      camBase.z
    );
    camera.lookAt(camLook.x, camLook.y + scrollShift * 0.5, camLook.z);

    if (!reduceMotion) {
      MODULES.forEach((name, index) => {
        const group = groups[name];
        if (!group) return;
        group.rotation.y += dt * group.userData.spin;
        group.position.y = Math.sin(time * 0.5 + index * 1.35) * 0.1;
      });
      if (logoGroup && logoGroup.visible) {
        logoGroup.rotation.y += dt * 0.5;
        logoGroup.rotation.x = Math.sin(time * 0.4) * 0.18;
      }
      if (particles) particles.rotation.y = time * 0.015;
      updateConfetti(dt);
    }

    renderer.render(scene, camera);
  }

  function onVisibility() {
    if (!renderer) return;
    if (document.hidden) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    } else if (!rafId) {
      sceneClock.getDelta();
      animateScene();
    }
  }

  function onResize() {
    if (!renderer || !camera) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  function useFallback() {
    document.body.classList.add('no-3d');
    scene = null;
    renderer = null;
  }

  /* ------------------------------------------------------------------------
     Glass transition
     ------------------------------------------------------------------------ */
  let navigating = false;

  function tapPoint(event, button) {
    const rect = button ? button.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const hasPoint = event && typeof event.clientX === 'number' && (event.clientX || event.clientY);
    const x = hasPoint ? event.clientX : rect.left + rect.width / 2;
    const y = hasPoint ? event.clientY : rect.top + rect.height / 2;
    return { x, y };
  }

  function navFx(button, event) {
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const point = tapPoint(event, button);
    const ripple = el('span', 'ripple');
    ripple.style.left = `${point.x - rect.left}px`;
    ripple.style.top = `${point.y - rect.top}px`;
    button.appendChild(ripple);
    setTimeout(() => ripple.remove(), 680);

    const navbar = $('#navbar');
    navbar.classList.remove('shimmer');
    void navbar.offsetWidth;
    navbar.classList.add('shimmer');
    setTimeout(() => navbar.classList.remove('shimmer'), 720);
  }

  function updateNav(name) {
    $$('.nav-btn').forEach((button) => {
      const on = button.dataset.module === name;
      button.classList.toggle('is-active', on);
      if (on) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
  }

  function swapModule(name) {
    $$('.module').forEach((module) => {
      module.classList.toggle('is-active', module.dataset.module === name);
    });
    activeModule = name;
    window.scrollTo({ top: 0, behavior: 'auto' });
    if (name === 'dashboard') renderDashboard();
    if (name === 'expenses') renderExpenses();
    if (name === 'focus') { updateFocusUI(); renderFocusStats(); }
    setTimeout(() => {
      const module = document.getElementById('m-' + name);
      if (module) rollNumbers(module);
    }, 90);
  }

  function glassTransition(name, event) {
    if (!MODULES.includes(name)) return;
    const button = $(`.nav-btn[data-module="${name}"]`);
    navFx(button, event);
    buzz(8);
    sfx('nav');

    if (name === activeModule) {
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
      return;
    }
    if (navigating) return;
    navigating = true;

    updateNav(name);
    activeIndex = MODULES.indexOf(name);
    flyCameraTo(activeIndex, 1.5);

    const panel = $('#glassPanel');
    const sheen = $('#glassSheen');

    if (!hasGSAP() || reduceMotion) {
      swapModule(name);
      setTimeout(() => { navigating = false; }, 140);
      return;
    }

    const point = tapPoint(event, button);
    const radius = Math.hypot(
      Math.max(point.x, window.innerWidth - point.x),
      Math.max(point.y, window.innerHeight - point.y)
    ) + 80;

    gsap.killTweensOf(panel);
    gsap.killTweensOf(sheen);
    panel.style.visibility = 'visible';
    panel.style.pointerEvents = 'auto';
    panel.style.opacity = '0';
    panel.style.clipPath = `circle(0px at ${point.x}px ${point.y}px)`;

    gsap.to(panel, { opacity: 1, duration: 0.18, ease: 'power2.out' });
    gsap.to(panel, {
      clipPath: `circle(${radius}px at ${point.x}px ${point.y}px)`,
      duration: 0.34,
      ease: 'power3.inOut'
    });
    gsap.fromTo(sheen, { xPercent: -130 }, { xPercent: 130, duration: 0.9, ease: 'power2.inOut' });

    setTimeout(() => swapModule(name), 300);

    gsap.to(panel, {
      opacity: 0,
      duration: 0.24,
      delay: 0.4,
      ease: 'power2.in',
      onComplete: () => {
        panel.style.visibility = 'hidden';
        panel.style.pointerEvents = 'none';
        navigating = false;
      }
    });
  }

  /* ------------------------------------------------------------------------
     Tilt, gyroscope, parallax
     ------------------------------------------------------------------------ */
  let tiltCard = null;
  let tiltStartX = 0;
  let tiltStartY = 0;

  function bindTilt() {
    document.addEventListener('pointerdown', (event) => {
      const card = event.target.closest('.tilt');
      if (!card || event.target.closest('button, input, textarea, select, a')) return;
      tiltCard = card;
      tiltStartX = event.clientX;
      tiltStartY = event.clientY;
      card.classList.add('dragging');
    }, { passive: true });

    document.addEventListener('pointermove', (event) => {
      parallax.tx = (event.clientX / window.innerWidth - 0.5) * 0.55;
      parallax.ty = -(event.clientY / window.innerHeight - 0.5) * 0.35;
      if (!tiltCard) return;
      const rx = clamp(-(event.clientY - tiltStartY) / 6, -7, 7);
      const ry = clamp((event.clientX - tiltStartX) / 6, -7, 7);
      tiltCard.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
      tiltCard.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
    }, { passive: true });

    const reset = () => {
      if (!tiltCard) return;
      tiltCard.classList.remove('dragging');
      tiltCard.style.setProperty('--rx', '0deg');
      tiltCard.style.setProperty('--ry', '0deg');
      tiltCard = null;
    };
    document.addEventListener('pointerup', reset);
    document.addEventListener('pointercancel', reset);
  }

  let gyroStarted = false;
  function enableGyro() {
    if (gyroStarted) return;
    gyroStarted = true;
    if (!('DeviceOrientationEvent' in window)) return;

    const attach = () => window.addEventListener('deviceorientation', onOrientation, true);
    const DOE = window.DeviceOrientationEvent;
    if (typeof DOE.requestPermission === 'function') {
      DOE.requestPermission().then((permission) => {
        if (permission === 'granted') attach();
      }).catch(() => { /* denied: drag fallback stays */ });
    } else {
      attach();
    }
  }

  let lastGyroAt = 0;
  function onOrientation(event) {
    const now = performance.now();
    if (now - lastGyroAt < 50) return;
    lastGyroAt = now;
    const gamma = clamp((event.gamma || 0) / 35, -1, 1);
    const beta = clamp(((event.beta || 0) - 35) / 35, -1, 1);
    gyro.x = gamma;
    gyro.y = beta;
    const app = $('#app');
    app.style.setProperty('--gx', `${(-beta * 2.2).toFixed(2)}deg`);
    app.style.setProperty('--gy', `${(gamma * 2.2).toFixed(2)}deg`);
  }

  /* ------------------------------------------------------------------------
     Data sheet + sound + currency
     ------------------------------------------------------------------------ */
  function fillCurrencySelect() {
    const select = $('#currencySelect');
    if (!select) return;
    select.innerHTML = '';
    CURRENCIES.forEach(([code, place]) => {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = `${place} · ${code}`;
      select.appendChild(option);
    });
    select.value = currencyCode();
  }

  function updateSoundUI() {
    const button = $('#soundBtn');
    if (!button) return;
    button.innerHTML = state.settings.muted ? ICONS.mute : ICONS.sound;
    button.classList.toggle('is-off', state.settings.muted);
    button.setAttribute('aria-pressed', String(state.settings.muted));
    button.setAttribute('aria-label', state.settings.muted ? 'Unmute sound' : 'Mute sound');
  }

  /* ------------------------------------------------------------------------
     Installable app + notifications
     ------------------------------------------------------------------------ */
  let installPrompt = null;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  }

  function canNotify() {
    return 'Notification' in window && window.isSecureContext !== false;
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline cache is a bonus */ });
  }

  /* Uses the service worker when it can (works from the installed app) and
     falls back to a plain Notification in a normal tab. */
  function sendNotification(title, body, tag) {
    if (!state.settings.notify || !canNotify() || Notification.permission !== 'granted') return;
    const options = {
      body,
      tag,
      icon: 'icons/icon-192.png',
      badge: 'icons/favicon-32.png',
      vibrate: [18, 60, 18]
    };
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.ready) {
        navigator.serviceWorker.ready
          .then((reg) => (reg.showNotification ? reg.showNotification(title, options) : null))
          .catch(() => { try { new Notification(title, options); } catch (err) { /* blocked */ } });
      } else {
        new Notification(title, options);
      }
    } catch (err) { /* notifications unavailable */ }
  }

  function nudgeTime() {
    return /^\d{2}:\d{2}$/.test(state.settings.nudge || '') ? state.settings.nudge : '20:00';
  }

  /* One check-in per day, only after the chosen time. Runs from the clock tick,
     so it fires while the app (or installed window) is open. */
  function checkDailyNudge() {
    if (!state.settings.notify || !canNotify() || Notification.permission !== 'granted') return;
    if (state.settings.lastNudge === todayISO()) return;
    const [hour, minute] = nudgeTime().split(':').map(Number);
    const now = new Date();
    const due = new Date(now);
    due.setHours(hour, minute, 0, 0);
    if (now < due) return;

    state.settings.lastNudge = todayISO();
    saveState();

    const tasksLeft = state.tasks.filter((t) => !t.done).length;
    const habitsLeft = state.habits.filter((h) => !h.dates.includes(todayISO())).length;
    const parts = [];
    if (tasksLeft) parts.push(`${tasksLeft} task${tasksLeft === 1 ? '' : 's'} left`);
    if (habitsLeft) parts.push(`${habitsLeft} habit${habitsLeft === 1 ? '' : 's'} to keep`);
    sendNotification(
      'LifeOS check-in',
      parts.length ? parts.join(' · ') : 'All clear. Enjoy your evening.',
      'lifeos-nudge'
    );
  }

  function updateNotifyUI() {
    const button = $('#notifyBtn');
    const status = $('#notifyStatus');
    const time = $('#nudgeTime');
    if (!button || !status) return;
    const granted = canNotify() && Notification.permission === 'granted';
    const on = Boolean(state.settings.notify) && granted;
    button.textContent = on ? 'Turn off' : 'Enable';
    button.classList.toggle('btn-primary', !on);
    button.classList.toggle('btn-ghost', on);
    status.textContent = on
      ? `On · daily at ${nudgeTime()}`
      : (granted ? 'Off' : 'Not allowed yet');
    if (time) {
      time.value = nudgeTime();
      time.disabled = !on;
    }
  }

  async function toggleNotifications() {
    if (state.settings.notify) {
      state.settings.notify = false;
      saveState();
      updateNotifyUI();
      toast('Reminders off.');
      return;
    }
    if (!canNotify()) {
      toast('Notifications need https or localhost.');
      return;
    }
    let permission = Notification.permission;
    if (permission === 'default') {
      try { permission = await Notification.requestPermission(); }
      catch (err) { permission = 'denied'; }
    }
    if (permission !== 'granted') {
      updateNotifyUI();
      toast('Notifications are blocked in this browser.');
      return;
    }
    state.settings.notify = true;
    state.settings.lastNudge = '';
    saveState();
    updateNotifyUI();
    sendNotification('LifeOS reminders on', 'One gentle check-in a day.', 'lifeos-on');
    toast('Reminders on.');
  }

  function updateInstallUI() {
    const button = $('#installBtn');
    if (!button) return;
    if (isStandalone()) { button.hidden = true; return; }
    button.hidden = false;
    button.textContent = (!installPrompt && isIOS) ? 'Add to Home Screen' : 'Install app';
  }

  async function installApp() {
    if (!installPrompt) {
      toast(isIOS ? 'Share → Add to Home Screen.' : 'Browser menu → Install app.');
      return;
    }
    installPrompt.prompt();
    try { await installPrompt.userChoice; } catch (err) { /* dismissed */ }
    installPrompt = null;
    updateInstallUI();
  }

  function openSheet() {
    const sheet = $('#dataSheet');
    sheet.hidden = false;
    const first = $('#exportBtn');
    if (first) setTimeout(() => first.focus(), 50);
  }

  function closeSheet() {
    $('#dataSheet').hidden = true;
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lifeos-backup-${todayISO()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Backup downloaded.');
  }

  function importData(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tasks)) {
          throw new Error('Not a LifeOS backup');
        }
        state = normalizeState(parsed);
        saveState();
        renderAll();
        closeSheet();
        toast('Data imported.');
      } catch (err) {
        toast('That file could not be read.');
      }
    };
    reader.onerror = () => toast('That file could not be read.');
    reader.readAsText(file);
  }

  function resetData() {
    if (!window.confirm('Erase all LifeOS data stored in this browser?')) return;
    const settings = Object.assign({}, state.settings);
    state = DEFAULT_STATE();
    state.settings = settings;
    saveState();
    pauseFocus();
    focus.minutes = 25;
    focus.remaining = 25 * 60;
    focus.mode = 'focus';
    focus.title = '';
    $('#focusTaskInput').value = '';
    $('#focusCustomMin').value = '25';
    hideFocusSuggestions();
    renderAll();
    closeSheet();
    toast('All data cleared.');
  }

  /* ------------------------------------------------------------------------
     UI binding
     ------------------------------------------------------------------------ */
  function bindUI() {
    $$('.nav-btn').forEach((button) => {
      button.addEventListener('click', (event) => glassTransition(button.dataset.module, event));
    });

    $('#soundBtn').addEventListener('click', () => {
      state.settings.muted = !state.settings.muted;
      saveState();
      updateSoundUI();
      if (!state.settings.muted) sfx('tap');
      buzz(6);
      toast(state.settings.muted ? 'Sound muted.' : 'Sound on.');
    });

    $('#dataBtn').addEventListener('click', openSheet);
    $('#closeSheet').addEventListener('click', closeSheet);
    $('#dataSheet').addEventListener('click', (event) => {
      if (event.target === $('#dataSheet')) closeSheet();
    });

    /* intro: credit, then name, then greeting */
    $('#introStart').addEventListener('click', () => {
      sfx('tap');
      beginIntro();
    });
    $('#introForm').addEventListener('submit', (event) => {
      event.preventDefault();
      const input = $('#introName');
      const name = input.value.replace(/\s+/g, ' ').trim().slice(0, 24);
      if (!name) { input.focus(); return; }
      state.settings.name = name;
      saveState();
      applyUserName();
      sfx('tap');
      buzz(6);
      showGreetingStep();
    });
    $('#introContinue').addEventListener('click', () => {
      closeIntro();
      sfx('tap');
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeIntro();
    });
    $('#exportBtn').addEventListener('click', exportData);
    $('#importBtn').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', (event) => {
      importData(event.target.files && event.target.files[0]);
      event.target.value = '';
    });
    $('#resetBtn').addEventListener('click', resetData);

    /* reminders + install */
    $('#notifyBtn').addEventListener('click', toggleNotifications);
    $('#nudgeTime').addEventListener('change', (event) => {
      const value = event.target.value;
      if (!/^\d{2}:\d{2}$/.test(value)) return;
      state.settings.nudge = value;
      state.settings.lastNudge = '';
      saveState();
      updateNotifyUI();
      toast(`Daily check-in at ${value}.`);
    });
    $('#installBtn').addEventListener('click', installApp);

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      installPrompt = event;
      updateInstallUI();
    });
    window.addEventListener('appinstalled', () => {
      installPrompt = null;
      updateInstallUI();
      toast('LifeOS installed.');
    });

    fillCurrencySelect();
    $('#currencySelect').addEventListener('change', (event) => {
      const code = event.target.value;
      state.settings.currency = CURRENCY_CODES.includes(code) ? code : 'INR';
      saveState();
      renderExpenses();
      renderDashboard();
      sfx('tap');
      buzz(6);
      toast(`Currency set to ${state.settings.currency}.`);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeSheet();
    });

    /* tasks */
    $('#taskForm').addEventListener('submit', (event) => {
      event.preventDefault();
      const input = $('#taskInput');
      const text = input.value.trim();
      if (!text) return;
      state.tasks.unshift({ id: uid(), text, done: false, created: todayISO(), completedAt: null });
      input.value = '';
      saveState();
      renderTasks();
      renderDashboard();
      sfx('tap');
      buzz(6);
    });

    $$('.chip[data-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        taskFilter = chip.dataset.filter;
        $$('.chip[data-filter]').forEach((other) => {
          const on = other === chip;
          other.classList.toggle('is-active', on);
          other.setAttribute('aria-pressed', String(on));
        });
        renderTasks();
      });
    });

    /* habits */
    $('#habitForm').addEventListener('submit', (event) => {
      event.preventDefault();
      const input = $('#habitInput');
      const name = input.value.trim();
      if (!name) return;
      state.habits.push({ id: uid(), name, dates: [] });
      input.value = '';
      saveState();
      renderHabits();
      renderDashboard();
      sfx('tap');
      buzz(6);
    });

    /* goals */
    $('#goalForm').addEventListener('submit', (event) => {
      event.preventDefault();
      const title = $('#goalTitle').value.trim();
      const target = Math.max(1, Math.round(Number($('#goalTarget').value) || 1));
      if (!title) return;
      state.goals.push({ id: uid(), title, current: 0, target, rewarded: false });
      $('#goalTitle').value = '';
      saveState();
      renderGoals();
      sfx('tap');
      buzz(6);
    });

    /* notes */
    $('#noteForm').addEventListener('submit', (event) => {
      event.preventDefault();
      const input = $('#noteInput');
      const text = input.value.trim();
      if (!text) return;
      state.notes.push({ id: uid(), text, created: Date.now() });
      input.value = '';
      saveState();
      renderNotes();
      sfx('tap');
      buzz(6);
    });

    /* focus */
    $('#focusStart').addEventListener('click', toggleFocus);
    $('#focusReset').addEventListener('click', resetFocus);
    $$('.preset-row [data-min]').forEach((chip) => {
      chip.addEventListener('click', () => setFocusPreset(Number(chip.dataset.min), chip.dataset.mode));
    });

    const focusTaskInput = $('#focusTaskInput');
    focusTaskInput.addEventListener('input', () => {
      focus.title = focusTaskInput.value.trim();
      renderFocusSuggestions();
      updateFocusUI();
    });
    focusTaskInput.addEventListener('focus', renderFocusSuggestions);
    focusTaskInput.addEventListener('blur', () => {
      window.setTimeout(hideFocusSuggestions, 120);
    });
    focusTaskInput.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        highlightFocusSuggestion(focusSuggestIndex + 1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        highlightFocusSuggestion(focusSuggestIndex - 1);
      } else if (event.key === 'Enter') {
        if (focusSuggestIndex >= 0) {
          event.preventDefault();
          chooseFocusSuggestion(focusSuggestIndex);
        } else {
          hideFocusSuggestions();
        }
      } else if (event.key === 'Escape') {
        hideFocusSuggestions();
      }
    });

    $('#focusCustomMin').value = String(focus.minutes);
    $('#focusSetTime').addEventListener('click', applyCustomFocusTime);
    $('#focusCustomMin').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        applyCustomFocusTime();
      }
    });

    /* expenses */
    $('#expenseForm').addEventListener('submit', (event) => {
      event.preventDefault();
      const title = $('#expenseTitle').value.trim();
      const amount = Math.round((Number($('#expenseAmount').value) || 0) * 100) / 100;
      if (!title || amount <= 0) return;
      state.expenses.push({
        id: uid(),
        title,
        amount,
        cat: $('#expenseCat').value,
        created: Date.now()
      });
      $('#expenseTitle').value = '';
      $('#expenseAmount').value = '';
      saveState();
      renderExpenses();
      renderDashboard();
      sfx('tap');
      buzz(6);
    });

    /* gyro asks for permission on the first gesture; drag fallback always works */
    document.addEventListener('pointerdown', enableGyro, { once: true });

    window.addEventListener('scroll', () => {
      scrollShift = clamp(window.scrollY / Math.max(window.innerHeight, 1), 0, 1.2) * 0.45;
    }, { passive: true });

    bindTilt();
    tickClock();
    setInterval(tickClock, 1000);
    setInterval(checkDailyNudge, 60000);
  }

  /* ------------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------------ */
  function setLoader(percent) {
    const bar = $('#loaderBar');
    if (bar) bar.style.width = `${percent}%`;
  }

  function finishBoot() {
    document.body.classList.add('loaded');
    setTimeout(() => {
      const loader = $('#loader');
      if (loader) loader.hidden = true;
      openIntro();
    }, 950);
    if (scene) {
      dissolveLogo();
      flyCameraTo(0, 1.6);
    }
    setTimeout(() => rollNumbers($('#m-dashboard')), 500);
  }

  async function boot() {
    loadState();
    bindUI();
    renderAll();
    registerServiceWorker();
    setTimeout(checkDailyNudge, 3000);
    setLoader(20);

    if (!isLowPower()) {
      try {
        await loadScript(THREE_URL);
        setLoader(60);
        if (!window.THREE) throw new Error('Three.js missing');
        initScene();
        setLoader(92);
      } catch (err) {
        console.warn('LifeOS: 3D unavailable —', err);
        useFallback();
      }
    } else {
      useFallback();
    }

    setLoader(100);
    await wait(420);
    finishBoot();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
