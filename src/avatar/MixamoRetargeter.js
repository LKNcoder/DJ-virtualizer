import * as THREE from 'three';

const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

function canonicalizeBoneName(rawName) {
  let n = rawName
    .replace(/^.*[:|]/, '')
    .replace(/^mixamorig\d*/i, '')
    .replace(/[._\-\s]+/g, '')
    .toLowerCase();

  const direct = {
    hips: 'Hips',
    pelvis: 'Hips',
    spine: 'Spine',
    spine1: 'Spine1',
    spine2: 'Spine2',
    chest: 'Spine2',
    upperchest: 'Spine2',
    neck: 'Neck',
    head: 'Head',
    leftshoulder: 'LeftShoulder',
    shoulderl: 'LeftShoulder',
    lshoulder: 'LeftShoulder',
    leftarm: 'LeftArm',
    leftupperarm: 'LeftArm',
    upperarml: 'LeftArm',
    arml: 'LeftArm',
    lupperarm: 'LeftArm',
    leftforearm: 'LeftForeArm',
    leftlowerarm: 'LeftForeArm',
    forearml: 'LeftForeArm',
    lowerarml: 'LeftForeArm',
    lforearm: 'LeftForeArm',
    lefthand: 'LeftHand',
    handl: 'LeftHand',
    lhand: 'LeftHand',
    rightshoulder: 'RightShoulder',
    shoulderr: 'RightShoulder',
    rshoulder: 'RightShoulder',
    rightarm: 'RightArm',
    rightupperarm: 'RightArm',
    upperarmr: 'RightArm',
    armr: 'RightArm',
    rupperarm: 'RightArm',
    rightforearm: 'RightForeArm',
    rightlowerarm: 'RightForeArm',
    forearmr: 'RightForeArm',
    lowerarmr: 'RightForeArm',
    rforearm: 'RightForeArm',
    righthand: 'RightHand',
    handr: 'RightHand',
    rhand: 'RightHand'
  };

  if (direct[n]) return direct[n];

  for (const side of ['left', 'right']) {
    const sideCap = side === 'left' ? 'Left' : 'Right';
    const sideShort = side === 'left' ? 'l' : 'r';

    for (const f of FINGERS) {
      const fLow = f.toLowerCase();
      const altName = f === 'Pinky' ? 'little' : fLow;
      for (const seg of [1, 2, 3]) {
        const patterns = [
          `${side}hand${fLow}${seg}`,
          `${side}hand${altName}${seg}`,
          `${side}${fLow}${seg}`,
          `${side}${altName}${seg}`,
          `${fLow}${seg}${sideShort}`,
          `${altName}${seg}${sideShort}`,
          `${sideShort}${fLow}${seg}`,
          `${sideShort}${altName}${seg}`,
          `${side}hand${fLow}0${seg}`,
          `${side}${fLow}0${seg}`
        ];
        if (patterns.includes(n)) {
          return `${sideCap}Hand${f}${seg}`;
        }
      }
    }
  }

  return null;
}

/**
 * Builds a right-handed orthonormal 3x3 basis matrix (stored in Matrix4)
 * from a primary axis (xAxis = bone direction) and a secondary up hint (yAxis).
 */
function buildOrthonormalBasis(primaryDir, upHint, outMat) {
  const x = primaryDir.clone().normalize();
  const y = upHint.clone().addScaledVector(x, -upHint.dot(x));
  if (y.lengthSq() < 1e-5) {
    // Safe orthogonal fallback if primaryDir is nearly vertical
    const fallback = Math.abs(x.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    y.copy(fallback).addScaledVector(x, -fallback.dot(x));
  }
  y.normalize();
  const z = new THREE.Vector3().crossVectors(x, y).normalize();
  outMat.makeBasis(x, y, z);
  return outMat;
}

/**
 * MixamoRetargeter (Singularity-Free Orthonormal Basis Edition)
 * - Uses full orthonormal basis matrices (primary bone axis + anatomical up axis) instead of
 *   twist-ambiguous setFromUnitVectors, completely eliminating 180-degree wrist spinning!
 * - Supports tracked elbow pole hints so robot elbows mirror the pose tracking skeleton.
 * - Works coordinate-agnostically on BOTH the built-in Mixamo robot and any user Mixamo .GLB.
 */
export class MixamoRetargeter {
  constructor(rootObject) {
    this.root = rootObject;
    this.bones = {};
    this.allBoneNames = [];
    this.rest = {};

    this._mTarget = new THREE.Matrix4();
    this._mDelta = new THREE.Matrix4();
    this._qDelta = new THREE.Quaternion();
    this._qWorld = new THREE.Quaternion();
    this._qParent = new THREE.Quaternion();
    this._q1 = new THREE.Quaternion();
    this._q2 = new THREE.Quaternion();

    this.bindSkeleton();
  }

  bindSkeleton() {
    this.bones = {};
    this.allBoneNames = [];
    this.rest = {};

    this.root.updateMatrixWorld(true);

    this.root.traverse((obj) => {
      if (obj.isBone) {
        this.allBoneNames.push(obj.name);
        const key = canonicalizeBoneName(obj.name);
        if (key && !this.bones[key]) {
          this.bones[key] = obj;
        }
      }
    });

    const worldUp = new THREE.Vector3(0, 1, 0);

    const captureBone = (key, childKey, fallbackDirWorld) => {
      const bone = this.bones[key];
      if (!bone) return;
      const pos = new THREE.Vector3();
      const wq = new THREE.Quaternion();
      bone.getWorldPosition(pos);
      bone.getWorldQuaternion(wq);

      let dir = fallbackDirWorld.clone().normalize();
      let length = 0.28;

      const child = childKey ? this.bones[childKey] : bone.children.find((c) => c.isBone);
      if (child) {
        const cPos = new THREE.Vector3();
        child.getWorldPosition(cPos);
        const delta = cPos.clone().sub(pos);
        if (delta.lengthSq() > 1e-6) {
          length = delta.length();
          dir = delta.normalize();
        }
      }

      const restBasis = buildOrthonormalBasis(dir, worldUp, new THREE.Matrix4());
      const invRestBasis = restBasis.clone().invert();

      this.rest[key] = {
        restQuat: bone.quaternion.clone(),
        restWorldQuat: wq.clone(),
        restDirWorld: dir.clone(),
        invRestBasis,
        length
      };
    };

    captureBone('Hips', 'Spine', new THREE.Vector3(0, 1, 0));
    captureBone('Spine', 'Spine1', new THREE.Vector3(0, 1, 0));
    captureBone('Spine1', 'Spine2', new THREE.Vector3(0, 1, 0));
    captureBone('Spine2', 'Neck', new THREE.Vector3(0, 1, 0));
    captureBone('Neck', 'Head', new THREE.Vector3(0, 1, 0));
    captureBone('Head', null, new THREE.Vector3(0, 1, 0));

    captureBone('LeftShoulder', 'LeftArm', new THREE.Vector3(1, 0, 0));
    captureBone('LeftArm', 'LeftForeArm', new THREE.Vector3(1, 0, 0));
    captureBone('LeftForeArm', 'LeftHand', new THREE.Vector3(1, 0, 0));
    captureBone('LeftHand', 'LeftHandMiddle1', new THREE.Vector3(1, 0, 0));

    captureBone('RightShoulder', 'RightArm', new THREE.Vector3(-1, 0, 0));
    captureBone('RightArm', 'RightForeArm', new THREE.Vector3(-1, 0, 0));
    captureBone('RightForeArm', 'RightHand', new THREE.Vector3(-1, 0, 0));
    captureBone('RightHand', 'RightHandMiddle1', new THREE.Vector3(-1, 0, 0));

    // Capture all 30 finger bones and compute exact local inward curl axes
    const palmDownWorld = new THREE.Vector3(0, -1, 0);
    for (const side of ['Left', 'Right']) {
      const defaultFingerDir = new THREE.Vector3(side === 'Left' ? 1 : -1, 0, 0);
      for (const f of FINGERS) {
        let prevDir = defaultFingerDir.clone();
        for (let seg = 1; seg <= 3; seg++) {
          const key = `${side}Hand${f}${seg}`;
          const nextKey = seg < 3 ? `${side}Hand${f}${seg + 1}` : null;
          captureBone(key, nextKey, prevDir);
          if (this.rest[key]) {
            prevDir = this.rest[key].restDirWorld.clone();

            const inwardTarget =
              f === 'Thumb'
                ? new THREE.Vector3(0, -0.55, 0.85).normalize()
                : palmDownWorld;

            const curlAxisWorld = new THREE.Vector3().crossVectors(prevDir, inwardTarget);
            if (curlAxisWorld.lengthSq() < 1e-5) {
              curlAxisWorld.set(0, 0, side === 'Left' ? -1 : 1);
            } else {
              curlAxisWorld.normalize();
            }

            const invRestWorld = this.rest[key].restWorldQuat.clone().invert();
            this.rest[key].curlAxisLocal = curlAxisWorld.clone().applyQuaternion(invRestWorld).normalize();

            // Splay axis in palm plane: +angle ALWAYS rotates finger toward thumb (+Z in T-pose) on BOTH hands!
            const splayAxisWorld = new THREE.Vector3().crossVectors(curlAxisWorld, prevDir).normalize();
            if (side === 'Right') splayAxisWorld.negate();
            this.rest[key].splayAxisLocal = splayAxisWorld.applyQuaternion(invRestWorld).normalize();
          }
        }
      }
    }
  }

  /**
   * Returns the avatar's live world shoulder center and shoulder span so body-relative
   * pose tracking maps cleanly onto ANY avatar size/scale!
   */
  getShoulderFrame() {
    this.root.updateMatrixWorld(true);
    const lArm = this.bones.LeftArm;
    const rArm = this.bones.RightArm;
    if (!lArm || !rArm) {
      return { center: new THREE.Vector3(0, 1.43, -0.35), span: 0.44 };
    }
    const lp = new THREE.Vector3();
    const rp = new THREE.Vector3();
    lArm.getWorldPosition(lp);
    rArm.getWorldPosition(rp);
    return {
      center: lp.clone().add(rp).multiplyScalar(0.5),
      span: Math.max(0.24, lp.distanceTo(rp))
    };
  }

  /**
   * Singularity-free world-space bone alignment using an explicit (targetDir, targetUp) basis.
   * Completely eliminates 180-degree twist flips and unnatural wrist spinning!
   */
  _aimBoneBasis(key, targetDirWorld, targetUpWorld) {
    const bone = this.bones[key];
    const info = this.rest[key];
    if (!bone || !info || !bone.parent) return;

    if (targetDirWorld.lengthSq() < 1e-6) return;

    buildOrthonormalBasis(targetDirWorld, targetUpWorld, this._mTarget);
    this._mDelta.multiplyMatrices(this._mTarget, info.invRestBasis);
    this._qDelta.setFromRotationMatrix(this._mDelta);
    this._qWorld.copy(this._qDelta).multiply(info.restWorldQuat);

    bone.parent.updateMatrixWorld(true);
    bone.parent.getWorldQuaternion(this._qParent);

    bone.quaternion.copy(this._qParent).invert().multiply(this._qWorld);
    bone.updateMatrixWorld(true);
  }

  /**
   * Analytical 2-bone Arm IK with optional tracked elbow hint & twist-locked wrist orientation.
   */
  solveArmIK(side, targetWorldPos, handSpec = null, elbowHintWorld = null) {
    const armKey = `${side}Arm`;
    const foreKey = `${side}ForeArm`;
    const handKey = `${side}Hand`;

    const armBone = this.bones[armKey];
    const foreBone = this.bones[foreKey];
    const armInfo = this.rest[armKey];
    const foreInfo = this.rest[foreKey];
    if (!armBone || !foreBone || !armInfo || !foreInfo) return;

    this.root.updateMatrixWorld(true);
    const shoulderPos = new THREE.Vector3();
    armBone.getWorldPosition(shoulderPos);

    const L1 = Math.max(0.05, armInfo.length);
    const L2 = Math.max(0.05, foreInfo.length);

    const toTarget = new THREE.Vector3().subVectors(targetWorldPos, shoulderPos);
    const minDist = Math.abs(L1 - L2) + 0.03;
    const maxDist = (L1 + L2) * 0.975;
    let dist = toTarget.length();
    if (dist < 1e-4) {
      toTarget.set(side === 'Left' ? 0.1 : -0.1, -0.3, 0.3);
      dist = toTarget.length();
    }
    const clampedDist = Math.max(minDist, Math.min(maxDist, dist));
    const dirToTarget = toTarget.clone().normalize();
    const effectiveTarget = shoulderPos.clone().addScaledVector(dirToTarget, clampedDist);

    const cosAngle = THREE.MathUtils.clamp(
      (L1 * L1 + clampedDist * clampedDist - L2 * L2) / (2 * L1 * clampedDist),
      -1,
      1
    );
    const angle = Math.acos(cosAngle);

    // Use tracked elbow pole hint (from MoveNet skeleton!) blended with natural DJ elbow bias
    const defaultPole = new THREE.Vector3(side === 'Left' ? 0.72 : -0.72, -0.68, -0.45).normalize();
    let poleDir = defaultPole;
    if (elbowHintWorld) {
      const trackedPole = new THREE.Vector3().subVectors(elbowHintWorld, shoulderPos);
      if (trackedPole.lengthSq() > 1e-4) {
        trackedPole.normalize();
        // Keep a slight rearward bias so elbows never bend backwards in front of chest
        trackedPole.z = Math.min(trackedPole.z, -0.15);
        poleDir = trackedPole.lerp(defaultPole, 0.30).normalize();
      }
    }

    const bendDir = poleDir.clone().addScaledVector(dirToTarget, -poleDir.dot(dirToTarget));
    if (bendDir.lengthSq() < 1e-5) {
      bendDir.set(side === 'Left' ? 1 : -1, -1, -0.5);
    }
    bendDir.normalize();

    const elbowPos = shoulderPos
      .clone()
      .addScaledVector(dirToTarget, Math.cos(angle) * L1)
      .addScaledVector(bendDir, Math.sin(angle) * L1);

    const upperDir = new THREE.Vector3().subVectors(elbowPos, shoulderPos).normalize();
    const foreDir = new THREE.Vector3().subVectors(effectiveTarget, elbowPos).normalize();

    // Twist-locked world-up orientation for upper arm and forearm (zero gimbal flip!)
    const worldUp = new THREE.Vector3(0, 1, 0);
    const roll = THREE.MathUtils.clamp(handSpec?.wristRoll ?? 0, -0.85, 0.85);
    // Rotate worldUp gently around foreDir by wrist pronation/supination roll
    const foreUp = worldUp.clone().applyAxisAngle(foreDir, roll * 0.45);
    const handUp = worldUp.clone().applyAxisAngle(foreDir, roll);

    this._aimBoneBasis(armKey, upperDir, worldUp);
    this._aimBoneBasis(foreKey, foreDir, foreUp);

    // Hand wrist orientation: smoothly follows forearm direction with anatomically clamped pitch/yaw
    if (this.bones[handKey] && this.rest[handKey]) {
      const pitch = THREE.MathUtils.clamp(handSpec?.wristPitch ?? -0.14, -0.55, 0.55);
      const yaw = THREE.MathUtils.clamp(handSpec?.wristYaw ?? 0, -0.45, 0.45);

      // Start from the forearm's horizontal aim so the wrist NEVER snaps 180 deg backward!
      const flatFore = new THREE.Vector3(foreDir.x, 0, Math.max(0.25, foreDir.z)).normalize();
      const handDir = flatFore.clone();
      // Apply gentle pitch (tilt fingertips down onto platters/crossfader) and yaw
      const rightAxis = new THREE.Vector3().crossVectors(worldUp, handDir).normalize();
      handDir.applyAxisAngle(rightAxis, -pitch);
      handDir.applyAxisAngle(worldUp, yaw);
      handDir.normalize();

      this._aimBoneBasis(handKey, handDir, handUp);
    }

    if (handSpec?.fingers) {
      this.applyFingers(side, handSpec.fingers);
    }
  }

  applyFingers(side, fingers) {
    for (const f of FINGERS) {
      const curls = fingers[f];
      if (!curls) continue;
      const splay = fingers[`${f}Splay`] || 0;
      for (let seg = 1; seg <= 3; seg++) {
        const key = `${side}Hand${f}${seg}`;
        const bone = this.bones[key];
        const info = this.rest[key];
        if (!bone || !info || !info.curlAxisLocal) continue;

        const curlAngle = THREE.MathUtils.clamp(curls[seg - 1] ?? 0, -0.25, 1.75);
        const qCurl = this._q1.setFromAxisAngle(info.curlAxisLocal, curlAngle);
        bone.quaternion.copy(info.restQuat).multiply(qCurl);

        if (seg === 1 && Math.abs(splay) > 1e-4 && info.splayAxisLocal) {
          const qSplay = this._q2.setFromAxisAngle(info.splayAxisLocal, splay);
          bone.quaternion.multiply(qSplay);
        }
      }
    }
  }

  applyTorsoAndHead(pose) {
    const applyLocalEuler = (key, pitchX, yawY, rollZ) => {
      const bone = this.bones[key];
      const info = this.rest[key];
      if (!bone || !info) return;

      const qWorldDelta = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(pitchX, yawY, rollZ, 'YXZ')
      );
      const invW = info.restWorldQuat.clone().invert();
      const qLocalDelta = invW.multiply(qWorldDelta).multiply(info.restWorldQuat);
      bone.quaternion.copy(info.restQuat).multiply(qLocalDelta);
    };

    const spinePitch = pose.spinePitch ?? 0.08;
    const spineYaw = pose.spineYaw ?? 0;
    const spineRoll = pose.spineRoll ?? 0;

    applyLocalEuler('Spine', spinePitch * 0.45, spineYaw * 0.4, spineRoll * 0.45);
    applyLocalEuler('Spine1', spinePitch * 0.35, spineYaw * 0.35, spineRoll * 0.35);
    applyLocalEuler('Spine2', spinePitch * 0.2, spineYaw * 0.25, spineRoll * 0.2);

    const headPitch = pose.headPitch ?? 0.14;
    const headYaw = pose.headYaw ?? 0;
    const headRoll = pose.headRoll ?? 0;
    applyLocalEuler('Neck', headPitch * 0.35, headYaw * 0.35, headRoll * 0.35);
    applyLocalEuler('Head', headPitch * 0.65, headYaw * 0.65, headRoll * 0.65);
  }

  capturePoseFrame() {
    const bonesOut = {};
    for (const [key, bone] of Object.entries(this.bones)) {
      bonesOut[key] = [
        Number(bone.quaternion.x.toFixed(4)),
        Number(bone.quaternion.y.toFixed(4)),
        Number(bone.quaternion.z.toFixed(4)),
        Number(bone.quaternion.w.toFixed(4))
      ];
    }
    return bonesOut;
  }

  getBoneReport() {
    const bodyKeys = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head'];
    const armKeys = ['LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand'];
    const fingerKeys = [];
    for (const side of ['Left', 'Right']) {
      for (const f of FINGERS) {
        for (let seg = 1; seg <= 3; seg++) {
          fingerKeys.push(`${side}Hand${f}${seg}`);
        }
      }
    }

    const matchedBody = bodyKeys.filter((k) => !!this.bones[k]);
    const matchedArms = armKeys.filter((k) => !!this.bones[k]);
    const matchedFingers = fingerKeys.filter((k) => !!this.bones[k]);

    return {
      totalBones: this.allBoneNames.length,
      matchedBody: matchedBody.length,
      expectedBody: bodyKeys.length,
      matchedArms: matchedArms.length,
      expectedArms: armKeys.length,
      matchedFingers: matchedFingers.length,
      expectedFingers: fingerKeys.length,
      mapping: Object.fromEntries(Object.entries(this.bones).map(([k, b]) => [k, b.name])),
      allBones: this.allBoneNames
    };
  }
}
