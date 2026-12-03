/**
 * Four-Dimensional Anti-Cue Study Engine (view-study)
 * Modes automatically rotate per FSRS review round to break fixed-cue dependency:
 *   0: 六级语境完形 (Context Cloze MCQ with same-POS traps)
 *   1: 听音辨义 (Pure Audio Listening Recall)
 *   2: 搭配激活 (Collocation / Definition Activation)
 *   3: 主动拼写听写 (Active Spelling Recall)
 * Also integrates:
 *   - Connected-speech & weak-form visual lens
 *   - Clickable word-by-word dictionary lookup
 *   - Grammar transformation chips -> full Chinese Grammar Trap Card
 *   - Word-family jump chips
 *   - Inline 1-tap shadowing microphone check
 *   - Optional AI fresh-context sentence generator
 *   - End-of-session 30-second Active Output Challenge
 */

import { RATING, previewRatings, isLeech, masteryStage } from './fsrs.js';
import {
  annotateConnectedSpeech,
  buildChoices,
  gradeSpokenAttempt,
  makeClozeSentence,
  stripBrackets
} from './linguistics.js';
import { generateFreshContext, evaluateOutputSentence, hasAiConfigured } from './ai.js';

const MODE_LABELS = [
  { id: 0, name: '语境完形', badge: '六级考场模式' },
  { id: 1, name: '听音辨义', badge: '盲听反应模式' },
  { id: 2, name: '搭配激活', badge: '短语唤醒模式' },
  { id: 3, name: '主动拼写', badge: '深度回忆模式' }
];

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderConnectedSentenceHtml(sentence, targetSurface, showLens) {
  const tokens = annotateConnectedSpeech(sentence, targetSurface);
  return tokens.map((tk, idx) => {
    const cls = ['tok'];
    if (tk.isTarget) cls.push('target');
    if (showLens && tk.weak) cls.push('weak');
    const linkHtml = showLens && tk.linkNext ? '<span class="link-arc" title="辅音+元音自然连读">‿</span>' : '';
    const space = idx < tokens.length - 1 ? (showLens && tk.linkNext ? '' : ' ') : '';
    return `<span class="${cls.join(' ')}" data-lookup="${esc(tk.clean)}">${esc(tk.text)}</span>${linkHtml}${space}`;
  }).join('');
}

export function createStudyController(ctx) {
  const session = {
    active: false,
    modeType: 'mixed', // 'mixed' | 'review' | 'new' | 'leech' | 'spoken_upgrade'
    queue: [],
    idx: 0,
    completed: [],
    revealed: false,
    selectedChoice: null,
    spellValue: '',
    spellChecked: false,
    spellCorrect: false,
    forcedMode: null,
    shadowState: null, // { recording, interim, result, error, hasAudio }
    aiBusy: false,
    outputPhase: false,
    outputText: '',
    outputResult: null,
    outputScenario: null,
    outputBusy: false
  };

  function currentWord() {
    if (!session.queue.length || session.idx >= session.queue.length) return null;
    return ctx.getWordById(session.queue[session.idx]);
  }

  function currentMode(wordObj, card) {
    if (session.forcedMode !== null) return session.forcedMode;
    // Spoken-only phrases without story sentence default to mode 1 (listen) or 2 (definition)
    const hasSentence = Boolean(wordObj.sen);
    const m = (card.modeIdx || 0) % 4;
    if (!hasSentence && m === 0) return 2;
    if (wordObj.w.includes(' ') && m === 3) return 1;
    return m;
  }

  function startSession(modeType = 'mixed', customIds = null) {
    const ids = customIds || ctx.buildQueueForActiveDeck(modeType);
    session.active = true;
    session.modeType = modeType;
    session.queue = [...ids];
    session.idx = 0;
    session.completed = [];
    session.outputPhase = false;
    session.outputText = '';
    session.outputResult = null;
    resetCardState();
    ctx.switchTab('study');
    render();
    autoPlayCurrent();
  }

  function resetCardState() {
    session.revealed = false;
    session.selectedChoice = null;
    session.spellValue = '';
    session.spellChecked = false;
    session.spellCorrect = false;
    session.forcedMode = null;
    session.shadowState = null;
    session.aiBusy = false;
    ctx.audio.stopSpeakingCapture();
  }

  function autoPlayCurrent() {
    const w = currentWord();
    if (!w || !ctx.store.state.cfg.autoPlay) return;
    const card = ctx.store.getCard(w.id);
    const mode = currentMode(w, card);
    if (mode === 1) {
      // Listening mode: play word first
      ctx.audio.playWord(w);
    } else if (mode === 0 && w.sen) {
      // Context cloze: keep quiet until answered or user clicks play, or play word softly? Keep silent so cloze tests reading first; user can click play!
    } else {
      ctx.audio.playWord(w);
    }
  }

  function reveal(autoSpeakSentence = true) {
    if (session.revealed) return;
    session.revealed = true;
    render();
    const w = currentWord();
    if (w && autoSpeakSentence && ctx.store.state.cfg.autoPlay) {
      if (w.sen) ctx.audio.playSentence(w);
      else ctx.audio.playWord(w);
    }
  }

  function rateCurrent(rating) {
    const w = currentWord();
    if (!w) return;
    ctx.audio.stop();
    ctx.audio.stopSpeakingCapture();
    ctx.store.recordReview(w.id, rating);

    if (rating === RATING.AGAIN) {
      // Re-insert 2 steps later inside the same micro-session so learner truly conquers it
      const insertAt = Math.min(session.queue.length, session.idx + 3);
      session.queue.splice(insertAt, 0, w.id);
    } else {
      if (!session.completed.includes(w.id)) session.completed.push(w.id);
    }

    session.idx++;
    if (session.idx >= session.queue.length) {
      enterOutputPhase();
    } else {
      resetCardState();
      render();
      autoPlayCurrent();
    }
  }

  function markKnownAndNext() {
    const w = currentWord();
    if (!w) return;
    ctx.store.markKnown(w.id);
    ctx.toast(`已标为熟练掌握：${w.w}`);
    session.idx++;
    if (session.idx >= session.queue.length) {
      enterOutputPhase();
    } else {
      resetCardState();
      render();
      autoPlayCurrent();
    }
  }

  function enterOutputPhase() {
    ctx.audio.stop();
    const scenarios = ctx.data.grammar.scenarios || [];
    session.outputPhase = true;
    session.outputScenario = scenarios[Math.floor(Math.random() * scenarios.length)] || {
      tag: '口语激活',
      title: '用今天刚背的词说一句话',
      prompt: '挑 1–3 个刚学过的词，结合你的真实生活造一个句子。',
      starter: 'Today I realized that...'
    };
    session.outputText = '';
    session.outputResult = null;
    session.outputBusy = false;
    render();
  }

  async function runOutputEvaluation() {
    const text = session.outputText.trim();
    if (text.length < 4) {
      ctx.toast('请先说或写一句英文再提交');
      return;
    }
    const targets = session.completed.slice(0, 3).map(id => ctx.getWordById(id)).filter(Boolean);
    const low = text.toLowerCase();
    const used = targets.filter(w => {
      const stem = w.w.toLowerCase().slice(0, Math.max(4, w.w.length - 2));
      return low.includes(w.w.toLowerCase()) || (stem.length >= 4 && low.includes(stem));
    });

    if (hasAiConfigured(ctx.store.state.cfg)) {
      session.outputBusy = true;
      render();
      try {
        const res = await evaluateOutputSentence(
          ctx.store.state.cfg,
          text,
          targets,
          session.outputScenario.title
        );
        session.outputResult = { mode: 'ai', used, ...res };
        ctx.store.recordOutput(used.length ? used.map(x => x.id) : targets.slice(0, 1).map(x => x.id));
      } catch (err) {
        session.outputResult = buildOfflineOutputEval(text, targets, used, err.message);
        ctx.store.recordOutput(used.map(x => x.id));
      } finally {
        session.outputBusy = false;
        render();
      }
    } else {
      session.outputResult = buildOfflineOutputEval(text, targets, used, '');
      ctx.store.recordOutput(used.length ? used.map(x => x.id) : targets.slice(0, 1).map(x => x.id));
      render();
    }
  }

  function buildOfflineOutputEval(text, targets, used, errNote) {
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    const score = Math.min(95, 55 + used.length * 16 + Math.min(15, wordCount * 1.5));
    const sampleRefs = targets
      .filter(w => w.col || w.sen)
      .map(w => `${w.w}：${w.col ? w.col + '（' + w.colZh + '）' : stripBrackets(w.sen)}`);
    return {
      mode: 'local',
      score: Math.round(score),
      used,
      verdict: used.length > 0
        ? `成功用出了 ${used.length} 个刚背的词！已记入主动输出记录。`
        : '句子已记录！试着把上方目标词直接嵌进句子里效果更好。',
      why: errNote
        ? `（AI 暂不可用：${errNote}，已切本地评估）`
        : '在「设置」填入百炼/DeepSeek 密钥后，可自动将你的表达改写为母语地道句和六级高分句。',
      sampleRefs
    };
  }

  function handleKeyDown(e) {
    if (ctx.activeTab !== 'study' || ctx.isModalOpen()) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      if (e.key === 'Enter' && document.activeElement.id === 'spellInput' && !session.revealed) {
        e.preventDefault();
        checkSpelling();
      }
      return;
    }
    if (session.outputPhase) return;
    const w = currentWord();
    if (!w) return;

    if (e.code === 'Space') {
      e.preventDefault();
      if (!session.revealed) reveal();
      else ctx.audio.playSentence(w);
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      if (session.revealed && w.sen) ctx.audio.playSentence(w);
      else ctx.audio.playWord(w);
    } else if (e.key === 'l' || e.key === 'L') {
      e.preventDefault();
      ctx.store.updateCfg({ showLens: !ctx.store.state.cfg.showLens });
      render();
    } else if (['1', '2', '3', '4'].includes(e.key)) {
      const n = Number(e.key);
      if (session.revealed) {
        rateCurrent(n);
      } else {
        const choiceBtn = document.querySelectorAll('#view-study .choice-btn')[n - 1];
        if (choiceBtn) choiceBtn.click();
      }
    }
  }

  function checkSpelling() {
    const w = currentWord();
    if (!w) return;
    const inputEl = document.getElementById('spellInput');
    const val = (inputEl ? inputEl.value : session.spellValue).trim();
    session.spellValue = val;
    session.spellChecked = true;
    const targetLow = w.w.toLowerCase();
    const sfLow = (w.sf || w.w).toLowerCase();
    session.spellCorrect = val.toLowerCase() === targetLow || val.toLowerCase() === sfLow;
    if (session.spellCorrect) {
      ctx.toast('拼写完全正确！');
    } else {
      ctx.toast(`正确拼写：${w.w}`);
    }
    reveal();
  }

  function render() {
    const el = document.getElementById('view-study');
    if (!el) return;

    if (!session.active || !session.queue.length) {
      const stats = ctx.getActiveDeckStats();
      el.innerHTML = `
        <div class="card" style="text-align:center;padding:34px 20px">
          <div class="pill pill-accent" style="margin-bottom:12px">四维反作弊刷词</div>
          <div class="card-title" style="font-size:19px">准备开始一组 10 词微课</div>
          <p class="muted" style="max-width:440px;margin:10px auto 20px">
            每组仅 10 词（约 2–3 分钟），自动在「语境完形 / 听音辨义 / 搭配激活 / 主动拼写」间轮换，学完触发 30 秒口语微造句。
          </p>
          <div class="row-wrap" style="justify-content:center">
            <button class="btn btn-primary" id="btnStartMixed">开始今日混合微课（待复习 ${stats.dueCount}）</button>
            <button class="btn btn-secondary" id="btnStartNew">只学新词</button>
            ${stats.leechCount > 0 ? `<button class="btn btn-secondary" id="btnStartLeech">错词诊所（${stats.leechCount}）</button>` : ''}
          </div>
        </div>
      `;
      el.querySelector('#btnStartMixed')?.addEventListener('click', () => startSession('mixed'));
      el.querySelector('#btnStartNew')?.addEventListener('click', () => startSession('new'));
      el.querySelector('#btnStartLeech')?.addEventListener('click', () => startSession('leech'));
      return;
    }

    if (session.outputPhase) {
      renderOutputPhase(el);
      return;
    }

    const w = currentWord();
    if (!w) {
      enterOutputPhase();
      return;
    }

    const card = ctx.store.getCard(w.id);
    const mode = currentMode(w, card);
    const modeInfo = MODE_LABELS[mode];
    const pct = Math.round((session.idx / session.queue.length) * 100);
    const cfg = ctx.store.state.cfg;
    const pool = ctx.getPoolForWord(w);
    const choices = (mode === 0 || mode === 1 || mode === 2)
      ? buildChoices(w, pool, `${w.id}:${card.reps}:${session.idx}`)
      : [];
    const previews = previewRatings(card, Date.now(), { retention: cfg.retention });
    const leechFlag = isLeech(card);
    const stage = masteryStage(card);
    const aiExtra = ctx.store.state.aiCache[w.id];

    const stageLabel = stage === 'active' ? '主动可用' : stage === 'passive' ? '已记住' : stage === 'learning' ? '巩固中' : '新词';

    let promptHtml = '';
    if (!session.revealed) {
      if (mode === 0) {
        // Context Cloze (CET-6 style)
        const cloze = makeClozeSentence(w.sen, w.sf || w.w, false);
        promptHtml = `
          <div class="sentence-box">
            <div class="row-between" style="margin-bottom:8px">
              <span class="subtle">在真实六级语境中选出最恰当的词</span>
              <button class="btn-ghost btn-sm" id="btnPlayCloze">🔊 听原句</button>
            </div>
            <div class="sentence-en">${esc(cloze)}</div>
            <div class="sentence-zh">${esc(w.szh || '')}</div>
          </div>
          <div class="choice-list">
            ${choices.map((c, i) => `
              <button class="choice-btn" data-choice-id="${esc(c.id)}">
                <span class="choice-key">${i + 1}</span>
                <span><strong>${esc(c.w)}</strong> <span class="subtle">${esc(c.pos || '')}</span></span>
              </button>
            `).join('')}
          </div>
        `;
      } else if (mode === 1) {
        // Pure listening recall
        promptHtml = `
          <div class="sentence-box" style="text-align:center;padding:28px 16px">
            <div class="subtle" style="margin-bottom:14px">不看拼写，仅凭听觉在 2 秒内反应出词义</div>
            <div class="row-wrap" style="justify-content:center">
              <button class="btn btn-primary" id="btnListenWord">🔊 听单词</button>
              <button class="btn btn-secondary" id="btnListenSlow">🐢 0.75x 慢速</button>
              ${w.sen ? `<button class="btn btn-secondary" id="btnListenSent">听语境句</button>` : ''}
            </div>
          </div>
          <div class="choice-list">
            ${choices.map((c, i) => `
              <button class="choice-btn" data-choice-id="${esc(c.id)}">
                <span class="choice-key">${i + 1}</span>
                <span>${esc(c.full || c.zh)}</span>
              </button>
            `).join('')}
          </div>
        `;
      } else if (mode === 2) {
        // Collocation / Definition activation
        promptHtml = `
          <div style="margin-top:12px">
            <div class="word-head">${esc(w.w)}</div>
            <div class="ipa-row">
              ${w.ipa ? `<span>/${esc(w.ipa)}/</span>` : ''}
              <button class="btn-ghost btn-sm" id="btnPlayWordOnly">🔊 发音</button>
              ${w.col ? `<button class="btn-ghost btn-sm" id="btnPlayCol">搭配：${esc(w.col)}</button>` : ''}
            </div>
          </div>
          <div class="choice-list">
            ${choices.map((c, i) => `
              <button class="choice-btn" data-choice-id="${esc(c.id)}">
                <span class="choice-key">${i + 1}</span>
                <span>${esc(c.full || c.zh)}</span>
              </button>
            `).join('')}
          </div>
        `;
      } else {
        // Active Spelling Recall
        const clozeHint = w.sen ? makeClozeSentence(w.sen, w.sf || w.w, true) : '';
        promptHtml = `
          <div style="margin-top:12px">
            <div style="font-size:21px;font-weight:700">${esc(w.full || w.zh)}</div>
            ${w.colZh ? `<div class="subtle" style="margin-top:4px">高频搭配释义：${esc(w.colZh)}</div>` : ''}
            ${clozeHint ? `<div class="sentence-box" style="margin-top:12px"><div class="sentence-en">${esc(clozeHint)}</div></div>` : ''}
            <div class="row" style="margin-top:12px">
              <button class="btn btn-secondary btn-sm" id="btnSpellAudio">🔊 听音提示</button>
              <button class="btn btn-ghost btn-sm" id="btnSpellReveal">想不起来，看答案</button>
            </div>
            <input id="spellInput" class="spell-input" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="输入英文单词后按回车…" value="${esc(session.spellValue)}">
            <button class="btn btn-primary btn-block" id="btnSpellSubmit" style="margin-top:10px">核对拼写</button>
          </div>
        `;
      }

      promptHtml += `
        <div class="row-between" style="margin-top:16px">
          <button class="btn-ghost btn-sm" id="btnSkipReveal">直接翻面看详解（Space）</button>
          <button class="btn-ghost btn-sm" id="btnMarkKnown">太简单，标为已掌握</button>
        </div>
      `;
    } else {
      // Revealed rich study card
      const sentHtml = w.sen ? renderConnectedSentenceHtml(w.sen, w.sf || w.w, cfg.showLens) : '';
      const famWords = (w.fam || []).map(fid => ctx.getWordById(fid)).filter(Boolean);
      const sh = session.shadowState;

      promptHtml = `
        <div style="margin-top:6px">
          <div class="row-between" style="align-items:flex-start">
            <div>
              <div class="word-head">${esc(w.w)}</div>
              <div class="ipa-row">
                ${w.ipa ? `<span>/${esc(w.ipa)}/</span>` : ''}
                <span class="pill">${esc(w.pos || '词条')}</span>
                ${w.t ? `<span class="subtle">${esc(w.t)}</span>` : w.catZh ? `<span class="subtle">${esc(w.g)} · ${esc(w.catZh)}</span>` : ''}
              </div>
            </div>
            <div class="row">
              <button class="icon-btn" id="btnSpeakNorm" title="正常语速发音">🔊 1.0x</button>
              <button class="icon-btn" id="btnSpeakSlow" title="慢速精听">🐢 0.75x</button>
            </div>
          </div>

          <div style="margin-top:14px;font-size:18px;font-weight:650;color:var(--ink)">
            ${esc(w.full || w.zh)}
          </div>

          ${session.selectedChoice ? `
            <div style="margin-top:8px" class="pill ${session.selectedChoice === w.id ? 'pill-ok' : 'pill-bad'}">
              ${session.selectedChoice === w.id ? '✓ 刚刚选对了' : '✗ 刚刚选错了，重点看下方语境'}
            </div>
          ` : ''}
          ${session.spellChecked ? `
            <div style="margin-top:8px" class="pill ${session.spellCorrect ? 'pill-ok' : 'pill-bad'}">
              ${session.spellCorrect ? '✓ 拼写准确' : `✗ 你拼的是「${esc(session.spellValue || '空')}」`}
            </div>
          ` : ''}

          ${w.sen ? `
            <div class="sentence-box">
              <div class="row-between" style="margin-bottom:8px">
                <span class="subtle">点击任意英文词即时查词 · ${cfg.showLens ? '已开启连读‿/弱读标尺' : '标准显示'}</span>
                <div class="row">
                  <button class="btn-ghost btn-sm" id="btnToggleLens">${cfg.showLens ? '关标尺' : '开连读标尺'}</button>
                  <button class="btn-ghost btn-sm" id="btnPlaySent">🔊 听原句</button>
                </div>
              </div>
              <div class="sentence-en">${sentHtml}</div>
              <div class="sentence-zh">${esc(w.szh || '')}</div>
              ${(w.gram && w.gram.length) ? `
                <div class="row-wrap" style="margin-top:10px">
                  ${w.gram.map((g, gi) => `
                    <button class="gram-chip" data-gram-idx="${gi}">语法 · ${esc(g[1])}（${esc(g[3])}）</button>
                  `).join('')}
                </div>
              ` : ''}
            </div>
          ` : ''}

          ${aiExtra ? `
            <div class="detail-block" style="margin-top:12px;border-color:var(--accent)">
              <div class="row-between">
                <span class="detail-label" style="color:var(--accent)">AI 动态新语境（防固定例句死记）</span>
                <button class="btn-ghost btn-sm" id="btnPlayAiSent">🔊 朗读</button>
              </div>
              <div class="sentence-en" style="font-size:17px">${esc(aiExtra.en)}</div>
              <div class="sentence-zh">${esc(aiExtra.zh)}</div>
              ${aiExtra.spokenTip ? `<div class="subtle" style="margin-top:6px">口语提示：${esc(aiExtra.spokenTip)}</div>` : ''}
            </div>
          ` : ''}

          <div class="detail-grid">
            ${w.col ? `
              <div class="detail-block row-between">
                <div>
                  <div class="detail-label">高频搭配（写作与口语直接套用）</div>
                  <div style="font-family:var(--font-serif);font-size:16.5px;font-weight:600">${esc(w.col)}</div>
                  <div class="subtle">${esc(w.colZh || '')}</div>
                </div>
                <button class="icon-btn" id="btnPlayColReveal">🔊</button>
              </div>
            ` : ''}

            ${w.etym || w.tip ? `
              <div class="detail-block">
                <div class="detail-label">${w.etym ? '词根与助记' : '母语者地道用法'}</div>
                <div>${esc(w.etym || w.tip)}</div>
              </div>
            ` : ''}

            ${famWords.length ? `
              <div class="detail-block">
                <div class="detail-label">词族联想网络（点击查看）</div>
                <div class="row-wrap">
                  ${famWords.map(fw => `<button class="fam-chip" data-open-word="${esc(fw.id)}"><strong>${esc(fw.w)}</strong> <span class="subtle">${esc(fw.zh.slice(0, 12))}</span></button>`).join('')}
                </div>
              </div>
            ` : ''}

            <!-- Inline Quick Shadowing Activation -->
            <div class="detail-block">
              <div class="row-between">
                <div>
                  <div class="detail-label">一键张口激活（影子跟读）</div>
                  <div class="subtle">${w.sen ? '跟读上方例句，把被动认识变成嘴上能说' : '大声读出这个词或短语'}</div>
                </div>
                <div class="row">
                  <button class="btn btn-sm ${sh?.recording ? 'btn-primary' : 'btn-secondary'}" id="btnInlineMic">
                    ${sh?.recording ? '⏹ 停止' : '🎙 跟读一句'}
                  </button>
                  ${sh?.hasAudio ? `<button class="btn btn-sm btn-ghost" id="btnPlaySelfInline">▶ 听自己</button>` : ''}
                </div>
              </div>
              ${sh?.interim ? `<div class="subtle" style="margin-top:8px">识别中：${esc(sh.interim)}</div>` : ''}
              ${sh?.error ? `<div style="margin-top:8px;color:var(--bad);font-size:13px">${esc(sh.error)}</div>` : ''}
              ${sh?.result ? `
                <div style="margin-top:10px">
                  <span class="pill ${sh.result.score >= 80 ? 'pill-ok' : sh.result.score >= 60 ? 'pill-warn' : 'pill-bad'}">
                    跟读得分 ${sh.result.score}% ${sh.result.targetHit ? '· 目标词清晰' : '· 核心词偏糊'}
                  </span>
                  <div class="grade-tokens">
                    ${sh.result.tokens.map(t => `<span class="g-tok ${t.status}">${esc(t.word)}</span>`).join('')}
                  </div>
                  <div class="subtle" style="margin-top:6px">${esc(sh.result.tip)}</div>
                </div>
              ` : ''}
            </div>
          </div>

          <div class="row-between" style="margin-top:12px">
            <button class="btn btn-ghost btn-sm" id="btnGenFreshSent" ${session.aiBusy ? 'disabled' : ''}>
              ${session.aiBusy ? '正在生成新语境…' : '✨ AI 换一句新例句'}
            </button>
            <button class="btn btn-ghost btn-sm" id="btnJumpSpeakLab">去口语实验室精练 →</button>
          </div>

          <!-- FSRS-5 4-Button Bar -->
          <div class="fsrs-bar">
            <button class="fsrs-btn r1" data-rate="1">
              <span class="lbl">重来</span>
              <span class="ivl">${esc(previews[1])}</span>
            </button>
            <button class="fsrs-btn r2" data-rate="2">
              <span class="lbl">困难</span>
              <span class="ivl">${esc(previews[2])}</span>
            </button>
            <button class="fsrs-btn r3" data-rate="3">
              <span class="lbl">记得</span>
              <span class="ivl">${esc(previews[3])}</span>
            </button>
            <button class="fsrs-btn r4" data-rate="4">
              <span class="lbl">秒杀</span>
              <span class="ivl">${esc(previews[4])}</span>
            </button>
          </div>
        </div>
      `;
    }

    el.innerHTML = `
      <div class="row-between" style="margin-bottom:8px">
        <div class="row">
          <span class="pill pill-accent">${esc(modeInfo.name)}</span>
          <span class="pill">${stageLabel}</span>
          ${leechFlag ? `<span class="pill pill-bad">顽固错词 (${card.lapses}次)</span>` : ''}
        </div>
        <div class="row">
          <select id="selForceMode" class="select" style="width:auto;padding:4px 8px;font-size:12.5px" title="手动切换题型">
            <option value="auto" ${session.forcedMode === null ? 'selected' : ''}>自动轮换</option>
            <option value="0" ${session.forcedMode === 0 ? 'selected' : ''}>语境完形</option>
            <option value="1" ${session.forcedMode === 1 ? 'selected' : ''}>听音辨义</option>
            <option value="2" ${session.forcedMode === 2 ? 'selected' : ''}>搭配激活</option>
            <option value="3" ${session.forcedMode === 3 ? 'selected' : ''}>主动拼写</option>
          </select>
          <span class="subtle" style="font-family:var(--font-mono)">${session.idx + 1}/${session.queue.length}</span>
        </div>
      </div>
      <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      <div class="study-card">${promptHtml}</div>
    `;

    bindStudyEvents(el, w);
  }

  function bindStudyEvents(el, w) {
    el.querySelector('#selForceMode')?.addEventListener('change', e => {
      session.forcedMode = e.target.value === 'auto' ? null : Number(e.target.value);
      session.revealed = false;
      render();
    });

    el.querySelector('#btnPlayCloze')?.addEventListener('click', () => ctx.audio.playSentence(w));
    el.querySelector('#btnListenWord')?.addEventListener('click', () => ctx.audio.playWord(w));
    el.querySelector('#btnListenSlow')?.addEventListener('click', () => ctx.audio.playWord(w, { rate: 0.75 }));
    el.querySelector('#btnListenSent')?.addEventListener('click', () => ctx.audio.playSentence(w));
    el.querySelector('#btnPlayWordOnly')?.addEventListener('click', () => ctx.audio.playWord(w));
    el.querySelector('#btnPlayCol')?.addEventListener('click', () => ctx.audio.playCollocation(w));
    el.querySelector('#btnSpellAudio')?.addEventListener('click', () => ctx.audio.playWord(w));
    el.querySelector('#btnSpellReveal')?.addEventListener('click', () => reveal());
    el.querySelector('#btnSpellSubmit')?.addEventListener('click', checkSpelling);
    el.querySelector('#btnSkipReveal')?.addEventListener('click', () => reveal());
    el.querySelector('#btnMarkKnown')?.addEventListener('click', markKnownAndNext);

    const spellInput = el.querySelector('#spellInput');
    if (spellInput) {
      spellInput.focus();
      spellInput.addEventListener('input', e => { session.spellValue = e.target.value; });
    }

    el.querySelectorAll('.choice-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const picked = btn.dataset.choiceId;
        session.selectedChoice = picked;
        if (picked === w.id) {
          btn.classList.add('correct');
        } else {
          btn.classList.add('wrong');
          el.querySelector(`.choice-btn[data-choice-id="${CSS.escape(w.id)}"]`)?.classList.add('correct');
        }
        setTimeout(() => reveal(), 260);
      });
    });

    // Revealed events
    el.querySelector('#btnSpeakNorm')?.addEventListener('click', () => ctx.audio.playWord(w, { rate: 1.0 }));
    el.querySelector('#btnSpeakSlow')?.addEventListener('click', () => ctx.audio.playWord(w, { rate: 0.75 }));
    el.querySelector('#btnPlaySent')?.addEventListener('click', () => ctx.audio.playSentence(w));
    el.querySelector('#btnPlayColReveal')?.addEventListener('click', () => ctx.audio.playCollocation(w));
    el.querySelector('#btnPlayAiSent')?.addEventListener('click', () => {
      const ex = ctx.store.state.aiCache[w.id];
      if (ex?.en) ctx.audio.playSentence(w, ex.en);
    });
    el.querySelector('#btnToggleLens')?.addEventListener('click', () => {
      ctx.store.updateCfg({ showLens: !ctx.store.state.cfg.showLens });
      render();
    });

    el.querySelectorAll('.tok[data-lookup]').forEach(tok => {
      tok.addEventListener('click', () => {
        const clean = tok.dataset.lookup;
        if (clean) ctx.openWordLookupModal(clean);
      });
    });

    el.querySelectorAll('.gram-chip[data-gram-idx]').forEach(chip => {
      chip.addEventListener('click', () => {
        const g = w.gram?.[Number(chip.dataset.gramIdx)];
        if (g) ctx.openGrammarModal(g);
      });
    });

    el.querySelectorAll('.fam-chip[data-open-word]').forEach(chip => {
      chip.addEventListener('click', () => {
        const fw = ctx.getWordById(chip.dataset.openWord);
        if (fw) ctx.openWordDetailModal(fw);
      });
    });

    el.querySelector('#btnInlineMic')?.addEventListener('click', () => {
      if (session.shadowState?.recording) {
        ctx.audio.stopSpeakingCapture();
        session.shadowState.recording = false;
        render();
        return;
      }
      const refText = w.sen ? stripBrackets(w.sen) : (w.col || w.w);
      session.shadowState = { recording: true, interim: '', result: null, error: '', hasAudio: false };
      render();
      ctx.audio.startSpeakingCapture({
        onInterim: t => {
          if (session.shadowState) {
            session.shadowState.interim = t;
            render();
          }
        },
        onAudioReady: () => {
          if (session.shadowState) {
            session.shadowState.hasAudio = true;
            render();
          }
        },
        onError: err => {
          if (session.shadowState) {
            session.shadowState.recording = false;
            session.shadowState.error = err;
            render();
          }
        },
        onFinal: text => {
          if (!session.shadowState) return;
          session.shadowState.recording = false;
          if (text) {
            const res = gradeSpokenAttempt(refText, text, w.sf || w.w);
            session.shadowState.result = res;
            ctx.store.recordSpoken(w.id, res.score);
          } else if (!session.shadowState.error) {
            session.shadowState.error = '没有听到清晰语音，请靠近麦克风重试。';
          }
          render();
        }
      });
    });

    el.querySelector('#btnPlaySelfInline')?.addEventListener('click', () => ctx.audio.playOwnRecording());

    el.querySelector('#btnGenFreshSent')?.addEventListener('click', async () => {
      if (!hasAiConfigured(ctx.store.state.cfg)) {
        ctx.toast('在「设置」填入 AI 密钥即可解锁无限动态新语境');
        ctx.openSettingsModal();
        return;
      }
      session.aiBusy = true;
      render();
      try {
        const res = await generateFreshContext(ctx.store.state.cfg, w);
        ctx.store.state.aiCache[w.id] = res;
        ctx.store.save();
        ctx.toast('已生成全新语境例句');
      } catch (err) {
        ctx.toast(err.message);
      } finally {
        session.aiBusy = false;
        render();
      }
    });

    el.querySelector('#btnJumpSpeakLab')?.addEventListener('click', () => {
      ctx.openSpeakLabWithWord(w.id);
    });

    el.querySelectorAll('.fsrs-btn[data-rate]').forEach(btn => {
      btn.addEventListener('click', () => rateCurrent(Number(btn.dataset.rate)));
    });
  }

  function renderOutputPhase(el) {
    const targets = session.completed.slice(0, 3).map(id => ctx.getWordById(id)).filter(Boolean);
    const sc = session.outputScenario;
    const res = session.outputResult;

    el.innerHTML = `
      <div class="study-card">
        <div class="row-between">
          <span class="pill pill-ok">本组 ${session.completed.length} 词完成</span>
          <span class="pill pill-accent">30 秒口语激活闭环</span>
        </div>
        <h2 style="margin:14px 0 6px;font-size:21px">趁热用出来，才真正变成「活词」</h2>
        <p class="muted" style="margin:0 0 14px">
          场景：<strong>${esc(sc.title)}</strong>（${esc(sc.tag)}）— ${esc(sc.prompt)}
        </p>

        <div class="row-wrap" style="margin-bottom:14px">
          ${targets.map(w => `
            <span class="pill pill-info" title="${esc(w.zh)}">
              <strong>${esc(w.w)}</strong> · ${esc(w.zh.slice(0, 12))}
            </span>
          `).join('')}
        </div>

        <div class="subtle" style="margin-bottom:6px">开头参考：<em>${esc(sc.starter)}</em></div>
        <textarea id="outputSentenceInput" class="textarea" placeholder="用上面任意 1–3 个词写一句英文，或点下方麦克风直接说出来…">${esc(session.outputText)}</textarea>

        <div class="row-wrap" style="margin-top:12px">
          <button class="btn btn-primary" id="btnSubmitOutput" ${session.outputBusy ? 'disabled' : ''}>
            ${session.outputBusy ? '外教点评中…' : '提交并地道升级'}
          </button>
          <button class="btn btn-secondary" id="btnMicOutput">🎙 语音输入</button>
          <button class="btn btn-ghost" id="btnNextMicro">跳过，再来一组</button>
        </div>

        ${res ? `
          <div class="detail-block" style="margin-top:16px">
            <div class="row-between">
              <span class="pill pill-ok">输出评分 ${res.score}</span>
              ${res.natural ? `<button class="btn-ghost btn-sm" id="btnSpeakUpgrade">🔊 听地道版</button>` : ''}
            </div>
            <div style="margin-top:8px;font-weight:650">${esc(res.verdict)}</div>
            ${res.natural ? `
              <div style="margin-top:10px">
                <div class="detail-label">母语日常地道升级</div>
                <div style="font-family:var(--font-serif);font-size:17px">${esc(res.natural)}</div>
              </div>
            ` : ''}
            ${res.cet6 ? `
              <div style="margin-top:10px">
                <div class="detail-label">六级写作/口语高分升级</div>
                <div style="font-family:var(--font-serif);font-size:16.5px">${esc(res.cet6)}</div>
              </div>
            ` : ''}
            ${res.why ? `<div class="subtle" style="margin-top:8px">${esc(res.why)}</div>` : ''}
            ${res.sampleRefs?.length ? `
              <div style="margin-top:10px">
                <div class="detail-label">直接可用的搭配参考</div>
                ${res.sampleRefs.map(r => `<div class="subtle" style="margin-top:3px">• ${esc(r)}</div>`).join('')}
              </div>
            ` : ''}
            <div class="row-wrap" style="margin-top:14px">
              <button class="btn btn-primary btn-sm" id="btnAnotherRound">再来一组 10 词</button>
              <button class="btn btn-secondary btn-sm" id="btnGoRoleplay">用这几个词聊 3 轮对话 →</button>
            </div>
          </div>
        ` : ''}
      </div>
    `;

    el.querySelector('#outputSentenceInput')?.addEventListener('input', e => {
      session.outputText = e.target.value;
    });
    el.querySelector('#btnSubmitOutput')?.addEventListener('click', runOutputEvaluation);
    el.querySelector('#btnNextMicro')?.addEventListener('click', () => startSession(session.modeType));
    el.querySelector('#btnAnotherRound')?.addEventListener('click', () => startSession(session.modeType));
    el.querySelector('#btnSpeakUpgrade')?.addEventListener('click', () => {
      if (res?.natural) ctx.audio.playSentence({}, res.natural);
    });
    el.querySelector('#btnGoRoleplay')?.addEventListener('click', () => {
      ctx.openRoleplayWithWords(targets.map(x => x.id));
    });
    el.querySelector('#btnMicOutput')?.addEventListener('click', () => {
      ctx.toast('请开口说一句英文…');
      ctx.audio.startSpeakingCapture({
        onInterim: t => {
          session.outputText = t;
          const ta = el.querySelector('#outputSentenceInput');
          if (ta) ta.value = t;
        },
        onFinal: t => {
          if (t) {
            session.outputText = t;
            const ta = el.querySelector('#outputSentenceInput');
            if (ta) ta.value = t;
            ctx.toast('语音转写完成，点击提交即可升级');
          }
        },
        onError: err => ctx.toast(err)
      });
    });
  }

  return {
    startSession,
    render,
    handleKeyDown,
    getSession: () => session
  };
}
