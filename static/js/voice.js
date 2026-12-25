/* voice.js — 한국어 TTS(Web Speech API) + 음성 인식(SpeechRecognition)
   - 지원 여부를 자동 감지하고, 미지원 환경에서도 앱은 텍스트로 정상 동작한다.
   - 음성 재생 실패 시에도 AI 텍스트 답변은 그대로 유지한다.
*/

const TTS_SUPPORTED = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance !== 'undefined';
const STT_CLASS = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition || null) : null;

export const ttsSupported = TTS_SUPPORTED;
export const sttSupported = !!STT_CLASS;

/** 긴 글을 TTS가 읽기 좋게 문장 묶음으로 나눈다. */
export function splitForSpeech(text) {
  const clean = String(text || '')
    .replace(/```[\s\S]*?```/g, ' 코드 내용은 화면을 확인해 주세요. ')
    .replace(/[*_`#>|]/g, ' ')
    .replace(/https?:\/\/\S+/g, ' 링크 ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (!clean) return [];

  // 문장 단위로 나누기 (마침표·물음표·느낌표·줄바꿈)
  const sentences = clean.split(/(?<=[.!?~。！？])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const chunks = [];
  let buf = '';
  const MAX = 130;
  for (const s of sentences) {
    if (!buf) {
      buf = s;
    } else if ((buf + ' ' + s).length <= MAX) {
      buf += ' ' + s;
    } else {
      chunks.push(buf);
      buf = s;
    }
    // 한 문장이 너무 길면 잘라서 나눈다
    while (buf.length > MAX) {
      let cut = buf.lastIndexOf(' ', MAX);
      if (cut < 40) cut = MAX;
      chunks.push(buf.slice(0, cut).trim());
      buf = buf.slice(cut).trim();
    }
  }
  if (buf) chunks.push(buf);
  return chunks.slice(0, 60);
}

export class VoiceController {
  constructor(handlers = {}) {
    this.handlers = handlers; // onChunk(text, idx), onBoundary, onStart, onEnd, onState(state), onError(message)
    this.supported = TTS_SUPPORTED;
    this.state = 'idle'; // idle | speaking | paused
    this.chunks = [];
    this.index = 0;
    this.lastText = '';
    this.volume = 1;
    this.rate = 1;
    this.muted = false;
    this.voice = null;
    this._token = 0;
    if (this.supported) {
      this._loadVoices();
      if (typeof window.speechSynthesis.addEventListener === 'function') {
        window.speechSynthesis.addEventListener('voiceschanged', () => this._loadVoices());
      }
    }
  }

  _loadVoices() {
    try {
      const voices = window.speechSynthesis.getVoices() || [];
      const ko = voices.filter((v) => /^ko([-_]|$)/i.test(v.lang || ''));
      if (!ko.length) { this.voice = null; return; }
      const preferred = ['Google', '유나', 'Yuna', 'Sora', 'Female', '여성'].map((k) => k.toLowerCase());
      let best = ko[0];
      let bestScore = -1;
      for (const v of ko) {
        const name = (v.name || '').toLowerCase();
        let score = 0;
        preferred.forEach((p, i) => { if (name.includes(p)) score += preferred.length - i; });
        if (v.localService) score -= 1;
        if (score > bestScore) { bestScore = score; best = v; }
      }
      this.voice = best;
    } catch (_e) { this.voice = null; }
  }

  _emitState() {
    if (typeof this.handlers.onState === 'function') this.handlers.onState(this.state);
  }

  setVolume(v) { this.volume = Math.max(0, Math.min(1, Number(v))); }
  setRate(r) { this.rate = Math.max(0.5, Math.min(2, Number(r))); }
  setMuted(m) {
    this.muted = !!m;
    if (window.speechSynthesis && this.state === 'speaking') {
      // 현재 재생 중인 발화 음량을 즉시 반영하기 위해 현재 문장을 다시 시작한다.
      const idx = this.index;
      this._cancelInternal();
      this._speakFrom(idx);
    }
  }

  _cancelInternal() {
    try { window.speechSynthesis.cancel(); } catch (_e) { /* ignore */ }
  }

  _makeUtterance(text) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ko-KR';
    if (this.voice) u.voice = this.voice;
    u.volume = this.muted ? 0 : this.volume;
    u.rate = this.rate;
    u.pitch = 1.06;
    return u;
  }

  /** text를 처음부터 읽는다. */
  speak(text) {
    if (!this.supported) {
      if (typeof this.handlers.onError === 'function') {
        this.handlers.onError('이 브라우저나 기기에서는 음성 합성(TTS)을 지원하지 않아요. 텍스트 답변은 그대로 볼 수 있어요.');
      }
      return false;
    }
    const chunks = splitForSpeech(text);
    if (!chunks.length) return false;
    this._cancelInternal();
    this._token += 1;
    this.chunks = chunks;
    this.lastText = text;
    this.index = 0;
    this._speakFrom(0);
    return true;
  }

  _speakFrom(startIndex) {
    if (!this.supported) return;
    const token = this._token;
    this.index = startIndex;
    if (startIndex >= this.chunks.length) {
      this._finish(token);
      return;
    }
    const text = this.chunks[startIndex];
    const u = this._makeUtterance(text);
    let started = false;
    u.onstart = () => {
      if (token !== this._token) return;
      started = true;
      this.state = 'speaking';
      this._emitState();
      if (typeof this.handlers.onStart === 'function') this.handlers.onStart(startIndex);
      if (typeof this.handlers.onChunk === 'function') this.handlers.onChunk(text, startIndex);
    };
    u.onboundary = (ev) => {
      if (token !== this._token) return;
      if (typeof this.handlers.onBoundary === 'function') this.handlers.onBoundary(ev, startIndex);
    };
    u.onend = () => {
      if (token !== this._token) return;
      if (this.state === 'paused') return; // 일시정지 중이면 재개를 기다린다
      const next = startIndex + 1;
      this.index = next;
      if (next < this.chunks.length) {
        this._speakFrom(next);
      } else {
        this._finish(token);
      }
    };
    u.onerror = (ev) => {
      if (token !== this._token) return;
      const err = ev && ev.error;
      if (err === 'canceled' || err === 'interrupted') return;
      // 재생 실패: 텍스트는 유지하고 상태만 되돌린다.
      this.state = 'idle';
      this._emitState();
      if (typeof this.handlers.onError === 'function') {
        const msg = err === 'not-allowed'
          ? '브라우저가 음성 재생을 막았어요. ▶ 다시 듣기를 한 번 눌러 주세요. 텍스트 답변은 그대로 볼 수 있어요.'
          : '음성 재생에 실패했어요. 텍스트 답변은 그대로 볼 수 있어요.';
        this.handlers.onError(msg);
      }
      if (typeof this.handlers.onEnd === 'function') this.handlers.onEnd();
    };
    try {
      window.speechSynthesis.speak(u);
      // 일부 브라우저(Chrome)는 speak 직후 pause 상태가 남는 버그가 있어 resume을 시도한다.
      if (window.speechSynthesis.paused && this.state !== 'paused') {
        window.speechSynthesis.resume();
      }
      // 시작 이벤트가 오지 않는 경우를 대비한 안전장치
      setTimeout(() => {
        if (!started && token === this._token && this.state === 'idle') {
          this.state = 'speaking';
          this._emitState();
          if (typeof this.handlers.onChunk === 'function') this.handlers.onChunk(text, startIndex);
        }
      }, 350);
    } catch (_e) {
      this.state = 'idle';
      this._emitState();
      if (typeof this.handlers.onError === 'function') {
        this.handlers.onError('음성 재생 중 문제가 생겼어요. 텍스트 답변은 그대로 볼 수 있어요.');
      }
    }
  }

  _finish(token) {
    if (token !== this._token) return;
    this.state = 'idle';
    this._emitState();
    if (typeof this.handlers.onEnd === 'function') this.handlers.onEnd();
  }

  pause() {
    if (!this.supported || this.state !== 'speaking') return;
    this.state = 'paused';
    try { window.speechSynthesis.pause(); } catch (_e) { /* ignore */ }
    this._emitState();
  }

  resume() {
    if (!this.supported || this.state !== 'paused') return;
    this.state = 'speaking';
    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      } else {
        // 일시정지가 먹지 않는 기기(일부 안드로이드 크롬): 현재 문장부터 다시 읽는다.
        this._speakFrom(this.index);
      }
    } catch (_e) {
      this._speakFrom(this.index);
    }
    this._emitState();
  }

  toggle() {
    if (this.state === 'speaking') this.pause();
    else if (this.state === 'paused') this.resume();
    else if (this.lastText) this.speak(this.lastText);
  }

  stop() {
    this._token += 1;
    this._cancelInternal();
    this.state = 'idle';
    this._emitState();
    if (typeof this.handlers.onEnd === 'function') this.handlers.onEnd();
  }

  replay() {
    if (!this.lastText) return;
    this.speak(this.lastText);
  }
}

/* --------------------------------------------------------------------------
   음성 인식 (마이크로 질문하기)
   -------------------------------------------------------------------------- */
export class SpeechInput {
  constructor(handlers = {}) {
    this.handlers = handlers; // onInterim(text), onResult(text), onError(message), onStart, onEnd
    this.supported = sttSupported;
    this.recognition = null;
    this.listening = false;
    this.finalText = '';
    this.interimText = '';
  }

  start() {
    if (!this.supported) {
      if (typeof this.handlers.onError === 'function') {
        this.handlers.onError('이 브라우저에서는 음성 인식을 지원하지 않아요. 아래 입력창에 직접 질문을 입력해 주세요.');
      }
      return false;
    }
    if (this.listening) return true;
    try {
      const rec = new STT_CLASS();
      rec.lang = 'ko-KR';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        this.listening = true;
        this.finalText = '';
        this.interimText = '';
        if (typeof this.handlers.onStart === 'function') this.handlers.onStart();
      };
      rec.onresult = (ev) => {
        let interim = '';
        let final = '';
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const r = ev.results[i];
          if (r.isFinal) final += r[0].transcript;
          else interim += r[0].transcript;
        }
        if (final) this.finalText += final;
        this.interimText = interim;
        if (typeof this.handlers.onInterim === 'function') this.handlers.onInterim((this.finalText + ' ' + interim).trim());
      };
      rec.onerror = (ev) => {
        const code = ev && ev.error;
        let msg = '음성 인식 중 문제가 생겼어요. 텍스트로 입력해 주세요.';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          msg = '마이크 권한이 필요해요. 브라우저 주소창의 마이크 권한을 허용해 주세요. (HTTPS에서만 동작) 텍스트 입력은 언제나 가능해요.';
        } else if (code === 'no-speech') {
          msg = '소리가 들리지 않았어요. 마이크 버튼을 다시 누르고 말해 보세요.';
        } else if (code === 'audio-capture') {
          msg = '마이크를 찾을 수 없어요. 마이크가 연결됐는지 확인해 주세요.';
        } else if (code === 'network') {
          msg = '음성 인식 서버에 연결하지 못했어요. 잠시 후 다시 시도하거나 텍스트로 입력해 주세요.';
        } else if (code === 'aborted') {
          msg = '';
        }
        if (msg && typeof this.handlers.onError === 'function') this.handlers.onError(msg);
      };
      rec.onend = () => {
        this.listening = false;
        const text = (this.finalText || this.interimText || '').trim();
        if (typeof this.handlers.onEnd === 'function') this.handlers.onEnd(text);
        if (text && typeof this.handlers.onResult === 'function') this.handlers.onResult(text);
      };
      this.recognition = rec;
      rec.start();
      return true;
    } catch (_e) {
      this.listening = false;
      if (typeof this.handlers.onError === 'function') {
        this.handlers.onError('음성 인식을 시작하지 못했어요. 텍스트 입력을 이용해 주세요.');
      }
      return false;
    }
  }

  stop() {
    try { if (this.recognition) this.recognition.stop(); } catch (_e) { /* ignore */ }
  }

  abort() {
    try { if (this.recognition) this.recognition.abort(); } catch (_e) { /* ignore */ }
    this.listening = false;
  }
}
