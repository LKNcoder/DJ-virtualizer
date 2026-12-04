import * as THREE from 'three';

/**
 * DemoPerformance
 * Choreographed turntablism routine (94 BPM) showcasing:
 * - Left hand on Deck 1 platter doing baby scratches, drags, and backspins
 * - Right hand on Mag-Four crossfader performing fast 4-finger crab scratches & transforms
 * - Articulated 30-bone finger curls + rhythmic head nod & upper body groove
 */
export class DemoPerformance {
  constructor() {
    this.bpm = 94;
    this.leftAngle = 0;
    this.rightAngle = 0;
  }

  evaluate(timeSec, dt, ranePerformer) {
    const beatTime = timeSec * (this.bpm / 60);
    const barPhase = beatTime % 8; // 2-bar routine loop
    const beatFrac = beatTime % 1;

    // 1) Platter motion: Deck 2 spins steadily at 33.3 RPM (3.49 rad/s),
    // Deck 1 performs authentic baby scratches + crab bursts + quick forward release!
    this.rightAngle += 3.49 * dt;

    let leftVel = 3.49;
    let scratchOffsetZ = 0;
    let crossfader = 0;

    if (barPhase < 2.0) {
      // Baby scratch groove on Deck 1
      const w = Math.sin(beatTime * Math.PI * 2);
      leftVel = w * 9.5;
      scratchOffsetZ = -Math.cos(beatTime * Math.PI * 2) * 0.042;
      crossfader = Math.sin(beatTime * Math.PI * 2) > -0.15 ? 0.85 : -0.85;
    } else if (barPhase < 4.0) {
      // Fast 4-finger CRAB SCRATCH routine!
      const crabFreq = beatTime * Math.PI * 4;
      leftVel = Math.sin(beatTime * Math.PI * 1.5) * 7.2;
      scratchOffsetZ = -Math.cos(beatTime * Math.PI * 1.5) * 0.038;
      // Rapid 4-tap fader gate
      const tap = Math.sin(crabFreq * 2.5);
      crossfader = tap > 0.0 ? 0.92 : -0.92;
    } else if (barPhase < 6.0) {
      // Double-time transformer cuts
      leftVel = 4.2 + Math.sin(beatTime * Math.PI * 2) * 3.5;
      scratchOffsetZ = Math.sin(beatTime * Math.PI * 2) * 0.025;
      crossfader = Math.sin(beatTime * Math.PI * 6) > 0 ? 0.88 : -0.88;
    } else {
      // Release beat + quick backspin flair
      if (barPhase > 7.4) {
        leftVel = -16.0;
        scratchOffsetZ = -0.03;
      } else {
        leftVel = 3.49;
        scratchOffsetZ = 0.0;
      }
      crossfader = 0.0;
    }

    this.leftAngle += leftVel * dt;

    // 2) Head nod & shoulder groove synced to kick/snare
    const nod = Math.pow(Math.max(0, Math.cos(beatFrac * Math.PI * 2)), 3);
    const sway = Math.sin(beatTime * Math.PI * 0.5);

    const torso = {
      spinePitch: 0.12 + nod * 0.055,
      spineYaw: sway * 0.08,
      spineRoll: sway * 0.045,
      headPitch: 0.22 + nod * 0.14,
      headYaw: -sway * 0.12 + (barPhase >= 2 && barPhase < 4 ? -0.18 : 0.14),
      headRoll: sway * 0.06
    };

    // Subtle natural DJ booth side-step & bounce
    const bodyOffset = new THREE.Vector3(sway * 0.045, nod * 0.014, 0);

    // 3) Left Hand (DJ's Left = +X, working Deck 1 Platter!)
    const platterL = ranePerformer.getLeftPlatterWorldPos();
    const leftHandPos = new THREE.Vector3(
      platterL.x - 0.035,
      platterL.y + 0.064 + (barPhase > 7.4 ? 0.028 : 0),
      platterL.z - 0.060 + scratchOffsetZ
    );

    // Subtle flattened turntablist vinyl touch on Deck 1: index & middle extended onto vinyl, ring/pinky curled
    const leftFingers = {
      Thumb: [0.35, 0.25, 0.15],
      Index: [0.22, 0.28, 0.18],
      Middle: [0.20, 0.26, 0.18],
      Ring: [0.55, 0.65, 0.45],
      Pinky: [0.75, 0.82, 0.55]
    };

    // 4) Right Hand (DJ's Right = -X, working the Mag-Four Crossfader in center!)
    const xfWorld = ranePerformer.getCrossfaderWorldPos();
    const rightHandPos = new THREE.Vector3(
      xfWorld.x - 0.068 + crossfader * 0.018,
      xfWorld.y + 0.056,
      xfWorld.z - 0.065
    );

    // Individual cascading finger waves during CRAB SCRATCH phase (barPhase 2..4)!
    let rightFingers;
    if (barPhase >= 2.0 && barPhase < 4.0) {
      const p = (beatTime * 4.5) % 1;
      const pulse = (offset) => {
        const d = Math.abs(((p - offset + 1.5) % 1) - 0.5);
        return Math.exp(-d * d * 48);
      };
      const fPinky = pulse(0.0);
      const fRing = pulse(0.22);
      const fMid = pulse(0.44);
      const fIdx = pulse(0.66);

      rightFingers = {
        Thumb: [0.45, 0.35, 0.22],
        Index: [0.25 + fIdx * 0.85, 0.35 + fIdx * 0.9, 0.25 + fIdx * 0.5],
        Middle: [0.25 + fMid * 0.85, 0.35 + fMid * 0.9, 0.25 + fMid * 0.5],
        Ring: [0.25 + fRing * 0.85, 0.35 + fRing * 0.9, 0.25 + fRing * 0.5],
        Pinky: [0.25 + fPinky * 0.85, 0.35 + fPinky * 0.9, 0.25 + fPinky * 0.5]
      };
    } else {
      const pinch = crossfader > 0 ? 0.72 : 0.38;
      rightFingers = {
        Thumb: [0.55, 0.48, 0.32],
        Index: [pinch, pinch * 1.1, pinch * 0.6],
        Middle: [pinch * 0.9, pinch * 0.95, 0.45],
        Ring: [0.95, 1.05, 0.75],
        Pinky: [1.05, 1.15, 0.85]
      };
    }

    return {
      pose: {
        bodyOffset,
        torso,
        leftHandPos,
        rightHandPos,
        leftHand: {
          wristPitch: -0.22,
          wristYaw: -0.06,
          wristRoll: 0.08,
          fingers: leftFingers
        },
        rightHand: {
          wristPitch: -0.25,
          wristYaw: 0.28,
          wristRoll: -0.22,
          fingers: rightFingers
        }
      },
      hardware: {
        leftAngle: this.leftAngle,
        rightAngle: this.rightAngle,
        crossfader,
        channelFaders: [0.92, 0.88, 0.85, 0.80],
        fxLeft: barPhase > 5.5 && barPhase < 6.0 ? 1 : 0,
        fxRight: 0
      }
    };
  }
}
