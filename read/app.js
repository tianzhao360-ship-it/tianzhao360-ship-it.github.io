/* 静读 · 主应用逻辑 v1.0.0 */
(function () {
  'use strict';

  const APP_VERSION = 'v1.0.0';
  const CACHE_NAME = 'jingdu-v1';
  const STORE_KEY = 'jingdu_state_v1';
  const MX_BOOK_ID = 'maoxuan-7';

  const THEMES = [
    { id: 'paper', name: '宣纸', color: '#f5efe3' },
    { id: 'light', name: '象牙', color: '#fafaf8' },
    { id: 'green', name: '护眼', color: '#e4eee1' },
    { id: 'dark', name: '深夜', color: '#111111' }
  ];
  const TTS_RATES = [0.85, 1.0, 1.15, 1.3, 1.5];
  const TTS_TIMERS = [0, 15, 30, 60];

  const DEFAULT_STATE = {
    cfg: {
      theme: 'paper',
      font: 'serif',
      size: 19,
      lh: 1.88,
      pad: 22,
      mode: 'scroll', // 'scroll' | 'page'
      ttsRate: 1.0
    },
    lastBookId: MX_BOOK_ID,
    // progress[bookId] = { artId, vol, paraIdx, scrollRatio, pageIdx, updatedAt }
    progress: {},
    // readSet[bookId] = { [artId]: true }
    readSet: {},
    // notes = [{ id, type:'highlight'|'bookmark', bookId, bookTitle, artId, artTitle, vol, paraIdx, color, quote, note, createdAt }]
    notes: [],
    // log = { 'YYYY-MM-DD': seconds }
    log: {},
    hintSeen: false
  };

  /* ---------- 状态与工具 ---------- */
  let S = loadState();
  let mxCatalog = null;
  const mxVolCache = new Map(); // volNum -> { vol, articles }
  let localBooksMeta = [];
  const localBookCache = new Map(); // bookId -> full book record

  // 当前阅读器会话上下文
  const R = {
    open: false,
    bookId: null,
    bookTitle: '',
    isMx: true,
    flatList: [],      // [{ id, vol, title, date, year, mins, official, volLabel }]
    curIdx: 0,
    article: null,
    menuOpen: false,
    // 翻页模式状态
    pageIdx: 0,
    pageTotal: 1,
    pageWidth: 0,
    touchStartX: 0,
    touchStartY: 0,
    // 长按检测
    longPressTimer: null,
    longPressed: false,
    // 听书状态
    ttsActive: false,
    ttsPaused: false,
    ttsParaIdx: 0,
    ttsTimerMin: 0,
    ttsTimerEndAt: 0,
    ttsCountdownId: null,
    // 阅读计时
    tickId: null,
    lastTickAt: 0
  };

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad2 = (n) => String(n).padStart(2, '0');
  const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

  function loadState() {
    let raw = {};
    try {
      raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    } catch (_) {}
    const merged = Object.assign({}, DEFAULT_STATE, raw);
    merged.cfg = Object.assign({}, DEFAULT_STATE.cfg, raw.cfg || {});
    merged.progress = raw.progress || {};
    merged.readSet = raw.readSet || {};
    merged.notes = Array.isArray(raw.notes) ? raw.notes : [];
    merged.log = raw.log || {};
    return merged;
  }

  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(S));
    } catch (_) {}
  }

  let toastTimer = null;
  function toast(msg, ms = 2200) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-on'), ms);
  }

  function stripNoteTokens(str) {
    return String(str || '').replace(/\{\{n:\d+\}\}/g, '');
  }

  /* ---------- 主题与排版应用 ---------- */
  function applyVisualSettings() {
    const cfg = S.cfg;
    const html = document.documentElement;
    html.setAttribute('data-theme', cfg.theme);
    html.setAttribute('data-font', cfg.font);
    html.style.setProperty('--reader-size', cfg.size + 'px');
    html.style.setProperty('--reader-lh', String(cfg.lh));
    html.style.setProperty('--reader-pad', cfg.pad + 'px');

    const tObj = THEMES.find((t) => t.id === cfg.theme) || THEMES[0];
    const meta = $('#metaTheme');
    if (meta) meta.setAttribute('content', tObj.color);
    const lbl = $('#themeBtnLabel');
    if (lbl) lbl.textContent = tObj.name;
    const mlbl = $('#modeBtnLabel');
    if (mlbl) mlbl.textContent = cfg.mode === 'page' ? '翻页' : '滚读';
  }

  /* ---------- 数据加载（毛选目录 / 分卷 / 本地书） ---------- */
  async function loadMxCatalog() {
    if (mxCatalog) return mxCatalog;
    const res = await fetch('/read/data/catalog.json');
    if (!res.ok) throw new Error('书库目录加载失败');
    mxCatalog = await res.json();
    return mxCatalog;
  }

  async function loadMxVol(volNum) {
    if (mxVolCache.has(volNum)) return mxVolCache.get(volNum);
    const res = await fetch(`/read/data/vol-${volNum}.json`);
    if (!res.ok) throw new Error(`第 ${volNum} 卷加载失败`);
    const data = await res.json();
    mxVolCache.set(volNum, data);
    return data;
  }

  function getMxFlatList() {
    if (!mxCatalog) return [];
    const list = [];
    mxCatalog.vols.forEach((v) => {
      v.items.forEach((it) => {
        list.push({
          id: it.id,
          vol: v.vol,
          volLabel: v.label,
          official: v.official,
          edition: v.edition,
          title: it.title,
          date: it.date,
          year: it.year,
          mins: it.mins,
          chars: it.chars,
          sub: it.sub
        });
      });
    });
    return list;
  }

  async function refreshLocalBooks() {
    try {
      localBooksMeta = await window.JingduDB.listLocalBooks();
    } catch (_) {
      localBooksMeta = [];
    }
  }

  /* ---------- Tab 导航 ---------- */
  function switchTab(tabId) {
    $$('.tab-view').forEach((el) => el.classList.toggle('is-active', el.id === 'tab-' + tabId));
    $$('#bottomNav .nav-item').forEach((btn) => btn.classList.toggle('is-on', btn.dataset.tab === tabId));
    if (tabId === 'shelf') renderShelf();
    if (tabId === 'notes') renderNotesTab();
    if (tabId === 'me') renderMeTab();
  }

  /* ---------- Tab 1：书架 ---------- */
  function getBookProgressSummary(bookId, totalCount) {
    const readMap = S.readSet[bookId] || {};
    const done = Object.keys(readMap).length;
    const pct = totalCount ? Math.min(100, Math.round((done / totalCount) * 100)) : 0;
    return { done, pct };
  }

  function renderShelf() {
    const totalBooks = 1 + localBooksMeta.length;
    $('#shelfCount').textContent = `共 ${totalBooks} 本`;

    // 继续阅读卡片
    const wrap = $('#continueCardWrap');
    const lastId = S.lastBookId || MX_BOOK_ID;
    const lastProg = S.progress[lastId];
    let contTitle = '毛泽东选集（全七卷）';
    let contMeta = '官方 1–5 卷完整版 · 附静火版第 6–7 卷';
    let isLocalLast = false;

    if (lastId === MX_BOOK_ID && mxCatalog) {
      if (lastProg && lastProg.artId) {
        const flat = getMxFlatList();
        const found = flat.find((x) => x.id === lastProg.artId);
        if (found) {
          contMeta = `${found.volLabel} · ${found.title}`;
        }
      } else {
        contMeta = '从《中国社会各阶级的分析》开始品读';
      }
    } else if (lastId !== MX_BOOK_ID) {
      const lb = localBooksMeta.find((b) => b.bookId === lastId);
      if (lb) {
        isLocalLast = true;
        contTitle = lb.title;
        contMeta = lastProg?.artTitle ? `上次读到：${lastProg.artTitle}` : `共 ${lb.totalArticles} 章`;
      }
    }

    wrap.innerHTML = `
      <div class="continue-card" id="continueCardBtn" role="button" tabindex="0">
        <div class="mini-cover ${isLocalLast ? 'user-book' : ''}">
          <span class="mini-cover-tag">${esc(isLocalLast ? contTitle.slice(0, 4) : '毛选全集')}</span>
        </div>
        <div class="continue-info">
          <div class="continue-kicker">${lastProg ? '继续阅读' : '开始第一卷'}</div>
          <div class="continue-title">${esc(contTitle)}</div>
          <div class="continue-meta">${esc(contMeta)}</div>
        </div>
        <span class="continue-go">${lastProg ? '续读' : '阅读'}</span>
      </div>
    `;
    $('#continueCardBtn').addEventListener('click', () => {
      const targetBook = isLocalLast ? lastId : MX_BOOK_ID;
      openBook(targetBook);
    });

    // 书架网格
    const mxTotal = mxCatalog ? mxCatalog.totalArticles : 392;
    const mxSum = getBookProgressSummary(MX_BOOK_ID, mxTotal);
    const cards = [];

    cards.push(`
      <article class="book-card">
        <div class="book-cover mx-cover" data-open-book="${MX_BOOK_ID}">
          <div class="mx-frame"></div>
          <div class="mx-slip"><div class="mx-slip-text">毛泽东选集</div></div>
          <div class="mx-cover-foot">
            全七卷无删减
            <small>官方1–5 · 静火6–7</small>
          </div>
        </div>
        <div class="book-name">毛泽东选集（全七卷）</div>
        <div class="book-sub-row">
          <span>已读 ${mxSum.done}/${mxTotal} 篇</span>
          <span>${mxSum.pct}%</span>
        </div>
        <div class="book-prog-bar"><i style="width:${mxSum.pct}%"></i></div>
      </article>
    `);

    localBooksMeta.forEach((b) => {
      const sum = getBookProgressSummary(b.bookId, b.totalArticles);
      cards.push(`
        <article class="book-card">
          <div class="book-cover local-cover" style="background:${b.coverBg}" data-open-book="${esc(b.bookId)}">
            <button type="button" class="book-del-btn" data-del-book="${esc(b.bookId)}" aria-label="删除书籍">✕</button>
            <span class="local-cover-badge">${esc(b.format || 'BOOK')}</span>
            <div class="local-cover-title">${esc(b.title)}</div>
            <div class="local-cover-meta">${b.totalArticles} 章 · ${Math.max(1, Math.round(b.totalChars / 10000))} 万字</div>
          </div>
          <div class="book-name">${esc(b.title)}</div>
          <div class="book-sub-row">
            <span>已读 ${sum.done}/${b.totalArticles} 章</span>
            <span>${sum.pct}%</span>
          </div>
          <div class="book-prog-bar"><i style="width:${sum.pct}%"></i></div>
        </article>
      `);
    });

    const grid = $('#bookGrid');
    grid.innerHTML = cards.join('');
    $$('[data-open-book]', grid).forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-del-book]')) return;
        openBook(el.dataset.openBook);
      });
    });
    $$('[data-del-book]', grid).forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const bid = btn.dataset.delBook;
        const target = localBooksMeta.find((x) => x.bookId === bid);
        if (!confirm(`确定从书架移除《${target ? target.title : '这本书'}》吗？`)) return;
        await window.JingduDB.deleteLocalBook(bid);
        localBookCache.delete(bid);
        delete S.progress[bid];
        if (S.lastBookId === bid) S.lastBookId = MX_BOOK_ID;
        saveState();
        await refreshLocalBooks();
        renderShelf();
        toast('已移除书籍');
      });
    });
  }

  /* ---------- 打开书籍与阅读器 ---------- */
  async function openBook(bookId, jumpArtId = null, jumpParaIdx = null) {
    try {
      if (bookId === MX_BOOK_ID) {
        await loadMxCatalog();
        R.isMx = true;
        R.bookId = MX_BOOK_ID;
        R.bookTitle = '毛泽东选集';
        R.flatList = getMxFlatList();
      } else {
        let book = localBookCache.get(bookId);
        if (!book) {
          book = await window.JingduDB.getLocalBook(bookId);
          if (!book) {
            toast('未找到该本地书籍');
            return;
          }
          localBookCache.set(bookId, book);
        }
        R.isMx = false;
        R.bookId = bookId;
        R.bookTitle = book.title;
        R.flatList = book.articles.map((a) => ({
          id: a.id,
          vol: 1,
          volLabel: '目录',
          official: true,
          edition: book.format,
          title: a.title,
          date: '',
          year: null,
          mins: a.mins,
          chars: a.chars
        }));
      }

      const saved = S.progress[bookId];
      const targetArtId = jumpArtId || (saved && saved.artId) || R.flatList[0].id;
      let idx = R.flatList.findIndex((x) => x.id === targetArtId);
      if (idx < 0) idx = 0;

      S.lastBookId = bookId;
      saveState();

      $('#readerView').hidden = false;
      R.open = true;
      setMenuOpen(false);
      startReadingTimer();

      const restorePos = jumpArtId ? null : saved;
      await renderArticleAt(idx, { restorePos, jumpParaIdx });

      if (!S.hintSeen) {
        S.hintSeen = true;
        saveState();
        toast('轻点中间呼出菜单 · 长按或双击段落可划线写笔记', 3400);
      }
    } catch (err) {
      toast(err.message || '打开书籍失败');
    }
  }

  function closeReader() {
    stopTts();
    stopReadingTimer();
    saveCurrentProgress();
    R.open = false;
    setMenuOpen(false);
    $('#readerView').hidden = true;
    renderShelf();
  }

  async function fetchArticleObj(metaItem) {
    if (R.isMx) {
      const volData = await loadMxVol(metaItem.vol);
      return volData.articles.find((a) => a.id === metaItem.id);
    }
    const book = localBookCache.get(R.bookId) || (await window.JingduDB.getLocalBook(R.bookId));
    return book.articles.find((a) => a.id === metaItem.id);
  }

  function formatParaHtml(rawText, notesDict) {
    const escaped = esc(rawText);
    return escaped.replace(/\{\{n:(\d+)\}\}/g, (_, num) => {
      if (notesDict && notesDict[num]) {
        return `<button type="button" class="fn-ref" data-fn="${num}" aria-label="查看注释 ${num}">[${num}]</button>`;
      }
      return '';
    });
  }

  function getArticleNotesMap(bookId, artId) {
    const map = new Map(); // paraIdx -> noteItem (prefer highlight)
    S.notes.forEach((n) => {
      if (n.bookId === bookId && n.artId === artId && n.type === 'highlight') {
        map.set(n.paraIdx, n);
      }
    });
    return map;
  }

  function hasBookmarkHere(bookId, artId) {
    return S.notes.some((n) => n.type === 'bookmark' && n.bookId === bookId && n.artId === artId);
  }

  async function renderArticleAt(idx, opts = {}) {
    if (idx < 0 || idx >= R.flatList.length) return;
    stopTts();
    R.curIdx = idx;
    const meta = R.flatList[idx];
    const art = await fetchArticleObj(meta);
    if (!art) {
      toast('篇章内容加载失败');
      return;
    }
    R.article = art;

    // 顶部栏与状态栏
    $('#rTopBook').textContent = R.bookTitle;
    $('#rTopChap').textContent = R.isMx ? `${meta.volLabel} · ${art.title}` : art.title;
    $('#microTitle').textContent = art.title;
    $('#prevChapBtn').disabled = idx === 0;
    $('#nextChapBtn').disabled = idx === R.flatList.length - 1;
    $('#rBookmarkBtn').classList.toggle('is-active', hasBookmarkHere(R.bookId, art.id));

    const hlMap = getArticleNotesMap(R.bookId, art.id);
    const parts = [];

    // 篇头
    const volTag = R.isMx
      ? `<span class="art-vol-tag ${meta.official ? '' : 'is-unofficial'}">${esc(meta.volLabel)} · ${meta.official ? '官方完整版' : '静火版（民间续编）'}</span>`
      : '';
    const subPara = art.paras.length && typeof art.paras[0] === 'object' && art.paras[0].t === 'sub' ? art.paras[0].c : '';
    const dateLine = art.date ? `<p class="art-date">${esc(art.date)} · 约 ${art.mins} 分钟读完</p>` : `<p class="art-date">约 ${art.mins} 分钟读完</p>`;

    parts.push(`
      <div class="art-head">
        ${volTag}
        <h1 class="art-title">${esc(art.title)}</h1>
        ${subPara ? `<p class="art-sub">${esc(subPara)}</p>` : ''}
        ${dateLine}
      </div>
    `);

    // 题解
    if (art.intro) {
      parts.push(`
        <aside class="art-intro">
          <span class="art-intro-label">题解</span>
          ${formatParaHtml(art.intro, art.notes).replace(/\n/g, '<br>')}
        </aside>
      `);
    }

    // 正文段落
    art.paras.forEach((p, pIdx) => {
      if (typeof p === 'object') {
        if (p.t === 'sub') return;
        parts.push(`<h2 class="art-h" data-pidx="${pIdx}">${formatParaHtml(p.c, art.notes)}</h2>`);
      } else {
        const hl = hlMap.get(pIdx);
        const hlCls = hl ? ` hl-${hl.color || 'yellow'}` : '';
        const noteDot = hl && hl.note ? `<span class="p-note-dot" data-open-note="${esc(hl.id)}">注</span>` : '';
        parts.push(`<p class="art-p${hlCls}" data-pidx="${pIdx}">${formatParaHtml(p, art.notes)}${noteDot}</p>`);
      }
    });

    if (art.src) {
      parts.push(`<p class="art-source">—— ${esc(art.src)}</p>`);
    }

    // 文末原版注释完整区（确保 100% 注释可查阅）
    const noteKeys = Object.keys(art.notes || {}).sort((a, b) => Number(a) - Number(b));
    if (noteKeys.length) {
      const itemsHtml = noteKeys.map((k) => `<p class="art-note-item"><span class="art-note-num">〔${esc(k)}〕</span>${esc(art.notes[k]).replace(/\n/g, '<br>')}</p>`).join('');
      parts.push(`
        <details class="art-notes-box">
          <summary>本篇原版注释（共 ${noteKeys.length} 条，正文中点标号可直接弹窗）</summary>
          ${itemsHtml}
        </details>
      `);
    }

    // 滚读模式篇末跳转按钮
    parts.push(`
      <div class="art-end-nav">
        <button type="button" id="endPrevBtn" ${idx === 0 ? 'disabled' : ''}>上一篇</button>
        <button type="button" class="primary" id="endNextBtn">${idx === R.flatList.length - 1 ? '已读完全书' : '读完 · 下一篇'}</button>
      </div>
    `);

    const canvas = $('#readerCanvas');
    canvas.innerHTML = parts.join('');
    canvas.style.transform = '';

    // 绑定篇末按钮
    $('#endPrevBtn', canvas)?.addEventListener('click', () => renderArticleAt(R.curIdx - 1));
    $('#endNextBtn', canvas)?.addEventListener('click', () => {
      markCurrentRead();
      if (R.curIdx < R.flatList.length - 1) {
        renderArticleAt(R.curIdx + 1);
      } else {
        toast('恭喜！已读完本册最后一篇');
      }
    });

    // 应用阅读模式（滚读 / 翻页）并定位
    applyReaderModeLayout();

    const body = $('#readerBody');
    if (opts.jumpParaIdx != null) {
      scrollToPara(opts.jumpParaIdx, true);
    } else if (S.cfg.mode === 'page') {
      const targetPage = opts.toLastPage ? R.pageTotal - 1 : (opts.restorePos?.pageIdx || 0);
      goToPage(Math.max(0, Math.min(R.pageTotal - 1, targetPage)), false);
    } else {
      const maxScroll = Math.max(0, body.scrollHeight - body.clientHeight);
      const ratio = opts.restorePos?.scrollRatio || 0;
      body.scrollTop = Math.round(maxScroll * ratio);
      updateScrollProgressUi();
    }

    saveCurrentProgress();
  }

  function markCurrentRead() {
    if (!R.bookId || !R.article) return;
    if (!S.readSet[R.bookId]) S.readSet[R.bookId] = {};
    S.readSet[R.bookId][R.article.id] = true;
    saveState();
  }

  /* ---------- 滚读 / 左右翻页模式布局 ---------- */
  function applyReaderModeLayout() {
    const view = $('#readerView');
    const body = $('#readerBody');
    const canvas = $('#readerCanvas');
    const footer = $('#pageFooterBar');
    const isPage = S.cfg.mode === 'page';

    view.classList.toggle('mode-page', isPage);
    footer.hidden = !isPage;
    $('#modeBtnLabel').textContent = isPage ? '翻页' : '滚读';

    if (isPage) {
      const w = body.clientWidth || window.innerWidth;
      const h = body.clientHeight || (window.innerHeight - 64);
      R.pageWidth = w;
      canvas.style.columnWidth = w + 'px';
      canvas.style.height = h + 'px';
      canvas.style.transform = 'translateX(0px)';
      // 触发重排以读取真实总列宽
      const totalW = canvas.scrollWidth;
      R.pageTotal = Math.max(1, Math.round(totalW / w));
      R.pageIdx = Math.max(0, Math.min(R.pageTotal - 1, R.pageIdx));
      goToPage(R.pageIdx, false);
    } else {
      canvas.style.columnWidth = '';
      canvas.style.height = '';
      canvas.style.transform = '';
      updateScrollProgressUi();
    }
  }

  function goToPage(pIdx, animate = true) {
    const canvas = $('#readerCanvas');
    if (pIdx < 0) {
      if (R.curIdx > 0) {
        renderArticleAt(R.curIdx - 1, { toLastPage: true });
      } else {
        toast('已经是第一页');
      }
      return;
    }
    if (pIdx >= R.pageTotal) {
      markCurrentRead();
      if (R.curIdx < R.flatList.length - 1) {
        renderArticleAt(R.curIdx + 1);
      } else {
        toast('已读到全书最后一页');
      }
      return;
    }
    R.pageIdx = pIdx;
    canvas.style.transition = animate ? '' : 'none';
    canvas.style.transform = `translateX(${-pIdx * R.pageWidth}px)`;
    if (!animate) {
      void canvas.offsetWidth;
      canvas.style.transition = '';
    }
    const pct = R.pageTotal > 1 ? Math.round(((pIdx + 1) / R.pageTotal) * 100) : 100;
    $('#microProgress').textContent = `${pIdx + 1}/${R.pageTotal}`;
    $('#pageVolLabel').textContent = R.isMx ? R.flatList[R.curIdx].volLabel : R.bookTitle;
    $('#pageNumLabel').textContent = `${pIdx + 1} / ${R.pageTotal} (${pct}%)`;
    $('#chapSlider').value = String(pct);
    if (pIdx === R.pageTotal - 1) markCurrentRead();
    saveCurrentProgress();
  }

  function updateScrollProgressUi() {
    const body = $('#readerBody');
    const maxScroll = Math.max(1, body.scrollHeight - body.clientHeight);
    const ratio = Math.max(0, Math.min(1, body.scrollTop / maxScroll));
    const pct = Math.round(ratio * 100);
    $('#microProgress').textContent = pct + '%';
    $('#chapSlider').value = String(pct);
    if (ratio >= 0.88) markCurrentRead();
  }

  function scrollToPara(paraIdx, flash = false) {
    const el = $(`[data-pidx="${paraIdx}"]`, $('#readerCanvas'));
    if (!el) return;
    if (S.cfg.mode === 'page') {
      const targetPage = Math.max(0, Math.min(R.pageTotal - 1, Math.floor(el.offsetLeft / Math.max(1, R.pageWidth))));
      goToPage(targetPage, true);
    } else {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (flash) {
      el.classList.remove('is-flash');
      void el.offsetWidth;
      el.classList.add('is-flash');
    }
  }

  function saveCurrentProgress() {
    if (!R.bookId || !R.article) return;
    const body = $('#readerBody');
    const maxScroll = Math.max(1, body.scrollHeight - body.clientHeight);
    const scrollRatio = S.cfg.mode === 'page'
      ? (R.pageTotal > 1 ? R.pageIdx / (R.pageTotal - 1) : 0)
      : Math.max(0, Math.min(1, body.scrollTop / maxScroll));

    S.progress[R.bookId] = {
      artId: R.article.id,
      artTitle: R.article.title,
      vol: R.article.vol,
      scrollRatio,
      pageIdx: R.pageIdx,
      updatedAt: Date.now()
    };
    saveState();
  }

  function setMenuOpen(open) {
    R.menuOpen = open;
    $('#readerView').classList.toggle('menu-open', open);
  }

  /* ---------- 抽屉基础设施 ---------- */
  function openSheet(html) {
    const bd = $('#sheetBackdrop');
    const panel = $('#sheetPanel');
    panel.innerHTML = html;
    panel.scrollTop = 0;
    bd.hidden = false;
  }

  function closeSheet() {
    $('#sheetBackdrop').hidden = true;
    $('#sheetPanel').innerHTML = '';
  }

  /* ---------- 注脚弹窗 ---------- */
  function openFootnoteSheet(numKey) {
    if (!R.article || !R.article.notes) return;
    const keys = Object.keys(R.article.notes).sort((a, b) => Number(a) - Number(b));
    let cur = keys.indexOf(String(numKey));
    if (cur < 0) cur = 0;

    function draw() {
      const k = keys[cur];
      const text = R.article.notes[k] || '';
      openSheet(`
        <div class="sheet-head">
          <h3>原版注释 〔${esc(k)}〕</h3>
          <button type="button" class="link-btn" id="fnCloseBtn">关闭</button>
        </div>
        <div class="fn-popup-body">${esc(text)}</div>
        <div class="fn-nav-row">
          <button type="button" class="btn-soft" id="fnPrev" ${cur === 0 ? 'disabled' : ''}>上一条</button>
          <span class="muted">${cur + 1} / ${keys.length}</span>
          <button type="button" class="btn-soft" id="fnNext" ${cur === keys.length - 1 ? 'disabled' : ''}>下一条</button>
        </div>
      `);
      $('#fnCloseBtn').addEventListener('click', closeSheet);
      $('#fnPrev').addEventListener('click', () => { if (cur > 0) { cur--; draw(); } });
      $('#fnNext').addEventListener('click', () => { if (cur < keys.length - 1) { cur++; draw(); } });
    }
    draw();
  }

  /* ---------- 目录抽屉 ---------- */
  async function openTocSheet(forceMx = false) {
    if (forceMx || R.isMx) {
      await loadMxCatalog();
      const readMap = S.readSet[MX_BOOK_ID] || {};
      const curArtId = (R.open && R.isMx && R.article) ? R.article.id : (S.progress[MX_BOOK_ID]?.artId || 'v1-001');
      const curVol = (R.open && R.isMx && R.article) ? R.article.vol : (S.progress[MX_BOOK_ID]?.vol || 1);

      const volsHtml = mxCatalog.vols.map((v) => {
        const isOpen = v.vol === curVol;
        const itemsHtml = v.items.map((it) => {
          const isCur = it.id === curArtId;
          const isDone = !!readMap[it.id];
          return `
            <button type="button" class="toc-item ${isCur ? 'is-cur' : ''}" data-toc-id="${esc(it.id)}" data-toc-name="${esc(it.title)}">
              <div>
                <div class="toc-item-name">${esc(it.title)}</div>
                <div class="toc-item-meta">${esc(it.date || v.span)} · 约 ${it.mins} 分钟${it.notes ? ` · ${it.notes}条注释` : ''}</div>
              </div>
              ${isDone ? '<span class="toc-done">✓</span>' : ''}
            </button>
          `;
        }).join('');

        return `
          <div class="toc-vol-block ${isOpen ? 'is-open' : ''}" data-vol="${v.vol}">
            <button type="button" class="toc-vol-head">
              <div>
                <span class="toc-vol-title">${esc(v.label)} · ${esc(v.period)}</span>
                <span class="toc-vol-sub">${esc(v.span)} · 共 ${v.count} 篇 · ${esc(v.edition)}</span>
              </div>
              <span class="${v.official ? 'badge-official' : 'badge-folk'}">${v.official ? '官方版' : '静火民间'}</span>
            </button>
            <div class="toc-list">${itemsHtml}</div>
          </div>
        `;
      }).join('');

      openSheet(`
        <div class="sheet-head">
          <h3>《毛泽东选集》全七卷目录</h3>
          <button type="button" class="link-btn" id="tocCloseBtn">关闭</button>
        </div>
        <div class="search-box">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/></svg>
          <input type="search" id="tocFilterInput" placeholder="快速筛选篇名…">
        </div>
        <div id="tocContainer">${volsHtml}</div>
      `);

      $('#tocCloseBtn').addEventListener('click', closeSheet);
      $$('.toc-vol-head', $('#tocContainer')).forEach((hd) => {
        hd.addEventListener('click', () => hd.parentElement.classList.toggle('is-open'));
      });
      $$('.toc-item', $('#tocContainer')).forEach((btn) => {
        btn.addEventListener('click', () => {
          const aid = btn.dataset.tocId;
          closeSheet();
          if (R.open && R.isMx) {
            const idx = R.flatList.findIndex((x) => x.id === aid);
            if (idx >= 0) renderArticleAt(idx);
            setMenuOpen(false);
          } else {
            openBook(MX_BOOK_ID, aid);
          }
        });
      });

      $('#tocFilterInput').addEventListener('input', (e) => {
        const q = e.target.value.trim();
        $$('.toc-vol-block', $('#tocContainer')).forEach((blk) => {
          let hit = 0;
          $$('.toc-item', blk).forEach((it) => {
            const ok = !q || it.dataset.tocName.includes(q);
            it.style.display = ok ? '' : 'none';
            if (ok) hit++;
          });
          blk.style.display = hit ? '' : 'none';
          if (q && hit) blk.classList.add('is-open');
        });
      });

      setTimeout(() => $('.toc-item.is-cur', $('#tocContainer'))?.scrollIntoView({ block: 'center' }), 40);
      return;
    }

    // 本地导入书目录
    const readMap = S.readSet[R.bookId] || {};
    const curId = R.article?.id;
    const html = R.flatList.map((it, i) => `
      <button type="button" class="toc-item ${it.id === curId ? 'is-cur' : ''}" data-local-idx="${i}">
        <div>
          <div class="toc-item-name">${esc(it.title)}</div>
          <div class="toc-item-meta">约 ${it.mins} 分钟 · ${it.chars} 字</div>
        </div>
        ${readMap[it.id] ? '<span class="toc-done">✓</span>' : ''}
      </button>
    `).join('');

    openSheet(`
      <div class="sheet-head">
        <h3>${esc(R.bookTitle)} · 目录</h3>
        <button type="button" class="link-btn" id="tocCloseBtn">关闭</button>
      </div>
      <div class="toc-vol-block is-open"><div class="toc-list">${html}</div></div>
    `);
    $('#tocCloseBtn').addEventListener('click', closeSheet);
    $$('[data-local-idx]', $('#sheetPanel')).forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.localIdx);
        closeSheet();
        renderArticleAt(idx);
        setMenuOpen(false);
      });
    });
  }

  /* ---------- 排版设置抽屉 ---------- */
  function openTypoSheet() {
    const cfg = S.cfg;
    openSheet(`
      <div class="sheet-head">
        <h3>阅读排版</h3>
        <button type="button" class="link-btn" id="typoCloseBtn">完成</button>
      </div>
      <div class="typo-row">
        <span class="typo-label">护眼主题</span>
        <div class="theme-swatches">
          ${THEMES.map((t) => `<button type="button" class="swatch sw-${t.id} ${cfg.theme === t.id ? 'is-on' : ''}" data-set-theme="${t.id}">${t.name}</button>`).join('')}
        </div>
      </div>
      <div class="typo-row">
        <span class="typo-label">字号</span>
        <div class="typo-ctrl">
          <button type="button" class="step-pill" id="szDown">A-</button>
          <span id="szVal" style="min-width:44px;text-align:center">${cfg.size}px</span>
          <button type="button" class="step-pill" id="szUp">A+</button>
        </div>
      </div>
      <div class="typo-row">
        <span class="typo-label">行距</span>
        <div class="typo-ctrl">
          ${[['紧凑', 1.65], ['适中', 1.88], ['舒展', 2.15]].map(([lb, v]) => `<button type="button" class="step-pill ${Math.abs(cfg.lh - v) < 0.05 ? 'is-on' : ''}" data-set-lh="${v}">${lb}</button>`).join('')}
        </div>
      </div>
      <div class="typo-row">
        <span class="typo-label">页边距</span>
        <div class="typo-ctrl">
          ${[['窄', 14], ['标准', 22], ['宽', 32]].map(([lb, v]) => `<button type="button" class="step-pill ${cfg.pad === v ? 'is-on' : ''}" data-set-pad="${v}">${lb}</button>`).join('')}
        </div>
      </div>
      <div class="typo-row">
        <span class="typo-label">字体</span>
        <div class="typo-ctrl">
          <button type="button" class="step-pill ${cfg.font === 'serif' ? 'is-on' : ''}" data-set-font="serif">宋体纸书</button>
          <button type="button" class="step-pill ${cfg.font === 'sans' ? 'is-on' : ''}" data-set-font="sans">清晰黑体</button>
        </div>
      </div>
      <div class="typo-row">
        <span class="typo-label">翻页</span>
        <div class="typo-ctrl">
          <button type="button" class="step-pill ${cfg.mode === 'scroll' ? 'is-on' : ''}" data-set-mode="scroll">上下滚读</button>
          <button type="button" class="step-pill ${cfg.mode === 'page' ? 'is-on' : ''}" data-set-mode="page">左右翻页</button>
        </div>
      </div>
    `);

    const panel = $('#sheetPanel');
    $('#typoCloseBtn', panel).addEventListener('click', closeSheet);
    const syncAndRelayout = () => {
      saveState();
      applyVisualSettings();
      if (R.open) applyReaderModeLayout();
    };

    $$('[data-set-theme]', panel).forEach((b) => b.addEventListener('click', () => {
      S.cfg.theme = b.dataset.setTheme;
      syncAndRelayout();
      openTypoSheet();
    }));
    $('#szDown', panel).addEventListener('click', () => {
      S.cfg.size = Math.max(15, S.cfg.size - 1);
      $('#szVal', panel).textContent = S.cfg.size + 'px';
      syncAndRelayout();
    });
    $('#szUp', panel).addEventListener('click', () => {
      S.cfg.size = Math.min(26, S.cfg.size + 1);
      $('#szVal', panel).textContent = S.cfg.size + 'px';
      syncAndRelayout();
    });
    $$('[data-set-lh]', panel).forEach((b) => b.addEventListener('click', () => {
      S.cfg.lh = Number(b.dataset.setLh);
      syncAndRelayout();
      openTypoSheet();
    }));
    $$('[data-set-pad]', panel).forEach((b) => b.addEventListener('click', () => {
      S.cfg.pad = Number(b.dataset.setPad);
      syncAndRelayout();
      openTypoSheet();
    }));
    $$('[data-set-font]', panel).forEach((b) => b.addEventListener('click', () => {
      S.cfg.font = b.dataset.setFont;
      syncAndRelayout();
      openTypoSheet();
    }));
    $$('[data-set-mode]', panel).forEach((b) => b.addEventListener('click', () => {
      S.cfg.mode = b.dataset.setMode;
      syncAndRelayout();
      openTypoSheet();
    }));
  }

  /* ---------- 段落精读操作（划线 / 笔记 / 书签 / 复制 / 金句图 / 听书） ---------- */
  function openParaActionSheet(paraIdx) {
    if (!R.article) return;
    const raw = R.article.paras[paraIdx];
    const cleanText = stripNoteTokens(typeof raw === 'object' ? raw.c : raw);
    if (!cleanText) return;

    const existing = S.notes.find((n) => n.type === 'highlight' && n.bookId === R.bookId && n.artId === R.article.id && n.paraIdx === paraIdx);
    const curColor = existing?.color || '';

    openSheet(`
      <div class="sheet-head">
        <h3>段落精读</h3>
        <button type="button" class="link-btn" id="paClose">关闭</button>
      </div>
      <div class="para-preview">${esc(cleanText)}</div>
      <div class="hl-color-row">
        <button type="button" class="hl-dot c-yellow ${curColor === 'yellow' ? 'is-on' : ''}" data-hl="yellow" aria-label="暖黄划线"></button>
        <button type="button" class="hl-dot c-green ${curColor === 'green' ? 'is-on' : ''}" data-hl="green" aria-label="浅绿划线"></button>
        <button type="button" class="hl-dot c-red ${curColor === 'red' ? 'is-on' : ''}" data-hl="red" aria-label="朱浅划线"></button>
        <button type="button" class="hl-dot c-blue ${curColor === 'blue' ? 'is-on' : ''}" data-hl="blue" aria-label="淡蓝划线"></button>
        ${existing ? '<button type="button" class="hl-clear" id="hlClearBtn">取消划线</button>' : ''}
      </div>
      <textarea id="paNoteInput" class="note-textarea" placeholder="写下你的想法或批注（可选）…">${esc(existing?.note || '')}</textarea>
      <div class="para-actions-grid">
        <button type="button" class="para-act" id="paSaveNote">存批注</button>
        <button type="button" class="para-act" id="paCopy">带出处复制</button>
        <button type="button" class="para-act" id="paCard">制金句图</button>
        <button type="button" class="para-act" id="paSpeak">从此听书</button>
      </div>
    `);

    const panel = $('#sheetPanel');
    $('#paClose', panel).addEventListener('click', closeSheet);

    const upsertHighlight = (color, noteText) => {
      if (existing) {
        if (color) existing.color = color;
        if (noteText !== undefined) existing.note = noteText;
        existing.updatedAt = Date.now();
      } else {
        S.notes.unshift({
          id: 'n-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
          type: 'highlight',
          bookId: R.bookId,
          bookTitle: R.bookTitle,
          artId: R.article.id,
          artTitle: R.article.title,
          vol: R.article.vol,
          paraIdx,
          color: color || 'yellow',
          quote: cleanText,
          note: noteText || '',
          createdAt: Date.now()
        });
      }
      saveState();
      refreshParaHighlightDom(paraIdx);
    };

    $$('[data-hl]', panel).forEach((btn) => {
      btn.addEventListener('click', () => {
        upsertHighlight(btn.dataset.hl, $('#paNoteInput', panel).value.trim());
        closeSheet();
        toast('已划线高亮');
      });
    });

    $('#hlClearBtn', panel)?.addEventListener('click', () => {
      S.notes = S.notes.filter((n) => n.id !== existing.id);
      saveState();
      refreshParaHighlightDom(paraIdx);
      closeSheet();
      toast('已取消划线');
    });

    $('#paSaveNote', panel).addEventListener('click', () => {
      const noteText = $('#paNoteInput', panel).value.trim();
      upsertHighlight(curColor || 'yellow', noteText);
      closeSheet();
      toast(noteText ? '批注已保存' : '已收藏该段');
    });

    $('#paCopy', panel).addEventListener('click', async () => {
      const volStr = R.isMx ? `·${R.flatList[R.curIdx].volLabel}` : '';
      const out = `「${cleanText}」\n——《${R.article.title}》（${R.bookTitle}${volStr}）`;
      try {
        await navigator.clipboard.writeText(out);
        toast('已复制（含出处）');
      } catch (_) {
        toast('复制失败，请手动选中复制');
      }
      closeSheet();
    });

    $('#paCard', panel).addEventListener('click', () => {
      closeSheet();
      const volStr = R.isMx ? `${R.bookTitle} · ${R.flatList[R.curIdx].volLabel}` : R.bookTitle;
      openQuoteCardModal(cleanText, `《${R.article.title}》`, volStr, R.article.date || '');
    });

    $('#paSpeak', panel).addEventListener('click', () => {
      closeSheet();
      startTts(paraIdx);
    });
  }

  function refreshParaHighlightDom(paraIdx) {
    const el = $(`[data-pidx="${paraIdx}"]`, $('#readerCanvas'));
    if (!el) return;
    el.classList.remove('hl-yellow', 'hl-green', 'hl-red', 'hl-blue');
    el.querySelector('.p-note-dot')?.remove();
    const hl = S.notes.find((n) => n.type === 'highlight' && n.bookId === R.bookId && n.artId === R.article.id && n.paraIdx === paraIdx);
    if (hl) {
      el.classList.add('hl-' + (hl.color || 'yellow'));
      if (hl.note) {
        const dot = document.createElement('span');
        dot.className = 'p-note-dot';
        dot.dataset.openNote = hl.id;
        dot.textContent = '注';
        el.appendChild(dot);
      }
    }
  }

  function toggleCurrentBookmark() {
    if (!R.article) return;
    const idx = S.notes.findIndex((n) => n.type === 'bookmark' && n.bookId === R.bookId && n.artId === R.article.id);
    if (idx >= 0) {
      S.notes.splice(idx, 1);
      saveState();
      $('#rBookmarkBtn').classList.remove('is-active');
      toast('已移除书签');
    } else {
      const firstPara = R.article.paras.find((p) => typeof p === 'string') || R.article.title;
      S.notes.unshift({
        id: 'bm-' + Date.now().toString(36),
        type: 'bookmark',
        bookId: R.bookId,
        bookTitle: R.bookTitle,
        artId: R.article.id,
        artTitle: R.article.title,
        vol: R.article.vol,
        paraIdx: 0,
        color: 'red',
        quote: stripNoteTokens(firstPara).slice(0, 90),
        note: '',
        createdAt: Date.now()
      });
      saveState();
      $('#rBookmarkBtn').classList.add('is-active');
      toast('已加入书签');
    }
  }

  /* ---------- 典雅纸书风金句卡片生成 ---------- */
  function openQuoteCardModal(quoteText, artTitle, bookMeta, dateStr) {
    const canvas = $('#quoteCanvas');
    const ctx = canvas.getContext('2d');
    const W = 900;
    const H = 1200;
    canvas.width = W;
    canvas.height = H;

    // 宣纸底色与细微质感
    ctx.fillStyle = '#f6f0e4';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#d7cab4';
    ctx.lineWidth = 2;
    ctx.strokeRect(46, 46, W - 92, H - 92);
    ctx.strokeStyle = 'rgba(158, 42, 43, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(58, 58, W - 116, H - 116);

    // 左上朱红引号装饰线
    ctx.fillStyle = '#9e2a2b';
    ctx.fillRect(108, 128, 44, 5);

    // 裁剪过长引文以保证版面呼吸感
    const displayQuote = quoteText.length > 260 ? quoteText.slice(0, 260) + '……' : quoteText;
    const fontSize = displayQuote.length > 150 ? 34 : (displayQuote.length > 80 ? 40 : 46);
    const lineHeight = Math.round(fontSize * 1.78);
    ctx.fillStyle = '#231f1a';
    ctx.font = `500 ${fontSize}px "Songti SC", "STSong", "Noto Serif CJK SC", Georgia, serif`;

    const maxW = W - 216;
    const lines = [];
    let cur = '';
    for (const ch of displayQuote) {
      if (ch === '\n') {
        lines.push(cur);
        cur = '';
        continue;
      }
      if (ctx.measureText(cur + ch).width > maxW) {
        lines.push(cur);
        cur = ch;
      } else {
        cur += ch;
      }
    }
    if (cur) lines.push(cur);

    let y = 210;
    lines.slice(0, 13).forEach((ln) => {
      ctx.fillText(ln, 108, y);
      y += lineHeight;
    });

    // 出处与细分隔线
    ctx.strokeStyle = '#dfd3be';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(108, H - 220);
    ctx.lineTo(W - 108, H - 220);
    ctx.stroke();

    ctx.fillStyle = '#231f1a';
    ctx.font = '700 30px "Songti SC", "STSong", Georgia, serif';
    ctx.fillText(`—— ${artTitle}`, 108, H - 156);

    ctx.fillStyle = '#7c7060';
    ctx.font = '400 24px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(dateStr ? `${bookMeta} · ${dateStr}` : bookMeta, 108, H - 110);

    // 右下角朱红方形小印章「静读」
    ctx.fillStyle = '#9e2a2b';
    ctx.fillRect(W - 178, H - 182, 70, 70);
    ctx.strokeStyle = '#f6f0e4';
    ctx.lineWidth = 2;
    ctx.strokeRect(W - 173, H - 177, 60, 60);
    ctx.fillStyle = '#f6f0e4';
    ctx.font = '700 25px "Songti SC", "STSong", serif';
    ctx.fillText('静', W - 156, H - 151);
    ctx.fillText('读', W - 156, H - 121);

    const previewImg = $('#quotePreviewImg');
    if (previewImg) previewImg.src = canvas.toDataURL('image/png');
    $('#cardModal').hidden = false;
  }

  /* ---------- 全书秒搜（支持毛选全七卷 + 当前本地书） ---------- */
  async function openSearchSheet() {
    const scopeLocal = R.open && !R.isMx;
    let selectedVol = 0; // 0 表示全七卷

    openSheet(`
      <div class="sheet-head">
        <h3>${scopeLocal ? `搜《${esc(R.bookTitle)}》` : '《毛选》全书检索'}</h3>
        <button type="button" class="link-btn" id="srClose">关闭</button>
      </div>
      <div class="search-box">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/></svg>
        <input type="search" id="srInput" placeholder="输入关键词，如 实事求是 / 主要矛盾…">
      </div>
      ${scopeLocal ? '' : `
        <div class="vol-chips" id="srVolChips">
          <button type="button" class="vol-chip is-on" data-v="0">全七卷</button>
          ${[1, 2, 3, 4, 5, 6, 7].map((v) => `<button type="button" class="vol-chip" data-v="${v}">第${v}卷</button>`).join('')}
        </div>
      `}
      <div id="srStatus" class="muted" style="margin-bottom:8px">输入 2 个字以上即可检索全部正文</div>
      <div id="srResults"></div>
    `);

    const panel = $('#sheetPanel');
    $('#srClose', panel).addEventListener('click', closeSheet);
    const input = $('#srInput', panel);
    const statusEl = $('#srStatus', panel);
    const resEl = $('#srResults', panel);

    $$('.vol-chip', panel).forEach((btn) => {
      btn.addEventListener('click', () => {
        $$('.vol-chip', panel).forEach((x) => x.classList.remove('is-on'));
        btn.classList.add('is-on');
        selectedVol = Number(btn.dataset.v);
        runSearch();
      });
    });

    let debounceId = null;
    input.addEventListener('input', () => {
      clearTimeout(debounceId);
      debounceId = setTimeout(runSearch, 240);
    });
    setTimeout(() => input.focus(), 60);

    async function runSearch() {
      const q = input.value.trim();
      if (q.length < 2) {
        statusEl.textContent = '请输入至少 2 个字开始搜索';
        resEl.innerHTML = '';
        return;
      }

      const hits = [];
      const MAX_HITS = 80;
      const t0 = performance.now();

      if (scopeLocal) {
        const book = localBookCache.get(R.bookId) || (await window.JingduDB.getLocalBook(R.bookId));
        for (const art of book.articles) {
          for (let i = 0; i < art.paras.length; i++) {
            const p = stripNoteTokens(typeof art.paras[i] === 'object' ? art.paras[i].c : art.paras[i]);
            const pos = p.indexOf(q);
            if (pos >= 0) {
              hits.push({ bookId: R.bookId, artId: art.id, title: art.title, meta: '', paraIdx: i, text: p, pos });
              if (hits.length >= MAX_HITS) break;
            }
          }
          if (hits.length >= MAX_HITS) break;
        }
      } else {
        const volsToScan = selectedVol ? [selectedVol] : [1, 2, 3, 4, 5, 6, 7];
        const missing = volsToScan.filter((v) => !mxVolCache.has(v));
        if (missing.length) {
          statusEl.textContent = `正在加载卷库（${volsToScan.length - missing.length}/${volsToScan.length}）…`;
          await Promise.all(missing.map((v) => loadMxVol(v)));
        }
        for (const v of volsToScan) {
          const vd = mxVolCache.get(v);
          if (!vd) continue;
          for (const art of vd.articles) {
            for (let i = 0; i < art.paras.length; i++) {
              const p = stripNoteTokens(typeof art.paras[i] === 'object' ? art.paras[i].c : art.paras[i]);
              const pos = p.indexOf(q);
              if (pos >= 0) {
                hits.push({
                  bookId: MX_BOOK_ID,
                  artId: art.id,
                  title: art.title,
                  meta: `第${v}卷${art.year ? ' · ' + art.year : ''}`,
                  paraIdx: i,
                  text: p,
                  pos
                });
                if (hits.length >= MAX_HITS) break;
              }
            }
            if (hits.length >= MAX_HITS) break;
          }
          if (hits.length >= MAX_HITS) break;
        }
      }

      const ms = Math.max(1, Math.round(performance.now() - t0));
      statusEl.textContent = hits.length
        ? `找到 ${hits.length}${hits.length >= MAX_HITS ? '+' : ''} 处匹配（耗时 ${ms} ms）`
        : `未找到包含“${q}”的段落`;

      resEl.innerHTML = hits.map((h, idx) => {
        const start = Math.max(0, h.pos - 24);
        const end = Math.min(h.text.length, h.pos + q.length + 52);
        const rawSnip = (start > 0 ? '…' : '') + h.text.slice(start, end) + (end < h.text.length ? '…' : '');
        const safeSnip = esc(rawSnip).replaceAll(esc(q), `<mark>${esc(q)}</mark>`);
        return `
          <div class="search-hit" data-hit="${idx}">
            <div class="search-hit-title">
              <span>${esc(h.title)}</span>
              <small>${esc(h.meta)}</small>
            </div>
            <div class="search-hit-snip">${safeSnip}</div>
          </div>
        `;
      }).join('');

      $$('.search-hit', resEl).forEach((el) => {
        el.addEventListener('click', () => {
          const h = hits[Number(el.dataset.hit)];
          closeSheet();
          if (R.open && R.bookId === h.bookId) {
            const targetIdx = R.flatList.findIndex((x) => x.id === h.artId);
            if (targetIdx >= 0) renderArticleAt(targetIdx, { jumpParaIdx: h.paraIdx });
            setMenuOpen(false);
          } else {
            openBook(h.bookId, h.artId, h.paraIdx);
          }
        });
      });
    }
  }

  /* ---------- 离线听书（Web Speech API） ---------- */
  function pickZhVoice() {
    const voices = window.speechSynthesis?.getVoices?.() || [];
    return (
      voices.find((v) => /zh[-_]CN/i.test(v.lang) && /Tingting|Xiaoxiao|Mei-Jia|Sinji|Chinese/i.test(v.name)) ||
      voices.find((v) => /zh[-_]CN/i.test(v.lang)) ||
      voices.find((v) => /^zh/i.test(v.lang)) ||
      null
    );
  }

  function clearSpeakingHighlight() {
    $$('.is-speaking', $('#readerCanvas')).forEach((el) => el.classList.remove('is-speaking'));
  }

  function speakParaAt(pIdx) {
    if (!R.ttsActive || !R.article) return;
    while (pIdx < R.article.paras.length) {
      const raw = R.article.paras[pIdx];
      const txt = stripNoteTokens(typeof raw === 'object' ? raw.c : raw).trim();
      if (txt) {
        R.ttsParaIdx = pIdx;
        clearSpeakingHighlight();
        const el = $(`[data-pidx="${pIdx}"]`, $('#readerCanvas'));
        if (el) {
          el.classList.add('is-speaking');
          scrollToPara(pIdx, false);
        }
        $('#ttsStatusText').textContent = `朗读中 · 第 ${pIdx + 1}/${R.article.paras.length} 段`;
        $('#ttsPlayBtn').textContent = '暂停';

        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(txt);
        u.lang = 'zh-CN';
        u.rate = S.cfg.ttsRate || 1.0;
        const v = pickZhVoice();
        if (v) u.voice = v;
        u.onend = () => {
          if (R.ttsActive && !R.ttsPaused) {
            speakParaAt(pIdx + 1);
          }
        };
        u.onerror = () => {};
        window.speechSynthesis.speak(u);
        return;
      }
      pIdx++;
    }
    // 本篇读完自动连播下一篇
    markCurrentRead();
    if (R.curIdx < R.flatList.length - 1) {
      toast('本篇朗读完毕，自动播放下一篇');
      renderArticleAt(R.curIdx + 1).then(() => startTts(0));
    } else {
      stopTts();
      toast('全书朗读完毕');
    }
  }

  function startTts(fromParaIdx = null) {
    if (!('speechSynthesis' in window)) {
      toast('当前浏览器不支持系统语音朗读');
      return;
    }
    if (!R.article) return;
    R.ttsActive = true;
    R.ttsPaused = false;
    $('#ttsBar').hidden = false;
    $('#ttsRateBtn').textContent = (S.cfg.ttsRate || 1.0) + 'x';
    $('#rTtsBtn').classList.add('is-active');

    let startIdx = fromParaIdx;
    if (startIdx == null) {
      // 自动找到当前视口可见的第一段
      const bodyTop = $('#readerBody').getBoundingClientRect().top;
      const visible = $$('[data-pidx]', $('#readerCanvas')).find((el) => el.getBoundingClientRect().bottom > bodyTop + 20);
      startIdx = visible ? Number(visible.dataset.pidx) : 0;
    }
    speakParaAt(startIdx);
  }

  function stopTts() {
    R.ttsActive = false;
    R.ttsPaused = false;
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    clearInterval(R.ttsCountdownId);
    R.ttsTimerMin = 0;
    R.ttsTimerEndAt = 0;
    $('#ttsTimerBadge').textContent = '';
    $('#ttsTimerBtn').textContent = '定时';
    $('#ttsBar').hidden = true;
    $('#rTtsBtn')?.classList.remove('is-active');
    clearSpeakingHighlight();
  }

  function cycleTtsTimer() {
    const curPos = TTS_TIMERS.indexOf(R.ttsTimerMin);
    const nextMin = TTS_TIMERS[(curPos + 1) % TTS_TIMERS.length];
    R.ttsTimerMin = nextMin;
    clearInterval(R.ttsCountdownId);
    if (!nextMin) {
      R.ttsTimerEndAt = 0;
      $('#ttsTimerBadge').textContent = '';
      $('#ttsTimerBtn').textContent = '定时';
      toast('已关闭睡前定时');
      return;
    }
    R.ttsTimerEndAt = Date.now() + nextMin * 60000;
    $('#ttsTimerBtn').textContent = nextMin + '分';
    toast(`已设定 ${nextMin} 分钟后自动停止听书`);
    const updateBadge = () => {
      const left = Math.max(0, Math.ceil((R.ttsTimerEndAt - Date.now()) / 1000));
      if (left <= 0) {
        stopTts();
        toast('定时时间到，已暂停听书');
        return;
      }
      const m = Math.floor(left / 60);
      const s = left % 60;
      $('#ttsTimerBadge').textContent = `${m}:${pad2(s)} 后停止`;
    };
    updateBadge();
    R.ttsCountdownId = setInterval(updateBadge, 1000);
  }

  /* ---------- Tab 2：摘录与笔记 ---------- */
  let noteFilter = 'all';

  function renderNotesTab() {
    const q = ($('#noteSearchInput').value || '').trim();
    const list = S.notes.filter((n) => {
      if (noteFilter !== 'all' && n.type !== noteFilter) return false;
      if (q) {
        const hay = `${n.quote} ${n.note} ${n.artTitle} ${n.bookTitle}`;
        return hay.includes(q);
      }
      return true;
    });

    $('#notesSub').textContent = `共 ${S.notes.length} 条记录`;
    const box = $('#notesList');
    if (!list.length) {
      box.innerHTML = `<div class="empty-state">还没有相关摘录。<br>看书时<strong>长按或双击任意段落</strong>即可荧光笔划线、写批注或生成金句图。</div>`;
      return;
    }

    box.innerHTML = list.map((n) => {
      const dt = new Date(n.createdAt || Date.now());
      const dateStr = `${dt.getMonth() + 1}月${dt.getDate()}日`;
      const tag = n.type === 'bookmark' ? '书签' : '划线';
      return `
        <article class="note-card" data-nid="${esc(n.id)}">
          <p class="note-quote c-${esc(n.color || 'yellow')}">${esc(n.quote)}</p>
          ${n.note ? `<div class="note-comment">${esc(n.note)}</div>` : ''}
          <div class="note-foot">
            <span>${tag} · 《${esc(n.artTitle)}》 · ${dateStr}</span>
            <div class="note-acts">
              <button type="button" data-n-act="jump">原文</button>
              <button type="button" data-n-act="card">制卡</button>
              <button type="button" class="del" data-n-act="del">删除</button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    $$('.note-card', box).forEach((card) => {
      const item = S.notes.find((x) => x.id === card.dataset.nid);
      if (!item) return;
      card.querySelector('[data-n-act="jump"]').addEventListener('click', () => {
        openBook(item.bookId, item.artId, item.paraIdx || 0);
      });
      card.querySelector('[data-n-act="card"]').addEventListener('click', () => {
        openQuoteCardModal(item.quote, `《${item.artTitle}》`, item.bookTitle, '');
      });
      card.querySelector('[data-n-act="del"]').addEventListener('click', () => {
        S.notes = S.notes.filter((x) => x.id !== item.id);
        saveState();
        renderNotesTab();
        toast('已删除');
      });
    });
  }

  /* ---------- Tab 3：我的（阅读计时、日历、离线缓存、备份） ---------- */
  function startReadingTimer() {
    stopReadingTimer();
    R.lastTickAt = Date.now();
    R.tickId = setInterval(() => {
      if (!R.open || document.visibilityState !== 'visible') {
        R.lastTickAt = Date.now();
        return;
      }
      const now = Date.now();
      const deltaSec = Math.min(60, Math.round((now - R.lastTickAt) / 1000));
      R.lastTickAt = now;
      if (deltaSec > 0) {
        const k = dateKey();
        S.log[k] = (S.log[k] || 0) + deltaSec;
        saveState();
      }
    }, 15000);
  }

  function stopReadingTimer() {
    if (R.tickId) {
      if (R.open && document.visibilityState === 'visible' && R.lastTickAt) {
        const deltaSec = Math.min(60, Math.round((Date.now() - R.lastTickAt) / 1000));
        if (deltaSec > 0) {
          const k = dateKey();
          S.log[k] = (S.log[k] || 0) + deltaSec;
          saveState();
        }
      }
      clearInterval(R.tickId);
      R.tickId = null;
    }
  }

  function calcStreakDays() {
    let streak = 0;
    const d = new Date();
    // 如果今天还没满 1 分钟，允许从昨天起算连续天数
    if ((S.log[dateKey(d)] || 0) < 30) {
      d.setDate(d.getDate() - 1);
    }
    while ((S.log[dateKey(d)] || 0) >= 30) {
      streak++;
      d.setDate(d.getDate() - 1);
    }
    return streak;
  }

  function renderMeTab() {
    const todaySec = S.log[dateKey()] || 0;
    const totalSec = Object.values(S.log).reduce((a, b) => a + b, 0);
    const totalReadArticles = Object.values(S.readSet).reduce((a, m) => a + Object.keys(m || {}).length, 0);

    $('#stTodayMin').textContent = String(Math.floor(todaySec / 60));
    $('#stStreak').textContent = String(calcStreakDays());
    $('#stReadCount').textContent = String(totalReadArticles);
    $('#stTotalHours').textContent = totalSec >= 3600
      ? `累计 ${(totalSec / 3600).toFixed(1)} 小时`
      : `累计 ${Math.floor(totalSec / 60)} 分钟`;
    $('#appVerLabel').textContent = APP_VERSION;

    // 渲染近 35 天热力小日历（按周一对齐）
    const today = new Date();
    const todayStr = dateKey(today);
    const dow = (today.getDay() + 6) % 7; // 周一=0 .. 周日=6
    const start = new Date(today);
    start.setDate(today.getDate() - dow - 28);

    const cells = [];
    for (let i = 0; i < 35; i++) {
      const cur = new Date(start);
      cur.setDate(start.getDate() + i);
      const k = dateKey(cur);
      const mins = Math.floor((S.log[k] || 0) / 60);
      const lv = mins >= 30 ? 'lv3' : (mins >= 10 ? 'lv2' : (mins >= 1 ? 'lv1' : ''));
      const isFuture = cur > today && k !== todayStr;
      cells.push(`
        <div class="cal-cell ${lv} ${k === todayStr ? 'is-today' : ''}" style="${isFuture ? 'opacity:.32' : ''}">
          <span>${cur.getDate()}</span>
          ${mins ? `<small>${mins}m</small>` : ''}
        </div>
      `);
    }
    $('#readCalendar').innerHTML = cells.join('');

    checkOfflineCacheStatus();
  }

  async function checkOfflineCacheStatus() {
    const el = $('#offlineStatus');
    if (!('caches' in window)) {
      el.textContent = '当前环境不支持离线缓存';
      return;
    }
    let cached = 0;
    for (let v = 1; v <= 7; v++) {
      const m = await caches.match(`/read/data/vol-${v}.json`);
      if (m) cached++;
    }
    el.textContent = cached === 7 ? '已完整缓存 7/7 卷' : `已缓存 ${cached}/7 卷`;
    $('#cacheAllBtn').textContent = cached === 7 ? '已离线可用 · 重新校验更新' : '缓存全本《毛选》供离线阅读';
  }

  async function cacheAllVolumes() {
    if (!('caches' in window)) {
      toast('当前环境不支持缓存接口');
      return;
    }
    const btn = $('#cacheAllBtn');
    const barWrap = $('#offlineBarWrap');
    const bar = $('#offlineBar');
    btn.disabled = true;
    barWrap.hidden = false;
    bar.style.width = '5%';

    try {
      const cache = await caches.open(CACHE_NAME);
      const urls = ['/read/data/catalog.json', ...[1, 2, 3, 4, 5, 6, 7].map((v) => `/read/data/vol-${v}.json`)];
      for (let i = 0; i < urls.length; i++) {
        btn.textContent = `正在离线保存（${i + 1}/${urls.length}）…`;
        const resp = await fetch(urls[i]);
        if (!resp.ok) throw new Error('下载失败：' + urls[i]);
        await cache.put(urls[i], resp.clone());
        bar.style.width = Math.round(((i + 1) / urls.length) * 100) + '%';
      }
      toast('全本七卷已缓存完成，断网也能顺畅看！');
    } catch (err) {
      toast('缓存中断：' + (err.message || '请检查网络后重试'));
    } finally {
      btn.disabled = false;
      checkOfflineCacheStatus();
    }
  }

  /* ---------- 备份导出与导入 ---------- */
  function exportBackup() {
    const payload = {
      app: 'jingdu',
      version: APP_VERSION,
      exportedAt: new Date().toISOString(),
      state: S
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `静读备份-${dateKey()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('已导出 JSON 备份文件');
  }

  async function importBackup(file) {
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      const incoming = parsed.state || parsed;
      if (!incoming || typeof incoming !== 'object' || !incoming.cfg) {
        throw new Error('备份文件格式不匹配');
      }
      S = Object.assign({}, DEFAULT_STATE, incoming);
      S.cfg = Object.assign({}, DEFAULT_STATE.cfg, incoming.cfg || {});
      saveState();
      applyVisualSettings();
      renderShelf();
      renderMeTab();
      toast('备份恢复成功');
    } catch (err) {
      toast('恢复失败：' + (err.message || '无效文件'));
    }
  }

  /* ---------- 事件绑定 ---------- */
  function bindEvents() {
    // 底部导航
    $$('#bottomNav .nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // 书架快捷操作
    $('#openSearchFromShelf').addEventListener('click', () => openSearchSheet());
    $('#quickSearchBtn').addEventListener('click', () => openSearchSheet());
    $('#quickCatalogBtn').addEventListener('click', () => openTocSheet(true));

    // 本地导书（TXT / EPUB）
    $('#importBookBtn').addEventListener('click', () => $('#bookFileInput').click());
    $('#bookFileInput').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      toast('正在解析书籍，请稍候…', 4000);
      try {
        const book = await window.JingduDB.importBookFile(file);
        await refreshLocalBooks();
        renderShelf();
        toast(`已导入《${book.title}》（共 ${book.totalArticles} 章）`);
      } catch (err) {
        toast('导书失败：' + (err.message || '无法解析文件'), 3500);
      }
    });

    // 摘录筛选
    $$('#noteFilterSeg button').forEach((btn) => {
      btn.addEventListener('click', () => {
        $$('#noteFilterSeg button').forEach((x) => x.classList.remove('is-on'));
        btn.classList.add('is-on');
        noteFilter = btn.dataset.filter;
        renderNotesTab();
      });
    });
    $('#noteSearchInput').addEventListener('input', renderNotesTab);

    // 我的页操作
    $('#cacheAllBtn').addEventListener('click', cacheAllVolumes);
    $('#exportDataBtn').addEventListener('click', exportBackup);
    $('#importDataBtn').addEventListener('click', () => $('#importDataFile').click());
    $('#importDataFile').addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) importBackup(f);
    });

    // 阅读器顶栏与底栏按钮
    $('#readerBackBtn').addEventListener('click', closeReader);
    $('#readerMicroBar').addEventListener('click', () => setMenuOpen(!R.menuOpen));
    $('#rBookmarkBtn').addEventListener('click', toggleCurrentBookmark);
    $('#rSearchBtn').addEventListener('click', () => openSearchSheet());
    $('#rTtsBtn').addEventListener('click', () => {
      if (R.ttsActive) stopTts();
      else startTts();
    });

    $('#prevChapBtn').addEventListener('click', () => renderArticleAt(R.curIdx - 1));
    $('#nextChapBtn').addEventListener('click', () => {
      markCurrentRead();
      renderArticleAt(R.curIdx + 1);
    });
    $('#openTocBtn').addEventListener('click', () => openTocSheet(false));
    $('#openTypoBtn').addEventListener('click', openTypoSheet);
    $('#cycleThemeBtn').addEventListener('click', () => {
      const idx = THEMES.findIndex((t) => t.id === S.cfg.theme);
      S.cfg.theme = THEMES[(idx + 1) % THEMES.length].id;
      saveState();
      applyVisualSettings();
    });
    $('#toggleModeBtn').addEventListener('click', () => {
      S.cfg.mode = S.cfg.mode === 'page' ? 'scroll' : 'page';
      saveState();
      applyReaderModeLayout();
      toast(S.cfg.mode === 'page' ? '已切换：左右翻页模式' : '已切换：上下滚读模式');
    });

    // 进度滑块拖动
    $('#chapSlider').addEventListener('input', (e) => {
      const pct = Number(e.target.value) / 100;
      if (S.cfg.mode === 'page') {
        const target = Math.round(pct * Math.max(0, R.pageTotal - 1));
        goToPage(target, false);
      } else {
        const body = $('#readerBody');
        const maxScroll = Math.max(0, body.scrollHeight - body.clientHeight);
        body.scrollTop = Math.round(maxScroll * pct);
      }
    });

    // 阅读器滚动节流保存
    let scrollSaveId = null;
    $('#readerBody').addEventListener('scroll', () => {
      if (S.cfg.mode !== 'scroll') return;
      updateScrollProgressUi();
      clearTimeout(scrollSaveId);
      scrollSaveId = setTimeout(saveCurrentProgress, 350);
    }, { passive: true });

    // 正文区点击（注脚弹窗 / 翻页热区 / 呼出菜单）+ 双击/长按段落精读
    const readerBody = $('#readerBody');
    readerBody.addEventListener('click', (e) => {
      if (R.longPressed) {
        R.longPressed = false;
        return;
      }
      const fnBtn = e.target.closest('.fn-ref');
      if (fnBtn) {
        e.stopPropagation();
        openFootnoteSheet(fnBtn.dataset.fn);
        return;
      }
      const noteDot = e.target.closest('[data-open-note]');
      if (noteDot) {
        e.stopPropagation();
        const pEl = noteDot.closest('[data-pidx]');
        if (pEl) openParaActionSheet(Number(pEl.dataset.pidx));
        return;
      }
      if (e.target.closest('button, summary, details, a')) return;

      if (S.cfg.mode === 'page') {
        const rect = readerBody.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / rect.width;
        if (R.menuOpen) {
          setMenuOpen(false);
          return;
        }
        if (relX < 0.30) {
          goToPage(R.pageIdx - 1, true);
        } else if (relX > 0.70) {
          goToPage(R.pageIdx + 1, true);
        } else {
          setMenuOpen(true);
        }
      } else {
        setMenuOpen(!R.menuOpen);
      }
    });

    // 双击段落直接弹出精读操作条
    readerBody.addEventListener('dblclick', (e) => {
      const pEl = e.target.closest('.art-p[data-pidx]');
      if (!pEl) return;
      setMenuOpen(false);
      openParaActionSheet(Number(pEl.dataset.pidx));
    });

    // 手机触控：长按段落划线 + 左右滑动翻页
    readerBody.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      R.touchStartX = t.clientX;
      R.touchStartY = t.clientY;
      R.longPressed = false;

      const pEl = e.target.closest('.art-p[data-pidx]');
      clearTimeout(R.longPressTimer);
      if (pEl && !e.target.closest('.fn-ref')) {
        R.longPressTimer = setTimeout(() => {
          R.longPressed = true;
          setMenuOpen(false);
          openParaActionSheet(Number(pEl.dataset.pidx));
        }, 480);
      }
    }, { passive: true });

    readerBody.addEventListener('touchmove', (e) => {
      const t = e.touches[0];
      if (!t) return;
      if (Math.abs(t.clientX - R.touchStartX) > 12 || Math.abs(t.clientY - R.touchStartY) > 12) {
        clearTimeout(R.longPressTimer);
      }
    }, { passive: true });

    readerBody.addEventListener('touchend', (e) => {
      clearTimeout(R.longPressTimer);
      if (S.cfg.mode !== 'page' || R.longPressed) return;
      const t = e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - R.touchStartX;
      const dy = t.clientY - R.touchStartY;
      if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) goToPage(R.pageIdx + 1, true);
        else goToPage(R.pageIdx - 1, true);
      }
    }, { passive: true });

    // 键盘左右键翻页（桌面或外接键盘）
    window.addEventListener('keydown', (e) => {
      if (!R.open || !$('#sheetBackdrop').hidden || !$('#cardModal').hidden) return;
      if (S.cfg.mode === 'page') {
        if (e.key === 'ArrowRight' || e.key === ' ') {
          e.preventDefault();
          goToPage(R.pageIdx + 1, true);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goToPage(R.pageIdx - 1, true);
        }
      }
    });

    // 听书控制条事件
    $('#ttsPlayBtn').addEventListener('click', () => {
      if (!R.ttsActive) return;
      if (R.ttsPaused) {
        R.ttsPaused = false;
        window.speechSynthesis.resume();
        $('#ttsPlayBtn').textContent = '暂停';
      } else {
        R.ttsPaused = true;
        window.speechSynthesis.pause();
        $('#ttsPlayBtn').textContent = '继续';
      }
    });
    $('#ttsPrevBtn').addEventListener('click', () => {
      if (R.ttsActive) speakParaAt(Math.max(0, R.ttsParaIdx - 1));
    });
    $('#ttsNextBtn').addEventListener('click', () => {
      if (R.ttsActive) speakParaAt(R.ttsParaIdx + 1);
    });
    $('#ttsRateBtn').addEventListener('click', () => {
      const idx = TTS_RATES.indexOf(S.cfg.ttsRate);
      S.cfg.ttsRate = TTS_RATES[(idx + 1) % TTS_RATES.length];
      saveState();
      $('#ttsRateBtn').textContent = S.cfg.ttsRate + 'x';
      if (R.ttsActive && !R.ttsPaused) speakParaAt(R.ttsParaIdx);
    });
    $('#ttsTimerBtn').addEventListener('click', cycleTtsTimer);
    $('#ttsCloseBtn').addEventListener('click', stopTts);

    // 抽屉背景点击关闭
    $('#sheetBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'sheetBackdrop') closeSheet();
    });

    // 金句图弹窗
    $('#closeCardModal').addEventListener('click', () => { $('#cardModal').hidden = true; });
    $('#cardModal').addEventListener('click', (e) => {
      if (e.target.id === 'cardModal') $('#cardModal').hidden = true;
    });
    $('#saveQuoteImgBtn').addEventListener('click', () => {
      const dataUrl = $('#quoteCanvas').toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `静读金句-${dateKey()}.png`;
      a.click();
      toast('已保存金句图片');
    });

    // 窗口旋转 / 缩放重算翻页列宽
    let resizeId = null;
    window.addEventListener('resize', () => {
      if (!R.open || S.cfg.mode !== 'page') return;
      clearTimeout(resizeId);
      resizeId = setTimeout(applyReaderModeLayout, 180);
    });

    // 切后台前保存进度与计时
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && R.open) {
        saveCurrentProgress();
      }
    });
  }

  /* ---------- 注册 Service Worker ---------- */
  function registerSW() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/read/sw.js', { scope: '/read/' }).catch(() => {});
    }
  }

  /* ---------- 启动初始化 ---------- */
  async function init() {
    applyVisualSettings();
    bindEvents();
    registerSW();
    await refreshLocalBooks();
    try {
      await loadMxCatalog();
    } catch (_) {
      toast('目录加载失败，请检查网络或刷新重试');
    }
    renderShelf();
  }

  init();
})();
