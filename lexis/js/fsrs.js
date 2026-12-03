/**
 * FSRS-5 Forgetting Curve + Next-Day Mandatory Spelling Lock Engine
 *
 * Pure vocabulary mastery rules tailored for YG:
 *  1. Fixed daily new word goal: 30–35 words/day (default 32).
 *  2. Authentic FSRS-5 forgetting curve (19-parameter open-source model).
 *  3. Hard rule for wrong words:
 *     - Any word rated AGAIN (1) or failed in quiz/spelling gets:
 *         mustSpellAfter = startOfTomorrow(now)
 *     - On the next day (or later), that word is AUTOMATICALLY placed at the
 *       front of the session in MANDATORY SPELLING MODE (hear real US human audio +
 *       see Chinese meaning -> must spell letter-by-letter accurately to unlock!).
 *     - Failing the spelling test keeps mustSpellAfter locked for tomorrow again.
 */

export const STATE = Object.freeze({
  NEW: 0,
  LEARNING: 1,
  REVIEW: 2,
  RELEARNING: 3
});

export const RATING = Object.freeze({
  AGAIN: 1,  // 不认识 / 拼错 -> 当轮回炉 + 明天强制拼写
  HARD: 2,   // 有点模糊
  GOOD: 3,   // 记住了
  EASY: 4    // 太简单
});

export const DEFAULT_W = Object.freeze([
  0.40255, 1.18385, 3.173, 15.69105,
  7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925,
  1.9395, 0.11, 0.29605, 2.2698,
  0.2315, 2.9898,
  0.51655, 0.6621
]);

const DECAY = -0.5;
const FACTOR = 19 / 81;
const DAY_MS = 86400000;
const MIN_MS = 60000;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function startOfDay(ts = Date.now()) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function startOfTomorrow(ts = Date.now()) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

export function createCard(id) {
  return {
    id,
    state: STATE.NEW,
    due: 0,
    s: 0,
    d: 0,
    reps: 0,
    lapses: 0,
    last: 0,
    // Timestamp (local midnight of next day) when this wrong word MUST appear for spelling
    mustSpellAfter: 0,
    wrongToday: false,
    spellPassed: 0,
    starred: false
  };
}

export function retrievability(elapsedDays, stability) {
  if (stability <= 0) return 0;
  if (elapsedDays <= 0) return 1;
  return Math.pow(1 + (FACTOR * elapsedDays) / stability, DECAY);
}

export function nextInterval(stability, desiredRetention = 0.9, maxInterval = 365) {
  const r = clamp(desiredRetention, 0.78, 0.96);
  const raw = (stability / FACTOR) * (Math.pow(r, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, maxInterval);
}

function initStability(rating, w = DEFAULT_W) {
  return Math.max(0.1, w[rating - 1]);
}

function initDifficulty(rating, w = DEFAULT_W) {
  return clamp(w[4] - Math.exp(w[5] * (rating - 1)) + 1, 1, 10);
}

function nextDifficulty(d, rating, w = DEFAULT_W) {
  const d0Easy = initDifficulty(RATING.EASY, w);
  const delta = -w[6] * (rating - 3);
  const nextD = d + delta * ((10 - d) / 9);
  return clamp(w[7] * d0Easy + (1 - w[7]) * nextD, 1, 10);
}

function shortTermStability(s, rating, w = DEFAULT_W) {
  return Math.max(0.1, s * Math.exp(w[17] * (rating - 3 + w[18])));
}

function nextRecallStability(d, s, r, rating, w = DEFAULT_W) {
  const hardPenalty = rating === RATING.HARD ? w[15] : 1;
  const easyBonus = rating === RATING.EASY ? w[16] : 1;
  const inc =
    Math.exp(w[8]) *
    (11 - d) *
    Math.pow(s, -w[9]) *
    (Math.exp((1 - r) * w[10]) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.1, s * (1 + inc));
}

function nextForgetStability(d, s, r, w = DEFAULT_W) {
  const sNew =
    w[11] *
    Math.pow(d, -w[12]) *
    (Math.pow(s + 1, w[13]) - 1) *
    Math.exp((1 - r) * w[14]);
  return Math.max(0.1, Math.min(sNew, s));
}

/**
 * Is this card currently locked for mandatory spelling today?
 * True whenever mustSpellAfter > 0 and now >= mustSpellAfter.
 */
export function isDueForMandatorySpell(card, now = Date.now()) {
  return Boolean(card && card.mustSpellAfter > 0 && now >= card.mustSpellAfter);
}

/**
 * Is this card scheduled to appear tomorrow for mandatory spelling?
 */
export function isScheduledSpellTomorrow(card, now = Date.now()) {
  return Boolean(card && card.mustSpellAfter > now);
}

/**
 * Schedule next FSRS-5 state + enforce Next-Day Mandatory Spelling rule.
 * opts.fromSpellPass: true when the user just passed the mandatory spelling test!
 */
export function schedule(card, rating, now = Date.now(), opts = {}) {
  const retention = opts.retention ?? 0.9;
  const maxInterval = opts.maxInterval ?? 365;
  const w = opts.w ?? DEFAULT_W;
  const c = { ...card };

  const elapsedDays = c.last > 0 ? Math.max(0, (now - c.last) / DAY_MS) : 0;
  c.reps = (c.reps || 0) + 1;
  c.last = now;

  if (rating === RATING.AGAIN) {
    // Hard rule: mark for mandatory spelling starting tomorrow 00:00
    c.mustSpellAfter = startOfTomorrow(now);
    c.wrongToday = true;
  } else if (opts.fromSpellPass) {
    // Successfully spelled yesterday's wrong word -> unlock!
    c.mustSpellAfter = 0;
    c.wrongToday = false;
    c.spellPassed = (c.spellPassed || 0) + 1;
  }

  const todayMidnight = startOfDay(now);
  const dueInDays = days => todayMidnight + Math.max(1, days) * DAY_MS;

  if (c.state === STATE.NEW) {
    c.d = initDifficulty(rating, w);
    c.s = initStability(rating, w);
    if (rating === RATING.AGAIN) {
      c.state = STATE.LEARNING;
      c.lapses = (c.lapses || 0) + 1;
      c.due = dueInDays(1);
    } else if (rating === RATING.HARD) {
      c.state = STATE.REVIEW;
      c.due = dueInDays(1);
    } else if (rating === RATING.GOOD) {
      c.state = STATE.REVIEW;
      c.due = dueInDays(nextInterval(c.s, retention, maxInterval));
    } else {
      c.state = STATE.REVIEW;
      c.due = dueInDays(Math.max(4, nextInterval(c.s, retention, maxInterval)));
    }
  } else if (c.state === STATE.LEARNING || c.state === STATE.RELEARNING) {
    c.d = nextDifficulty(c.d || initDifficulty(RATING.GOOD, w), rating, w);
    c.s = shortTermStability(c.s || initStability(RATING.GOOD, w), rating, w);
    if (rating === RATING.AGAIN) {
      c.lapses = (c.lapses || 0) + 1;
      c.due = dueInDays(1);
    } else if (rating === RATING.HARD) {
      c.state = STATE.REVIEW;
      c.due = dueInDays(1);
    } else if (rating === RATING.GOOD) {
      c.state = STATE.REVIEW;
      c.due = dueInDays(nextInterval(c.s, retention, maxInterval));
    } else {
      c.state = STATE.REVIEW;
      c.due = dueInDays(Math.max(3, nextInterval(c.s, retention, maxInterval)));
    }
  } else {
    const r = retrievability(elapsedDays, c.s);
    c.d = nextDifficulty(c.d, rating, w);
    if (rating === RATING.AGAIN) {
      c.lapses = (c.lapses || 0) + 1;
      c.s = nextForgetStability(c.d, c.s, r, w);
      c.state = STATE.RELEARNING;
      c.due = dueInDays(1);
    } else {
      c.s = elapsedDays < 1
        ? shortTermStability(c.s, rating, w)
        : nextRecallStability(c.d, c.s, r, rating, w);
      let ivl = nextInterval(c.s, retention, maxInterval);
      if (rating === RATING.HARD) ivl = Math.max(1, Math.min(ivl, Math.round(elapsedDays * 1.2) || 1));
      if (rating === RATING.EASY) ivl = Math.max(ivl, Math.round(elapsedDays * 1.5) + 1);
      c.state = STATE.REVIEW;
      c.due = dueInDays(ivl);
    }
  }
  return c;
}

export function formatInterval(ms) {
  if (ms <= 0) return '现在';
  const days = Math.round(ms / DAY_MS);
  if (days >= 1) {
    if (days < 30) return `${days}天`;
    const months = (days / 30).toFixed(1).replace(/\.0$/, '');
    return `${months}个月`;
  }
  const mins = Math.round(ms / MIN_MS);
  if (mins < 60) return `${Math.max(1, mins)}分钟`;
  return `${Math.round(mins / 60)}小时`;
}

export function previewRatings(card, now = Date.now(), opts = {}) {
  const out = {};
  const base = startOfDay(now);
  for (const r of [RATING.AGAIN, RATING.HARD, RATING.GOOD, RATING.EASY]) {
    if (r === RATING.AGAIN) {
      out[r] = '明天必拼';
      continue;
    }
    const next = schedule(card, r, now, opts);
    out[r] = formatInterval(next.due - base);
  }
  return out;
}

/**
 * Build today's exact study plan:
 *  - spellDue: Yesterday's wrong words locked for mandatory spelling FIRST!
 *  - reviewDue: Other FSRS-5 due reviews sorted by lowest retrievability
 *  - newToday: Remaining new words needed to hit today's fixed 30-35 daily quota
 */
export function buildDailyPlan(allWordIds, cardMap, todayNewDone, dailyGoal = 32, now = Date.now()) {
  const spellDue = [];
  const reviewDue = [];
  const fresh = [];
  const spellTomorrow = [];

  for (const id of allWordIds) {
    const c = cardMap[id];
    if (!c || c.state === STATE.NEW) {
      fresh.push(id);
      continue;
    }
    if (isDueForMandatorySpell(c, now)) {
      spellDue.push({ id, lapses: c.lapses || 1, last: c.last || 0 });
      continue;
    }
    if (isScheduledSpellTomorrow(c, now)) {
      spellTomorrow.push(id);
    }
    if (c.due > 0 && c.due <= now) {
      const elapsed = c.last > 0 ? Math.max(0, (now - c.last) / DAY_MS) : 0;
      const r = c.s > 0 ? retrievability(elapsed, c.s) : 0;
      reviewDue.push({ id, r });
    }
  }

  spellDue.sort((a, b) => b.lapses - a.lapses || a.last - b.last);
  reviewDue.sort((a, b) => a.r - b.r);

  const remainNew = Math.max(0, dailyGoal - todayNewDone);
  const newToday = fresh.slice(0, remainNew);

  return {
    spellDue: spellDue.map(x => x.id),
    reviewDue: reviewDue.map(x => x.id),
    newToday,
    spellTomorrow
  };
}
