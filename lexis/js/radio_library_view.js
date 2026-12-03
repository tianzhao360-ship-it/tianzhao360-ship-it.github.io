/**
 * Commute Blind-Listening Radio (view-radio)
 * & Library / Article Extractor / Grammar Traps / Analytics Dashboard (view-library)
 */

import { isLeech, masteryStage } from './fsrs.js';
import { extractWordsFromText, stripBrackets } from './linguistics.js';
import { renderConnectedSentenceHtml } from './study_view.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const SAMPLE_CET6_PASSAGE = `When Li Ming enrolled in university, he realized that sustainable innovation requires both theoretical rigor and empirical validation. Although severe financial constraints initially delayed the prototype, a collaborative scholarship enabled the team to overcome critical obstacles and accelerate their research significantly.`;

/* ==========================================================================
   1. Commute Blind-Listening Radio Controller
   ========================================================================== */

export function createRadioController(ctx) {
  const st = {
    source: 'today', // 'today' | 'leech' | 'vol0' | 'vol1' | 'spoken'
    rhythm: 'word_sent_zh', // 'word_sent_zh' | 'en_only' | 'slow_double'
    sleepMins: 0,
    sleepDeadline: 0,
    playing: false,
    queue: [],
    idx: 0,
    runToken: 0,
    phaseLabel: '准备就绪'
  };

  function buildPlaylist() {
    let list = [];
    if (st.source === 'today') {
      const ids = ctx.buildQueueForActiveDeck('mixed', 25);
      list = ids.map(id => ctx.getWordById(id)).filter(Boolean);
    } else if (st.source === 'leech') {
      list = Object.values(ctx.store.state.cards)
        .filter(isLeech)
        .map(c => ctx.getWordById(c.id))
        .filter(Boolean);
    } else if (st.source === 'vol0') {
      list = ctx.data.cet6.words.filter(w => w.v === 0).slice(0, 60);
    } else if (st.source === 'vol1') {
      list = ctx.data.cet6.words.filter(w => w.v === 1).slice(0, 60);
    } else if (st.source === 'spoken') {
      list = ctx.data.spoken.words.slice(0, 60);
    }
    if (!list.length) list = ctx.data.cet6.words.slice(0, 30);
    st.queue = list;
    if (st.idx >= st.queue.length) st.idx = 0;
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function stopRadio() {
    st.playing = false;
    st.runToken++;
    st.phaseLabel = '已暂停';
    ctx.audio.stop();
    render();
  }

  async function runLoop(token) {
    while (st.playing && token === st.runToken) {
      if (st.sleepDeadline && Date.now() >= st.sleepDeadline) {
        st.sleepDeadline = 0;
        st.sleepMins = 0;
        ctx.toast('定时已到，盲听电台已自动停止');
        stopRadio();
        return;
      }

      const w = st.queue[st.idx];
      if (!w) break;

      const rate = st.rhythm === 'slow_double' ? 0.78 : (ctx.store.state.cfg.rate || 1.0);
      st.phaseLabel = '正在播报单词…';
      render();
      await ctx.audio.playWord(w, { rate });
      if (!st.playing || token !== st.runToken) return;
      await sleep(480);

      if (w.sen) {
        st.phaseLabel = '正在播报原声语境句…';
        render();
        await ctx.audio.playSentence(w, '', { rate });
        if (!st.playing || token !== st.runToken) return;
        await sleep(500);
        if (st.rhythm === 'slow_double') {
          st.phaseLabel = '慢速二遍精听…';
          render();
          await ctx.audio.playSentence(w, '', { rate: 0.75 });
          if (!st.playing || token !== st.runToken) return;
          await sleep(450);
        }
      } else if (w.col) {
        await ctx.audio.playCollocation(w, { rate });
        if (!st.playing || token !== st.runToken) return;
        await sleep(450);
      }

      if (st.rhythm === 'word_sent_zh') {
        st.phaseLabel = '播报中文释义…';
        render();
        await ctx.audio.speakChinese(`${w.zh}${w.szh ? '。' + w.szh : ''}`);
        if (!st.playing || token !== st.runToken) return;
        await sleep(600);
      }

      st.idx = (st.idx + 1) % st.queue.length;
    }
  }

  function togglePlay() {
    if (st.playing) {
      stopRadio();
      return;
    }
    if (!st.queue.length) buildPlaylist();
    st.playing = true;
    st.runToken++;
    if (st.sleepMins > 0) st.sleepDeadline = Date.now() + st.sleepMins * 60000;
    runLoop(st.runToken);
    render();
  }

  function step(delta) {
    if (!st.queue.length) buildPlaylist();
    st.idx = (st.idx + delta + st.queue.length) % st.queue.length;
    if (st.playing) {
      st.runToken++;
      ctx.audio.stop();
      runLoop(st.runToken);
    }
    render();
  }

  function render() {
    const el = document.getElementById('view-radio');
    if (!el) return;
    if (!st.queue.length) buildPlaylist();
    const w = st.queue[st.idx] || ctx.data.cet6.words[0];
    const rate = ctx.store.state.cfg.rate || 1.0;

    el.innerHTML = `
      <div class="radio-stage">
        <div class="row-between" style="margin-bottom:14px">
          <span class="pill ${st.playing ? 'pill-ok' : ''}">${st.playing ? '● 播放中' : '通勤盲听电台'}</span>
          <span class="subtle" style="font-family:var(--font-mono)">${st.idx + 1} / ${st.queue.length}</span>
        </div>

        <div class="subtle" style="margin-bottom:6px">${esc(st.phaseLabel)}</div>
        <div class="word-head" style="margin:6px 0">${esc(w.w)}</div>
        ${w.ipa ? `<div class="subtle" style="font-family:var(--font-mono)">/${esc(w.ipa)}/</div>` : ''}
        <div style="margin-top:8px;font-size:16.5px;font-weight:600">${esc(w.full || w.zh)}</div>

        ${w.sen ? `
          <div class="sentence-box" style="text-align:left;margin-top:16px">
            <div class="sentence-en" style="font-size:17.5px">
              ${renderConnectedSentenceHtml(w.sen, w.sf || w.w, ctx.store.state.cfg.showLens)}
            </div>
            <div class="sentence-zh">${esc(w.szh || '')}</div>
          </div>
        ` : w.tip ? `<div class="subtle" style="margin-top:10px">${esc(w.tip)}</div>` : ''}

        <div class="radio-controls">
          <button class="radio-sub-btn" id="btnRadioPrev" title="上一词">⏮</button>
          <button class="radio-play-btn" id="btnRadioPlay" title="${st.playing ? '暂停' : '开始播放'}">
            ${st.playing
              ? '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
              : '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>'
            }
          </button>
          <button class="radio-sub-btn" id="btnRadioNext" title="下一词">⏭</button>
        </div>
      </div>

      <div class="card" style="margin-top:14px">
        <div class="card-title" style="margin-bottom:10px">播放源与节奏</div>
        <div class="setting-row">
          <span>播放队列</span>
          <select id="selRadioSource" class="select" style="width:auto">
            <option value="today" ${st.source === 'today' ? 'selected' : ''}>今日学习与待复习</option>
            <option value="leech" ${st.source === 'leech' ? 'selected' : ''}>顽固错词诊所</option>
            <option value="vol0" ${st.source === 'vol0' ? 'selected' : ''}>六级核心 · 第 1 册</option>
            <option value="vol1" ${st.source === 'vol1' ? 'selected' : ''}>六级核心 · 第 2 册</option>
            <option value="spoken" ${st.source === 'spoken' ? 'selected' : ''}>生活高频口语</option>
          </select>
        </div>
        <div class="setting-row">
          <span>播报节奏</span>
          <select id="selRadioRhythm" class="select" style="width:auto">
            <option value="word_sent_zh" ${st.rhythm === 'word_sent_zh' ? 'selected' : ''}>单词 → 例句 → 中文</option>
            <option value="en_only" ${st.rhythm === 'en_only' ? 'selected' : ''}>纯英文盲听浸泡</option>
            <option value="slow_double" ${st.rhythm === 'slow_double' ? 'selected' : ''}>0.75x 慢速双遍精听</option>
          </select>
        </div>
        <div class="setting-row">
          <span>语速</span>
          <div class="seg">
            ${[0.75, 1.0, 1.25].map(r => `<button class="seg-btn ${Math.abs(rate - r) < 0.05 ? 'active' : ''}" data-rate="${r}">${r}x</button>`).join('')}
          </div>
        </div>
        <div class="setting-row">
          <span>睡眠定时</span>
          <div class="seg">
            ${[0, 10, 20, 30].map(m => `<button class="seg-btn ${st.sleepMins === m ? 'active' : ''}" data-sleep="${m}">${m === 0 ? '关闭' : m + '分'}</button>`).join('')}
          </div>
        </div>
      </div>
    `;

    el.querySelector('#btnRadioPlay')?.addEventListener('click', togglePlay);
    el.querySelector('#btnRadioPrev')?.addEventListener('click', () => step(-1));
    el.querySelector('#btnRadioNext')?.addEventListener('click', () => step(1));
    el.querySelector('#selRadioSource')?.addEventListener('change', e => {
      st.source = e.target.value;
      st.idx = 0;
      buildPlaylist();
      if (st.playing) { st.runToken++; ctx.audio.stop(); runLoop(st.runToken); }
      render();
    });
    el.querySelector('#selRadioRhythm')?.addEventListener('change', e => {
      st.rhythm = e.target.value;
      render();
    });
    el.querySelectorAll('[data-rate]').forEach(b => {
      b.addEventListener('click', () => {
        ctx.store.updateCfg({ rate: Number(b.dataset.rate) });
        render();
      });
    });
    el.querySelectorAll('[data-sleep]').forEach(b => {
      b.addEventListener('click', () => {
        st.sleepMins = Number(b.dataset.sleep);
        st.sleepDeadline = st.sleepMins > 0 && st.playing ? Date.now() + st.sleepMins * 60000 : 0;
        render();
      });
    });
  }

  return { render, stopRadio };
}

/* ==========================================================================
   2. Library, Story Reader, Article Extractor, Grammar & Analytics Controller
   ========================================================================== */

export function createLibraryController(ctx) {
  const st = {
    sub: 'stats', // 'stats' | 'browse' | 'extract' | 'grammar'
    browseBook: 'cet6', // 'cet6' | 'spoken' | 'custom'
    selectedVol: 0,
    selectedSpokenGroup: '吃喝',
    searchQuery: '',
    extractInput: '',
    extracted: [],
    gramQuery: ''
  };

  function render() {
    const el = document.getElementById('view-library');
    if (!el) return;

    el.innerHTML = `
      <div class="row-between" style="margin-bottom:14px">
        <div class="seg">
          <button class="seg-btn ${st.sub === 'stats' ? 'active' : ''}" data-sub="stats">复盘数据</button>
          <button class="seg-btn ${st.sub === 'browse' ? 'active' : ''}" data-sub="browse">词库故事</button>
          <button class="seg-btn ${st.sub === 'extract' ? 'active' : ''}" data-sub="extract">文章抽词</button>
          <button class="seg-btn ${st.sub === 'grammar' ? 'active' : ''}" data-sub="grammar">语法避坑</button>
        </div>
      </div>
      <div id="libSubBody"></div>
    `;

    el.querySelectorAll('.seg-btn[data-sub]').forEach(b => {
      b.addEventListener('click', () => { st.sub = b.dataset.sub; render(); });
    });

    const body = el.querySelector('#libSubBody');
    if (st.sub === 'stats') renderStats(body);
    else if (st.sub === 'browse') renderBrowse(body);
    else if (st.sub === 'extract') renderExtract(body);
    else renderGrammar(body);
  }

  function renderStats(body) {
    const cetIds = ctx.data.cet6.words.map(w => w.id);
    const spIds = ctx.data.spoken.words.map(w => w.id);
    const cetStats = ctx.store.getDeckStats(cetIds);
    const spStats = ctx.store.getDeckStats(spIds);
    const countdown = ctx.store.getCet6Countdown(cetIds);
    const streak = ctx.store.getStreak();
    const heatmap = ctx.store.getHeatmap(56);
    const forecast = ctx.store.getForecast7Days();
    const maxF = Math.max(5, ...forecast);
    const dayLabels = ['今', '明', '+2', '+3', '+4', '+5', '+6'];

    const pctA = (cetStats.stageActive / Math.max(1, cetStats.total)) * 100;
    const pctP = (cetStats.stagePassive / Math.max(1, cetStats.total)) * 100;
    const pctL = (cetStats.stageLearn / Math.max(1, cetStats.total)) * 100;

    body.innerHTML = `
      <div class="card">
        <div class="card-head">
          <div class="card-title">六级词汇转化漏斗（从认识 → 脱口而出）</div>
          <span class="pill pill-accent">已覆盖 ${countdown.coveragePct}%</span>
        </div>
        <div class="funnel-bar">
          <div class="f-active" style="width:${pctA.toFixed(1)}%" title="主动说得出"></div>
          <div class="f-passive" style="width:${pctP.toFixed(1)}%" title="被动认识"></div>
          <div class="f-learn" style="width:${pctL.toFixed(1)}%" title="巩固中"></div>
        </div>
        <div class="grid-4" style="margin-top:10px;text-align:center">
          <div><div style="font-family:var(--font-mono);font-weight:700;color:var(--ok)">${cetStats.stageActive}</div><div class="subtle">主动会说</div></div>
          <div><div style="font-family:var(--font-mono);font-weight:700;color:var(--info)">${cetStats.stagePassive}</div><div class="subtle">已记住</div></div>
          <div><div style="font-family:var(--font-mono);font-weight:700;color:var(--warn)">${cetStats.stageLearn}</div><div class="subtle">学习中</div></div>
          <div><div style="font-family:var(--font-mono);font-weight:700">${cetStats.stageNew}</div><div class="subtle">待解锁</div></div>
        </div>
        <div class="subtle" style="margin-top:12px">
          距离目标考试还有 <strong>${countdown.daysLeft} 天</strong> · 按当前节奏约需 ${countdown.estDaysAtCurrentPace} 天刷完；建议每日新词 <strong>${countdown.recommendedDaily}</strong> 词。生活口语词库已掌握 ${spStats.mastered}/${spStats.total} 词。
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="card-title">未来 7 天 FSRS-5 复习负荷预测</div>
          <span class="subtle">目标留存率 ${Math.round(ctx.store.state.cfg.retention * 100)}%</span>
        </div>
        <div class="bar-chart">
          ${forecast.map((v, i) => `
            <div class="bar-col">
              <div class="bar-val">${v}</div>
              <div class="bar-fill" style="height:${Math.max(5, Math.round((v / maxF) * 70))}px"></div>
              <div class="bar-lbl">${dayLabels[i]}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="card-title">近 8 周学习热力图</div>
          <span class="pill pill-ok">连续学习 ${streak} 天</span>
        </div>
        <div class="heatmap">
          ${heatmap.map(c => `<div class="hm-cell ${c.level ? 'l' + c.level : ''}" title="${c.key}：学习量 ${c.total}"></div>`).join('')}
        </div>
      </div>
    `;
  }

  function renderBrowse(body) {
    const q = st.searchQuery.trim().toLowerCase();
    let contentHtml = '';

    if (q) {
      const hits = ctx.searchAllWords(q, 40);
      contentHtml = `
        <div class="card">
          <div class="card-title" style="margin-bottom:8px">全库搜索结果（${hits.length} 条）</div>
          ${hits.length ? hits.map(w => renderWordListRow(w)).join('') : '<div class="subtle">没有找到匹配的单词或释义</div>'}
        </div>
      `;
    } else if (st.browseBook === 'cet6') {
      const chs = ctx.data.cet6.chapters.filter(ch => ch.v === st.selectedVol);
      contentHtml = `
        <div class="row-wrap" style="margin-bottom:12px">
          ${[0, 1, 2, 3, 4, 5, 6].map(v => `
            <button class="pill ${st.selectedVol === v ? 'pill-accent' : ''}" data-vol="${v}">第 ${v + 1} 册</button>
          `).join('')}
        </div>
        <div class="card">
          <div class="card-title" style="margin-bottom:6px">第 ${st.selectedVol + 1} 册主题故事（点击进入整章语境阅读或专项开背）</div>
          ${chs.map(ch => `
            <div class="word-row">
              <div>
                <div style="font-weight:650">${esc(ch.t)} <span class="subtle">${esc(ch.e)}</span></div>
                <div class="subtle">${ch.n} 个六级核心词 · ${ch.s.length} 句连贯语境</div>
              </div>
              <div class="row">
                <button class="btn btn-secondary btn-sm" data-read-ch="${ch.id}">读故事</button>
                <button class="btn btn-primary btn-sm" data-study-ch="${ch.id}">背本章</button>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    } else if (st.browseBook === 'spoken') {
      const groups = ctx.data.spoken.meta.groups;
      const list = ctx.data.spoken.words.filter(w => w.g === st.selectedSpokenGroup).slice(0, 60);
      contentHtml = `
        <div class="row-wrap" style="margin-bottom:12px">
          ${groups.map(g => `<button class="pill ${st.selectedSpokenGroup === g ? 'pill-accent' : ''}" data-spg="${esc(g)}">${esc(g)}</button>`).join('')}
        </div>
        <div class="card">
          <div class="row-between" style="margin-bottom:8px">
            <div class="card-title">${esc(st.selectedSpokenGroup)} · 高频地道表达（展示前 60 条）</div>
            <button class="btn btn-primary btn-sm" id="btnStudySpGroup">专练本场景</button>
          </div>
          ${list.map(w => renderWordListRow(w)).join('')}
        </div>
      `;
    } else {
      const custom = ctx.store.state.customWords;
      contentHtml = `
        <div class="card">
          <div class="row-between" style="margin-bottom:10px">
            <div class="card-title">个人生词本（${custom.length} 词）</div>
            ${custom.length ? `<button class="btn btn-primary btn-sm" id="btnStudyCustom">复习生词本</button>` : ''}
          </div>
          ${custom.length
            ? custom.map(w => renderWordListRow(w, true)).join('')
            : '<div class="subtle">还没有自建生词。去「文章抽词」贴一段六级阅读或论文摘要，即可一键抽词入库。</div>'
          }
        </div>
      `;
    }

    body.innerHTML = `
      <div class="row" style="margin-bottom:12px">
        <input id="inpLibSearch" class="input" placeholder="在 6,626 词库中按英文或中文即时搜索…" value="${esc(st.searchQuery)}">
      </div>
      <div class="row-wrap" style="margin-bottom:12px">
        <button class="pill ${st.browseBook === 'cet6' ? 'pill-accent' : ''}" data-bk="cet6">六级核心 2,100</button>
        <button class="pill ${st.browseBook === 'spoken' ? 'pill-accent' : ''}" data-bk="spoken">生活口语 4,526</button>
        <button class="pill ${st.browseBook === 'custom' ? 'pill-accent' : ''}" data-bk="custom">我的生词本 (${ctx.store.state.customWords.length})</button>
      </div>
      ${contentHtml}
    `;

    body.querySelector('#inpLibSearch')?.addEventListener('input', e => {
      st.searchQuery = e.target.value;
      render();
      const inp = body.querySelector('#inpLibSearch');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });
    body.querySelectorAll('[data-bk]').forEach(b => b.addEventListener('click', () => { st.browseBook = b.dataset.bk; st.searchQuery = ''; render(); }));
    body.querySelectorAll('[data-vol]').forEach(b => b.addEventListener('click', () => { st.selectedVol = Number(b.dataset.vol); render(); }));
    body.querySelectorAll('[data-spg]').forEach(b => b.addEventListener('click', () => { st.selectedSpokenGroup = b.dataset.spg; render(); }));

    body.querySelectorAll('[data-read-ch]').forEach(b => b.addEventListener('click', () => openChapterReader(b.dataset.readCh)));
    body.querySelectorAll('[data-study-ch]').forEach(b => b.addEventListener('click', () => {
      const [v, c] = b.dataset.studyCh.split('-').map(Number);
      const ids = ctx.data.cet6.words.filter(w => w.v === v && w.c === c).map(w => w.id);
      ctx.study.startSession('mixed', ids);
    }));
    body.querySelector('#btnStudySpGroup')?.addEventListener('click', () => {
      const ids = ctx.data.spoken.words.filter(w => w.g === st.selectedSpokenGroup).slice(0, 12).map(w => w.id);
      ctx.study.startSession('mixed', ids);
    });
    body.querySelector('#btnStudyCustom')?.addEventListener('click', () => {
      ctx.study.startSession('mixed', ctx.store.state.customWords.map(w => w.id));
    });

    bindWordListActions(body);
  }

  function renderWordListRow(w, allowDelete = false) {
    const c = ctx.store.state.cards[w.id];
    const stg = masteryStage(c);
    const badge = stg === 'active' ? '<span class="pill pill-ok">会说</span>'
      : stg === 'passive' ? '<span class="pill pill-info">已记</span>'
      : stg === 'learning' ? '<span class="pill pill-warn">在学</span>' : '';
    return `
      <div class="word-row">
        <div style="min-width:0">
          <div class="row-wrap" style="gap:6px">
            <strong style="font-family:var(--font-serif);font-size:16.5px">${esc(w.w)}</strong>
            ${w.ipa ? `<span class="subtle" style="font-family:var(--font-mono)">/${esc(w.ipa)}/</span>` : ''}
            ${badge}
          </div>
          <div class="subtle">${esc(w.full || w.zh)}${w.tip ? ' · ' + esc(w.tip) : ''}</div>
        </div>
        <div class="row" style="flex-shrink:0">
          <button class="icon-btn" data-row-play="${esc(w.id)}" title="发音">🔊</button>
          <button class="icon-btn" data-row-detail="${esc(w.id)}" title="详情">详情</button>
          ${allowDelete ? `<button class="icon-btn" data-row-del="${esc(w.id)}" title="删除">✕</button>` : ''}
        </div>
      </div>
    `;
  }

  function bindWordListActions(root) {
    root.querySelectorAll('[data-row-play]').forEach(b => b.addEventListener('click', () => {
      const w = ctx.getWordById(b.dataset.rowPlay);
      if (w) ctx.audio.playWord(w);
    }));
    root.querySelectorAll('[data-row-detail]').forEach(b => b.addEventListener('click', () => {
      const w = ctx.getWordById(b.dataset.rowDetail);
      if (w) ctx.openWordDetailModal(w);
    }));
    root.querySelectorAll('[data-row-del]').forEach(b => b.addEventListener('click', () => {
      ctx.store.removeCustomWord(b.dataset.rowDel);
      render();
    }));
  }

  function openChapterReader(chId) {
    const ch = ctx.data.cet6.chapters.find(x => x.id === chId);
    if (!ch) return;
    const html = `
      <div class="row-between" style="margin-bottom:12px">
        <div>
          <div class="card-title">${esc(ch.t)} · ${esc(ch.e)}</div>
          <div class="subtle">点击任意句子听原声，点击任意英文词即时查词</div>
        </div>
        <button class="icon-btn" id="btnCloseModal">关闭</button>
      </div>
      ${ch.s.map((s, si) => `
        <div class="sentence-box" style="margin-top:10px">
          <div class="row-between" style="margin-bottom:6px">
            <span class="subtle">#${si + 1}</span>
            <button class="btn-ghost btn-sm" data-ch-play="${ch.v}-${ch.c}-${si}">🔊 听原声</button>
          </div>
          <div class="sentence-en" style="font-size:17px">${renderConnectedSentenceHtml(s.en, '', ctx.store.state.cfg.showLens)}</div>
          <div class="sentence-zh">${esc(s.zh)}</div>
        </div>
      `).join('')}
      <div style="margin-top:14px">
        <button class="btn btn-primary btn-block" id="btnStudyWholeCh">立即专项背诵本章 ${ch.n} 词</button>
      </div>
    `;
    ctx.openModal(html, sheet => {
      sheet.querySelector('#btnCloseModal')?.addEventListener('click', ctx.closeModal);
      sheet.querySelectorAll('[data-ch-play]').forEach(b => b.addEventListener('click', () => {
        ctx.audio.playSentence({ sk: b.dataset.chPlay });
      }));
      sheet.querySelectorAll('.tok[data-lookup]').forEach(tok => tok.addEventListener('click', () => {
        ctx.openWordLookupModal(tok.dataset.lookup);
      }));
      sheet.querySelector('#btnStudyWholeCh')?.addEventListener('click', () => {
        ctx.closeModal();
        const ids = ctx.data.cet6.words.filter(w => w.v === ch.v && w.c === ch.c).map(w => w.id);
        ctx.study.startSession('mixed', ids);
      });
    });
  }

  function renderExtract(body) {
    body.innerHTML = `
      <div class="card">
        <div class="row-between" style="margin-bottom:8px">
          <div class="card-title">文章 / 真题 / 字幕一键抽词入库</div>
          <button class="btn-ghost btn-sm" id="btnFillSample">填入六级示例段</button>
        </div>
        <p class="subtle" style="margin:0 0 10px">
          粘贴任何英文六级阅读、学术论文摘要或美剧台词，自动识别其中的六级核心词与生词，一键送入 FSRS-5 复习队列。
        </p>
        <textarea id="taExtract" class="textarea" placeholder="在此粘贴任意英文段落…">${esc(st.extractInput)}</textarea>
        <div class="row-wrap" style="margin-top:10px">
          <button class="btn btn-primary" id="btnDoExtract">提取词汇</button>
          ${st.extracted.length ? `<button class="btn btn-secondary" id="btnBatchAdd">全部加入生词本并立即开背（${st.extracted.length}）</button>` : ''}
        </div>
      </div>

      ${st.extracted.length ? `
        <div class="card">
          <div class="card-title" style="margin-bottom:8px">提取结果（共 ${st.extracted.length} 个有效词）</div>
          ${st.extracted.map((x, idx) => `
            <div class="word-row">
              <div>
                <div class="row-wrap" style="gap:6px">
                  <strong style="font-family:var(--font-serif);font-size:16px">${esc(x.w)}</strong>
                  <span class="pill ${x.kind === 'cet6' ? 'pill-accent' : x.kind === 'spoken' ? 'pill-info' : ''}">
                    ${x.kind === 'cet6' ? '六级核心' : x.kind === 'spoken' ? '口语高频' : x.kind === 'dict' ? '基础词' : '拓展生词'}
                  </span>
                </div>
                <div class="subtle">${esc(x.zh)}</div>
              </div>
              <button class="btn btn-secondary btn-sm" data-add-ex="${idx}">+ 加入</button>
            </div>
          `).join('')}
        </div>
      ` : ''}
    `;

    body.querySelector('#taExtract')?.addEventListener('input', e => { st.extractInput = e.target.value; });
    body.querySelector('#btnFillSample')?.addEventListener('click', () => {
      st.extractInput = SAMPLE_CET6_PASSAGE;
      st.extracted = extractWordsFromText(st.extractInput, ctx.lookupMaps);
      render();
    });
    body.querySelector('#btnDoExtract')?.addEventListener('click', () => {
      if (!st.extractInput.trim()) return ctx.toast('请先粘贴英文内容');
      st.extracted = extractWordsFromText(st.extractInput, ctx.lookupMaps);
      ctx.toast(`已识别 ${st.extracted.length} 个核心词与生词`);
      render();
    });
    body.querySelectorAll('[data-add-ex]').forEach(b => b.addEventListener('click', () => {
      const item = st.extracted[Number(b.dataset.addEx)];
      if (!item) return;
      const obj = item.item || { id: item.id, w: item.w, ipa: item.ipa, zh: item.zh, full: item.zh, pos: 'other' };
      ctx.store.addCustomWord(obj);
      ctx.toast(`已加入生词本：${obj.w}`);
    }));
    body.querySelector('#btnBatchAdd')?.addEventListener('click', () => {
      const ids = [];
      for (const x of st.extracted.slice(0, 15)) {
        const obj = x.item || { id: x.id, w: x.w, ipa: x.ipa, zh: x.zh, full: x.zh, pos: 'other' };
        ctx.store.addCustomWord(obj);
        ids.push(obj.id);
      }
      ctx.toast(`已入库 ${ids.length} 词，立即开始专项微课`);
      ctx.study.startSession('mixed', ids);
    });
  }

  function renderGrammar(body) {
    const gramMap = ctx.data.grammar.gram;
    const q = st.gramQuery.trim().toLowerCase();
    const entries = Object.entries(gramMap).filter(([k, g]) =>
      !q || k.toLowerCase().includes(q) || g.t.toLowerCase().includes(q) || g.rule.toLowerCase().includes(q)
    );

    body.innerHTML = `
      <div class="row" style="margin-bottom:12px">
        <input id="inpGramSearch" class="input" placeholder="搜索 27 张中文母语者高频语法避坑卡（如：过去式、倒装、从句）…" value="${esc(st.gramQuery)}">
      </div>
      ${entries.map(([k, g]) => `
        <div class="card">
          <div class="row-between">
            <div class="card-title">${esc(g.t)}</div>
            <span class="pill">${esc(k)}</span>
          </div>
          <p style="margin:8px 0;font-size:14px">${esc(g.rule)}</p>
          ${g.cn ? `<div class="detail-block" style="margin-top:8px"><div class="detail-label">为什么容易踩坑</div><div class="subtle" style="color:var(--ink)">${esc(g.cn)}</div></div>` : ''}
          ${g.trap ? `<div style="margin-top:8px;font-size:13.5px;color:var(--bad)"><strong>高频雷区：</strong>${esc(g.trap)}</div>` : ''}
          ${(g.ex && g.ex.length) ? `
            <div style="margin-top:8px">
              ${g.ex.slice(0, 2).map(([en, zh]) => `<div class="subtle" style="margin-top:4px"><strong style="font-family:var(--font-serif);color:var(--ink)">${esc(en)}</strong> — ${esc(zh)}</div>`).join('')}
            </div>
          ` : ''}
        </div>
      `).join('')}
    `;

    body.querySelector('#inpGramSearch')?.addEventListener('input', e => {
      st.gramQuery = e.target.value;
      render();
      const inp = body.querySelector('#inpGramSearch');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });
  }

  return { render };
}
