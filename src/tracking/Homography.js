/**
 * Exact 4-Point 2D Planar Homography Solver (Gaussian Elimination with Partial Pivoting)
 * Maps the 4 trapezoidal corners of the real Rane Performer in a front-angled video
 * cleanly to and from its true metric 3D top faceplate rectangle (0.783m W x 0.402m D).
 */

function solveLinear8(A, b) {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const a = Math.abs(M[r][col]);
      if (a > maxAbs) {
        maxAbs = a;
        pivot = r;
      }
    }
    if (maxAbs < 1e-12) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }

    const div = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= div;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let j = col; j <= n; j++) {
        M[r][j] -= f * M[col][j];
      }
    }
  }
  return M.map((row) => row[n]);
}

/**
 * Computes 3x3 homography matrix H mapping srcPts[0..3] -> dstPts[0..3].
 * Returns flat 9-element array [h0..h7, 1] or null if degenerate.
 */
export function computeHomography(srcPts, dstPts) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = srcPts[i];
    const { x: u, y: v } = dstPts[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinear8(A, b);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyHomography(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  if (Math.abs(w) < 1e-9) return { x: 0, y: 0 };
  return {
    x: (H[0] * x + H[1] * y + H[2]) / w,
    y: (H[3] * x + H[4] * y + H[5]) / w
  };
}

/**
 * Builds bidirectional Rane Performer trapezoid calibration from 4 video corners:
 *   corners[0] = Far-Left  (DJ side, left)     -> (-0.3915m, -0.201m)
 *   corners[1] = Far-Right (DJ side, right)    -> (+0.3915m, -0.201m)
 *   corners[2] = Near-Right (Camera side, R)   -> (+0.3915m, +0.201m)
 *   corners[3] = Near-Left  (Camera side, L)   -> (-0.3915m, +0.201m)
 */
export function buildRaneQuadCalibration(videoCorners) {
  const hw = 0.783 / 2; // 0.3915m
  const hd = 0.402 / 2; // 0.201m

  const deckCorners = [
    { x: -hw, y: -hd }, // Far-Left (DJ side)
    { x: +hw, y: -hd }, // Far-Right (DJ side)
    { x: +hw, y: +hd }, // Near-Right (Camera side)
    { x: -hw, y: +hd }  // Near-Left (Camera side)
  ];

  const vidToDeck = computeHomography(videoCorners, deckCorners);
  const deckToVid = computeHomography(deckCorners, videoCorners);
  if (!vidToDeck || !deckToVid) return null;

  // Far edge (DJ's standing plane!) gives exact scale for body stepping & height above decks
  const farLeft = videoCorners[0];
  const farRight = videoCorners[1];
  const farSpanX = Math.max(0.08, Math.hypot(farRight.x - farLeft.x, farRight.y - farLeft.y));
  const farMidX = (farLeft.x + farRight.x) * 0.5;
  const farMidY = (farLeft.y + farRight.y) * 0.5;

  return {
    corners: videoCorners.map((c) => ({ x: c.x, y: c.y })),
    vidToDeck,
    deckToVid,
    farSpanX,
    farMidX,
    farMidY,
    // Map normalized video (nx, ny) -> 3D Rane Performer surface (x_m, z_m)
    videoToDeckXZ(nx, ny) {
      const p = applyHomography(vidToDeck, nx, ny);
      return { x: p.x, z: p.y };
    },
    // Map 3D Rane Performer surface (x_m, z_m) -> normalized video (nx, ny)
    deckXZToVideo(xm, zm) {
      return applyHomography(deckToVid, xm, zm);
    }
  };
}
