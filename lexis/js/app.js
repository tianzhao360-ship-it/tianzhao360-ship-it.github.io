/**
 * 活词 Lexis v2.1 — Instant-Open Liquid Glass Pure CET-6 Vocabulary App
 * Key upgrades:
 *  - Instant <20ms IndexedDB startup (zero repeated loading wait on flaky mobile networks)
 *  - Progressive tiny core bundle (178 KB) + silent background merge of remaining 2,025 words
 *  - Fixed 30–35 words/day (default 35) + FSRS-5 forgetting curve
 *  - End-of-Day 35-Word Quiz Checkpoint (choice w/ 5s reflex timer OR dictation spelling):
 *    any missed word is IMMEDIATELY added to Wrong Book + locked for Next-Day Mandatory Spelling!
 */

import {
  RATING,
  STATE,
  previewRatings,
  isDueForMandatorySpell,
  isScheduledSpellTomorrow
} from './fsrs.js';
import { LexisStore, todayKey } from './store.js';
import { AmericanAudioEngine } from './audio.js';
import { idbGet, idbSet } from './idb_cache.js';

const CACHE_DATA_KEY = 'lexis_vocab_bundle_v21';
const CACHE_MANIFEST_KEY = 'lexis_audio_manifest_v21';

const THEMES = [
  { id: 'abyss', name: '极光深海', bg: '#070B14' },
  { id: 'dusk',  name: '暮霭紫霞', bg: '#120916' },
  { id: 'mist',  name: '晨雾琉璃', bg: '#EAF0F8' }
];

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function highlightTargetInSentence(sentence, targetWord) {
  if (!sentence) return '';
  const safe = esc(sentence);
  const stem = targetWord.slice(0, Math.max(4, targetWord.length - 2)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b(${stem}[a-z']*)\\b`, 'i');
  return safe.replace(re, '<mark>$1</mark>');
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function seededChoices(target, allWords, seedStr) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rng = () => {
    h += 0x6D2B79F5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const samePos = [];
  const other = [];
  for (const w of allWords) {
    if (w.id === target.id || w.zh === target.zh) continue;
    if (w.pos === target.pos) {
      const lenDiff = Math.abs(w.w.length - target.w.length);
      const initBonus = w.w[0]?.toLowerCase() === target.w[0]?.toLowerCase() ? 1.8 : 0;
      samePos.push({ w, s: initBonus - lenDiff * 0.2 + rng() * 3 });
    } else {
      other.push({ w, s: rng() });
    }
  }
  samePos.sort((a, b) => b.s - a.s);
  const picked = [];
  const usedZh = new Set([target.zh]);
  for (const cand of [...samePos, ...other]) {
    if (picked.length >= 3) break;
    if (usedZh.has(cand.w.zh)) continue;
    usedZh.add(cand.w.zh);
    picked.push(cand.w);
  }
  const list = [target, ...picked];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/* ---------- State ---------- */

const store = new LexisStore();
const audio = new AmericanAudioEngine(() => store.state.cfg);

let vocab = { meta: {}, words: [] };
let wordById = new Map();
let allIds = [];
let activeTab = 'today';

const bookUi = {
  sub: 'days', // 'days' | 'wrong' | 'star'
  day: 1,
  query: ''
};

// Active study session
const sess = {
  active: false,
  queue: [],       // [{ id, kind: 'spell_lock' | 'review' | 'new' }]
  idx: 0,
  doneIds: [],
  wrongIds: [],
  revealed: false,
  quizMode: 'choice',
  selectedId: null,
  spellVal: '',
  spellStatus: null,
  spellMistakes: 0
};

// End-of-Day 35-Word Quiz Checkpoint
const dailyQuiz = {
  active: false,
  mode: 'choice',   // 'choice' (fast 5s reflex) | 'spell' (hardcore dictation)
  queue: [],        // wordIds learned today, shuffled
  idx: 0,
  correctCount: 0,
  wrongIds: [],
  answered: false,
  lastPassed: false,
  selectedId: null,
  spellVal: '',
  timerHandle: null,
  timeLeftMs: 5000,
  finished: false
};

/* ---------- Theme, Sheen, Toast & Modal ---------- */

function applyTheme() {
  const th = THEMES.find(t => t.id === store.state.cfg.theme) || THEMES[0];
  document.documentElement.dataset.theme = th.id;
  const meta = document.getElementById('metaTheme');
  if (meta) meta.content = th.bg;
  const btn = document.getElementById('btnCycleTheme');
  if (btn) btn.textContent = th.name;
}

function wireGlassPointerSheen() {
  document.addEventListener('pointermove', e => {
    const card = e.target.closest?.('.glass');
    if (!card) return;
    const r = card.getBoundingClientRect();
    const x = ((e.clientX - r.left) / Math.max(1, r.width)) * 100;
    const y = ((e.clientY - r.top) / Math.max(1, r.height)) * 100;
    card.style.setProperty('--mx', `${x.toFixed(1)}%`);
    card.style.setProperty('--my', `${y.toFixed(1)}%`);
  }, { passive: true });
}

let toastTimer = null;
function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2300);
}

function openModal(html, onMount) {
  const bd = document.getElementById('modalBackdrop');
  const sh = document.getElementById('modalSheet');
  if (!bd || !sh) return;
  sh.innerHTML = html;
  bd.classList.add('open');
  if (onMount) onMount(sh);
}

function closeModal() {
  document.getElementById('modalBackdrop')?.classList.remove('open');
}

function isModalOpen() {
  return document.getElementById('modalBackdrop')?.classList.contains('open');
}

/* ---------- Navigation ---------- */

function switchTab(tab) {
  stopQuizTimer();
  activeTab = tab;
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById(`view-${tab}`)?.classList.add('active');
  document.querySelectorAll('.dock-btn[data-tab]').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  if (tab === 'today') renderToday();
  else if (tab === 'book') renderBook();
  else if (tab === 'stats') renderStats();
}

/* ---------- Study Session Flow ---------- */

function startDailySession(onlyMode = 'all', customList = null) {
  stopQuizTimer();
  dailyQuiz.active = false;
  const plan = store.getDailyPlan(allIds);
  let queue = [];

  if (customList) {
    queue = customList.map(item => (typeof item === 'string' ? { id: item, kind: 'spell_lock' } : item));
  } else if (onlyMode === 'spell_only') {
    queue = plan.spellDue.map(id => ({ id, kind: 'spell_lock' }));
  } else {
    queue = [
      ...plan.spellDue.map(id => ({ id, kind: 'spell_lock' })),
      ...plan.reviewDue.map(id => ({ id, kind: 'review' })),
      ...plan.newToday.map(id => ({ id, kind: 'new' }))
    ];
  }

  if (!queue.length) {
    const log = store.getTodayLog();
    if (log.learnedIds.length > 0 && !log.quizDone) {
      startDailyQuiz();
      return;
    }
    toast('今日任务已全部完成！可在词本里加练或预习明天新词');
    return;
  }

  sess.active = true;
  sess.queue = queue;
  sess.idx = 0;
  sess.doneIds = [];
  sess.wrongIds = [];
  resetCardUi();
  audio.preloadWords(queue.map(q => wordById.get(q.id)).filter(Boolean));
  switchTab('today');
  autoSpeakCurrent();
}

function resetCardUi() {
  sess.revealed = false;
  sess.selectedId = null;
  sess.spellVal = '';
  sess.spellStatus = null;
  sess.spellMistakes = 0;
}

function currentEntry() {
  if (!sess.active || sess.idx >= sess.queue.length) return null;
  return sess.queue[sess.idx];
}

function autoSpeakCurrent() {
  const entry = currentEntry();
  if (!entry || !store.state.cfg.autoPlay) return;
  const w = wordById.get(entry.id);
  if (w) audio.playWord(w);
}

function rateCard(rating, fromSpellPass = false) {
  const entry = currentEntry();
  if (!entry) return;
  audio.stop();
  store.recordReview(entry.id, rating, Date.now(), { fromSpellPass });

  if (rating === RATING.AGAIN) {
    if (!sess.wrongIds.includes(entry.id)) sess.wrongIds.push(entry.id);
    const insertPos = Math.min(sess.queue.length, sess.idx + 3);
    sess.queue.splice(insertPos, 0, { id: entry.id, kind: entry.kind === 'spell_lock' ? 'spell_lock' : 'review' });
  } else {
    if (!sess.doneIds.includes(entry.id)) sess.doneIds.push(entry.id);
  }

  sess.idx++;
  resetCardUi();
  renderToday();
  if (sess.idx < sess.queue.length) autoSpeakCurrent();
}

function submitSpellAttempt(entry, w) {
  const val = sess.spellVal.trim();
  if (!val) return;
  if (val.toLowerCase() === w.w.toLowerCase()) {
    audio.playSuccess();
    sess.spellStatus = 'pass';
    sess.revealed = true;
    renderToday();
    if (store.state.cfg.autoPlay && w.en && audio.hasSentenceAudio(w)) {
      setTimeout(() => audio.playSentence(w), 240);
    }
  } else {
    audio.playError();
    sess.spellStatus = 'wrong';
    sess.spellMistakes++;
    audio.playWord(w, { rate: 0.85 });
    renderToday();
    setTimeout(() => document.getElementById('inpSpell')?.focus(), 30);
  }
}

/* ---------- End-of-Day 35-Word Quiz Checkpoint ---------- */

function stopQuizTimer() {
  if (dailyQuiz.timerHandle) {
    clearInterval(dailyQuiz.timerHandle);
    dailyQuiz.timerHandle = null;
  }
}

function startDailyQuiz(customIds = null, mode = 'choice') {
  stopQuizTimer();
  sess.active = false;
  const log = store.getTodayLog();
  const baseIds = (customIds && customIds.length ? customIds : log.learnedIds)
    .filter(id => wordById.has(id));

  if (!baseIds.length) {
    toast('今天还没有背过单词，先开始今日背词再抽查吧');
    return;
  }

  dailyQuiz.active = true;
  dailyQuiz.mode = mode;
  dailyQuiz.queue = shuffle(baseIds);
  dailyQuiz.idx = 0;
  dailyQuiz.correctCount = 0;
  dailyQuiz.wrongIds = [];
  dailyQuiz.answered = false;
  dailyQuiz.lastPassed = false;
  dailyQuiz.selectedId = null;
  dailyQuiz.spellVal = '';
  dailyQuiz.finished = false;

  switchTab('today');
  prepareQuizQuestion();
}

function prepareQuizQuestion() {
  stopQuizTimer();
  if (dailyQuiz.idx >= dailyQuiz.queue.length) {
    dailyQuiz.finished = true;
    store.markDailyQuizFinished(dailyQuiz.queue.length, dailyQuiz.wrongIds);
    renderToday();
    return;
  }

  dailyQuiz.answered = false;
  dailyQuiz.lastPassed = false;
  dailyQuiz.selectedId = null;
  dailyQuiz.spellVal = '';
  dailyQuiz.timeLeftMs = 5000;
  renderToday();

  const w = wordById.get(dailyQuiz.queue[dailyQuiz.idx]);
  if (w && store.state.cfg.autoPlay) audio.playWord(w);

  // Optional 5-second reflex timer in choice mode
  if (dailyQuiz.mode === 'choice' && store.state.cfg.quizTimer) {
    const startTs = Date.now();
    dailyQuiz.timerHandle = setInterval(() => {
      if (!dailyQuiz.active || dailyQuiz.answered || activeTab !== 'today') {
        stopQuizTimer();
        return;
      }
      const left = Math.max(0, 5000 - (Date.now() - startTs));
      dailyQuiz.timeLeftMs = left;
      const fill = document.getElementById('quizTimerFill');
      if (fill) {
        fill.style.width = `${(left / 5000) * 100}%`;
        fill.classList.toggle('urgent', left <= 1500);
      }
      if (left <= 0) {
        stopQuizTimer();
        resolveQuizAnswer(w, false, '__timeout__');
      }
    }, 100);
  }
}

function resolveQuizAnswer(w, passed, selectedId = null) {
  if (dailyQuiz.answered) return;
  stopQuizTimer();
  dailyQuiz.answered = true;
  dailyQuiz.lastPassed = passed;
  dailyQuiz.selectedId = selectedId;

  store.recordQuizItem(w.id, passed);
  if (passed) {
    audio.playSuccess();
    dailyQuiz.correctCount += 1;
  } else {
    audio.playError();
    if (!dailyQuiz.wrongIds.includes(w.id)) dailyQuiz.wrongIds.push(w.id);
    toast(`「${w.w}」已收进错题本，明天必拼`);
  }

  renderToday();
  if (passed) {
    setTimeout(() => {
      if (dailyQuiz.active && dailyQuiz.answered && dailyQuiz.lastPassed) {
        dailyQuiz.idx++;
        prepareQuizQuestion();
      }
    }, 520);
  }
}

/* ---------- View 1: Today (Dashboard / Study / Daily Quiz) ---------- */

function renderToday() {
  const el = document.getElementById('view-today');
  if (!el || !vocab.words.length) return;

  if (dailyQuiz.active) {
    if (dailyQuiz.finished) renderDailyQuizReport(el);
    else renderDailyQuizStage(el);
    return;
  }

  if (sess.active) {
    if (sess.idx >= sess.queue.length) renderSessionDone(el);
    else renderStudyStage(el);
    return;
  }

  const cfg = store.state.cfg;
  const plan = store.getDailyPlan(allIds);
  const log = store.getTodayLog();
  const sum = store.getSummary(allIds);
  const streak = store.getStreak();

  const newPct = Math.min(100, Math.round((log.newDone / Math.max(1, cfg.dailyGoal)) * 100));
  const circ = 2 * Math.PI * 40;
  const dashOffset = circ * (1 - newPct / 100);
  const totalTodo = plan.spellDue.length + plan.reviewDue.length + plan.newToday.length;
  const readyForQuiz = log.learnedIds.length > 0 && !log.quizDone;

  el.innerHTML = `
    <section class="glass glass-panel">
      ${plan.spellDue.length > 0 ? `
        <div class="spell-alert-banner">
          <div>
            <div style="font-weight:700;color:var(--bad);font-size:14.5px">昨日错词待拼写（${plan.spellDue.length} 词）</div>
            <div class="subtle" style="margin-top:2px">已置顶，听美式真人发音拼对后解锁</div>
          </div>
          <button class="btn btn-sm btn-primary" id="btnStartSpellNow">立刻拼写</button>
        </div>
      ` : ''}

      ${readyForQuiz && totalTodo === 0 ? `
        <div class="quiz-banner">
          <div>
            <div style="font-weight:700;color:var(--accent);font-size:14.5px">今日 ${log.learnedIds.length} 词已学完，待抽查验收</div>
            <div class="subtle" style="margin-top:2px">抽查答错将自动收入错题本并锁定明天必拼</div>
          </div>
          <button class="btn btn-sm btn-primary" id="btnBannerQuiz">立即抽查</button>
        </div>
      ` : ''}

      <div class="hero-grid">
        <div>
          <div class="row-wrap" style="margin-bottom:8px">
            <span class="badge badge-accent">六级核心 · ${vocab.words.length.toLocaleString()} 词</span>
            <span class="badge">连续 ${streak} 天</span>
          </div>
          <div style="font-size:23px;font-weight:750;letter-spacing:-0.02em;line-height:1.25">
            ${totalTodo > 0 ? `今天还剩 ${totalTodo} 词` : (log.quizDone ? '今日学词与抽查全部完成' : `今日已学 ${log.learnedIds.length} 词`)}
          </div>
          <div class="muted" style="font-size:13.5px;margin-top:6px">
            每日目标 ${cfg.dailyGoal} 词 · 学完抽查 · 错词次日必拼
          </div>
        </div>

        <div class="ring-wrap" aria-label="今日新词进度">
          <svg viewBox="0 0 96 96">
            <circle class="ring-track" cx="48" cy="48" r="40"/>
            <circle class="ring-fill" cx="48" cy="48" r="40"
              stroke-dasharray="${circ.toFixed(1)}"
              stroke-dashoffset="${dashOffset.toFixed(1)}"/>
          </svg>
          <div class="ring-center">
            <span class="ring-num">${log.newDone}/${cfg.dailyGoal}</span>
            <span class="ring-sub">今日新词</span>
          </div>
        </div>
      </div>

      <div class="grid-3" style="margin-bottom:18px">
        <div class="stat-tile">
          <div class="stat-val" style="color:${plan.spellDue.length ? 'var(--bad)' : 'var(--ink)'}">${plan.spellDue.length}</div>
          <div class="stat-lbl">今日必拼错词</div>
        </div>
        <div class="stat-tile">
          <div class="stat-val" style="color:var(--accent)">${plan.reviewDue.length}</div>
          <div class="stat-lbl">曲线待复习</div>
        </div>
        <div class="stat-tile">
          <div class="stat-val" style="color:var(--warn)">${sum.wrongBookCount}</div>
          <div class="stat-lbl">错题本词数</div>
        </div>
      </div>

      <button class="btn btn-primary btn-block" id="btnStartToday" style="height:52px;font-size:16px">
        ${plan.spellDue.length > 0
          ? `先拼昨日 ${plan.spellDue.length} 个错词，再背今日新词`
          : totalTodo > 0
          ? `开始今日背词（${totalTodo} 词）`
          : !log.quizDone && log.learnedIds.length > 0
          ? `开始今日 ${log.learnedIds.length} 词大抽查`
          : '再加练一组 15 个新词'
        }
      </button>

      ${log.learnedIds.length > 0 ? `
        <div class="row" style="margin-top:10px">
          <button class="btn btn-glass btn-sm" style="flex:1" id="btnQuizChoice">
            ${log.quizDone ? `再抽查一次今日 ${log.learnedIds.length} 词` : `抽查今日已学 ${log.learnedIds.length} 词（选义）`}
          </button>
          <button class="btn btn-glass btn-sm" style="flex:1" id="btnQuizSpell">
            听音拼写抽查
          </button>
        </div>
      ` : ''}

      <div class="row-between" style="margin-top:14px">
        <span class="subtle">每日新词数：</span>
        <div class="seg">
          ${[30, 32, 35].map(n => `
            <button class="seg-btn ${cfg.dailyGoal === n ? 'active' : ''}" data-goal="${n}">${n} 词/天</button>
          `).join('')}
        </div>
      </div>
    </section>

    <section class="glass glass-panel">
      <div class="row-between" style="margin-bottom:10px">
        <div style="font-weight:650;font-size:15px">错题本 & 次日必拼锁</div>
        <span class="badge ${sum.wrongBookCount ? 'badge-bad' : ''}">错题本 ${sum.wrongBookCount} 词</span>
      </div>
      <div class="muted" style="font-size:13.5px">
        ${plan.spellTomorrow.length > 0
          ? `今天标错或抽查出错的 ${plan.spellTomorrow.length} 个词已收入错题本，明天打开软件自动排第一位强制听音拼写。`
          : '背词答错或当天抽查出错的单词，都会自动进入错题本并在第二天置顶让你听音拼写。'
        }
      </div>
      ${plan.spellTomorrow.length > 0 ? `
        <div class="row-wrap" style="margin-top:12px">
          ${plan.spellTomorrow.slice(0, 8).map(id => {
            const w = wordById.get(id);
            return w ? `<button class="badge badge-bad" data-open-word="${esc(w.id)}">${esc(w.w)}</button>` : '';
          }).join('')}
          <button class="btn btn-glass btn-sm" id="btnDrillWrongNow">现在就拼错题</button>
        </div>
      ` : ''}
    </section>
  `;

  el.querySelector('#btnStartSpellNow')?.addEventListener('click', () => startDailySession('spell_only'));
  el.querySelector('#btnBannerQuiz')?.addEventListener('click', () => startDailyQuiz(null, 'choice'));
  el.querySelector('#btnQuizChoice')?.addEventListener('click', () => startDailyQuiz(null, 'choice'));
  el.querySelector('#btnQuizSpell')?.addEventListener('click', () => startDailyQuiz(null, 'spell'));

  el.querySelector('#btnStartToday')?.addEventListener('click', () => {
    if (totalTodo > 0) startDailySession('all');
    else if (!log.quizDone && log.learnedIds.length > 0) startDailyQuiz(null, 'choice');
    else {
      const extra = allIds.filter(id => !store.state.cards[id] || store.state.cards[id].state === STATE.NEW).slice(0, 15);
      startDailySession('all', extra.map(id => ({ id, kind: 'new' })));
    }
  });

  el.querySelectorAll('[data-goal]').forEach(b => b.addEventListener('click', () => {
    store.updateCfg({ dailyGoal: Number(b.dataset.goal) });
    renderToday();
    toast(`每日固定目标已设为 ${b.dataset.goal} 词`);
  }));
  el.querySelector('#btnDrillWrongNow')?.addEventListener('click', () => {
    startDailySession('all', plan.spellTomorrow.map(id => ({ id, kind: 'spell_lock' })));
  });
  el.querySelectorAll('[data-open-word]').forEach(b => b.addEventListener('click', () => {
    const w = wordById.get(b.dataset.openWord);
    if (w) openWordModal(w);
  }));
}

function renderDailyQuizStage(el) {
  const w = wordById.get(dailyQuiz.queue[dailyQuiz.idx]);
  if (!w) return;
  const pct = Math.round((dailyQuiz.idx / Math.max(1, dailyQuiz.queue.length)) * 100);
  const choices = seededChoices(w, vocab.words, `quiz:${todayKey()}:${w.id}:${dailyQuiz.idx}`);

  let bodyHtml = '';
  if (dailyQuiz.mode === 'choice') {
    bodyHtml = `
      <div class="row-between" style="align-items:flex-start;margin-top:6px">
        <div>
          <div class="word-display">${esc(w.w)}</div>
          <div class="ipa-line">
            ${w.ipa ? `<span>/${esc(w.ipa)}/</span>` : ''}
            <span class="badge">${esc(w.pos)}</span>
            <button class="audio-chip" id="btnQPlay">🔊 美式真人</button>
          </div>
        </div>
      </div>

      ${store.state.cfg.quizTimer && !dailyQuiz.answered ? `
        <div class="quiz-timer-track"><div id="quizTimerFill" class="quiz-timer-fill" style="width:${(dailyQuiz.timeLeftMs / 5000) * 100}%"></div></div>
        <div class="subtle" style="text-align:right">5 秒条件反射抽查</div>
      ` : ''}

      <div class="choice-grid">
        ${choices.map((c, i) => {
          let cls = 'choice-item';
          if (dailyQuiz.answered) {
            if (c.id === w.id) cls += ' ok';
            else if (c.id === dailyQuiz.selectedId) cls += ' bad';
          }
          return `
            <button class="${cls}" data-qpick="${esc(c.id)}" ${dailyQuiz.answered ? 'disabled' : ''}>
              <span class="choice-idx">${i + 1}</span>
              <span>${esc(c.zh)}</span>
            </button>
          `;
        }).join('')}
      </div>

      ${dailyQuiz.answered && !dailyQuiz.lastPassed ? `
        <div class="info-well" style="border-color:var(--bad)">
          <div style="color:var(--bad);font-weight:700;margin-bottom:4px">
            ${dailyQuiz.selectedId === '__timeout__' ? '超时未选出！' : '选错了！'}已自动加入「错题本」并锁定明天必拼
          </div>
          <div style="font-size:15px">正确释义：<strong>${esc(w.zh)}</strong></div>
          ${w.mem ? `<div class="subtle" style="margin-top:5px">巧记：${esc(w.mem)}</div>` : ''}
          <button class="btn btn-primary btn-block" id="btnQNext" style="margin-top:14px">记住了，下一题（Enter）</button>
        </div>
      ` : ''}
    `;
  } else {
    // Hardcore Spelling Quiz mode
    const slotsHtml = w.w.split('').map((ch, i) => {
      const uc = dailyQuiz.spellVal[i] || '';
      let cls = 'spell-slot';
      if (!dailyQuiz.answered && i === dailyQuiz.spellVal.length) cls += ' cursor';
      else if (dailyQuiz.answered) cls += (uc.toLowerCase() === ch.toLowerCase() ? ' hit' : ' err');
      else if (uc) cls += ' hit';
      return `<span class="${cls}">${esc(uc)}</span>`;
    }).join('');

    bodyHtml = `
      <div style="text-align:center;margin-top:8px">
        <div style="font-size:21px;font-weight:700">${esc(w.zh)}</div>
        <div class="ipa-line" style="justify-content:center;margin-top:8px">
          <span class="badge">${esc(w.pos)}</span>
          ${w.ipa ? `<span>/${esc(w.ipa)}/</span>` : ''}
          <button class="audio-chip" id="btnQPlay">🔊 美式真人</button>
        </div>

        <div class="spell-boxes">${slotsHtml}</div>

        ${!dailyQuiz.answered ? `
          <input id="inpQSpell" class="spell-field" type="text"
            autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
            placeholder="听音输入拼写后回车" value="${esc(dailyQuiz.spellVal)}">
          <div class="row" style="margin-top:14px">
            <button class="btn btn-primary" style="flex:1" id="btnQSpellSubmit">提交抽查</button>
            <button class="btn btn-glass" id="btnQSpellSkip">不会，进错题本</button>
          </div>
        ` : !dailyQuiz.lastPassed ? `
          <div class="info-well" style="text-align:left;border-color:var(--bad)">
            <div style="color:var(--bad);font-weight:700">拼错了！正确拼写：<span style="font-family:var(--font-mono);font-size:18px">${esc(w.w)}</span></div>
            <div class="subtle" style="margin-top:4px">已自动收进错题本，明天优先强制拼写</div>
            <button class="btn btn-primary btn-block" id="btnQNext" style="margin-top:14px">下一题（Enter）</button>
          </div>
        ` : `<div style="margin-top:12px"><span class="badge badge-ok">✓ 拼写完全正确！</span></div>`}
      </div>
    `;
  }

  el.innerHTML = `
    <div class="row-between" style="margin-bottom:10px">
      <div class="row">
        <button class="glass-pill-btn" id="btnQExit">← 退出抽查</button>
        <span class="badge badge-accent">今日大抽查</span>
      </div>
      <div class="row">
        <button class="glass-pill-btn" style="height:30px;font-size:12px" id="btnQSwitchMode">
          ${dailyQuiz.mode === 'choice' ? '切为拼写抽查' : '切为选义抽查'}
        </button>
        <span class="subtle" style="font-family:var(--font-mono)">${dailyQuiz.idx + 1}/${dailyQuiz.queue.length}</span>
      </div>
    </div>
    <div class="study-progress-bar"><div class="study-progress-fill" style="width:${pct}%"></div></div>
    <section class="glass glass-panel">${bodyHtml}</section>
  `;

  el.querySelector('#btnQExit')?.addEventListener('click', () => {
    stopQuizTimer();
    dailyQuiz.active = false;
    renderToday();
  });
  el.querySelector('#btnQSwitchMode')?.addEventListener('click', () => {
    dailyQuiz.mode = dailyQuiz.mode === 'choice' ? 'spell' : 'choice';
    prepareQuizQuestion();
  });
  el.querySelector('#btnQPlay')?.addEventListener('click', () => audio.playWord(w));
  el.querySelectorAll('[data-qpick]').forEach(b => b.addEventListener('click', () => {
    const pid = b.dataset.qpick;
    resolveQuizAnswer(w, pid === w.id, pid);
  }));
  el.querySelector('#btnQNext')?.addEventListener('click', () => {
    dailyQuiz.idx++;
    prepareQuizQuestion();
  });

  const inp = el.querySelector('#inpQSpell');
  if (inp) {
    inp.focus();
    inp.addEventListener('input', e => {
      audio.playTick();
      dailyQuiz.spellVal = e.target.value;
      const slots = el.querySelectorAll('.spell-slot');
      slots.forEach((slot, i) => {
        const ch = dailyQuiz.spellVal[i] || '';
        slot.textContent = ch;
        slot.className = 'spell-slot' + (i === dailyQuiz.spellVal.length ? ' cursor' : ch ? ' hit' : '');
      });
    });
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const ok = dailyQuiz.spellVal.trim().toLowerCase() === w.w.toLowerCase();
        resolveQuizAnswer(w, ok, 'spell');
      } else if (e.key === 'Tab') {
        e.preventDefault();
        audio.playWord(w);
      }
    });
  }
  el.querySelector('#btnQSpellSubmit')?.addEventListener('click', () => {
    const ok = dailyQuiz.spellVal.trim().toLowerCase() === w.w.toLowerCase();
    resolveQuizAnswer(w, ok, 'spell');
  });
  el.querySelector('#btnQSpellSkip')?.addEventListener('click', () => {
    resolveQuizAnswer(w, false, 'skip');
  });
}

function renderDailyQuizReport(el) {
  const total = dailyQuiz.queue.length;
  const pct = Math.round((dailyQuiz.correctCount / Math.max(1, total)) * 100);
  const missed = dailyQuiz.wrongIds.map(id => wordById.get(id)).filter(Boolean);

  el.innerHTML = `
    <section class="glass glass-panel" style="text-align:center;padding:30px 22px">
      <span class="badge ${missed.length === 0 ? 'badge-ok' : 'badge-accent'}" style="margin-bottom:12px">今日抽查完成</span>
      <div style="font-size:38px;font-weight:800;font-family:var(--font-mono);line-height:1.1">${pct}%</div>
      <div class="muted" style="margin-top:6px">
        答对 ${dailyQuiz.correctCount} / ${total} 词 · ${missed.length ? `${missed.length} 个错词已自动收入错题本` : '全对零失误！'}
      </div>

      ${missed.length ? `
        <div class="info-well" style="text-align:left;margin-top:18px">
          <div class="mini-label">已收进错题本（明天置顶必拼）</div>
          <div class="row-wrap" style="margin-top:8px">
            ${missed.map(w => `<button class="badge badge-bad" data-open-word="${esc(w.id)}">${esc(w.w)} · ${esc(w.zh.slice(0, 10))}</button>`).join('')}
          </div>
        </div>
      ` : ''}

      <div class="row-wrap" style="justify-content:center;margin-top:22px">
        <button class="btn btn-primary" id="btnQReportHome">回到今日主页</button>
        ${missed.length ? `<button class="btn btn-glass" id="btnQReportSpell">趁热把这 ${missed.length} 个错词拼一遍</button>` : ''}
      </div>
    </section>
  `;

  el.querySelector('#btnQReportHome')?.addEventListener('click', () => {
    dailyQuiz.active = false;
    renderToday();
  });
  el.querySelector('#btnQReportSpell')?.addEventListener('click', () => {
    dailyQuiz.active = false;
    startDailySession('all', missed.map(w => ({ id: w.id, kind: 'spell_lock' })));
  });
  el.querySelectorAll('[data-open-word]').forEach(b => b.addEventListener('click', () => {
    const w = wordById.get(b.dataset.openWord);
    if (w) openWordModal(w);
  }));
}

function renderStudyStage(el) {
  const entry = currentEntry();
  const w = wordById.get(entry.id);
  if (!w) return;

  const card = store.getCard(w.id);
  const cfg = store.state.cfg;
  const pct = Math.round((sess.idx / Math.max(1, sess.queue.length)) * 100);
  const isMandatorySpell = entry.kind === 'spell_lock' || sess.quizMode === 'spell';
  const previews = previewRatings(card, Date.now(), { retention: cfg.retention });
  const hasSentAudio = audio.hasSentenceAudio(w);

  const kindBadge = entry.kind === 'spell_lock'
    ? '<span class="badge badge-bad">错词必拼</span>'
    : entry.kind === 'review'
    ? '<span class="badge badge-warn">遗忘曲线复习</span>'
    : '<span class="badge badge-accent">今日新词</span>';

  let cardBody = '';

  if (isMandatorySpell && !sess.revealed) {
    const targetChars = w.w.split('');
    const typed = sess.spellVal;
    const slotsHtml = targetChars.map((ch, i) => {
      const userCh = typed[i] || '';
      let cls = 'spell-slot';
      if (i === typed.length) cls += ' cursor';
      else if (userCh) {
        cls += (sess.spellStatus === 'wrong' && userCh.toLowerCase() !== ch.toLowerCase()) ? ' err' : ' hit';
      }
      return `<span class="${cls}">${esc(userCh)}</span>`;
    }).join('');

    cardBody = `
      <div style="text-align:center;margin-top:10px">
        <div style="font-size:21px;font-weight:700">${esc(w.zh)}</div>
        <div class="ipa-line" style="justify-content:center;margin-top:8px">
          <span class="badge">${esc(w.pos)}</span>
          ${w.ipa ? `<span>/${esc(w.ipa)}/</span>` : ''}
        </div>
        <div class="row-wrap" style="justify-content:center;margin-top:14px">
          <button class="audio-chip" id="btnSpPlay1">🔊 美式真人</button>
          <button class="audio-chip" id="btnSpPlaySlow">0.8x 慢速</button>
        </div>

        <div class="spell-boxes">${slotsHtml}</div>

        <input id="inpSpell" class="spell-field" type="text"
          autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
          placeholder="听音输入完整拼写后回车" value="${esc(sess.spellVal)}">

        ${sess.spellStatus === 'wrong' ? `
          <div style="margin-top:10px;color:var(--bad);font-size:13.5px;font-weight:600">
            有字母拼错了，标红位置请核对后重试（第 ${sess.spellMistakes} 次）
          </div>
        ` : ''}

        <div class="row" style="margin-top:14px">
          <button class="btn btn-primary" style="flex:1" id="btnSpellCheck">核对拼写</button>
          <button class="btn btn-glass" id="btnSpellHint">提示 1 字母</button>
        </div>
        <div style="margin-top:12px">
          <button class="subtle" id="btnSpellGiveUp" style="text-decoration:underline">实在想不起来，看答案（明天继续必拼）</button>
        </div>
      </div>
    `;
  } else if (!sess.revealed) {
    const choices = seededChoices(w, vocab.words, `${w.id}:${card.reps}:${sess.idx}`);
    cardBody = `
      <div class="row-between" style="align-items:flex-start;margin-top:8px">
        <div>
          <div class="word-display">${esc(w.w)}</div>
          <div class="ipa-line">
            ${w.ipa ? `<span>/${esc(w.ipa)}/</span>` : ''}
            <span class="badge">${esc(w.pos)}</span>
          </div>
        </div>
        <button class="glass-pill-btn" id="btnStarWord" title="收藏">${card.starred ? '★ 已收藏' : '☆ 收藏'}</button>
      </div>

      <div class="row-wrap" style="margin-top:14px">
        <button class="audio-chip" id="btnPlayNorm">🔊 美式真人</button>
        <button class="audio-chip" id="btnPlaySlow">0.8x 慢速</button>
      </div>

      ${sess.quizMode === 'choice' ? `
        <div class="choice-grid">
          ${choices.map((c, i) => `
            <button class="choice-item" data-pick="${esc(c.id)}">
              <span class="choice-idx">${i + 1}</span>
              <span>${esc(c.zh)}</span>
            </button>
          `).join('')}
        </div>
      ` : `
        <div class="info-well" style="text-align:center;padding:30px 16px;margin-top:20px">
          <div class="muted">先在脑海里回想中文意思，再点击下方核对</div>
          <button class="btn btn-primary" id="btnRevealFlash" style="margin-top:16px">查看释义与例句（Space）</button>
        </div>
      `}

      <div class="row-between" style="margin-top:16px">
        <button class="subtle" id="btnDontKnowQuick">不认识，直接看详解（明天必拼）</button>
        <button class="subtle" id="btnToggleQuizMode">${sess.quizMode === 'choice' ? '切为纯回忆' : '切为四选一'}</button>
      </div>
    `;
  } else {
    const isSpellPass = sess.spellStatus === 'pass';
    const isSpellPeek = sess.spellStatus === 'peeked';
    const pickedWrong = sess.selectedId && sess.selectedId !== w.id;

    cardBody = `
      <div class="row-between" style="align-items:flex-start;margin-top:4px">
        <div>
          <div class="word-display" style="margin-top:4px">${esc(w.w)}</div>
          <div class="ipa-line">
            ${w.ipa ? `<span>/${esc(w.ipa)}/</span>` : ''}
            <span class="badge">${esc(w.pos)}</span>
            <button class="audio-chip" id="btnPlayNorm">🔊 美式真人</button>
            <button class="audio-chip" id="btnPlaySlow">0.8x</button>
          </div>
        </div>
        <button class="glass-pill-btn" id="btnStarWord">${card.starred ? '★' : '☆'}</button>
      </div>

      <div style="margin-top:14px;font-size:19px;font-weight:700">${esc(w.zh)}</div>

      ${isSpellPass ? `<div style="margin-top:10px"><span class="badge badge-ok">✓ 拼写过关！已移出错题待拼区</span></div>` : ''}
      ${isSpellPeek ? `<div style="margin-top:10px"><span class="badge badge-bad">已查看答案，该词明天将继续强制拼写</span></div>` : ''}
      ${sess.selectedId ? `<div style="margin-top:10px"><span class="badge ${pickedWrong ? 'badge-bad' : 'badge-ok'}">${pickedWrong ? '✗ 选错了，建议点「不认识」进错题本明天拼' : '✓ 选对了'}</span></div>` : ''}

      ${w.en ? `
        <div class="info-well">
          <div class="row-between" style="margin-bottom:6px">
            <span class="mini-label">美式原创语境例句</span>
            ${hasSentAudio ? `<button class="audio-chip" style="height:28px;font-size:12px" id="btnPlaySent">🔊 听美式例句</button>` : ''}
          </div>
          <div class="sent-en">${highlightTargetInSentence(w.en, w.w)}</div>
          <div class="sent-cn">${esc(w.cn)}</div>
        </div>
      ` : ''}

      ${w.col ? `
        <div class="info-well">
          <div class="mini-label">高频实用搭配</div>
          <div style="font-size:16px;font-weight:650">${esc(w.col)} <span class="muted" style="font-weight:400;margin-left:6px">${esc(w.colCn)}</span></div>
        </div>
      ` : ''}

      ${w.mem || w.conf ? `
        <div class="info-well">
          ${w.mem ? `<div class="mini-label">巧记 / 词根</div><div style="font-size:14.5px">${esc(w.mem)}</div>` : ''}
          ${w.conf ? `<div class="mini-label" style="margin-top:${w.mem ? '10px' : '0'}">六级易混辨析</div><div style="font-size:14px;color:var(--warn)">${esc(w.conf)}</div>` : ''}
        </div>
      ` : ''}

      ${isSpellPass ? `
        <button class="btn btn-primary btn-block" id="btnSpellNextPass" style="margin-top:18px">拼写通过，进入下一词（Enter）</button>
      ` : isSpellPeek ? `
        <button class="btn btn-glass btn-block" id="btnSpellNextFail" style="margin-top:18px;border-color:var(--bad);color:var(--bad)">记入错题本明日必拼，下一词（Enter）</button>
      ` : `
        <div class="fsrs-row">
          <button class="fsrs-btn r1" data-rate="1">
            <span class="lbl">不认识</span>
            <span class="ivl">${esc(previews[1])}</span>
          </button>
          <button class="fsrs-btn r2" data-rate="2">
            <span class="lbl">模糊</span>
            <span class="ivl">${esc(previews[2])}</span>
          </button>
          <button class="fsrs-btn r3" data-rate="3">
            <span class="lbl">记住了</span>
            <span class="ivl">${esc(previews[3])}</span>
          </button>
          <button class="fsrs-btn r4" data-rate="4">
            <span class="lbl">太简单</span>
            <span class="ivl">${esc(previews[4])}</span>
          </button>
        </div>
      `}
    `;
  }

  el.innerHTML = `
    <div class="row-between" style="margin-bottom:10px">
      <div class="row">
        <button class="glass-pill-btn" id="btnExitSession">← 今日</button>
        ${kindBadge}
      </div>
      <span class="subtle" style="font-family:var(--font-mono)">${sess.idx + 1} / ${sess.queue.length}</span>
    </div>
    <div class="study-progress-bar"><div class="study-progress-fill" style="width:${pct}%"></div></div>
    <section class="glass glass-panel">${cardBody}</section>
  `;

  el.querySelector('#btnExitSession')?.addEventListener('click', () => { audio.stop(); sess.active = false; renderToday(); });
  el.querySelector('#btnStarWord')?.addEventListener('click', () => { toast(store.toggleStar(w.id) ? `已收藏 ${w.w}` : `已取消收藏 ${w.w}`); renderToday(); });
  el.querySelector('#btnPlayNorm')?.addEventListener('click', () => audio.playWord(w, { rate: 1.0 }));
  el.querySelector('#btnPlaySlow')?.addEventListener('click', () => audio.playWord(w, { rate: 0.8 }));
  el.querySelector('#btnSpPlay1')?.addEventListener('click', () => audio.playWord(w, { rate: 1.0 }));
  el.querySelector('#btnSpPlaySlow')?.addEventListener('click', () => audio.playWord(w, { rate: 0.8 }));
  el.querySelector('#btnPlaySent')?.addEventListener('click', () => audio.playSentence(w));

  el.querySelector('#btnRevealFlash')?.addEventListener('click', () => {
    sess.revealed = true;
    renderToday();
    if (store.state.cfg.autoPlay && hasSentAudio) audio.playSentence(w);
  });
  el.querySelector('#btnDontKnowQuick')?.addEventListener('click', () => {
    audio.playError();
    sess.selectedId = '__none__';
    sess.revealed = true;
    renderToday();
  });
  el.querySelector('#btnToggleQuizMode')?.addEventListener('click', () => {
    sess.quizMode = sess.quizMode === 'choice' ? 'flash' : 'choice';
    renderToday();
  });

  el.querySelectorAll('.choice-item[data-pick]').forEach(btn => {
    btn.addEventListener('click', () => {
      const picked = btn.dataset.pick;
      sess.selectedId = picked;
      if (picked === w.id) { audio.playSuccess(); btn.classList.add('ok'); }
      else {
        audio.playError();
        btn.classList.add('bad');
        el.querySelector(`.choice-item[data-pick="${CSS.escape(w.id)}"]`)?.classList.add('ok');
      }
      setTimeout(() => {
        sess.revealed = true;
        renderToday();
        if (store.state.cfg.autoPlay && hasSentAudio) audio.playSentence(w);
      }, 280);
    });
  });

  const inp = el.querySelector('#inpSpell');
  if (inp) {
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
    inp.addEventListener('input', e => {
      audio.playTick();
      sess.spellVal = e.target.value;
      sess.spellStatus = null;
      const slots = el.querySelectorAll('.spell-slot');
      slots.forEach((slot, i) => {
        const ch = sess.spellVal[i] || '';
        slot.textContent = ch;
        slot.className = 'spell-slot' + (i === sess.spellVal.length ? ' cursor' : ch ? ' hit' : '');
      });
    });
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); submitSpellAttempt(entry, w); }
      else if (e.key === 'Tab') { e.preventDefault(); audio.playWord(w); }
    });
  }

  el.querySelector('#btnSpellCheck')?.addEventListener('click', () => submitSpellAttempt(entry, w));
  el.querySelector('#btnSpellHint')?.addEventListener('click', () => {
    let prefix = '';
    for (let i = 0; i < w.w.length; i++) {
      if ((sess.spellVal[i] || '').toLowerCase() === w.w[i].toLowerCase()) prefix += w.w[i];
      else { prefix += w.w[i]; break; }
    }
    sess.spellVal = prefix;
    sess.spellStatus = null;
    renderToday();
  });
  el.querySelector('#btnSpellGiveUp')?.addEventListener('click', () => {
    audio.playError();
    sess.spellStatus = 'peeked';
    sess.revealed = true;
    renderToday();
  });
  el.querySelector('#btnSpellNextPass')?.addEventListener('click', () => rateCard(RATING.GOOD, true));
  el.querySelector('#btnSpellNextFail')?.addEventListener('click', () => rateCard(RATING.AGAIN, false));
  el.querySelectorAll('.fsrs-btn[data-rate]').forEach(btn => {
    btn.addEventListener('click', () => rateCard(Number(btn.dataset.rate), false));
  });
}

function renderSessionDone(el) {
  const log = store.getTodayLog();
  const wrongWords = sess.wrongIds.map(id => wordById.get(id)).filter(Boolean);
  el.innerHTML = `
    <section class="glass glass-panel" style="text-align:center;padding:30px 22px">
      <span class="badge badge-ok" style="margin-bottom:12px">本轮学习完成</span>
      <div style="font-size:25px;font-weight:750;letter-spacing:-0.02em">接下来抽查今天学的 ${log.learnedIds.length} 个词！</div>
      <div class="muted" style="margin-top:6px">
        打乱顺序检验是否真记住 · 抽错自动收入错题本，明天优先拼写
      </div>

      ${wrongWords.length ? `
        <div class="info-well" style="text-align:left;margin-top:16px">
          <div class="mini-label">本轮已入错题本（${wrongWords.length} 词）</div>
          <div class="row-wrap" style="margin-top:8px">
            ${wrongWords.map(w => `<span class="badge badge-bad">${esc(w.w)}</span>`).join('')}
          </div>
        </div>
      ` : ''}

      <div class="row-wrap" style="justify-content:center;margin-top:22px">
        <button class="btn btn-primary" id="btnGoDailyQuiz">开始今日 ${log.learnedIds.length} 词抽查</button>
        <button class="btn btn-glass" id="btnGoDailyQuizSpell">听音拼写抽查</button>
      </div>
      <div style="margin-top:14px">
        <button class="subtle" id="btnDoneHome" style="text-decoration:underline">稍后再抽查，先回今日主页</button>
      </div>
    </section>
  `;

  el.querySelector('#btnGoDailyQuiz')?.addEventListener('click', () => startDailyQuiz(null, 'choice'));
  el.querySelector('#btnGoDailyQuizSpell')?.addEventListener('click', () => startDailyQuiz(null, 'spell'));
  el.querySelector('#btnDoneHome')?.addEventListener('click', () => { sess.active = false; renderToday(); });
}

/* ---------- View 2: Wordbook & Enhanced Wrong Book ---------- */

function renderBook() {
  const el = document.getElementById('view-book');
  if (!el || !vocab.words.length) return;

  const q = bookUi.query.trim().toLowerCase();
  const perDay = store.state.cfg.dailyGoal;
  const totalDays = Math.ceil(vocab.words.length / perDay);
  const now = Date.now();

  let list = [];
  if (q) {
    list = vocab.words.filter(w => w.w.toLowerCase().includes(q) || w.zh.toLowerCase().includes(q)).slice(0, 50);
  } else if (bookUi.sub === 'wrong') {
    list = store.getWrongBookIds(allIds, now).map(id => wordById.get(id)).filter(Boolean);
  } else if (bookUi.sub === 'star') {
    list = vocab.words.filter(w => store.state.cards[w.id]?.starred);
  } else {
    const start = (bookUi.day - 1) * perDay;
    list = vocab.words.slice(start, start + perDay);
  }

  el.innerHTML = `
    <section class="glass glass-panel">
      <div class="row-between" style="margin-bottom:14px">
        <div class="seg">
          <button class="seg-btn ${bookUi.sub === 'days' ? 'active' : ''}" data-bsub="days">按天计划</button>
          <button class="seg-btn ${bookUi.sub === 'wrong' ? 'active' : ''}" data-bsub="wrong">错题本</button>
          <button class="seg-btn ${bookUi.sub === 'star' ? 'active' : ''}" data-bsub="star">收藏本</button>
        </div>
        ${bookUi.sub === 'wrong' && list.length ? `<button class="btn btn-sm btn-primary" id="btnSpellAllWrong">集中拼写</button>` : ''}
      </div>

      <input id="inpBookSearch" class="input" placeholder="搜索 ${vocab.words.length.toLocaleString()} 个六级词…" value="${esc(bookUi.query)}">

      ${!q && bookUi.sub === 'days' ? `
        <div class="row-between" style="margin-top:12px">
          <div class="row">
            <button class="glass-pill-btn" id="btnPrevDay" ${bookUi.day <= 1 ? 'disabled' : ''}>← 上一天</button>
            <span style="font-weight:650;font-family:var(--font-mono)">Day ${bookUi.day} / ${totalDays}</span>
            <button class="glass-pill-btn" id="btnNextDay" ${bookUi.day >= totalDays ? 'disabled' : ''}>下一天 →</button>
          </div>
          <button class="btn btn-sm btn-glass" id="btnStudyThisDay">背这天</button>
        </div>
      ` : ''}

      <div style="margin-top:10px">
        ${list.length ? list.map(w => {
          const c = store.state.cards[w.id];
          const wrongN = c?.wrongTimes || c?.lapses || 0;
          const badge = isDueForMandatorySpell(c, now)
            ? `<span class="badge badge-bad">今日必拼${wrongN > 1 ? ` · 错${wrongN}次` : ''}</span>`
            : isScheduledSpellTomorrow(c, now)
            ? `<span class="badge badge-warn">明日必拼${wrongN > 1 ? ` · 错${wrongN}次` : ''}</span>`
            : c?.inWrongBook
            ? `<span class="badge badge-bad">错${Math.max(1, wrongN)}次</span>`
            : (c && c.state === STATE.REVIEW && c.s >= 7)
            ? '<span class="badge badge-ok">已牢记</span>'
            : '';
          return `
            <div class="word-row">
              <div style="min-width:0;cursor:pointer;flex:1" data-open-word="${esc(w.id)}">
                <div class="row-wrap" style="gap:6px">
                  <strong style="font-size:17px">${esc(w.w)}</strong>
                  ${w.ipa ? `<span class="subtle" style="font-family:var(--font-mono)">/${esc(w.ipa)}/</span>` : ''}
                  ${badge}
                </div>
                <div class="muted" style="font-size:13.5px;margin-top:2px">${esc(w.zh)}</div>
              </div>
              <div class="row" style="gap:6px">
                <button class="audio-chip" data-play-w="${esc(w.id)}" title="美式真人发音">🔊</button>
                ${bookUi.sub === 'wrong' ? `<button class="glass-pill-btn" style="height:34px;padding:0 10px" data-rm-wrong="${esc(w.id)}" title="已掌握移出错题本">✓</button>` : ''}
              </div>
            </div>
          `;
        }).join('') : `<div class="subtle" style="padding:22px 0;text-align:center">${bookUi.sub === 'wrong' ? '错题本为空，继续保持' : bookUi.sub === 'star' ? '还没有收藏生词' : '未找到匹配单词'}</div>`}
      </div>
    </section>
  `;

  el.querySelectorAll('[data-bsub]').forEach(b => b.addEventListener('click', () => { bookUi.sub = b.dataset.bsub; bookUi.query = ''; renderBook(); }));
  el.querySelector('#inpBookSearch')?.addEventListener('input', e => {
    bookUi.query = e.target.value;
    renderBook();
    const inp = el.querySelector('#inpBookSearch');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  });
  el.querySelector('#btnPrevDay')?.addEventListener('click', () => { bookUi.day = Math.max(1, bookUi.day - 1); renderBook(); });
  el.querySelector('#btnNextDay')?.addEventListener('click', () => { bookUi.day = Math.min(totalDays, bookUi.day + 1); renderBook(); });
  el.querySelector('#btnStudyThisDay')?.addEventListener('click', () => {
    startDailySession('all', list.map(w => ({ id: w.id, kind: 'new' })));
  });
  el.querySelector('#btnSpellAllWrong')?.addEventListener('click', () => {
    startDailySession('all', list.slice(0, 25).map(w => ({ id: w.id, kind: 'spell_lock' })));
  });
  el.querySelectorAll('[data-play-w]').forEach(b => b.addEventListener('click', () => {
    const w = wordById.get(b.dataset.playW);
    if (w) audio.playWord(w);
  }));
  el.querySelectorAll('[data-rm-wrong]').forEach(b => b.addEventListener('click', () => {
    store.removeFromWrongBook(b.dataset.rmWrong);
    toast('已移出错题本');
    renderBook();
  }));
  el.querySelectorAll('[data-open-word]').forEach(b => b.addEventListener('click', () => {
    const w = wordById.get(b.dataset.openWord);
    if (w) openWordModal(w);
  }));
}

/* ---------- View 3: Analytics & Settings ---------- */

function renderStats() {
  const el = document.getElementById('view-stats');
  if (!el || !vocab.words.length) return;

  const cfg = store.state.cfg;
  const sum = store.getSummary(allIds);
  const streak = store.getStreak();
  const forecast = store.getForecast7Days();
  const maxF = Math.max(5, ...forecast);
  const heatmap = store.getHeatmap(56);
  const daysLbl = ['今', '明', '+2', '+3', '+4', '+5', '+6'];

  el.innerHTML = `
    <section class="glass glass-panel">
      <div class="row-between" style="margin-bottom:14px">
        <div style="font-size:16px;font-weight:700">六级词量进度</div>
        <span class="badge badge-ok">连续坚持 ${streak} 天</span>
      </div>
      <div class="grid-3">
        <div class="stat-tile">
          <div class="stat-val" style="color:var(--ok)">${sum.mastered}</div>
          <div class="stat-lbl">已牢记</div>
        </div>
        <div class="stat-tile">
          <div class="stat-val" style="color:var(--accent)">${sum.learning}</div>
          <div class="stat-lbl">巩固中</div>
        </div>
        <div class="stat-tile">
          <div class="stat-val" style="color:var(--bad)">${sum.wrongBookCount}</div>
          <div class="stat-lbl">错题本</div>
        </div>
      </div>
    </section>

    <section class="glass glass-panel">
      <div class="row-between">
        <div style="font-size:15px;font-weight:700">未来 7 天遗忘曲线复习量</div>
        <span class="subtle">FSRS-5 留存率 ${Math.round(cfg.retention * 100)}%</span>
      </div>
      <div class="bar-chart">
        ${forecast.map((v, i) => `
          <div class="bar-col">
            <span class="subtle" style="font-family:var(--font-mono)">${v}</span>
            <div class="bar-fill" style="height:${Math.max(5, Math.round((v / maxF) * 72))}px"></div>
            <span class="subtle">${daysLbl[i]}</span>
          </div>
        `).join('')}
      </div>
    </section>

    <section class="glass glass-panel">
      <div class="row-between">
        <div style="font-size:15px;font-weight:700">近 8 周打卡热力图</div>
        <span class="subtle">共 56 天</span>
      </div>
      <div class="heatmap">
        ${heatmap.map(c => `<div class="hm-cell ${c.lv ? 'l' + c.lv : ''}" title="${c.key}：复习 ${c.n} 词"></div>`).join('')}
      </div>
    </section>

    <section class="glass glass-panel">
      <div style="font-size:15px;font-weight:700;margin-bottom:8px">背词偏好与备份</div>

      <div class="setting-row">
        <span>动态玻璃主题</span>
        <div class="seg">
          ${THEMES.map(t => `<button class="seg-btn ${cfg.theme === t.id ? 'active' : ''}" data-set-theme="${t.id}">${t.name}</button>`).join('')}
        </div>
      </div>

      <div class="setting-row">
        <span>每日固定新词</span>
        <div class="seg">
          ${[30, 32, 35].map(n => `<button class="seg-btn ${cfg.dailyGoal === n ? 'active' : ''}" data-set-goal="${n}">${n}</button>`).join('')}
        </div>
      </div>

      <div class="setting-row">
        <span>抽查 5 秒反应倒计时</span>
        <input type="checkbox" id="chkQuizTimer" ${cfg.quizTimer ? 'checked' : ''}>
      </div>

      <div class="setting-row">
        <span>遗忘曲线留存率</span>
        <div class="seg">
          ${[0.85, 0.90, 0.93].map(r => `<button class="seg-btn ${Math.abs(cfg.retention - r) < 0.005 ? 'active' : ''}" data-set-ret="${r}">${Math.round(r * 100)}%</button>`).join('')}
        </div>
      </div>

      <div class="setting-row">
        <span>拼写按键轻音效</span>
        <input type="checkbox" id="chkKeySound" ${cfg.keySound ? 'checked' : ''}>
      </div>

      <div class="row-wrap" style="margin-top:14px">
        <button class="btn btn-glass btn-sm" id="btnExport">导出进度备份</button>
        <label class="btn btn-glass btn-sm" style="cursor:pointer">
          导入备份恢复
          <input type="file" id="inpImport" accept=".json,application/json" style="display:none">
        </label>
      </div>
    </section>
  `;

  el.querySelectorAll('[data-set-theme]').forEach(b => b.addEventListener('click', () => { store.updateCfg({ theme: b.dataset.setTheme }); applyTheme(); renderStats(); }));
  el.querySelectorAll('[data-set-goal]').forEach(b => b.addEventListener('click', () => { store.updateCfg({ dailyGoal: Number(b.dataset.setGoal) }); renderStats(); }));
  el.querySelectorAll('[data-set-ret]').forEach(b => b.addEventListener('click', () => { store.updateCfg({ retention: Number(b.dataset.setRet) }); renderStats(); }));
  el.querySelector('#chkQuizTimer')?.addEventListener('change', e => store.updateCfg({ quizTimer: e.target.checked }));
  el.querySelector('#chkKeySound')?.addEventListener('change', e => store.updateCfg({ keySound: e.target.checked }));
  el.querySelector('#btnExport')?.addEventListener('click', () => {
    const blob = new Blob([store.exportJSON()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lexis-v2-backup-${todayKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('学习进度已导出');
  });
  el.querySelector('#inpImport')?.addEventListener('change', async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try { store.importJSON(await f.text()); toast('学习进度已恢复'); renderStats(); }
    catch (err) { toast('导入失败：' + err.message); }
  });
}

/* ---------- Modals ---------- */

function openWordModal(w) {
  const c = store.getCard(w.id);
  const hasSent = audio.hasSentenceAudio(w);
  const html = `
    <div class="row-between" style="margin-bottom:8px">
      <div>
        <div style="font-size:28px;font-weight:750;letter-spacing:-0.02em">${esc(w.w)}</div>
        <div class="ipa-line">${w.ipa ? `/${esc(w.ipa)}/` : ''} <span class="badge">${esc(w.pos)}</span></div>
      </div>
      <div class="row">
        <button class="audio-chip" id="btnMWPlay">🔊 美式</button>
        <button class="glass-pill-btn" id="btnMWClose">关闭</button>
      </div>
    </div>
    <div style="font-size:18px;font-weight:650;margin-top:8px">${esc(w.zh)}</div>
    ${w.en ? `
      <div class="info-well">
        <div class="row-between" style="margin-bottom:5px">
          <span class="mini-label">原创美式例句</span>
          ${hasSent ? `<button class="audio-chip" style="height:28px;font-size:12px" id="btnMWSent">🔊 听例句</button>` : ''}
        </div>
        <div class="sent-en" style="font-size:17px">${highlightTargetInSentence(w.en, w.w)}</div>
        <div class="sent-cn">${esc(w.cn)}</div>
      </div>
    ` : ''}
    ${w.col ? `<div class="info-well"><div class="mini-label">高频搭配</div><strong>${esc(w.col)}</strong> <span class="muted">${esc(w.colCn)}</span></div>` : ''}
    ${w.mem ? `<div class="info-well"><div class="mini-label">巧记</div><div>${esc(w.mem)}</div></div>` : ''}
    ${w.conf ? `<div class="info-well"><div class="mini-label">易混辨析</div><div style="color:var(--warn)">${esc(w.conf)}</div></div>` : ''}
    <div class="row-wrap" style="margin-top:16px">
      <button class="btn btn-primary btn-sm" id="btnMWSpell">立刻拼写这个词</button>
      <button class="btn btn-glass btn-sm" id="btnMWStar">${c.starred ? '★ 取消收藏' : '☆ 收藏'}</button>
    </div>
  `;
  openModal(html, sh => {
    sh.querySelector('#btnMWClose')?.addEventListener('click', closeModal);
    sh.querySelector('#btnMWPlay')?.addEventListener('click', () => audio.playWord(w));
    sh.querySelector('#btnMWSent')?.addEventListener('click', () => audio.playSentence(w));
    sh.querySelector('#btnMWStar')?.addEventListener('click', () => { toast(store.toggleStar(w.id) ? '已收藏' : '已取消收藏'); openWordModal(w); });
    sh.querySelector('#btnMWSpell')?.addEventListener('click', () => { closeModal(); startDailySession('all', [{ id: w.id, kind: 'spell_lock' }]); });
  });
}

function openQuickSearch() {
  const html = `
    <div class="row-between" style="margin-bottom:10px">
      <div style="font-size:16px;font-weight:700">快速查词</div>
      <button class="glass-pill-btn" id="btnQSClose">关闭</button>
    </div>
    <input id="inpQS" class="input" placeholder="输入英文或中文释义…">
    <div id="qsList" style="margin-top:10px"></div>
  `;
  openModal(html, sh => {
    sh.querySelector('#btnQSClose')?.addEventListener('click', closeModal);
    const inp = sh.querySelector('#inpQS');
    const out = sh.querySelector('#qsList');
    const paint = () => {
      const q = inp.value.trim().toLowerCase();
      if (!q) { out.innerHTML = `<div class="subtle">支持搜索 ${vocab.words.length.toLocaleString()} 个六级核心词汇</div>`; return; }
      const hits = vocab.words.filter(w => w.w.toLowerCase().includes(q) || w.zh.toLowerCase().includes(q)).slice(0, 12);
      out.innerHTML = hits.length
        ? hits.map(w => `
            <div class="word-row" style="cursor:pointer" data-qs-id="${esc(w.id)}">
              <div><strong>${esc(w.w)}</strong> <span class="muted" style="margin-left:6px">${esc(w.zh)}</span></div>
              <span class="subtle">Day ${w.day}</span>
            </div>
          `).join('')
        : '<div class="subtle">未找到匹配词汇</div>';
      out.querySelectorAll('[data-qs-id]').forEach(row => row.addEventListener('click', () => {
        const w = wordById.get(row.dataset.qsId);
        if (w) openWordModal(w);
      }));
    };
    inp.addEventListener('input', paint);
    paint();
    setTimeout(() => inp.focus(), 40);
  });
}

/* ---------- Keyboard Shortcuts ---------- */

function handleKeyDown(e) {
  if (isModalOpen()) {
    if (e.key === 'Escape') closeModal();
    return;
  }
  if (activeTab !== 'today') return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

  if (dailyQuiz.active && !dailyQuiz.finished) {
    const w = wordById.get(dailyQuiz.queue[dailyQuiz.idx]);
    if (!w) return;
    if (e.key === 'Enter' && dailyQuiz.answered && !dailyQuiz.lastPassed) {
      dailyQuiz.idx++;
      prepareQuizQuestion();
    } else if (!dailyQuiz.answered && dailyQuiz.mode === 'choice' && ['1', '2', '3', '4'].includes(e.key)) {
      document.querySelectorAll('#view-today .choice-item')[Number(e.key) - 1]?.click();
    } else if (e.key === 'r' || e.key === 'R') {
      audio.playWord(w);
    }
    return;
  }

  if (!sess.active) return;
  const entry = currentEntry();
  if (!entry) return;
  const w = wordById.get(entry.id);
  if (!w) return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (!sess.revealed) { sess.revealed = true; renderToday(); }
    else audio.playWord(w);
  } else if (e.key === 'Enter' && sess.revealed) {
    if (sess.spellStatus === 'pass') rateCard(RATING.GOOD, true);
    else if (sess.spellStatus === 'peeked') rateCard(RATING.AGAIN, false);
  } else if (['1', '2', '3', '4'].includes(e.key)) {
    const n = Number(e.key);
    if (sess.revealed && !sess.spellStatus) rateCard(n, false);
    else if (!sess.revealed) document.querySelectorAll('#view-today .choice-item')[n - 1]?.click();
  } else if (e.key === 'r' || e.key === 'R') {
    audio.playWord(w);
  }
}

/* ---------- Instant Zero-Wait Boot (IndexedDB First -> Tiny Core -> Silent Rest) ---------- */

function mountVocab(words, meta = {}) {
  vocab = { meta, words };
  wordById = new Map(words.map(w => [w.id, w]));
  allIds = words.map(w => w.id);
}

async function boot() {
  applyTheme();
  wireGlassPointerSheen();

  document.querySelectorAll('.dock-btn[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.getElementById('btnCycleTheme')?.addEventListener('click', () => {
    const idx = THEMES.findIndex(t => t.id === store.state.cfg.theme);
    const next = THEMES[(idx + 1) % THEMES.length];
    store.updateCfg({ theme: next.id });
    applyTheme();
    if (activeTab === 'stats') renderStats();
  });
  document.getElementById('btnQuickSearch')?.addEventListener('click', openQuickSearch);
  document.getElementById('modalBackdrop')?.addEventListener('click', e => {
    if (e.target.id === 'modalBackdrop') closeModal();
  });
  window.addEventListener('keydown', handleKeyDown);

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  const loader = document.getElementById('bootLoader');

  // 1. INSTANT PATH (<15ms): read local IndexedDB snapshot — zero loading screen!
  const [cachedVocab, cachedManifest] = await Promise.all([
    idbGet(CACHE_DATA_KEY),
    idbGet(CACHE_MANIFEST_KEY)
  ]);

  if (cachedVocab?.words?.length) {
    mountVocab(cachedVocab.words, cachedVocab.meta);
    if (Array.isArray(cachedManifest)) audio.setManifest(cachedManifest);
    loader?.remove();
    switchTab('today');
    audio.detectLocalProxy();
    // Silent background manifest refresh only
    fetch('./data/audio_manifest.json').then(r => r.json()).then(m => {
      if (Array.isArray(m?.keys)) {
        audio.setManifest(m.keys);
        idbSet(CACHE_MANIFEST_KEY, m.keys);
      }
    }).catch(() => {});
    return;
  }

  // 2. VERY FIRST VISIT ONLY: show subtle notice only if network takes >180ms, load tiny core (178KB) first!
  const showLoaderTimer = setTimeout(() => {
    if (loader) loader.style.display = 'block';
  }, 180);

  try {
    const [coreData, mData] = await Promise.all([
      fetch('./data/vocab_core.json').then(r => r.json()),
      fetch('./data/audio_manifest.json').then(r => r.json()).catch(() => ({ keys: [] }))
    ]);
    clearTimeout(showLoaderTimer);
    mountVocab(coreData.words, coreData.meta);
    audio.setManifest(mData.keys || []);
    idbSet(CACHE_MANIFEST_KEY, mData.keys || []);
    loader?.remove();
    switchTab('today');
    audio.detectLocalProxy();

    // 3. Silently fetch remaining 2,025 words in background & save full snapshot to IndexedDB forever!
    fetch('./data/vocab_rest.json').then(r => r.json()).then(restData => {
      if (Array.isArray(restData?.words) && restData.words.length) {
        const merged = [...coreData.words, ...restData.words];
        mountVocab(merged, { ...coreData.meta, total: merged.length });
        idbSet(CACHE_DATA_KEY, { meta: vocab.meta, words: merged });
        if (activeTab === 'today' && !sess.active && !dailyQuiz.active) renderToday();
        else if (activeTab === 'book') renderBook();
      }
    }).catch(() => {
      // Even if rest fails offline, cache core so next open is instant!
      idbSet(CACHE_DATA_KEY, { meta: coreData.meta, words: coreData.words });
    });
  } catch (err) {
    clearTimeout(showLoaderTimer);
    if (loader) {
      loader.style.display = 'block';
      loader.innerHTML = `<div style="color:var(--bad);font-weight:700">首次同步词库超时</div><div class="subtle" style="margin-top:8px">${esc(err.message)}</div><button class="btn btn-primary btn-sm" style="margin-top:14px" onclick="location.reload()">点击重试</button>`;
    }
  }
}

boot();
