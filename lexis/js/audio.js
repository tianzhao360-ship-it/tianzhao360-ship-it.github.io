/**
 * Unified Multi-Source Audio, Recording & Speech Recognition Engine
 * Priority for CET-6:
 *   1. Real pre-generated neural MP3s (same-origin /cet6/audio/ on GitHub Pages, or full URL locally)
 *   2. Youdao real human pronunciation (US type=2 / UK type=1)
 *   3. System Web Speech API (prefers Premium/Enhanced/Natural US/UK voices)
 * Also supports:
 *   - Web Speech API SpeechRecognition for real-time shadowing transcript
 *   - MediaRecorder for recording & playing back the learner's own voice
 */

const REMOTE_AUDIO_BASE = 'https://tianzhao360-ship-it.github.io/cet6/audio/';

function audioBase() {
  if (typeof location !== 'undefined' && /tianzhao360-ship-it\.github\.io/i.test(location.hostname)) {
    return '/cet6/audio/';
  }
  return REMOTE_AUDIO_BASE;
}

function wordAudioKey(word) {
  return 'w-' + word.toLowerCase().replace(/’/g, "'").replace(/'/g, '_').replace(/é/g, 'e');
}

function collAudioKey(word) {
  return 'c-' + word.toLowerCase().replace(/’/g, "'").replace(/'/g, '_').replace(/é/g, 'e');
}

export class AudioEngine {
  constructor(getCfg) {
    this.getCfg = getCfg;
    this.el = typeof Audio !== 'undefined' ? new Audio() : null;
    if (this.el) this.el.preload = 'auto';
    this.seq = 0;
    this.timer = null;
    this.voices = [];
    this.recognition = null;
    this.mediaRecorder = null;
    this.recordedUrl = null;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const loadV = () => { this.voices = window.speechSynthesis.getVoices() || []; };
      loadV();
      window.speechSynthesis.onvoiceschanged = loadV;
    }
  }

  stop() {
    this.seq++;
    clearTimeout(this.timer);
    if (this.el) {
      this.el.onended = this.el.onerror = this.el.onplaying = null;
      try { this.el.pause(); } catch {}
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  }

  pickVoice(lang = 'en-US') {
    if (!this.voices.length && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.voices = window.speechSynthesis.getVoices() || [];
    }
    const prefix = lang.slice(0, 2).toLowerCase();
    const region = lang.toLowerCase();
    const matches = this.voices.filter(v => (v.lang || '').toLowerCase().startsWith(region))
      .concat(this.voices.filter(v => (v.lang || '').toLowerCase().startsWith(prefix)));
    const good = /Premium|Enhanced|Natural|Neural|Samantha|Ava|Zoe|Daniel|Google US|Google UK/i;
    return matches.find(v => good.test(v.name)) || matches[0] || null;
  }

  speakTTS(text, lang = 'en-US', rate = null) {
    return new Promise(resolve => {
      const my = this.seq;
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve(false);
        return;
      }
      const cfg = this.getCfg();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      const v = this.pickVoice(lang);
      if (v) u.voice = v;
      u.rate = rate ?? (lang.startsWith('zh') ? 1.05 : cfg.rate || 1.0);
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(true); } };
      u.onend = finish;
      u.onerror = finish;
      // Safety timeout in case Safari speechSynthesis hangs
      const maxMs = Math.max(4500, text.length * 160);
      this.timer = setTimeout(finish, maxMs);
      if (my !== this.seq) return finish();
      window.speechSynthesis.speak(u);
    });
  }

  playUrl(url, rate = null) {
    return new Promise(resolve => {
      const my = this.seq;
      if (!this.el) return resolve(false);
      const cfg = this.getCfg();
      let settled = false;
      const done = ok => {
        if (settled) return;
        settled = true;
        clearTimeout(this.timer);
        if (this.el) this.el.onended = this.el.onerror = this.el.onplaying = null;
        resolve(ok);
      };
      this.el.onplaying = () => clearTimeout(this.timer);
      this.el.onended = () => done(my === this.seq);
      this.el.onerror = () => done(false);
      this.el.src = url;
      const r = rate ?? (cfg.rate || 1.0);
      this.el.defaultPlaybackRate = r;
      this.el.playbackRate = r;
      this.timer = setTimeout(() => done(false), 4500);
      const p = this.el.play();
      if (p && p.catch) p.catch(() => done(false));
    });
  }

  async playWord(wordObj, opts = {}) {
    this.stop();
    const my = this.seq;
    const cfg = this.getCfg();
    const rate = opts.rate ?? cfg.rate ?? 1.0;
    const text = typeof wordObj === 'string' ? wordObj : wordObj.w;
    const isCet = typeof wordObj === 'object' && wordObj.id?.startsWith('c:');
    const base = audioBase();

    const urls = [];
    if (isCet && cfg.accent !== 'uk') {
      urls.push(`${base}${encodeURIComponent(wordAudioKey(text))}.mp3`);
    }
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      const yType = cfg.accent === 'uk' ? 1 : 2;
      urls.push(`https://dict.youdao.com/dictvoice?type=${yType}&audio=${encodeURIComponent(text)}`);
    }

    for (const url of urls) {
      if (my !== this.seq) return false;
      const ok = await this.playUrl(url, rate);
      if (ok) return true;
    }
    if (my !== this.seq) return false;
    return this.speakTTS(text, cfg.accent === 'uk' ? 'en-GB' : 'en-US', rate);
  }

  async playCollocation(wordObj, opts = {}) {
    this.stop();
    const my = this.seq;
    const cfg = this.getCfg();
    const rate = opts.rate ?? cfg.rate ?? 1.0;
    const col = wordObj.col || wordObj.w;
    if (wordObj.id?.startsWith('c:') && wordObj.col) {
      const ok = await this.playUrl(`${audioBase()}${encodeURIComponent(collAudioKey(wordObj.w))}.mp3`, rate);
      if (ok || my !== this.seq) return ok;
    }
    if (my !== this.seq) return false;
    return this.speakTTS(col, cfg.accent === 'uk' ? 'en-GB' : 'en-US', rate);
  }

  async playSentence(wordObj, customText = '', opts = {}) {
    this.stop();
    const my = this.seq;
    const cfg = this.getCfg();
    const rate = opts.rate ?? cfg.rate ?? 1.0;

    if (!customText && wordObj.sk) {
      const ok = await this.playUrl(`${audioBase()}${encodeURIComponent(wordObj.sk)}.mp3`, rate);
      if (ok || my !== this.seq) return ok;
    }
    if (my !== this.seq) return false;
    const text = (customText || wordObj.sen || wordObj.w || '').replace(/\[([^\]]+)\]/g, '$1');
    return this.speakTTS(text, cfg.accent === 'uk' ? 'en-GB' : 'en-US', rate);
  }

  async speakChinese(text) {
    this.stop();
    return this.speakTTS(text, 'zh-CN', 1.05);
  }

  supportsSpeechRecognition() {
    return typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  /**
   * Start simultaneous SpeechRecognition + MediaRecorder (so learner gets instant transcript AND voice playback).
   */
  async startSpeakingCapture({ onInterim, onFinal, onError, onAudioReady }) {
    this.stopSpeakingCapture();
    const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

    // 1. Optional audio recording for self-playback comparison
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        this._stream = stream;
        const chunks = [];
        this.mediaRecorder = new MediaRecorder(stream);
        this.mediaRecorder.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };
        this.mediaRecorder.onstop = () => {
          if (this.recordedUrl) URL.revokeObjectURL(this.recordedUrl);
          if (chunks.length) {
            const blob = new Blob(chunks, { type: this.mediaRecorder.mimeType || 'audio/webm' });
            this.recordedUrl = URL.createObjectURL(blob);
            if (onAudioReady) onAudioReady(this.recordedUrl);
          }
          stream.getTracks().forEach(t => t.stop());
        };
        this.mediaRecorder.start();
      } catch {
        // Microphone denied or unavailable; SpeechRecognition error handler will report
      }
    }

    // 2. Real-time browser SpeechRecognition
    if (!SR) {
      if (onError) onError('当前浏览器不支持实时语音识别（建议用 Safari / Chrome / EGO Lite，或直接打字提交评测）。');
      return false;
    }

    const rec = new SR();
    const cfg = this.getCfg();
    rec.lang = cfg.accent === 'uk' ? 'en-GB' : 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    let finalText = '';
    rec.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += (finalText ? ' ' : '') + t;
        else interim += t;
      }
      if (onInterim) onInterim((finalText + ' ' + interim).trim());
    };
    rec.onerror = e => {
      const msg = e.error === 'not-allowed'
        ? '麦克风权限未开启，请在浏览器地址栏允许麦克风访问。'
        : e.error === 'no-speech'
        ? '没有检测到声音，请靠近麦克风重试。'
        : `语音识别中断（${e.error}）`;
      if (onError) onError(msg);
    };
    rec.onend = () => {
      if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
        try { this.mediaRecorder.stop(); } catch {}
      }
      if (onFinal) onFinal(finalText.trim());
    };
    this.recognition = rec;
    try {
      rec.start();
      return true;
    } catch (err) {
      if (onError) onError('无法启动麦克风：' + err.message);
      return false;
    }
  }

  stopSpeakingCapture() {
    if (this.recognition) {
      try { this.recognition.stop(); } catch {}
      this.recognition = null;
    }
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      try { this.mediaRecorder.stop(); } catch {}
    }
  }

  playOwnRecording() {
    if (!this.recordedUrl || !this.el) return false;
    this.stop();
    this.el.src = this.recordedUrl;
    this.el.playbackRate = 1.0;
    this.el.play().catch(() => {});
    return true;
  }
}
