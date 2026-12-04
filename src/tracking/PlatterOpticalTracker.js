/**
 * PlatterOpticalTracker (72-Sector Radial-Stripe Matched Filter + Real Turntable Physics!)
 * - Samples strictly inside the black vinyl annulus (clear of both the 3.5" LCD and bright silver strobe rim).
 * - Uses a 72-sector narrow radial-stripe matched filter (local angular contrast) so broad hands or rim glare
 *   on Deck 1 or Deck 2 are automatically suppressed while the sharp white cue stripe pops out cleanly.
 * - Grounded in real rotational physics (angle, angular velocity, momentum coasting, bounded torque & jump gating)
 *   so platters NEVER quantum-skip or teleport, and rotate in exact 1:1 phase lock with the 3D Rane Performer!
 */
export class PlatterOpticalTracker {
  constructor() {
    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = 640;
    this.sampleCanvas.height = 360;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });

    this.quadCalib = null;
    this.markerMode = 'white'; // 'white' | 'green' | 'magenta'
    this.ellipseY = 0.48;
    this.threshold = 175; // Adaptive contrast sensitivity (110..245)
    this.showMask = true;

    this.decks = {
      left: this._createDeckState(0.264, 0.044, 0.72, 0.78),
      right: this._createDeckState(-0.228, 0.044, 0.28, 0.78)
    };
  }

  _createDeckState(worldX, worldZ, cx, cy) {
    return {
      enabled: false,
      worldX,
      worldZ,
      defaultWorldX: worldX,
      defaultWorldZ: worldZ,
      cx,
      cy,
      radius: 0.11,
      innerRatio: 0.50,
      rawAngle: 0,
      unwrappedAngle: 0,
      vel: 0, // Physical angular velocity (rad/s)
      rpm: 0,
      confidence: 0,
      initialized: false,
      lostFrames: 0,
      lastTimeMs: 0,
      maskPts: []
    };
  }

  setQuadCalibration(quad) {
    this.quadCalib = quad;
    for (const side of ['left', 'right']) {
      const d = this.decks[side];
      d.worldX = d.defaultWorldX;
      d.worldZ = d.defaultWorldZ;
      if (quad) {
        d.enabled = true;
        d.initialized = false;
        d.vel = 0;
        d.rpm = 0;
        d.lostFrames = 0;
      }
    }
  }

  setDeckROI(side, cx, cy) {
    const d = this.decks[side];
    if (!d) return;
    // If 4-corner perspective calibration is active, NUDGE this platter's metric center inside the Homography
    // instead of wiping out the 4-corner perspective lock!
    if (this.quadCalib) {
      const worldPt = this.quadCalib.videoToDeckXZ(cx, cy);
      d.worldX = Math.max(-0.36, Math.min(0.36, worldPt.x));
      d.worldZ = Math.max(-0.14, Math.min(0.16, worldPt.z));
      d.enabled = true;
      d.initialized = false;
      d.vel = 0;
      d.rpm = 0;
      d.lostFrames = 0;
      return;
    }

    d.cx = Math.max(0.05, Math.min(0.95, cx));
    d.cy = Math.max(0.05, Math.min(0.95, cy));
    d.enabled = true;
    d.initialized = false;
    d.vel = 0;
    d.rpm = 0;
    d.lostFrames = 0;
  }

  setRadius(r) {
    this.decks.left.radius = r;
    this.decks.right.radius = r;
  }

  setEllipseY(ey) {
    this.ellipseY = Math.max(0.22, Math.min(1.0, ey));
  }

  setThreshold(th) {
    this.threshold = th;
  }

  setMarkerMode(mode) {
    this.markerMode = mode;
  }

  setShowMask(enabled) {
    this.showMask = !!enabled;
  }

  _scorePixelAdaptive(r, g, b, adaptiveWhiteFloor) {
    if (this.markerMode === 'green') {
      const excess = g - Math.max(r, b);
      const minTh = Math.max(14, (this.threshold - 110) * 0.52);
      return excess >= minTh && g > 75 ? excess / 255 : 0;
    }
    if (this.markerMode === 'magenta') {
      const excess = Math.min(r, b) - g;
      const minTh = Math.max(14, (this.threshold - 110) * 0.52);
      return excess >= minTh && r > 85 ? excess / 255 : 0;
    }
    // White cue stripe on black vinyl: must exceed this platter's adaptive dark-vinyl floor AND be neutral white
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    if (luma < adaptiveWhiteFloor) return 0;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 12 ? (maxC - minC) / maxC : 0;
    // Reject skin tones (warm/orange-red hue with moderate saturation) and colored LED reflections
    if (sat > 0.34 && r > g + 16 && r > b + 24) return 0;
    const neutrality = sat < 0.28 ? 1.0 : sat < 0.45 ? 0.55 : 0.2;
    return ((luma - adaptiveWhiteFloor + 12) / 255) * neutrality;
  }

  processVideoFrame(videoEl, nowMs = performance.now()) {
    if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) return null;
    if (!this.decks.left.enabled && !this.decks.right.enabled) return null;

    const w = this.sampleCanvas.width;
    const h = this.sampleCanvas.height;
    this.sampleCtx.drawImage(videoEl, 0, 0, w, h);

    const result = {};
    const SECTORS = 72; // 5-degree angular bins

    for (const side of ['left', 'right']) {
      const d = this.decks[side];
      if (!d.enabled) continue;

      const sectorSums = new Float32Array(SECTORS);
      const sectorRingHits = new Uint8Array(SECTORS);
      const sectorCounts = new Uint16Array(SECTORS);
      const allSamples = [];

      if (this.quadCalib) {
        // Strictly inside black vinyl band: clear of 3.5" LCD (<0.041m) AND bright silver strobe rim (>0.078m)!
        const rings = [0.046, 0.052, 0.058, 0.064, 0.070];
        let minX = w;
        let maxX = 0;
        let minY = h;
        let maxY = 0;
        const pts = [];

        for (let ai = 0; ai < SECTORS; ai++) {
          const ang = (ai / SECTORS) * Math.PI * 2;
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          for (let ri = 0; ri < rings.length; ri++) {
            const radM = rings[ri];
            const uv = this.quadCalib.deckXZToVideo(d.worldX + ca * radM, d.worldZ + sa * radM);
            const sx = Math.round(uv.x * w);
            const sy = Math.round(uv.y * h);
            if (sx < 0 || sx >= w || sy < 0 || sy >= h) continue;
            if (sx < minX) minX = sx;
            if (sx > maxX) maxX = sx;
            if (sy < minY) minY = sy;
            if (sy > maxY) maxY = sy;
            pts.push({ sx, sy, u: uv.x, v: uv.y, ai, ri });
          }
        }
        if (pts.length < 30 || maxX <= minX || maxY <= minY) continue;

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const patch = this.sampleCtx.getImageData(minX, minY, bw, bh).data;

        // Compute robust dark-vinyl baseline using the LOWER 60% of pixel luminances
        // (so a bright hand or glare covering part of Deck 2 does NOT inflate the vinyl baseline!)
        const lumas = new Float32Array(pts.length);
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          const idx = ((p.sy - minY) * bw + (p.sx - minX)) * 4;
          const r = patch[idx];
          const g = patch[idx + 1];
          const b = patch[idx + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          lumas[i] = luma;
          allSamples.push({ r, g, b, luma, u: p.u, v: p.v, ai: p.ai, ri: p.ri });
        }

        const sortedLumas = Float32Array.from(lumas).sort();
        const vinylBaseline = sortedLumas[Math.floor(sortedLumas.length * 0.45)];
        const contrastDelta = 26 + ((this.threshold - 110) / 135) * 85;
        const adaptiveFloor = Math.min(230, Math.max(78, vinylBaseline + contrastDelta));

        this._solvePhysicsStripe(d, allSamples, sectorSums, sectorRingHits, sectorCounts, adaptiveFloor, nowMs, result, side);
      } else {
        // Manual perspective ellipse mode with tight bounding-box read
        const px = d.cx * w;
        const py = d.cy * h;
        const rx = Math.max(12, d.radius * w);
        const ry = Math.max(8, rx * this.ellipseY);
        const inner2 = d.innerRatio * d.innerRatio;

        const minX = Math.max(0, Math.floor(px - rx));
        const maxX = Math.min(w - 1, Math.ceil(px + rx));
        const minY = Math.max(0, Math.floor(py - ry));
        const maxY = Math.min(h - 1, Math.ceil(py + ry));
        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        if (bw < 6 || bh < 4) continue;

        const patch = this.sampleCtx.getImageData(minX, minY, bw, bh).data;
        const lumas = [];

        for (let y = minY; y <= maxY; y += 2) {
          const ny = (y - py) / ry;
          const ny2 = ny * ny;
          for (let x = minX; x <= maxX; x += 2) {
            const nx = (x - px) / rx;
            const r2 = nx * nx + ny2;
            if (r2 < inner2 || r2 > 0.94) continue;
            const idx = ((y - minY) * bw + (x - minX)) * 4;
            const r = patch[idx];
            const g = patch[idx + 1];
            const b = patch[idx + 2];
            const luma = 0.299 * r + 0.587 * g + 0.114 * b;
            lumas.push(luma);
            let ang = Math.atan2(ny, nx);
            if (ang < 0) ang += Math.PI * 2;
            const ai = Math.floor((ang / (Math.PI * 2)) * SECTORS) % SECTORS;
            const ri = Math.min(4, Math.floor(((Math.sqrt(r2) - d.innerRatio) / (0.97 - d.innerRatio)) * 5));
            allSamples.push({ r, g, b, luma, u: x / w, v: y / h, ai, ri });
          }
        }
        if (allSamples.length < 16) continue;

        lumas.sort((a, b) => a - b);
        const vinylBaseline = lumas[Math.floor(lumas.length * 0.45)];
        const contrastDelta = 26 + ((this.threshold - 110) / 135) * 85;
        const adaptiveFloor = Math.min(230, Math.max(78, vinylBaseline + contrastDelta));

        this._solvePhysicsStripe(d, allSamples, sectorSums, sectorRingHits, sectorCounts, adaptiveFloor, nowMs, result, side);
      }
    }

    return result;
  }

  _solvePhysicsStripe(d, samples, sectorSums, sectorRingHits, sectorCounts, adaptiveFloor, nowMs, result, side) {
    const SECTORS = sectorSums.length;
    const maskPts = [];

    for (const s of samples) {
      const w = this._scorePixelAdaptive(s.r, s.g, s.b, adaptiveFloor);
      sectorCounts[s.ai]++;
      if (w > 0) {
        sectorSums[s.ai] += w;
        sectorRingHits[s.ai] |= 1 << s.ri;
        if (this.showMask && maskPts.length < 220) {
          maskPts.push(s.u, s.v);
        }
      }
    }

    d.maskPts = maskPts;

    const dtSec = d.lastTimeMs ? Math.min(0.08, Math.max(0.008, (nowMs - d.lastTimeMs) / 1000)) : 1 / 60;
    d.lastTimeMs = nowMs;

    // Step 1: Narrow Radial-Stripe Matched Filter across all 72 sectors!
    // Rewards narrow radial lines spanning multiple rings while subtracting wide flanking blobs (hands / broad glare)!
    const rawEnergy = new Float32Array(SECTORS);
    for (let i = 0; i < SECTORS; i++) {
      if (sectorCounts[i] === 0) continue;
      const meanW = sectorSums[i] / sectorCounts[i];
      // Count how many radial rings lit up (bitcount of 5 rings -> real stripe spans >=2-3 rings!)
      let bits = sectorRingHits[i];
      let ringsHit = 0;
      while (bits) {
        ringsHit += bits & 1;
        bits >>= 1;
      }
      const radialContinuity = ringsHit >= 2 ? 0.6 + ringsHit * 0.14 : 0.35;
      rawEnergy[i] = meanW * radialContinuity;
    }

    // Center-surround angular matched filter: narrow 15° stripe (+1) minus flanking ±25°..±45° surround (-0.65)
    const matched = new Float32Array(SECTORS);
    let maxMatched = 0;
    for (let i = 0; i < SECTORS; i++) {
      const center =
        rawEnergy[i] * 0.50 +
        rawEnergy[(i + 1) % SECTORS] * 0.25 +
        rawEnergy[(i + SECTORS - 1) % SECTORS] * 0.25;
      const flank =
        (rawEnergy[(i + 4) % SECTORS] +
          rawEnergy[(i + 6) % SECTORS] +
          rawEnergy[(i + 8) % SECTORS] +
          rawEnergy[(i + SECTORS - 4) % SECTORS] +
          rawEnergy[(i + SECTORS - 6) % SECTORS] +
          rawEnergy[(i + SECTORS - 8) % SECTORS]) /
        6;
      const score = Math.max(0, center - flank * 0.72);
      matched[i] = score;
      if (score > maxMatched) maxMatched = score;
    }

    // Step 2: Physics-Grounded Prediction & Reachability Gate!
    // Predict where the stripe MUST be right now from its real angular momentum!
    const predAngle = d.unwrappedAngle + d.vel * dtSec;
    const isLocked = d.initialized && d.lostFrames < 22;

    // Max physically reachable delta in one frame (prevents impossible "quantum" skips!)
    const maxJumpRad = Math.min(2.15, Math.max(0.95, Math.abs(d.vel) * dtSec * 2.4 + 0.65));
    const gateSigma = Math.max(0.42, Math.abs(d.vel) * dtSec * 1.4 + 0.32);

    let bestSector = -1;
    let bestWeighted = 0;
    let bestRawScore = 0;

    if (maxMatched > 0.025) {
      for (let i = 0; i < SECTORS; i++) {
        const s = matched[i];
        if (s < 0.025) continue;
        const sectorAngle = (i / SECTORS) * Math.PI * 2;
        let weight = s;

        if (isLocked) {
          let diff = sectorAngle - predAngle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const absDiff = Math.abs(diff);
          if (absDiff > maxJumpRad) continue; // Reject physically impossible teleport!
          // Gaussian physics prior favoring the stripe closest to predicted momentum position
          const prior = 0.25 + 0.75 * Math.exp(-(absDiff * absDiff) / (2 * gateSigma * gateSigma));
          weight *= prior;
        }

        if (weight > bestWeighted) {
          bestWeighted = weight;
          bestRawScore = s;
          bestSector = i;
        }
      }
    }

    // Step 3: Sub-sector parabolic interpolation + Critically-Damped Torque Integration!
    if (bestSector >= 0) {
      const prev = matched[(bestSector + SECTORS - 1) % SECTORS];
      const curr = matched[bestSector];
      const next = matched[(bestSector + 1) % SECTORS];
      const denom = prev - 2 * curr + next;
      const frac = Math.abs(denom) > 1e-6 ? Math.max(-0.5, Math.min(0.5, (0.5 * (prev - next)) / denom)) : 0;
      const detectedAngle = (((bestSector + frac) / SECTORS) * Math.PI * 2) % (Math.PI * 2);

      if (!d.initialized) {
        d.unwrappedAngle = detectedAngle;
        d.rawAngle = detectedAngle;
        d.vel = 0;
        d.rpm = 0;
        d.initialized = true;
        d.lostFrames = 0;
        d.confidence = Math.min(1, bestRawScore * 4.5);
      } else {
        let err = detectedAngle - d.unwrappedAngle;
        while (err > Math.PI) err -= Math.PI * 2;
        while (err < -Math.PI) err += Math.PI * 2;

        // Critically-damped physical motor/hand torque: fast enough for crisp scratches, impossible to teleport!
        const kp = 22.0; // Position stiffness -> tracks fast scratches within ~45ms
        const kd = 8.5; // Velocity damping -> zero ringing
        let accel = kp * err - kd * (d.vel - err / Math.max(dtSec, 0.016)) * 0.25;
        // Blend direct angular velocity toward target while bounding physical torque
        const targetVel = Math.max(-34, Math.min(34, err / Math.max(dtSec, 0.016)));
        const velErr = targetVel - d.vel;
        const maxAccel = 260.0; // rad/s^2 (can reverse a 33 RPM platter in ~25ms, rejects single-frame glitches!)
        accel = Math.max(-maxAccel, Math.min(maxAccel, velErr * 18.0 + err * 28.0));

        d.vel = Math.max(-34, Math.min(34, d.vel + accel * dtSec));
        d.unwrappedAngle += d.vel * dtSec;

        // Gentle phase pull so steady-state error stays < 1°
        let postErr = detectedAngle - d.unwrappedAngle;
        while (postErr > Math.PI) postErr -= Math.PI * 2;
        while (postErr < -Math.PI) postErr += Math.PI * 2;
        d.unwrappedAngle += postErr * 0.28;

        d.rawAngle = ((d.unwrappedAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        d.rpm = d.rpm * 0.55 + (d.vel * (60 / (Math.PI * 2))) * 0.45;
        d.lostFrames = 0;
        d.confidence = Math.min(1, d.confidence * 0.5 + bestRawScore * 2.5);
      }
      result[side] = d.unwrappedAngle;
    } else if (d.initialized) {
      // Hand occlusion / dropped frame: coast smoothly on real angular momentum with natural friction!
      d.lostFrames++;
      const drag = Math.exp(-dtSec * 2.2);
      d.vel *= drag;
      d.unwrappedAngle += d.vel * dtSec;
      d.rawAngle = ((d.unwrappedAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      d.rpm = d.rpm * 0.7 + (d.vel * (60 / (Math.PI * 2))) * 0.3;
      d.confidence *= 0.88;
      result[side] = d.unwrappedAngle;
    } else {
      d.confidence *= 0.85;
      d.rpm *= 0.85;
    }
  }

  /**
   * Renders bold, high-visibility physics-locked rotating spoke lines directly over both real platters
   * (1:1 synchronized with the 3D Rane Performer platters!).
   */
  drawOverlay(ctx, width, height) {
    const configs = [
      { side: 'left', label: 'DECK 1', color: '#f59e0b' },
      { side: 'right', label: 'DECK 2', color: '#38bdf8' }
    ];

    for (const cfg of configs) {
      const d = this.decks[cfg.side];
      if (!d.enabled) continue;

      ctx.save();
      ctx.lineCap = 'round';

      if (this.showMask && d.maskPts.length) {
        ctx.fillStyle = 'rgba(34, 197, 94, 0.92)';
        for (let i = 0; i < d.maskPts.length; i += 2) {
          ctx.fillRect(d.maskPts[i] * width - 1.8, d.maskPts[i + 1] * height - 1.8, 3.6, 3.6);
        }
      }

      if (this.quadCalib) {
        const drawProjectedRing = (radM, strokeStyle, lineWidth, dashed = false) => {
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lineWidth;
          if (dashed) ctx.setLineDash([4, 4]);
          ctx.beginPath();
          for (let i = 0; i <= 36; i++) {
            const a = (i / 36) * Math.PI * 2;
            const uv = this.quadCalib.deckXZToVideo(d.worldX + Math.cos(a) * radM, d.worldZ + Math.sin(a) * radM);
            if (i === 0) ctx.moveTo(uv.x * width, uv.y * height);
            else ctx.lineTo(uv.x * width, uv.y * height);
          }
          ctx.closePath();
          ctx.stroke();
          if (dashed) ctx.setLineDash([]);
        };

        drawProjectedRing(0.074, cfg.color, 2.2, false);
        drawProjectedRing(0.043, 'rgba(255,255,255,0.55)', 1.2, true);

        const pCenter = this.quadCalib.deckXZToVideo(d.worldX, d.worldZ);
        ctx.fillStyle = cfg.color;
        ctx.beginPath();
        ctx.arc(pCenter.x * width, pCenter.y * height, 3.5, 0, Math.PI * 2);
        ctx.fill();

        if (d.initialized) {
          const pTip = this.quadCalib.deckXZToVideo(
            d.worldX + Math.cos(d.rawAngle) * 0.086,
            d.worldZ + Math.sin(d.rawAngle) * 0.086
          );
          ctx.strokeStyle = d.lostFrames > 3 ? 'rgba(255,255,255,0.45)' : cfg.color;
          ctx.lineWidth = 5.5;
          ctx.beginPath();
          ctx.moveTo(pCenter.x * width, pCenter.y * height);
          ctx.lineTo(pTip.x * width, pTip.y * height);
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(pCenter.x * width, pCenter.y * height);
          ctx.lineTo(pTip.x * width, pTip.y * height);
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(pTip.x * width, pTip.y * height, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }

        const cUV = this.quadCalib.deckXZToVideo(d.worldX, d.worldZ + 0.115);
        const rpmTxt = !d.initialized
          ? 'NO LOCK'
          : d.lostFrames > 4
          ? 'COAST'
          : Math.abs(d.rpm) < 2
          ? 'HOLD'
          : `${d.rpm < 0 ? 'REV ' : '+'}${Math.round(d.rpm)} RPM`;
        ctx.fillStyle = 'rgba(10, 12, 16, 0.88)';
        ctx.fillRect(cUV.x * width - 46, cUV.y * height, 92, 16);
        ctx.fillStyle = d.rpm < -3 ? '#ef4444' : cfg.color;
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${cfg.label} ${rpmTxt}`, cUV.x * width, cUV.y * height + 11);
      } else {
        const x = d.cx * width;
        const y = d.cy * height;
        const rx = d.radius * width;
        const ry = rx * this.ellipseY;
        const rInX = rx * d.innerRatio;
        const rInY = ry * d.innerRatio;

        ctx.strokeStyle = cfg.color;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.ellipse(x, y, rInX, rInY, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = cfg.color;
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, Math.PI * 2);
        ctx.fill();

        if (d.initialized) {
          const tx = x + Math.cos(d.rawAngle) * rx * 1.08;
          const ty = y + Math.sin(d.rawAngle) * ry * 1.08;
          ctx.strokeStyle = cfg.color;
          ctx.lineWidth = 5.5;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(tx, ty, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }

        const rpmTxt = !d.initialized
          ? 'NO LOCK'
          : d.lostFrames > 4
          ? 'COAST'
          : Math.abs(d.rpm) < 2
          ? 'HOLD'
          : `${d.rpm < 0 ? 'REV ' : '+'}${Math.round(d.rpm)} RPM`;
        ctx.fillStyle = 'rgba(10, 12, 16, 0.88)';
        ctx.fillRect(x - 46, y + ry + 4, 92, 16);
        ctx.fillStyle = d.rpm < -3 ? '#ef4444' : cfg.color;
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${cfg.label} ${rpmTxt}`, x, y + ry + 15);
      }

      ctx.restore();
    }
  }
}
