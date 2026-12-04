/**
 * One-Euro Filter (Casiez et al., CHI 2012)
 * Adaptive low-pass filter that eliminates tracking jitter at low speeds
 * while preserving crisp, low-latency response during fast turntablism scratches.
 */
class LowPassFilter {
  constructor(alpha, initval = 0) {
    this.y = initval;
    this.s = initval;
    this.initialized = false;
    this.setAlpha(alpha);
  }

  setAlpha(alpha) {
    this.alpha = Math.min(1, Math.max(1e-5, alpha));
  }

  filter(value) {
    if (!this.initialized) {
      this.s = value;
      this.initialized = true;
    } else {
      this.s = this.alpha * value + (1.0 - this.alpha) * this.s;
    }
    this.y = value;
    return this.s;
  }

  filterWithAlpha(value, alpha) {
    this.setAlpha(alpha);
    return this.filter(value);
  }

  hasLastRawValue() {
    return this.initialized;
  }

  lastRawValue() {
    return this.y;
  }

  reset() {
    this.initialized = false;
  }
}

export class OneEuroFilter {
  constructor(minCutoff = 1.8, beta = 0.35, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = new LowPassFilter(1.0);
    this.dx = new LowPassFilter(1.0);
    this.lastTime = null;
  }

  alpha(cutoff, dt) {
    const tau = 1.0 / (2.0 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / Math.max(dt, 1e-4));
  }

  setParams(minCutoff, beta) {
    this.minCutoff = minCutoff;
    this.beta = beta;
  }

  filter(value, timestampSec) {
    let dt = 1 / 60;
    if (this.lastTime !== null && timestampSec > this.lastTime) {
      dt = Math.min(0.2, timestampSec - this.lastTime);
    }
    this.lastTime = timestampSec;

    const dValue = this.x.hasLastRawValue() ? (value - this.x.lastRawValue()) / dt : 0.0;
    const edValue = this.dx.filterWithAlpha(dValue, this.alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edValue);
    return this.x.filterWithAlpha(value, this.alpha(cutoff, dt));
  }

  reset() {
    this.x.reset();
    this.dx.reset();
    this.lastTime = null;
  }
}

export class OneEuroFilter3D {
  constructor(minCutoff = 1.8, beta = 0.35, dCutoff = 1.0) {
    this.fx = new OneEuroFilter(minCutoff, beta, dCutoff);
    this.fy = new OneEuroFilter(minCutoff, beta, dCutoff);
    this.fz = new OneEuroFilter(minCutoff, beta, dCutoff);
  }

  setParams(minCutoff, beta) {
    this.fx.setParams(minCutoff, beta);
    this.fy.setParams(minCutoff, beta);
    this.fz.setParams(minCutoff, beta);
  }

  filter(x, y, z, t) {
    return {
      x: this.fx.filter(x, t),
      y: this.fy.filter(y, t),
      z: this.fz.filter(z, t)
    };
  }

  reset() {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }
}
