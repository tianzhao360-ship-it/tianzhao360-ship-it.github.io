/**
 * Pure Vocabulary Store for 活词 Lexis v2.1
 * - Fixed daily quota: 30–35 new words (default 35)
 * - Tracks exact today learnedIds for End-of-Day 35-Word Quiz Checkpoint
 * - Any word missed in study OR missed in Today's Quiz automatically enters
 *   Wrong Book (inWrongBook=true) + Next-Day Mandatory Spelling Lock (mustSpellAfter)
 */

import {
  createCard,
  schedule,
  STATE,
  RATING,
  startOfTomorrow,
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
      theme: 'abyss',       // 'abyss' | 'dusk' | 'mist'
      dailyGoal: 35,        // Fixed 30–35 new words/day (default 35)
      retention: 0.90,
      rate: 1.0,
      autoPlay: true,
      keySound: true,
      quizTimer: true       // 5-second reflex timer during Daily Quiz
    },
    cards: {},
    daily: {},              // YYYY-MM-DD -> { newDone, reviews, spellPassed, wrongCount, learnedIds, quizDone, quizTotal, quizWrongIds }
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
      this.state.daily[k] = {
        newDone: 0,
        reviews: 0,
        spellPassed: 0,
        wrongCount: 0,
        learnedIds: [],
        quizDone: false,
        quizTotal: 0,
        quizWrongIds: []
      };
    }
    const log = this.state.daily[k];
    if (!Array.isArray(log.learnedIds)) log.learnedIds = [];
    if (!Array.isArray(log.quizWrongIds)) log.quizWrongIds = [];
    return log;
  }

  getTodayLog(ts = Date.now()) {
    const log = this.state.daily[todayKey(ts)];
    return log ? {
      newDone: log.newDone || 0,
      reviews: log.reviews || 0,
      spellPassed: log.spellPassed || 0,
      wrongCount: log.wrongCount || 0,
      learnedIds: Array.isArray(log.learnedIds) ? log.learnedIds : [],
      quizDone: Boolean(log.quizDone),
      quizTotal: log.quizTotal || 0,
      quizWrongIds: Array.isArray(log.quizWrongIds) ? log.quizWrongIds : []
    } : {
      newDone: 0,
      reviews: 0,
      spellPassed: 0,
      wrongCount: 0,
      learnedIds: [],
      quizDone: false,
      quizTotal: 0,
      quizWrongIds: []
    };
  }

  recordReview(id, rating, now = Date.now(), opts = {}) {
    const prev = this.getCard(id);
    const wasNew = prev.state === STATE.NEW;
    const next = schedule(prev, rating, now, {
      retention: this.state.cfg.retention,
      fromSpellPass: Boolean(opts.fromSpellPass)
    });

    if (rating === RATING.AGAIN) {
      next.inWrongBook = true;
      next.wrongTimes = (prev.wrongTimes || 0) + 1;
    } else if (opts.fromSpellPass) {
      next.inWrongBook = false;
    }
    this.state.cards[id] = next;

    const log = this.ensureToday(now);
    log.reviews += 1;
    if (wasNew) log.newDone += 1;
    if (!log.learnedIds.includes(id)) log.learnedIds.push(id);
    if (rating === RATING.AGAIN) log.wrongCount += 1;
    if (opts.fromSpellPass && rating !== RATING.AGAIN) log.spellPassed += 1;
    this.save();
    return next;
  }

  /**
   * Record result of Today's End-of-Day Quiz Checkpoint.
   * Failed word -> IMMEDIATELY added to Wrong Book + locked for mandatory spelling tomorrow!
   */
  recordQuizItem(id, passed, now = Date.now()) {
    const prev = this.getCard(id);
    const log = this.ensureToday(now);

    if (!passed) {
      const next = {
        ...prev,
        state: prev.state === STATE.NEW ? STATE.LEARNING : STATE.RELEARNING,
        lapses: (prev.lapses || 0) + 1,
        wrongTimes: (prev.wrongTimes || 0) + 1,
        inWrongBook: true,
        mustSpellAfter: startOfTomorrow(now),
        due: startOfTomorrow(now),
        last: now
      };
      this.state.cards[id] = next;
      log.wrongCount += 1;
      if (!log.quizWrongIds.includes(id)) log.quizWrongIds.push(id);
      this.save();
      return next;
    }
    return prev;
  }

  markDailyQuizFinished(totalCount, wrongIds, now = Date.now()) {
    const log = this.ensureToday(now);
    log.quizDone = true;
    log.quizTotal = totalCount;
    log.quizWrongIds = [...new Set(wrongIds)];
    this.save();
  }

  removeFromWrongBook(id) {
    const c = this.state.cards[id];
    if (!c) return;
    c.inWrongBook = false;
    c.mustSpellAfter = 0;
    this.save();
  }

  getWrongBookIds(allWordIds, now = Date.now()) {
    const items = [];
    for (const id of allWordIds) {
      const c = this.state.cards[id];
      if (!c) continue;
      if (c.inWrongBook || isDueForMandatorySpell(c, now) || isScheduledSpellTomorrow(c, now)) {
        items.push({ id, wrongTimes: c.wrongTimes || c.lapses || 1, dueNow: isDueForMandatorySpell(c, now) });
      }
    }
    items.sort((a, b) => (b.dueNow - a.dueNow) || (b.wrongTimes - a.wrongTimes));
    return items.map(x => x.id);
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
    let mastered = 0, learning = 0, spellDueCount = 0, spellTomorrowCount = 0, wrongBookCount = 0;
    for (const id of allWordIds) {
      const c = this.state.cards[id];
      if (!c) continue;
      if (c.inWrongBook || isDueForMandatorySpell(c, now) || isScheduledSpellTomorrow(c, now)) wrongBookCount++;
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
      wrongBookCount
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
