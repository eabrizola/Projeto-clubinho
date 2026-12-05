/**
 * audio.js — Efeitos sonoros sintetizados com Web Audio API (sem arquivos).
 * O contexto só é criado após um gesto do usuário (exigência dos navegadores).
 */

export class AudioFX {
  constructor(muted = false) {
    this.muted = muted;
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
  }

  /** Chamar dentro de um gesto (toque/clique/tecla). */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.35;
      this.master.connect(this.ctx.destination);
      this.noiseBuffer = this.makeNoise();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.35, this.ctx.currentTime, 0.02);
    }
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }

  get ready() {
    return !!this.ctx && !this.muted && this.ctx.state === 'running';
  }

  makeNoise() {
    const len = Math.floor(this.ctx.sampleRate * 0.6);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  tone({ type = 'sine', from = 440, to = from, dur = 0.15, vol = 0.5, delay = 0 }) {
    if (!this.ready) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  noise({ dur = 0.2, vol = 0.3, freq = 1200, q = 0.8, delay = 0, sweepTo = null }) {
    if (!this.ready) return;
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(freq, t0);
    if (sweepTo) filter.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
    filter.Q.value = q;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  /* ---------- Efeitos do jogo ---------- */

  jump() {
    this.tone({ type: 'sine', from: 320, to: 720, dur: 0.12, vol: 0.35 });
    this.noise({ dur: 0.08, vol: 0.08, freq: 2500 });
  }

  spring() {
    // "boing" do junco elástico
    this.tone({ type: 'triangle', from: 180, to: 950, dur: 0.32, vol: 0.45 });
    this.tone({ type: 'sine', from: 360, to: 1400, dur: 0.22, vol: 0.18, delay: 0.04 });
  }

  breakLeaf() {
    this.noise({ dur: 0.25, vol: 0.25, freq: 900, sweepTo: 300, q: 1.5 });
    this.tone({ type: 'sine', from: 260, to: 120, dur: 0.25, vol: 0.2 });
  }

  collect() {
    [660, 880, 1320].forEach((f, i) => this.tone({ type: 'square', from: f, dur: 0.09, vol: 0.12, delay: i * 0.07 }));
    this.tone({ type: 'sine', from: 1760, dur: 0.25, vol: 0.12, delay: 0.21 });
  }

  zone() {
    [523, 659, 784].forEach((f, i) => this.tone({ type: 'triangle', from: f, dur: 0.18, vol: 0.18, delay: i * 0.1 }));
  }

  unlockFanfare() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone({ type: 'square', from: f, dur: 0.14, vol: 0.12, delay: i * 0.09 }));
  }

  fall() {
    this.tone({ type: 'sawtooth', from: 620, to: 110, dur: 0.7, vol: 0.18 });
    this.noise({ dur: 0.5, vol: 0.3, freq: 600, sweepTo: 200, delay: 0.55 });
  }

  click() {
    this.tone({ type: 'sine', from: 880, to: 660, dur: 0.06, vol: 0.15 });
  }
}
