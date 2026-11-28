/* 小悦同志专属打卡 v2.0 核心逻辑：16 套不重样动效洗牌 + 没做到温柔安慰 + 昨日补卡 + 体态呼吸计时器 + 满月 30 天成绩单 */
(function () {
  const DATA = window.XIAOYUE_DATA;
  const FX = window.XIAOYUE_FX;
  const STORAGE_KEY = 'xiaoyue_checkin_state_v1';

  const ICONS = {
    spark: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.3L19 10.2l-5.1 1.9L12 17.5l-1.9-5.4L5 10.2l5.1-1.9L12 3z"/><path d="M19 3v3M20.5 4.5h-3M5 17v3M6.5 18.5h-3"/></svg>',
    layers: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 3 21 8 12 13 3 8 12 3"/><polyline points="3 13 12 18 21 13"/><polyline points="3 18 12 23 21 18"/></svg>',
    ribbon: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5.5" r="2.5"/><path d="M7.5 11.5c1.6-1.4 3.2-2 4.5-2s2.9.6 4.5 2"/><path d="M12 9.5v6.5"/><path d="M9 21l3-5 3 5"/></svg>',
    bubble: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9.5" cy="13.5" r="5.5"/><circle cx="17.5" cy="7.5" r="3"/><circle cx="17.5" cy="16.5" r="2"/></svg>',
    sunset: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v2"/><path d="M5.6 8.6l1.4 1.4"/><path d="M18.4 8.6L17 10"/><path d="M7 16a5 5 0 0 1 10 0"/><path d="M3 16h18"/><path d="M6 20h12"/></svg>',
    moon: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8.2 8.2 0 1 1 9.5 4a6.4 6.4 0 0 0 10.5 10.5z"/></svg>',
    leaf: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 5c-7 0-12 4-13 11 4 2 10 1 13-3 2-2.6 2-5.4 0-8z"/><path d="M5 19c2.5-2.8 5.5-5.3 9-7"/></svg>',
    shield: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.8-3 8.5-7 10-4-1.5-7-5.2-7-10V6l7-3z"/><path d="M9.5 12.2l1.8 1.8 3.6-4"/></svg>',
    check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
  };

  /* =========================================================
     日期工具（支持今日 + 昨日补卡）
     ========================================================= */
  function toDateKey(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function dateByOffset(daysOffset) {
    const d = new Date();
    d.setDate(d.getDate() + daysOffset);
    return d;
  }

  function todayKey() {
    return toDateKey(new Date());
  }

  function yesterdayKey() {
    return toDateKey(dateByOffset(-1));
  }

  function formatDateLabel(dateObj) {
    const weeks = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return `${dateObj.getMonth() + 1}月${dateObj.getDate()}日 · ${weeks[dateObj.getDay()]}`;
  }

  function getWeekKeys(refDate) {
    const d = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
    const day = d.getDay();
    const diffToMon = day === 0 ? -6 : 1 - day;
    const mon = new Date(d);
    mon.setDate(d.getDate() + diffToMon);
    const keys = [];
    for (let i = 0; i < 7; i++) {
      const cur = new Date(mon);
      cur.setDate(mon.getDate() + i);
      keys.push(toDateKey(cur));
    }
    return keys;
  }

  function getDaysLeftInWeek() {
    const day = new Date().getDay();
    return day === 0 ? 0 : 7 - day;
  }

  function getFourPmHintText() {
    const now = new Date();
    const minsNow = now.getHours() * 60 + now.getMinutes();
    const target = 16 * 60;
    if (minsNow < target) {
      const diff = target - minsNow;
      const h = Math.floor(diff / 60);
      const m = diff % 60;
      return h > 0 ? `距 16:00 还有 ${h} 小时 ${m} 分，记得好好吃正餐` : `距 16:00 还有 ${m} 分钟，准备温柔收口啦`;
    }
    return '16:00 轻盈时段已开启，稳住就是胜利';
  }

  function getTimeGreeting() {
    const h = new Date().getHours();
    if (h < 6) return '夜深啦，别再熬夜咯，快钻进被窝好好歇息';
    if (h < 11) return '早安呀，挑一件最顺手的小事开启发光的一天';
    if (h < 16) return '午后好，记得顺便看一眼下午 4 点的小约定哦';
    if (h < 21) return '傍晚好，辛苦一天啦，看看今天已经点亮了几颗星';
    return '晚风温柔，今晚争取乖乖早睡养出好气色吧';
  }

  /* =========================================================
     状态读写
     ========================================================= */
  function defaultState() {
    const today = todayKey();
    return {
      records: {},      // 'YYYY-MM-DD': { taskId: 1 }
      rests: {},        // 'YYYY-MM-DD': { taskId: { reason: '...' } }
      workNotes: {},    // 'YYYY-MM-DD': '作品名'
      dailyQuotes: {},
      bags: {},
      restBags: {},
      recapBags: {},
      lastQuoteIdx: {},
      lastRestIdx: {},
      lastRecapIdx: {},
      fxBag: [],
      lastFxId: null,
      firstOpenDate: today,
      lastOpenedDate: today,
      lastRecapDate: null,
      settings: { sound: true, fxLevel: 'rich' },
      milestoneShown: false,
      milestoneUnlockedAt: null
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return Object.assign(defaultState(), parsed, {
        settings: Object.assign({ sound: true, fxLevel: 'rich' }, parsed.settings || {})
      });
    } catch (_) {
      return defaultState();
    }
  }

  let state = loadState();
  let currentTodayKey = todayKey();
  let editingOffset = 0; // 0 = 今天, -1 = 昨天补卡
  let viewYear = new Date().getFullYear();
  let viewMonth = new Date().getMonth();
  let selectedDateKey = todayKey();
  let toastTimer = null;
  let secretTaps = 0;
  let secretResetTimer = null;
  let pendingRestTask = null;
  let previewFxCursor = 0;

  function activeDateObj() {
    return dateByOffset(editingOffset);
  }

  function activeDateKey() {
    return toDateKey(activeDateObj());
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  /* =========================================================
     统计计算
     ========================================================= */
  function getDayRecord(key) {
    return state.records[key] || {};
  }

  function getDayRest(key) {
    return state.rests[key] || {};
  }

  function getActiveDayKeys() {
    return Object.keys(state.records).filter((k) => {
      const rec = state.records[k];
      return rec && Object.values(rec).some((v) => v > 0);
    }).sort();
  }

  function getActiveDayCount() {
    return getActiveDayKeys().length;
  }

  function getTotalCheckins() {
    let total = 0;
    Object.values(state.records).forEach((rec) => {
      Object.values(rec || {}).forEach((v) => {
        if (v > 0) total += v;
      });
    });
    return total;
  }

  function getTaskTotalDays(taskId) {
    let count = 0;
    Object.values(state.records).forEach((rec) => {
      if (rec && rec[taskId] > 0) count += rec[taskId];
    });
    return count;
  }

  function getWeekCount(taskId, refDate) {
    const keys = getWeekKeys(refDate || new Date());
    return keys.reduce((sum, k) => sum + ((state.records[k] && state.records[k][taskId]) || 0), 0);
  }

  function getCurrentStreak() {
    const activeSet = new Set(getActiveDayKeys());
    if (activeSet.size === 0) return 0;
    const d = new Date();
    let curKey = toDateKey(d);
    if (!activeSet.has(curKey)) {
      d.setDate(d.getDate() - 1);
      curKey = toDateKey(d);
      if (!activeSet.has(curKey)) return 0;
    }
    let streak = 0;
    while (activeSet.has(curKey)) {
      streak++;
      d.setDate(d.getDate() - 1);
      curKey = toDateKey(d);
    }
    return streak;
  }

  /* =========================================================
     三大洗牌袋：文案不重样、安慰语不重样、16 套特效不重样
     ========================================================= */
  function drawFromBag(pool, bagsMap, lastIdxMap, key) {
    if (!pool || pool.length === 0) return '';
    let bag = bagsMap[key];
    if (!Array.isArray(bag) || bag.length === 0) {
      bag = Array.from({ length: pool.length }, (_, i) => i);
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      if (bag.length > 1 && bag[bag.length - 1] === lastIdxMap[key]) {
        [bag[0], bag[bag.length - 1]] = [bag[bag.length - 1], bag[0]];
      }
    }
    const idx = bag.pop();
    bagsMap[key] = bag;
    lastIdxMap[key] = idx;
    return pool[idx];
  }

  function drawDailyQuote(taskId, dateKey) {
    if (!state.dailyQuotes[dateKey]) state.dailyQuotes[dateKey] = {};
    if (state.dailyQuotes[dateKey][taskId]) return state.dailyQuotes[dateKey][taskId];

    const text = drawFromBag(DATA.QUOTES[taskId], state.bags, state.lastQuoteIdx, taskId) || '小悦同志啊，今天也超棒！';
    state.dailyQuotes[dateKey][taskId] = text;

    const qKeys = Object.keys(state.dailyQuotes).sort();
    if (qKeys.length > 10) {
      qKeys.slice(0, qKeys.length - 10).forEach((oldKey) => delete state.dailyQuotes[oldKey]);
    }
    return text;
  }

  function drawRestQuote(taskId) {
    return (
      drawFromBag(DATA.REST_QUOTES[taskId], state.restBags, state.lastRestIdx, taskId) ||
      '小悦同志啊，今天没做到完全没关系，好好歇歇，明天再轻盈出发！'
    );
  }

  function drawNextFx() {
    const catalog = DATA.FX_CATALOG;
    if (!Array.isArray(state.fxBag) || state.fxBag.length === 0) {
      state.fxBag = catalog.map((item) => item.id);
      for (let i = state.fxBag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [state.fxBag[i], state.fxBag[j]] = [state.fxBag[j], state.fxBag[i]];
      }
      if (state.fxBag.length > 1 && state.fxBag[state.fxBag.length - 1] === state.lastFxId) {
        [state.fxBag[0], state.fxBag[state.fxBag.length - 1]] = [state.fxBag[state.fxBag.length - 1], state.fxBag[0]];
      }
    }
    const fxId = state.fxBag.pop();
    state.lastFxId = fxId;
    return catalog.find((c) => c.id === fxId) || catalog[0];
  }

  /* =========================================================
     鼓励 / 安慰玻璃浮层
     ========================================================= */
  const toastLayer = document.getElementById('toastLayer');
  const toastGlass = document.getElementById('toastGlass');
  const toastBadge = document.getElementById('toastBadge');
  const toastFxTag = document.getElementById('toastFxTag');
  const toastText = document.getElementById('toastText');

  function showToast(badge, text, options) {
    const opts = options || {};
    toastGlass.classList.toggle('is-warm', !!opts.warm);
    toastBadge.textContent = badge;
    if (opts.fxLabel) {
      toastFxTag.textContent = `✦ ${opts.fxLabel}`;
      toastFxTag.classList.add('is-show');
    } else {
      toastFxTag.textContent = '';
      toastFxTag.classList.remove('is-show');
    }
    toastText.textContent = text;
    toastLayer.classList.add('is-open');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastLayer.classList.remove('is-open');
    }, opts.duration || 4600);
  }

  document.getElementById('toastClose').addEventListener('click', () => {
    toastLayer.classList.remove('is-open');
    if (toastTimer) clearTimeout(toastTimer);
  });

  /* =========================================================
     满 30 天全屏高光惊喜 + 30 天闪光成绩单
     ========================================================= */
  const milestoneOverlay = document.getElementById('milestoneOverlay');

  function openMilestoneOverlay() {
    document.getElementById('milestoneBadge').textContent = `✦ ${DATA.MILESTONE.badge} ✦`;
    document.getElementById('milestoneHeadline').textContent = DATA.MILESTONE.headline;
    document.getElementById('milestoneSubtext').textContent = DATA.MILESTONE.subtext;
    document.getElementById('milestoneCta').textContent = DATA.MILESTONE.cta;

    const vfxDays = getTaskTotalDays('vfx');
    const aepsCount = getTaskTotalDays('aeps');
    const postureHours = (getTaskTotalDays('posture') * 0.5).toFixed(1).replace(/\.0$/, '');
    const dietDays = getTaskTotalDays('diet30');

    document.getElementById('milestoneReportGrid').innerHTML = `
      <div class="report-item">
        <div class="report-num">${vfxDays} 个</div>
        <div class="report-label">解锁特效技能</div>
      </div>
      <div class="report-item">
        <div class="report-num">${aepsCount} 件</div>
        <div class="report-label">AE+PS 大作品</div>
      </div>
      <div class="report-item">
        <div class="report-num">${postureHours} 小时</div>
        <div class="report-label">优雅体态修炼</div>
      </div>
      <div class="report-item">
        <div class="report-num">${dietDays} 天</div>
        <div class="report-label">清淡饮食坚持</div>
      </div>
    `;

    milestoneOverlay.classList.add('is-open');
    FX.startGrandCelebration();
    if (state.settings.sound) FX.playChime('milestone');
  }

  function closeMilestoneOverlay() {
    milestoneOverlay.classList.remove('is-open');
    FX.stopGrandCelebration();
  }

  document.getElementById('milestoneCta').addEventListener('click', closeMilestoneOverlay);

  /* =========================================================
     跨天自动更新 + 次日「昨日打卡总结与鼓励晨报」
     ========================================================= */
  const recapSheet = document.getElementById('recapSheet');

  function daysBetween(keyA, keyB) {
    if (!keyA || !keyB) return 0;
    const a = new Date(`${keyA}T00:00:00`);
    const b = new Date(`${keyB}T00:00:00`);
    return Math.round((b - a) / 86400000);
  }

  function drawRecapQuote(tier) {
    const pool = (DATA.RECAP_QUOTES && DATA.RECAP_QUOTES[tier]) || DATA.RECAP_QUOTES.good;
    return drawFromBag(pool, state.recapBags, state.lastRecapIdx, tier) || '小悦同志啊，新的一天已经自动刷新，今天继续加油！';
  }

  function buildLastWeekSummary() {
    const lastWeekRef = dateByOffset(-3);
    const keys = getWeekKeys(lastWeekRef);
    const activeDays = keys.filter((k) => {
      const rec = state.records[k];
      return rec && Object.values(rec).some((v) => v > 0);
    }).length;
    const aepsCount = keys.reduce((s, k) => s + ((state.records[k] && state.records[k].aeps) || 0), 0);
    const cleanCount = keys.reduce((s, k) => s + ((state.records[k] && state.records[k].clean) || 0), 0);
    if (activeDays === 0 && aepsCount === 0 && cleanCount === 0) return '';
    return `上周小周报：累计打卡 ${activeDays} 天｜AE+PS 大作品 ${aepsCount}/1｜打扫卫生 ${cleanCount}/2，新一周继续发光！`;
  }

  function openDailyRecap(isPreview) {
    const yKey = yesterdayKey();
    const yObj = dateByOffset(-1);
    const gap = daysBetween(state.lastOpenedDate, todayKey());

    let yRec = getDayRecord(yKey);
    let yRest = getDayRest(yKey);
    let usedSample = false;

    // 预览模式下若昨天暂无数据，用样例演示真实效果（不写入 localStorage）
    if (isPreview && Object.keys(yRec).length === 0 && Object.keys(yRest).length === 0) {
      yRec = { vfx: 1, posture: 1, fasting: 1, sleep: 1, diet30: 1 };
      yRest = { offline: { reason: '临时有安排' } };
      usedSample = true;
    }

    const doneTasks = DATA.TASKS.filter((t) => (yRec[t.id] || 0) > 0);
    const restTasks = DATA.TASKS.filter((t) => !(yRec[t.id] > 0) && yRest[t.id]);
    const dailyTasks = DATA.TASKS.filter((t) => t.freq === 'daily');
    const dailyDoneCount = dailyTasks.filter((t) => (yRec[t.id] || 0) > 0).length;

    const badgeEl = document.getElementById('recapBadge');
    const dateEl = document.getElementById('recapDate');
    const titleEl = document.getElementById('recapTitle');
    const scoreNumEl = document.getElementById('recapScoreNum');
    const scoreMetaEl = document.getElementById('recapScoreMeta');
    const tagsEl = document.getElementById('recapTags');
    const weeklyEl = document.getElementById('recapWeeklyNote');
    const quoteEl = document.getElementById('recapQuote');
    const makeupBtn = document.getElementById('recapMakeupBtn');

    dateEl.textContent = usedSample ? `${formatDateLabel(yObj)}（演示样例）` : formatDateLabel(yObj);

    const isWelcomeBack = !isPreview && gap >= 2 && doneTasks.length === 0 && restTasks.length === 0;
    let tier = 'good';
    let isWarm = false;

    if (isWelcomeBack) {
      tier = 'welcomeBack';
      isWarm = true;
      badgeEl.textContent = '欢迎回来';
      titleEl.textContent = `好久不见，你的进度一直都在`;
      scoreNumEl.textContent = `${getActiveDayCount()} 天`;
      scoreMetaEl.textContent = `已为你稳稳保留全部历史打卡天数，今天随时轻装接上。`;
    } else if (doneTasks.length >= 5 || dailyDoneCount === dailyTasks.length) {
      tier = 'allStar';
      badgeEl.textContent = '昨日闪光晨报';
      titleEl.textContent = '新的一天已自动更新，昨天超棒！';
      scoreNumEl.textContent = `${doneTasks.length} 项`;
      scoreMetaEl.textContent = `昨天完成 ${doneTasks.length} 项打卡，当前累计坚持 ${getActiveDayCount()} / ${DATA.MILESTONE_DAYS} 天`;
    } else if (doneTasks.length >= 3) {
      tier = 'good';
      badgeEl.textContent = '昨日小总结';
      titleEl.textContent = '新的一天已自动更新，稳稳在进步';
      scoreNumEl.textContent = `${doneTasks.length} 项`;
      scoreMetaEl.textContent = `昨天点亮了 ${doneTasks.length} 项${restTasks.length ? `，温柔歇息 ${restTasks.length} 项` : ''}，累计 ${getActiveDayCount()} / ${DATA.MILESTONE_DAYS} 天`;
    } else if (doneTasks.length >= 1) {
      tier = 'light';
      badgeEl.textContent = '昨日星火晨报';
      titleEl.textContent = '新的一天已刷新，每一份坚持都算数';
      scoreNumEl.textContent = `${doneTasks.length} 项`;
      scoreMetaEl.textContent = `昨天完成了 ${doneTasks.length} 项${restTasks.length ? `、歇息 ${restTasks.length} 项` : ''}，昨晚若忘点可一键补记`;
    } else {
      tier = 'restOrEmpty';
      isWarm = true;
      badgeEl.textContent = '昨日抱抱晨报';
      titleEl.textContent = '新的一天已更新，昨天好好歇息啦';
      scoreNumEl.textContent = restTasks.length > 0 ? '歇息日' : '待补记';
      scoreMetaEl.textContent =
        restTasks.length > 0
          ? `昨天记录了 ${restTasks.length} 项温柔歇息，已攒下的 ${getActiveDayCount()} 天完全不清零`
          : `昨天暂时空白，如果是睡前忘点打卡，点左下角就能补记哦`;
    }

    badgeEl.classList.toggle('is-warm', isWarm);

    const tagParts = [];
    doneTasks.forEach((t) => tagParts.push(`<span class="recap-tag">✓ ${t.title}</span>`));
    restTasks.forEach((t) => tagParts.push(`<span class="recap-tag is-rest">☁ ${t.title}</span>`));
    tagsEl.innerHTML = tagParts.join('');
    tagsEl.style.display = tagParts.length > 0 ? 'flex' : 'none';

    const showWeekly = new Date().getDay() === 1 || isPreview;
    const weeklyText = showWeekly ? buildLastWeekSummary() : '';
    weeklyEl.textContent = weeklyText;
    weeklyEl.classList.toggle('is-show', Boolean(weeklyText));

    quoteEl.textContent = drawRecapQuote(tier);
    makeupBtn.style.display = dailyDoneCount === dailyTasks.length && !isWelcomeBack ? 'none' : 'inline-block';

    recapSheet.classList.add('is-open');
    if (isWarm) {
      FX.spawn('warm-hug', window.innerWidth * 0.5, window.innerHeight * 0.36, state.settings.fxLevel);
      if (state.settings.sound) FX.playChime('rest');
    } else {
      const fx = drawNextFx();
      FX.spawn(fx.id, window.innerWidth * 0.5, window.innerHeight * 0.34, state.settings.fxLevel);
      if (state.settings.sound) FX.playChime('normal');
    }
    if (!isPreview) saveState();
  }

  function maybeShowDailyRecap() {
    const tKey = todayKey();
    if (!state.firstOpenDate) state.firstOpenDate = tKey;
    const hasPastHistory =
      state.firstOpenDate < tKey ||
      Object.keys(state.records).some((k) => k < tKey) ||
      Object.keys(state.rests).some((k) => k < tKey);

    if (hasPastHistory && state.lastRecapDate !== tKey) {
      state.lastRecapDate = tKey;
      // 延迟等待开屏封面收起后再温柔呈现昨日晨报
      setTimeout(() => {
        if (!milestoneOverlay.classList.contains('is-open')) {
          openDailyRecap(false);
        }
        state.lastOpenedDate = tKey;
        saveState();
      }, 1350);
    } else {
      state.lastOpenedDate = tKey;
      saveState();
    }
  }

  function checkDayRollover() {
    const nowKey = todayKey();
    if (nowKey === currentTodayKey) return;
    currentTodayKey = nowKey;
    editingOffset = 0;
    selectedDateKey = nowKey;
    const d = new Date();
    viewYear = d.getFullYear();
    viewMonth = d.getMonth();
    renderAll();
    maybeShowDailyRecap();
  }

  document.getElementById('recapStartBtn').addEventListener('click', () => {
    recapSheet.classList.remove('is-open');
  });

  document.getElementById('recapMakeupBtn').addEventListener('click', () => {
    recapSheet.classList.remove('is-open');
    editingOffset = -1;
    document.querySelector('.nav-item[data-tab="today"]').click();
    renderAll();
  });

  recapSheet.addEventListener('click', (e) => {
    if (e.target === recapSheet) recapSheet.classList.remove('is-open');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkDayRollover();
      // 实时刷新时间提示（例如跨过下午 4 点或时段问候）
      renderHero();
      renderTasks();
    }
  });
  window.addEventListener('focus', checkDayRollover);
  window.addEventListener('pageshow', checkDayRollover);
  setInterval(checkDayRollover, 30000);

  /* =========================================================
     打卡 & 歇歇（没做到安慰）核心交互
     ========================================================= */
  function completeTask(task, cardEl, event) {
    const dKey = activeDateKey();
    if (!state.records[dKey]) state.records[dKey] = {};
    const current = state.records[dKey][task.id] || 0;

    if (current > 0) {
      delete state.records[dKey][task.id];
      if (Object.keys(state.records[dKey]).length === 0) delete state.records[dKey];
      saveState();
      renderAll();
      showToast(task.title, '小悦同志，已撤销这项打卡，随时准备好再点亮它哦。', { duration: 2400 });
      return;
    }

    // 若当天之前点了“歇歇”，现在转正完成则自动清除歇息标记
    if (state.rests[dKey] && state.rests[dKey][task.id]) {
      delete state.rests[dKey][task.id];
      if (Object.keys(state.rests[dKey]).length === 0) delete state.rests[dKey];
    }

    state.records[dKey][task.id] = 1;
    const quote = drawDailyQuote(task.id, dKey);
    const fxItem = drawNextFx();
    const activeDays = getActiveDayCount();
    let shouldTriggerMilestone = false;

    if (activeDays >= DATA.MILESTONE_DAYS && !state.milestoneShown) {
      state.milestoneShown = true;
      state.milestoneUnlockedAt = dKey;
      shouldTriggerMilestone = true;
    }

    saveState();
    renderAll();

    const updatedCard = document.querySelector(`.task-card[data-id="${task.id}"]`);
    if (updatedCard) {
      updatedCard.classList.remove('is-shimmer');
      void updatedCard.offsetWidth;
      updatedCard.classList.add('is-shimmer');
    }

    const rect = (updatedCard || cardEl) ? (updatedCard || cardEl).getBoundingClientRect() : { left: window.innerWidth * 0.5, top: window.innerHeight * 0.45, width: 0, height: 0 };
    const ox = event && event.clientX ? event.clientX : rect.left + rect.width * 0.5;
    const oy = event && event.clientY ? event.clientY : rect.top + rect.height * 0.5;

    FX.spawn(fxItem.id, ox, oy, state.settings.fxLevel);
    if (state.settings.sound) {
      FX.playChime(task.freq === 'weekly' ? 'weekly' : 'normal');
    }
    if (navigator.vibrate) navigator.vibrate(14);

    const weekNote =
      task.freq === 'weekly'
        ? ` · 本周 ${Math.min(getWeekCount(task.id, activeDateObj()), task.target)}/${task.target}`
        : '';
    showToast(`${task.title}${weekNote}`, quote, { fxLabel: fxItem.label, duration: 5000 });

    if (shouldTriggerMilestone) {
      setTimeout(openMilestoneOverlay, 1100);
    }
  }

  /* 没做到 / 歇歇 轻选弹窗 */
  const restSheet = document.getElementById('restSheet');
  const restSheetTitle = document.getElementById('restSheetTitle');
  const restReasonList = document.getElementById('restReasonList');

  function openRestSheet(task) {
    const dKey = activeDateKey();
    const existingRest = state.rests[dKey] && state.rests[dKey][task.id];
    if (existingRest) {
      // 再次点击“已歇息”可撤销歇息态
      delete state.rests[dKey][task.id];
      if (Object.keys(state.rests[dKey]).length === 0) delete state.rests[dKey];
      saveState();
      renderAll();
      showToast(task.title, '小悦同志，已取消歇息记录，满血复活准备出发吧！', { warm: true, duration: 2600 });
      return;
    }

    pendingRestTask = task;
    restSheetTitle.textContent = `「${task.title}」今天没做到也没关系`;
    restReasonList.innerHTML = '';
    DATA.REST_REASONS.forEach((reason) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'reason-pill';
      btn.textContent = reason;
      btn.addEventListener('click', () => confirmRest(reason));
      restReasonList.appendChild(btn);
    });
    restSheet.classList.add('is-open');
  }

  function closeRestSheet() {
    restSheet.classList.remove('is-open');
    pendingRestTask = null;
  }

  function confirmRest(reason) {
    if (!pendingRestTask) return;
    const task = pendingRestTask;
    const dKey = activeDateKey();

    // 若之前打过卡，改为歇歇则撤销当日打卡
    if (state.records[dKey] && state.records[dKey][task.id]) {
      delete state.records[dKey][task.id];
      if (Object.keys(state.records[dKey]).length === 0) delete state.records[dKey];
    }

    if (!state.rests[dKey]) state.rests[dKey] = {};
    state.rests[dKey][task.id] = { reason: reason || '温柔歇息一天' };

    const comfort = drawRestQuote(task.id);
    saveState();
    closeRestSheet();
    renderAll();

    FX.spawn('warm-hug', window.innerWidth * 0.5, window.innerHeight * 0.42, state.settings.fxLevel);
    if (state.settings.sound) FX.playChime('rest');
    showToast(`${task.title} · 温柔歇息`, comfort, { warm: true, fxLabel: '暖云抱抱', duration: 5400 });
  }

  document.getElementById('restCancelBtn').addEventListener('click', closeRestSheet);
  document.getElementById('restQuickBtn').addEventListener('click', () => confirmRest('温柔歇息一天'));
  restSheet.addEventListener('click', (e) => { if (e.target === restSheet) closeRestSheet(); });

  /* =========================================================
     30 分钟体态呼吸陪伴计时器
     ========================================================= */
  const timerSheet = document.getElementById('timerSheet');
  const breathOrb = document.getElementById('breathOrb');
  const timerDigits = document.getElementById('timerDigits');
  const timerGuide = document.getElementById('timerGuide');
  const timerStartBtn = document.getElementById('timerStartBtn');
  let timerSecLeft = 30 * 60;
  let timerInterval = null;

  function formatMMSS(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function updateTimerUI() {
    timerDigits.textContent = formatMMSS(timerSecLeft);
    const running = timerInterval !== null;
    breathOrb.classList.toggle('is-running', running);
    timerStartBtn.textContent = running ? '暂停计时' : timerSecLeft < 1800 ? '继续计时' : '开始计时';
    if (!running) {
      timerGuide.textContent = timerSecLeft === 0 ? '满 30 分钟啦，优雅过关！' : '准备好就开始吧';
    } else {
      timerGuide.textContent = Math.floor(timerSecLeft / 3) % 2 === 0 ? '慢慢吸气 · 舒展肩背' : '缓缓呼气 · 沉肩放松';
    }
  }

  function stopTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    updateTimerUI();
  }

  function openTimerSheet() {
    timerSheet.classList.add('is-open');
    updateTimerUI();
  }

  document.getElementById('timerStartBtn').addEventListener('click', () => {
    if (timerInterval) {
      stopTimer();
      return;
    }
    if (timerSecLeft <= 0) timerSecLeft = 30 * 60;
    timerInterval = setInterval(() => {
      timerSecLeft = Math.max(0, timerSecLeft - 1);
      updateTimerUI();
      if (timerSecLeft === 0) {
        stopTimer();
        timerSheet.classList.remove('is-open');
        const task = DATA.TASKS.find((t) => t.id === 'posture');
        const rec = getDayRecord(activeDateKey());
        if (task && !(rec[task.id] > 0)) {
          completeTask(task, null, null);
        }
      }
    }, 1000);
    updateTimerUI();
  });

  document.getElementById('timerResetBtn').addEventListener('click', () => {
    stopTimer();
    timerSecLeft = 30 * 60;
    updateTimerUI();
  });

  document.getElementById('timerCloseBtn').addEventListener('click', () => {
    timerSheet.classList.remove('is-open');
  });

  document.getElementById('timerFinishBtn').addEventListener('click', () => {
    stopTimer();
    timerSecLeft = 30 * 60;
    timerSheet.classList.remove('is-open');
    const task = DATA.TASKS.find((t) => t.id === 'posture');
    const rec = getDayRecord(activeDateKey());
    if (task && !(rec[task.id] > 0)) {
      completeTask(task, null, null);
    } else {
      showToast('体态练习', '小悦同志啊，今天体态已经点亮过啦，加练更显气质！', { duration: 3000 });
    }
  });
  timerSheet.addEventListener('click', (e) => { if (e.target === timerSheet) timerSheet.classList.remove('is-open'); });

  /* =========================================================
     AE + PS 大作品一句话小记
     ========================================================= */
  const workSheet = document.getElementById('workSheet');
  const workInput = document.getElementById('workInput');

  function openWorkSheet() {
    const dKey = activeDateKey();
    workInput.value = state.workNotes[dKey] || '';
    workSheet.classList.add('is-open');
    setTimeout(() => workInput.focus(), 120);
  }

  document.getElementById('workCancelBtn').addEventListener('click', () => workSheet.classList.remove('is-open'));
  document.getElementById('workSaveBtn').addEventListener('click', () => {
    const dKey = activeDateKey();
    const val = workInput.value.trim();
    if (val) state.workNotes[dKey] = val;
    else delete state.workNotes[dKey];
    saveState();
    workSheet.classList.remove('is-open');
    renderAll();
    if (val) showToast('作品已收藏', `小悦同志，大作《${val}》已经收录进你的成长足迹啦！`, { duration: 3200 });
  });
  workSheet.addEventListener('click', (e) => { if (e.target === workSheet) workSheet.classList.remove('is-open'); });

  /* =========================================================
     渲染：今日页
     ========================================================= */
  function renderHero() {
    const dObj = activeDateObj();
    const dKey = activeDateKey();
    const isYesterday = editingOffset === -1;

    document.getElementById('headerDate').textContent = formatDateLabel(dObj);
    const makeupBtn = document.getElementById('makeupToggleBtn');
    makeupBtn.textContent = isYesterday ? '回到今天' : '昨日补卡';
    makeupBtn.classList.toggle('is-active', isYesterday);

    const notice = document.getElementById('makeupNotice');
    notice.textContent = `正在补记昨天（${dKey}）的打卡或歇息，睡前忘点也不留遗憾`;
    notice.classList.toggle('is-visible', isYesterday);

    const dayRec = getDayRecord(dKey);
    const dailyTasks = DATA.TASKS.filter((t) => t.freq === 'daily');
    const dailyDone = dailyTasks.filter((t) => (dayRec[t.id] || 0) > 0).length;
    const totalDoneDay = DATA.TASKS.filter((t) => (dayRec[t.id] || 0) > 0).length;

    const totalTasks = DATA.TASKS.length;
    const pct = totalDoneDay / totalTasks;
    const radius = 28;
    const circumference = 2 * Math.PI * radius;
    const ringFill = document.getElementById('ringFill');
    ringFill.style.strokeDasharray = `${circumference}`;
    ringFill.style.strokeDashoffset = `${circumference * (1 - pct)}`;
    document.getElementById('ringNum').textContent = `${totalDoneDay}/${totalTasks}`;
    document.getElementById('ringUnit').textContent = isYesterday ? '昨日' : '今日';

    const heroSub = document.getElementById('heroSub');
    if (isYesterday) {
      heroSub.textContent = totalDoneDay > 0 ? `昨天已点亮 ${totalDoneDay} 项，漏掉的直接补上吧` : '昨晚忘记打卡啦？补点一下照样算数哦';
    } else if (totalDoneDay === 0) {
      heroSub.textContent = getTimeGreeting();
    } else if (dailyDone === dailyTasks.length) {
      heroSub.textContent = '今日 6 项日常已全部达成，太自律啦！';
    } else {
      heroSub.textContent = `今天已点亮 ${totalDoneDay} 项，每一步都在悄悄发光`;
    }

    const activeDays = getActiveDayCount();
    const clamped = Math.min(activeDays, DATA.MILESTONE_DAYS);
    const journeyPct = Math.round((clamped / DATA.MILESTONE_DAYS) * 100);
    document.getElementById('journeyLabel').textContent =
      activeDays >= DATA.MILESTONE_DAYS ? '30 天之约 · 已达成' : '坚持一个月之约（中途歇息不清零）';
    document.getElementById('journeyCount').textContent = `${clamped} / ${DATA.MILESTONE_DAYS} 天`;
    document.getElementById('journeyFill').style.width = `${journeyPct}%`;

    const allBanner = document.getElementById('allDoneBanner');
    allBanner.classList.toggle('is-visible', !isYesterday && dailyDone === dailyTasks.length);
  }

  function createTaskCard(task) {
    const dKey = activeDateKey();
    const dObj = activeDateObj();
    const dayRec = getDayRecord(dKey);
    const dayRest = getDayRest(dKey);
    const doneToday = (dayRec[task.id] || 0) > 0;
    const restEntry = dayRest[task.id] || null;
    const weekCount = task.freq === 'weekly' ? getWeekCount(task.id, dObj) : 0;
    const weekMet = task.freq === 'weekly' && weekCount >= task.target;

    const card = document.createElement('div');
    card.className = `task-card${doneToday ? ' is-done' : ''}${!doneToday && restEntry ? ' is-rest' : ''}`;
    card.dataset.id = task.id;
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');

    let extraHtml = '';
    if (task.is30DayChallenge) {
      const days = Math.min(getTaskTotalDays(task.id), 30);
      const pct = Math.round((days / 30) * 100);
      extraHtml += `
        <div class="task-extra">
          <div class="mini-bar"><div class="mini-bar-fill" style="width:${pct}%"></div></div>
          <span class="mini-bar-text">${days}/30 天</span>
        </div>`;
    } else if (task.freq === 'weekly') {
      const dots = Array.from({ length: task.target }, (_, idx) =>
        `<span class="week-dot${idx < weekCount ? ' is-lit' : ''}"></span>`
      ).join('');
      const left = getDaysLeftInWeek();
      const tail = !weekMet && left <= 2 ? ` · 本周剩 ${left === 0 ? '今天' : left + ' 天'}` : '';
      const label = weekMet ? `本周已达标（${weekCount}/${task.target}）` : `本周进度 ${weekCount}/${task.target}${tail}`;
      extraHtml += `
        <div class="task-extra">
          <span class="week-dots">${dots}</span>
          <span class="mini-bar-text">${label}</span>
        </div>`;
    }

    if (task.hasFourPmHint && editingOffset === 0 && !doneToday && !restEntry) {
      extraHtml += `<div class="task-hint-pill">${getFourPmHintText()}</div>`;
    }

    if (task.hasTimer && !doneToday && !restEntry) {
      extraHtml += `<div><button type="button" class="task-tool-btn" data-tool="timer">⏱ 开启 30 分钟呼吸计时</button></div>`;
    }

    if (task.hasWorkNote && doneToday) {
      const savedName = state.workNotes[dKey];
      extraHtml += `<div><button type="button" class="task-tool-btn" data-tool="worknote">${savedName ? `✦ 《${savedName}》` : '+ 记下这件大作品的名字'}</button></div>`;
    }

    const chipLabel = doneToday
      ? editingOffset === -1 ? '昨日已打卡' : '今日已打卡'
      : restEntry
      ? '温柔歇息中'
      : task.freq === 'weekly' && weekMet
      ? '本周已完成'
      : task.badgeText;

    const descText = !doneToday && restEntry ? `已记录：${restEntry.reason}` : task.subtitle;

    card.innerHTML = `
      <span class="task-icon" aria-hidden="true">${ICONS[task.icon] || ICONS.spark}</span>
      <span class="task-body">
        <span class="task-title-row">
          <span class="task-name">${task.title}</span>
          <span class="task-chip">${chipLabel}</span>
        </span>
        <span class="task-desc">${descText}</span>
        ${extraHtml}
      </span>
      <span class="task-actions">
        ${!doneToday ? `<button type="button" class="rest-btn" data-action="rest">${restEntry ? '取消歇' : '歇歇'}</button>` : ''}
        <span class="check-orb" aria-hidden="true">${ICONS.check}</span>
      </span>
    `;

    card.addEventListener('click', (e) => {
      const restBtn = e.target.closest('[data-action="rest"]');
      if (restBtn) {
        e.stopPropagation();
        openRestSheet(task);
        return;
      }
      const toolBtn = e.target.closest('[data-tool]');
      if (toolBtn) {
        e.stopPropagation();
        if (toolBtn.dataset.tool === 'timer') openTimerSheet();
        if (toolBtn.dataset.tool === 'worknote') openWorkSheet();
        return;
      }
      completeTask(task, card, e);
    });

    return card;
  }

  function renderTasks() {
    const dailyWrap = document.getElementById('dailyTaskList');
    const weeklyWrap = document.getElementById('weeklyTaskList');
    dailyWrap.innerHTML = '';
    weeklyWrap.innerHTML = '';

    const dKey = activeDateKey();
    const dObj = activeDateObj();
    const dayRec = getDayRecord(dKey);
    const dailyTasks = DATA.TASKS.filter((t) => t.freq === 'daily');
    const weeklyTasks = DATA.TASKS.filter((t) => t.freq === 'weekly');

    const dailyDone = dailyTasks.filter((t) => (dayRec[t.id] || 0) > 0).length;
    document.getElementById('dailyMeta').textContent = `${editingOffset === -1 ? '昨日' : '今日'} ${dailyDone}/${dailyTasks.length}`;

    const weeklyMetCount = weeklyTasks.filter((t) => getWeekCount(t.id, dObj) >= t.target).length;
    document.getElementById('weeklyMeta').textContent = `本周达标 ${weeklyMetCount}/${weeklyTasks.length}`;

    dailyTasks.forEach((t) => dailyWrap.appendChild(createTaskCard(t)));
    weeklyTasks.forEach((t) => weeklyWrap.appendChild(createTaskCard(t)));
  }

  /* =========================================================
     渲染：足迹页（月历 + 作品集 + 统计）
     ========================================================= */
  function renderHistory() {
    const activeDays = getActiveDayCount();
    document.getElementById('statActiveDays').textContent = activeDays;
    document.getElementById('statStreak').textContent = getCurrentStreak();
    document.getElementById('statTotal').textContent = getTotalCheckins();

    const teaserTitle = document.getElementById('milestoneTeaserTitle');
    const teaserDesc = document.getElementById('milestoneTeaserDesc');
    const teaserBtn = document.getElementById('milestoneReplayBtn');
    if (activeDays >= DATA.MILESTONE_DAYS) {
      teaserTitle.textContent = '30 天满月约定已解锁';
      teaserDesc.textContent = '你真的做到了！随时可以再次点开专属惊喜与成绩单。';
      teaserBtn.style.display = 'inline-block';
    } else {
      const remain = DATA.MILESTONE_DAYS - activeDays;
      teaserTitle.textContent = '满月神秘惊喜 · 待解锁';
      teaserDesc.textContent = `再累计打卡 ${remain} 天，整个屏幕会为你亮起特别的话。`;
      teaserBtn.style.display = 'none';
    }

    document.getElementById('calTitle').textContent = `${viewYear} 年 ${viewMonth + 1} 月`;
    const grid = document.getElementById('calGrid');
    grid.innerHTML = '';

    const firstDay = new Date(viewYear, viewMonth, 1);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const tKey = todayKey();

    for (let i = 0; i < startOffset; i++) {
      const blank = document.createElement('div');
      blank.className = 'cal-day is-empty';
      grid.appendChild(blank);
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const rec = state.records[key] || {};
      const rst = state.rests[key] || {};
      const count = Object.values(rec).filter((v) => v > 0).length;
      const restCount = Object.keys(rst).length;

      let lv = '';
      if (count >= 5) lv = ' lv-3';
      else if (count >= 2) lv = ' lv-2';
      else if (count >= 1) lv = ' lv-1';
      else if (restCount > 0) lv = ' lv-rest';

      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `cal-day${lv}${key === tKey ? ' is-today' : ''}${key === selectedDateKey ? ' is-selected' : ''}`;
      cell.textContent = d;
      cell.addEventListener('click', () => {
        selectedDateKey = key;
        renderHistory();
      });
      grid.appendChild(cell);
    }

    const detail = document.getElementById('dayDetail');
    const selRec = state.records[selectedDateKey] || {};
    const selRest = state.rests[selectedDateKey] || {};
    const doneNames = DATA.TASKS.filter((t) => selRec[t.id] > 0).map((t) => t.title);
    const restNames = DATA.TASKS.filter((t) => selRest[t.id]).map((t) => t.title);

    const lines = [];
    if (doneNames.length > 0) lines.push(`已完成（${doneNames.length} 项）：${doneNames.join('、')}`);
    if (restNames.length > 0) lines.push(`温柔歇息（${restNames.length} 项）：${restNames.join('、')}`);
    if (state.workNotes[selectedDateKey]) lines.push(`大作品留念：《${state.workNotes[selectedDateKey]}》`);
    detail.textContent = lines.length > 0 ? `${selectedDateKey}｜${lines.join('；')}` : `${selectedDateKey}：这一天还没有记录。`;

    // 大作品陈列架
    const workKeys = Object.keys(state.workNotes || {}).sort().reverse();
    const galleryCard = document.getElementById('workGalleryCard');
    if (workKeys.length > 0) {
      galleryCard.style.display = 'block';
      document.getElementById('workGalleryList').innerHTML = workKeys
        .map((k) => `<div class="work-log-item"><span>《${state.workNotes[k]}》</span><span class="work-log-date">${k}</span></div>`)
        .join('');
    } else {
      galleryCard.style.display = 'none';
    }

    document.getElementById('habitStatsList').innerHTML = DATA.TASKS.map((t) => {
      const n = getTaskTotalDays(t.id);
      const unit = t.is30DayChallenge ? `${n} / 30 天` : `${n} 次`;
      return `<div class="habit-stat-row"><span>${t.title}</span><span class="habit-stat-count">${unit}</span></div>`;
    }).join('');
  }

  function renderSettings() {
    document.getElementById('soundSwitch').classList.toggle('is-on', !!state.settings.sound);
    document.getElementById('fxSwitch').classList.toggle('is-on', state.settings.fxLevel === 'rich');
    document.getElementById('versionStamp').textContent = `小悦同志专属打卡 · ${DATA.APP_VERSION}`;
  }

  function renderAll() {
    renderHero();
    renderTasks();
    renderHistory();
    renderSettings();
  }

  /* =========================================================
     导航与控件事件
     ========================================================= */
  document.getElementById('makeupToggleBtn').addEventListener('click', () => {
    editingOffset = editingOffset === 0 ? -1 : 0;
    renderAll();
  });

  const navItems = document.querySelectorAll('.nav-item');
  const panels = document.querySelectorAll('.tab-panel');
  navItems.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      navItems.forEach((n) => n.classList.toggle('is-active', n === btn));
      panels.forEach((p) => p.classList.toggle('is-active', p.id === `tab-${target}`));
      if (target === 'history') renderHistory();
    });
  });

  document.getElementById('calPrev').addEventListener('click', () => {
    viewMonth--;
    if (viewMonth < 0) { viewMonth = 11; viewYear--; }
    renderHistory();
  });

  document.getElementById('calNext').addEventListener('click', () => {
    viewMonth++;
    if (viewMonth > 11) { viewMonth = 0; viewYear++; }
    renderHistory();
  });

  document.getElementById('milestoneReplayBtn').addEventListener('click', openMilestoneOverlay);

  document.getElementById('soundSwitch').addEventListener('click', () => {
    state.settings.sound = !state.settings.sound;
    saveState();
    renderSettings();
    if (state.settings.sound) FX.playChime('normal');
  });

  document.getElementById('fxSwitch').addEventListener('click', () => {
    state.settings.fxLevel = state.settings.fxLevel === 'rich' ? 'soft' : 'rich';
    saveState();
    renderSettings();
    const sample = drawNextFx();
    FX.spawn(sample.id, window.innerWidth * 0.5, window.innerHeight * 0.35, state.settings.fxLevel);
  });

  /* 备份与恢复 */
  document.getElementById('exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xiaoyue-checkin-${todayKey()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('备份完成', '小悦同志，打卡和足迹备份文件已经下载好啦。', { duration: 2800 });
  });

  const importFileInput = document.getElementById('importFile');
  document.getElementById('importBtn').addEventListener('click', () => importFileInput.click());
  importFileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || typeof parsed.records !== 'object') throw new Error('invalid');
        state = Object.assign(defaultState(), parsed);
        saveState();
        renderAll();
        showToast('恢复成功', '小悦同志，之前的打卡足迹已经全部安全恢复啦！', { duration: 3200 });
      } catch (_) {
        showToast('导入失败', '文件格式不对，请选择之前导出的 JSON 备份文件哦。', { warm: true, duration: 3200 });
      }
      importFileInput.value = '';
    };
    reader.readAsText(file);
  });

  /* =========================================================
     隐蔽验收预览工具（连点星标或版本号 5 次开启）
     ========================================================= */
  function registerSecretTap() {
    secretTaps++;
    if (secretResetTimer) clearTimeout(secretResetTimer);
    secretResetTimer = setTimeout(() => (secretTaps = 0), 1800);
    if (secretTaps >= 5) {
      secretTaps = 0;
      const drawer = document.getElementById('previewDrawer');
      drawer.classList.toggle('is-open');
      document.querySelector('.nav-item[data-tab="settings"]').click();
      showToast('验收预览模式', drawer.classList.contains('is-open') ? '已展开：可一键轮播 16 套特效或预览满月惊喜。' : '已收起预览面板。', { duration: 2600 });
    }
  }

  document.getElementById('sparkTrigger').addEventListener('click', (e) => {
    const fxItem = drawNextFx();
    saveState();
    FX.spawn(fxItem.id, e.clientX, e.clientY, state.settings.fxLevel);
    if (state.settings.sound) FX.playChime('normal');
    registerSecretTap();
  });

  document.getElementById('versionStamp').addEventListener('click', registerSecretTap);

  document.getElementById('previewNextFxBtn').addEventListener('click', () => {
    const fxItem = DATA.FX_CATALOG[previewFxCursor % DATA.FX_CATALOG.length];
    previewFxCursor++;
    FX.spawn(fxItem.id, window.innerWidth * 0.5, window.innerHeight * 0.42, state.settings.fxLevel);
    if (state.settings.sound) FX.playChime('normal');
    showToast(`特效赏析 ${((previewFxCursor - 1) % DATA.FX_CATALOG.length) + 1}/${DATA.FX_CATALOG.length}`, `当前正在播放：${fxItem.label}`, { fxLabel: fxItem.label, duration: 3000 });
  });

  document.getElementById('previewRecapBtn').addEventListener('click', () => {
    openDailyRecap(true);
  });

  document.getElementById('previewMilestoneBtn').addEventListener('click', openMilestoneOverlay);

  document.getElementById('previewFill29Btn').addEventListener('click', () => {
    const now = new Date();
    for (let i = 1; i <= 29; i++) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const k = toDateKey(d);
      state.records[k] = {
        vfx: 1,
        aeps: i % 7 === 0 ? 1 : 0,
        posture: 1,
        clean: i % 3 === 0 ? 1 : 0,
        fasting: 1,
        sleep: 1,
        diet30: 1,
        offline: 1
      };
      if (!state.records[k].aeps) delete state.records[k].aeps;
      if (!state.records[k].clean) delete state.records[k].clean;
    }
    state.milestoneShown = false;
    delete state.records[todayKey()];
    saveState();
    editingOffset = 0;
    renderAll();
    document.querySelector('.nav-item[data-tab="today"]').click();
    showToast('已模拟第 29 天', '现在任意打一次今日的卡，就会立刻触发满 30 天全屏盛典！', { duration: 4000 });
  });

  document.getElementById('previewResetBtn').addEventListener('click', () => {
    state = defaultState();
    editingOffset = 0;
    saveState();
    renderAll();
    showToast('已恢复初始状态', '所有演示记录已清空。', { duration: 2400 });
  });

  /* 开屏封面 */
  const splash = document.getElementById('splashCover');
  function dismissSplash() {
    if (!splash || splash.classList.contains('is-leaving')) return;
    splash.classList.add('is-leaving');
    setTimeout(() => { if (splash.parentNode) splash.parentNode.removeChild(splash); }, 580);
  }
  if (splash) {
    splash.addEventListener('click', dismissSplash);
    setTimeout(dismissSplash, 1150);
  }

  /* 离线缓存 */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  renderAll();
  maybeShowDailyRecap();
})();
