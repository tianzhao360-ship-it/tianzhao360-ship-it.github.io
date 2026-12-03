/**
 * Linguistics & Exam Utilities (100% local, zero API cost)
 * - Smart same-POS distractor generator for CET-6 cloze/MCQ
 * - Connected speech & weak-form pronunciation lens
 * - Spoken attempt word-level alignment grader
 * - Cloze sentence generator
 * - English text vocabulary extractor
 */

const WEAK_FORMS = new Set([
  'a', 'an', 'the', 'to', 'for', 'of', 'in', 'on', 'at', 'by', 'from', 'with',
  'and', 'or', 'but', 'as', 'that', 'than', 'was', 'were', 'is', 'are', 'am',
  'be', 'been', 'have', 'has', 'had', 'do', 'does', 'did', 'can', 'could',
  'will', 'would', 'should', 'his', 'her', 'their', 'our', 'your', 'its', 'he', 'she', 'we', 'they'
]);

const STOP_WORDS = new Set([
  ...WEAK_FORMS, 'i', 'you', 'it', 'this', 'these', 'those', 'there', 'here',
  'not', 'no', 'yes', 'so', 'if', 'when', 'while', 'where', 'who', 'which', 'what',
  'how', 'why', 'all', 'some', 'any', 'more', 'most', 'very', 'just', 'only',
  'also', 'into', 'out', 'up', 'down', 'over', 'about', 'after', 'before',
  'between', 'through', 'during', 'under', 'again', 'then', 'once', 'such',
  'because', 'until', 'both', 'each', 'few', 'many', 'much', 'other', 'own',
  'same', 'too', 'now', 'still', 'even', 'well', 'back', 'get', 'got', 'make',
  'made', 'take', 'took', 'come', 'came', 'go', 'went', 'see', 'saw', 'know',
  'knew', 'think', 'thought', 'say', 'said', 'one', 'two', 'three', 'first', 'new'
]);

const VOWEL_START = /^[aeiou]/i;
const CONS_END = /[bcdfghjklmnpqrstvwxyz]$/i;

/**
 * Clean bracket markers like "When Li Ming [enrolled]" -> "When Li Ming enrolled"
 */
export function stripBrackets(sentence) {
  return (sentence || '').replace(/\[([^\]]+)\]/g, '$1');
}

/**
 * Build a cloze sentence blanking out the target word's surface form.
 */
export function makeClozeSentence(sentence, targetSurface, revealHint = false) {
  if (!sentence) return '';
  const clean = stripBrackets(sentence);
  const esc = targetSurface.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b${esc}\\b`, 'i');
  const blank = revealHint && targetSurface.length >= 2
    ? `${targetSurface[0]}${'_'.repeat(Math.max(3, targetSurface.length - 2))}${targetSurface[targetSurface.length - 1]}`
    : '________';
  if (re.test(clean)) return clean.replace(re, blank);
  return sentence.replace(/\[([^\]]+)\]/, blank);
}

/**
 * Annotate connected speech (consonant-to-vowel linking) & weak forms.
 * Returns structured tokens: [{ text, clean, weak, linkNext, isTarget, punct }]
 */
export function annotateConnectedSpeech(sentence, targetSurface = '') {
  const cleanSent = stripBrackets(sentence);
  const rawTokens = cleanSent.split(/\s+/).filter(Boolean);
  const targetLow = (targetSurface || '').toLowerCase();

  return rawTokens.map((tok, i) => {
    const clean = tok.replace(/^[^A-Za-z]+|[^A-Za-z']+$/g, '');
    const low = clean.toLowerCase();
    const hasTrailingPunct = /[,.;:!?—–]$/.test(tok);
    const nextTok = rawTokens[i + 1] || '';
    const nextClean = nextTok.replace(/^[^A-Za-z]+|[^A-Za-z']+$/g, '');

    // Consonant-to-vowel linking when no pause punctuation intervenes
    const linkNext = Boolean(
      !hasTrailingPunct &&
      clean.length >= 2 &&
      nextClean.length >= 1 &&
      CONS_END.test(clean) &&
      VOWEL_START.test(nextClean)
    );

    return {
      text: tok,
      clean,
      weak: WEAK_FORMS.has(low) && low !== targetLow,
      linkNext,
      isTarget: Boolean(targetLow && low === targetLow)
    };
  });
}

/**
 * Deterministic hash for stable distractor picking per session/seed.
 */
function seededRng(seedStr) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6D2B79F5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pick 3 smart distractors matching POS + similar length/difficulty, returning 4 shuffled choices.
 */
export function buildChoices(target, pool, seed = '') {
  const rng = seededRng(seed || `${target.id}:${Math.floor(Date.now() / 60000)}`);
  const targetZh = (target.zh || '').trim();
  const samePos = [];
  const fallback = [];

  for (const w of pool) {
    if (w.id === target.id) continue;
    if ((w.zh || '').trim() === targetZh) continue;
    if (w.pos && target.pos && w.pos === target.pos) {
      // Score similarity: closer word length or shared first letter makes better exam traps
      const lenDiff = Math.abs(w.w.length - target.w.length);
      const sameInit = w.w[0]?.toLowerCase() === target.w[0]?.toLowerCase() ? 1 : 0;
      samePos.push({ w, score: (sameInit * 2) - lenDiff * 0.25 + rng() * 3 });
    } else {
      fallback.push({ w, score: rng() });
    }
  }

  samePos.sort((a, b) => b.score - a.score);
  const picked = [];
  const usedZh = new Set([targetZh]);

  for (const item of [...samePos, ...fallback]) {
    if (picked.length >= 3) break;
    const zh = (item.w.zh || '').trim();
    if (usedZh.has(zh)) continue;
    usedZh.add(zh);
    picked.push(item.w);
  }

  const all = [target, ...picked];
  // Fisher-Yates shuffle
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all;
}

function normalizeWords(str) {
  return (str || '')
    .toLowerCase()
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z'\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function editDistance(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[m][n];
}

/**
 * Grade a spoken shadowing transcript against a reference sentence.
 * Returns { score (0..100), targetHit, tokens: [{ word, status: 'hit'|'close'|'miss' }], tip }
 */
export function gradeSpokenAttempt(reference, transcript, targetWord = '') {
  const refWords = normalizeWords(reference);
  const hypWords = normalizeWords(transcript);
  if (!refWords.length) return { score: 0, targetHit: false, tokens: [], tip: '没有参考句。' };
  if (!hypWords.length) {
    return {
      score: 0,
      targetHit: false,
      tokens: refWords.map(w => ({ word: w, status: 'miss' })),
      tip: '未识别到英文语音，请靠近麦克风清晰朗读一遍。'
    };
  }

  const hypPool = [...hypWords];
  let hitCount = 0;
  let closeCount = 0;
  const targetLow = (targetWord || '').toLowerCase();
  let targetHit = !targetLow;

  const tokens = refWords.map(rw => {
    const exactIdx = hypPool.indexOf(rw);
    if (exactIdx !== -1) {
      hypPool.splice(exactIdx, 1);
      hitCount++;
      if (targetLow && (rw === targetLow || rw.startsWith(targetLow.slice(0, Math.max(4, targetLow.length - 1))))) {
        targetHit = true;
      }
      return { word: rw, status: 'hit' };
    }
    // Check close pronunciation match (edit distance <= 1 for short, <= 2 for long)
    let bestIdx = -1;
    let bestDist = 99;
    const maxDist = rw.length >= 6 ? 2 : 1;
    for (let i = 0; i < hypPool.length; i++) {
      const d = editDistance(rw, hypPool[i]);
      if (d <= maxDist && d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx !== -1) {
      hypPool.splice(bestIdx, 1);
      closeCount++;
      if (targetLow && rw === targetLow) targetHit = true;
      return { word: rw, status: 'close' };
    }
    return { word: rw, status: 'miss' };
  });

  const score = Math.round(((hitCount + closeCount * 0.65) / refWords.length) * 100);
  let tip = '';
  if (score >= 90 && targetHit) tip = '流畅度很棒！目标词发音清晰，已经可以进入下一词。';
  else if (!targetHit) tip = `核心词 "${targetWord}" 没有清晰读出，重点放慢重读这个词再试一次。`;
  else if (score >= 70) tip = '整体不错！标红的词可以放慢语速跟读原声一遍，注意连读节奏。';
  else tip = '先点「0.75x 慢速原声」听清重音与连读，再分半句跟读。';

  return { score, targetHit, tokens, tip };
}

/**
 * Simple rule-based lemmatizer to map inflected forms back to base dictionary words.
 */
export function lemmatizeCandidates(word) {
  const w = word.toLowerCase();
  const cands = [w];
  if (w.endsWith('ies') && w.length > 4) cands.push(w.slice(0, -3) + 'y');
  if (w.endsWith('ied') && w.length > 4) cands.push(w.slice(0, -3) + 'y');
  if (w.endsWith('es') && w.length > 3) cands.push(w.slice(0, -2));
  if (w.endsWith('s') && w.length > 3 && !w.endsWith('ss')) cands.push(w.slice(0, -1));
  if (w.endsWith('ing') && w.length > 5) {
    const base = w.slice(0, -3);
    cands.push(base, base + 'e');
    if (base.length >= 2 && base[base.length - 1] === base[base.length - 2]) {
      cands.push(base.slice(0, -1));
    }
  }
  if (w.endsWith('ed') && w.length > 4) {
    const base = w.slice(0, -2);
    cands.push(base, base + 'e');
    if (base.length >= 2 && base[base.length - 1] === base[base.length - 2]) {
      cands.push(base.slice(0, -1));
    }
  }
  if (w.endsWith('ly') && w.length > 4) cands.push(w.slice(0, -2));
  return [...new Set(cands)];
}

/**
 * Extract valuable vocabulary from arbitrary pasted English text (CET-6 reading, papers, subtitles).
 * Matches against CET-6 corpus, spoken corpus, and basic dictionary.
 */
export function extractWordsFromText(text, lookupMaps) {
  const { cetByWord, spokenByWord, dictMap } = lookupMaps;
  const rawMatches = (text || '').match(/[A-Za-z][A-Za-z'-]{2,}/g) || [];
  const freq = new Map();
  for (const raw of rawMatches) {
    const low = raw.toLowerCase().replace(/^['-]+|['-]+$/g, '');
    if (low.length < 3 || STOP_WORDS.has(low)) continue;
    freq.set(low, (freq.get(low) || 0) + 1);
  }

  const results = [];
  const seenKey = new Set();

  for (const [surface, count] of freq.entries()) {
    const cands = lemmatizeCandidates(surface);
    let matchedCet = null;
    let matchedSpoken = null;
    let matchedDict = null;

    for (const c of cands) {
      if (!matchedCet && cetByWord.has(c)) matchedCet = cetByWord.get(c);
      if (!matchedSpoken && spokenByWord.has(c)) matchedSpoken = spokenByWord.get(c);
      if (!matchedDict && dictMap[c]) matchedDict = { lemma: c, entry: dictMap[c] };
    }

    if (matchedCet) {
      if (seenKey.has(matchedCet.id)) continue;
      seenKey.add(matchedCet.id);
      results.push({
        kind: 'cet6',
        id: matchedCet.id,
        w: matchedCet.w,
        ipa: matchedCet.ipa,
        zh: matchedCet.full || matchedCet.zh,
        count,
        item: matchedCet
      });
    } else if (matchedSpoken) {
      if (seenKey.has(matchedSpoken.id)) continue;
      seenKey.add(matchedSpoken.id);
      results.push({
        kind: 'spoken',
        id: matchedSpoken.id,
        w: matchedSpoken.w,
        ipa: '',
        zh: matchedSpoken.zh,
        count,
        item: matchedSpoken
      });
    } else if (matchedDict) {
      const cid = `u:${matchedDict.lemma}`;
      if (seenKey.has(cid)) continue;
      seenKey.add(cid);
      results.push({
        kind: 'dict',
        id: cid,
        w: matchedDict.lemma,
        ipa: matchedDict.entry[1] || '',
        zh: `${matchedDict.entry[2] || ''} ${matchedDict.entry[3] || ''}`.trim(),
        count
      });
    } else if (surface.length >= 5) {
      const cid = `u:${surface}`;
      if (seenKey.has(cid)) continue;
      seenKey.add(cid);
      results.push({
        kind: 'unknown',
        id: cid,
        w: surface,
        ipa: '',
        zh: '未收录生词（可自定义释义或用 AI 自动补全）',
        count
      });
    }
  }

  // Sort: CET-6 exam words first, then spoken, then unknown, then by frequency
  const rank = { cet6: 0, spoken: 1, unknown: 2, dict: 3 };
  results.sort((a, b) => rank[a.kind] - rank[b.kind] || b.count - a.count);
  return results;
}
