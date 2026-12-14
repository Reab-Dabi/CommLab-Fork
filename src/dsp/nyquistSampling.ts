import { evaluateCTSignal, type CTSignalParams } from './continuousTime';
import { fftInPlace, nextPowerOfTwo } from './fft';
import { computeHilbertTransform } from './hilbert';
import type { LabInputSource } from '../components/MediaInputPanel';

export type SamplingConditionStatus = 'oversampling' | 'critical' | 'undersampling';
export type ReconstructionMethod = 'sinc' | 'linear' | 'zoh';

export interface BandwidthAnalysisResult {
  fundamentalHz: number;
  fmaxHz: number;
  componentFrequenciesHz: number[];
  sourceLabel: string;
}

export interface DiscreteSamplePoint {
  n: number;
  tSec: number;
  value: number;
}

export interface AliasComponentSummary {
  originalFreqHz: number;
  apparentAliasFreqHz: number;
  isAliased: boolean;
  foldingOrderK: number;
}

export interface SpectralReplicaCurve {
  orderK: number;
  label: string;
  magnitude: number[];
}

export interface NyquistAliasingResult {
  fs: number;
  tsSec: number;
  nyquistFreqHz: number; // fN = fs / 2
  fmaxHz: number;
  fundamentalHz: number;
  nyquistRateHz: number; // 2 * fmax
  samplingRatio: number; // fs / (2 * fmax)
  status: SamplingConditionStatus;
  statusLabel: string;
  statusColor: 'green' | 'yellow' | 'red';
  reconstructionMethod: ReconstructionMethod;
  tContinuous: number[];
  xContinuous: number[];
  xReconstructed: number[];
  reconstructionError: number[];
  reconstructionRmse: number;
  reconstructionCorrelation: number;
  sampleIndices: number[];
  tSamples: number[];
  xSamples: number[];
  sampleCount: number;
  tStartSec: number;
  tEndSec: number;
  apparentAliasFreqHz: number;
  aliasComponents: AliasComponentSummary[];
  specFreqs: number[];
  specOrigMag: number[];
  specReplicasSumMag: number[];
  specOverlapMag: number[];
  spectralReplicas: SpectralReplicaCurve[];
  specPlotSpanHz: number;
  educationalExplanation: string;
}

export interface InteractiveDftBin {
  k: number;
  freqHz: number;
  magnitude: number;
  phaseDeg: number;
  included: boolean;
}

export type DftFilterPreset =
  | 'all'
  | 'lowpass'
  | 'highpass'
  | 'bandpass'
  | 'bandstop'
  | 'top-k'
  | 'custom';

export interface InteractiveDftConfig {
  preset: DftFilterPreset;
  lowCutoffHz: number;
  highCutoffHz: number;
  topKCount: number;
  excludedPositiveBins: number[]; // positive bin indices 0..N/2 manually toggled off
}

export interface InteractiveDftResult {
  fftSize: number;
  fs: number;
  dfHz: number;
  nyquistFreqHz: number;
  bins: InteractiveDftBin[];
  freqsSigned: number[];
  magOrigSigned: number[];
  phaseOrigSignedDeg: number[];
  magFilteredSigned: number[];
  t: number[];
  original: number[];
  reconstructed: number[];
  errorSignal: number[];
  mse: number;
  rmse: number;
  maxAbsError: number;
  snrDb: number;
  correlation: number;
  activeBinCount: number;
  totalPositiveBins: number;
}

export interface UnifiedSignalPipelineResult {
  tOriginal: number[];
  xOriginal: number[];
  tSampled: number[];
  xSampled: number[];
  sampleIndices: number[];
  fs: number;
  tsSec: number;
  nyquistFreqHz: number;
  dft: InteractiveDftResult;
  hilbert: {
    t: number[];
    original: number[];
    hilbertImag: number[];
    analyticReal: number[]; // Re{x_a[n]} -> exact recovery of x[n]
    analyticImag: number[]; // Im{x_a[n]} -> H{x[n]}
    hilbertRecoveryError: number[];
    hilbertRecoveryRmse: number;
    instAmplitude: number[];
    instPhaseDeg: number[];
    instFreqHz: number[];
  };
}

function sinc(x: number): number {
  if (Math.abs(x) < 1e-9) return 1;
  const px = Math.PI * x;
  return Math.sin(px) / px;
}

export function foldFrequencyHz(freqHz: number, fs: number): AliasComponentSummary {
  const fAbs = Math.abs(freqHz);
  const safeFs = Math.max(1e-6, fs);
  const k = Math.round(fAbs / safeFs);
  const alias = Math.abs(fAbs - k * safeFs);
  return {
    originalFreqHz: fAbs,
    apparentAliasFreqHz: alias,
    isAliased: fAbs > safeFs / 2 + 1e-9,
    foldingOrderK: k,
  };
}

function findSpectralFmax(
  x: ArrayLike<number>,
  t: ArrayLike<number>,
  fallbackFreqHz: number
): { fmaxHz: number; peaks: number[] } {
  const L = Math.min(x.length, t.length);
  if (L < 8) {
    return { fmaxHz: Math.max(0.5, fallbackFreqHz), peaks: [Math.max(0.5, fallbackFreqHz)] };
  }
  const span = Math.max(1e-6, t[L - 1] - t[0]);
  const fs = (L - 1) / span;
  const fftN = Math.min(4096, Math.max(256, nextPowerOfTwo(L)));
  const re = new Float64Array(fftN);
  const im = new Float64Array(fftN);

  // Subtract mean so DC doesn't mask AC components
  let mean = 0;
  for (let i = 0; i < L; i++) mean += x[i];
  mean /= L;

  for (let i = 0; i < Math.min(L, fftN); i++) {
    const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / Math.max(1, Math.min(L, fftN) - 1)));
    re[i] = (x[i] - mean) * win;
  }
  fftInPlace(re, im, false);

  const halfN = fftN >> 1;
  const mags = new Float64Array(halfN + 1);
  let maxMag = 0;
  for (let k = 1; k <= halfN; k++) {
    const m = Math.hypot(re[k], im[k]);
    mags[k] = m;
    if (m > maxMag) maxMag = m;
  }

  if (maxMag < 1e-12) {
    return { fmaxHz: Math.max(0.5, fallbackFreqHz), peaks: [Math.max(0.5, fallbackFreqHz)] };
  }

  const peaks: number[] = [];
  let highestPeak = 0;
  for (let k = 2; k < halfN - 1; k++) {
    if (mags[k] >= mags[k - 1] && mags[k] >= mags[k + 1] && mags[k] >= maxMag * 0.08) {
      const f = (k * fs) / fftN;
      peaks.push(f);
      if (f > highestPeak) highestPeak = f;
    }
  }

  if (highestPeak > 0) {
    return { fmaxHz: Number(highestPeak.toFixed(2)), peaks };
  }

  // Fallback to 98% spectral energy edge
  let totalE = 0;
  for (let k = 1; k <= halfN; k++) totalE += mags[k] * mags[k];
  let acc = 0;
  for (let k = 1; k <= halfN; k++) {
    acc += mags[k] * mags[k];
    if (acc >= 0.98 * totalE) {
      const f = (k * fs) / fftN;
      return { fmaxHz: Number(Math.max(0.5, f).toFixed(2)), peaks: [f] };
    }
  }

  return { fmaxHz: Math.max(0.5, fallbackFreqHz), peaks: [Math.max(0.5, fallbackFreqHz)] };
}

/**
 * Automatically determines message fundamental frequency and highest significant
 * frequency component (fmax) across mathematical signals, audio, and video.
 */
export function estimateMessageBandwidthHz(
  inputSource: LabInputSource,
  params: CTSignalParams,
  signalData: { t: number[]; x: number[] }
): BandwidthAnalysisResult {
  if (inputSource === 'math') {
    const f0 = Math.max(0.1, params.frequencyHz);
    switch (params.signalType) {
      case 'sine':
      case 'cosine':
        return {
          fundamentalHz: f0,
          fmaxHz: f0,
          componentFrequenciesHz: [f0],
          sourceLabel: `${params.signalType === 'sine' ? 'Sinusoid' : 'Cosine'} @ ${f0.toFixed(1)} Hz`,
        };
      case 'square':
      case 'sawtooth': {
        // Significant up to 3rd/5th harmonic; report 3*f0 as practical significant fmax alongside fundamental
        const fmax = Number((3 * f0).toFixed(2));
        return {
          fundamentalHz: f0,
          fmaxHz: fmax,
          componentFrequenciesHz: [f0, 3 * f0, 5 * f0],
          sourceLabel: `${params.signalType} (f₀=${f0.toFixed(1)} Hz, significant harmonics to ${fmax.toFixed(1)} Hz)`,
        };
      }
      case 'triangle': {
        const fmax = Number((3 * f0).toFixed(2));
        return {
          fundamentalHz: f0,
          fmaxHz: fmax,
          componentFrequenciesHz: [f0, 3 * f0],
          sourceLabel: `Triangle (f₀=${f0.toFixed(1)} Hz, 3rd harmonic ${fmax.toFixed(1)} Hz)`,
        };
      }
      case 'composite': {
        const comps = [params.comp1, params.comp2, params.comp3].filter((c) => c.enabled);
        const freqs: number[] = [];
        for (const c of comps) {
          if (c.type === 'exponential' || c.type === 'step') {
            freqs.push(3.0);
          } else if (c.type === 'square' || c.type === 'sawtooth' || c.type === 'triangle') {
            freqs.push(c.frequencyHz, 3 * c.frequencyHz);
          } else {
            freqs.push(c.frequencyHz);
          }
        }
        const fmax = freqs.length > 0 ? Math.max(...freqs) : f0;
        const fund = freqs.length > 0 ? Math.min(...freqs) : f0;
        return {
          fundamentalHz: fund,
          fmaxHz: Number(fmax.toFixed(2)),
          componentFrequenciesHz: Array.from(new Set(freqs)).sort((a, b) => a - b),
          sourceLabel: `Composite (${comps.length} active components, fmax=${fmax.toFixed(1)} Hz)`,
        };
      }
      case 'expression': {
        // Sample expression densely on a fixed grid to detect true highest harmonic regardless of user fs
        const T = Math.max(0.5, params.durationSec);
        const denseN = 1024;
        const denseT = new Float64Array(denseN);
        const denseX = new Float64Array(denseN);
        const tStart = -T / 2;
        for (let i = 0; i < denseN; i++) {
          const ti = tStart + (i * T) / (denseN - 1);
          denseT[i] = ti;
          denseX[i] = evaluateCTSignal(params, ti);
        }
        const detected = findSpectralFmax(denseX, denseT, f0);
        return {
          fundamentalHz: detected.peaks[0] ?? f0,
          fmaxHz: Math.max(f0, detected.fmaxHz),
          componentFrequenciesHz: detected.peaks.length > 0 ? detected.peaks : [f0],
          sourceLabel: `Expression (auto-detected fmax=${Math.max(f0, detected.fmaxHz).toFixed(1)} Hz)`,
        };
      }
      case 'rect': {
        const mainLobe = 1 / Math.max(0.02, params.pulseWidthSec);
        return {
          fundamentalHz: mainLobe,
          fmaxHz: Number((2 * mainLobe).toFixed(2)),
          componentFrequenciesHz: [mainLobe, 2 * mainLobe],
          sourceLabel: `Rect Pulse (2nd null bandwidth ${(2 * mainLobe).toFixed(1)} Hz)`,
        };
      }
      case 'impulse': {
        const bw = 0.5 / Math.max(0.005, params.impulseWidthSec);
        return {
          fundamentalHz: bw * 0.5,
          fmaxHz: Number(Math.min(40, bw).toFixed(2)),
          componentFrequenciesHz: [Math.min(40, bw)],
          sourceLabel: `Narrow Impulse (bandwidth ≈ ${Math.min(40, bw).toFixed(1)} Hz)`,
        };
      }
      default: {
        const detected = findSpectralFmax(signalData.x, signalData.t, 4.0);
        return {
          fundamentalHz: detected.peaks[0] ?? 2.0,
          fmaxHz: detected.fmaxHz,
          componentFrequenciesHz: detected.peaks,
          sourceLabel: `${params.signalType} (98% BW fmax=${detected.fmaxHz.toFixed(1)} Hz)`,
        };
      }
    }
  }

  const detected = findSpectralFmax(signalData.x, signalData.t, inputSource === 'audio' ? 440 : 4);
  return {
    fundamentalHz: detected.peaks[0] ?? detected.fmaxHz,
    fmaxHz: detected.fmaxHz,
    componentFrequenciesHz: detected.peaks,
    sourceLabel: `${inputSource === 'audio' ? 'Audio' : 'Video'} auto-detected fmax=${detected.fmaxHz.toFixed(2)}`,
  };
}

function interpolateLinear(tAxis: number[], xVals: number[], tQuery: number): number {
  const N = tAxis.length;
  if (N === 0) return 0;
  if (tQuery <= tAxis[0]) return xVals[0];
  if (tQuery >= tAxis[N - 1]) return xVals[N - 1];
  // Binary search
  let lo = 0;
  let hi = N - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tAxis[mid] <= tQuery) lo = mid;
    else hi = mid;
  }
  const dt = tAxis[hi] - tAxis[lo];
  if (dt <= 1e-12) return xVals[lo];
  const frac = (tQuery - tAxis[lo]) / dt;
  return xVals[lo] + frac * (xVals[hi] - xVals[lo]);
}

function reconstructFromDiscreteSamples(
  tContinuous: number[],
  tSamples: number[],
  xSamples: number[],
  tsSec: number,
  method: ReconstructionMethod
): number[] {
  const M = tContinuous.length;
  const N = tSamples.length;
  const out = new Array<number>(M).fill(0);
  if (M === 0 || N === 0) return out;

  if (method === 'zoh') {
    let sIdx = 0;
    for (let i = 0; i < M; i++) {
      const tq = tContinuous[i];
      while (sIdx + 1 < N && tSamples[sIdx + 1] <= tq + 1e-12) {
        sIdx++;
      }
      out[i] = tq < tSamples[0] ? 0 : xSamples[sIdx];
    }
    return out;
  }

  if (method === 'linear') {
    let sIdx = 0;
    for (let i = 0; i < M; i++) {
      const tq = tContinuous[i];
      if (tq <= tSamples[0]) {
        out[i] = xSamples[0];
        continue;
      }
      if (tq >= tSamples[N - 1]) {
        out[i] = xSamples[N - 1];
        continue;
      }
      while (sIdx + 1 < N && tSamples[sIdx + 1] < tq) {
        sIdx++;
      }
      const dt = Math.max(1e-12, tSamples[sIdx + 1] - tSamples[sIdx]);
      const frac = (tq - tSamples[sIdx]) / dt;
      out[i] = xSamples[sIdx] + frac * (xSamples[sIdx + 1] - xSamples[sIdx]);
    }
    return out;
  }

  // Sinc / Whittaker-Shannon bandlimited interpolation:
  //   x_r(t) = sum_n x[n] * sinc((t - n*Ts) / Ts)
  // Window with mild Hann taper over active neighborhood so edges stay smooth
  const invTs = 1 / Math.max(1e-9, tsSec);
  const maxHalfSpan = N <= 600 ? N : 64;

  for (let i = 0; i < M; i++) {
    const tq = tContinuous[i];
    if (N <= 600) {
      let acc = 0;
      for (let n = 0; n < N; n++) {
        acc += xSamples[n] * sinc((tq - tSamples[n]) * invTs);
      }
      out[i] = acc;
    } else {
      const approxIdx = Math.round((tq - tSamples[0]) * invTs);
      const lo = Math.max(0, approxIdx - maxHalfSpan);
      const hi = Math.min(N - 1, approxIdx + maxHalfSpan);
      let acc = 0;
      for (let n = lo; n <= hi; n++) {
        const u = (tq - tSamples[n]) * invTs;
        const win = 0.5 * (1 + Math.cos((Math.PI * (n - approxIdx)) / (maxHalfSpan + 1)));
        acc += xSamples[n] * sinc(u) * win;
      }
      out[i] = acc;
    }
  }
  return out;
}

/**
 * Full Nyquist Sampling & Aliasing Analyzer.
 * Evaluates m[n] = m(n*Ts) directly, classifies Oversampling / Critical / Undersampling,
 * computes reconstructed waveform & folded alias frequency, and synthesizes spectral replicas
 * showing overlap when fs < 2*fmax.
 */
export function analyzeNyquistSampling(options: {
  inputSource: LabInputSource;
  params: CTSignalParams;
  signalData: { t: number[]; x: number[] };
  fs: number;
  reconstructionMethod: ReconstructionMethod;
  plotFreqSpanHz: number;
}): NyquistAliasingResult {
  const { inputSource, params, signalData, reconstructionMethod, plotFreqSpanHz } = options;
  const bandwidth = estimateMessageBandwidthHz(inputSource, params, signalData);
  const fmaxHz = Math.max(0.1, bandwidth.fmaxHz);
  const fundamentalHz = Math.max(0.1, bandwidth.fundamentalHz);

  const fs = Math.max(1, options.fs);
  const tsSec = 1 / fs;
  const nyquistFreqHz = fs / 2;
  const nyquistRateHz = 2 * fmaxHz;
  const samplingRatio = fs / nyquistRateHz;

  const critTol = Math.max(0.05, 0.005 * nyquistRateHz);
  let status: SamplingConditionStatus;
  let statusLabel: string;
  let statusColor: 'green' | 'yellow' | 'red';
  if (Math.abs(fs - nyquistRateHz) <= critTol) {
    status = 'critical';
    statusLabel = 'Critical Nyquist Sampling (fs ≈ 2·fmax)';
    statusColor = 'yellow';
  } else if (fs > nyquistRateHz) {
    status = 'oversampling';
    statusLabel = 'Adequate Sampling (Oversampled: fs > 2·fmax)';
    statusColor = 'green';
  } else {
    status = 'undersampling';
    statusLabel = 'Aliasing Detected (Undersampled: fs < 2·fmax)';
    statusColor = 'red';
  }

  // Continuous-time reference grid across identical time interval
  const tStartSec =
    inputSource === 'math'
      ? -Math.max(0.2, params.durationSec) / 2
      : signalData.t[0] ?? 0;
  const tEndSec =
    inputSource === 'math'
      ? Math.max(0.2, params.durationSec) / 2
      : signalData.t[signalData.t.length - 1] ?? 1;

  const ctCount = 721;
  const tContinuous: number[] = new Array(ctCount);
  const xContinuous: number[] = new Array(ctCount);
  const dtCt = Math.max(1e-9, tEndSec - tStartSec) / (ctCount - 1);

  for (let i = 0; i < ctCount; i++) {
    const ti = tStartSec + i * dtCt;
    tContinuous[i] = ti;
    xContinuous[i] =
      inputSource === 'math'
        ? evaluateCTSignal(params, ti)
        : interpolateLinear(signalData.t, signalData.x, ti);
  }

  // Discrete samples m[n] = m(n * Ts) for integer n covering [tStartSec, tEndSec]
  const nMin = Math.ceil(tStartSec * fs - 1e-9);
  const nMax = Math.floor(tEndSec * fs + 1e-9);
  const rawSampleCount = Math.max(0, nMax - nMin + 1);
  // Guard display array size if fs is huge on long clips while keeping exact Ts spacing
  const sampleIndices: number[] = [];
  const tSamples: number[] = [];
  const xSamples: number[] = [];

  if (rawSampleCount <= 4000) {
    for (let n = nMin; n <= nMax; n++) {
      const tn = n * tsSec;
      sampleIndices.push(n);
      tSamples.push(tn);
      xSamples.push(
        inputSource === 'math'
          ? evaluateCTSignal(params, tn)
          : interpolateLinear(signalData.t, signalData.x, tn)
      );
    }
  } else {
    const stride = Math.ceil(rawSampleCount / 4000);
    for (let n = nMin; n <= nMax; n += stride) {
      const tn = n * tsSec;
      sampleIndices.push(n);
      tSamples.push(tn);
      xSamples.push(
        inputSource === 'math'
          ? evaluateCTSignal(params, tn)
          : interpolateLinear(signalData.t, signalData.x, tn)
      );
    }
  }

  // Reconstruct continuous signal from discrete samples
  const xReconstructed = reconstructFromDiscreteSamples(
    tContinuous,
    tSamples,
    xSamples,
    tsSec,
    reconstructionMethod
  );

  // Compute reconstruction RMSE and correlation on synchronized continuous grid
  let sumSqErr = 0;
  let sumC = 0;
  let sumR = 0;
  const reconstructionError: number[] = new Array(ctCount);
  for (let i = 0; i < ctCount; i++) {
    const e = xReconstructed[i] - xContinuous[i];
    reconstructionError[i] = e;
    sumSqErr += e * e;
    sumC += xContinuous[i];
    sumR += xReconstructed[i];
  }
  const reconstructionRmse = Math.sqrt(sumSqErr / Math.max(1, ctCount));
  const meanC = sumC / Math.max(1, ctCount);
  const meanR = sumR / Math.max(1, ctCount);
  let cov = 0;
  let varC = 0;
  let varR = 0;
  for (let i = 0; i < ctCount; i++) {
    const dc = xContinuous[i] - meanC;
    const dr = xReconstructed[i] - meanR;
    cov += dc * dr;
    varC += dc * dc;
    varR += dr * dr;
  }
  const denom = Math.sqrt(varC * varR);
  const reconstructionCorrelation = denom > 1e-12 ? cov / denom : 1;

  // Alias folding frequency summary
  const aliasComponents = bandwidth.componentFrequenciesHz.map((fc) => foldFrequencyHz(fc, fs));
  const primaryAlias = foldFrequencyHz(fmaxHz, fs);

  // Frequency-domain baseband spectrum + periodic spectral replicas X(f - k*fs)
  const specPlotSpanHz = Math.max(plotFreqSpanHz, fs * 2.1, fmaxHz * 2.4, 10);
  const numSpecPts = 521;
  const specFreqs: number[] = new Array(numSpecPts);
  const specOrigMag: number[] = new Array(numSpecPts);
  const spanT = Math.max(1e-6, tEndSec - tStartSec);

  // Precompute continuous spectrum over extended range [-(specPlotSpanHz + 2*fs), +(specPlotSpanHz + 2*fs)]
  // so shifting by k*fs yields exact continuous-time replicas!
  const extSpan = specPlotSpanHz + 2 * fs;
  const extPts = 701;
  const extFreqs = new Float64Array(extPts);
  const extMag = new Float64Array(extPts);

  const evalWeight = new Float64Array(ctCount);
  for (let i = 0; i < ctCount; i++) {
    const w = i === 0 || i === ctCount - 1 ? 0.5 * dtCt : dtCt;
    evalWeight[i] = xContinuous[i] * w;
  }

  for (let m = 0; m < extPts; m++) {
    const f = -extSpan + (2 * extSpan * m) / (extPts - 1);
    extFreqs[m] = f;
    let re = 0;
    let im = 0;
    const twoPiF = 2 * Math.PI * f;
    for (let i = 0; i < ctCount; i++) {
      const xw = evalWeight[i];
      if (xw === 0) continue;
      const ang = twoPiF * tContinuous[i];
      re += xw * Math.cos(ang);
      im -= xw * Math.sin(ang);
    }
    extMag[m] = Math.hypot(re, im) / spanT;
  }

  const sampleExtMag = (fQuery: number): number => {
    if (fQuery < -extSpan || fQuery > extSpan) return 0;
    const pos = ((fQuery + extSpan) / (2 * extSpan)) * (extPts - 1);
    const idx = Math.floor(pos);
    const frac = pos - idx;
    if (idx < 0) return extMag[0];
    if (idx >= extPts - 1) return extMag[extPts - 1];
    return extMag[idx] + frac * (extMag[idx + 1] - extMag[idx]);
  };

  const replicaOrders = [-2, -1, 0, 1, 2];
  const spectralReplicas: SpectralReplicaCurve[] = replicaOrders.map((k) => ({
    orderK: k,
    label: k === 0 ? 'Baseband X(f) (k = 0)' : `Replica X(f ${k > 0 ? '−' : '+'} ${Math.abs(k)}fs)`,
    magnitude: new Array<number>(numSpecPts).fill(0),
  }));
  const specReplicasSumMag: number[] = new Array(numSpecPts).fill(0);
  const specOverlapMag: number[] = new Array(numSpecPts).fill(0);

  for (let p = 0; p < numSpecPts; p++) {
    const f = -specPlotSpanHz + (2 * specPlotSpanHz * p) / (numSpecPts - 1);
    specFreqs[p] = f;
    const orig = sampleExtMag(f);
    specOrigMag[p] = orig;

    let sumNonZeroReplicas = 0;
    let total = 0;
    for (let r = 0; r < replicaOrders.length; r++) {
      const k = replicaOrders[r];
      const val = sampleExtMag(f - k * fs);
      spectralReplicas[r].magnitude[p] = val;
      total += val;
      if (k !== 0) {
        sumNonZeroReplicas += val;
      }
    }
    specReplicasSumMag[p] = total;
    // Highlight spectral overlap wherever replica tail intrudes into baseband energy
    specOverlapMag[p] = Math.min(orig, sumNonZeroReplicas);
  }

  // Educational explanation
  let educationalExplanation = '';
  if (status === 'oversampling') {
    educationalExplanation =
      `Because fs = ${fs.toFixed(1)} Hz exceeds the Nyquist rate 2·fmax = ${nyquistRateHz.toFixed(1)} Hz ` +
      `(ratio ${samplingRatio.toFixed(2)}×), consecutive spectral replicas X(f − k·fs) remain separated by a guard band around ±fN = ±${nyquistFreqHz.toFixed(1)} Hz. ` +
      `Ideal low-pass (sinc) reconstruction recovers the continuous signal without aliasing.`;
  } else if (status === 'critical') {
    educationalExplanation =
      `Sampling sits right at the Nyquist threshold fs ≈ 2·fmax = ${nyquistRateHz.toFixed(1)} Hz. ` +
      `Spectral replicas touch at ±fN = ±${nyquistFreqHz.toFixed(1)} Hz; any phase misalignment (e.g., sampling a sine wave only at zero crossings) or slight bandwidth increase causes immediate distortion. Increase fs above 2·fmax for a practical safety margin.`;
  } else {
    educationalExplanation =
      `Aliasing occurs because fs = ${fs.toFixed(1)} Hz is below the Nyquist rate 2·fmax = ${nyquistRateHz.toFixed(1)} Hz. ` +
      `Higher-frequency copies X(f ± fs) spill across the Nyquist boundaries ±${nyquistFreqHz.toFixed(1)} Hz and overlap the baseband spectrum, folding fmax = ${fmaxHz.toFixed(1)} Hz down to an apparent frequency of ${primaryAlias.apparentAliasFreqHz.toFixed(2)} Hz. ` +
      `To eliminate aliasing, either increase fs above ${nyquistRateHz.toFixed(1)} Hz or pass the signal through an anti-aliasing low-pass filter below fs/2 = ${nyquistFreqHz.toFixed(1)} Hz before sampling.`;
  }

  return {
    fs,
    tsSec,
    nyquistFreqHz,
    fmaxHz,
    fundamentalHz,
    nyquistRateHz,
    samplingRatio,
    status,
    statusLabel,
    statusColor,
    reconstructionMethod,
    tContinuous,
    xContinuous,
    xReconstructed,
    reconstructionError,
    reconstructionRmse,
    reconstructionCorrelation,
    sampleIndices,
    tSamples,
    xSamples,
    sampleCount: tSamples.length,
    tStartSec,
    tEndSec,
    apparentAliasFreqHz: primaryAlias.apparentAliasFreqHz,
    aliasComponents,
    specFreqs,
    specOrigMag,
    specReplicasSumMag,
    specOverlapMag,
    spectralReplicas,
    specPlotSpanHz,
    educationalExplanation,
  };
}

/**
 * Computes exact DFT/FFT with bin-level inspection, bin/band toggling,
 * and genuine IFFT reconstruction + error analysis for arbitrary sampled inputs.
 */
export function computeInteractiveDftAnalysis(
  samples: ArrayLike<number>,
  tAxis: ArrayLike<number>,
  config: InteractiveDftConfig
): InteractiveDftResult {
  const L = Math.min(samples.length, tAxis.length);
  if (L < 4) {
    return {
      fftSize: 8,
      fs: 1,
      dfHz: 0.125,
      nyquistFreqHz: 0.5,
      bins: [],
      freqsSigned: [],
      magOrigSigned: [],
      phaseOrigSignedDeg: [],
      magFilteredSigned: [],
      t: [],
      original: [],
      reconstructed: [],
      errorSignal: [],
      mse: 0,
      rmse: 0,
      maxAbsError: 0,
      snrDb: 96,
      correlation: 1,
      activeBinCount: 0,
      totalPositiveBins: 0,
    };
  }

  const span = Math.max(1e-6, tAxis[L - 1] - tAxis[0]);
  const fs = (L - 1) / span;
  const fftSize = Math.max(16, nextPowerOfTwo(L));
  const dfHz = fs / fftSize;
  const halfN = fftSize >> 1;

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const original: number[] = new Array(L);
  const t: number[] = new Array(L);

  for (let i = 0; i < L; i++) {
    t[i] = tAxis[i];
    original[i] = samples[i];
    if (i < fftSize) re[i] = samples[i];
  }

  fftInPlace(re, im, false);

  const scale = 1 / L;
  const posMags = new Float64Array(halfN + 1);
  let maxMag = 0;
  for (let k = 0; k <= halfN; k++) {
    const m = Math.hypot(re[k], im[k]) * scale * (k === 0 || k === halfN ? 1 : 2);
    posMags[k] = m;
    if (m > maxMag) maxMag = m;
  }

  const excludedSet = new Set(config.excludedPositiveBins);
  let topKAllowed: Set<number> | null = null;
  if (config.preset === 'top-k') {
    const ranked = Array.from({ length: halfN + 1 }, (_, k) => ({ k, m: posMags[k] })).sort(
      (a, b) => b.m - a.m
    );
    topKAllowed = new Set(
      ranked.slice(0, Math.max(1, Math.min(halfN + 1, config.topKCount))).map((r) => r.k)
    );
  }

  const bins: InteractiveDftBin[] = new Array(halfN + 1);
  const includeBin = new Uint8Array(halfN + 1);
  let activeBinCount = 0;

  const fLow = Math.min(config.lowCutoffHz, config.highCutoffHz);
  const fHigh = Math.max(config.lowCutoffHz, config.highCutoffHz);

  for (let k = 0; k <= halfN; k++) {
    const freqHz = k * dfHz;
    let inc = true;
    if (config.preset === 'lowpass') {
      inc = freqHz <= config.lowCutoffHz + 1e-9;
    } else if (config.preset === 'highpass') {
      inc = freqHz >= config.lowCutoffHz - 1e-9;
    } else if (config.preset === 'bandpass') {
      inc = freqHz >= fLow - 1e-9 && freqHz <= fHigh + 1e-9;
    } else if (config.preset === 'bandstop') {
      inc = freqHz < fLow - 1e-9 || freqHz > fHigh + 1e-9;
    } else if (config.preset === 'top-k' && topKAllowed) {
      inc = topKAllowed.has(k);
    } else if (config.preset === 'custom') {
      inc = !excludedSet.has(k);
    }

    if (inc) activeBinCount++;
    includeBin[k] = inc ? 1 : 0;

    const mag = posMags[k];
    const phaseDeg =
      mag > Math.max(1e-9, maxMag * 0.01)
        ? (Math.atan2(im[k], re[k]) * 180) / Math.PI
        : 0;

    bins[k] = {
      k,
      freqHz,
      magnitude: mag,
      phaseDeg,
      included: inc,
    };
  }

  // Signed two-sided spectra [-fs/2 .. +fs/2]
  const freqsSigned: number[] = new Array(fftSize);
  const magOrigSigned: number[] = new Array(fftSize);
  const phaseOrigSignedDeg: number[] = new Array(fftSize);
  const magFilteredSigned: number[] = new Array(fftSize);

  const filtRe = new Float64Array(fftSize);
  const filtIm = new Float64Array(fftSize);

  for (let idx = 0; idx < fftSize; idx++) {
    const kRaw = (idx + halfN) % fftSize;
    const freq = kRaw <= halfN ? kRaw * dfHz : (kRaw - fftSize) * dfHz;
    const posK = kRaw <= halfN ? kRaw : fftSize - kRaw;
    const m = Math.hypot(re[kRaw], im[kRaw]) * scale;
    const ph =
      m > Math.max(1e-9, maxMag * 0.005)
        ? (Math.atan2(im[kRaw], re[kRaw]) * 180) / Math.PI
        : 0;

    freqsSigned[idx] = freq;
    magOrigSigned[idx] = m;
    phaseOrigSignedDeg[idx] = ph;
    magFilteredSigned[idx] = includeBin[posK] ? m : 0;
  }

  for (let k = 0; k < fftSize; k++) {
    const posK = k <= halfN ? k : fftSize - k;
    if (includeBin[posK]) {
      filtRe[k] = re[k];
      filtIm[k] = im[k];
    }
  }

  fftInPlace(filtRe, filtIm, true);

  const reconstructed: number[] = new Array(L);
  const errorSignal: number[] = new Array(L);
  let sumSqErr = 0;
  let sumSqOrig = 0;
  let maxAbsError = 0;
  let sumO = 0;
  let sumR = 0;

  for (let i = 0; i < L; i++) {
    const r = i < fftSize ? filtRe[i] : 0;
    reconstructed[i] = r;
    const e = r - original[i];
    errorSignal[i] = e;
    sumSqErr += e * e;
    const absE = Math.abs(e);
    if (absE > maxAbsError) maxAbsError = absE;
    sumSqOrig += original[i] * original[i];
    sumO += original[i];
    sumR += r;
  }

  const meanO = sumO / L;
  const meanR = sumR / L;
  let cov = 0;
  let varO = 0;
  let varR = 0;
  for (let i = 0; i < L; i++) {
    const doV = original[i] - meanO;
    const drV = reconstructed[i] - meanR;
    cov += doV * drV;
    varO += doV * doV;
    varR += drV * drV;
  }
  const mse = sumSqErr / L;
  const rmse = Math.sqrt(mse);
  const snrDb = sumSqErr > 1e-16 && sumSqOrig > 0 ? 10 * Math.log10(sumSqOrig / sumSqErr) : 96;
  const denom = Math.sqrt(varO * varR);
  const correlation = denom > 1e-12 ? cov / denom : 1;

  return {
    fftSize,
    fs,
    dfHz,
    nyquistFreqHz: fs / 2,
    bins,
    freqsSigned,
    magOrigSigned,
    phaseOrigSignedDeg,
    magFilteredSigned,
    t,
    original,
    reconstructed,
    errorSignal,
    mse,
    rmse,
    maxAbsError,
    snrDb,
    correlation,
    activeBinCount,
    totalPositiveBins: halfN + 1,
  };
}

/**
 * Unified Sampling -> DFT/IFFT -> Hilbert pipeline for any signal source
 * (Mathematical Signal, Audio Segment, Video Scanline/Temporal Signal).
 */
export function buildUnifiedSignalPipeline(options: {
  tContinuous: number[];
  xContinuous: number[];
  tSamples: number[];
  xSamples: number[];
  sampleIndices: number[];
  fs: number;
  dftConfig: InteractiveDftConfig;
}): UnifiedSignalPipelineResult {
  const { tContinuous, xContinuous, tSamples, xSamples, sampleIndices, fs, dftConfig } = options;
  const tsSec = 1 / Math.max(1e-6, fs);
  const nyquistFreqHz = fs / 2;

  const dft = computeInteractiveDftAnalysis(xSamples, tSamples, dftConfig);

  // Hilbert Transform & Analytic signal x_a[n] = x[n] + j H{x[n]} on the sampled sequence
  const N = xSamples.length;
  const mean = N > 0 ? xSamples.reduce((a, b) => a + b, 0) / N : 0;
  const ac = new Float64Array(N);
  for (let i = 0; i < N; i++) ac[i] = xSamples[i] - mean;
  const hilbAc = computeHilbertTransform(ac);

  const analyticReal = new Array<number>(N);
  const analyticImag = new Array<number>(N);
  const instAmplitude = new Array<number>(N);
  const phaseRad = new Array<number>(N);
  const hilbertRecoveryError = new Array<number>(N);
  let sumSqRec = 0;

  for (let i = 0; i < N; i++) {
    const xr = xSamples[i];
    const xi = hilbAc[i];
    // Re{x_a[n]} directly recovers x[n] without mislabeling Hilbert as an inverse Fourier transform
    analyticReal[i] = xr;
    analyticImag[i] = xi;
    hilbertRecoveryError[i] = xr - xSamples[i];
    sumSqRec += hilbertRecoveryError[i] * hilbertRecoveryError[i];
    instAmplitude[i] = Math.hypot(ac[i], xi);
    phaseRad[i] = Math.atan2(xi, ac[i]);
  }

  const unwrapped = new Float64Array(N);
  if (N > 0) {
    unwrapped[0] = phaseRad[0];
    for (let i = 1; i < N; i++) {
      let d = phaseRad[i] - phaseRad[i - 1];
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      unwrapped[i] = unwrapped[i - 1] + d;
    }
  }
  const instPhaseDeg = Array.from(unwrapped, (r) => (r * 180) / Math.PI);
  const instFreqHz = new Array<number>(N).fill(0);
  for (let i = 1; i < N - 1; i++) {
    instFreqHz[i] =
      instAmplitude[i] > 1e-4 ? (unwrapped[i + 1] - unwrapped[i - 1]) / (4 * Math.PI * tsSec) : 0;
  }

  return {
    tOriginal: tContinuous,
    xOriginal: xContinuous,
    tSampled: tSamples,
    xSampled: xSamples,
    sampleIndices,
    fs,
    tsSec,
    nyquistFreqHz,
    dft,
    hilbert: {
      t: tSamples,
      original: xSamples,
      hilbertImag: analyticImag,
      analyticReal,
      analyticImag,
      hilbertRecoveryError,
      hilbertRecoveryRmse: Math.sqrt(sumSqRec / Math.max(1, N)),
      instAmplitude,
      instPhaseDeg,
      instFreqHz,
    },
  };
}
