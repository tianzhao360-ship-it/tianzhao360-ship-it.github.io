/**
 * Speaking Activation Lab (view-speak)
 * Solves the #1 blind spot of "不背单词": turning passive recognition into active spoken output.
 * Three focused labs:
 *   1. shadow   — Shadowing & Pronunciation Lab (0.75x/1.0x native audio, connected-speech lens, real-time word-level scoring, self-voice playback)
 *   2. sentence — Active Sentence Builder & Native/CET-6 Upgrade
 *   3. roleplay — 3-Turn Target-Word Mini-Dialogue (live green badges as you use today's words!)
 */

import { gradeSpokenAttempt, stripBrackets } from './linguistics.js';
import { evaluateOutputSentence, replyRoleplayTurn, hasAiConfigured } from './ai.js';
import { renderConnectedSentenceHtml } from './study_view.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createSpeakController(ctx) {
  const st = {
    sub: 'shadow', // 'shadow' | 'sentence' | 'roleplay'
    // Shadowing state
    shadowWordId: null,
    recording: false,
    interim: '',
    typedSim: '',
    grade: null,
    error: '',
    hasAudio: false,
    // Sentence builder state
    sentTargetIds: [],
    sentScenarioIdx: 0,
    sentInput: '',
    sentResult: null,
    sentBusy: false,
    // Roleplay state
    rpTargetIds: [],
    rpScenarioIdx: 0,
    rpMessages: [], // { role: 'assistant'|'user', en, zh, recast, tip }
    rpInput: '',
    rpBusy: false,
    rpTurn: 0
  };

  function pickRecentOrSampleWords(count = 3) {
    const cards = Object.values(ctx.store.state.cards)
      .filter(c => c.reps > 0)
      .sort((a, b) => (b.last || 0) - (a.last || 0))
      .map(c => ctx.getWordById(c.id))
      .filter(w => w && w.sen);
    if (cards.length >= count) return cards.slice(0, count).map(w => w.id);
    // Fallback to top CET-6 story words
    return ctx.data.cet6.words.slice(0, Math.max(count, 12))
      .sort(() => Math.random() - 0.5)
      .slice(0, count)
      .map(w => w.id);
  }

  function ensureShadowWord() {
    if (st.shadowWordId && ctx.getWordById(st.shadowWordId)) return ctx.getWordById(st.shadowWordId);
    const ids = pickRecentOrSampleWords(1);
    st.shadowWordId = ids[0] || ctx.data.cet6.words[0]?.id;
    return ctx.getWordById(st.shadowWordId);
  }

  function openWithWord(wordId) {
    st.sub = 'shadow';
    st.shadowWordId = wordId;
    st.grade = null;
    st.error = '';
    st.interim = '';
    st.hasAudio = false;
    ctx.switchTab('speak');
    render();
  }

  function openRoleplayWithWords(wordIds) {
    st.sub = 'roleplay';
    st.rpTargetIds = wordIds.length ? wordIds.slice(0, 4) : pickRecentOrSampleWords(3);
    st.rpMessages = [];
    st.rpTurn = 0;
    st.rpInput = '';
    ctx.switchTab('speak');
    startRoleplay();
  }

  function getUsedTargetSet(messages, targetIds) {
    const userAll = messages.filter(m => m.role === 'user').map(m => m.en.toLowerCase()).join(' ');
    const used = new Set();
    for (const id of targetIds) {
      const w = ctx.getWordById(id);
      if (!w) continue;
      const base = w.w.toLowerCase();
      const stem = base.slice(0, Math.max(4, base.length - 2));
      if (userAll.includes(base) || (stem.length >= 4 && userAll.includes(stem))) used.add(id);
    }
    return used;
  }

  function startRoleplay() {
    if (!st.rpTargetIds.length) st.rpTargetIds = pickRecentOrSampleWords(3);
    const sc = ctx.data.grammar.scenarios[st.rpScenarioIdx] || ctx.data.grammar.scenarios[0];
    const firstWord = ctx.getWordById(st.rpTargetIds[0]);
    st.rpTurn = 0;
    st.rpMessages = [{
      role: 'assistant',
      en: sc.id === 'campus'
        ? `Hey, how is your project going this week? Any updates you'd like to share?`
        : sc.id === 'coffee'
        ? `Hey! Good to see you here. How has your week been treating you so far?`
        : sc.id === 'opinion'
        ? `I've been curious about this topic lately—what's your take on it?`
        : `Hi there! Tell me a little bit about what's on your mind today.`,
      zh: `开场：进入「${sc.title}」场景，试着用上目标词 ${firstWord ? firstWord.w : ''} 自然回答 1–2 句。`,
      tip: firstWord ? `可以顺手用上 "${firstWord.w}"（${firstWord.zh.slice(0, 10)}）` : ''
    }];
    render();
  }

  async function sendRoleplayReply() {
    const text = st.rpInput.trim();
    if (!text) return;
    const sc = ctx.data.grammar.scenarios[st.rpScenarioIdx] || ctx.data.grammar.scenarios[0];
    const targets = st.rpTargetIds.map(id => ctx.getWordById(id)).filter(Boolean);
    st.rpMessages.push({ role: 'user', en: text });
    st.rpInput = '';
    st.rpTurn += 1;

    const usedNow = [...getUsedTargetSet(st.rpMessages, st.rpTargetIds)];
    if (usedNow.length) ctx.store.recordOutput(usedNow);

    if (hasAiConfigured(ctx.store.state.cfg)) {
      st.rpBusy = true;
      render();
      try {
        const hist = st.rpMessages.map(m => ({ role: m.role, content: m.en }));
        const r = await replyRoleplayTurn(ctx.store.state.cfg, hist, targets, sc, st.rpTurn);
        st.rpMessages.push({
          role: 'assistant',
          en: r.replyEn,
          zh: r.replyZh,
          recast: r.recast,
          tip: r.tip
        });
        if (ctx.store.state.cfg.autoPlay && r.replyEn) ctx.audio.playSentence({}, r.replyEn);
      } catch (err) {
        pushOfflineRoleplayReply(targets, err.message);
      } finally {
        st.rpBusy = false;
        render();
      }
    } else {
      pushOfflineRoleplayReply(targets, '');
      render();
    }
  }

  function pushOfflineRoleplayReply(targets, errMsg) {
    const used = getUsedTargetSet(st.rpMessages, st.rpTargetIds);
    const unused = targets.filter(w => !used.has(w.id));
    const nextW = unused[0];
    let replyEn = '';
    let replyZh = '';
    let tip = '';

    if (st.rpTurn >= 3 || !nextW) {
      replyEn = `That makes total sense! You used ${used.size}/${targets.length} target words naturally in this short chat. Great practice!`;
      replyZh = `本轮 3 回合练习完成！你成功在对话里点亮了 ${used.size}/${targets.length} 个目标词。${errMsg ? '（AI 暂不可用，已切离线引导）' : '填 AI 密钥可解锁自由追问与逐句地道改写。'}`;
    } else {
      replyEn = `Interesting point! Could you tell me a bit more—maybe mention something related to "${nextW.w}"?`;
      replyZh = `追问（离线引导模式）：试着在下一句里自然带出 "${nextW.w}"（${nextW.zh}）${nextW.col ? `，比如搭配 ${nextW.col}` : ''}。`;
      tip = `下一句目标词：${nextW.w}`;
    }
    st.rpMessages.push({ role: 'assistant', en: replyEn, zh: replyZh, tip });
    if (ctx.store.state.cfg.autoPlay) ctx.audio.playSentence({}, replyEn);
  }

  function render() {
    const el = document.getElementById('view-speak');
    if (!el) return;

    el.innerHTML = `
      <div class="row-between" style="margin-bottom:14px">
        <div class="seg">
          <button class="seg-btn ${st.sub === 'shadow' ? 'active' : ''}" data-sub="shadow">影子跟读评测</button>
          <button class="seg-btn ${st.sub === 'sentence' ? 'active' : ''}" data-sub="sentence">微造句升级</button>
          <button class="seg-btn ${st.sub === 'roleplay' ? 'active' : ''}" data-sub="roleplay">带词 3 轮对话</button>
        </div>
      </div>
      <div id="speakSubBody"></div>
    `;

    el.querySelectorAll('.seg-btn[data-sub]').forEach(btn => {
      btn.addEventListener('click', () => {
        ctx.audio.stopSpeakingCapture();
        st.recording = false;
        st.sub = btn.dataset.sub;
        if (st.sub === 'roleplay' && !st.rpMessages.length) startRoleplay();
        else render();
      });
    });

    const body = el.querySelector('#speakSubBody');
    if (st.sub === 'shadow') renderShadowLab(body);
    else if (st.sub === 'sentence') renderSentenceLab(body);
    else renderRoleplayLab(body);
  }

  function renderShadowLab(body) {
    const w = ensureShadowWord();
    if (!w) return;
    const refSentence = w.sen ? stripBrackets(w.sen) : (w.col || w.w);
    const lens = ctx.store.state.cfg.showLens;

    body.innerHTML = `
      <div class="card">
        <div class="row-between">
          <div>
            <span class="pill pill-accent">Step 1 · 听清连读</span>
            <span class="pill">${esc(w.w)}</span>
          </div>
          <button class="btn btn-secondary btn-sm" id="btnNextShadow">换一句 ↻</button>
        </div>

        <div class="sentence-box" style="margin-top:14px">
          <div class="sentence-en">${renderConnectedSentenceHtml(w.sen || w.w, w.sf || w.w, lens)}</div>
          <div class="sentence-zh">${esc(w.szh || w.full || w.zh)}</div>
          <div class="row-wrap" style="margin-top:12px">
            <button class="btn btn-secondary btn-sm" id="btnShPlay10">🔊 1.0x 原声</button>
            <button class="btn btn-secondary btn-sm" id="btnShPlay075">🐢 0.75x 慢速拆解</button>
            <button class="btn btn-ghost btn-sm" id="btnShToggleLens">${lens ? '隐藏连读‿标尺' : '显示连读‿标尺'}</button>
          </div>
        </div>

        <div style="margin-top:18px;text-align:center">
          <div class="subtle" style="margin-bottom:10px">Step 2 · 模仿原声语调与连读节奏，大声跟读一遍</div>
          <div class="row-wrap" style="justify-content:center">
            <button class="mic-btn ${st.recording ? 'recording' : ''}" id="btnShMic">
              ${st.recording ? '⏹ 正在听你读（点击结束）' : '🎙 点击开始跟读打分'}
            </button>
            ${st.hasAudio ? `<button class="btn btn-secondary" id="btnShReplaySelf">▶ 回放我的声音</button>` : ''}
          </div>
          ${st.interim ? `<div class="subtle" style="margin-top:10px">实时识别：${esc(st.interim)}</div>` : ''}
          ${st.error ? `<div style="margin-top:10px;color:var(--bad);font-size:13px">${esc(st.error)}</div>` : ''}
        </div>

        ${st.grade ? `
          <div class="detail-block" style="margin-top:16px">
            <div class="row-between">
              <span class="pill ${st.grade.score >= 85 ? 'pill-ok' : st.grade.score >= 65 ? 'pill-warn' : 'pill-bad'}">
                发音匹配度 ${st.grade.score}%
              </span>
              <span class="subtle">${st.grade.targetHit ? '✓ 核心词清晰命中' : '✗ 核心词未识别到'}</span>
            </div>
            <div class="grade-tokens">
              ${st.grade.tokens.map(t => `<span class="g-tok ${t.status}">${esc(t.word)}</span>`).join('')}
            </div>
            <div class="subtle" style="margin-top:8px">${esc(st.grade.tip)}</div>
          </div>
        ` : ''}

        <details style="margin-top:14px">
          <summary class="subtle" style="cursor:pointer">无麦克风环境？点此用文字听写/默写自测</summary>
          <div class="row" style="margin-top:8px">
            <input id="inpTypedShadow" class="input" placeholder="听完原声后把整句敲出来核对…" value="${esc(st.typedSim)}">
            <button class="btn btn-secondary btn-sm" id="btnGradeTyped">核对</button>
          </div>
        </details>
      </div>
    `;

    body.querySelector('#btnNextShadow')?.addEventListener('click', () => {
      const pool = ctx.data.cet6.words;
      const next = pool[Math.floor(Math.random() * pool.length)];
      st.shadowWordId = next.id;
      st.grade = null;
      st.interim = '';
      st.error = '';
      st.hasAudio = false;
      render();
      ctx.audio.playSentence(next);
    });

    body.querySelector('#btnShPlay10')?.addEventListener('click', () => ctx.audio.playSentence(w, '', { rate: 1.0 }));
    body.querySelector('#btnShPlay075')?.addEventListener('click', () => ctx.audio.playSentence(w, '', { rate: 0.75 }));
    body.querySelector('#btnShToggleLens')?.addEventListener('click', () => {
      ctx.store.updateCfg({ showLens: !lens });
      render();
    });
    body.querySelector('#btnShReplaySelf')?.addEventListener('click', () => ctx.audio.playOwnRecording());

    body.querySelectorAll('.tok[data-lookup]').forEach(tok => {
      tok.addEventListener('click', () => ctx.openWordLookupModal(tok.dataset.lookup));
    });

    body.querySelector('#btnShMic')?.addEventListener('click', () => {
      if (st.recording) {
        ctx.audio.stopSpeakingCapture();
        st.recording = false;
        render();
        return;
      }
      st.recording = true;
      st.interim = '';
      st.error = '';
      st.grade = null;
      st.hasAudio = false;
      render();
      ctx.audio.startSpeakingCapture({
        onInterim: t => { st.interim = t; render(); },
        onAudioReady: () => { st.hasAudio = true; render(); },
        onError: err => { st.recording = false; st.error = err; render(); },
        onFinal: text => {
          st.recording = false;
          if (text) {
            st.grade = gradeSpokenAttempt(refSentence, text, w.sf || w.w);
            ctx.store.recordSpoken(w.id, st.grade.score);
          } else if (!st.error) {
            st.error = '没有听到清晰语音，请靠近麦克风重试。';
          }
          render();
        }
      });
    });

    body.querySelector('#inpTypedShadow')?.addEventListener('input', e => { st.typedSim = e.target.value; });
    body.querySelector('#btnGradeTyped')?.addEventListener('click', () => {
      if (!st.typedSim.trim()) return;
      st.grade = gradeSpokenAttempt(refSentence, st.typedSim, w.sf || w.w);
      ctx.store.recordSpoken(w.id, st.grade.score);
      render();
    });
  }

  function renderSentenceLab(body) {
    if (!st.sentTargetIds.length) st.sentTargetIds = pickRecentOrSampleWords(3);
    const targets = st.sentTargetIds.map(id => ctx.getWordById(id)).filter(Boolean);
    const scenarios = ctx.data.grammar.scenarios;
    const sc = scenarios[st.sentScenarioIdx] || scenarios[0];

    body.innerHTML = `
      <div class="card">
        <div class="row-between">
          <div class="card-title">把刚背的词直接放进真实场景造句</div>
          <button class="btn btn-secondary btn-sm" id="btnRefreshTargets">换一组词 ↻</button>
        </div>

        <div class="row-wrap" style="margin:12px 0">
          ${scenarios.map((s, i) => `
            <button class="pill ${i === st.sentScenarioIdx ? 'pill-accent' : ''}" data-sc-idx="${i}">${esc(s.title)}</button>
          `).join('')}
        </div>

        <div class="detail-block" style="margin-bottom:12px">
          <div class="subtle">${esc(sc.tag)} · ${esc(sc.prompt)}</div>
          <div class="row-wrap" style="margin-top:8px">
            ${targets.map(w => `<span class="pill pill-info"><strong>${esc(w.w)}</strong> · ${esc(w.zh.slice(0, 12))}</span>`).join('')}
          </div>
        </div>

        <textarea id="labSentInput" class="textarea" placeholder="${esc(sc.starter)}">${esc(st.sentInput)}</textarea>

        <div class="row-wrap" style="margin-top:12px">
          <button class="btn btn-primary" id="btnLabSentEval" ${st.sentBusy ? 'disabled' : ''}>
            ${st.sentBusy ? '点评升级中…' : '评测并地道改写'}
          </button>
          <button class="btn btn-secondary" id="btnLabSentMic">🎙 开口说出</button>
        </div>

        ${st.sentResult ? `
          <div class="detail-block" style="margin-top:14px">
            <div class="row-between">
              <span class="pill pill-ok">评分 ${st.sentResult.score}</span>
              ${st.sentResult.natural ? `<button class="btn-ghost btn-sm" id="btnPlayLabUpgrade">🔊 听地道版</button>` : ''}
            </div>
            <div style="margin-top:8px;font-weight:650">${esc(st.sentResult.verdict)}</div>
            ${st.sentResult.natural ? `<div style="margin-top:8px"><div class="detail-label">口语地道版</div><div style="font-family:var(--font-serif);font-size:17px">${esc(st.sentResult.natural)}</div></div>` : ''}
            ${st.sentResult.cet6 ? `<div style="margin-top:8px"><div class="detail-label">六级高分版</div><div style="font-family:var(--font-serif);font-size:16.5px">${esc(st.sentResult.cet6)}</div></div>` : ''}
            ${st.sentResult.why ? `<div class="subtle" style="margin-top:8px">${esc(st.sentResult.why)}</div>` : ''}
          </div>
        ` : ''}
      </div>
    `;

    body.querySelectorAll('[data-sc-idx]').forEach(b => {
      b.addEventListener('click', () => { st.sentScenarioIdx = Number(b.dataset.scIdx); render(); });
    });
    body.querySelector('#btnRefreshTargets')?.addEventListener('click', () => {
      st.sentTargetIds = pickRecentOrSampleWords(3);
      st.sentResult = null;
      render();
    });
    body.querySelector('#labSentInput')?.addEventListener('input', e => { st.sentInput = e.target.value; });
    body.querySelector('#btnPlayLabUpgrade')?.addEventListener('click', () => {
      if (st.sentResult?.natural) ctx.audio.playSentence({}, st.sentResult.natural);
    });
    body.querySelector('#btnLabSentMic')?.addEventListener('click', () => {
      ctx.toast('请开口说你的英文句子…');
      ctx.audio.startSpeakingCapture({
        onInterim: t => { st.sentInput = t; const ta = body.querySelector('#labSentInput'); if (ta) ta.value = t; },
        onFinal: t => { if (t) { st.sentInput = t; render(); } },
        onError: err => ctx.toast(err)
      });
    });
    body.querySelector('#btnLabSentEval')?.addEventListener('click', async () => {
      const txt = st.sentInput.trim();
      if (txt.length < 4) return ctx.toast('请先输入或说一句英文');
      const low = txt.toLowerCase();
      const used = targets.filter(w => low.includes(w.w.toLowerCase()));
      if (hasAiConfigured(ctx.store.state.cfg)) {
        st.sentBusy = true;
        render();
        try {
          const r = await evaluateOutputSentence(ctx.store.state.cfg, txt, targets, sc.title);
          st.sentResult = r;
          ctx.store.recordOutput(used.length ? used.map(x => x.id) : targets.slice(0, 1).map(x => x.id));
        } catch (err) {
          st.sentResult = { score: 75, verdict: '已记录你的句子', why: `AI 请求失败（${err.message}），已本地保存输出记录。` };
        } finally {
          st.sentBusy = false;
          render();
        }
      } else {
        st.sentResult = {
          score: Math.min(92, 60 + used.length * 15),
          verdict: used.length ? `成功激活了 ${used.length} 个目标词！` : '句子已记录，试着直接嵌入上方目标词！',
          why: '在「设置」填入 AI 密钥后，可一键获得母语日常地道改写 + 六级高分升级版。'
        };
        ctx.store.recordOutput(used.length ? used.map(x => x.id) : targets.slice(0, 1).map(x => x.id));
        render();
      }
    });
  }

  function renderRoleplayLab(body) {
    if (!st.rpTargetIds.length) st.rpTargetIds = pickRecentOrSampleWords(3);
    const targets = st.rpTargetIds.map(id => ctx.getWordById(id)).filter(Boolean);
    const usedSet = getUsedTargetSet(st.rpMessages, st.rpTargetIds);
    const scenarios = ctx.data.grammar.scenarios;
    const sc = scenarios[st.rpScenarioIdx] || scenarios[0];

    body.innerHTML = `
      <div class="card">
        <div class="row-between">
          <div>
            <div class="card-title">带词实战 3 轮微对话</div>
            <div class="subtle">${esc(sc.title)} · 聊天中用出目标词即自动点亮绿标</div>
          </div>
          <button class="btn btn-secondary btn-sm" id="btnRpReset">重新开局</button>
        </div>

        <div class="row-wrap" style="margin:12px 0">
          ${targets.map(w => `
            <span class="target-badge ${usedSet.has(w.id) ? 'used' : ''}">
              ${usedSet.has(w.id) ? '✓' : '○'} ${esc(w.w)}
            </span>
          `).join('')}
        </div>

        <div class="chat-box" id="rpChatBox">
          ${st.rpMessages.map((m, idx) => `
            <div class="bubble ${m.role === 'user' ? 'user' : 'ai'}">
              <div style="font-family:var(--font-serif);font-size:15.5px">${esc(m.en)}</div>
              ${m.zh ? `<div class="subtle" style="margin-top:4px;${m.role === 'user' ? 'color:rgba(255,255,255,.8)' : ''}">${esc(m.zh)}</div>` : ''}
              ${m.recast ? `<div style="margin-top:6px;font-size:12.5px;color:var(--ok)">更地道说法：${esc(m.recast)}</div>` : ''}
              ${m.tip ? `<div class="subtle" style="margin-top:4px">💡 ${esc(m.tip)}</div>` : ''}
              ${m.role === 'assistant' ? `<button class="btn-ghost btn-sm" style="height:26px;padding:0 6px;margin-top:4px" data-play-msg="${idx}">🔊 朗读</button>` : ''}
            </div>
          `).join('')}
        </div>

        <div class="row" style="margin-top:12px">
          <input id="rpInput" class="input" placeholder="用英文回复（尽量带入上方未点亮的词）…" value="${esc(st.rpInput)}">
          <button class="btn btn-secondary btn-sm" id="btnRpMic" title="语音输入">🎙</button>
          <button class="btn btn-primary btn-sm" id="btnRpSend" ${st.rpBusy ? 'disabled' : ''}>${st.rpBusy ? '…' : '发送'}</button>
        </div>
      </div>
    `;

    const box = body.querySelector('#rpChatBox');
    if (box) box.scrollTop = box.scrollHeight;

    body.querySelector('#btnRpReset')?.addEventListener('click', () => {
      st.rpTargetIds = pickRecentOrSampleWords(3);
      st.rpScenarioIdx = (st.rpScenarioIdx + 1) % scenarios.length;
      startRoleplay();
    });
    body.querySelectorAll('[data-play-msg]').forEach(btn => {
      btn.addEventListener('click', () => {
        const m = st.rpMessages[Number(btn.dataset.playMsg)];
        if (m?.en) ctx.audio.playSentence({}, m.en);
      });
    });
    const inp = body.querySelector('#rpInput');
    inp?.addEventListener('input', e => { st.rpInput = e.target.value; });
    inp?.addEventListener('keydown', e => { if (e.key === 'Enter') sendRoleplayReply(); });
    body.querySelector('#btnRpSend')?.addEventListener('click', sendRoleplayReply);
    body.querySelector('#btnRpMic')?.addEventListener('click', () => {
      ctx.toast('请开口说你的英文回复…');
      ctx.audio.startSpeakingCapture({
        onInterim: t => { st.rpInput = t; if (inp) inp.value = t; },
        onFinal: t => { if (t) { st.rpInput = t; render(); } },
        onError: err => ctx.toast(err)
      });
    });
  }

  return {
    render,
    openWithWord,
    openRoleplayWithWords
  };
}
