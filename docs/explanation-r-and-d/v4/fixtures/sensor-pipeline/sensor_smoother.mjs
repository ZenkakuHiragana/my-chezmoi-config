/**
 * sensor_smoother.mjs — Multi-option 1D sensor waveform preprocessing & smoothing pipeline.
 * Pure ES module (works in Node.js >= 20 and modern browsers without dependencies).
 */

export const DEFAULT_CONFIG = Object.freeze({
  spikeFilter: "none",     // "none" | "median3" | "clamp3sigma"
  method: "ema",           // "ema" | "sma" | "savgol5"
  alpha: 0.25,             // EMA smoothing factor in (0, 1]
  window: 5,               // SMA window size (odd integer >= 3)
  edgeMode: "reflect",     // "reflect" | "clamp" | "zero"
  zeroPhase: false,        // Forward-backward 2-pass filtering
  outputView: "smoothed",  // "smoothed" | "residual" | "metrics"
});

/**
 * Sample index with boundary extension policy.
 * @param {number[]} arr
 * @param {number} idx
 * @param {"reflect"|"clamp"|"zero"} edgeMode
 */
export function sampleAt(arr, idx, edgeMode) {
  const n = arr.length;
  if (n === 0) return 0;
  if (idx >= 0 && idx < n) return arr[idx];
  if (edgeMode === "zero") return 0;
  if (edgeMode === "clamp") return idx < 0 ? arr[0] : arr[n - 1];
  if (edgeMode === "reflect") {
    if (n === 1) return arr[0];
    let r = idx;
    while (r < 0 || r >= n) {
      if (r < 0) r = -r;
      if (r >= n) r = 2 * n - 2 - r;
    }
    return arr[r];
  }
  throw new RangeError(`Unknown edgeMode: ${edgeMode}`);
}

/**
 * Stage 1: Spike / outlier preprocessing.
 */
export function applySpikeFilter(signal, spikeFilter, edgeMode) {
  const n = signal.length;
  if (spikeFilter === "none" || n === 0) {
    return { values: signal.slice(), clippedIndices: [] };
  }
  if (spikeFilter === "median3") {
    const out = new Array(n);
    const clippedIndices = [];
    for (let i = 0; i < n; i++) {
      const a = sampleAt(signal, i - 1, edgeMode);
      const b = signal[i];
      const c = sampleAt(signal, i + 1, edgeMode);
      const med = a <= b
        ? (b <= c ? b : (a <= c ? c : a))
        : (a <= c ? a : (b <= c ? c : b));
      out[i] = med;
      if (Math.abs(med - b) > 1e-12) clippedIndices.push(i);
    }
    return { values: out, clippedIndices };
  }
  if (spikeFilter === "clamp3sigma") {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += signal[i];
    const mean = sum / n;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const d = signal[i] - mean;
      sq += d * d;
    }
    const sigma = Math.sqrt(sq / n);
    if (sigma === 0) return { values: signal.slice(), clippedIndices: [] };
    const lo = mean - 3 * sigma;
    const hi = mean + 3 * sigma;
    const out = new Array(n);
    const clippedIndices = [];
    for (let i = 0; i < n; i++) {
      let v = signal[i];
      if (v < lo) { v = lo; clippedIndices.push(i); }
      else if (v > hi) { v = hi; clippedIndices.push(i); }
      out[i] = v;
    }
    return { values: out, clippedIndices };
  }
  throw new RangeError(`Unknown spikeFilter: ${spikeFilter}`);
}

/**
 * Stage 2 kernels (single pass).
 */
export function smoothEMAOnce(signal, alpha, edgeMode) {
  const n = signal.length;
  if (n === 0) return [];
  const out = new Array(n);
  // Note: edgeMode affects EMA initial state!
  // "zero" starts from y[-1]=0, causing startup ramp toward signal[0].
  // "clamp" or "reflect" initializes y[0]=signal[0].
  let prev = edgeMode === "zero" ? 0 : signal[0];
  for (let i = 0; i < n; i++) {
    prev = alpha * signal[i] + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

export function smoothSMAOnce(signal, windowSize, edgeMode) {
  const n = signal.length;
  if (n === 0) return [];
  const half = (windowSize - 1) >> 1;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -half; k <= half; k++) {
      acc += sampleAt(signal, i + k, edgeMode);
    }
    out[i] = acc / windowSize;
  }
  return out;
}

// 5-point quadratic Savitzky-Golay weights: [-3, 12, 17, 12, -3] / 35
export const SAVGOL5_WEIGHTS = Object.freeze([-3 / 35, 12 / 35, 17 / 35, 12 / 35, -3 / 35]);

export function smoothSavGol5Once(signal, edgeMode) {
  const n = signal.length;
  if (n === 0) return [];
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -2; k <= 2; k++) {
      acc += SAVGOL5_WEIGHTS[k + 2] * sampleAt(signal, i + k, edgeMode);
    }
    out[i] = acc;
  }
  return out;
}

function runSinglePass(signal, cfg) {
  if (cfg.method === "ema") return smoothEMAOnce(signal, cfg.alpha, cfg.edgeMode);
  if (cfg.method === "sma") return smoothSMAOnce(signal, cfg.window, cfg.edgeMode);
  if (cfg.method === "savgol5") return smoothSavGol5Once(signal, cfg.edgeMode);
  throw new RangeError(`Unknown method: ${cfg.method}`);
}

export function validateConfig(userConfig = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...userConfig };
  if (!["none", "median3", "clamp3sigma"].includes(cfg.spikeFilter)) {
    throw new RangeError(`Invalid spikeFilter: ${cfg.spikeFilter}`);
  }
  if (!["ema", "sma", "savgol5"].includes(cfg.method)) {
    throw new RangeError(`Invalid method: ${cfg.method}`);
  }
  if (!["reflect", "clamp", "zero"].includes(cfg.edgeMode)) {
    throw new RangeError(`Invalid edgeMode: ${cfg.edgeMode}`);
  }
  if (!["smoothed", "residual", "metrics"].includes(cfg.outputView)) {
    throw new RangeError(`Invalid outputView: ${cfg.outputView}`);
  }
  if (typeof cfg.alpha !== "number" || !Number.isFinite(cfg.alpha) || cfg.alpha <= 0 || cfg.alpha > 1) {
    throw new RangeError(`alpha must be in (0, 1], got ${cfg.alpha}`);
  }
  if (!Number.isInteger(cfg.window) || cfg.window < 3 || cfg.window % 2 === 0) {
    throw new RangeError(`window must be an odd integer >= 3, got ${cfg.window}`);
  }
  cfg.zeroPhase = Boolean(cfg.zeroPhase);
  return cfg;
}

/**
 * Full pipeline entry point.
 * @param {number[]} rawSignal
 * @param {Partial<typeof DEFAULT_CONFIG>} userConfig
 * @param {number[]|null} referenceClean Optional ground-truth clean waveform for diagnostics
 */
export function runPipeline(rawSignal, userConfig = {}, referenceClean = null) {
  if (!Array.isArray(rawSignal)) throw new TypeError("rawSignal must be an array");
  for (let i = 0; i < rawSignal.length; i++) {
    if (typeof rawSignal[i] !== "number" || !Number.isFinite(rawSignal[i])) {
      throw new RangeError(`rawSignal[${i}] must be a finite number`);
    }
  }
  const cfg = validateConfig(userConfig);
  const trace = [];

  // Stage 1: Spike preprocessing
  const pre = applySpikeFilter(rawSignal, cfg.spikeFilter, cfg.edgeMode);
  trace.push({
    stage: "preprocess",
    branch: cfg.spikeFilter,
    modifiedCount: pre.clippedIndices.length,
  });

  // Stage 2: Forward pass
  const forward = runSinglePass(pre.values, cfg);
  trace.push({
    stage: "smooth_forward",
    branch: cfg.method,
    edgeMode: cfg.edgeMode,
    param: cfg.method === "ema" ? `alpha=${cfg.alpha}` : cfg.method === "sma" ? `window=${cfg.window}` : "5pt-quad",
  });

  // Stage 3: Optional backward pass (zero-phase / filtfilt-style)
  // Note: For EMA this removes phase lag and squares magnitude response |H(w)|^2.
  // For symmetric FIR kernels (SMA, SavGol5), phase lag was already 0,
  // so zeroPhase=true applies a second symmetric pass (equivalent to kernel self-convolution).
  let smoothed;
  if (cfg.zeroPhase) {
    const rev = forward.slice().reverse();
    const back = runSinglePass(rev, cfg);
    smoothed = back.reverse();
    trace.push({
      stage: "smooth_backward",
      branch: `${cfg.method}_reverse`,
      note: cfg.method === "ema" ? "cancels_phase_lag" : "doubles_symmetric_pass",
    });
  } else {
    smoothed = forward;
    trace.push({ stage: "smooth_backward", branch: "skipped" });
  }

  // Stage 4: Residual & diagnostics
  const n = rawSignal.length;
  const residual = new Array(n);
  for (let i = 0; i < n; i++) residual[i] = rawSignal[i] - smoothed[i];

  const metrics = computeMetrics(rawSignal, smoothed, referenceClean);
  trace.push({ stage: "output", branch: cfg.outputView });

  return {
    config: cfg,
    preprocessed: pre.values,
    clippedIndices: pre.clippedIndices,
    smoothed,
    residual,
    metrics,
    trace,
  };
}

export function computeMetrics(raw, smoothed, refClean = null) {
  const n = raw.length;
  if (n === 0) {
    return { rmsResidual: 0, rmseToRef: null, peakIndexRaw: -1, peakIndexOut: -1, peakShift: 0, edgeDropStart: 0, edgeDropEnd: 0 };
  }
  let sqRes = 0;
  let sqRef = 0;
  let peakRaw = 0;
  let peakOut = 0;
  const ref = refClean && refClean.length === n ? refClean : null;
  for (let i = 0; i < n; i++) {
    const r = raw[i] - smoothed[i];
    sqRes += r * r;
    if (ref) {
      const e = smoothed[i] - ref[i];
      sqRef += e * e;
    }
    if ((ref ? ref[i] : raw[i]) > (ref ? ref[peakRaw] : raw[peakRaw])) peakRaw = i;
    if (smoothed[i] > smoothed[peakOut]) peakOut = i;
  }
  const baseStart = ref ? ref[0] : raw[0];
  const baseEnd = ref ? ref[n - 1] : raw[n - 1];
  return {
    rmsResidual: Math.sqrt(sqRes / n),
    rmseToRef: ref ? Math.sqrt(sqRef / n) : null,
    peakIndexRaw: peakRaw,
    peakIndexOut: peakOut,
    peakShift: peakOut - peakRaw,
    edgeDropStart: smoothed[0] - baseStart,
    edgeDropEnd: smoothed[n - 1] - baseEnd,
  };
}

/**
 * Deterministic benchmark waveform (N = 64):
 * Smooth Gaussian peak + slow baseline offset (+2.0) + mild periodic ripple + 2 sharp outlier spikes.
 */
export function makeBenchmarkSignal(n = 64) {
  const clean = new Array(n);
  const raw = new Array(n);
  for (let i = 0; i < n; i++) {
    const g = 3.2 * Math.exp(-0.5 * Math.pow((i - 28) / 5.0, 2));
    const base = 2.0 + 0.35 * Math.sin((2 * Math.PI * i) / 48);
    clean[i] = base + g;
    // Deterministic high-frequency sensor ripple (pseudo-noise)
    const ripple = 0.22 * Math.sin(1.9 * i + 0.4) + 0.14 * Math.cos(3.1 * i - 0.7);
    raw[i] = clean[i] + ripple;
  }
  // Inject 2 impulsive spikes: one positive at i=14, one negative at i=46
  raw[14] += 5.5;
  raw[46] -= 4.2;
  return { clean, raw, spikeIndices: [14, 46] };
}
