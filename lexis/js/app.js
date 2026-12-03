/**
 * 活词 Lexis — Main Application Coordinator
 * Loads unified 6,626-word corpora, wires FSRS-5 + 4-Mode Study + Speaking Lab + Radio + Analytics + Modals.
 */

import { buildSessionQueue, STATE } from './fsrs.js';
import { LexisStore, todayKey } from './store.js';
import { AudioEngine } from './audio.js';
import { AI_PROVIDERS, hasAiConfigured } from './ai.js';
import { stripBrackets } from './linguistics.js';
import { createStudyController, renderConnectedSentenceHtml } from './study_view.js';
import { createSpeakController } from './speak_view.js';
import { createRadioController, createLibraryController } from './radio_library_view.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const store = new LexisStore();
const audio = new AudioEngine(() => store.state.cfg);

const data = {
  cet6: null,
  spoken: null,
  grammar: null
};

const wordById = new Map();
const cetByWord = new Map();
const spokenByWord = new Map();
let activeTab = 'today';

const ctx = {
  store,
  audio,
  data,
  get activeTab() { return activeTab; },
  lookupMaps: { cetByWord, spokenByWord, dictMap: {} },
  getWordById(id) {
    return wordById.get(id) || store.state.customWords.find(w => w.id === id) || null;
  },
  getActiveDeckWordIds() {
    const cfg = store.state.cfg;
    if (cfg.deck === 'cet6') {
      const list = cfg.cetVol === 'all'
        ? data.cet6.words
        : data.cet6.words.filter(w => w.v === Number(cfg.cetVol));
      return list.map(w => w.id);
    }
    if (cfg.deck === 'spoken') {
      const list = cfg.spokenGroup === 'all'
        ? data.spoken.words
        : data.spoken.words.filter(w => w.g === cfg.spokenGroup);
      return list.map(w => w.id);
    }
    return store.state.customWords.map(w => w.id);
  },
  getPoolForWord(w) {
    if (w.id.startsWith('c:')) return data.cet6.words;
    if (w.id.startsWith('s:')) return data.spoken.words;
    return data.cet6.words;
  },
  getActiveDeckStats() {
    return store.getDeckStats(this.getActiveDeckWordIds());
  },
  buildQueueForActiveDeck(modeType = 'mixed', customSize = null) {
    const ids = this.getActiveDeckWordIds();
    const size = customSize ?? store.state.cfg.sessionSize ?? 10;
    const queue = buildSessionQueue(ids, store.state.cards, Date.now(), {
      sessionSize: size,
      maxNew: Math.min(size, Math.max(3, Math.round(size / 2))),
      mode: modeType
    });
    if (!queue.length && modeType === 'review') {
      return buildSessionQueue(ids, store.state.cards, Date.now(), { sessionSize: size, mode: 'mixed' });
    }
    return queue;
  },
  searchAllWords(q, limit = 30) {
    const low = q.toLowerCase();
    const out = [];
    for (const w of [...store.state.customWords, ...data.cet6.words, ...data.spoken.words]) {
      if (w.w.toLowerCase().includes(low) || (w.zh && w.zh.toLowerCase().includes(low))) {
        out.push(w);
        if (out.length >= limit) break;
      }
    }
    return out;
  },
  switchTab,
  toast,
  openModal,
  closeModal,
  isModalOpen: () => document.getElementById('modalBackdrop')?.classList.contains('open'),
  openWordLookupModal,
  openWordDetailModal,
  openGrammarModal,
  openSettingsModal,
  openSpeakLabWithWord: id => ctx.speak.openWithWord(id),
  openRoleplayWithWords: ids => ctx.speak.openRoleplayWithWords(ids)
};

ctx.study = createStudyController(ctx);
ctx.speak = createSpeakController(ctx);
ctx.radio = createRadioController(ctx);
ctx.library = createLibraryController(ctx);

/* ---------- Theme, Toast & Modal ---------- */

function applyTheme() {
  const th = store.state.cfg.theme || 'paper';
  document.documentElement.dataset.theme = th;
  const meta = document.getElementById('metaTheme');
  if (meta) meta.content = th === 'ink' ? '#13171C' : '#F5F0E6';
  const btn = document.getElementById('btnThemeToggle');
  if (btn) btn.textContent = th === 'ink' ? '晨纸' : '静夜';
}

let toastTimer = null;
function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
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

/* ---------- Tab Routing ---------- */

function switchTab(tab) {
  if (activeTab === 'radio' && tab !== 'radio') ctx.radio.stopRadio();
  activeTab = tab;
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById(`view-${tab}`)?.classList.add('active');
  document.querySelectorAll('[data-tab]').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  if (tab === 'today') renderTodayView();
  else if (tab === 'study') ctx.study.render();
  else if (tab === 'speak') ctx.speak.render();
  else if (tab === 'radio') ctx.radio.render();
  else if (tab === 'library') ctx.library.render();
}

/* ---------- View 1: Today Dashboard ---------- */

function renderTodayView() {
  const el = document.getElementById('view-today');
  if (!el || !data.cet6) return;

  const cfg = store.state.cfg;
  const cetIds = data.cet6.words.map(w => w.id);
  const countdown = store.getCet6Countdown(cetIds);
  const deckStats = ctx.getActiveDeckStats();
  const today = store.state.daily[todayKey()] || { reviews: 0, newLearned: 0, spoken: 0, outputs: 0 };
  const streak = store.getStreak();

  const deckName = cfg.deck === 'cet6'
    ? `六级核心语境${cfg.cetVol === 'all' ? '（全 7 册 · 2,100 词）' : ` · 第 ${Number(cfg.cetVol) + 1} 册`}`
    : cfg.deck === 'spoken'
    ? `地道生活口语${cfg.spokenGroup === 'all' ? '（12 场景 · 4,526 词）' : ` · ${cfg.spokenGroup}`}`
    : `个人生词本（${store.state.customWords.length} 词）`;

  el.innerHTML = `
    <div class="hero-card">
      <div class="countdown-strip">
        <div>
          距六级考试还有 <span class="countdown-days">${countdown.daysLeft}</span> 天 ·
          六级覆盖 <strong style="font-family:var(--font-mono)">${countdown.coveragePct}%</strong>
        </div>
        <button class="btn-ghost btn-sm" style="height:28px;padding:0 8px" id="btnEditExamDate">调整计划</button>
      </div>

      <div class="row-between" style="align-items:flex-start">
        <div>
          <div class="subtle">当前词库 · 连续坚持 ${streak} 天</div>
          <div style="font-size:19px;font-weight:700;margin-top:2px">${esc(deckName)}</div>
        </div>
        <button class="btn btn-secondary btn-sm" id="btnSwitchDeck">切换词库</button>
      </div>

      <div class="hero-stats">
        <div class="stat-box">
          <div class="stat-num" style="color:var(--accent)">${deckStats.dueCount}</div>
          <div class="stat-label">今日待复习</div>
        </div>
        <div class="stat-box">
          <div class="stat-num">${today.reviews}</div>
          <div class="stat-label">今日已刷词</div>
        </div>
        <div class="stat-box">
          <div class="stat-num" style="color:var(--ok)">${today.spoken + today.outputs}</div>
          <div class="stat-label">口语激活次</div>
        </div>
      </div>

      <button class="btn btn-primary btn-block" id="btnHeroStart" style="height:50px;font-size:16px">
        开始一组 ${cfg.sessionSize} 词微课（约 2 分钟）
      </button>

      <div class="row-between" style="margin-top:12px">
        <span class="subtle">FSRS-5 保留率 ${Math.round(cfg.retention * 100)}% · 7,247 真人语音就绪</span>
        <span class="subtle">${hasAiConfigured(cfg) ? 'AI 外教已连接' : '离线全功能可用'}</span>
      </div>
    </div>

    <div class="grid-2" style="margin-top:14px">
      <button class="quick-tile" id="tileReview">
        <span class="pill pill-accent">抗遗忘</span>
        <span class="quick-tile-title">极速清复习队列</span>
        <span class="quick-tile-sub">按 FSRS 危急度抢救 ${deckStats.dueCount} 个将忘词</span>
      </button>
      <button class="quick-tile" id="tileSpeakUpgrade">
        <span class="pill pill-ok">破哑巴英语</span>
        <span class="quick-tile-title">口语影子跟读</span>
        <span class="quick-tile-sub">连读标尺 + 逐词打分 + 听自己回放</span>
      </button>
      <button class="quick-tile" id="tilePlacement">
        <span class="pill pill-info">省下几十小时</span>
        <span class="quick-tile-title">30 秒六级摸底定级</span>
        <span class="quick-tile-sub">${store.state.placementDone ? '重新评估当前六级词量' : '跳过早已滚瓜烂熟的词'}</span>
      </button>
      <button class="quick-tile" id="tileLeech">
        <span class="pill pill-warn">错词诊所</span>
        <span class="quick-tile-title">顽固错词脱敏 (${deckStats.leechCount})</span>
        <span class="quick-tile-sub">专治背了 ≥3 次还是忘的吸血鬼词</span>
      </button>
    </div>

    <div class="card" style="margin-top:14px">
      <div class="card-head">
        <div class="card-title">比传统背词多走的 3 步闭环</div>
        <button class="btn-ghost btn-sm" id="btnOpenExtractQuick">去文章抽词 →</button>
      </div>
      <div class="grid-3" style="font-size:13px">
        <div class="detail-block" style="padding:11px">
          <strong>1. 四维反作弊</strong>
          <div class="subtle" style="margin-top:4px">完形/盲听/搭配/拼写自动轮换，彻底破除固定例句线索依赖</div>
        </div>
        <div class="detail-block" style="padding:11px">
          <strong>2. 听懂连读</strong>
          <div class="subtle" style="margin-top:4px">自动标出辅音+元音连读与弱读词，打通六级听力与口语节奏</div>
        </div>
        <div class="detail-block" style="padding:11px">
          <strong>3. 强制说出来</strong>
          <div class="subtle" style="margin-top:4px">每 10 词触发 30 秒微造句与 3 轮带词对话，把死词变活词</div>
        </div>
      </div>
    </div>
  `;

  el.querySelector('#btnHeroStart')?.addEventListener('click', () => ctx.study.startSession('mixed'));
  el.querySelector('#tileReview')?.addEventListener('click', () => ctx.study.startSession('review'));
  el.querySelector('#tileSpeakUpgrade')?.addEventListener('click', () => switchTab('speak'));
  el.querySelector('#tilePlacement')?.addEventListener('click', openPlacementModal);
  el.querySelector('#tileLeech')?.addEventListener('click', () => {
    if (deckStats.leechCount === 0) toast('目前还没有顽固错词，继续保持！');
    else ctx.study.startSession('leech');
  });
  el.querySelector('#btnSwitchDeck')?.addEventListener('click', openDeckSwitcherModal);
  el.querySelector('#btnEditExamDate')?.addEventListener('click', openSettingsModal);
  el.querySelector('#btnOpenExtractQuick')?.addEventListener('click', () => {
    switchTab('library');
    setTimeout(() => document.querySelector('#view-library [data-sub="extract"]')?.click(), 30);
  });
}

/* ---------- Modals: Deck Switcher, Placement Test, Lookup, Grammar, Settings ---------- */

function openDeckSwitcherModal() {
  const cfg = store.state.cfg;
  const html = `
    <div class="row-between" style="margin-bottom:14px">
      <div class="card-title">选择当前主攻词库</div>
      <button class="icon-btn" id="btnCloseDeck">关闭</button>
    </div>
    <div class="detail-grid">
      <div class="detail-block">
        <div class="row-between">
          <strong>六级核心语境词汇（2,100 词）</strong>
          <button class="btn btn-primary btn-sm" data-pick-deck="cet6">选为当前</button>
        </div>
        <div class="subtle" style="margin:6px 0">7 册 115 主题连贯故事 · 7,247 真人 MP3 语音 · 逐词语法解析</div>
        <select id="selModalCetVol" class="select" style="margin-top:6px">
          <option value="all" ${cfg.cetVol === 'all' ? 'selected' : ''}>全部 7 册（按核心高频顺序推进）</option>
          ${[0, 1, 2, 3, 4, 5, 6].map(v => `<option value="${v}" ${String(cfg.cetVol) === String(v) ? 'selected' : ''}>仅学第 ${v + 1} 册</option>`).join('')}
        </select>
      </div>

      <div class="detail-block">
        <div class="row-between">
          <strong>地道生活与实战口语（4,526 词）</strong>
          <button class="btn btn-primary btn-sm" data-pick-deck="spoken">选为当前</button>
        </div>
        <div class="subtle" style="margin:6px 0">12 大生活场景 77 细分类目 · 附带母语者真实说法提示</div>
        <select id="selModalSpGroup" class="select" style="margin-top:6px">
          <option value="all" ${cfg.spokenGroup === 'all' ? 'selected' : ''}>全部 12 场景</option>
          ${data.spoken.meta.groups.map(g => `<option value="${esc(g)}" ${cfg.spokenGroup === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}
        </select>
      </div>

      <div class="detail-block">
        <div class="row-between">
          <strong>个人生词本（${store.state.customWords.length} 词）</strong>
          <button class="btn btn-secondary btn-sm" data-pick-deck="custom" ${store.state.customWords.length ? '' : 'disabled'}>选为当前</button>
        </div>
        <div class="subtle" style="margin-top:4px">来自你的「文章一键抽词」或手动收藏</div>
      </div>
    </div>
  `;
  openModal(html, sh => {
    sh.querySelector('#btnCloseDeck')?.addEventListener('click', closeModal);
    sh.querySelectorAll('[data-pick-deck]').forEach(b => b.addEventListener('click', () => {
      const deck = b.dataset.pickDeck;
      const cetVol = sh.querySelector('#selModalCetVol')?.value || 'all';
      const spokenGroup = sh.querySelector('#selModalSpGroup')?.value || 'all';
      store.updateCfg({ deck, cetVol, spokenGroup });
      closeModal();
      toast('词库已切换');
      renderTodayView();
    }));
  });
}

function openPlacementModal() {
  // Sample 15 graded CET-6 words across all 7 volumes (roughly 2 per volume)
  const samples = [];
  for (let v = 0; v < 7; v++) {
    const volWords = data.cet6.words.filter(w => w.v === v);
    const pickCount = v < 1 ? 3 : 2;
    for (let k = 0; k < pickCount; k++) {
      const w = volWords[Math.floor(((k + 0.5) / pickCount) * volWords.length)];
      if (w) samples.push(w);
    }
  }
  const checked = new Set();

  function paint(sh) {
    sh.innerHTML = `
      <div class="row-between" style="margin-bottom:8px">
        <div class="card-title">30 秒六级词汇摸底定级</div>
        <button class="icon-btn" id="btnClosePlace">关闭</button>
      </div>
      <p class="subtle" style="margin:0 0 12px">
        勾选你<strong>不用看例句就能 1 秒说出意思</strong>的词，系统将估算你的当前六级覆盖率，并可一键跳过已熟词。
      </p>
      <div class="row-wrap" style="gap:8px;margin-bottom:16px">
        ${samples.map(w => `
          <button class="pill ${checked.has(w.id) ? 'pill-ok' : ''}" style="padding:8px 13px;font-size:14px" data-pl-id="${esc(w.id)}">
            ${checked.has(w.id) ? '✓' : '+'} ${esc(w.w)}
          </button>
        `).join('')}
      </div>
      <div class="row-between">
        <span class="subtle">已勾选 ${checked.size} / ${samples.length}</span>
        <button class="btn btn-primary" id="btnFinishPlace">生成定级结果</button>
      </div>
    `;
    sh.querySelector('#btnClosePlace')?.addEventListener('click', closeModal);
    sh.querySelectorAll('[data-pl-id]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.plId;
      if (checked.has(id)) checked.delete(id); else checked.add(id);
      paint(sh);
    }));
    sh.querySelector('#btnFinishPlace')?.addEventListener('click', () => {
      const ratio = checked.size / samples.length;
      const estCet = Math.round(ratio * 2100);
      const estTotal = Math.round(3200 + ratio * 3300);
      const advice = ratio >= 0.75
        ? '基础扎实！建议直接主攻 Vol.5–7 拔高词 + 每天 10 分钟口语影子跟读与 3 轮对话。'
        : ratio >= 0.4
        ? '处于六级冲刺关键期！建议每天 20–30 新词，重点用「语境完形」防熟词僻义。'
        : '建议从第 1 册高频核心词稳步推进，每天 2 组 10 词微课 + 通勤盲听电台。';

      sh.innerHTML = `
        <div class="card-title" style="margin-bottom:10px">摸底定级报告</div>
        <div class="grid-2" style="margin-bottom:12px">
          <div class="detail-block" style="text-align:center">
            <div class="stat-num" style="color:var(--accent)">~${estCet}</div>
            <div class="subtle">预估已识六级核心词 / 2,100</div>
          </div>
          <div class="detail-block" style="text-align:center">
            <div class="stat-num" style="color:var(--ok)">~${estTotal}</div>
            <div class="subtle">预估综合词汇量</div>
          </div>
        </div>
        <p style="font-size:14px">${advice}</p>
        <div class="row-wrap" style="margin-top:14px">
          <button class="btn btn-primary" id="btnApplyPlace">把勾选的 ${checked.size} 词标为已知并开始学词</button>
          <button class="btn btn-ghost" id="btnClosePlaceDone">仅保存报告</button>
        </div>
      `;
      store.state.placementDone = true;
      store.save();
      sh.querySelector('#btnClosePlaceDone')?.addEventListener('click', () => { closeModal(); renderTodayView(); });
      sh.querySelector('#btnApplyPlace')?.addEventListener('click', () => {
        for (const id of checked) store.markKnown(id);
        closeModal();
        toast(`已跳过 ${checked.size} 个熟练词，开始定制微课`);
        ctx.study.startSession('mixed');
      });
    });
  }

  openModal('', paint);
}

function openWordLookupModal(rawWord) {
  const clean = (rawWord || '').trim().toLowerCase().replace(/^[^a-z]+|[^a-z']+$/g, '');
  if (!clean) return;
  // Look up in CET-6 -> Spoken -> Basic DICT
  const cetHit = cetByWord.get(clean) || cetByWord.get(clean.replace(/(ed|ing|es|s)$/, ''));
  if (cetHit) return openWordDetailModal(cetHit);

  const spHit = spokenByWord.get(clean);
  if (spHit) return openWordDetailModal(spHit);

  const dEntry = data.grammar.dict[clean];
  const html = `
    <div class="row-between" style="margin-bottom:10px">
      <div class="word-head" style="font-size:26px;margin:0">${esc(dEntry ? dEntry[0] : clean)}</div>
      <div class="row">
        <button class="icon-btn" id="btnLkSpeak">🔊 发音</button>
        <button class="icon-btn" id="btnLkClose">关闭</button>
      </div>
    </div>
    ${dEntry
      ? `<div class="subtle" style="font-family:var(--font-mono)">${dEntry[1] ? '/' + esc(dEntry[1]) + '/' : ''} ${esc(dEntry[2] || '')}</div>
         <div style="margin-top:10px;font-size:17px;font-weight:600">${esc(dEntry[3] || '')}</div>`
      : `<div class="subtle">本地基础词典未收录该变形词，可直接加入个人生词本。</div>`
    }
    <div style="margin-top:14px">
      <button class="btn btn-secondary btn-sm" id="btnLkAddCustom">+ 加入个人生词本</button>
    </div>
  `;
  openModal(html, sh => {
    sh.querySelector('#btnLkClose')?.addEventListener('click', closeModal);
    sh.querySelector('#btnLkSpeak')?.addEventListener('click', () => audio.playWord(dEntry ? dEntry[0] : clean));
    sh.querySelector('#btnLkAddCustom')?.addEventListener('click', () => {
      const head = dEntry ? dEntry[0] : clean;
      store.addCustomWord({
        id: `u:${head}`,
        w: head,
        ipa: dEntry?.[1] || '',
        pos: dEntry?.[2] || 'other',
        zh: dEntry?.[3] || '自定义生词',
        full: dEntry ? `${dEntry[2] || ''} ${dEntry[3] || ''}`.trim() : '自定义生词'
      });
      toast(`已加入生词本：${head}`);
      closeModal();
    });
  });
}

function openWordDetailModal(w) {
  const html = `
    <div class="row-between" style="margin-bottom:8px">
      <div>
        <div class="word-head" style="font-size:28px;margin:0">${esc(w.w)}</div>
        <div class="subtle" style="font-family:var(--font-mono)">${w.ipa ? '/' + esc(w.ipa) + '/' : ''} ${esc(w.pos || '')}</div>
      </div>
      <div class="row">
        <button class="icon-btn" id="btnWdPlay">🔊</button>
        <button class="icon-btn" id="btnWdClose">关闭</button>
      </div>
    </div>
    <div style="font-size:17px;font-weight:650;margin-top:8px">${esc(w.full || w.zh)}</div>
    ${w.col ? `<div class="detail-block" style="margin-top:12px"><div class="detail-label">高频搭配</div><div><strong>${esc(w.col)}</strong> — ${esc(w.colZh || '')}</div></div>` : ''}
    ${w.etym || w.tip ? `<div class="detail-block" style="margin-top:10px"><div class="detail-label">${w.etym ? '词根助记' : '地道提示'}</div><div>${esc(w.etym || w.tip)}</div></div>` : ''}
    ${w.sen ? `
      <div class="sentence-box" style="margin-top:10px">
        <div class="row-between" style="margin-bottom:4px">
          <span class="subtle">原声语境</span>
          <button class="btn-ghost btn-sm" id="btnWdSent">🔊 听原句</button>
        </div>
        <div class="sentence-en" style="font-size:17px">${renderConnectedSentenceHtml(w.sen, w.sf || w.w, store.state.cfg.showLens)}</div>
        <div class="sentence-zh">${esc(w.szh || '')}</div>
      </div>
    ` : ''}
    <div class="row-wrap" style="margin-top:14px">
      <button class="btn btn-primary btn-sm" id="btnWdStudy">立即加入学词</button>
      <button class="btn btn-secondary btn-sm" id="btnWdSpeakLab">去跟读打分</button>
    </div>
  `;
  openModal(html, sh => {
    sh.querySelector('#btnWdClose')?.addEventListener('click', closeModal);
    sh.querySelector('#btnWdPlay')?.addEventListener('click', () => audio.playWord(w));
    sh.querySelector('#btnWdSent')?.addEventListener('click', () => audio.playSentence(w));
    sh.querySelector('#btnWdStudy')?.addEventListener('click', () => { closeModal(); ctx.study.startSession('mixed', [w.id]); });
    sh.querySelector('#btnWdSpeakLab')?.addEventListener('click', () => { closeModal(); ctx.speak.openWithWord(w.id); });
  });
}

function openGrammarModal(gramTuple) {
  const [, surface, lemma, title, note, code] = gramTuple;
  const card = data.grammar.gram[code];
  const html = `
    <div class="row-between" style="margin-bottom:10px">
      <div>
        <span class="pill pill-info">${esc(code || '语法')}</span>
        <div class="card-title" style="margin-top:6px">${esc(title || card?.t || '词形与语法解析')}</div>
      </div>
      <button class="icon-btn" id="btnGrClose">关闭</button>
    </div>
    <div class="detail-block">
      <div class="detail-label">本句精准拆解（${esc(lemma)} → ${esc(surface)}）</div>
      <div>${esc(note)}</div>
    </div>
    ${card ? `
      <div class="detail-block" style="margin-top:10px">
        <div class="detail-label">核心规则</div>
        <div>${esc(card.rule)}</div>
        ${card.trap ? `<div style="margin-top:8px;color:var(--bad);font-size:13.5px"><strong>常见雷区：</strong>${esc(card.trap)}</div>` : ''}
      </div>
    ` : ''}
  `;
  openModal(html, sh => {
    sh.querySelector('#btnGrClose')?.addEventListener('click', closeModal);
  });
}

function openQuickSearchModal() {
  const html = `
    <div class="row-between" style="margin-bottom:10px">
      <div class="card-title">全库极速查词（6,626 词 + 基础词典）</div>
      <button class="icon-btn" id="btnQsClose">关闭</button>
    </div>
    <input id="inpQs" class="input" placeholder="输入英文单词或中文关键词…" autofocus>
    <div id="qsResults" style="margin-top:10px"></div>
  `;
  openModal(html, sh => {
    sh.querySelector('#btnQsClose')?.addEventListener('click', closeModal);
    const inp = sh.querySelector('#inpQs');
    const out = sh.querySelector('#qsResults');
    const paintRes = () => {
      const q = inp.value.trim();
      if (!q) { out.innerHTML = '<div class="subtle">支持按英文前缀、词根或中文意思搜索。</div>'; return; }
      const hits = ctx.searchAllWords(q, 12);
      out.innerHTML = hits.length
        ? hits.map(w => `
            <div class="word-row" style="cursor:pointer" data-qs-id="${esc(w.id)}">
              <div>
                <strong style="font-family:var(--font-serif);font-size:16px">${esc(w.w)}</strong>
                <span class="subtle" style="margin-left:6px">${esc(w.full || w.zh)}</span>
              </div>
              <span class="pill">${w.id.startsWith('c:') ? '六级' : '口语'}</span>
            </div>
          `).join('')
        : '<div class="subtle">未找到匹配词条</div>';
      out.querySelectorAll('[data-qs-id]').forEach(row => row.addEventListener('click', () => {
        const w = ctx.getWordById(row.dataset.qsId);
        if (w) openWordDetailModal(w);
      }));
    };
    inp.addEventListener('input', paintRes);
    paintRes();
    setTimeout(() => inp.focus(), 40);
  });
}

function openSettingsModal() {
  const cfg = store.state.cfg;
  const prov = AI_PROVIDERS[cfg.aiProvider] || AI_PROVIDERS.qwen;
  const html = `
    <div class="row-between" style="margin-bottom:12px">
      <div class="card-title">偏好设置、AI 外教与数据备份</div>
      <button class="icon-btn" id="btnSetClose">关闭</button>
    </div>

    <div class="setting-row">
      <span>六级考试日期</span>
      <input type="date" id="setExamDate" class="input" style="width:auto" value="${esc(cfg.examDate)}">
    </div>
    <div class="setting-row">
      <span>每组微课词数</span>
      <select id="setSessionSize" class="select" style="width:auto">
        ${[8, 10, 15, 20].map(n => `<option value="${n}" ${cfg.sessionSize === n ? 'selected' : ''}>${n} 词 / 组</option>`).join('')}
      </select>
    </div>
    <div class="setting-row">
      <span>FSRS-5 目标记忆保留率</span>
      <select id="setRetention" class="select" style="width:auto">
        ${[0.85, 0.90, 0.93, 0.95].map(r => `<option value="${r}" ${Math.abs(cfg.retention - r) < 0.005 ? 'selected' : ''}>${Math.round(r * 100)}%${r === 0.9 ? '（推荐）' : ''}</option>`).join('')}
      </select>
    </div>
    <div class="setting-row">
      <span>默认发音口音</span>
      <select id="setAccent" class="select" style="width:auto">
        <option value="us" ${cfg.accent === 'us' ? 'selected' : ''}>美式发音（含六级真人库）</option>
        <option value="uk" ${cfg.accent === 'uk' ? 'selected' : ''}>英式发音</option>
      </select>
    </div>
    <div class="setting-row">
      <span>自动连读/弱读标尺</span>
      <input type="checkbox" id="setLens" ${cfg.showLens ? 'checked' : ''}>
    </div>

    <div class="detail-block" style="margin-top:14px">
      <div class="detail-label">可选 · 连接 AI 外教（解锁动态新例句 & 口语地道升级）</div>
      <div class="subtle" style="margin-bottom:8px">密钥仅保存在你当前浏览器的本地存储中，绝不上传至任何第三方服务器。不填也能离线使用全部核心背词与跟读功能。</div>
      <select id="setAiProv" class="select" style="margin-bottom:8px">
        ${Object.entries(AI_PROVIDERS).map(([k, p]) => `<option value="${k}" ${cfg.aiProvider === k ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select>
      <input id="setAiKey" type="password" class="input" placeholder="粘贴你的 API Key（${esc(prov.hint)}）" value="${esc(cfg.aiKeys[cfg.aiProvider] || '')}" autocomplete="off">
      <div id="customAiBox" style="margin-top:8px;display:${cfg.aiProvider === 'custom' ? 'grid' : 'none'};gap:8px">
        <input id="setAiBase" class="input" placeholder="Base URL（例如 https://api.example.com/v1）" value="${esc(cfg.aiBase || '')}">
        <input id="setAiModel" class="input" placeholder="模型名（例如 qwen-plus / gpt-4.1-mini）" value="${esc(cfg.aiModel || '')}">
      </div>
    </div>

    <div class="detail-block" style="margin-top:14px">
      <div class="detail-label">数据主权 · 学习进度备份与恢复</div>
      <div class="row-wrap" style="margin-top:8px">
        <button class="btn btn-secondary btn-sm" id="btnExportJson">导出 JSON 备份</button>
        <label class="btn btn-secondary btn-sm" style="cursor:pointer">
          导入备份恢复
          <input type="file" id="inpImportJson" accept=".json,application/json" style="display:none">
        </label>
      </div>
    </div>

    <button class="btn btn-primary btn-block" id="btnSaveSettings" style="margin-top:16px">保存设置</button>
  `;

  openModal(html, sh => {
    sh.querySelector('#btnSetClose')?.addEventListener('click', closeModal);
    const provSel = sh.querySelector('#setAiProv');
    const keyInp = sh.querySelector('#setAiKey');
    const customBox = sh.querySelector('#customAiBox');
    provSel?.addEventListener('change', () => {
      const p = provSel.value;
      keyInp.value = store.state.cfg.aiKeys[p] || '';
      customBox.style.display = p === 'custom' ? 'grid' : 'none';
    });

    sh.querySelector('#btnSaveSettings')?.addEventListener('click', () => {
      const aiProvider = provSel.value;
      store.updateCfg({
        examDate: sh.querySelector('#setExamDate').value || cfg.examDate,
        sessionSize: Number(sh.querySelector('#setSessionSize').value) || 10,
        retention: Number(sh.querySelector('#setRetention').value) || 0.9,
        accent: sh.querySelector('#setAccent').value || 'us',
        showLens: sh.querySelector('#setLens').checked,
        aiProvider,
        aiBase: sh.querySelector('#setAiBase')?.value.trim() || '',
        aiModel: sh.querySelector('#setAiModel')?.value.trim() || ''
      });
      store.setAiKey(aiProvider, keyInp.value);
      closeModal();
      toast('设置已保存');
      switchTab(activeTab);
    });

    sh.querySelector('#btnExportJson')?.addEventListener('click', () => {
      const blob = new Blob([store.exportJSON()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lexis-backup-${todayKey()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast('学习档案已导出（不含 API 密钥）');
    });

    sh.querySelector('#inpImportJson')?.addEventListener('change', async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const text = await f.text();
        store.importJSON(text);
        toast('备份已成功恢复！');
        closeModal();
        switchTab(activeTab);
      } catch (err) {
        toast('导入失败：' + err.message);
      }
    });
  });
}

/* ---------- Bootstrapping ---------- */

async function boot() {
  applyTheme();

  // Global navigation & topbar buttons
  document.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.getElementById('btnThemeToggle')?.addEventListener('click', () => {
    store.updateCfg({ theme: store.state.cfg.theme === 'ink' ? 'paper' : 'ink' });
    applyTheme();
  });
  document.getElementById('btnQuickSearch')?.addEventListener('click', openQuickSearchModal);
  document.getElementById('btnOpenSettings')?.addEventListener('click', openSettingsModal);
  document.getElementById('modalBackdrop')?.addEventListener('click', e => {
    if (e.target.id === 'modalBackdrop') closeModal();
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && ctx.isModalOpen()) return closeModal();
    ctx.study.handleKeyDown(e);
  });

  // Load corpora in parallel
  try {
    const [cetRes, spRes, grRes] = await Promise.all([
      fetch('./data/cet6.json').then(r => r.json()),
      fetch('./data/spoken.json').then(r => r.json()),
      fetch('./data/grammar.json').then(r => r.json())
    ]);

    data.cet6 = cetRes;
    data.spoken = spRes;
    data.grammar = grRes;
    ctx.lookupMaps.dictMap = grRes.dict || {};

    // Hydrate CET-6 words with their chapter sentence & grammar annotations
    for (const w of data.cet6.words) {
      const ch = data.cet6.chapters[w.ci];
      if (ch) {
        w.t = ch.t;
        w.te = ch.e;
        const sObj = ch.s[w.si];
        if (sObj) {
          w.sen = sObj.en;
          w.szh = sObj.zh;
          w.gram = sObj.g || [];
        }
      }
      wordById.set(w.id, w);
      cetByWord.set(w.w.toLowerCase(), w);
    }

    for (const w of data.spoken.words) {
      wordById.set(w.id, w);
      const low = w.w.toLowerCase();
      if (!spokenByWord.has(low)) spokenByWord.set(low, w);
    }

    document.getElementById('bootLoader')?.remove();
    switchTab('today');

    // Register Service Worker for offline PWA support
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  } catch (err) {
    const loader = document.getElementById('bootLoader');
    if (loader) {
      loader.innerHTML = `<div class="card-title" style="color:var(--bad)">词库装载失败</div><div class="subtle" style="margin-top:8px">${esc(err.message)}</div>`;
    }
  }
}

boot();
