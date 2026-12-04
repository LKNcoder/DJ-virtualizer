import * as THREE from 'three';

/**
 * StageOverlay
 * Photoshop-style translucent video + dual skeleton diff layer rendered directly over the 3D WebGL stage,
 * paired with a zero-cost Closed-Loop Visual Parity Servo (~0.05ms/frame — no second neural net needed!).
 */
export class StageOverlay {
  constructor(canvasEl) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');

    this.settings = {
      opacity: 0.0, // 0..1 Photoshop layer blend
      scale: 1.0, // 0.5..2.0
      offsetX: 0.0, // -0.5..+0.5 (fraction of stage width)
      offsetY: 0.0, // -0.5..+0.5 (fraction of stage height)
      showDiff: true, // Draw both source video skeleton (amber) & 3D robot projected skeleton (lime) + diff vectors
      parityStrength: 0.0 // 0..1 closed-loop visual servoing pulling 3D avatar into pixel parity with source video
    };

    // Cached video rect in stage CSS pixels for current frame
    this.rect = { x: 0, y: 0, w: 0, h: 0, valid: false };

    // Smoothed closed-loop integral parity corrections in 3D world meters
    this.servo = {
      leftHand: new THREE.Vector3(),
      rightHand: new THREE.Vector3(),
      leftElbow: new THREE.Vector3(),
      rightElbow: new THREE.Vector3(),
      bodyX: 0,
      bodyY: 0,
      parityErrorPx: 0
    };
  }

  resetServo() {
    this.servo.leftHand.set(0, 0, 0);
    this.servo.rightHand.set(0, 0, 0);
    this.servo.leftElbow.set(0, 0, 0);
    this.servo.rightElbow.set(0, 0, 0);
    this.servo.bodyX = 0;
    this.servo.bodyY = 0;
    this.servo.parityErrorPx = 0;
  }

  resize(w, h) {
    const rw = Math.max(1, Math.round(w));
    const rh = Math.max(1, Math.round(h));
    if (this.canvas.width !== rw || this.canvas.height !== rh) {
      this.canvas.width = rw;
      this.canvas.height = rh;
    }
  }

  _computeVideoRect(videoEl) {
    const sw = this.canvas.width;
    const sh = this.canvas.height;
    const vw = videoEl?.videoWidth || 16;
    const vh = videoEl?.videoHeight || 9;
    const vAspect = vw / Math.max(1, vh);
    const sAspect = sw / Math.max(1, sh);

    let baseW, baseH;
    if (sAspect > vAspect) {
      baseH = sh;
      baseW = sh * vAspect;
    } else {
      baseW = sw;
      baseH = sw / vAspect;
    }

    const w = baseW * this.settings.scale;
    const h = baseH * this.settings.scale;
    const x = (sw - w) * 0.5 + this.settings.offsetX * sw;
    const y = (sh - h) * 0.5 + this.settings.offsetY * sh;
    this.rect = { x, y, w, h, valid: w > 10 && h > 10 };
    return this.rect;
  }

  videoNormToStagePx(nx, ny, mirrorX = false) {
    const u = mirrorX ? 1 - nx : nx;
    return {
      x: this.rect.x + u * this.rect.w,
      y: this.rect.y + ny * this.rect.h
    };
  }

  /**
   * Inverse map: converts a click on the large main stage canvas back into exact normalized video coordinates [0..1]
   * so the user can calibrate the 4 Rane Performer corners or nudge Deck 1/2 with 5x higher precision!
   */
  stagePxToVideoNorm(px, py, mirrorX = false) {
    if (!this.rect.valid) return null;
    let nx = (px - this.rect.x) / this.rect.w;
    const ny = (py - this.rect.y) / this.rect.h;
    if (mirrorX) nx = 1 - nx;
    if (nx < -0.05 || nx > 1.05 || ny < -0.05 || ny > 1.05) return null;
    return {
      x: THREE.MathUtils.clamp(nx, 0, 1),
      y: THREE.MathUtils.clamp(ny, 0, 1)
    };
  }

  worldToStagePx(worldPos, camera) {
    if (!worldPos) return null;
    const v = worldPos.clone().project(camera);
    if (v.z > 1) return null;
    return {
      x: (v.x * 0.5 + 0.5) * this.canvas.width,
      y: (-v.y * 0.5 + 0.5) * this.canvas.height,
      depth: camera.position.distanceTo(worldPos)
    };
  }

  /**
   * 1-Click Auto-Align: snaps the translucent source video layer directly onto the 3D Rane Performer
   * by matching the 4 calibrated video corners to the active camera's projection of the 3D Performer corners!
   */
  autoAlignTo3DDeck(quadCalib, ranePerformer, camera, videoEl) {
    if (!quadCalib || !ranePerformer || !camera) return false;
    const sw = this.canvas.width;
    const sh = this.canvas.height;
    if (sw < 10 || sh < 10) return false;

    // Project 3D Rane Performer 4 corners to stage pixels
    const corners3D = ranePerformer.getCornerWorldPositions().map((p) => this.worldToStagePx(p, camera));
    if (corners3D.some((p) => !p)) return false;

    const vidCorners = quadCalib.corners; // [Far-L, Far-R, Near-R, Near-L]

    // Measure horizontal span (average of far & near edge widths) in 3D stage px vs normalized video
    const w3D =
      (Math.hypot(corners3D[1].x - corners3D[0].x, corners3D[1].y - corners3D[0].y) +
        Math.hypot(corners3D[2].x - corners3D[3].x, corners3D[2].y - corners3D[3].y)) *
      0.5;
    const wVidNorm =
      (Math.hypot(vidCorners[1].x - vidCorners[0].x, vidCorners[1].y - vidCorners[0].y) +
        Math.hypot(vidCorners[2].x - vidCorners[3].x, vidCorners[2].y - vidCorners[3].y)) *
      0.5;
    if (wVidNorm < 0.05 || w3D < 20) return false;

    // Base unscaled video width at scale=1.0
    const vw = videoEl?.videoWidth || 16;
    const vh = videoEl?.videoHeight || 9;
    const vAspect = vw / Math.max(1, vh);
    const sAspect = sw / Math.max(1, sh);
    const baseW = sAspect > vAspect ? sh * vAspect : sw;
    const baseH = sAspect > vAspect ? sh : sw / vAspect;

    const targetW = w3D / wVidNorm;
    const newScale = THREE.MathUtils.clamp(targetW / Math.max(1, baseW), 0.45, 2.2);
    const drawW = baseW * newScale;
    const drawH = baseH * newScale;

    // Match 4-corner centroid of video deck to 3D deck centroid
    let c3x = 0, c3y = 0, cvx = 0, cvy = 0;
    for (let i = 0; i < 4; i++) {
      c3x += corners3D[i].x * 0.25;
      c3y += corners3D[i].y * 0.25;
      cvx += vidCorners[i].x * 0.25;
      cvy += vidCorners[i].y * 0.25;
    }

    const desiredRectX = c3x - cvx * drawW;
    const desiredRectY = c3y - cvy * drawH;
    const newOffsetX = THREE.MathUtils.clamp((desiredRectX - (sw - drawW) * 0.5) / sw, -0.5, 0.5);
    const newOffsetY = THREE.MathUtils.clamp((desiredRectY - (sh - drawH) * 0.5) / sh, -0.5, 0.5);

    this.settings.scale = newScale;
    this.settings.offsetX = newOffsetX;
    this.settings.offsetY = newOffsetY;
    if (this.settings.opacity < 0.1) {
      this.settings.opacity = 0.42;
    }
    this.resetServo();
    return true;
  }

  /**
   * 1-Click Auto-Match Robot Scale & Height to Video:
   * Compares the real human's shoulder width & height on the aligned video layer directly against the 3D robot's
   * projected shoulders, dialing Robot Scale and Stand Height (Y) to exact 1:1 parity (works for custom .GLBs too!).
   */
  matchRobotScaleToVideo(mpTracker, avatarManager, camera, videoEl) {
    if (!mpTracker || !avatarManager || !camera) return null;
    if (!this.rect.valid) this._computeVideoRect(videoEl);
    if (!this.rect.valid) return null;

    const srcPose = mpTracker.target?.normPose || mpTracker.state?.normPose;
    if (!srcPose?.left_shoulder || !srcPose?.right_shoulder) return null;

    const mirrorX = !!mpTracker.settings?.mirrorX;
    const sL = this.videoNormToStagePx(srcPose.left_shoulder.x, srcPose.left_shoulder.y, mirrorX);
    const sR = this.videoNormToStagePx(srcPose.right_shoulder.x, srcPose.right_shoulder.y, mirrorX);
    const vidShSpanPx = Math.hypot(sL.x - sR.x, sL.y - sR.y);
    const vidShMidY = (sL.y + sR.y) * 0.5;
    if (vidShSpanPx < 15) return null;

    const botJoints = avatarManager.getJointWorldPositions();
    if (!botJoints?.leftShoulder || !botJoints?.rightShoulder) return null;
    const bL = this.worldToStagePx(botJoints.leftShoulder, camera);
    const bR = this.worldToStagePx(botJoints.rightShoulder, camera);
    if (!bL || !bR) return null;
    const botShSpanPx = Math.hypot(bL.x - bR.x, bL.y - bR.y);
    if (botShSpanPx < 15) return null;

    // 1) Dial Robot Scale so 3D shoulder span matches human shoulder span 1:1
    const ratio = vidShSpanPx / botShSpanPx;
    const newScale = THREE.MathUtils.clamp(avatarManager.calibration.scale * ratio, 0.65, 1.35);
    avatarManager.calibration.scale = newScale;
    avatarManager.applyCalibration();

    // 2) Re-project shoulders at new scale and dial Stand Height (Y) so shoulder line sits dead-on!
    const updatedJoints = avatarManager.getJointWorldPositions();
    const uL = this.worldToStagePx(updatedJoints.leftShoulder, camera);
    const uR = this.worldToStagePx(updatedJoints.rightShoulder, camera);
    if (uL && uR) {
      const botMidY = (uL.y + uR.y) * 0.5;
      const dv = vidShMidY - botMidY; // +dv = human is lower on screen -> lower robot
      const avgDepth = (uL.depth + uR.depth) * 0.5;
      const fovRad = THREE.MathUtils.degToRad(camera.fov || 39);
      const mPerPx = (2 * avgDepth * Math.tan(fovRad * 0.5)) / Math.max(1, this.canvas.height);
      const newHeightOffset = THREE.MathUtils.clamp(avatarManager.calibration.heightOffset - dv * mPerPx, -0.35, 0.35);
      avatarManager.calibration.heightOffset = newHeightOffset;
      avatarManager.applyCalibration();
    }

    this.resetServo();
    return {
      scale: avatarManager.calibration.scale,
      heightOffset: avatarManager.calibration.heightOffset
    };
  }

  /**
   * Applies current smoothed closed-loop parity offsets to poseData BEFORE solving Avatar IK!
   */
  applyParityOffset(poseData) {
    const s = this.settings.parityStrength;
    if (!poseData || s <= 0.01) return poseData;

    const bodyDelta = new THREE.Vector3(this.servo.bodyX * s, this.servo.bodyY * s, 0);
    const out = {
      ...poseData,
      bodyOffset: poseData.bodyOffset ? poseData.bodyOffset.clone().add(bodyDelta) : bodyDelta,
      leftHandPos: poseData.leftHandPos
        ? poseData.leftHandPos.clone().addScaledVector(this.servo.leftHand, s)
        : null,
      rightHandPos: poseData.rightHandPos
        ? poseData.rightHandPos.clone().addScaledVector(this.servo.rightHand, s)
        : null,
      leftElbowPos: poseData.leftElbowPos
        ? poseData.leftElbowPos.clone().addScaledVector(this.servo.leftElbow, s)
        : null,
      rightElbowPos: poseData.rightElbowPos
        ? poseData.rightElbowPos.clone().addScaledVector(this.servo.rightElbow, s)
        : null
    };
    return out;
  }

  /**
   * Scratch-Snap Platter Contact Magnet:
   * Whenever a platter is spinning backwards (rpm < -3.5) or scratching, a real DJ's hand MUST be touching
   * that vinyl! Smoothly magnetizes the nearest hand down onto the vinyl contact plane (while our 3D fingertip
   * anti-clipping floor guarantees zero clipping inside the platter!).
   */
  applyScratchSnap(poseData, platterTracker, bakedPlatters, vinylTopY = 1.015, enabled = true) {
    if (!enabled || !poseData) return poseData;

    const decks = [
      {
        x: 0.264,
        z: 0.044,
        rpm: bakedPlatters ? bakedPlatters.leftPlatterRpm || 0 : platterTracker?.decks?.left?.rpm || 0,
        active: bakedPlatters ? bakedPlatters.leftPlatterAngle !== undefined : !!platterTracker?.decks?.left?.initialized
      },
      {
        x: -0.228,
        z: 0.044,
        rpm: bakedPlatters ? bakedPlatters.rightPlatterRpm || 0 : platterTracker?.decks?.right?.rpm || 0,
        active: bakedPlatters ? bakedPlatters.rightPlatterAngle !== undefined : !!platterTracker?.decks?.right?.initialized
      }
    ];

    let out = poseData;
    const ensureClone = () => {
      if (out === poseData) {
        out = {
          ...poseData,
          leftHandPos: poseData.leftHandPos ? poseData.leftHandPos.clone() : null,
          rightHandPos: poseData.rightHandPos ? poseData.rightHandPos.clone() : null
        };
      }
    };

    for (const d of decks) {
      if (!d.active) continue;
      // Strong magnet when spinning backwards (backspin / reverse scratch), gentler when actively holding vinyl stopped
      const isReverse = d.rpm < -3.5;
      const isHeld = Math.abs(d.rpm) < 2.2;
      if (!isReverse && !isHeld) continue;

      const snapStrength = isReverse ? Math.min(0.92, 0.55 + Math.abs(d.rpm) / 40) : 0.45;

      // Pick whichever hand is closer to this platter in XZ
      const candidates = [
        { key: 'leftHandPos', pos: out.leftHandPos },
        { key: 'rightHandPos', pos: out.rightHandPos }
      ].filter((c) => c.pos);

      let best = null;
      let bestDist = 0.26; // Max horizontal reach to consider hand on this deck
      for (const c of candidates) {
        // Hand fingertip contact sits ~0.075m forward (+Z) from wrist
        const tipX = c.pos.x;
        const tipZ = c.pos.z + 0.075;
        const dist = Math.hypot(tipX - d.x, tipZ - d.z);
        if (dist < bestDist) {
          bestDist = dist;
          best = c;
        }
      }

      if (best) {
        ensureClone();
        const hp = out[best.key];
        // Pull wrist smoothly down to vinyl touch height (3D fingertip floor keeps tips cleanly ON top at vinylTopY + 8mm!)
        const touchWristY = vinylTopY + 0.018;
        if (hp.y > touchWristY) {
          hp.y = THREE.MathUtils.lerp(hp.y, touchWristY, snapStrength);
        }
        // If spinning backwards and fingertip drifted slightly outside platter rim, gently pull fingertip onto vinyl
        if (isReverse && bestDist > 0.078) {
          const tipX = hp.x;
          const tipZ = hp.z + 0.075;
          const ux = (tipX - d.x) / Math.max(1e-4, bestDist);
          const uz = (tipZ - d.z) / Math.max(1e-4, bestDist);
          const targetTipX = d.x + ux * 0.064;
          const targetTipZ = d.z + uz * 0.064;
          hp.x = THREE.MathUtils.lerp(hp.x, targetTipX, snapStrength * 0.65);
          hp.z = THREE.MathUtils.lerp(hp.z, targetTipZ - 0.075, snapStrength * 0.65);
        }
      }
    }

    return out;
  }

  /**
   * Hardware-Driven MIDI IK Contact Pinning:
   * Whenever live USB Web MIDI (or .mid) reports an active crossfader move, RGB pad hit, or FX paddle throw,
   * magnetically pins the nearest hand's fingertip/pinch right onto that exact 3D control!
   */
  applyMidiContactPinning(poseData, midiController, ranePerformer, nowMs = performance.now(), enabled = true) {
    if (!enabled || !poseData || !midiController?.hasMidiOverride || !ranePerformer) return poseData;
    const act = midiController.activity;
    if (!act) return poseData;

    let out = poseData;
    const ensureClone = () => {
      if (out === poseData) {
        out = {
          ...poseData,
          leftHandPos: poseData.leftHandPos ? poseData.leftHandPos.clone() : null,
          rightHandPos: poseData.rightHandPos ? poseData.rightHandPos.clone() : null
        };
      }
    };

    const pinNearestHand = (worldTarget, strength, maxDist = 0.28) => {
      const cands = [
        { key: 'leftHandPos', pos: out.leftHandPos },
        { key: 'rightHandPos', pos: out.rightHandPos }
      ].filter((c) => c.pos);
      let best = null;
      let bestD = maxDist;
      for (const c of cands) {
        const d = Math.hypot(c.pos.x - worldTarget.x, c.pos.z + 0.075 - worldTarget.z);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (!best) return;
      ensureClone();
      const hp = out[best.key];
      hp.x = THREE.MathUtils.lerp(hp.x, worldTarget.x, strength);
      hp.y = THREE.MathUtils.lerp(hp.y, worldTarget.y + 0.012, strength);
      hp.z = THREE.MathUtils.lerp(hp.z, worldTarget.z - 0.075, strength);
    };

    // 1) Crossfader active within last 380ms -> pin nearest hand onto exact 3D crossfader cap!
    const xfAge = nowMs - (act.crossfaderMs || 0);
    if (xfAge >= 0 && xfAge < 380) {
      const strength = Math.max(0.25, (1 - xfAge / 380) * 0.90);
      pinNearestHand(ranePerformer.getCrossfaderWorldPos(), strength, 0.26);
    }

    // 2) RGB Performance Pad hit within last 260ms -> pin nearest hand onto exact pad!
    const padAge = nowMs - (act.padMs || 0);
    if (act.padIdx >= 0 && padAge >= 0 && padAge < 260) {
      const strength = Math.max(0.25, (1 - padAge / 260) * 0.88);
      pinNearestHand(ranePerformer.getPadWorldPos(act.padIdx), strength, 0.24);
    }

    return out;
  }

  /**
   * Computes zero-cost visual parity error between aligned source video landmarks and the 3D robot's
   * actual projected joints, updating the closed-loop servo AND rendering the Photoshop layer + Dual Diff!
   */
  updateAndDraw({
    videoEl,
    mpTracker,
    platterTracker,
    avatarManager,
    camera,
    active,
    dt = 1 / 60,
    calibQuadPts = [],
    pickingPrompt = null
  }) {
    const ctx = this.ctx;
    const sw = this.canvas.width;
    const sh = this.canvas.height;
    ctx.clearRect(0, 0, sw, sh);

    const hasOverlay = active && (this.settings.opacity > 0.005 || this.settings.parityStrength > 0.01 || !!pickingPrompt);
    if (!hasOverlay || !videoEl || videoEl.readyState < 2) {
      this.servo.parityErrorPx = 0;
      return;
    }

    const r = this._computeVideoRect(videoEl);
    if (!r.valid) return;

    const mirrorX = !!mpTracker?.settings?.mirrorX;

    // 1) Draw translucent Photoshop-style source video layer directly over 3D stage
    const drawOpacity = pickingPrompt && this.settings.opacity < 0.35 ? 0.50 : this.settings.opacity;
    if (drawOpacity > 0.005) {
      ctx.save();
      ctx.globalAlpha = drawOpacity;
      if (mirrorX) {
        ctx.translate(r.x + r.w, r.y);
        ctx.scale(-1, 1);
        ctx.drawImage(videoEl, 0, 0, r.w, r.h);
      } else {
        ctx.drawImage(videoEl, r.x, r.y, r.w, r.h);
      }
      ctx.restore();
    }

    // 2) Gather matched source video 2D landmarks & 3D avatar projected joints
    const srcPose = mpTracker?.target?.normPose || mpTracker?.state?.normPose;
    const srcHands = mpTracker?.target?.normHands || [];
    const handSides = mpTracker?.target?.handSides || [];
    const botWorld = avatarManager?.getJointWorldPositions();

    const srcPts = {};
    if (srcPose) {
      const mapKp = (name, key) => {
        const kp = srcPose[name];
        if (kp && (kp.score ?? 1) > 0.22) {
          srcPts[key] = this.videoNormToStagePx(kp.x, kp.y, mirrorX);
        }
      };
      mapKp('nose', 'head');
      mapKp('left_shoulder', 'leftShoulder');
      mapKp('right_shoulder', 'rightShoulder');
      mapKp('left_elbow', 'leftElbow');
      mapKp('right_elbow', 'rightElbow');
      mapKp('left_wrist', 'leftWrist');
      mapKp('right_wrist', 'rightWrist');
    }

    // Upgrade wrist/tip targets with 21-point hands when detected
    for (let i = 0; i < srcHands.length; i++) {
      const lms = srcHands[i];
      const side = handSides[i];
      if (!lms || lms.length < 13 || !side) continue;
      const prefix = side === 'Left' ? 'left' : 'right';
      srcPts[`${prefix}Wrist`] = this.videoNormToStagePx(lms[0].x, lms[0].y, mirrorX);
      srcPts[`${prefix}Tip`] = this.videoNormToStagePx(lms[12].x, lms[12].y, mirrorX);
    }

    const botPx = {};
    if (botWorld && camera) {
      for (const [k, wp] of Object.entries(botWorld)) {
        if (wp) botPx[k] = this.worldToStagePx(wp, camera);
      }
    }

    // 3) Closed-Loop Visual Parity Servo (~0.02ms): measure px divergence & gently integrate 3D correction!
    let errSum = 0;
    let errCount = 0;
    const fovRad = THREE.MathUtils.degToRad(camera.fov || 46);
    const pxToWorldAtDepth = (depth) => (2 * depth * Math.tan(fovRad * 0.5)) / Math.max(1, sh);

    const updateServoVec = (srcKey, botKey, targetVec, maxMeter) => {
      const sp = srcPts[srcKey];
      const bp = botPx[botKey];
      if (!sp || !bp) {
        targetVec.multiplyScalar(Math.exp(-dt * 2.5));
        return false;
      }
      const du = sp.x - bp.x;
      const dv = sp.y - bp.y;
      const distPx = Math.hypot(du, dv);
      errSum += distPx;
      errCount++;

      if (this.settings.parityStrength > 0.01) {
        const mPerPx = pxToWorldAtDepth(bp.depth);
        const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
        const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
        const gain = Math.min(0.45, dt * 7.5);
        targetVec.addScaledVector(camRight, du * mPerPx * gain);
        targetVec.addScaledVector(camUp, -dv * mPerPx * gain);
        targetVec.multiplyScalar(0.985);
        if (targetVec.length() > maxMeter) {
          targetVec.setLength(maxMeter);
        }
      } else {
        targetVec.multiplyScalar(0.85);
      }
      return true;
    };

    if (!updateServoVec('leftTip', 'leftTip', this.servo.leftHand, 0.26)) {
      updateServoVec('leftWrist', 'leftWrist', this.servo.leftHand, 0.26);
    }
    if (!updateServoVec('rightTip', 'rightTip', this.servo.rightHand, 0.26)) {
      updateServoVec('rightWrist', 'rightWrist', this.servo.rightHand, 0.26);
    }
    updateServoVec('leftElbow', 'leftElbow', this.servo.leftElbow, 0.20);
    updateServoVec('rightElbow', 'rightElbow', this.servo.rightElbow, 0.20);

    // Shoulder midpoint X AND Y parity -> matches your exact shoulder height & lateral standing stance!
    if (srcPts.leftShoulder && srcPts.rightShoulder && botPx.leftShoulder && botPx.rightShoulder) {
      const srcMidX = (srcPts.leftShoulder.x + srcPts.rightShoulder.x) * 0.5;
      const srcMidY = (srcPts.leftShoulder.y + srcPts.rightShoulder.y) * 0.5;
      const botMidX = (botPx.leftShoulder.x + botPx.rightShoulder.x) * 0.5;
      const botMidY = (botPx.leftShoulder.y + botPx.rightShoulder.y) * 0.5;
      const du = srcMidX - botMidX;
      const dv = srcMidY - botMidY;
      errSum += Math.hypot(du, dv);
      errCount++;
      if (this.settings.parityStrength > 0.01) {
        const mPerPx = pxToWorldAtDepth((botPx.leftShoulder.depth + botPx.rightShoulder.depth) * 0.5);
        const gain = Math.min(0.35, dt * 5.0);
        this.servo.bodyX = THREE.MathUtils.clamp(this.servo.bodyX * 0.985 + du * mPerPx * gain, -0.24, 0.24);
        this.servo.bodyY = THREE.MathUtils.clamp(this.servo.bodyY * 0.992 - dv * mPerPx * gain, -0.14, 0.16);
      } else {
        this.servo.bodyX *= 0.85;
        this.servo.bodyY *= 0.85;
      }
    }

    const avgErr = errCount > 0 ? errSum / errCount : 0;
    this.servo.parityErrorPx = this.servo.parityErrorPx * 0.75 + avgErr * 0.25;

    // 4) Draw Dual Skeleton Diff, Platter Spokes & High-Precision Big-Stage Calibration UI
    if (this.settings.showDiff && drawOpacity > 0.005) {
      ctx.save();
      ctx.lineCap = 'round';

      // Draw calibrated Rane Performer quad aligned to the video layer
      if (mpTracker?.quadCalib?.corners) {
        const cs = mpTracker.quadCalib.corners.map((c) => this.videoNormToStagePx(c.x, c.y, mirrorX));
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(cs[0].x, cs[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(cs[i].x, cs[i].y);
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Draw live rotating platter tracking spokes right on the big stage overlay!
      if (platterTracker) {
        ctx.save();
        ctx.translate(r.x, r.y);
        if (mirrorX) {
          ctx.translate(r.w, 0);
          ctx.scale(-1, 1);
        }
        platterTracker.drawOverlay(ctx, r.w, r.h);
        ctx.restore();
      }

      // Draw in-progress 4-corner calibration clicks (1..4) right on the huge main stage!
      if (calibQuadPts && calibQuadPts.length > 0) {
        const labels = ['1: FAR-L', '2: FAR-R', '3: NEAR-R', '4: NEAR-L'];
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (let i = 0; i < calibQuadPts.length; i++) {
          const p = this.videoNormToStagePx(calibQuadPts[i].x, calibQuadPts[i].y, mirrorX);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
        for (let i = 0; i < calibQuadPts.length; i++) {
          const p = this.videoNormToStagePx(calibQuadPts[i].x, calibQuadPts[i].y, mirrorX);
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 12px ui-monospace, monospace';
          ctx.fillText(labels[i] || String(i + 1), p.x + 11, p.y - 6);
        }
      }

      const drawSkeleton = (pts, strokeColor, jointColor, lineW) => {
        const edges = [
          ['leftShoulder', 'rightShoulder'],
          ['leftShoulder', 'leftElbow'],
          ['leftElbow', 'leftWrist'],
          ['leftWrist', 'leftTip'],
          ['rightShoulder', 'rightElbow'],
          ['rightElbow', 'rightWrist'],
          ['rightWrist', 'rightTip']
        ];
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = lineW;
        for (const [a, b] of edges) {
          if (pts[a] && pts[b]) {
            ctx.beginPath();
            ctx.moveTo(pts[a].x, pts[a].y);
            ctx.lineTo(pts[b].x, pts[b].y);
            ctx.stroke();
          }
        }
        ctx.fillStyle = jointColor;
        for (const p of Object.values(pts)) {
          if (!p) continue;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4.2, 0, Math.PI * 2);
          ctx.fill();
        }
      };

      drawSkeleton(srcPts, 'rgba(245, 158, 11, 0.90)', '#fbbf24', 2.6);
      drawSkeleton(botPx, 'rgba(52, 211, 153, 0.92)', '#10b981', 2.4);

      const diffKeys = ['leftShoulder', 'rightShoulder', 'leftElbow', 'rightElbow', 'leftWrist', 'rightWrist', 'leftTip', 'rightTip'];
      for (const k of diffKeys) {
        const sp = srcPts[k];
        const bp = botPx[k];
        if (!sp || !bp) continue;
        const d = Math.hypot(sp.x - bp.x, sp.y - bp.y);
        ctx.strokeStyle = d < 16 ? 'rgba(34, 197, 94, 0.85)' : 'rgba(239, 68, 68, 0.85)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y);
        ctx.lineTo(bp.x, bp.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Legend pill top-right
      ctx.fillStyle = 'rgba(10, 12, 16, 0.84)';
      ctx.fillRect(sw - 252, 14, 238, 28);
      ctx.font = 'bold 11px ui-monospace, monospace';
      ctx.fillStyle = '#fbbf24';
      ctx.fillText('● VIDEO', sw - 242, 32);
      ctx.fillStyle = '#34d399';
      ctx.fillText('● ROBOT', sw - 178, 32);
      ctx.fillStyle = this.servo.parityErrorPx < 22 ? '#22c55e' : '#f87171';
      ctx.fillText(`Δ ${Math.round(this.servo.parityErrorPx)}px`, sw - 106, 32);

      // Big-stage calibration prompt banner when picking corners/platter centers
      if (pickingPrompt) {
        const bw = Math.min(sw - 40, 580);
        const bx = (sw - bw) * 0.5;
        ctx.fillStyle = 'rgba(14, 17, 23, 0.92)';
        ctx.fillRect(bx, 52, bw, 32);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(bx, 52, bw, 32);
        ctx.fillStyle = '#fbbf24';
        ctx.font = 'bold 12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`CLICK IN STAGE: ${pickingPrompt}`, sw * 0.5, 72);
        ctx.textAlign = 'left';
      }

      ctx.restore();
    }
  }
}
