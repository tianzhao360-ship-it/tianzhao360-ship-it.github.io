/**
 * Persistent Store for 活词 Lexis
 * - Versioned localStorage state with safe fallback (works in Browser + Node tests)
 * - Full JSON export/import backup
 * - Daily logs, heatmap, 7-day forecast, CET-6 exam countdown calculator
 */

import { createCard, schedule, masteryStage, isLeech, STATE } from './fsrs.js';

const STORAGE_KEY = 'lexis_state_v1';

export function todayKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function defaultExamDate() {
  // Default to upcoming June or December CET-6 window
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  if (m < 6) return `${y}-06-14`;
  if (m < 12) return `${y}-12-13`;
  return `${y + 1}-06-13`;
}

export function createDefaultState() {
  return {
    version: 1,
    cfg: {
      theme: 'paper',        // 'paper' | 'ink'
      deck: 'cet6',          // 'cet6' | 'spoken' | 'custom'
      cetVol: 'all',         // 'all' | '0'..'6'
      spokenGroup: 'all',
      dailyNew: 20,
      sessionSize: 10,
      retention: 0.90,
      rate: 1.0,
      accent: 'us',          // 'us' | 'uk'
      autoPlay: true,
      showLens: true,        // Connected speech & weak form lens
      examDate: defaultExamDate(),
      // Optional AI settings (stored strictly in user's own localStorage, NEVER in repo)
      aiProvider: 'qwen',    // 'qwen' | 'deepseek' | 'openai' | 'custom'
      aiBase: '',
      aiModel: '',
      aiKeys: { qwen: '', deepseek: '', openai: '', custom: '' }
    },
    cards: {},               // wordId -> FSRS Card
    customWords: [],         // User extracted/added words
    daily: {},               // 'YYYY-MM-DD' -> { reviews, newLearned, spoken, outputs, minutes }
    aiCache: {},             // wordId -> { freshSent, freshZh, upgradedAt }
    placementDone: false,
    updatedAt: Date.now()
  };
}

export class LexisStore {
  constructor(storage = null) {
    this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    this.state = this.load();
  }

  load() {
    const def = createDefaultState();
    if (!this.storage) return def;
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return def;
      const parsed = JSON.parse(raw);
      return {
        ...def,
        ...parsed,
        cfg: {
          ...def.cfg,
          ...(parsed.cfg || {}),
          aiKeys: { ...def.cfg.aiKeys, ...(parsed.cfg?.aiKeys || {}) }
        },
        cards: parsed.cards || {},
        customWords: Array.isArray(parsed.customWords) ? parsed.customWords : [],
        daily: parsed.daily || {},
        aiCache: parsed.aiCache || {}
      };
    } catch {
      return def;
    }
  }

  save() {
    this.state.updatedAt = Date.now();
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch (err) {
      console.warn('LexisStore save failed:', err);
    }
  }

  getCard(id) {
    return this.state.cards[id] || createCard(id);
  }

  ensureToday(ts = Date.now()) {
    const k = todayKey(ts);
    if (!this.state.daily[k]) {
      this.state.daily[k] = { reviews: 0, newLearned: 0, spoken: 0, outputs: 0 };
    }
    return this.state.daily[k];
  }

  recordReview(id, rating, now = Date.now()) {
    const prev = this.getCard(id);
    const wasNew = prev.state === STATE.NEW && !prev.known;
    const next = schedule(prev, rating, now, { retention: this.state.cfg.retention });
    this.state.cards[id] = next;

    const log = this.ensureToday(now);
    log.reviews += 1;
    if (wasNew) log.newLearned += 1;
    this.save();
    return next;
  }

  markKnown(id, now = Date.now()) {
    const prev = this.getCard(id);
    const next = {
      ...prev,
      state: STATE.REVIEW,
      s: Math.max(prev.s || 0, 30),
      d: prev.d || 3.5,
      known: true,
      last: now,
      due: now + 30 * 86400000
    };
    this.state.cards[id] = next;
    this.save();
    return next;
  }

  recordSpoken(id, score, now = Date.now()) {
    const c = { ...this.getCard(id) };
    if (score >= 65) c.spoken = (c.spoken || 0) + 1;
    c.bestSpoken = Math.max(c.bestSpoken || 0, score);
    this.state.cards[id] = c;
    const log = this.ensureToday(now);
    log.spoken += 1;
    this.save();
    return c;
  }

  recordOutput(ids, now = Date.now()) {
    for (const id of ids) {
      const c = { ...this.getCard(id) };
      c.output = (c.output || 0) + 1;
      this.state.cards[id] = c;
    }
    const log = this.ensureToday(now);
    log.outputs += 1;
    this.save();
  }

  addCustomWord(wordObj) {
    const exists = this.state.customWords.some(x => x.id === wordObj.id);
    if (!exists) {
      this.state.customWords.unshift(wordObj);
      this.save();
    }
    return !exists;
  }

  removeCustomWord(id) {
    this.state.customWords = this.state.customWords.filter(x => x.id !== id);
    this.save();
  }

  updateCfg(patch) {
    this.state.cfg = { ...this.state.cfg, ...patch };
    this.save();
  }

  setAiKey(provider, key) {
    this.state.cfg.aiKeys[provider] = (key || '').trim();
    this.save();
  }

  getActiveAiKey() {
    const p = this.state.cfg.aiProvider;
    return (this.state.cfg.aiKeys[p] || '').trim();
  }

  exportJSON() {
    // Export progress safely WITHOUT exporting private API keys by default
    const safeCfg = { ...this.state.cfg, aiKeys: { qwen: '', deepseek: '', openai: '', custom: '' } };
    return JSON.stringify({ ...this.state, cfg: safeCfg, exportedAt: Date.now() }, null, 2);
  }

  importJSON(jsonStr) {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.cards !== 'object') {
      throw new Error('无效的备份文件格式');
    }
    const keepKeys = { ...this.state.cfg.aiKeys };
    const def = createDefaultState();
    this.state = {
      ...def,
      ...parsed,
      cfg: { ...def.cfg, ...(parsed.cfg || {}), aiKeys: keepKeys },
      cards: parsed.cards || {},
      customWords: Array.isArray(parsed.customWords) ? parsed.customWords : [],
      daily: parsed.daily || {},
      aiCache: parsed.aiCache || {}
    };
    this.save();
    return this.state;
  }

  getStreak(now = Date.now()) {
    let streak = 0;
    const d = new Date(now);
    for (let i = 0; i < 365; i++) {
      const k = todayKey(d.getTime());
      const log = this.state.daily[k];
      const active = log && (log.reviews > 0 || log.spoken > 0 || log.outputs > 0);
      if (active) {
        streak++;
      } else if (i > 0) {
        break;
      }
      d.setDate(d.getDate() - 1);
    }
    return streak;
  }

  getDeckStats(wordIds, now = Date.now()) {
    let stageNew = 0, stageLearn = 0, stagePassive = 0, stageActive = 0, dueCount = 0, leechCount = 0;
    for (const id of wordIds) {
      const c = this.state.cards[id];
      const st = masteryStage(c);
      if (st === 'new') stageNew++;
      else if (st === 'learning') stageLearn++;
      else if (st === 'passive') stagePassive++;
      else stageActive++;

      if (c && c.due > 0 && c.due <= now) dueCount++;
      if (c && isLeech(c)) leechCount++;
    }
    return {
      total: wordIds.length,
      stageNew,
      stageLearn,
      stagePassive,
      stageActive,
      mastered: stagePassive + stageActive,
      dueCount,
      leechCount
    };
  }

  getForecast7Days(now = Date.now()) {
    const DAY = 86400000;
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const base = startOfToday.getTime();
    const counts = new Array(7).fill(0);

    for (const c of Object.values(this.state.cards)) {
      if (!c.due || c.state === STATE.NEW) continue;
      const diffDay = Math.floor((c.due - base) / DAY);
      if (diffDay <= 0) counts[0] += 1;
      else if (diffDay < 7) counts[diffDay] += 1;
    }
    return counts;
  }

  getHeatmap(days = 56, now = Date.now()) {
    const out = [];
    const d = new Date(now);
    d.setDate(d.getDate() - (days - 1));
    for (let i = 0; i < days; i++) {
      const k = todayKey(d.getTime());
      const log = this.state.daily[k];
      const total = log ? (log.reviews + log.spoken * 2 + log.outputs * 3) : 0;
      const level = total === 0 ? 0 : total < 10 ? 1 : total < 25 ? 2 : total < 50 ? 3 : 4;
      out.push({ key: k, total, level });
      d.setDate(d.getDate() + 1);
    }
    return out;
  }

  getCet6Countdown(cetWordIds, now = Date.now()) {
    const targetTs = new Date(this.state.cfg.examDate + 'T09:00:00').getTime();
    const daysLeft = Math.max(1, Math.ceil((targetTs - now) / 86400000));
    const stats = this.getDeckStats(cetWordIds, now);
    const remaining = Math.max(0, stats.total - stats.mastered);
    const recommendedDaily = Math.ceil(remaining / Math.max(1, daysLeft - 14));
    const estDaysAtCurrentPace = Math.ceil(remaining / Math.max(1, this.state.cfg.dailyNew));
    return {
      daysLeft,
      remaining,
      coveragePct: Math.round((stats.mastered / Math.max(1, stats.total)) * 100),
      recommendedDaily: Math.min(80, Math.max(10, recommendedDaily)),
      estDaysAtCurrentPace,
      onTrack: estDaysAtCurrentPace <= daysLeft
    };
  }
}
