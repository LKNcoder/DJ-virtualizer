/**
 * AudioEngine
 * - Extracts real-time FFT bands (low / mid / high) and VU levels from a loaded video element
 * - Provides a Web Audio MediaStreamDestination so exported video recordings include synced audio
 * - Includes an optional built-in turntablism demo groove synth so waveforms & VU meters bounce right away
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.analyser = null;
    this.masterGain = null;
    this.recordDest = null;
    this.videoSourceMap = new WeakMap();
    this.freqData = new Uint8Array(256);
    this.timeData = new Uint8Array(256);

    this.demoAudioEnabled = false;
    this.demoInterval = null;
    this.demoStep = 0;
    this.bpm = 94;

    this.metrics = {
      low: 0,
      mid: 0,
      high: 0,
      rms: 0,
      peakL: 0,
      peakR: 0
    };
  }

  ensureContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.85;

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.72;

    this.recordDest = this.ctx.createMediaStreamDestination();

    this.masterGain.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
    this.masterGain.connect(this.recordDest);

    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeData = new Uint8Array(this.analyser.fftSize);
    return this.ctx;
  }

  connectVideoElement(videoEl) {
    const ctx = this.ensureContext();
    if (!this.videoSourceMap.has(videoEl)) {
      const src = ctx.createMediaElementSource(videoEl);
      src.connect(this.masterGain);
      this.videoSourceMap.set(videoEl, src);
    }
  }

  getRecordAudioStream() {
    this.ensureContext();
    return this.recordDest.stream;
  }

  setDemoAudio(enabled) {
    this.demoAudioEnabled = enabled;
    if (enabled) {
      this.ensureContext();
      this.startDemoSequencer();
    } else {
      this.stopDemoSequencer();
    }
  }

  startDemoSequencer() {
    this.stopDemoSequencer();
    const stepMs = (60 / this.bpm / 4) * 1000;
    this.demoStep = 0;
    this.demoInterval = setInterval(() => {
      if (!this.demoAudioEnabled || !this.ctx || this.ctx.state !== 'running') return;
      this.triggerDemoStep(this.demoStep % 16);
      this.demoStep++;
    }, stepMs);
  }

  stopDemoSequencer() {
    if (this.demoInterval) {
      clearInterval(this.demoInterval);
      this.demoInterval = null;
    }
  }

  triggerDemoStep(step) {
    const now = this.ctx.currentTime;
    // Classic boom-bap pattern: Kick on 0, 7, 10; Snare on 4, 12; Hats on even steps; Scratch chirp accents
    if (step === 0 || step === 7 || step === 10) {
      this.playKick(now);
    }
    if (step === 4 || step === 12) {
      this.playSnare(now);
    }
    if (step % 2 === 0 || step === 15) {
      this.playHat(now, step % 4 === 2 ? 0.12 : 0.06);
    }
    if (step === 2 || step === 6 || step === 11 || step === 14) {
      this.playScratchChirp(now, step === 14 ? 1.4 : 0.9);
    }
  }

  playKick(t) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    gain.gain.setValueAtTime(0.65, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.25);
  }

  playSnare(t) {
    const bufferSize = this.ctx.sampleRate * 0.14;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1800;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(t);
  }

  playHat(t, amp = 0.08) {
    const bufferSize = this.ctx.sampleRate * 0.04;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 6500;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amp, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.04);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(t);
  }

  playScratchChirp(t, pitchMult = 1.0) {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220 * pitchMult, t);
    osc.frequency.exponentialRampToValueAtTime(680 * pitchMult, t + 0.055);
    osc.frequency.exponentialRampToValueAtTime(190 * pitchMult, t + 0.11);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1200, t);
    filter.Q.value = 2.4;

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.14, t + 0.015);
    gain.gain.linearRampToValueAtTime(0.001, t + 0.06);
    gain.gain.linearRampToValueAtTime(0.12, t + 0.075);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.13);
  }

  /**
   * Computes current low/mid/high/rms audio metrics.
   * When muted in Demo mode, generates a realistic procedural beat envelope so
   * scrolling waveforms and VU meters are always alive and responsive.
   */
  update(timeSec, syntheticBeat = false, reactivityGain = 1.0) {
    if (this.analyser && this.ctx && this.ctx.state === 'running' && (!syntheticBeat || this.demoAudioEnabled)) {
      this.analyser.getByteFrequencyData(this.freqData);
      const len = this.freqData.length;
      let low = 0, mid = 0, high = 0;
      const lowEnd = Math.floor(len * 0.1);
      const midEnd = Math.floor(len * 0.4);

      for (let i = 0; i < lowEnd; i++) low += this.freqData[i];
      for (let i = lowEnd; i < midEnd; i++) mid += this.freqData[i];
      for (let i = midEnd; i < len; i++) high += this.freqData[i];

      low = Math.min(1, (low / (lowEnd * 255)) * 1.45 * reactivityGain);
      mid = Math.min(1, (mid / ((midEnd - lowEnd) * 255)) * 1.65 * reactivityGain);
      high = Math.min(1, (high / ((len - midEnd) * 255)) * 2.1 * reactivityGain);

      const rms = Math.min(1, low * 0.5 + mid * 0.35 + high * 0.25);
      this.metrics.low = low;
      this.metrics.mid = mid;
      this.metrics.high = high;
      this.metrics.rms = rms;
      this.metrics.peakL = Math.min(1, rms * (0.92 + 0.16 * Math.sin(timeSec * 19)));
      this.metrics.peakR = Math.min(1, rms * (0.92 + 0.16 * Math.cos(timeSec * 17)));
      return this.metrics;
    }

    // Procedural beat energy for silent demo mode
    const beatPhase = (timeSec * (this.bpm / 60)) % 4;
    const kick = Math.exp(-((beatPhase % 1) * 7.5));
    const snare = Math.exp(-(((beatPhase + 3) % 2) * 8.0));
    const scratch = 0.5 + 0.5 * Math.sin(timeSec * 22) * Math.exp(-(((beatPhase * 2) % 1) * 4));

    const low = Math.min(1, (kick * 0.85 + 0.14) * reactivityGain);
    const mid = Math.min(1, (snare * 0.72 + scratch * 0.35) * reactivityGain);
    const high = Math.min(1, (scratch * 0.65 + (Math.sin(timeSec * 37) * 0.2 + 0.25)) * reactivityGain);
    const rms = Math.min(1, low * 0.48 + mid * 0.34 + high * 0.22);

    this.metrics.low = low;
    this.metrics.mid = mid;
    this.metrics.high = high;
    this.metrics.rms = rms;
    this.metrics.peakL = Math.min(1, rms * (0.9 + 0.15 * Math.sin(timeSec * 15)));
    this.metrics.peakR = Math.min(1, rms * (0.9 + 0.15 * Math.cos(timeSec * 13)));
    return this.metrics;
  }
}
