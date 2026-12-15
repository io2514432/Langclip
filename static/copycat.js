/* Copy_Cat 3축 말소리 쉐도잉 채점 엔진 (Langclip 통합용)
 * - 서버 부하 0% · 브라우저 Web Audio PCM 기반 즉시 채점
 * - 축 구성: 억양(Pitch, YIN 40%) · 리듬(Timing, 35%) · 강약(Energy, 25%)
 */
(function (global) {
  "use strict";

  const GAP = -1e6;
  const VOICED_FLOOR = -1e5;
  const SILENCE_PEAK = 0.006;
  const FLAT_RATIO = 1.8;

  const YIN_WIN_MS = 50;
  const YIN_SILENCE_RMS = 0.02;
  const YIN_THRESH = 0.20;
  const YIN_REJECT = 0.35;
  const YIN_MIN_HZ = 65.0;
  const YIN_MAX_HZ = 420.0;

  const CURVE_PTS = [
    [0.00, 0],
    [0.20, 12],
    [0.40, 38],
    [0.55, 60],
    [0.70, 82],
    [0.80, 92],
    [0.90, 98],
    [1.00, 100],
  ];

  const REF_CACHE = new Map();
  const REF_CACHE_MAX = 60;

  function clamp01(v) {
    return v <= 0 ? 0 : v >= 1 ? 1 : v;
  }

  function median(vals) {
    if (!vals.length) return 0;
    const s = vals.slice().sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function peakOf(arr) {
    if (!arr || !arr.length) return 0;
    let p = 0;
    for (let i = 0; i < arr.length; i++) if (arr[i] > p) p = arr[i];
    return p;
  }

  /* ---------------- 1. 말소리 튜닝 YIN + RMS 추출 ---------------- */
  function yinFrame(win, sr) {
    const n = win.length;
    if (n < 64) return 0.0;
    let sumSq = 0;
    for (let i = 0; i < n; i++) sumSq += win[i] * win[i];
    if (Math.sqrt(sumSq / n) < YIN_SILENCE_RMS) return 0.0;

    const maxLag = Math.min(n - 2, Math.round(sr / YIN_MIN_HZ));
    const minLag = Math.max(2, Math.round(sr / YIN_MAX_HZ));
    if (maxLag <= minLag) return 0.0;

    const cmnd = new Float64Array(maxLag + 1);
    cmnd[0] = 1.0;
    let runningSum = 0.0;
    for (let tau = 1; tau <= maxLag; tau++) {
      let d = 0.0;
      const lim = n - tau;
      for (let j = 0; j < lim; j++) {
        const diff = win[j] - win[j + tau];
        d += diff * diff;
      }
      runningSum += d;
      cmnd[tau] = runningSum === 0 ? 1.0 : (d * tau) / runningSum;
    }

    let tau = -1;
    for (let t = minLag; t <= maxLag; t++) {
      if (cmnd[t] < YIN_THRESH) {
        while (t + 1 <= maxLag && cmnd[t + 1] < cmnd[t]) t++;
        tau = t;
        break;
      }
    }
    if (tau < 0) {
      let best = minLag;
      for (let t = minLag + 1; t <= maxLag; t++) {
        if (cmnd[t] < cmnd[best]) best = t;
      }
      if (cmnd[best] > YIN_REJECT) return 0.0;
      tau = best;
    }

    let period = tau;
    if (tau > 0 && tau < maxLag) {
      const s0 = cmnd[tau - 1], s1 = cmnd[tau], s2 = cmnd[tau + 1];
      const denom = s0 + s2 - 2 * s1;
      if (denom !== 0) period = tau + (s0 - s2) / (2 * denom);
    }
    if (period < 1) return 0.0;
    const freq = sr / period;
    if (freq < YIN_MIN_HZ || freq > YIN_MAX_HZ) return 0.0;
    return freq;
  }

  function median3(v) {
    if (v.length < 3) return v.slice();
    const out = v.slice();
    for (let i = 1; i < v.length - 1; i++) {
      const a = v[i - 1], b = v[i], c = v[i + 1];
      if (b > 0 && a <= 0 && c <= 0) {
        out[i] = 0.0;
      } else if (a > 0 && b > 0 && c > 0) {
        out[i] = a < b
          ? (b < c ? b : (a < c ? c : a))
          : (b > c ? b : (a > c ? c : a));
      }
    }
    return out;
  }

  function extractPitch(mono, sr) {
    const winSamp = Math.max(1, Math.round((sr * YIN_WIN_MS) / 1000));
    const raw = [];
    for (let start = 0; start < mono.length; start += winSamp) {
      const end = Math.min(start + winSamp, mono.length);
      raw.push(yinFrame(mono.subarray(start, end), sr));
    }
    // 발화 중앙값 기준 옥타브 이상치 교정 (하모닉 튐 억제)
    const voiced = raw.filter((f) => f > 0);
    if (voiced.length >= 3) {
      const medF0 = median(voiced);
      for (let i = 0; i < raw.length; i++) {
        const f = raw[i];
        if (f <= 0) continue;
        if (f > medF0 * 1.65 && f * 0.5 >= YIN_MIN_HZ) raw[i] = f * 0.5;
        else if (f < medF0 * 0.60 && f * 2.0 <= YIN_MAX_HZ) raw[i] = f * 2.0;
      }
    }
    return median3(raw);
  }

  function extractEnergy(mono, sr) {
    const winSamp = Math.max(1, Math.round((sr * YIN_WIN_MS) / 1000));
    if (winSamp <= 0) return [];
    const raw = [];
    for (let start = 0; start < mono.length; start += winSamp) {
      const end = Math.min(start + winSamp, mono.length);
      let s = 0;
      for (let i = start; i < end; i++) s += mono[i] * mono[i];
      raw.push(Math.sqrt(s / Math.max(1, end - start)));
    }
    return raw;
  }

  function getRefFeatures(refMono, refSr, cacheKey) {
    if (cacheKey && REF_CACHE.has(cacheKey)) {
      return REF_CACHE.get(cacheKey);
    }
    const feats = {
      pitch: extractPitch(refMono, refSr),
      energy: extractEnergy(refMono, refSr),
    };
    if (cacheKey) {
      if (REF_CACHE.size >= REF_CACHE_MAX) {
        const firstKey = REF_CACHE.keys().next().value;
        REF_CACHE.delete(firstKey);
      }
      REF_CACHE.set(cacheKey, feats);
    }
    return feats;
  }

  /* ---------------- 2. 무음/어뷰징 가드 ---------------- */
  function isFlatLine(energy) {
    if (!energy || energy.length < 8) return false;
    const sorted = energy.slice().sort((a, b) => a - b);
    const lo = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.05))];
    const hi = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.90))];
    return hi < lo * FLAT_RATIO + 1e-4;
  }

  function voicedRatio(pitch) {
    if (!pitch.length) return 0;
    let n = 0;
    for (let i = 0; i < pitch.length; i++) if (pitch[i] > 0) n++;
    return n / pitch.length;
  }

  function isSilent(pitch, energy) {
    if (energy && energy.length) {
      if (peakOf(energy) < SILENCE_PEAK) return true;
      if (isFlatLine(energy)) return true;
      return false;
    }
    if (!pitch.length) return true;
    return voicedRatio(pitch) < 0.30;
  }

  function trimSilence(pitch) {
    let s = 0, e = pitch.length;
    while (s < e && pitch[s] <= 0) s++;
    while (e > s && pitch[e - 1] <= 0) e--;
    return pitch.slice(s, e);
  }

  /* ---------------- 3. 억양(Pitch, 40%) ---------------- */
  function centeredCents(hz) {
    if (!hz.length) return [];
    const voiced = hz.filter((f) => f > 0);
    if (!voiced.length) return hz.map(() => GAP);
    const medF0 = median(voiced);
    // 누적 옥타브 시프트 없이 중앙값 대비 상대 cents를 직접 계산 (후반부 +1200c 왜곡 방지)
    return hz.map((f) => (f > 0 ? 1200.0 * Math.log2(f / medF0) : GAP));
  }

  function voicedStd(v) {
    let n = 0, mean = 0;
    for (let i = 0; i < v.length; i++) {
      if (v[i] < VOICED_FLOOR) continue;
      n++; mean += v[i];
    }
    if (n < 2) return 0;
    mean /= n;
    let s = 0;
    for (let i = 0; i < v.length; i++) {
      if (v[i] < VOICED_FLOOR) continue;
      const d = v[i] - mean;
      s += d * d;
    }
    return s > 0 ? Math.sqrt(s / n) : 0;
  }

  function pitchCost(a, b) {
    const av = a > VOICED_FLOOR, bv = b > VOICED_FLOOR;
    if (!av && !bv) return 0;
    if (av !== bv) return 400;
    return Math.abs(a - b);
  }

  function alignContours(a, b) {
    const n = a.length, m = b.length;
    if (!n || !m) return [];
    const runAlign = (band) => {
      const dtw = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity));
      const ptr = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
      dtw[0][0] = 0;
      for (let i = 1; i <= n; i++) {
        const j0 = band < 0 ? 1 : Math.max(1, i - band);
        const j1 = band < 0 ? m : Math.min(m, i + band);
        for (let j = j0; j <= j1; j++) {
          const diag = dtw[i - 1][j - 1];
          const up = dtw[i - 1][j];
          const left = dtw[i][j - 1];
          let best = diag, dir = 0;
          if (up < best) { best = up; dir = 1; }
          if (left < best) { best = left; dir = 2; }
          dtw[i][j] = pitchCost(a[i - 1], b[j - 1]) + best;
          ptr[i][j] = dir;
        }
      }
      if (!Number.isFinite(dtw[n][m])) return null;
      const pairs = [];
      let i = n, j = m;
      while (i > 0 && j > 0) {
        pairs.push([a[i - 1], b[j - 1]]);
        const dir = ptr[i][j];
        if (dir === 1) i--;
        else if (dir === 2) j--;
        else { i--; j--; }
      }
      pairs.reverse();
      return pairs;
    };
    const longer = Math.max(n, m);
    const band = Math.abs(n - m) + Math.max(2, Math.round(longer * 0.20));
    return runAlign(band) || runAlign(-1) || [];
  }

  function pearson(x, y) {
    const n = Math.min(x.length, y.length);
    if (n < 3) return null;
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; }
    mx /= n; my /= n;
    let num = 0, vx = 0, vy = 0;
    for (let i = 0; i < n; i++) {
      const dx = x[i] - mx, dy = y[i] - my;
      num += dx * dy; vx += dx * dx; vy += dy * dy;
    }
    if (vx < 1e-8 || vy < 1e-8) return null;
    return Math.max(-1, Math.min(1, num / Math.sqrt(vx * vy)));
  }

  function ranksOf(v) {
    const order = Array.from({ length: v.length }, (_, i) => i).sort((i, j) => v[i] - v[j]);
    const ranks = new Array(v.length).fill(0);
    let i = 0;
    while (i < order.length) {
      let j = i;
      while (j + 1 < order.length && v[order[j + 1]] === v[order[i]]) j++;
      const avg = (i + j) / 2;
      for (let k = i; k <= j; k++) ranks[order[k]] = avg;
      i = j + 1;
    }
    return ranks;
  }

  function pitchScore(targetHz, playerHz) {
    const tc = centeredCents(trimSilence(targetHz));
    const pc = centeredCents(trimSilence(playerHz));
    if (!tc.length || !pc.length) return { score: 0, tc, pc };
    const pairs = alignContours(tc, pc);
    if (!pairs.length) return { score: 0, tc, pc };

    const tol = 150.0;
    const maxErr = 550.0;
    let sum = 0, n = 0, voiced = 0, overlap = 0;
    const ax = [], bx = [];
    for (let i = 0; i < pairs.length; i++) {
      const a = pairs[i][0], b = pairs[i][1];
      if (a <= VOICED_FLOOR) continue;
      n++; voiced++;
      if (b <= VOICED_FLOOR) continue;
      overlap++;
      ax.push(a); bx.push(b);
      const err = Math.abs(a - b);
      let s = 0;
      if (err <= tol) s = 1;
      else if (err < maxErr) s = Math.pow((maxErr - err) / (maxErr - tol), 1.5);
      sum += s;
    }
    if (n === 0 || voiced === 0) return { score: 0, tc, pc };

    const frames = (sum / n) * (overlap / voiced);
    const aStd = voicedStd(ax), bStd = voicedStd(bx);
    let agr = 1.0;
    if (ax.length >= 3) {
      if (aStd < 70 && bStd < 70) agr = 1.0;
      else if (aStd < 70 || bStd < 70) agr = 0.25;
      else {
        const corr = pearson(ranksOf(ax), ranksOf(bx));
        agr = corr === null ? 1.0 : 0.45 + 0.55 * Math.max(0, corr);
      }
    }
    const stdR = aStd < 80 ? 1.0 : Math.min(1.0, bStd / (aStd * 0.75));
    const score = clamp01(frames * agr * (0.75 + 0.25 * stdR));
    return { score, tc, pc };
  }

  function staticMul(tc, pc) {
    if (!tc.length || !pc.length) return 1;
    const tStd = voicedStd(tc);
    if (tStd <= 200) return 1;
    const r = voicedStd(pc) / tStd;
    if (r <= 0.15) return 0.30;
    if (r >= 0.50) return 1;
    return 0.30 + (0.70 * (r - 0.15)) / 0.35;
  }

  /* ---------------- 4. 리듬(Timing, 35%) + 강약(Energy, 25%) ---------------- */
  function trimEnds(env, floor) {
    if (!env.length) return env;
    let s = 0, e = env.length;
    while (s < e && env[s] < floor) s++;
    while (e > s && env[e - 1] < floor) e--;
    return s >= e ? env : env.slice(s, e);
  }

  function trimRelative(rms) {
    if (!rms.length) return [];
    const peak = peakOf(rms);
    if (peak < SILENCE_PEAK) return [];
    return trimEnds(rms, peak * 0.08);
  }

  function maskFloor(energy, ratio) {
    const peak = peakOf(energy);
    if (peak <= 0) return energy.map(() => false);
    const floor = peak * ratio;
    return energy.map((v) => v >= floor);
  }

  function activeRatio(target, player, rate) {
    const r = (typeof rate === "number" && rate > 0 && rate <= 2) ? rate : 1.0;
    const ta = maskFloor(target, 0.15).filter(Boolean).length / r;
    const pa = maskFloor(player, 0.15).filter(Boolean).length;
    if (ta === 0) return pa === 0 ? 1 : 0;
    return pa / ta;
  }

  function lengthMul(ratio) {
    if (ratio >= 0.75 && ratio <= 1.35) return 1;
    if (ratio >= 0.5 && ratio < 0.75) return 0.7 + (0.3 * (ratio - 0.5)) / 0.25;
    if (ratio > 1.35 && ratio <= 2.0) return 1.0 - (0.3 * (ratio - 1.35)) / 0.65;
    return 0.5;
  }

  function burstSimilarity(a, b) {
    const bursts = (env) => {
      const peak = peakOf(env);
      if (peak <= 0) return 0;
      const floor = peak * 0.4;
      let count = 0, inside = false;
      for (let i = 0; i < env.length; i++) {
        if (env[i] >= floor) { if (!inside) { inside = true; count++; } }
        else inside = false;
      }
      return count;
    };
    const x = bursts(a), y = bursts(b);
    if (x === 0 && y === 0) return 1;
    const hi = Math.max(x, y);
    return hi === 0 ? 1 : Math.min(x, y) / hi;
  }

  function iouScore(a, b) {
    const n = Math.max(a.length, b.length);
    if (n === 0) return 1;
    const res = (v) => Array.from({ length: n }, (_, i) => v[Math.min(v.length - 1, Math.floor((i * v.length) / n))]);
    const dil = (v, r) => {
      const out = v.slice();
      for (let i = 0; i < v.length; i++) if (v[i]) {
        for (let k = Math.max(0, i - r); k <= Math.min(v.length - 1, i + r); k++) out[k] = true;
      }
      return out;
    };
    // ±1 프레임(±50ms) 허용
    const aa = dil(res(a), 1), bb = dil(res(b), 1);
    let inter = 0, union = 0;
    for (let i = 0; i < n; i++) {
      if (aa[i] || bb[i]) union++;
      if (aa[i] && bb[i]) inter++;
    }
    return union === 0 ? 1 : inter / union;
  }

  function activeSpanSec(rms) {
    const pk = peakOf(rms);
    if (pk <= 0) return [0, 0];
    const fl = pk * 0.25;
    let first = -1, last = -1;
    for (let i = 0; i < rms.length; i++) {
      if (rms[i] >= fl) {
        if (first < 0) first = i;
        last = i;
      }
    }
    const secPerFrame = YIN_WIN_MS / 1000;
    return first < 0 ? [0, 0] : [first * secPerFrame, last * secPerFrame];
  }

  function timingScore(targetRaw, playerRaw, padSec, rate) {
    const r = (typeof rate === "number" && rate > 0 && rate <= 2) ? rate : 1.0;
    const tr = trimRelative(targetRaw);
    const pr = trimRelative(playerRaw);
    if (!tr.length || !pr.length) return 0;

    const iou = iouScore(maskFloor(tr, 0.40), maskFloor(pr, 0.40));
    const dur = lengthMul(activeRatio(targetRaw, playerRaw, r));
    const bursts = burstSimilarity(tr, pr);

    const pad = padSec > 0 ? padSec : 0;
    const [t0, t1] = activeSpanSec(targetRaw);
    const [p0, p1] = activeSpanSec(playerRaw);
    const onsetErr = Math.abs(p0 - (t0 / r + pad));
    const endErr = Math.abs(p1 - (t1 / r + pad));
    const syncErr = 0.5 * (onsetErr + endErr);
    const sync = Math.exp(-Math.max(0, syncErr - 0.08) / 0.25);

    return clamp01(0.38 * iou + 0.18 * dur + 0.14 * bursts + 0.30 * sync);
  }

  function centerDb(rms) {
    if (!rms.length) return [];
    const db = rms.map((v) => 20.0 * Math.log10(Math.max(v, 1e-8)));
    const mid = median(db);
    return db.map((v) => v - mid);
  }

  function spanOf(v) {
    if (v.length < 2) return 0;
    const s = v.slice().sort((a, b) => a - b);
    const lo = s[Math.min(s.length - 1, Math.floor(s.length * 0.1))];
    const hi = s[Math.min(s.length - 1, Math.floor(s.length * 0.9))];
    return hi - lo;
  }

  function madOf(x, y) {
    const n = Math.min(x.length, y.length);
    if (!n) return 99;
    let s = 0;
    for (let i = 0; i < n; i++) s += Math.abs(x[i] - y[i]);
    return s / n;
  }

  function alignEnergy(a, b) {
    const n = a.length, m = b.length;
    if (!n || !m) return { ax: [], bx: [] };
    const runAlign = (band) => {
      const dtw = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity));
      const ptr = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
      dtw[0][0] = 0;
      for (let i = 1; i <= n; i++) {
        const j0 = band < 0 ? 1 : Math.max(1, i - band);
        const j1 = band < 0 ? m : Math.min(m, i + band);
        for (let j = j0; j <= j1; j++) {
          const diag = dtw[i - 1][j - 1];
          const up = dtw[i - 1][j];
          const left = dtw[i][j - 1];
          let best = diag, dir = 0;
          if (up < best) { best = up; dir = 1; }
          if (left < best) { best = left; dir = 2; }
          dtw[i][j] = Math.abs(a[i - 1] - b[j - 1]) + best;
          ptr[i][j] = dir;
        }
      }
      if (!Number.isFinite(dtw[n][m])) return null;
      const ax = [], bx = [];
      let i = n, j = m;
      while (i > 0 && j > 0) {
        ax.push(a[i - 1]);
        bx.push(b[j - 1]);
        const dir = ptr[i][j];
        if (dir === 1) i--;
        else if (dir === 2) j--;
        else { i--; j--; }
      }
      ax.reverse();
      bx.reverse();
      return { ax, bx };
    };
    const longer = Math.max(n, m);
    const band = Math.abs(n - m) + Math.max(2, Math.round(longer * 0.15));
    return runAlign(band) || runAlign(-1) || { ax: [], bx: [] };
  }

  function energyScore(targetRaw, playerRaw) {
    const t = centerDb(trimRelative(targetRaw));
    const p = centerDb(trimRelative(playerRaw));
    if (!t.length || !p.length) return 0;
    const { ax, bx } = alignEnergy(t, p);
    if (!ax.length) return 0;
    const corr = pearson(ax, bx);
    const madTerm = Math.exp(-madOf(ax, bx) / 6.0);
    const base = corr === null ? madTerm : 0.55 * Math.max(0, corr) + 0.45 * madTerm;
    const ra = spanOf(t), rb = spanOf(p);
    const rangeSim = ra + rb < 1e-6 ? 1.0 : Math.min(ra, rb) / Math.max(ra, rb);
    return clamp01(0.85 * base + 0.15 * rangeSim);
  }

  function feelCurve(raw) {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    const x = raw > 1 ? 1.0 : raw;
    for (let i = 1; i < CURVE_PTS.length; i++) {
      const x1 = CURVE_PTS[i][0];
      if (x <= x1) {
        const x0 = CURVE_PTS[i - 1][0], y0 = CURVE_PTS[i - 1][1], y1 = CURVE_PTS[i][1];
        const t = x1 === x0 ? 0 : (x - x0) / (x1 - x0);
        return y0 + t * (y1 - y0);
      }
    }
    return 100.0;
  }

  /* ---------------- 5. 외부 진입점 ---------------- */
  function judgeSpeech(refMono, refSr, takeMono, takeSr, opts) {
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    const o = opts || {};
    const padSec = typeof o.padSec === "number" ? o.padSec : 0.5;
    const rate = (typeof o.rate === "number" && o.rate > 0 && o.rate <= 2) ? o.rate : 1.0;
    const cacheKey = o.cacheKey || "";

    const ref = getRefFeatures(refMono, refSr, cacheKey);
    const takePitch = extractPitch(takeMono, takeSr);
    const takeEnergy = extractEnergy(takeMono, takeSr);
    const elapsed = () => Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);

    if (isSilent(takePitch, takeEnergy)) {
      return {
        score: 0,
        pitch: 0,
        timing: 0,
        energy: 0,
        tc: centeredCents(trimSilence(ref.pitch)),
        pc: [],
        raw: 0,
        ms: elapsed(),
        reason: "silent",
      };
    }

    const p = pitchScore(ref.pitch, takePitch);
    const tScore = timingScore(ref.energy, takeEnergy, padSec, rate);
    const eScore = energyScore(ref.energy, takeEnergy);

    let raw = 0.40 * p.score + 0.35 * tScore + 0.25 * eScore;
    raw *= staticMul(p.tc, p.pc);
    if (Math.min(p.score, tScore, eScore) < 0.15) {
      raw = Math.min(raw, 0.45);
    }

    const score = Math.max(0, Math.min(100, Math.round(feelCurve(raw))));
    return {
      score,
      pitch: Math.round(p.score * 100),
      timing: Math.round(tScore * 100),
      energy: Math.round(eScore * 100),
      tc: p.tc,
      pc: p.pc,
      raw,
      ms: elapsed(),
    };
  }

  global.CopyCatScorer = {
    judgeSpeech,
    extractPitch,
    extractEnergy,
    centeredCents,
    clearCache: () => REF_CACHE.clear(),
  };
})(typeof window !== "undefined" ? window : globalThis);
