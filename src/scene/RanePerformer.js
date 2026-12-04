import * as THREE from 'three';

const CHASSIS_W = 0.783;
const CHASSIS_D = 0.402;
const CHASSIS_H = 0.072;

/**
 * Procedural 3.5" Circular In-Jog LCD Display (Rane Performer Serato Layout)
 * - Uses a 2048-sample bidirectional track waveform buffer indexed directly by platterAngle!
 * - Spins forward -> waveform scrolls forward
 * - Platter held -> waveform freezes dead still
 * - Backspun / scratched backward -> waveform visibly reverses in 1:1 lockstep with vinyl rotation!
 */
class PlatterScreenCanvas {
  constructor(deckNum = 1, baseBpm = 100.0, seedOffset = 0) {
    this.deckNum = deckNum;
    this.baseBpm = baseBpm;
    this.theme = 'serato';

    this.canvas = document.createElement('canvas');
    this.canvas.width = 256;
    this.canvas.height = 256;
    this.ctx = this.canvas.getContext('2d');

    this.bufferLen = 2048;
    this.buffer = new Array(this.bufferLen);
    for (let i = 0; i < this.bufferLen; i++) {
      const beatPos = ((i + seedOffset) % 32) / 32;
      const barPos = ((i + seedOffset) % 128) / 128;
      const kick = Math.exp(-beatPos * 11) * (barPos < 0.75 ? 1.0 : 0.65);
      const snare = Math.exp(-(((beatPos + 0.5) % 1) * 14)) * 0.9;
      const hihat = Math.exp(-(((beatPos * 4) % 1) * 12)) * 0.55;
      const scratchPhrase = Math.sin((i + seedOffset) * 0.19) * 0.25 + 0.35;
      const low = Math.min(1, 0.14 + kick * 0.82 + Math.abs(Math.sin((i + seedOffset) * 0.04)) * 0.15);
      const mid = Math.min(1, 0.12 + snare * 0.72 + scratchPhrase * 0.38);
      const high = Math.min(1, 0.08 + hihat * 0.68 + Math.abs(Math.cos((i + seedOffset) * 0.31)) * 0.22);
      this.buffer[i] = { low, mid, high };
    }

    this.playheadPos = 400 + seedOffset;
    this.lastAngle = null;
    this.samplesPerRad = 18.0;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
  }

  setTheme(theme) {
    this.theme = theme;
  }

  update(audioMetrics, platterAngle, angularVel) {
    if (this.lastAngle !== null) {
      const deltaAngle = platterAngle - this.lastAngle;
      this.playheadPos += deltaAngle * this.samplesPerRad;

      if (deltaAngle > 0.004 && audioMetrics.rms > 0.05) {
        const writeIdx = ((Math.floor(this.playheadPos + 42) % this.bufferLen) + this.bufferLen) % this.bufferLen;
        this.buffer[writeIdx] = {
          low: Math.min(1, Math.max(0.1, audioMetrics.low)),
          mid: Math.min(1, Math.max(0.08, audioMetrics.mid)),
          high: Math.min(1, Math.max(0.06, audioMetrics.high))
        };
      }
    }
    this.lastAngle = platterAngle;

    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, cx - 2, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = '#12151b';
    ctx.fillRect(0, 0, w, h);

    const grad = ctx.createRadialGradient(cx, cy, 40, cx, cy, 128);
    grad.addColorStop(0, 'rgba(255,255,255,0.03)');
    grad.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    let cLow = '#ef4444';
    let cMid = '#eab308';
    let cHigh = '#22c55e';
    let cAccent = this.deckNum === 1 ? '#38bdf8' : '#f59e0b';
    if (this.theme === 'amber') {
      cLow = '#d97706';
      cMid = '#f59e0b';
      cHigh = '#fef08a';
      cAccent = '#fbbf24';
    } else if (this.theme === 'cyan') {
      cLow = '#0284c7';
      cMid = '#06b6d4';
      cHigh = '#cffafe';
      cAccent = '#38bdf8';
    }

    const vx = 52, vy = 42, vw = 152, vh = 172;
    ctx.fillStyle = '#090b0f';
    ctx.fillRect(vx, vy, vw, vh);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.strokeRect(vx, vy, vw, vh);

    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('RANE', cx, vy + 12);

    ctx.fillStyle = cAccent;
    ctx.font = 'bold 12px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`DECK ${this.deckNum}`, vx + 8, vy + 28);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 17px ui-monospace, monospace';
    ctx.textAlign = 'center';
    const speedRatio = angularVel / 3.49;
    const dispBpm = (this.baseBpm * Math.max(0, Math.min(2.2, Math.abs(speedRatio)))).toFixed(1);
    ctx.fillText(Math.abs(angularVel) < 0.25 ? '0.0' : dispBpm, cx + 10, vy + 30);

    ctx.fillStyle = angularVel < -0.5 ? '#ef4444' : '#94a3b8';
    ctx.font = 'bold 10px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(angularVel < -0.5 ? 'REV' : '+0.0%', vx + vw - 6, vy + 28);

    // Left vertical overview bar
    const ovX = vx + 10, ovY = vy + 38, ovW = 20, ovH = 104;
    ctx.fillStyle = '#14171f';
    ctx.fillRect(ovX, ovY, ovW, ovH);

    for (let y = 0; y < ovH; y += 2) {
      const idx = Math.floor((y / ovH) * this.bufferLen) % this.bufferLen;
      const s = this.buffer[idx];
      ctx.fillStyle = s.low > 0.65 ? cLow : s.mid > 0.5 ? cMid : cHigh;
      const barW = Math.max(3, (s.low * 0.5 + s.mid * 0.5) * (ovW - 2));
      ctx.fillRect(ovX + (ovW - barW) * 0.5, ovY + y, barW, 1.8);
    }
    const normPos = (((this.playheadPos % this.bufferLen) + this.bufferLen) % this.bufferLen) / this.bufferLen;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(ovX - 1, ovY + normPos * ovH, ovW + 2, 2);

    // Bidirectional vertical scrolling waveform
    const wfX = vx + 40, wfY = vy + 38, wfW = 104, wfH = 104;
    const wfCenterX = wfX + wfW * 0.52;
    const wfPlayheadY = wfY + wfH * 0.5;

    ctx.save();
    ctx.beginPath();
    ctx.rect(wfX, wfY, wfW, wfH);
    ctx.clip();

    ctx.fillStyle = '#0d1016';
    ctx.fillRect(wfX, wfY, wfW, wfH);

    const visibleSlices = 52;
    const slicePx = wfH / visibleSlices;
    const halfSlices = visibleSlices / 2;

    for (let i = -halfSlices; i <= halfSlices; i++) {
      const sampleFloat = this.playheadPos + i;
      const sampleIdx = ((Math.floor(sampleFloat) % this.bufferLen) + this.bufferLen) % this.bufferLen;
      const frac = sampleFloat - Math.floor(sampleFloat);
      const y = wfPlayheadY - (i - frac) * slicePx;

      if (sampleIdx % 32 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(wfX, y, wfW, 1);
      }

      const s = this.buffer[sampleIdx];
      const maxHalfW = wfW * 0.44;

      const wLow = Math.max(2, s.low * maxHalfW);
      ctx.fillStyle = cLow;
      ctx.fillRect(wfCenterX - wLow, y, wLow * 2, slicePx * 0.92);

      const wMid = Math.max(1.5, s.mid * maxHalfW * 0.72);
      ctx.fillStyle = cMid;
      ctx.fillRect(wfCenterX - wMid, y, wMid * 2, slicePx * 0.92);

      const wHigh = Math.max(1, s.high * maxHalfW * 0.38);
      ctx.fillStyle = cHigh;
      ctx.fillRect(wfCenterX - wHigh, y, wHigh * 2, slicePx * 0.92);
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(wfX, wfPlayheadY - 1, wfW, 2);

    // Rotating vinyl cue hand
    ctx.save();
    ctx.translate(wfCenterX, wfPlayheadY);
    ctx.rotate(platterAngle);
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -34);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();

    const trackSec = Math.max(0, Math.floor((240 - ((this.playheadPos / 60) % 240 + 240) % 240)));
    const mm = String(Math.floor(trackSec / 60)).padStart(2, '0');
    const ss = String(trackSec % 60).padStart(2, '0');
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 12px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`-${mm}:${ss}`, cx, vy + vh - 16);

    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 9px system-ui, sans-serif';
    ctx.fillText('serato', cx, vy + vh - 5);

    ctx.restore();
    this.texture.needsUpdate = true;
  }
}

/**
 * Generates ultra-crisp 4096x2048 procedural Top Faceplate silkscreen texture
 * with EVERY single Rane Performer knob, fader, paddle, button, and dB scale label mapped
 * directly from exact physical (x, z) meter coordinates!
 */
function createTopFaceplateTexture() {
  const w = 4096;
  const h = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Exact world-meter (x, z) -> canvas (px, py) mapping for BoxGeometry +Y top face
  const px = (x) => ((x + CHASSIS_W / 2) / CHASSIS_W) * w;
  const py = (z) => ((z + CHASSIS_D / 2) / CHASSIS_D) * h;
  const sx = (dx) => (dx / CHASSIS_W) * w;
  const sy = (dz) => (dz / CHASSIS_D) * h;

  // Matte anodized charcoal-black chassis base
  ctx.fillStyle = '#14161a';
  ctx.fillRect(0, 0, w, h);

  // Fine brushed aluminum micro-grain
  ctx.fillStyle = 'rgba(255,255,255,0.014)';
  for (let y = 0; y < h; y += 4) {
    ctx.fillRect(0, y, w, 1);
  }

  // Center mixer satin panel (x = -0.125 .. +0.125)
  const mixL = px(-0.125);
  const mixW = sx(0.250);
  ctx.fillStyle = '#111317';
  ctx.fillRect(mixL, 14, mixW, h - 28);

  // Vertical chassis seam lines separating Deck R | Mixer | Deck L
  ctx.strokeStyle = '#2d313b';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(mixL, 0);
  ctx.lineTo(mixL, h);
  ctx.moveTo(mixL + mixW, 0);
  ctx.lineTo(mixL + mixW, h);
  ctx.stroke();

  // Lower mixer faceplate bezel around Precision Feel faders & Mag Four XF (z = -0.201 .. -0.056)
  const lowH = py(-0.056);
  ctx.fillStyle = '#17191f';
  ctx.fillRect(mixL + 8, 12, mixW - 16, lowH - 12);
  ctx.strokeStyle = '#2c303a';
  ctx.lineWidth = 4;
  ctx.strokeRect(mixL + 8, 12, mixW - 16, lowH - 12);

  // Helper: Draw text oriented for DJ standing at -Z looking toward +Z (rotated 180 deg in canvas space!)
  const djText = (text, x, z, sizePx, color = '#d8dee9', weight = '700', boxed = false) => {
    ctx.save();
    ctx.translate(px(x), py(z));
    ctx.rotate(Math.PI);
    ctx.font = `${weight} ${sizePx}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (boxed) {
      const m = ctx.measureText(text);
      const bw = m.width + sizePx * 0.7;
      const bh = sizePx * 1.3;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, sizePx * 0.08);
      ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 1);
    ctx.restore();
  };

  // Helper: Draw crisp radial rotary knob calibration tick marks around (x, z)
  const knobTicks = (x, z, rMeters, count = 11, color = '#64748b') => {
    const cx = px(x);
    const cy = py(z);
    const rIn = sx(rMeters);
    const rOut = sx(rMeters + 0.0032);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    // Sweep 270 deg around the knob (open toward DJ -Z => top of canvas y-)
    for (let i = 0; i < count; i++) {
      const frac = i / (count - 1);
      const ang = -Math.PI * 0.25 + frac * Math.PI * 1.5;
      const isCenter = i === Math.floor(count / 2);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * rIn, cy + Math.sin(ang) * rIn);
      ctx.lineTo(cx + Math.cos(ang) * (isCenter ? rOut + 5 : rOut), cy + Math.sin(ang) * (isCenter ? rOut + 5 : rOut));
      ctx.stroke();
    }
  };

  // --- DECK TOP BRANDING ---
  djText('RANE', 0.268, 0.178, 52, '#f8fafc', '900', true);
  djText('serato', -0.228, 0.178, 58, '#f8fafc', '800', false);

  // --- MIXER 4-CHANNEL EQ / TRIM / FILTER KNOB LABELS & TICKS (Ch 3 | 1 | 2 | 4) ---
  const chStrips = [
    { num: '3', x: 0.075 },
    { num: '1', x: 0.025 },
    { num: '2', x: -0.025 },
    { num: '4', x: -0.075 }
  ];
  const eqRows = [
    { z: 0.162, label: 'LEVEL', sub: 'USB A / B' },
    { z: 0.130, label: 'HIGH / VOCAL' },
    { z: 0.098, label: 'MID / MELODY' },
    { z: 0.066, label: 'LOW / BASS' }
  ];

  for (const ch of chStrips) {
    // Channel header at very top of mixer
    djText(`CH ${ch.num}`, ch.x, 0.188, 17, '#94a3b8', '800');

    for (const row of eqRows) {
      knobTicks(ch.x, row.z, 0.010, 11);
      djText(row.label, ch.x, row.z - 0.0145, 13, '#cbd5e1', '700');
      if (row.sub) {
        djText(row.sub, ch.x, row.z + 0.014, 11, '#64748b', '700');
      }
    }

    // Blue-ringed Filter / Channel FX knob
    knobTicks(ch.x, 0.026, 0.0135, 11, '#3b82f6');
    djText('FILTER / FX', ch.x, 0.008, 13, '#60a5fa', '700');

    // Lower channel fader header + CUE + scale hashes
    djText('CUE', ch.x, -0.052, 14, '#cbd5e1', '700');
    djText(ch.num, ch.x, -0.066, 26, '#e2e8f0', '800');

    ctx.fillStyle = '#525b6c';
    for (let k = 0; k < 11; k++) {
      const fz = -0.134 + k * 0.006;
      const len = k === 0 || k === 5 || k === 10 ? 18 : 11;
      ctx.fillRect(px(ch.x - 0.014), py(fz), len, 2.5);
      ctx.fillRect(px(ch.x + 0.014) - len, py(fz), len, 2.5);
    }
  }

  // Channel FX section title
  djText('CHANNEL FX', 0, 0.044, 14, '#94a3b8', '800');

  // --- LEFT MIXER EDGE: MIC 1 / MIC 2 LABELS ---
  djText('MIC 1 ON', 0.108, 0.190, 12, '#4ade80', '800');
  for (const [z, lbl] of [
    [0.160, 'LEVEL'],
    [0.125, 'HIGH'],
    [0.090, 'LOW'],
    [0.055, 'MIC 2']
  ]) {
    knobTicks(0.108, z, 0.008, 9);
    djText(lbl, 0.108, z - 0.012, 12, '#cbd5e1', '700');
  }
  djText('TALKOVER', 0.108, 0.028, 11, '#94a3b8', '700');
  djText('MUTE', 0.112, 0.008, 11, '#cbd5e1', '700');
  djText('PLUNGER', 0.098, 0.008, 11, '#cbd5e1', '700');

  // --- RIGHT MIXER EDGE: MASTER / BOOTH / SAMPLER / HEADPHONE & dB SCALE ---
  for (const [z, lbl] of [
    [0.160, 'MAIN'],
    [0.125, 'BOOTH'],
    [0.090, 'SAMPLER'],
    [0.055, 'HP MIX']
  ]) {
    knobTicks(-0.108, z, 0.008, 9);
    djText(lbl, -0.108, z - 0.012, 12, '#cbd5e1', '700');
  }
  djText('MASTER', -0.095, 0.178, 11, '#94a3b8', '800');
  // Master VU dB markings
  const dbMarks = ['CLIP', '+6', '+3', '0', '-6', '-12', '-24'];
  for (let i = 0; i < dbMarks.length; i++) {
    const mz = 0.160 - i * 0.0145;
    djText(dbMarks[i], -0.087, mz, 10, i === 0 ? '#ef4444' : '#94a3b8', '700');
  }

  // --- CENTER MAIN FX & PADDLE LABELS ---
  djText('MAIN FX', 0, 0.004, 14, '#cbd5e1', '800');
  const fxLabels = [
    [0.088, 'ECHO'],
    [0.056, 'REVERB'],
    [0.028, 'GATER'],
    [-0.028, 'FLANGER'],
    [-0.056, 'PHASER'],
    [-0.088, 'BRAKE']
  ];
  for (const [bx, lbl] of fxLabels) {
    djText(lbl, bx, 0.004, 11, '#cbd5e1', '700');
  }
  knobTicks(0, -0.044, 0.011, 11, '#3b82f6');
  djText('DEPTH', 0, -0.058, 12, '#60a5fa', '800');
  djText('HOLD / ON', 0.052, -0.054, 11, '#94a3b8', '700');
  djText('HOLD / ON', -0.052, -0.054, 11, '#94a3b8', '700');
  djText('BEATS', 0.098, -0.036, 11, '#94a3b8', '700');
  djText('TAP', -0.098, -0.036, 11, '#94a3b8', '700');

  // --- LOWER MIXER SILKSCREEN ---
  djText('PRECISION FEEL', 0, -0.068, 16, '#60a5fa', '800');
  djText('STEM SPLIT', 0.025, -0.144, 12, '#38bdf8', '800', true);
  djText('STEM SPLIT', -0.025, -0.144, 12, '#38bdf8', '800', true);
  djText('MAG FOUR', 0.072, -0.172, 24, '#cbd5e1', '800');
  djText('XF', 0.036, -0.172, 20, '#38bdf8', '800', true);
  djText('PERFORMER', -0.068, -0.172, 26, '#e2e8f0', '800');

  // Crossfader scale hashes
  ctx.fillStyle = '#64748b';
  for (let k = -6; k <= 6; k++) {
    const fx = px(k * 0.0052);
    const th = k === 0 ? 22 : 12;
    ctx.fillRect(fx - 1.5, py(-0.168) - th / 2, 3, th);
  }

  // --- DECK CONTROLS LABELS (BOTH DECKS!) ---
  const deckSpecs = [
    { platterX: 0.268, pitchX: 0.152, startStopX: 0.355, padCenterX: 0.258, deckPair: ['DECK 1', 'DECK 3'] },
    { platterX: -0.228, pitchX: -0.352, startStopX: -0.145, padCenterX: -0.242, deckPair: ['DECK 2', 'DECK 4'] }
  ];

  for (const d of deckSpecs) {
    // Top buttons
    djText('BEAT JUMP', d.platterX + 0.070, 0.186, 12, '#94a3b8', '700');
    djText('SLIP', d.platterX - 0.065, 0.186, 12, '#94a3b8', '700');
    djText('CENSOR', d.platterX - 0.095, 0.186, 12, '#94a3b8', '700');

    // Scroll/Load encoder & Stop Time knob
    knobTicks(d.pitchX, 0.165, 0.013, 12);
    djText('SCROLL / LOAD', d.pitchX, 0.148, 12, '#cbd5e1', '700');
    djText('STEM LEVEL', d.pitchX, 0.136, 11, '#38bdf8', '700');
    djText(d.deckPair[0], d.pitchX, 0.114, 11, '#4ade80', '800');
    djText(d.deckPair[1], d.pitchX, 0.092, 11, '#4ade80', '800');
    djText('RANGE', d.pitchX, 0.068, 11, '#94a3b8', '700');

    knobTicks(d.startStopX, 0.125, 0.0085, 9);
    djText('STOP TIME', d.startStopX, 0.112, 12, '#cbd5e1', '700');

    // Pitch fader scale hashes & +/-8 labels
    djText('-8%', d.pitchX, 0.038, 12, '#94a3b8', '700');
    djText('0', d.pitchX + 0.016, -0.015, 13, '#e2e8f0', '800');
    djText('+8%', d.pitchX, -0.068, 12, '#94a3b8', '700');
    ctx.fillStyle = '#64748b';
    for (let k = 0; k < 15; k++) {
      const fz = 0.030 - k * 0.0064;
      const tw = k === 7 ? 20 : 11;
      ctx.fillRect(px(d.pitchX - 0.014), py(fz), tw, 2.5);
      ctx.fillRect(px(d.pitchX + 0.014) - tw, py(fz), tw, 2.5);
    }

    // START-STOP, CUE, SYNC labels
    djText('SYNC', d.startStopX, -0.078, 13, '#38bdf8', '800');
    djText('CUE', d.startStopX, -0.101, 13, '#e2e8f0', '800');
    djText('START-STOP', d.startStopX, -0.152, 13, '#4ade80', '800');

    // Bottom-right LOOP / PITCH BEND labels
    djText('PITCH BEND', d.pitchX, -0.100, 11, '#94a3b8', '700');
    djText('AUTO LOOP', d.pitchX, -0.124, 11, '#38bdf8', '700');
    djText('IN / OUT', d.pitchX, -0.172, 11, '#94a3b8', '700');

    // 4 Pad Mode buttons + 4 miniature OLED pad labels above the 8 RGB pads
    const padModes = ['HOT CUE', 'ROLL', 'SAMPLER', 'STEMS'];
    const oledLabels = ['VOCAL', 'MELODY', 'BASS', 'DRUMS'];
    for (let c = 0; c < 4; c++) {
      const ox = d.padCenterX + (1.5 - c) * 0.038;
      djText(padModes[c], ox, -0.078, 11, c === 3 ? '#38bdf8' : '#cbd5e1', '700');

      // Mini monochrome OLED strip rectangle
      const rx = px(ox) - sx(0.016);
      const ry = py(-0.104) - sy(0.0055);
      ctx.fillStyle = '#050608';
      ctx.fillRect(rx, ry, sx(0.032), sy(0.011));
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(rx, ry, sx(0.032), sy(0.011));
      djText(oledLabels[c], ox, -0.104, 12, '#f1f5f9', '700');
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generates high-resolution Rear Panel (+Z viewer-facing side!) matching rane-performer-angled.jpg
 */
function createRearPanelTexture() {
  const w = 2048;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#15171c';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#282c34';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(w * 0.342, 0);
  ctx.lineTo(w * 0.342, h);
  ctx.moveTo(w * 0.658, 0);
  ctx.lineTo(w * 0.658, h);
  ctx.stroke();

  const label = (txt, x, y, size = 14) => {
    ctx.fillStyle = '#94a3b8';
    ctx.font = `700 ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(txt, x, y);
  };

  // Left third: POWER, AC IN, FAN, serato, USB B & A
  label('POWER', 110, 72);
  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.arc(110, 145, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 5;
  ctx.stroke();

  label('AC IN', 235, 72);
  ctx.fillStyle = '#07080a';
  ctx.fillRect(182, 102, 106, 78);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 3;
  ctx.strokeRect(182, 102, 106, 78);

  ctx.save();
  ctx.translate(362, 142);
  ctx.fillStyle = '#07080a';
  ctx.beginPath();
  ctx.arc(0, 0, 52, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#333842';
  ctx.lineWidth = 3;
  for (const r of [16, 30, 44]) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * 52, Math.sin(a) * 52);
    ctx.stroke();
  }
  ctx.restore();

  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 56px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('serato', 525, 162);

  for (const [ux, lbl] of [[630, 'USB B'], [672, 'USB A']]) {
    label(lbl, ux, 94, 11);
    ctx.fillStyle = '#f97316';
    ctx.fillRect(ux - 14, 112, 28, 30);
    ctx.fillStyle = '#0b0c0e';
    ctx.fillRect(ux - 8, 118, 16, 18);
  }

  // Center third: XLR MAIN OUT, RCA MAIN, BOOTH TRS, CH 4/3 RCA
  label('MAIN OUT', 865, 76);
  for (const xx of [825, 905]) {
    ctx.fillStyle = '#090a0d';
    ctx.beginPath();
    ctx.arc(xx, 142, 32, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  label('MAIN OUT', 1005, 86, 11);
  for (const [ry, col] of [[124, '#f8fafc'], [164, '#ef4444']]) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(1005, ry, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0a0b0e';
    ctx.beginPath();
    ctx.arc(1005, ry, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  label('BOOTH / ZONE', 1072, 76, 11);
  for (const ry of [122, 168]) {
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(1072, ry, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#090a0d';
    ctx.beginPath();
    ctx.arc(1072, ry, 10, 0, Math.PI * 2);
    ctx.fill();
  }

  label('4', 1175, 86, 13);
  label('3', 1225, 86, 13);
  for (const rx of [1175, 1225]) {
    for (const [ry, col] of [[124, '#f8fafc'], [164, '#ef4444']]) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(rx, ry, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0a0b0e';
      ctx.beginPath();
      ctx.arc(rx, ry, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.arc(1278, 124, 11, 0, Math.PI * 2);
  ctx.fill();

  // Right third: MIC 2, MIC 1, RANE PERFORMER
  for (const [mx, lbl] of [[1415, 'MIC 2'], [1495, 'MIC 1']]) {
    label(lbl, mx, 76);
    ctx.fillStyle = '#090a0d';
    ctx.beginPath();
    ctx.arc(mx, 142, 32, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(mx, 142, 14, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 6;
  ctx.strokeRect(1600, 96, 178, 78);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 50px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('RANE', 1689, 154);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '700 34px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('PERFORMER', 1796, 148);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generates authentic 3-row Technics-style die-cast strobe dot texture for the sloped platter rim
 */
function createStrobeRimTexture() {
  const w = 1024;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#1b1d22';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(0, 0, w, 6);
  ctx.fillRect(0, h - 6, w, 6);

  const rows = [
    { y: 17, r: 3.0, count: 96 },
    { y: 32, r: 4.5, count: 72 },
    { y: 48, r: 3.0, count: 96 }
  ];
  ctx.fillStyle = '#e2e8f0';
  for (const row of rows) {
    for (let i = 0; i < row.count; i++) {
      const x = (i / row.count) * w + 4;
      ctx.beginPath();
      ctx.arc(x, row.y, row.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Museum-Grade 3D Rane Performer 4-Channel Motorized DJ Controller
 * - 4K labeled silkscreen faceplate & rear jack panel
 * - Thin aluminum FX paddles inside flush dark recessed wells
 * - Per-channel LED volume meters aligned in the EQ knob band right alongside Master Stereo VU
 * - Plugged-in IEC power, braided orange USB, balanced XLR Main Out, and Booth TRS cables
 */
export class RanePerformer {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'RanePerformer';

    this.width = CHASSIS_W;
    this.depth = CHASSIS_D;
    this.chassisH = CHASSIS_H;
    this.deckY = 0.914;
    this.group.position.set(0, this.deckY, 0);

    this.leftPlatter = null;
    this.rightPlatter = null;
    this.leftScreen = new PlatterScreenCanvas(1, 100.0, 0);
    this.rightScreen = new PlatterScreenCanvas(2, 89.8, 310);

    this.crossfaderCap = null;
    this.channelFaders = [];
    this.fxPaddles = [];
    this.filterKnobs = [];
    this.filterRingMats = [];
    this.startStopMats = [];
    this.cueMats = [];
    this.syncMats = [];
    this.padsLeft = [];
    this.padsRight = [];
    this.padCoords = []; // [{ x, z, idx }] for virtual hand-proximity pad hits
    this.padCooldowns = new Float32Array(16);
    this.vuMasterL = [];
    this.vuMasterR = [];
    this.vuChannels = [[], [], [], []];

    this.state = {
      leftAngle: 0,
      rightAngle: 0,
      leftVel: 3.49,
      rightVel: 3.49,
      crossfader: 0,
      channelFaders: [0.85, 0.92, 0.90, 0.80],
      filterKnobs: [0.5, 0.5, 0.5, 0.5],
      fxLeft: 0,
      fxRight: 0,
      padEnergy: new Float32Array(16),
      btnEnergy: { cueL: 0, cueR: 0, syncL: 0, syncR: 0 },
      blinkClock: 0
    };

    this._buildMaterials();
    this._buildChassis();
    this._buildPlatters();
    this._buildDeckControls();
    this._buildMixerSection();
    this._buildPerformancePads();
    this._buildRearCables();
  }

  _buildMaterials() {
    const topTex = createTopFaceplateTexture();
    const rearTex = createRearPanelTexture();
    const strobeTex = createStrobeRimTexture();

    this.mats = {
      chassisSide: new THREE.MeshStandardMaterial({
        color: 0x15171b,
        metalness: 0.62,
        roughness: 0.42
      }),
      topFaceplate: new THREE.MeshStandardMaterial({
        map: topTex,
        metalness: 0.45,
        roughness: 0.44
      }),
      rearPanel: new THREE.MeshStandardMaterial({
        map: rearTex,
        metalness: 0.45,
        roughness: 0.45
      }),
      aluminum: new THREE.MeshStandardMaterial({
        color: 0xc8ceda,
        metalness: 0.88,
        roughness: 0.22
      }),
      strobeRim: new THREE.MeshStandardMaterial({
        map: strobeTex,
        metalness: 0.75,
        roughness: 0.28
      }),
      vinylBlack: new THREE.MeshStandardMaterial({
        color: 0x0b0c0f,
        metalness: 0.24,
        roughness: 0.26
      }),
      whiteStripe: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x334155,
        emissiveIntensity: 0.35,
        roughness: 0.18
      }),
      faderSlot: new THREE.MeshStandardMaterial({
        color: 0x040507,
        roughness: 0.95
      }),
      recessRim: new THREE.MeshStandardMaterial({
        color: 0x20232b,
        metalness: 0.5,
        roughness: 0.45
      }),
      faderCap: new THREE.MeshStandardMaterial({
        color: 0x1a1c22,
        metalness: 0.35,
        roughness: 0.42
      }),
      knobBody: new THREE.MeshStandardMaterial({
        color: 0x16181c,
        metalness: 0.2,
        roughness: 0.55
      }),
      blueRing: new THREE.MeshStandardMaterial({
        color: 0x1d4ed8,
        emissive: 0x3b82f6,
        emissiveIntensity: 1.85,
        roughness: 0.25
      }),
      greenGlow: new THREE.MeshStandardMaterial({
        color: 0x166534,
        emissive: 0x22c55e,
        emissiveIntensity: 1.5,
        roughness: 0.3
      }),
      cyanGlow: new THREE.MeshStandardMaterial({
        color: 0x0369a1,
        emissive: 0x38bdf8,
        emissiveIntensity: 1.45,
        roughness: 0.3
      }),
      whiteBtn: new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        emissive: 0x94a3b8,
        emissiveIntensity: 0.55,
        roughness: 0.35
      }),
      rubberFoot: new THREE.MeshStandardMaterial({
        color: 0x0a0b0d,
        roughness: 0.9
      }),
      cableBlack: new THREE.MeshStandardMaterial({
        color: 0x14161a,
        roughness: 0.72,
        metalness: 0.12
      }),
      cableOrange: new THREE.MeshStandardMaterial({
        color: 0xea580c,
        roughness: 0.52,
        metalness: 0.15
      }),
      plugChrome: new THREE.MeshStandardMaterial({
        color: 0x9ca3af,
        metalness: 0.88,
        roughness: 0.25
      })
    };
  }

  _buildChassis() {
    const footGeo = new THREE.CylinderGeometry(0.022, 0.024, 0.008, 16);
    for (const fx of [-0.34, 0.34]) {
      for (const fz of [-0.16, 0.16]) {
        const foot = new THREE.Mesh(footGeo, this.mats.rubberFoot);
        foot.position.set(fx, 0.004, fz);
        this.group.add(foot);
      }
    }

    const chassisMats = [
      this.mats.chassisSide,
      this.mats.chassisSide,
      this.mats.topFaceplate,
      this.mats.chassisSide,
      this.mats.rearPanel,
      this.mats.chassisSide
    ];
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(this.width, this.chassisH, this.depth),
      chassisMats
    );
    body.position.y = 0.006 + this.chassisH / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    this.group.add(body);

    const frontLip = new THREE.Mesh(
      new THREE.BoxGeometry(0.242, this.chassisH * 0.85, 0.012),
      this.mats.chassisSide
    );
    frontLip.position.set(0, 0.006 + this.chassisH * 0.425, -this.depth / 2 - 0.004);
    this.group.add(frontLip);
  }

  _buildSinglePlatter(xPos, screenObj) {
    const topY = 0.006 + this.chassisH;
    const holder = new THREE.Group();
    // True 7-inch platter proportions (well radius 0.095m) centered at z = 0.044m -> clean clearance around all buttons & labels!
    holder.position.set(xPos, topY, 0.044);

    const wellRing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.094, 0.096, 0.0035, 56),
      this.mats.chassisSide
    );
    wellRing.position.y = 0.0018;
    holder.add(wellRing);

    const spinner = new THREE.Group();
    spinner.position.y = 0.004;

    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.081, 0.092, 0.017, 56, 1, true),
      this.mats.strobeRim
    );
    rim.position.y = 0.0085;
    rim.castShadow = true;
    spinner.add(rim);

    const rimLip = new THREE.Mesh(
      new THREE.TorusGeometry(0.0808, 0.002, 10, 56),
      this.mats.aluminum
    );
    rimLip.rotation.x = Math.PI / 2;
    rimLip.position.y = 0.017;
    spinner.add(rimLip);

    const vinyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0795, 0.0795, 0.004, 56),
      this.mats.vinylBlack
    );
    vinyl.position.y = 0.017;
    vinyl.receiveShadow = true;
    spinner.add(vinyl);

    // Bold white cue stripe
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.0016, 0.036),
      this.mats.whiteStripe
    );
    stripe.position.set(0, 0.0195, 0.058);
    spinner.add(stripe);

    holder.add(spinner);

    // Flush stationary 3.5" circular LCD display oriented right-side-up with the Rane Performer deck!
    const screenBezel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0405, 0.042, 0.003, 44),
      this.mats.chassisSide
    );
    screenBezel.position.y = 0.023;
    holder.add(screenBezel);

    const screenGeo = new THREE.CircleGeometry(0.0385, 44);
    screenGeo.rotateX(-Math.PI / 2);
    const screenMesh = new THREE.Mesh(
      screenGeo,
      new THREE.MeshBasicMaterial({ map: screenObj.texture })
    );
    // Rotate 180 deg around Y so RANE/BPM header sits at the top of the deck (+Z) matching all faceplate labels!
    screenMesh.rotation.y = Math.PI;
    screenMesh.position.y = 0.025;
    holder.add(screenMesh);

    this.group.add(holder);
    return { holder, spinner };
  }

  _buildPlatters() {
    const left = this._buildSinglePlatter(0.264, this.leftScreen);
    const right = this._buildSinglePlatter(-0.228, this.rightScreen);
    this.leftPlatter = left.spinner;
    this.rightPlatter = right.spinner;
  }

  _buildDeckControls() {
    const topY = 0.006 + this.chassisH;

    const decks = [
      { platterX: 0.268, pitchX: 0.152, startStopX: 0.355 },
      { platterX: -0.228, pitchX: -0.352, startStopX: -0.145 }
    ];

    for (const d of decks) {
      // Pitch fader with brushed silver cap
      const pSlot = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.0015, 0.092), this.mats.faderSlot);
      pSlot.position.set(d.pitchX, topY + 0.0008, -0.015);
      this.group.add(pSlot);

      const pCap = new THREE.Mesh(new THREE.BoxGeometry(0.021, 0.013, 0.012), this.mats.aluminum);
      pCap.position.set(d.pitchX, topY + 0.007, -0.015);
      pCap.castShadow = true;
      this.group.add(pCap);

      // Scroll / Load encoder
      const scrollKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.012, 0.018, 18), this.mats.knobBody);
      scrollKnob.position.set(d.pitchX, topY + 0.009, 0.165);
      scrollKnob.castShadow = true;
      this.group.add(scrollKnob);

      // Deck select & stem level LED buttons
      const btnGeo = new THREE.BoxGeometry(0.014, 0.004, 0.010);
      for (let i = 0; i < 4; i++) {
        const mat = i === 0 ? this.mats.cyanGlow : i < 3 ? this.mats.greenGlow : this.mats.blueRing;
        const b = new THREE.Mesh(btnGeo, mat);
        b.position.set(d.pitchX, topY + 0.002, 0.125 - i * 0.022);
        this.group.add(b);
      }

      // Stop time rotary knob
      const stopKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0075, 0.014, 14), this.mats.knobBody);
      stopKnob.position.set(d.startStopX, topY + 0.007, 0.125);
      this.group.add(stopKnob);

      // Top beat-jump / slip / censor buttons
      for (const [bx, mat] of [
        [d.platterX + 0.085, this.mats.whiteBtn],
        [d.platterX + 0.055, this.mats.whiteBtn],
        [d.platterX - 0.065, this.mats.cyanGlow],
        [d.platterX - 0.095, this.mats.whiteBtn]
      ]) {
        const topBtn = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.0035, 0.009), mat);
        topBtn.position.set(bx, topY + 0.0018, 0.172);
        this.group.add(topBtn);
      }

      // START-STOP, CUE, SYNC (individual emissive materials so each deck blinks/flashes independently!)
      const startMat = this.mats.greenGlow.clone();
      const startFrame = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.0035, 0.036), startMat);
      startFrame.position.set(d.startStopX, topY + 0.0018, -0.152);
      this.group.add(startFrame);
      this.startStopMats.push(startMat);

      const startCore = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.005, 0.030), this.mats.faderCap);
      startCore.position.set(d.startStopX, topY + 0.0028, -0.152);
      this.group.add(startCore);

      const cueMat = this.mats.whiteBtn.clone();
      const cueBtn = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.004, 0.014), cueMat);
      cueBtn.position.set(d.startStopX, topY + 0.002, -0.112);
      this.group.add(cueBtn);
      this.cueMats.push(cueMat);

      const syncMat = this.mats.cyanGlow.clone();
      const syncBtn = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.004, 0.014), syncMat);
      syncBtn.position.set(d.startStopX, topY + 0.002, -0.090);
      this.group.add(syncBtn);
      this.syncMats.push(syncMat);

      // Bottom-right loop & pitch bend buttons
      for (let r = 0; r < 3; r++) {
        const lBtn = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.0035, 0.011), r === 2 ? this.mats.whiteBtn : this.mats.cyanGlow);
        lBtn.position.set(d.pitchX, topY + 0.0018, -0.158 + r * 0.022);
        this.group.add(lBtn);
      }
    }
  }

  _buildMixerSection() {
    const topY = 0.006 + this.chassisH;
    const chXs = [0.075, 0.025, -0.025, -0.075]; // Ch 3 | 1 | 2 | 4

    // --- 4 ROWS OF EQ / TRIM KNOBS + 5TH ROW BLUE-HALO FILTER KNOBS ---
    const knobGeo = new THREE.CylinderGeometry(0.0070, 0.0082, 0.017, 16);
    const capDotGeo = new THREE.BoxGeometry(0.0022, 0.002, 0.0068);
    const eqZs = [0.162, 0.130, 0.098, 0.066];

    for (const x of chXs) {
      for (const z of eqZs) {
        const kGroup = new THREE.Group();
        kGroup.position.set(x, topY + 0.0085, z);
        const body = new THREE.Mesh(knobGeo, this.mats.knobBody);
        body.castShadow = true;
        kGroup.add(body);
        const ptr = new THREE.Mesh(capDotGeo, this.mats.whiteStripe);
        ptr.position.set(0, 0.009, -0.0025);
        kGroup.add(ptr);
        this.group.add(kGroup);
      }

      // Blue-ringed Filter / Channel FX knob (rotatable group + dynamic blue halo brightness!)
      const fz = 0.026;
      const ringMat = this.mats.blueRing.clone();
      const blueRing = new THREE.Mesh(new THREE.TorusGeometry(0.0122, 0.0016, 8, 24), ringMat);
      blueRing.rotation.x = Math.PI / 2;
      blueRing.position.set(x, topY + 0.0018, fz);
      this.group.add(blueRing);
      this.filterRingMats.push(ringMat);

      const fGroup = new THREE.Group();
      fGroup.position.set(x, topY + 0.0095, fz);
      const filterKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.010, 0.019, 18), this.mats.knobBody);
      filterKnob.castShadow = true;
      fGroup.add(filterKnob);

      const fPtr = new THREE.Mesh(capDotGeo, this.mats.whiteStripe);
      fPtr.position.set(0, 0.010, -0.003);
      fGroup.add(fPtr);
      this.group.add(fGroup);
      this.filterKnobs.push(fGroup);
    }

    // --- MIC / MASTER / BOOTH / SAMPLER KNOBS ---
    for (const z of [0.160, 0.125, 0.090, 0.055]) {
      const kL = new THREE.Mesh(new THREE.CylinderGeometry(0.0058, 0.0068, 0.014, 14), this.mats.knobBody);
      kL.position.set(0.108, topY + 0.007, z);
      this.group.add(kL);
      const pL = new THREE.Mesh(capDotGeo, this.mats.whiteStripe);
      pL.position.set(0.108, topY + 0.0145, z - 0.002);
      this.group.add(pL);
    }
    const micLed = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.0035, 0.007), this.mats.greenGlow);
    micLed.position.set(0.108, topY + 0.0018, 0.178);
    this.group.add(micLed);

    for (const z of [0.160, 0.125, 0.090, 0.055]) {
      const kR = new THREE.Mesh(new THREE.CylinderGeometry(0.0062, 0.0072, 0.015, 14), this.mats.knobBody);
      kR.position.set(-0.108, topY + 0.0075, z);
      this.group.add(kR);
      const pR = new THREE.Mesh(capDotGeo, this.mats.whiteStripe);
      pR.position.set(-0.108, topY + 0.0155, z - 0.002);
      this.group.add(pR);
    }

    // --- CENTER MAIN FX OLED SCREEN + BLUE SELECTOR BUTTONS ---
    const fxScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.032, 0.013),
      new THREE.MeshBasicMaterial({ color: 0x0b1220 })
    );
    fxScreen.rotation.x = -Math.PI / 2;
    fxScreen.position.set(0, topY + 0.0016, -0.008);
    this.group.add(fxScreen);

    for (const bx of [-0.088, -0.056, -0.028, 0.028, 0.056, 0.088]) {
      const fxBtn = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.0035, 0.008), this.mats.cyanGlow);
      fxBtn.position.set(bx, topY + 0.0018, -0.008);
      this.group.add(fxBtn);
    }

    // --- ACCURATE THIN ALUMINUM FX PADDLES INSIDE FLUSH DARK RECESS WELLS! ---
    for (const side of [-1, 1]) {
      const pxPos = side * 0.052;
      const pzPos = -0.036;

      // Flush dark rectangular recessed bezel sitting flat on the faceplate (only 1mm rim)
      const wellOuter = new THREE.Mesh(
        new THREE.BoxGeometry(0.024, 0.0014, 0.026),
        this.mats.recessRim
      );
      wellOuter.position.set(pxPos, topY + 0.0007, pzPos);
      this.group.add(wellOuter);

      const wellInner = new THREE.Mesh(
        new THREE.BoxGeometry(0.019, 0.0018, 0.021),
        this.mats.faderSlot
      );
      wellInner.position.set(pxPos, topY + 0.0009, pzPos);
      this.group.add(wellInner);

      // Slim sculpted aluminum paddle blade (thin like a fader knob!) tilting forward & backward
      const paddlePivot = new THREE.Group();
      paddlePivot.position.set(pxPos, topY + 0.001, pzPos);

      const bladeStem = new THREE.Mesh(
        new THREE.BoxGeometry(0.0155, 0.0135, 0.0044),
        this.mats.aluminum
      );
      bladeStem.position.set(0, 0.0072, 0);
      bladeStem.castShadow = true;
      paddlePivot.add(bladeStem);

      // Subtle flared ergonomic top lip on the thin blade
      const bladeTop = new THREE.Mesh(
        new THREE.BoxGeometry(0.0165, 0.0024, 0.0072),
        this.mats.aluminum
      );
      bladeTop.position.set(0, 0.0142, 0);
      paddlePivot.add(bladeTop);

      // Crisp thin blue status LED slit on top of paddle blade
      const bladeLed = new THREE.Mesh(
        new THREE.BoxGeometry(0.012, 0.001, 0.0018),
        this.mats.cyanGlow
      );
      bladeLed.position.set(0, 0.0155, 0);
      paddlePivot.add(bladeLed);

      this.group.add(paddlePivot);
      this.fxPaddles.push(paddlePivot);
    }

    // Center FX DEPTH knob with blue ring
    const depthRing = new THREE.Mesh(new THREE.TorusGeometry(0.0098, 0.0015, 8, 20), this.mats.blueRing);
    depthRing.rotation.x = Math.PI / 2;
    depthRing.position.set(0, topY + 0.0016, -0.044);
    this.group.add(depthRing);
    const depthKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.0072, 0.0082, 0.016, 16), this.mats.knobBody);
    depthKnob.position.set(0, topY + 0.008, -0.044);
    this.group.add(depthKnob);

    // --- 4 PRECISION-FEEL CHANNEL FADERS (cleanly free of VU meters!) ---
    chXs.forEach((x, idx) => {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.0038, 0.002, 0.064), this.mats.faderSlot);
      slot.position.set(x, topY + 0.001, -0.104);
      this.group.add(slot);

      const capGroup = new THREE.Group();
      capGroup.position.set(x, topY + 0.0015, -0.104);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.0155, 0.011), this.mats.faderCap);
      cap.position.y = 0.0078;
      cap.castShadow = true;
      capGroup.add(cap);
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.0175, 0.0014, 0.0022), this.mats.whiteStripe);
      line.position.y = 0.016;
      capGroup.add(line);

      this.group.add(capGroup);
      this.channelFaders.push({ mesh: capGroup, baseZ: -0.104, idx });

      // CUE button above each fader
      const cueLed = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.0032, 0.0075), this.mats.whiteBtn);
      cueLed.position.set(x, topY + 0.0016, -0.060);
      this.group.add(cueLed);
    });

    // --- MAG-FOUR CROSSFADER ---
    const xfSlot = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.002, 0.0045), this.mats.faderSlot);
    xfSlot.position.set(0, topY + 0.001, -0.168);
    this.group.add(xfSlot);

    const xfGroup = new THREE.Group();
    xfGroup.position.set(0, topY + 0.0015, -0.168);
    const xfBody = new THREE.Mesh(new THREE.BoxGeometry(0.0115, 0.0185, 0.023), this.mats.faderCap);
    xfBody.position.y = 0.0092;
    xfBody.castShadow = true;
    xfGroup.add(xfBody);
    const xfStripe = new THREE.Mesh(new THREE.BoxGeometry(0.0022, 0.0014, 0.0235), this.mats.whiteStripe);
    xfStripe.position.y = 0.019;
    xfGroup.add(xfStripe);
    this.crossfaderCap = xfGroup;
    this.group.add(xfGroup);

    // --- PROCEDURAL LED VOLUME METERS (ALL ALIGNED IN THE UPPER EQ KNOB BAND!) ---
    // Master Stereo 12-segment VU Meters (z = 0.072 .. 0.160)
    const masterLedGeo = new THREE.BoxGeometry(0.0042, 0.0022, 0.0042);
    for (let i = 0; i < 12; i++) {
      const color = i < 7 ? 0x22c55e : i < 10 ? 0xeab308 : 0xef4444;
      const z = 0.070 + i * 0.0080;

      for (const [mx, arr] of [[-0.092, this.vuMasterL], [-0.098, this.vuMasterR]]) {
        const mat = new THREE.MeshStandardMaterial({
          color: 0x181a1f,
          emissive: color,
          emissiveIntensity: 0.05
        });
        const led = new THREE.Mesh(masterLedGeo, mat);
        led.position.set(mx, topY + 0.0018, z);
        this.group.add(led);
        arr.push(mat);
      }
    }

    // 4 Per-Channel 10-Segment LED Volume Meters AMONG THE EQ KNOBS (in line with Master VU!)
    const chLedGeo = new THREE.BoxGeometry(0.0034, 0.002, 0.0045);
    chXs.forEach((cx, chIdx) => {
      for (let i = 0; i < 10; i++) {
        const color = i < 6 ? 0x22c55e : i < 8 ? 0xeab308 : 0xef4444;
        const z = 0.070 + i * 0.0096; // Exact same vertical band as Master VU & EQ knobs!
        const mat = new THREE.MeshStandardMaterial({
          color: 0x181a1f,
          emissive: color,
          emissiveIntensity: 0.05
        });
        const led = new THREE.Mesh(chLedGeo, mat);
        // Positioned neatly between each channel's EQ knob column
        led.position.set(cx - 0.0155, topY + 0.0018, z);
        this.group.add(led);
        this.vuChannels[chIdx].push(mat);
      }
    });
  }

  _buildPerformancePads() {
    const topY = 0.006 + this.chassisH;
    const padGeo = new THREE.BoxGeometry(0.031, 0.0055, 0.022);
    const modeBtnGeo = new THREE.BoxGeometry(0.028, 0.0035, 0.0075);

    const padColors = [
      0x22c55e, 0x818cf8, 0x38bdf8, 0xc084fc,
      0xf43f5e, 0xfb923c, 0x38bdf8, 0xfacc15
    ];

    const buildBank = (centerX, targetArr, bankOffset) => {
      for (let col = 0; col < 4; col++) {
        const bx = centerX + (1.5 - col) * 0.038;
        const mat = col === 3 ? this.mats.cyanGlow : this.mats.whiteBtn;
        const mBtn = new THREE.Mesh(modeBtnGeo, mat);
        mBtn.position.set(bx, topY + 0.0018, -0.088);
        this.group.add(mBtn);
      }

      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 4; col++) {
          const idx = row * 4 + col;
          const color = padColors[idx];
          const mat = new THREE.MeshStandardMaterial({
            color: 0x20242c,
            emissive: color,
            emissiveIntensity: 0.75,
            roughness: 0.3
          });
          const pad = new THREE.Mesh(padGeo, mat);
          const x = centerX + (1.5 - col) * 0.038;
          const z = -0.158 + row * 0.030;
          pad.position.set(x, topY + 0.0028, z);
          this.group.add(pad);
          targetArr.push(mat);
          this.padCoords.push({ x, z, idx: bankOffset + idx });
        }
      }
    };

    buildBank(0.258, this.padsLeft, 0);
    buildBank(-0.242, this.padsRight, 8);
  }

  /**
   * Realistic 3D plugs and gracefully draped cables coming straight out of the rear panel (+Z)
   * and descending vertically dead-center into recessed dark grommet holes in the DJ booth tabletop!
   */
  _buildRearCables() {
    const rearZ = this.depth / 2; // +0.201m
    const midY = 0.006 + this.chassisH * 0.44; // ~0.038m above booth tabletop

    const makeCable = (points, radius, mat) => {
      const curve = new THREE.CatmullRomCurve3(
        points.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
        false,
        'centripetal',
        0.5
      );
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, radius, 10, false), mat);
      tube.castShadow = true;
      this.group.add(tube);
    };

    // Recessed dark cable pass-through hole with machined brushed-aluminum collar
    const holeVoidMat = new THREE.MeshBasicMaterial({ color: 0x020203 });
    const makeCableHole = (gx, gz, radius = 0.017) => {
      // Metallic bezel collar flush on tabletop
      const collar = new THREE.Mesh(
        new THREE.TorusGeometry(radius, 0.0028, 10, 28),
        this.mats.recessRim
      );
      collar.rotation.x = Math.PI / 2;
      collar.position.set(gx, 0.0018, gz);
      this.group.add(collar);

      // Deep pitch-black hole void disk sitting inside the collar (gives unmistakable real hole depth!)
      const hole = new THREE.Mesh(new THREE.CircleGeometry(radius - 0.0015, 28), holeVoidMat);
      hole.rotation.x = -Math.PI / 2;
      hole.position.set(gx, 0.0022, gz);
      this.group.add(hole);
    };

    // Four clean cable pass-through holes aligned behind each jack cluster (tabletop rear edge is at z = +0.32m)
    const holeAC = { x: -0.302, z: 0.278 };
    const holeUSB = { x: -0.134, z: 0.278 };
    const holeXLR = { x: -0.060, z: 0.282 };
    const holeTRS = { x: 0.025, z: 0.278 };

    makeCableHole(holeAC.x, holeAC.z, 0.016);
    makeCableHole(holeUSB.x, holeUSB.z, 0.014);
    makeCableHole(holeXLR.x, holeXLR.z, 0.020);
    makeCableHole(holeTRS.x, holeTRS.z, 0.014);

    // 1) Heavy IEC Power Cable plugged into AC IN -> straight down into holeAC
    const acX = -0.302;
    const iecPlug = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.018, 0.032), this.mats.rubberFoot);
    iecPlug.position.set(acX, midY, rearZ + 0.015);
    this.group.add(iecPlug);
    makeCable(
      [
        [acX, midY, rearZ + 0.028],
        [acX, midY - 0.004, rearZ + 0.055],
        [holeAC.x, 0.022, holeAC.z - 0.006],
        [holeAC.x, 0.002, holeAC.z],
        [holeAC.x, -0.048, holeAC.z]
      ],
      0.0052,
      this.mats.cableBlack
    );

    // 2) Braided Orange USB-B Serato Cable plugged into USB A -> straight down into holeUSB
    const usbX = -0.134;
    const usbPlug = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.012, 0.024), this.mats.cableOrange);
    usbPlug.position.set(usbX, midY + 0.002, rearZ + 0.012);
    this.group.add(usbPlug);
    makeCable(
      [
        [usbX, midY + 0.002, rearZ + 0.022],
        [usbX, midY - 0.004, rearZ + 0.052],
        [holeUSB.x, 0.022, holeUSB.z - 0.006],
        [holeUSB.x, 0.002, holeUSB.z],
        [holeUSB.x, -0.048, holeUSB.z]
      ],
      0.0034,
      this.mats.cableOrange
    );

    // 3) Dual Balanced Metallic-Barrel XLR MAIN OUT Cables -> converging neatly down center of holeXLR
    for (const [xlrX, offsetX] of [
      [-0.076, -0.005],
      [-0.045, 0.005]
    ]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.0085, 0.036, 14), this.mats.plugChrome);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(xlrX, midY, rearZ + 0.018);
      this.group.add(barrel);

      const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.0045, 0.018, 12), this.mats.rubberFoot);
      boot.rotation.x = Math.PI / 2;
      boot.position.set(xlrX, midY, rearZ + 0.043);
      this.group.add(boot);

      const tx = holeXLR.x + offsetX;
      makeCable(
        [
          [xlrX, midY, rearZ + 0.050],
          [(xlrX + tx) * 0.5, midY - 0.008, rearZ + 0.068],
          [tx, 0.020, holeXLR.z - 0.005],
          [tx, 0.002, holeXLR.z],
          [tx, -0.048, holeXLR.z]
        ],
        0.0038,
        this.mats.cableBlack
      );
    }

    // 4) Balanced 1/4" TRS BOOTH OUT Cable -> straight down into holeTRS
    const trsX = 0.018;
    const trsPlug = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.028, 12), this.mats.plugChrome);
    trsPlug.rotation.x = Math.PI / 2;
    trsPlug.position.set(trsX, midY + 0.006, rearZ + 0.014);
    this.group.add(trsPlug);
    makeCable(
      [
        [trsX, midY + 0.006, rearZ + 0.026],
        [trsX + 0.004, midY - 0.004, rearZ + 0.054],
        [holeTRS.x, 0.022, holeTRS.z - 0.006],
        [holeTRS.x, 0.002, holeTRS.z],
        [holeTRS.x, -0.048, holeTRS.z]
      ],
      0.0034,
      this.mats.cableBlack
    );
  }

  setWaveformTheme(theme) {
    this.leftScreen.setTheme(theme);
    this.rightScreen.setTheme(theme);
  }

  getDeckSurfaceY() {
    return this.deckY + 0.006 + this.chassisH + 0.028;
  }

  getCrossfaderWorldPos() {
    return new THREE.Vector3(this.state.crossfader * 0.027, this.deckY + 0.006 + this.chassisH + 0.032, -0.168);
  }

  getLeftPlatterWorldPos() {
    return new THREE.Vector3(0.268, this.deckY + 0.006 + this.chassisH + 0.032, 0.036);
  }

  getRightPlatterWorldPos() {
    return new THREE.Vector3(-0.228, this.deckY + 0.006 + this.chassisH + 0.032, 0.036);
  }

  getPadWorldPos(padIdx) {
    const isLeftBank = padIdx < 8;
    const localIdx = padIdx % 8;
    const col = localIdx % 4;
    const row = Math.floor(localIdx / 4);
    const bankX = isLeftBank ? 0.258 : -0.242;
    const px = bankX + (col - 1.5) * 0.031;
    const pz = -0.148 + row * 0.025;
    return new THREE.Vector3(px, this.deckY + 0.006 + this.chassisH + 0.012, pz);
  }

  /**
   * Returns the 4 top faceplate corners in exact Homography calibration order:
   * [Far-Left (DJ side), Far-Right (DJ side), Near-Right (Cam side), Near-Left (Cam side)]
   */
  getCornerWorldPositions() {
    const hw = this.width * 0.5;
    const hd = this.depth * 0.5;
    const topY = this.deckY + 0.006 + this.chassisH;
    return [
      new THREE.Vector3(-hw, topY, -hd),
      new THREE.Vector3(+hw, topY, -hd),
      new THREE.Vector3(+hw, topY, +hd),
      new THREE.Vector3(-hw, topY, +hd)
    ];
  }

  update(dt, audioMetrics, hwOverride = null) {
    if (hwOverride) {
      if (hwOverride.leftAngle !== undefined) {
        this.state.leftVel = (hwOverride.leftAngle - this.state.leftAngle) / Math.max(dt, 1e-3);
        this.state.leftAngle = hwOverride.leftAngle;
      } else {
        this.state.leftAngle += this.state.leftVel * dt;
      }

      if (hwOverride.rightAngle !== undefined) {
        this.state.rightVel = (hwOverride.rightAngle - this.state.rightAngle) / Math.max(dt, 1e-3);
        this.state.rightAngle = hwOverride.rightAngle;
      } else {
        this.state.rightAngle += this.state.rightVel * dt;
      }

      if (hwOverride.crossfader !== undefined) {
        this.state.crossfader = Math.max(-1, Math.min(1, hwOverride.crossfader));
      }
      if (hwOverride.channelFaders) {
        for (let i = 0; i < 4; i++) {
          if (hwOverride.channelFaders[i] !== undefined) {
            this.state.channelFaders[i] = hwOverride.channelFaders[i];
          }
        }
      }
      if (hwOverride.filterKnobs) {
        for (let i = 0; i < 4; i++) {
          if (hwOverride.filterKnobs[i] !== undefined) {
            this.state.filterKnobs[i] = hwOverride.filterKnobs[i];
          }
        }
      }
      if (hwOverride.fxLeft !== undefined) this.state.fxLeft = hwOverride.fxLeft;
      if (hwOverride.fxRight !== undefined) this.state.fxRight = hwOverride.fxRight;
    } else {
      this.state.leftAngle += this.state.leftVel * dt;
      this.state.rightAngle += this.state.rightVel * dt;
    }

    this.state.blinkClock += dt;

    // Stripe mesh sits along +Z at rotation.y=0; Math.PI/2 - angle aligns +X=0, +Z=+PI/2 1:1 with optical tracker!
    if (this.leftPlatter) this.leftPlatter.rotation.y = Math.PI * 0.5 - this.state.leftAngle;
    if (this.rightPlatter) this.rightPlatter.rotation.y = Math.PI * 0.5 - this.state.rightAngle;

    if (this.crossfaderCap) {
      this.crossfaderCap.position.x = this.state.crossfader * 0.027;
    }

    for (const f of this.channelFaders) {
      const v = this.state.channelFaders[f.idx] ?? 0.85;
      f.mesh.position.z = f.baseZ + (v - 0.5) * 0.048;
    }

    // Rotate 4 Blue-Halo Filter Knobs (-135 deg to +135 deg) & brighten halo ring when swept off center!
    for (let i = 0; i < this.filterKnobs.length; i++) {
      const val = this.state.filterKnobs[i] ?? 0.5;
      const angle = (0.5 - val) * Math.PI * 1.5;
      this.filterKnobs[i].rotation.y = angle;
      const sweepAmount = Math.abs(val - 0.5) * 2;
      if (this.filterRingMats[i]) {
        this.filterRingMats[i].emissiveIntensity = 1.45 + sweepAmount * 2.6;
      }
    }

    // Thin aluminum FX paddles tilt smoothly forward/backward inside flush recesses
    if (this.fxPaddles[0]) this.fxPaddles[0].rotation.x = this.state.fxRight * 0.42;
    if (this.fxPaddles[1]) this.fxPaddles[1].rotation.x = this.state.fxLeft * 0.42;

    // Authentic blinking START-STOP (blinks green when deck paused/held, solid bright when spinning) + CUE/SYNC hit flashes!
    const blink = Math.sin(this.state.blinkClock * 7.5) > 0 ? 2.4 : 0.25;
    if (this.startStopMats[0]) {
      this.startStopMats[0].emissiveIntensity = Math.abs(this.state.leftVel) < 0.25 ? blink : 1.75;
    }
    if (this.startStopMats[1]) {
      this.startStopMats[1].emissiveIntensity = Math.abs(this.state.rightVel) < 0.25 ? blink : 1.75;
    }
    for (const k of ['cueL', 'cueR', 'syncL', 'syncR']) {
      this.state.btnEnergy[k] = Math.max(0, this.state.btnEnergy[k] - dt * 4.5);
    }
    if (this.cueMats[0]) this.cueMats[0].emissiveIntensity = 0.55 + this.state.btnEnergy.cueL * 3.2;
    if (this.cueMats[1]) this.cueMats[1].emissiveIntensity = 0.55 + this.state.btnEnergy.cueR * 3.2;
    if (this.syncMats[0]) this.syncMats[0].emissiveIntensity = 1.35 + this.state.btnEnergy.syncL * 2.6;
    if (this.syncMats[1]) this.syncMats[1].emissiveIntensity = 1.35 + this.state.btnEnergy.syncR * 2.6;

    // --- PROCEDURAL VOLUME METERS (EQ-BAND CHANNEL METERS + MASTER STEREO VU) ---
    const deck1Motion = Math.min(1.15, Math.abs(this.state.leftVel) / 3.2);
    const deck2Motion = Math.min(1.15, Math.abs(this.state.rightVel) / 3.2);
    const xfDeck1Gain = Math.min(1, Math.max(0.12, 0.55 + this.state.crossfader * 0.55));
    const xfDeck2Gain = Math.min(1, Math.max(0.12, 0.55 - this.state.crossfader * 0.55));

    const chLevels = [
      audioMetrics.rms * 0.35 * this.state.channelFaders[0],
      audioMetrics.peakL * deck1Motion * this.state.channelFaders[1],
      audioMetrics.peakR * deck2Motion * this.state.channelFaders[2],
      audioMetrics.rms * 0.28 * this.state.channelFaders[3]
    ];

    for (let c = 0; c < 4; c++) {
      const lit = Math.round(Math.min(1, chLevels[c]) * 10);
      for (let i = 0; i < 10; i++) {
        this.vuChannels[c][i].emissiveIntensity = i < lit ? 2.4 : 0.06;
      }
    }

    const masterL = Math.min(1, (chLevels[1] * xfDeck1Gain + chLevels[2] * xfDeck2Gain) * 0.92 + audioMetrics.low * 0.25);
    const masterR = Math.min(1, (chLevels[1] * xfDeck1Gain + chLevels[2] * xfDeck2Gain) * 0.88 + audioMetrics.mid * 0.28);
    const litML = Math.round(masterL * 12);
    const litMR = Math.round(masterR * 12);
    for (let i = 0; i < 12; i++) {
      this.vuMasterL[i].emissiveIntensity = i < litML ? 2.5 : 0.05;
      this.vuMasterR[i].emissiveIntensity = i < litMR ? 2.5 : 0.05;
    }

    // Crisp hit-flash decay on all 16 RGB Performance Pads!
    for (let i = 0; i < 8; i++) {
      this.padCooldowns[i] = Math.max(0, this.padCooldowns[i] - dt);
      this.padCooldowns[i + 8] = Math.max(0, this.padCooldowns[i + 8] - dt);
      this.state.padEnergy[i] = Math.max(0, this.state.padEnergy[i] - dt * 4.2);
      this.state.padEnergy[i + 8] = Math.max(0, this.state.padEnergy[i + 8] - dt * 4.2);
      this.padsLeft[i].emissiveIntensity = 0.65 + audioMetrics.low * 0.45 + this.state.padEnergy[i] * 3.4;
      this.padsRight[i].emissiveIntensity = 0.65 + audioMetrics.mid * 0.45 + this.state.padEnergy[i + 8] * 3.4;
    }

    // Throttle 3.5" LCD CanvasTexture uploads to ~30Hz (visually identical, frees half the WebGL bandwidth for ML tracking!)
    this._lcdAccum = (this._lcdAccum || 0) + dt;
    if (this._lcdAccum >= 0.032) {
      this._lcdAccum = 0;
      this.leftScreen.update(audioMetrics, this.state.leftAngle, this.state.leftVel);
      this.rightScreen.update(audioMetrics, this.state.rightAngle, this.state.rightVel);
    }
  }

  triggerPad(padIndex, velocity = 1.0) {
    if (padIndex >= 0 && padIndex < 16) {
      this.state.padEnergy[padIndex] = Math.min(1.2, 0.55 + velocity * 0.65);
    }
  }

  triggerButton(name) {
    if (name in this.state.btnEnergy) {
      this.state.btnEnergy[name] = 1.0;
    }
  }

  /**
   * Virtual Hand-Proximity Pad & Button Triggering:
   * When a tracked hand dips down into the RGB Cue Pad zone (even without MIDI!),
   * flashes the exact performance pad right beneath the robot's fingertips!
   */
  checkHandProximityTriggers(leftHandPos, rightHandPos) {
    const hands = [leftHandPos, rightHandPos].filter(Boolean);
    for (const hp of hands) {
      if (hp.y > 1.045) continue;
      for (const p of this.padCoords) {
        const dist = Math.hypot(hp.x - p.x, hp.z - p.z);
        if (dist < 0.032 && this.padCooldowns[p.idx] <= 0) {
          this.triggerPad(p.idx, 1.0);
          this.padCooldowns[p.idx] = 0.24;
        }
      }
      if (Math.hypot(hp.x - 0.355, hp.z + 0.112) < 0.035) this.triggerButton('cueL');
      if (Math.hypot(hp.x + 0.145, hp.z + 0.112) < 0.035) this.triggerButton('cueR');
    }
  }
}
