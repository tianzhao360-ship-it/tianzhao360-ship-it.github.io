/**
 * FSRS-5 (Free Spaced Repetition Scheduler v5) Implementation
 * Reference: open-spaced-repetition/fsrs4anki (19-parameter FSRS-5 model)
 * States: 0 = New, 1 = Learning, 2 = Review, 3 = Relearning
 * Ratings: 1 = Again, 2 = Hard, 3 = Good, 4 = Easy
 */

export const STATE = Object.freeze({
  NEW: 0,
  LEARNING: 1,
  REVIEW: 2,
  RELEARNING: 3
});

export const RATING = Object.freeze({
  AGAIN: 1,
  HARD: 2,
  GOOD: 3,
  EASY: 4
});

// Official FSRS-5 default 19 weights
export const DEFAULT_W = Object.freeze([
  0.40255, 1.18385, 3.173, 15.69105,
  7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925,
  1.9395, 0.11, 0.29605, 2.2698,
  0.2315, 2.9898,
  0.51655, 0.6621
]);

const DECAY = -0.5;
const FACTOR = 19 / 81; // ensures R(S, S) = 0.9
const DAY_MS = 86400000;
const MIN_MS = 60000;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function createCard(id) {
  return {
    id,
    state: STATE.NEW,
    due: 0,
    s: 0,          // Stability (days)
    d: 0,          // Difficulty (1..10)
    reps: 0,       // Total reviews
    lapses: 0,     // Forgot count
    last: 0,       // Last review timestamp (ms)
    modeIdx: 0,    // Rotates 4 anti-cue modes: 0=context, 1=listen, 2=collocation, 3=spell
    spoken: 0,     // Successful shadowing / speaking count
    output: 0,     // Active sentence output count
    known: false   // Marked known via placement test or quick-pass
  };
}

export function retrievability(elapsedDays, stability) {
  if (stability <= 0) return 0;
  if (elapsedDays <= 0) return 1;
  return Math.pow(1 + (FACTOR * elapsedDays) / stability, DECAY);
}

export function nextInterval(stability, desiredRetention = 0.9, maxInterval = 365) {
  const r = clamp(desiredRetention, 0.75, 0.97);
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
  // Mean reversion toward D0(4)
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
 * Schedule next state of a card for a given rating.
 * Returns a new card object (pure function, no mutation).
 */
export function schedule(card, rating, now = Date.now(), opts = {}) {
  const retention = opts.retention ?? 0.9;
  const maxInterval = opts.maxInterval ?? 365;
  const w = opts.w ?? DEFAULT_W;
  const c = { ...card };

  const elapsedDays = c.last > 0 ? Math.max(0, (now - c.last) / DAY_MS) : 0;
  c.reps = (c.reps || 0) + 1;
  c.last = now;

  if (c.state === STATE.NEW) {
    c.d = initDifficulty(rating, w);
    c.s = initStability(rating, w);

    if (rating === RATING.AGAIN) {
      c.state = STATE.LEARNING;
      c.lapses = (c.lapses || 0) + 1;
      c.due = now + 5 * MIN_MS;
    } else if (rating === RATING.HARD) {
      c.state = STATE.LEARNING;
      c.due = now + 15 * MIN_MS;
    } else if (rating === RATING.GOOD) {
      c.state = STATE.REVIEW;
      const ivl = nextInterval(c.s, retention, maxInterval);
      c.due = now + ivl * DAY_MS;
    } else {
      // Easy
      c.state = STATE.REVIEW;
      const ivl = Math.max(4, nextInterval(c.s, retention, maxInterval));
      c.due = now + ivl * DAY_MS;
    }
  } else if (c.state === STATE.LEARNING || c.state === STATE.RELEARNING) {
    c.d = nextDifficulty(c.d || initDifficulty(RATING.GOOD, w), rating, w);
    c.s = shortTermStability(c.s || initStability(RATING.GOOD, w), rating, w);

    if (rating === RATING.AGAIN) {
      c.due = now + 5 * MIN_MS;
    } else if (rating === RATING.HARD) {
      c.due = now + 20 * MIN_MS;
    } else if (rating === RATING.GOOD) {
      c.state = STATE.REVIEW;
      const ivl = nextInterval(c.s, retention, maxInterval);
      c.due = now + ivl * DAY_MS;
    } else {
      c.state = STATE.REVIEW;
      const ivl = Math.max(3, nextInterval(c.s, retention, maxInterval));
      c.due = now + ivl * DAY_MS;
    }
  } else {
    // STATE.REVIEW
    const r = retrievability(elapsedDays, c.s);
    c.d = nextDifficulty(c.d, rating, w);

    if (rating === RATING.AGAIN) {
      c.lapses = (c.lapses || 0) + 1;
      c.s = nextForgetStability(c.d, c.s, r, w);
      c.state = STATE.RELEARNING;
      c.due = now + 10 * MIN_MS;
    } else {
      c.s = elapsedDays < 1
        ? shortTermStability(c.s, rating, w)
        : nextRecallStability(c.d, c.s, r, rating, w);
      let ivl = nextInterval(c.s, retention, maxInterval);
      if (rating === RATING.HARD) ivl = Math.max(1, Math.min(ivl, Math.round(elapsedDays * 1.2) || 1));
      if (rating === RATING.EASY) ivl = Math.max(ivl, Math.round(elapsedDays * 1.5) + 1);
      c.state = STATE.REVIEW;
      c.due = now + ivl * DAY_MS;
    }
  }

  // Rotate training mode on successful recall to break fixed-cue dependency
  if (rating >= RATING.GOOD) {
    c.modeIdx = ((c.modeIdx || 0) + 1) % 4;
  }
  return c;
}

export function formatInterval(ms) {
  if (ms <= 0) return '现在';
  const mins = Math.round(ms / MIN_MS);
  if (mins < 60) return `${Math.max(1, mins)}分钟`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}小时`;
  const days = Math.round(ms / DAY_MS);
  if (days < 30) return `${days}天`;
  const months = (days / 30).toFixed(1).replace(/\.0$/, '');
  return `${months}个月`;
}

export function previewRatings(card, now = Date.now(), opts = {}) {
  const out = {};
  for (const r of [RATING.AGAIN, RATING.HARD, RATING.GOOD, RATING.EASY]) {
    const next = schedule(card, r, now, opts);
    out[r] = formatInterval(next.due - now);
  }
  return out;
}

export function isLeech(card) {
  return (card?.lapses || 0) >= 3;
}

/**
 * Mastery stage:
 * 'new' | 'learning' | 'passive' (stability >= 10d or known) | 'active' (passive + spoken/output >= 1)
 */
export function masteryStage(card) {
  if (!card || card.state === STATE.NEW && !card.known) return 'new';
  const isConsolidated = card.known || (card.state === STATE.REVIEW && card.s >= 10);
  if (isConsolidated && ((card.spoken || 0) >= 1 || (card.output || 0) >= 1)) return 'active';
  if (isConsolidated) return 'passive';
  return 'learning';
}

/**
 * Build a calm, anti-burnout micro-session queue (default 10 cards).
 * Balances due reviews (lowest retrievability first) + fresh words from active deck.
 */
export function buildSessionQueue(wordIds, cardMap, now = Date.now(), opts = {}) {
  const sessionSize = opts.sessionSize ?? 10;
  const maxNewInSession = opts.maxNew ?? 5;
  const mode = opts.mode ?? 'mixed'; // 'mixed' | 'review' | 'new' | 'leech' | 'spoken_upgrade'

  const due = [];
  const fresh = [];
  const leeches = [];
  const upgrade = [];

  for (const id of wordIds) {
    const c = cardMap[id];
    if (!c || (c.state === STATE.NEW && !c.known)) {
      fresh.push(id);
      continue;
    }
    if (c.known && c.due === 0) continue;

    if (isLeech(c)) leeches.push({ id, lapses: c.lapses, due: c.due });
    if (masteryStage(c) === 'passive') upgrade.push({ id, s: c.s });

    if (c.due <= now) {
      const elapsed = c.last > 0 ? Math.max(0, (now - c.last) / DAY_MS) : 0;
      const r = c.s > 0 ? retrievability(elapsed, c.s) : 0;
      due.push({ id, r, due: c.due, isLearning: c.state === STATE.LEARNING || c.state === STATE.RELEARNING });
    }
  }

  // Sort learning cards first, then lowest retrievability (most urgent to rescue)
  due.sort((a, b) => {
    if (a.isLearning !== b.isLearning) return a.isLearning ? -1 : 1;
    return a.r - b.r;
  });

  if (mode === 'review') {
    return due.slice(0, sessionSize).map(x => x.id);
  }
  if (mode === 'new') {
    return fresh.slice(0, sessionSize);
  }
  if (mode === 'leech') {
    leeches.sort((a, b) => b.lapses - a.lapses);
    return leeches.slice(0, sessionSize).map(x => x.id);
  }
  if (mode === 'spoken_upgrade') {
    return upgrade.slice(0, sessionSize).map(x => x.id);
  }

  // Mixed anti-burnout mode: reserve room for new words when backlog exists,
  // and fill the full sessionSize with fresh words when due reviews are few.
  const takeDue = Math.min(due.length, Math.max(sessionSize - maxNewInSession, sessionSize - fresh.length));
  const selectedDue = due.slice(0, takeDue).map(x => x.id);
  const remain = sessionSize - selectedDue.length;
  const newAllowance = due.length > 0 ? Math.min(remain, maxNewInSession) : remain;
  const selectedNew = fresh.slice(0, newAllowance);
  let queue = [...selectedDue, ...selectedNew];

  // If still short and more due cards remain, fill from due; else fill from fresh
  if (queue.length < sessionSize && due.length > selectedDue.length) {
    const extra = due.slice(selectedDue.length, selectedDue.length + (sessionSize - queue.length)).map(x => x.id);
    queue = [...queue, ...extra];
  }
  if (queue.length < sessionSize && fresh.length > selectedNew.length) {
    const extra = fresh.slice(selectedNew.length, selectedNew.length + (sessionSize - queue.length));
    queue = [...queue, ...extra];
  }
  return queue;
}
