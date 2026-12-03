/**
 * Pure Vocabulary Store for 活词 Lexis v2
 * Tracks daily fixed 30–35 new word goal, FSRS-5 cards, next-day mandatory spelling locks,
 * 56-day heatmap, 7-day forgetting-curve forecast, and full JSON backup/restore.
 */

import {
  createCard,
  schedule,
  STATE,
  RATING,
  isDueForMandatorySpell,
  isScheduledSpellTomorrow,
  buildDailyPlan
} from './fsrs.js';

const STORAGE_KEY = 'lexis_v2_state';

export function todayKey(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function createDefaultState() {
  return {
    version: 2,
    cfg: {
      theme: 'abyss',      // 'abyss' (极光深海) | 'dusk' (暮霭紫霞) | 'mist' (晨雾琉璃)
      dailyGoal: 32,       // Fixed 30–35 new words/day
      retention: 0.90,     // FSRS-5 target retention
      rate: 1.0,           // 1.0x or 0.8x slow American audio
      autoPlay: true,      // Auto-play real US voice on each word
      keySound: true       // Subtle tactile mechanical sound when typing spelling
    },
    cards: {},             // wordId -> FSRS Card
    daily: {},             // YYYY-MM-DD -> { newDone, reviews, spellPassed, wrongCount }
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
        cfg: { ...def.cfg, ...(parsed.cfg || {}) },
        cards: parsed.cards || {},
        daily: parsed.daily || {}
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
    } catch {}
  }

  getCard(id) {
    return this.state.cards[id] || createCard(id);
  }

  ensureToday(ts = Date.now()) {
    const k = todayKey(ts);
    if (!this.state.daily[k]) {
      this.state.daily[k] = { newDone: 0, reviews: 0, spellPassed: 0, wrongCount: 0 };
    }
    return this.state.daily[k];
  }

  getTodayLog(ts = Date.now()) {
    return this.state.daily[todayKey(ts)] || { newDone: 0, reviews: 0, spellPassed: 0, wrongCount: 0 };
  }

  recordReview(id, rating, now = Date.now(), opts = {}) {
    const prev = this.getCard(id);
    const wasNew = prev.state === STATE.NEW;
    const next = schedule(prev, rating, now, {
      retention: this.state.cfg.retention,
      fromSpellPass: Boolean(opts.fromSpellPass)
    });
    this.state.cards[id] = next;

    const log = this.ensureToday(now);
    log.reviews += 1;
    if (wasNew) log.newDone += 1;
    if (rating === RATING.AGAIN) log.wrongCount += 1;
    if (opts.fromSpellPass && rating !== RATING.AGAIN) log.spellPassed += 1;
    this.save();
    return next;
  }

  toggleStar(id) {
    const c = { ...this.getCard(id) };
    c.starred = !c.starred;
    this.state.cards[id] = c;
    this.save();
    return c.starred;
  }

  updateCfg(patch) {
    this.state.cfg = { ...this.state.cfg, ...patch };
    this.save();
  }

  getDailyPlan(allWordIds, now = Date.now()) {
    const log = this.getTodayLog(now);
    return buildDailyPlan(allWordIds, this.state.cards, log.newDone, this.state.cfg.dailyGoal, now);
  }

  getSummary(allWordIds, now = Date.now()) {
    let mastered = 0;
    let learning = 0;
    let spellDueCount = 0;
    let spellTomorrowCount = 0;
    let starredCount = 0;

    for (const id of allWordIds) {
      const c = this.state.cards[id];
      if (!c) continue;
      if (c.starred) starredCount++;
      if (isDueForMandatorySpell(c, now)) spellDueCount++;
      else if (isScheduledSpellTomorrow(c, now)) spellTomorrowCount++;

      if (c.state === STATE.REVIEW && c.s >= 7) mastered++;
      else if (c.state !== STATE.NEW) learning++;
    }

    return {
      total: allWordIds.length,
      mastered,
      learning,
      unseen: Math.max(0, allWordIds.length - mastered - learning),
      spellDueCount,
      spellTomorrowCount,
      starredCount
    };
  }

  getStreak(now = Date.now()) {
    let streak = 0;
    const d = new Date(now);
    for (let i = 0; i < 365; i++) {
      const log = this.state.daily[todayKey(d.getTime())];
      if (log && log.reviews > 0) streak++;
      else if (i > 0) break;
      d.setDate(d.getDate() - 1);
    }
    return streak;
  }

  getForecast7Days(now = Date.now()) {
    const DAY = 86400000;
    const base = new Date(now);
    base.setHours(0, 0, 0, 0);
    const t0 = base.getTime();
    const counts = new Array(7).fill(0);

    for (const c of Object.values(this.state.cards)) {
      if (c.state === STATE.NEW) continue;
      const targetDue = Math.min(
        c.due > 0 ? c.due : Infinity,
        c.mustSpellAfter > 0 ? c.mustSpellAfter : Infinity
      );
      if (!Number.isFinite(targetDue)) continue;
      const diff = Math.floor((targetDue - t0) / DAY);
      if (diff <= 0) counts[0]++;
      else if (diff < 7) counts[diff]++;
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
      const n = log ? log.reviews : 0;
      const lv = n === 0 ? 0 : n < 15 ? 1 : n < 35 ? 2 : n < 60 ? 3 : 4;
      out.push({ key: k, n, lv });
      d.setDate(d.getDate() + 1);
    }
    return out;
  }

  exportJSON() {
    return JSON.stringify({ ...this.state, exportedAt: Date.now() }, null, 2);
  }

  importJSON(str) {
    const parsed = JSON.parse(str);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.cards !== 'object') {
      throw new Error('备份文件格式无效');
    }
    const def = createDefaultState();
    this.state = {
      ...def,
      ...parsed,
      cfg: { ...def.cfg, ...(parsed.cfg || {}) },
      cards: parsed.cards || {},
      daily: parsed.daily || {}
    };
    this.save();
  }
}
