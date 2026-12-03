/**
 * 活词 Lexis v2 — Pure Vocabulary Mastery App
 * Zero bloat: ONLY fixed daily 30-35 new words + FSRS-5 forgetting curve +
 * Next-Day Mandatory Spelling Lock for wrong words + 100% Real American Human Audio + Liquid Glass UI.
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
  sub: 'days',     // 'days' | 'wrong' | 'star'
  day: 1,
  query: ''
};

// Active study session
const sess = {
  active: false,
  queue: [],       // [{ id, kind: 'spell_lock' | 'review' | 'new' }]
  idx: 0,
  totalInitial: 0,
  doneIds: [],
  wrongIds: [],
  revealed: false,
  quizMode: 'choice', // 'choice' | 'flash' | 'spell'
  selectedId: null,
  // Spelling state
  spellVal: '',
  spellStatus: null, // null | 'wrong' | 'pass' | 'peeked'
  spellMistakes: 0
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
  const plan = store.getDailyPlan(allIds);
  let queue = [];

  if (customList) {
    queue = customList.map(item => (typeof item === 'string' ? { id: item, kind: 'spell_lock' } : item));
  } else if (onlyMode === 'spell_only') {
    queue = plan.spellDue.map(id => ({ id, kind: 'spell_lock' }));
  } else if (onlyMode === 'review_only') {
    queue = [
      ...plan.spellDue.map(id => ({ id, kind: 'spell_lock' })),
      ...plan.reviewDue.map(id => ({ id, kind: 'review' }))
    ];
  } else {
    // Default daily loop: Yesterday's wrong words (MANDATORY SPELL) -> FSRS due -> Today's fixed 30-35 new words
    queue = [
      ...plan.spellDue.map(id => ({ id, kind: 'spell_lock' })),
      ...plan.reviewDue.map(id => ({ id, kind: 'review' })),
      ...plan.newToday.map(id => ({ id, kind: 'new' }))
    ];
  }

  if (!queue.length) {
    toast('今日任务已全部完成！可在词本里加练或预习明天新词');
    return;
  }

  sess.active = true;
  sess.queue = queue;
  sess.totalInitial = queue.length;
  sess.idx = 0;
  sess.doneIds = [];
  sess.wrongIds = [];
  resetCardUi();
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
    // Re-insert 3 steps later inside this same session so learner fixes it now AND must spell it tomorrow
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

/* ---------- View 1: Today (Dashboard OR Active Study Stage) ---------- */

function renderToday() {
  const el = document.getElementById('view-today');
  if (!el || !vocab.words.length) return;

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

  el.innerHTML = `
    <section class="glass glass-panel">
      ${plan.spellDue.length > 0 ? `
        <div class="spell-alert-banner">
          <div>
            <div style="font-weight:700;color:var(--bad);font-size:14.5px">昨日错词待拼写（${plan.spellDue.length} 词）</div>
            <div class="subtle" style="margin-top:2px">按遗忘规则已置顶，听美式真人发音拼对后解锁</div>
          </div>
          <button class="btn btn-sm btn-primary" id="btnStartSpellNow">立刻拼写</button>
        </div>
      ` : ''}

      <div class="hero-grid">
        <div>
          <div class="row-wrap" style="margin-bottom:8px">
            <span class="badge badge-accent">六级核心 · 2,345 词</span>
            <span class="badge">连续 ${streak} 天</span>
          </div>
          <div style="font-size:23px;font-weight:750;letter-spacing:-0.02em;line-height:1.25">
            ${totalTodo > 0 ? `今天还剩 ${totalTodo} 词` : '今日目标已全部达成'}
          </div>
          <div class="muted" style="font-size:13.5px;margin-top:6px">
            每日新词目标 ${cfg.dailyGoal} 词 · 遗忘曲线自动排期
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
          <div class="stat-val" style="color:var(--ok)">${sum.mastered}</div>
          <div class="stat-lbl">已牢记单词</div>
        </div>
      </div>

      <button class="btn btn-primary btn-block" id="btnStartToday" style="height:52px;font-size:16px">
        ${plan.spellDue.length > 0
          ? `先拼昨日 ${plan.spellDue.length} 个错词，再背今日新词`
          : totalTodo > 0
          ? `开始今日背词（${totalTodo} 词）`
          : '今日已完成 · 再多背一组 15 词'
        }
      </button>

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
      <div class="row-between" style="margin-bottom:12px">
        <div style="font-weight:650;font-size:15px">错词次日必拼队列</div>
        <span class="badge ${plan.spellTomorrow.length ? 'badge-warn' : ''}">明日锁定 ${plan.spellTomorrow.length} 词</span>
      </div>
      <div class="muted" style="font-size:13.5px">
        ${plan.spellTomorrow.length > 0
          ? `你今天标错的 ${plan.spellTomorrow.length} 个词已进入「次日必拼锁」，明天打开软件会自动排在第一位，听美式真人发音拼出才算过关。`
          : '背词时凡是点「不认识」或选错的单词，除了当轮回炉，第二天都会自动跳出来让你听音拼写。'
        }
      </div>
      ${plan.spellTomorrow.length > 0 ? `
        <div class="row-wrap" style="margin-top:12px">
          ${plan.spellTomorrow.slice(0, 8).map(id => {
            const w = wordById.get(id);
            return w ? `<button class="badge badge-bad" data-open-word="${esc(w.id)}">${esc(w.w)}</button>` : '';
          }).join('')}
          <button class="btn btn-glass btn-sm" id="btnDrillWrongNow">趁热现在先拼一遍</button>
        </div>
      ` : ''}
    </section>
  `;

  el.querySelector('#btnStartSpellNow')?.addEventListener('click', () => startDailySession('spell_only'));
  el.querySelector('#btnStartToday')?.addEventListener('click', () => {
    if (totalTodo > 0) startDailySession('all');
    else {
      // Extra 15 fresh words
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
    // Letter-by-letter interactive American dictation & spelling
    const targetChars = w.w.split('');
    const typed = sess.spellVal;
    const slotsHtml = targetChars.map((ch, i) => {
      const userCh = typed[i] || '';
      let cls = 'spell-slot';
      if (i === typed.length) cls += ' cursor';
      else if (userCh) {
        if (sess.spellStatus === 'wrong') {
          cls += userCh.toLowerCase() === ch.toLowerCase() ? ' hit' : ' err';
        } else {
          cls += ' hit';
        }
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
    // Clean recognition card (Choice or Direct Flash)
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
    // Revealed full original card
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

      ${isSpellPass ? `<div style="margin-top:10px"><span class="badge badge-ok">✓ 拼写过关！已解除明日必拼锁</span></div>` : ''}
      ${isSpellPeek ? `<div style="margin-top:10px"><span class="badge badge-bad">已查看答案，该词明天将继续强制拼写</span></div>` : ''}
      ${sess.selectedId ? `<div style="margin-top:10px"><span class="badge ${pickedWrong ? 'badge-bad' : 'badge-ok'}">${pickedWrong ? '✗ 选错了，建议点「不认识」明天强制拼写巩固' : '✓ 选对了'}</span></div>` : ''}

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
        <button class="btn btn-glass btn-block" id="btnSpellNextFail" style="margin-top:18px;border-color:var(--bad);color:var(--bad)">记入明日必拼，继续下一词（Enter）</button>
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

  // Bind events
  el.querySelector('#btnExitSession')?.addEventListener('click', () => {
    audio.stop();
    sess.active = false;
    renderToday();
  });

  el.querySelector('#btnStarWord')?.addEventListener('click', () => {
    const starred = store.toggleStar(w.id);
    toast(starred ? `已收藏 ${w.w}` : `已取消收藏 ${w.w}`);
    renderToday();
  });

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
      if (picked === w.id) {
        audio.playSuccess();
        btn.classList.add('ok');
      } else {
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

  // Spelling handlers
  const inp = el.querySelector('#inpSpell');
  if (inp) {
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
    inp.addEventListener('input', e => {
      audio.playTick();
      sess.spellVal = e.target.value;
      sess.spellStatus = null;
      // Live update slots without losing input focus!
      const slots = el.querySelectorAll('.spell-slot');
      const target = w.w;
      slots.forEach((slot, i) => {
        const ch = sess.spellVal[i] || '';
        slot.textContent = ch;
        slot.className = 'spell-slot' + (i === sess.spellVal.length ? ' cursor' : ch ? ' hit' : '');
      });
    });
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitSpellAttempt(entry, w);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        audio.playWord(w);
      }
    });
  }

  el.querySelector('#btnSpellCheck')?.addEventListener('click', () => submitSpellAttempt(entry, w));
  el.querySelector('#btnSpellHint')?.addEventListener('click', () => {
    const target = w.w;
    let prefix = '';
    for (let i = 0; i < target.length; i++) {
      if ((sess.spellVal[i] || '').toLowerCase() === target[i].toLowerCase()) prefix += target[i];
      else {
        prefix += target[i];
        break;
      }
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
  const wrongWords = sess.wrongIds.map(id => wordById.get(id)).filter(Boolean);
  el.innerHTML = `
    <section class="glass glass-panel" style="text-align:center;padding:30px 22px">
      <span class="badge badge-ok" style="margin-bottom:12px">本轮全部完成</span>
      <div style="font-size:26px;font-weight:750;letter-spacing:-0.02em">做得漂亮！</div>
      <div class="muted" style="margin-top:6px">
        本次巩固 ${sess.doneIds.length} 词 · 错词已锁定 ${wrongWords.length} 词明天必拼
      </div>

      ${wrongWords.length ? `
        <div class="info-well" style="text-align:left;margin-top:18px">
          <div class="mini-label">明日将优先弹窗让你拼写的错词</div>
          <div class="row-wrap" style="margin-top:8px">
            ${wrongWords.map(w => `<span class="badge badge-bad">${esc(w.w)} · ${esc(w.zh.slice(0, 10))}</span>`).join('')}
          </div>
        </div>
      ` : ''}

      <div class="row-wrap" style="justify-content:center;margin-top:22px">
        <button class="btn btn-primary" id="btnDoneHome">回到今日主页</button>
        ${wrongWords.length ? `<button class="btn btn-glass" id="btnDoneSpellNow">趁热把错词先拼一遍</button>` : ''}
      </div>
    </section>
  `;

  el.querySelector('#btnDoneHome')?.addEventListener('click', () => {
    sess.active = false;
    renderToday();
  });
  el.querySelector('#btnDoneSpellNow')?.addEventListener('click', () => {
    startDailySession('all', wrongWords.map(w => ({ id: w.id, kind: 'spell_lock' })));
  });
}

/* ---------- View 2: Wordbook & Wrong-Words Vault ---------- */

function renderBook() {
  const el = document.getElementById('view-book');
  if (!el || !vocab.words.length) return;

  const q = bookUi.query.trim().toLowerCase();
  const totalDays = Math.ceil(vocab.words.length / store.state.cfg.dailyGoal);
  const now = Date.now();

  let list = [];
  if (q) {
    list = vocab.words.filter(w => w.w.toLowerCase().includes(q) || w.zh.toLowerCase().includes(q)).slice(0, 50);
  } else if (bookUi.sub === 'wrong') {
    list = vocab.words.filter(w => {
      const c = store.state.cards[w.id];
      return c && (isDueForMandatorySpell(c, now) || isScheduledSpellTomorrow(c, now) || c.lapses > 0);
    });
  } else if (bookUi.sub === 'star') {
    list = vocab.words.filter(w => store.state.cards[w.id]?.starred);
  } else {
    const perDay = store.state.cfg.dailyGoal;
    const start = (bookUi.day - 1) * perDay;
    list = vocab.words.slice(start, start + perDay);
  }

  el.innerHTML = `
    <section class="glass glass-panel">
      <div class="row-between" style="margin-bottom:14px">
        <div class="seg">
          <button class="seg-btn ${bookUi.sub === 'days' ? 'active' : ''}" data-bsub="days">按天计划</button>
          <button class="seg-btn ${bookUi.sub === 'wrong' ? 'active' : ''}" data-bsub="wrong">错词必拼本</button>
          <button class="seg-btn ${bookUi.sub === 'star' ? 'active' : ''}" data-bsub="star">收藏本</button>
        </div>
        ${bookUi.sub === 'wrong' && list.length ? `<button class="btn btn-sm btn-primary" id="btnSpellAllWrong">集中拼写</button>` : ''}
      </div>

      <input id="inpBookSearch" class="input" placeholder="在 2,345 六级词库中搜索英文或中文…" value="${esc(bookUi.query)}">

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
          const badge = isDueForMandatorySpell(c, now)
            ? '<span class="badge badge-bad">今日必拼</span>'
            : isScheduledSpellTomorrow(c, now)
            ? '<span class="badge badge-warn">明日必拼</span>'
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
              <button class="audio-chip" data-play-w="${esc(w.id)}" title="美式真人发音">🔊</button>
            </div>
          `;
        }).join('') : `<div class="subtle" style="padding:22px 0;text-align:center">${bookUi.sub === 'wrong' ? '还没有错词，表现很棒' : bookUi.sub === 'star' ? '还没有收藏生词' : '未找到匹配单词'}</div>`}
      </div>
    </section>
  `;

  el.querySelectorAll('[data-bsub]').forEach(b => b.addEventListener('click', () => {
    bookUi.sub = b.dataset.bsub;
    bookUi.query = '';
    renderBook();
  }));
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
    startDailySession('all', list.slice(0, 20).map(w => ({ id: w.id, kind: 'spell_lock' })));
  });
  el.querySelectorAll('[data-play-w]').forEach(b => b.addEventListener('click', () => {
    const w = wordById.get(b.dataset.playW);
    if (w) audio.playWord(w);
  }));
  el.querySelectorAll('[data-open-word]').forEach(b => b.addEventListener('click', () => {
    const w = wordById.get(b.dataset.openWord);
    if (w) openWordModal(w);
  }));
}

/* ---------- View 3: Forgetting Curve Analytics & Clean Settings ---------- */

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
          <div class="stat-val">${sum.unseen}</div>
          <div class="stat-lbl">未解锁</div>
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
        <span>遗忘曲线目标留存率</span>
        <div class="seg">
          ${[0.85, 0.90, 0.93].map(r => `<button class="seg-btn ${Math.abs(cfg.retention - r) < 0.005 ? 'active' : ''}" data-set-ret="${r}">${Math.round(r * 100)}%</button>`).join('')}
        </div>
      </div>

      <div class="setting-row">
        <span>美式发音语速</span>
        <div class="seg">
          ${[0.8, 1.0].map(r => `<button class="seg-btn ${Math.abs(cfg.rate - r) < 0.05 ? 'active' : ''}" data-set-rate="${r}">${r}x</button>`).join('')}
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

  el.querySelectorAll('[data-set-theme]').forEach(b => b.addEventListener('click', () => {
    store.updateCfg({ theme: b.dataset.setTheme });
    applyTheme();
    renderStats();
  }));
  el.querySelectorAll('[data-set-goal]').forEach(b => b.addEventListener('click', () => {
    store.updateCfg({ dailyGoal: Number(b.dataset.setGoal) });
    renderStats();
  }));
  el.querySelectorAll('[data-set-ret]').forEach(b => b.addEventListener('click', () => {
    store.updateCfg({ retention: Number(b.dataset.setRet) });
    renderStats();
  }));
  el.querySelectorAll('[data-set-rate]').forEach(b => b.addEventListener('click', () => {
    store.updateCfg({ rate: Number(b.dataset.setRate) });
    renderStats();
  }));
  el.querySelector('#chkKeySound')?.addEventListener('change', e => {
    store.updateCfg({ keySound: e.target.checked });
  });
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
    try {
      store.importJSON(await f.text());
      toast('学习进度已恢复');
      renderStats();
    } catch (err) {
      toast('导入失败：' + err.message);
    }
  });
}

/* ---------- Modals: Word Detail & Quick Search ---------- */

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
    sh.querySelector('#btnMWStar')?.addEventListener('click', () => {
      const s = store.toggleStar(w.id);
      toast(s ? '已收藏' : '已取消收藏');
      openWordModal(w);
    });
    sh.querySelector('#btnMWSpell')?.addEventListener('click', () => {
      closeModal();
      startDailySession('all', [{ id: w.id, kind: 'spell_lock' }]);
    });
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
      if (!q) { out.innerHTML = '<div class="subtle">支持搜索 2,345 个六级核心词汇</div>'; return; }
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
  if (activeTab !== 'today' || !sess.active) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

  const entry = currentEntry();
  if (!entry) return;
  const w = wordById.get(entry.id);
  if (!w) return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (!sess.revealed) {
      sess.revealed = true;
      renderToday();
    } else {
      audio.playWord(w);
    }
  } else if (e.key === 'Enter' && sess.revealed) {
    if (sess.spellStatus === 'pass') rateCard(RATING.GOOD, true);
    else if (sess.spellStatus === 'peeked') rateCard(RATING.AGAIN, false);
  } else if (['1', '2', '3', '4'].includes(e.key)) {
    const n = Number(e.key);
    if (sess.revealed && !sess.spellStatus) {
      rateCard(n, false);
    } else if (!sess.revealed) {
      document.querySelectorAll('#view-today .choice-item')[n - 1]?.click();
    }
  } else if (e.key === 'r' || e.key === 'R') {
    audio.playWord(w);
  }
}

/* ---------- Boot ---------- */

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

  try {
    const [vData, mData] = await Promise.all([
      fetch('./data/vocab.json').then(r => r.json()),
      fetch('./data/audio_manifest.json').then(r => r.json()).catch(() => ({ keys: [] }))
    ]);
    vocab = vData;
    wordById = new Map(vocab.words.map(w => [w.id, w]));
    allIds = vocab.words.map(w => w.id);
    audio.setManifest(mData.keys || []);
    audio.detectLocalProxy();

    document.getElementById('bootLoader')?.remove();
    switchTab('today');

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  } catch (err) {
    const loader = document.getElementById('bootLoader');
    if (loader) {
      loader.innerHTML = `<div style="color:var(--bad);font-weight:700">词库载入失败</div><div class="subtle" style="margin-top:8px">${esc(err.message)}</div>`;
    }
  }
}

boot();
