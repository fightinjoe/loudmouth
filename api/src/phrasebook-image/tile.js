'use strict';

// Packs the eight cut stamps (1× per stamp, zero duplicates) into one diagonally repeating wallpaper tile
// using 2px Signed Distance Field (SDF) contour-to-contour equidistant relaxation. Settled in
// explorations/stamp-tile-proportions/STAMP_TILE_PROPORTIONS.html (Iteration 4).

const DISPLAY_HEIGHT = 88;
const TARGET_WHITESPACE_PX = 12;
const DIAGONAL_ANGLE = 16;
const TILT_AMP = 20;
const SDF_CELL = 2;
const VOID_CELL = 3;
const EDT_INF = 1e9;

const round2 = value => Math.round(value * 100) / 100;

function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return (seed >>> 0) || 1;
  let state = 2166136261;
  for (const char of String(seed)) state = Math.imul(state ^ char.codePointAt(0), 16777619);
  return (state >>> 0) || 1;
}

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rotHalfExtents(dw, dh, deg) {
  const rad = (Math.abs(deg) * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { hx: (dw * c + dh * s) / 2, hy: (dw * s + dh * c) / 2 };
}

// Flood-fill 0-pixels from the outer border; unvisited 0-pixels are closed interior cavities and filled
// so small stamps cannot land inside hollow rings, while exterior concavities stay open for interlocking.
function fillInteriorHoles(mask, w, h) {
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const push = (idx) => {
    if (!visited[idx] && !mask[idx]) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    push(y * w);
    push(y * w + (w - 1));
  }
  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) push(idx - 1);
    if (x + 1 < w) push(idx + 1);
    if (y > 0) push(idx - w);
    if (y + 1 < h) push(idx + w);
  }
  let inkCount = 0;
  for (let i = 0; i < w * h; i++) {
    if (!visited[i]) mask[i] = 1;
    if (mask[i]) inkCount++;
  }
  return inkCount;
}

// Exact 1D squared Euclidean distance transform (Felzenszwalb-Huttenlocher).
function edt1d(f, n, out, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -1e18;
  z[1] = 1e18;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (k > 0 && s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e18;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const d = q - v[k];
    out[q] = d * d + f[v[k]];
  }
}

function edt2d(binary, w, h) {
  const maxDim = Math.max(w, h);
  const f = new Float64Array(maxDim);
  const out = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);
  const temp = new Float64Array(w * h);
  const distSq = new Float64Array(w * h);

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = binary[y * w + x] ? 0 : EDT_INF;
    edt1d(f, h, out, v, z);
    for (let y = 0; y < h; y++) temp[y * w + x] = out[y];
  }
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) f[x] = temp[rowOff + x];
    edt1d(f, w, out, v, z);
    for (let x = 0; x < w; x++) distSq[rowOff + x] = out[x];
  }
  return distSq;
}

function extractBinaryMask(stamp) {
  const { width, height, baseMask, accentMask } = stamp;
  const raw = new Uint8Array(width * height);
  for (let i = 0; i < raw.length; i++) {
    if (baseMask[i] > 20 || (accentMask && accentMask[i] > 20)) raw[i] = 1;
  }
  const inkCount = fillInteriorHoles(raw, width, height);
  return { w: width, h: height, data: raw, inkCount };
}

function buildStampSDF(rawMask, scale, rotDeg) {
  const dw = rawMask.w * scale;
  const dh = rawMask.h * scale;
  const ext = rotHalfExtents(dw, dh, rotDeg);
  const pad = 12;
  const mw = Math.max(8, Math.ceil((ext.hx * 2) / SDF_CELL) + pad * 2);
  const mh = Math.max(8, Math.ceil((ext.hy * 2) / SDF_CELL) + pad * 2);
  const halfMw = mw * 0.5;
  const halfMh = mh * 0.5;

  const rad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const invScale = 1 / scale;
  const sw = rawMask.w;
  const sh = rawMask.h;
  const src = rawMask.data;

  const inkGrid = new Uint8Array(mw * mh);
  const invGrid = new Uint8Array(mw * mh);
  let inkCount = 0;

  for (let my = 0; my < mh; my++) {
    const rowOff = my * mw;
    for (let mx = 0; mx < mw; mx++) {
      let on = 0;
      for (let sy = -0.25; sy <= 0.25 && !on; sy += 0.5) {
        const ry = (my + 0.5 + sy - halfMh) * SDF_CELL;
        for (let sx = -0.25; sx <= 0.25; sx += 0.5) {
          const rx = (mx + 0.5 + sx - halfMw) * SDF_CELL;
          const lx = (rx * cos + ry * sin) * invScale + sw * 0.5;
          const ly = (-rx * sin + ry * cos) * invScale + sh * 0.5;
          const ix = Math.floor(lx);
          const iy = Math.floor(ly);
          if (ix >= 0 && ix < sw && iy >= 0 && iy < sh && src[iy * sw + ix]) {
            on = 1;
            break;
          }
        }
      }
      if (on) {
        inkGrid[rowOff + mx] = 1;
        inkCount++;
      } else {
        invGrid[rowOff + mx] = 1;
      }
    }
  }

  // Fallback for degenerate empty mask so EDT never produces all-EDT_INF values.
  if (inkCount === 0) {
    const cx = Math.floor(halfMw);
    const cy = Math.floor(halfMh);
    inkGrid[cy * mw + cx] = 1;
    invGrid[cy * mw + cx] = 0;
    inkCount = 1;
  }

  const outD2 = edt2d(inkGrid, mw, mh);
  const inD2 = edt2d(invGrid, mw, mh);
  const sdf = new Float32Array(mw * mh);
  const rawBoundary = [];
  let boundR = 0;

  for (let y = 0; y < mh; y++) {
    const off = y * mw;
    for (let x = 0; x < mw; x++) {
      const i = off + x;
      sdf[i] = (Math.sqrt(outD2[i]) - Math.sqrt(inD2[i])) * SDF_CELL;
      if (inkGrid[i]) {
        const isEdge = x === 0 || y === 0 || x === mw - 1 || y === mh - 1
          || !inkGrid[i - 1] || !inkGrid[i + 1] || !inkGrid[i - mw] || !inkGrid[i + mw];
        if (isEdge) {
          const bx = (x + 0.5 - halfMw) * SDF_CELL;
          const by = (y + 0.5 - halfMh) * SDF_CELL;
          rawBoundary.push(bx, by);
          const r = Math.hypot(bx, by);
          if (r > boundR) boundR = r;
        }
      }
    }
  }

  const maxPts = 48;
  const totalPts = rawBoundary.length / 2;
  const boundary = [];
  if (totalPts <= maxPts) {
    for (let i = 0; i < rawBoundary.length; i++) boundary.push(rawBoundary[i]);
  } else {
    const step = totalPts / maxPts;
    for (let k = 0; k < maxPts; k++) {
      const idx = Math.floor(k * step) * 2;
      boundary.push(rawBoundary[idx], rawBoundary[idx + 1]);
    }
  }

  return {
    mw,
    mh,
    halfMw,
    halfMh,
    sdf,
    inkGrid,
    inkArea: inkCount * SDF_CELL * SDF_CELL,
    perimeter: totalPts * SDF_CELL,
    boundR,
    boundary: new Float32Array(boundary),
  };
}

function sampleSDF(obj, lx, ly, out) {
  const fx = lx / SDF_CELL + obj.halfMw - 0.5;
  const fy = ly / SDF_CELL + obj.halfMh - 0.5;
  const { mw, mh, sdf } = obj;

  if (fx >= 1 && fx <= mw - 2.001 && fy >= 1 && fy <= mh - 2.001) {
    const x0 = fx | 0;
    const y0 = fy | 0;
    const tx = fx - x0;
    const ty = fy - y0;
    const i00 = y0 * mw + x0;
    const val = (sdf[i00] * (1 - tx) + sdf[i00 + 1] * tx) * (1 - ty)
      + (sdf[i00 + mw] * (1 - tx) + sdf[i00 + mw + 1] * tx) * ty;
    const cx = Math.round(fx);
    const cy = Math.round(fy);
    const ci = cy * mw + cx;
    const gx = sdf[ci + 1] - sdf[ci - 1];
    const gy = sdf[ci + mw] - sdf[ci - mw];
    const len = Math.hypot(gx, gy) || 1;
    out.d = val;
    out.nx = gx / len;
    out.ny = gy / len;
    return;
  }

  const cx = Math.max(1, Math.min(mw - 2, fx));
  const cy = Math.max(1, Math.min(mh - 2, fy));
  const ex = (fx - cx) * SDF_CELL;
  const ey = (fy - cy) * SDF_CELL;
  const extD = Math.hypot(ex, ey);
  out.d = sdf[Math.round(cy) * mw + Math.round(cx)] + extD;
  if (extD > 1e-4) {
    out.nx = ex / extD;
    out.ny = ey / extD;
  } else {
    const len = Math.hypot(lx, ly) || 1;
    out.nx = lx / len;
    out.ny = ly / len;
  }
}

const sdfTmp = { d: 0, nx: 0, ny: 0 };

function pairContourContact(sdfA, sdfB, dx, dy, maxDist) {
  const reach = sdfA.boundR + sdfB.boundR + maxDist;
  if (dx * dx + dy * dy > reach * reach) return null;

  let minD = Infinity;
  const ptsD = [];
  const ptsNx = [];
  const ptsNy = [];
  const cutoff = maxDist + 4;

  const bb = sdfB.boundary;
  for (let i = 0; i < bb.length; i += 2) {
    sampleSDF(sdfA, dx + bb[i], dy + bb[i + 1], sdfTmp);
    if (sdfTmp.d < minD) minD = sdfTmp.d;
    if (sdfTmp.d < cutoff) {
      ptsD.push(sdfTmp.d);
      ptsNx.push(sdfTmp.nx);
      ptsNy.push(sdfTmp.ny);
    }
  }

  const ba = sdfA.boundary;
  for (let i = 0; i < ba.length; i += 2) {
    sampleSDF(sdfB, -dx + ba[i], -dy + ba[i + 1], sdfTmp);
    if (sdfTmp.d < minD) minD = sdfTmp.d;
    if (sdfTmp.d < cutoff) {
      ptsD.push(sdfTmp.d);
      ptsNx.push(-sdfTmp.nx);
      ptsNy.push(-sdfTmp.ny);
    }
  }

  if (minD >= maxDist) return null;

  let sumNx = 0;
  let sumNy = 0;
  for (let i = 0; i < ptsD.length; i++) {
    const delta = ptsD[i] - minD;
    if (delta <= 3.5) {
      const w = Math.exp(-delta * 0.65);
      sumNx += ptsNx[i] * w;
      sumNy += ptsNy[i] * w;
    }
  }
  const nLen = Math.hypot(sumNx, sumNy);
  if (nLen > 1e-4) return { d: minD, nx: sumNx / nLen, ny: sumNy / nLen };
  const cLen = Math.hypot(dx, dy) || 1;
  return { d: minD, nx: dx / cLen, ny: dy / cLen };
}

function measureToroidalVoid(items, tileW, tileH) {
  const gw = Math.max(24, Math.round(tileW / VOID_CELL));
  const gh = Math.max(24, Math.round(tileH / VOID_CELL));
  const pad = Math.min(20, Math.floor(Math.min(gw, gh) * 0.45));
  const pw = gw + pad * 2;
  const ph = gh + pad * 2;
  const baseInk = new Uint8Array(gw * gh);

  for (let idx = 0; idx < items.length; idx++) {
    const it = items[idx];
    const s = it.sdf;
    const halfW = s.halfMw * SDF_CELL;
    const halfH = s.halfMh * SDF_CELL;
    for (let sy = 0; sy < s.mh; sy += 2) {
      const wy = it.cy + (sy + 0.5) * SDF_CELL - halfH;
      const gy = ((Math.floor(wy / VOID_CELL) % gh) + gh) % gh;
      const row = gy * gw;
      const sRow = sy * s.mw;
      for (let sx = 0; sx < s.mw; sx += 2) {
        if (!s.inkGrid[sRow + sx]) continue;
        const wx = it.cx + (sx + 0.5) * SDF_CELL - halfW;
        const gx = ((Math.floor(wx / VOID_CELL) % gw) + gw) % gw;
        baseInk[row + gx] = 1;
      }
    }
  }

  const padded = new Uint8Array(pw * ph);
  for (let y = 0; y < ph; y++) {
    const sy = ((y - pad) % gh + gh) % gh;
    const dstRow = y * pw;
    const srcRow = sy * gw;
    for (let x = 0; x < pw; x++) {
      const sx = ((x - pad) % gw + gw) % gw;
      padded[dstRow + x] = baseInk[srcRow + sx];
    }
  }

  const d2 = edt2d(padded, pw, ph);
  let maxD2 = 0;
  for (let y = pad; y < pad + gh; y++) {
    const row = y * pw;
    for (let x = pad; x < pad + gw; x++) {
      if (d2[row + x] > maxD2) maxD2 = d2[row + x];
    }
  }
  return Math.sqrt(maxD2) * VOID_CELL;
}

// Packs `placed` stamps (each holding `{ width, height, rotation, baseMask, accentMask }`) into a
// deterministic 1× diagonal tessellated tile in sprite pixels.
function packDiagonalTile(placed, seed, {
  displayHeight = DISPLAY_HEIGHT,
  targetGap = TARGET_WHITESPACE_PX,
  angle = DIAGONAL_ANGLE,
  tiltAmp = TILT_AMP,
  compensateBakedRotation = true,
} = {}) {
  const n = placed.length;
  const tallest = Math.max(1, ...placed.map(stamp => stamp.height));
  const displayScale = displayHeight / tallest;
  const seedInt = hashSeed(seed);
  const baseRng = mulberry32(Math.imul(seedInt, 6971) + 313);

  const rawMasks = placed.map(extractBinaryMask);
  const ranked = rawMasks.map((mask, stampIndex) => ({ stampIndex, inkArea: mask.inkCount * displayScale * displayScale }))
    .sort((a, b) => b.inkArea - a.inkArea);
  const rankOf = new Map(ranked.map((entry, rank) => [entry.stampIndex, rank]));

  const templates = placed.map((stamp, stampIndex) => {
    const sign = stampIndex % 2 === 0 ? 1 : -1;
    const frac = 0.35 + baseRng() * 0.65;
    const visualRot = sign * frac * tiltAmp;
    const patternRot = round2(visualRot - (compensateBakedRotation ? stamp.rotation : 0) - angle);
    const sdf = buildStampSDF(rawMasks[stampIndex], displayScale, patternRot);
    return {
      stampIndex,
      rank: rankOf.get(stampIndex),
      patternRot,
      sdf,
      mass: Math.max(0.45, Math.sqrt(sdf.inkArea / 1400)),
    };
  });

  const halfG = targetGap * 0.56;
  const totalOwned = templates.reduce(
    (sum, t) => sum + t.sdf.inkArea + t.sdf.perimeter * halfG + Math.PI * halfG * halfG,
    0,
  );

  function relaxTorus(items, tileW, tileH, iters, startStep, endStep, softMul) {
    const softRange = targetGap * 2.7;
    const fx = new Float64Array(n);
    const fy = new Float64Array(n);
    const invMass = items.map(it => 1 / it.mass);

    for (let iter = 0; iter < iters; iter++) {
      fx.fill(0);
      fy.fill(0);
      const progress = iter / Math.max(1, iters - 1);
      const maxStep = startStep + (endStep - startStep) * progress;

      for (let i = 0; i < n; i++) {
        const a = items[i];
        for (let j = i + 1; j < n; j++) {
          const b = items[j];
          for (let wy = -1; wy <= 1; wy++) {
            for (let wx = -1; wx <= 1; wx++) {
              const dx = (b.cx - a.cx) + wx * tileW;
              const dy = (b.cy - a.cy) + wy * tileH;
              const c = pairContourContact(a.sdf, b.sdf, dx, dy, softRange);
              if (!c) continue;
              const mag = c.d < targetGap
                ? (targetGap - c.d) * 0.68 + 1.4
                : (1 - (c.d - targetGap) / (softRange - targetGap)) ** 2 * 3.8 * softMul;
              const px = c.nx * mag;
              const py = c.ny * mag;
              const wSum = invMass[i] + invMass[j];
              const wi = invMass[i] / wSum;
              const wj = invMass[j] / wSum;
              fx[i] -= px * wi * 2;
              fy[i] -= py * wi * 2;
              fx[j] += px * wj * 2;
              fy[j] += py * wj * 2;
            }
          }
        }
      }

      for (let i = 0; i < n; i++) {
        const len = Math.hypot(fx[i], fy[i]);
        if (len > 1e-4) {
          const step = Math.min(maxStep, len * 0.55);
          items[i].cx = ((items[i].cx + (fx[i] / len) * step) % tileW + tileW) % tileW;
          items[i].cy = ((items[i].cy + (fy[i] / len) * step) % tileH + tileH) % tileH;
        }
      }
    }
  }

  function evalState(items, tileW, tileH) {
    let minGap = Infinity;
    const maxReach = Math.max(targetGap * 5, Math.hypot(tileW, tileH));
    const nn = [];
    for (let i = 0; i < n; i++) {
      let best = maxReach;
      for (let j = 0; j < n; j++) {
        for (let wy = -1; wy <= 1; wy++) {
          for (let wx = -1; wx <= 1; wx++) {
            if (i === j && wx === 0 && wy === 0) continue;
            const dx = (items[j].cx - items[i].cx) + wx * tileW;
            const dy = (items[j].cy - items[i].cy) + wy * tileH;
            const c = pairContourContact(items[i].sdf, items[j].sdf, dx, dy, best);
            if (c && c.d < best) best = c.d;
          }
        }
      }
      if (best < minGap) minGap = best;
      nn.push(best);
    }
    const meanGap = nn.reduce((sum, v) => sum + v, 0) / n;
    const stdGap = Math.sqrt(nn.reduce((sum, v) => sum + (v - meanGap) ** 2, 0) / n);
    const gapCV = meanGap > 0.1 ? (stdGap / meanGap) * 100 : 100;
    return { minGap, meanGap, gapCV };
  }

  const trials = [
    { aspect: 1.08, salt: 11 },
    { aspect: 1.22, salt: 37 },
    { aspect: 0.94, salt: 73 },
    { aspect: 1.15, salt: 113 },
  ];

  let bestSolution = null;
  let bestScore = Infinity;

  for (const { aspect, salt } of trials) {
    const rng = mulberry32(Math.imul(seedInt, 1299709) + salt * 9973);
    const ordered = templates.slice().sort((a, b) => a.rank - b.rank);
    const perm = [];
    let lo = 0;
    let hi = ordered.length - 1;
    while (lo <= hi) {
      perm.push(ordered[lo++]);
      if (lo <= hi) perm.push(ordered[hi--]);
    }
    for (let i = perm.length - 1; i > 0; i--) {
      if (rng() < 0.45) {
        const j = Math.floor(rng() * (i + 1));
        [perm[i], perm[j]] = [perm[j], perm[i]];
      }
    }

    const tileArea = totalOwned * 1.44;
    let tileW = Math.sqrt(tileArea * aspect);
    let tileH = tileArea / tileW;

    const cols = 3;
    const rows = Math.ceil(n / cols);
    const items = perm.map((t, k) => {
      const gx = k % cols;
      const gy = Math.floor(k / cols);
      return {
        ...t,
        cx: (((gx + 0.5 + (rng() - 0.5) * 0.45) / cols) * tileW + tileW) % tileW,
        cy: (((gy + 0.5 + (rng() - 0.5) * 0.45) / rows) * tileH + tileH) % tileH,
      };
    });

    relaxTorus(items, tileW, tileH, 55, 10, 2.5, 1.0);

    let saved = items.map(it => ({ ...it }));
    let savedW = tileW;
    let savedH = tileH;
    let stats = evalState(items, tileW, tileH);

    for (let step = 0; step < 7; step++) {
      if (stats.minGap >= targetGap * 0.94) {
        saved = items.map(it => ({ ...it }));
        savedW = tileW;
        savedH = tileH;
        if (stats.minGap < targetGap * 1.06) break;
        const shrink = stats.minGap > targetGap * 1.35 ? 0.93 : 0.965;
        tileW *= shrink;
        tileH *= shrink;
        for (const it of items) { it.cx *= shrink; it.cy *= shrink; }
        relaxTorus(items, tileW, tileH, 32, 6, 1.5, 1.0);
        stats = evalState(items, tileW, tileH);
      } else {
        const grow = 1.045;
        tileW *= grow;
        tileH *= grow;
        for (const it of items) { it.cx *= grow; it.cy *= grow; }
        relaxTorus(items, tileW, tileH, 36, 6, 1.5, 1.0);
        stats = evalState(items, tileW, tileH);
      }
    }

    if (stats.minGap < targetGap * 0.92 && evalState(saved, savedW, savedH).minGap > stats.minGap) {
      tileW = savedW;
      tileH = savedH;
      for (let i = 0; i < n; i++) { items[i].cx = saved[i].cx; items[i].cy = saved[i].cy; }
    }

    relaxTorus(items, tileW, tileH, 48, 3.2, 0.45, 1.15);
    stats = evalState(items, tileW, tileH);
    const maxVoidR = measureToroidalVoid(items, tileW, tileH);

    const squeezePen = stats.minGap < targetGap * 0.92 ? (targetGap * 0.92 - stats.minGap) * 40 : 0;
    const score = squeezePen + maxVoidR * 1.6 + stats.gapCV * 0.42 + Math.abs(stats.meanGap - targetGap * 1.12) * 0.35;
    if (!bestSolution || score < bestScore) {
      bestScore = score;
      bestSolution = { tileW, tileH, items: items.map(it => ({ ...it })) };
    }
  }

  const width = round2(bestSolution.tileW / displayScale);
  const height = round2(bestSolution.tileH / displayScale);
  const placements = bestSolution.items
    .slice()
    .sort((a, b) => a.stampIndex - b.stampIndex)
    .map(it => ({
      stamp: it.stampIndex,
      x: Math.min(width, Math.max(0, round2(it.cx / displayScale))),
      y: Math.min(height, Math.max(0, round2(it.cy / displayScale))),
      rotation: it.patternRot,
    }));

  return { kind: 'diagonal', width, height, angle, placements };
}

module.exports = {
  DISPLAY_HEIGHT,
  TARGET_WHITESPACE_PX,
  DIAGONAL_ANGLE,
  TILT_AMP,
  packDiagonalTile,
};
