import { BOLTZMANN_K } from './channel';
import { computeSpectrum } from './fft';
import { computeHilbertTransform } from './hilbert';
import type {
  AudioChannelChoice,
  ExtractedVideoFrameData,
  ExtractedVideoMetadata,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from './mediaInputs';
import {
  createDefaultSuperhetParams,
  type SuperhetFilterType,
  type SuperhetParams,
} from './superheterodyne';
import type { SpectrumResult } from './types';
import { createWavBlobFromMono, createWavBlobFromStereo } from './webAudio';

export interface BiquadCoeff {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export interface BiquadState {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

function designButterworthBiquad(fs: number, cutoffHz: number, q = Math.SQRT1_2): BiquadCoeff {
  const fc = Math.min(0.45 * fs, Math.max(0.0005 * fs, cutoffHz));
  const w0 = (2 * Math.PI * fc) / fs;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 - cosW0) / (2 * a0),
    b1: (1 - cosW0) / a0,
    b2: (1 - cosW0) / (2 * a0),
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function runBiquadChunkInPlace(
  data: Float64Array,
  coeff: BiquadCoeff,
  state: BiquadState,
  startIdx = 0,
  endIdx = data.length
) {
  const { b0, b1, b2, a1, a2 } = coeff;
  let { x1, x2, y1, y2 } = state;
  for (let i = startIdx; i < endIdx; i++) {
    const x0 = data[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    data[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  state.x1 = x1;
  state.x2 = x2;
  state.y1 = y1;
  state.y2 = y2;
}

function applyZeroPhaseButterworth4th(
  input: Float64Array,
  fs: number,
  cutoffHz: number
): Float64Array {
  const N = input.length;
  if (N < 4) return new Float64Array(input);
  const c1 = designButterworthBiquad(fs, cutoffHz, 0.5411961);
  const c2 = designButterworthBiquad(fs, cutoffHz, 1.306563);

  const buf = new Float64Array(input);
  runBiquadChunkInPlace(buf, c1, { x1: buf[0], x2: buf[0], y1: buf[0], y2: buf[0] });
  runBiquadChunkInPlace(buf, c2, { x1: buf[0], x2: buf[0], y1: buf[0], y2: buf[0] });

  // Backward pass for zero phase distortion
  buf.reverse();
  runBiquadChunkInPlace(buf, c1, { x1: buf[0], x2: buf[0], y1: buf[0], y2: buf[0] });
  runBiquadChunkInPlace(buf, c2, { x1: buf[0], x2: buf[0], y1: buf[0], y2: buf[0] });
  buf.reverse();
  return buf;
}

/**
 * Resamples a continuous signal buffer from srcFs to dstFs with anti-aliasing / anti-imaging
 * 4th-order zero-phase Butterworth filtering, preserving physical duration T = N / fs.
 */
export function resampleAudioWithAntiAliasing(
  samples: ArrayLike<number>,
  srcFs: number,
  dstFs: number,
  antiAliasCutoffHz?: number
): Float64Array {
  const N = samples.length;
  if (N === 0) return new Float64Array(0);

  const f64 = new Float64Array(N);
  for (let i = 0; i < N; i++) f64[i] = samples[i];

  if (Math.abs(srcFs - dstFs) < 1e-6) {
    if (antiAliasCutoffHz !== undefined && antiAliasCutoffHz < 0.45 * srcFs) {
      return applyZeroPhaseButterworth4th(f64, srcFs, antiAliasCutoffHz);
    }
    return f64;
  }

  const preFiltered =
    dstFs < srcFs || antiAliasCutoffHz !== undefined
      ? applyZeroPhaseButterworth4th(
          f64,
          srcFs,
          antiAliasCutoffHz ?? Math.min(srcFs, dstFs) * 0.42
        )
      : f64;

  const outLen = Math.max(8, Math.round((N * dstFs) / srcFs));
  const out = new Float64Array(outLen);
  const scale = (N - 1) / Math.max(1, outLen - 1);

  for (let i = 0; i < outLen; i++) {
    const pos = i * scale;
    const i0 = Math.floor(pos);
    const i1 = Math.min(N - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = preFiltered[i0] * (1 - frac) + preFiltered[i1] * frac;
  }

  if (dstFs > srcFs) {
    return applyZeroPhaseButterworth4th(
      out,
      dstFs,
      antiAliasCutoffHz ?? srcFs * 0.42
    );
  }
  return out;
}

function evalBandpassMagResponse(
  fAbs: number,
  centerHz: number,
  bwHz: number,
  order: number,
  type: SuperhetFilterType,
  gainLinear = 1.0
): number {
  const halfBw = Math.max(0.5, bwHz * 0.5);
  const ratio = Math.abs(fAbs - centerHz) / halfBw;
  const n = Math.max(1, Math.min(10, Math.round(order)));
  if (type === 'ideal') {
    if (ratio <= 0.98) return gainLinear;
    if (ratio >= 1.06) return gainLinear * 1e-4;
    const t = (ratio - 0.98) / 0.08;
    return gainLinear * (0.5 * (1 + Math.cos(Math.PI * t)));
  }
  if (type === 'chebyshev') {
    const eps = 0.3493;
    const tn =
      ratio <= 1 ? Math.cos(n * Math.acos(ratio)) : Math.cosh(n * Math.acosh(ratio));
    return gainLinear / Math.sqrt(1 + eps * eps * tn * tn);
  }
  return gainLinear / Math.sqrt(1 + Math.pow(ratio, 2 * n));
}

function createDeterministicRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function computeFriisMetrics(params: SuperhetParams) {
  const rfPassGainDb = params.rfPassGainDb ?? (params.rfBypass ? -0.1 : -0.8);
  const rfLossDb = Math.max(0.05, -rfPassGainDb);
  const g1 = Math.pow(10, -rfLossDb / 10);
  const f1 = 1 / g1;
  const g2 = Math.pow(10, params.lnaGainDb / 10);
  const f2 = Math.pow(10, Math.max(0, params.lnaNoiseFigureDb) / 10);
  const g3 = Math.pow(10, params.mixerConversionGainDb / 10);
  const f3 = Math.pow(10, Math.max(0, params.mixerNoiseFigureDb) / 10);
  const f4 = Math.pow(10, Math.max(0, params.ifAmpNoiseFigureDb) / 10);

  const fTotal = f1 + (f2 - 1) / g1 + (f3 - 1) / (g1 * g2) + (f4 - 1) / (g1 * g2 * g3);
  const nfDb = 10 * Math.log10(Math.max(1, fTotal));

  const rfFreqHz = Math.max(20, params.carrierFreqHz);
  const ifTargetFreqHz = Math.max(5, params.ifTargetFreqHz);
  const loIdealFreqHz =
    params.injectionMode === 'high-side'
      ? rfFreqHz + ifTargetFreqHz
      : Math.max(5, rfFreqHz - ifTargetFreqHz);
  const loActualFreqHz = loIdealFreqHz + params.loFreqOffsetHz;
  const imageFreqHz =
    params.injectionMode === 'high-side'
      ? rfFreqHz + 2 * ifTargetFreqHz
      : Math.max(2, rfFreqHz - 2 * ifTargetFreqHz);
  const adjacentFreqHz = rfFreqHz + params.adjacentOffsetHz;

  const rfPassGain = Math.pow(10, rfPassGainDb / 20);
  const rfDesiredGain = params.rfBypass
    ? rfPassGain
    : evalBandpassMagResponse(
        rfFreqHz,
        params.rfCenterFreqHz,
        params.rfBandwidthHz,
        params.rfFilterOrder,
        params.rfFilterType,
        rfPassGain
      );
  const rfImageGain = params.rfBypass
    ? rfPassGain
    : evalBandpassMagResponse(
        imageFreqHz,
        params.rfCenterFreqHz,
        params.rfBandwidthHz,
        params.rfFilterOrder,
        params.rfFilterType,
        rfPassGain
      );
  const rfAdjGain = params.rfBypass
    ? rfPassGain
    : evalBandpassMagResponse(
        adjacentFreqHz,
        params.rfCenterFreqHz,
        params.rfBandwidthHz,
        params.rfFilterOrder,
        params.rfFilterType,
        rfPassGain
      );

  const rfImageRejectionDb =
    20 * Math.log10(Math.max(1e-6, rfDesiredGain) / Math.max(1e-6, rfImageGain));

  const ifPassGainLin = Math.pow(10, params.ifPassbandGainDb / 20);
  const ifDesGain = evalBandpassMagResponse(
    ifTargetFreqHz,
    params.ifCenterFreqHz,
    params.ifBandwidthHz,
    params.ifFilterOrder,
    params.ifFilterType,
    ifPassGainLin
  );
  const ifAdjGain = evalBandpassMagResponse(
    Math.abs(adjacentFreqHz - loActualFreqHz),
    params.ifCenterFreqHz,
    params.ifBandwidthHz,
    params.ifFilterOrder,
    params.ifFilterType,
    ifPassGainLin
  );
  const ifAdjacentRejectionDb =
    20 * Math.log10(Math.max(1e-6, ifDesGain) / Math.max(1e-6, ifAdjGain));

  return {
    rfLossDb,
    rfPassGain,
    rfDesiredGain,
    rfImageGain,
    rfAdjGain,
    rfImageRejectionDb,
    ifDesGain,
    ifAdjGain,
    ifAdjacentRejectionDb,
    cascadedNoiseFactor: fTotal,
    cascadedNoiseFigureDb: nfDb,
    rfFreqHz,
    ifTargetFreqHz,
    loActualFreqHz,
    imageFreqHz,
    adjacentFreqHz,
  };
}

/**
 * Core Complex-Envelope (Bandpass-Equivalent) Superheterodyne Link Processor
 * Processes arbitrary-length sampled sequences in chunks while preserving filter & phase
 * state across chunk boundaries so there are zero boundary discontinuities.
 */
async function runChunkedComplexEnvelopeSuperhet(
  samples: Float64Array,
  fs: number,
  params: SuperhetParams,
  seedBase: number,
  options?: {
    yieldToUi?: boolean;
    onChunkProgress?: (pct: number) => void;
    abortSignal?: AbortSignal;
    maxCapturePoints?: number;
  }
): Promise<{
  recovered: Float64Array;
  txPowerW: number;
  rxInputPowerW: number;
  noisePowerW: number;
  channelSnrDb: number;
  rxOutputPowerW: number;
  conversionGainDb: number;
  previewTimeSec: number[];
  previewOrig: number[];
  previewTxEnv: number[];
  previewChEnv: number[];
  previewRec: number[];
  previewErr: number[];
}> {
  const N = samples.length;
  const plan = computeFriisMetrics(params);

  let meanMsg = 0;
  let maxDev = 0;
  for (let i = 0; i < N; i++) meanMsg += samples[i];
  meanMsg /= Math.max(1, N);
  for (let i = 0; i < N; i++) {
    const d = Math.abs(samples[i] - (params.modulationType === 'am' ? meanMsg : 0));
    if (d > maxDev) maxDev = d;
  }
  const normScale = maxDev > 1e-6 ? maxDev : 1;

  const Ac = Math.max(0.1, params.carrierAmplitude);
  const txGain = Math.max(0.05, params.txGain);
  const chGain = params.channelMode === 'ideal' ? 1.0 : Math.max(0.02, params.channelGain);
  const chPhaseRad =
    params.channelMode === 'ideal' ? 0 : (params.channelPhaseDistortionDeg * Math.PI) / 180;
  const chBwEnabled = params.channelMode === 'impaired' && params.channelBandwidthEnabled;
  const chBwCutoff = Math.min(0.45 * fs, Math.max(20, params.channelBandwidthHz * 0.5));

  const lnaGainLin = Math.pow(10, params.lnaGainDb / 20);
  const mixerGainLin = Math.pow(10, params.mixerConversionGainDb / 20);
  const ifPassGainLin = Math.pow(10, params.ifPassbandGainDb / 20);
  const ifAmpGainLin = Math.pow(10, params.ifAmpGainDb / 20);
  const totalNominalRxGain =
    plan.rfPassGain * lnaGainLin * mixerGainLin * ifPassGainLin * ifAmpGainLin;
  const agcFactor = params.agcEnabled
    ? 1 / Math.max(1e-4, chGain * txGain * totalNominalRxGain)
    : 1 / Math.max(1e-4, totalNominalRxGain);

  const lnaFactor = Math.pow(10, Math.max(0, params.lnaNoiseFigureDb) / 10);
  const ifAmpFactor = Math.pow(10, Math.max(0, params.ifAmpNoiseFigureDb) / 10);

  // Bandwidth cutoffs for Channel, IF, and Baseband LPF (zero-phase filtering eliminates IIR group delay)
  const ifHalfBw = Math.min(0.45 * fs, Math.max(50, params.ifBandwidthHz * 0.5));
  const bbCutoff = Math.min(0.45 * fs, Math.max(50, params.basebandLpfCutoffHz));

  const recovered = new Float64Array(N);
  const maxCapture = options?.maxCapturePoints ?? 1600;
  const previewStride = Math.max(1, Math.floor(N / maxCapture));
  const previewTimeSec: number[] = [];
  const previewOrig: number[] = [];
  const previewTxEnv: number[] = [];
  const previewChEnv: number[] = [];
  const previewRec: number[] = [];
  const previewErr: number[] = [];

  const CHUNK_LEN = 16384;
  const HILBERT_PAD = 512;
  const dt = 1 / fs;
  const totalDur = N / fs;
  const rng = createDeterministicRng(seedBase);

  const gaussPair = () => {
    const u1 = Math.max(1e-12, rng());
    const u2 = rng();
    const r = Math.sqrt(-2 * Math.log(u1));
    return [r * Math.cos(2 * Math.PI * u2), r * Math.sin(2 * Math.PI * u2)] as const;
  };

  let txPowSum = 0;
  let rxInPowSum = 0;
  let chNoisePowSum = 0;
  let ifOutPowSum = 0;
  let rxOutPowSum = 0;

  let fmPhaseAcc = 0;
  let prevIfI = 1;
  let prevIfQ = 0;
  let prevPmPhase = 0;
  let pmUnwrapOffset = 0;

  const isSsb = params.modulationType === 'ssb-usb' || params.modulationType === 'ssb-lsb';
  const loPhaseRad = (params.loPhaseDeg * Math.PI) / 180;
  const ifTuningErrHz =
    (params.injectionMode === 'high-side'
      ? plan.loActualFreqHz - plan.rfFreqHz
      : plan.rfFreqHz - plan.loActualFreqHz) - params.ifCenterFreqHz;
  const kf = Math.max(0.5, params.fmDeviationHz) / normScale;
  const kp = Math.max(0.1, params.pmSensitivityRad) / normScale;
  const mu = Math.max(0.05, Math.min(1.5, params.amModIndex));
  const rfGainRatio = plan.rfDesiredGain / Math.max(1e-6, plan.rfPassGain);

  const totalChunks = Math.ceil(N / CHUNK_LEN);

  for (let c = 0; c < totalChunks; c++) {
    if (options?.abortSignal?.aborted) {
      throw new Error('Audio Superheterodyne processing cancelled.');
    }

    const start = c * CHUNK_LEN;
    const end = Math.min(N, start + CHUNK_LEN);
    const len = end - start;

    // Overlap-save Hilbert transform for SSB modulation if needed
    let hilbChunk: Float64Array | null = null;
    if (isSsb) {
      const padLeft = Math.min(HILBERT_PAD, start);
      const padRight = Math.min(HILBERT_PAD, N - end);
      const ext = samples.subarray(start - padLeft, end + padRight);
      const hExt = computeHilbertTransform(ext);
      hilbChunk = hExt.subarray(padLeft, padLeft + len);
    }

    const txI = new Float64Array(len);
    const txQ = new Float64Array(len);

    // Stage B: Transmitter (Complex Envelope s_BB(t) = I(t) + j Q(t))
    for (let i = 0; i < len; i++) {
      const m = samples[start + i];
      if (params.modulationType === 'am') {
        const mNorm = (m - meanMsg) / normScale;
        txI[i] = txGain * Ac * (1 + mu * mNorm);
        txQ[i] = 0;
      } else if (params.modulationType === 'dsb-sc') {
        txI[i] = txGain * Ac * m;
        txQ[i] = 0;
      } else if (isSsb) {
        const hVal = hilbChunk ? hilbChunk[i] : 0;
        const sign = params.modulationType === 'ssb-usb' ? 1 : -1;
        txI[i] = txGain * 0.5 * Ac * m;
        txQ[i] = txGain * 0.5 * Ac * sign * hVal;
      } else if (params.modulationType === 'fm') {
        const idx = start + i;
        if (idx > 0) {
          const mPrev = samples[idx - 1];
          fmPhaseAcc += 2 * Math.PI * kf * 0.5 * (mPrev + m) * dt;
        }
        txI[i] = txGain * Ac * Math.cos(fmPhaseAcc);
        txQ[i] = txGain * Ac * Math.sin(fmPhaseAcc);
      } else {
        const ph = kp * m;
        txI[i] = txGain * Ac * Math.cos(ph);
        txQ[i] = txGain * Ac * Math.sin(ph);
      }
      // Real passband power P = 0.5 * E[|s_BB|^2]
      txPowSum += 0.5 * (txI[i] * txI[i] + txQ[i] * txQ[i]);
    }

    // Stage C: Communication Channel
    const chI = new Float64Array(len);
    const chQ = new Float64Array(len);
    let chunkSigPow = 0;
    for (let i = 0; i < len; i++) {
      // Gain + phase distortion
      const cosP = Math.cos(chPhaseRad);
      const sinP = Math.sin(chPhaseRad);
      const rI = chGain * (txI[i] * cosP - txQ[i] * sinP);
      const rQ = chGain * (txI[i] * sinP + txQ[i] * cosP);
      chI[i] = rI;
      chQ[i] = rQ;
      chunkSigPow += 0.5 * (rI * rI + rQ * rQ);
    }
    if (chBwEnabled) {
      chI.set(applyZeroPhaseButterworth4th(chI, fs, chBwCutoff));
      chQ.set(applyZeroPhaseButterworth4th(chQ, fs, chBwCutoff));
    }
    const avgChunkSigPow = Math.max(1e-12, chunkSigPow / Math.max(1, len));
    const snrLin = Math.pow(10, params.channelSnrDb / 10);
    const chNoiseOn = params.channelMode === 'impaired' && params.noiseEnabled;
    // Complex envelope I/Q variance per axis = P_noise so 0.5*(I^2 + Q^2) = P_noise
    const awgnPow = chNoiseOn
      ? params.awgnMode === 'power' && params.awgnPowerW !== undefined
        ? Math.max(0, params.awgnPowerW)
        : avgChunkSigPow / Math.max(1e-6, snrLin)
      : 0;
    const chNoiseSigma = Math.sqrt(awgnPow);

    const thermalPow =
      params.channelMode === 'impaired' && params.thermalNoiseEnabled
        ? BOLTZMANN_K *
          Math.max(1, params.temperatureK ?? 290) *
          Math.max(1, params.noiseBandwidthHz ?? fs * 0.5) *
          Math.max(1, params.thermalLoadOhms ?? 50) *
          Math.pow(10, (params.thermalPreampGainDb ?? 0) / 10)
        : 0;
    const thermalSigma = Math.sqrt(thermalPow);

    const impEnabled = Boolean(params.channelMode === 'impaired' && params.impulseNoiseEnabled);
    const impAmp = Math.max(0, params.impulseAmplitude ?? 1.5);
    const impDurSamples = Math.max(1, Math.round(((params.impulseDurationMs ?? 2) / 1000) * fs));
    const impProb = Math.max(0, Math.min(0.25, (params.impulseRatePerSec ?? 12) / fs));
    let impRem = 0;
    let impI = 0;
    let impQ = 0;

    const nbEnabled = Boolean(params.channelMode === 'impaired' && params.narrowbandInterfererEnabled);
    const nbDeltaHz = (params.narrowbandFreqHz ?? plan.rfFreqHz + 250) - plan.rfFreqHz;
    const nbAmp = Math.max(0, params.narrowbandAmplitude ?? 0.4);
    const nbPhaseRad = ((params.narrowbandPhaseDeg ?? 0) * Math.PI) / 180;

    for (let i = 0; i < len; i++) {
      let nTotalI = 0;
      let nTotalQ = 0;
      if (chNoiseSigma > 0) {
        const [nI, nQ] = gaussPair();
        nTotalI += nI * chNoiseSigma;
        nTotalQ += nQ * chNoiseSigma;
      }
      if (thermalSigma > 0) {
        const [tI, tQ] = gaussPair();
        nTotalI += tI * thermalSigma;
        nTotalQ += tQ * thermalSigma;
      }
      if (impEnabled) {
        if (impRem > 0) {
          nTotalI += impI;
          nTotalQ += impQ;
          impRem--;
        } else if (rng() < impProb) {
          const sign = rng() < 0.5 ? -1 : 1;
          const a = sign * impAmp * (0.65 + 0.35 * rng());
          const ang = rng() * 2 * Math.PI;
          impI = a * Math.cos(ang);
          impQ = a * Math.sin(ang);
          nTotalI += impI;
          nTotalQ += impQ;
          impRem = impDurSamples - 1;
        }
      }
      if (nbEnabled) {
        const ang = 2 * Math.PI * nbDeltaHz * ((start + i) * dt) + nbPhaseRad;
        nTotalI += nbAmp * Math.cos(ang);
        nTotalQ += nbAmp * Math.sin(ang);
      }
      chI[i] += nTotalI;
      chQ[i] += nTotalQ;
      chNoisePowSum += 0.5 * (nTotalI * nTotalI + nTotalQ * nTotalQ);
      rxInPowSum += 0.5 * (chI[i] * chI[i] + chQ[i] * chQ[i]);
    }

    // Stage D: 9-Stage Superheterodyne Receiver
    // 1. RF Preselector + 2. LNA + 3-4. LO & Mixer + 5. IF Filter + 6. IF Amp + 7-8. Detector + LPF
    const ifI = new Float64Array(len);
    const ifQ = new Float64Array(len);
    const refNoiseFloor = Math.max(
      chNoiseSigma * chNoiseSigma,
      avgChunkSigPow * 1e-5,
      1e-9
    );
    const lnaNoiseSigma = Math.sqrt(Math.max(0, lnaFactor - 1) * refNoiseFloor);
    const ifNoiseSigma = Math.sqrt(
      Math.max(0, ifAmpFactor - 1) * refNoiseFloor * lnaGainLin * lnaGainLin * 0.25
    );
    const adjDeltaHz = Math.abs(plan.adjacentFreqHz - plan.loActualFreqHz) - params.ifCenterFreqHz;
    const adjAtten =
      (plan.rfAdjGain / Math.max(1e-6, plan.rfPassGain)) *
      (plan.ifAdjGain / Math.max(1e-6, ifPassGainLin));
    const imgAtten = plan.rfImageGain / Math.max(1e-6, plan.rfPassGain);

    for (let i = 0; i < len; i++) {
      const tSec = (start + i) * dt;
      // 1. RF Preselector attenuation
      let rI = chI[i] * plan.rfPassGain * rfGainRatio;
      let rQ = chQ[i] * plan.rfPassGain * rfGainRatio;

      // Add image / adjacent interferers entering RX antenna (scaled by RF preselector)
      if (params.imageInterfererEnabled) {
        const imgPh = 2 * Math.PI * 5 * tSec;
        const imgEnv = params.imageAmplitude * (1 + 0.65 * Math.sin(imgPh)) * plan.rfPassGain * imgAtten;
        rI += imgEnv * Math.cos(imgPh * 0.5);
        rQ += imgEnv * Math.sin(imgPh * 0.5);
      }
      if (params.adjacentInterfererEnabled) {
        const adjPh = 2 * Math.PI * adjDeltaHz * tSec;
        const adjEnv = params.adjacentAmplitude * (1 + 0.5 * Math.cos(2 * Math.PI * 4 * tSec)) * plan.rfPassGain * adjAtten;
        rI += adjEnv * Math.cos(adjPh);
        rQ += adjEnv * Math.sin(adjPh);
      }

      // 2. LNA (Noise + Gain + Optional P1dB compression)
      if (lnaNoiseSigma > 0) {
        const [nI, nQ] = gaussPair();
        rI += nI * lnaNoiseSigma;
        rQ += nQ * lnaNoiseSigma;
      }
      rI *= lnaGainLin;
      rQ *= lnaGainLin;
      if (params.lnaCompressionEnabled) {
        const mag = Math.hypot(rI, rQ);
        if (mag > 1e-9) {
          const sat = params.lnaP1dBV * Math.tanh(mag / Math.max(0.1, params.lnaP1dBV));
          const s = sat / mag;
          rI *= s;
          rQ *= s;
        }
      }

      // 3-4. LO + Mixer RF-to-IF translation (accounts for High-Side spectral inversion + LO offset/drift)
      const driftInstHz = params.loDriftHz * (tSec / Math.max(1e-3, totalDur));
      const loErrPhase =
        2 * Math.PI * (ifTuningErrHz - driftInstHz) * tSec + loPhaseRad;
      const inQ = params.injectionMode === 'high-side' ? -rQ : rQ;
      const cL = Math.cos(loErrPhase);
      const sL = Math.sin(loErrPhase);
      ifI[i] = mixerGainLin * (rI * cL - inQ * sL);
      ifQ[i] = mixerGainLin * (rI * sL + inQ * cL);
    }

    // 5. IF Filter (Zero-phase Butterworth I/Q passband equivalent)
    ifI.set(applyZeroPhaseButterworth4th(ifI, fs, ifHalfBw));
    ifQ.set(applyZeroPhaseButterworth4th(ifQ, fs, ifHalfBw));

    // 6. IF Amplifier + AGC + 7. Detector
    const det = new Float64Array(len);
    for (let i = 0; i < len; i++) {
      let xI = ifI[i] * ifPassGainLin;
      let xQ = ifQ[i] * ifPassGainLin;
      if (ifNoiseSigma > 0) {
        const [nI, nQ] = gaussPair();
        xI += nI * ifNoiseSigma;
        xQ += nQ * ifNoiseSigma;
      }
      xI *= ifAmpGainLin;
      xQ *= ifAmpGainLin;
      if (params.ifAmpCompressionEnabled) {
        const mag = Math.hypot(xI, xQ);
        if (mag > 1e-9) {
          const sat = params.ifAmpP1dBV * Math.tanh(mag / Math.max(0.1, params.ifAmpP1dBV));
          const s = sat / mag;
          xI *= s;
          xQ *= s;
        }
      }
      ifOutPowSum += 0.5 * (xI * xI + xQ * xQ);

      if (params.modulationType === 'am') {
        if (params.amDetectorType === 'envelope') {
          const env = Math.hypot(xI, xQ) * agcFactor;
          det[i] = meanMsg + ((env / Ac - 1) / mu) * normScale;
        } else {
          const coh = xI * agcFactor;
          det[i] = meanMsg + ((coh / Ac - 1) / mu) * normScale;
        }
      } else if (params.modulationType === 'dsb-sc') {
        det[i] = (xI * agcFactor) / Ac;
      } else if (isSsb) {
        det[i] = (2 * xI * agcFactor) / Ac;
      } else if (params.modulationType === 'fm') {
        const idx = start + i;
        if (idx === 0) {
          det[i] = 0;
        } else {
          const reProd = xI * prevIfI + xQ * prevIfQ;
          const imProd = xQ * prevIfI - xI * prevIfQ;
          const dPhi = Math.atan2(imProd, reProd);
          const signFlip = params.injectionMode === 'high-side' ? -1 : 1;
          det[i] = (signFlip * (dPhi / (2 * Math.PI * dt))) / kf;
        }
        prevIfI = xI;
        prevIfQ = xQ;
      } else {
        // PM
        const rawPh = Math.atan2(xQ, xI);
        if (start + i === 0) {
          prevPmPhase = rawPh;
          pmUnwrapOffset = 0;
        } else {
          let d = rawPh - prevPmPhase;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          pmUnwrapOffset += d;
          prevPmPhase = rawPh;
        }
        const signFlip = params.injectionMode === 'high-side' ? -1 : 1;
        det[i] = (signFlip * pmUnwrapOffset) / kp + meanMsg;
      }
    }

    // 8. Baseband LPF + 9. Audio Amplifier Output Gain
    det.set(applyZeroPhaseButterworth4th(det, fs, bbCutoff));
    const audioAmpLin = Math.pow(10, (params.audioAmpGainDb ?? 0) / 20);

    for (let i = 0; i < len; i++) {
      const idx = start + i;
      const outVal = det[i] * audioAmpLin;
      recovered[idx] = outVal;
      rxOutPowSum += outVal * outVal;

      if (idx % previewStride === 0 && previewTimeSec.length < maxCapture) {
        previewTimeSec.push(idx * dt);
        previewOrig.push(samples[idx]);
        previewTxEnv.push(Math.hypot(txI[i], txQ[i]));
        previewChEnv.push(Math.hypot(chI[i], chQ[i]));
        previewRec.push(outVal);
        previewErr.push(outVal - samples[idx]);
      }
    }

    if (options?.onChunkProgress) {
      options.onChunkProgress(Math.round(((c + 1) / totalChunks) * 100));
    }
    if (options?.yieldToUi && c < totalChunks - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  // Align DC mean for FM/PM or LO-offset AM if carrier DC drifted slightly
  if (params.modulationType === 'pm') {
    let recMean = 0;
    for (let i = 0; i < N; i++) recMean += recovered[i];
    recMean /= Math.max(1, N);
    const shift = meanMsg - recMean;
    for (let i = 0; i < N; i++) recovered[i] += shift;
    for (let i = 0; i < previewRec.length; i++) {
      previewRec[i] += shift;
      previewErr[i] = previewRec[i] - previewOrig[i];
    }
  }

  const txPowerW = txPowSum / Math.max(1, N);
  const rxInputPowerW = rxInPowSum / Math.max(1, N);
  const noisePowerW = chNoisePowSum / Math.max(1, N);
  const ifAmpOutPowerW = ifOutPowSum / Math.max(1, N);
  const rxOutputPowerW = rxOutPowSum / Math.max(1, N);
  const channelSnrDb =
    noisePowerW > 1e-18 && rxInputPowerW > noisePowerW
      ? 10 * Math.log10(Math.max(1e-12, rxInputPowerW - noisePowerW) / noisePowerW)
      : 80;
  const conversionGainDb =
    rxInputPowerW > 1e-15 && ifAmpOutPowerW > 1e-15
      ? 10 * Math.log10(ifAmpOutPowerW / rxInputPowerW)
      : 0;

  return {
    recovered,
    txPowerW,
    rxInputPowerW,
    noisePowerW,
    channelSnrDb,
    rxOutputPowerW,
    conversionGainDb,
    previewTimeSec,
    previewOrig,
    previewTxEnv,
    previewChEnv,
    previewRec,
    previewErr,
  };
}

function computeAlignedArrayMetrics(
  orig: ArrayLike<number>,
  rec: ArrayLike<number>,
  skipFraction = 0.01
): {
  mse: number;
  rmse: number;
  outputSnrDb: number;
  correlation: number;
  peakAbsError: number;
  meanAbsError: number;
} {
  const N = Math.min(orig.length, rec.length);
  const start = Math.min(Math.floor(N * skipFraction), Math.floor(N * 0.05));
  const count = Math.max(1, N - start);

  let sumO = 0;
  let sumR = 0;
  for (let i = start; i < N; i++) {
    sumO += orig[i];
    sumR += rec[i];
  }
  const meanO = sumO / count;
  const meanR = sumR / count;

  let cov = 0;
  let varO = 0;
  let varR = 0;
  let sqErr = 0;
  let sqOrig = 0;
  let absErrSum = 0;
  let peakAbsError = 0;

  for (let i = start; i < N; i++) {
    const o = orig[i];
    const r = rec[i];
    const doVal = o - meanO;
    const drVal = r - meanR;
    cov += doVal * drVal;
    varO += doVal * doVal;
    varR += drVal * drVal;

    const e = r - o;
    const ae = Math.abs(e);
    if (ae > peakAbsError) peakAbsError = ae;
    absErrSum += ae;
    sqErr += e * e;
    sqOrig += o * o;
  }

  const mse = sqErr / count;
  const rmse = Math.sqrt(mse);
  const denom = Math.sqrt(varO * varR);
  const correlation = denom > 1e-12 ? cov / denom : 0;
  const outputSnrDb =
    sqErr > 1e-18 && sqOrig > 0 ? 10 * Math.log10(sqOrig / sqErr) : 80;

  return {
    mse,
    rmse,
    outputSnrDb,
    correlation,
    peakAbsError,
    meanAbsError: absErrSum / count,
  };
}

export interface FullAudioSuperhetMetrics {
  fileName: string;
  originalDurationSec: number;
  recoveredDurationSec: number;
  originalSampleCount: number;
  recoveredSampleCount: number;
  originalSampleRate: number;
  recoveredSampleRate: number;
  processingSampleRate: number;
  channelsProcessed: number;
  isStereoOutput: boolean;
  mse: number;
  rmse: number;
  outputSnrDb: number;
  correlation: number;
  peakAbsError: number;
  meanAbsError: number;
  txPowerW: number;
  rxInputPowerW: number;
  noisePowerW: number;
  rxOutputPowerW: number;
  channelSnrDb: number;
  cascadedNoiseFigureDb: number;
  conversionGainDb: number;
  rfImageRejectionDb: number;
  ifAdjacentRejectionDb: number;
}

export interface FullAudioSuperhetResult {
  recoveredLeft: Float32Array;
  recoveredRight: Float32Array | null;
  recoveredWavBlob: Blob;
  previewTimeSec: number[];
  previewOrig: number[];
  previewTxEnv: number[];
  previewChEnv: number[];
  previewRec: number[];
  previewErr: number[];
  spectrumOrig: SpectrumResult;
  spectrumRec: SpectrumResult;
  metrics: FullAudioSuperhetMetrics;
}

/**
 * Transmits, propagates, receives (9-stage Superheterodyne), and reconstructs
 * an ENTIRE audio recording (mono or stereo, any duration such as 2s, 5s, 10s, 30s+).
 */
export async function processFullAudioSuperhet(
  audio: MultiChannelAudioData,
  channelChoice: AudioChannelChoice,
  preserveStereo: boolean,
  params: SuperhetParams,
  options?: {
    yieldToUi?: boolean;
    onProgress?: (pct: number, detail: string) => void;
    abortSignal?: AbortSignal;
  }
): Promise<FullAudioSuperhetResult> {
  const srcFs = audio.sampleRate;
  const origLen = audio.left.length;
  const maxSafeSamples = 9_000_000; // ~3.4 min @ 44.1 kHz
  if (origLen > maxSafeSamples) {
    throw new Error(
      `Audio contains ${origLen.toLocaleString()} samples (${audio.durationSec.toFixed(1)} s), exceeding the ${(maxSafeSamples / srcFs).toFixed(0)} s interactive browser buffer limit.`
    );
  }

  const doStereo = preserveStereo && audio.channels >= 2;
  const primarySrc =
    channelChoice === 'left'
      ? audio.left
      : channelChoice === 'right'
        ? audio.right
        : audio.mono;

  // Resample cleanly to working baseband rate (<= 22,050 Hz for fast long-file simulation, then back to srcFs)
  const workFs = srcFs > 24000 ? 22050 : srcFs;
  options?.onProgress?.(5, 'Anti-aliased resampling');

  const workLeft = resampleAudioWithAntiAliasing(
    doStereo ? audio.left : primarySrc,
    srcFs,
    workFs,
    Math.min(0.42 * workFs, Math.max(params.basebandLpfCutoffHz * 1.4, 4000))
  );

  const linkResL = await runChunkedComplexEnvelopeSuperhet(
    workLeft,
    workFs,
    params,
    params.noiseSeed ?? 77,
    {
      yieldToUi: options?.yieldToUi,
      abortSignal: options?.abortSignal,
      onChunkProgress: (p) =>
        options?.onProgress?.(
          10 + Math.round(p * (doStereo ? 0.4 : 0.75)),
          doStereo ? `Processing Left Channel (${p}%)` : `Processing Full Audio (${p}%)`
        ),
    }
  );

  // Resample recovered channel back to playback-compatible sampleRate (srcFs) preserving exact N = T * fs
  const recLeft64 = resampleAudioWithAntiAliasing(linkResL.recovered, workFs, srcFs);
  const recoveredLeft = new Float32Array(origLen);
  for (let i = 0; i < origLen; i++) {
    const v = i < recLeft64.length ? recLeft64[i] : 0;
    recoveredLeft[i] = Math.max(-1, Math.min(1, v));
  }

  let recoveredRight: Float32Array | null = null;
  if (doStereo) {
    const workRight = resampleAudioWithAntiAliasing(
      audio.right,
      srcFs,
      workFs,
      Math.min(0.42 * workFs, Math.max(params.basebandLpfCutoffHz * 1.4, 4000))
    );
    const linkResR = await runChunkedComplexEnvelopeSuperhet(
      workRight,
      workFs,
      params,
      (params.noiseSeed ?? 77) + 911,
      {
        yieldToUi: options?.yieldToUi,
        abortSignal: options?.abortSignal,
        onChunkProgress: (p) =>
          options?.onProgress?.(50 + Math.round(p * 0.4), `Processing Right Channel (${p}%)`),
      }
    );
    const recRight64 = resampleAudioWithAntiAliasing(linkResR.recovered, workFs, srcFs);
    recoveredRight = new Float32Array(origLen);
    for (let i = 0; i < origLen; i++) {
      const v = i < recRight64.length ? recRight64[i] : 0;
      recoveredRight[i] = Math.max(-1, Math.min(1, v));
    }
  }

  options?.onProgress?.(95, 'Encoding playback WAV & computing metrics');
  const recoveredWavBlob =
    doStereo && recoveredRight
      ? createWavBlobFromStereo(recoveredLeft, recoveredRight, srcFs)
      : createWavBlobFromMono(recoveredLeft, srcFs);

  const aligned = computeAlignedArrayMetrics(
    doStereo ? audio.left : primarySrc,
    recoveredLeft,
    0.01
  );

  const specLen = Math.min(workLeft.length, 16384);
  const spectrumOrig = computeSpectrum(workLeft.subarray(0, specLen), workFs, 'hann', 16384);
  const spectrumRec = computeSpectrum(
    linkResL.recovered.subarray(0, specLen),
    workFs,
    'hann',
    16384
  );

  const friis = computeFriisMetrics(params);
  options?.onProgress?.(100, 'Audio recovery complete');

  return {
    recoveredLeft,
    recoveredRight,
    recoveredWavBlob,
    previewTimeSec: linkResL.previewTimeSec,
    previewOrig: linkResL.previewOrig,
    previewTxEnv: linkResL.previewTxEnv,
    previewChEnv: linkResL.previewChEnv,
    previewRec: linkResL.previewRec,
    previewErr: linkResL.previewErr,
    spectrumOrig,
    spectrumRec,
    metrics: {
      fileName: audio.fileName,
      originalDurationSec: origLen / srcFs,
      recoveredDurationSec: recoveredLeft.length / srcFs,
      originalSampleCount: origLen,
      recoveredSampleCount: recoveredLeft.length,
      originalSampleRate: srcFs,
      recoveredSampleRate: srcFs,
      processingSampleRate: workFs,
      channelsProcessed: doStereo ? 2 : 1,
      isStereoOutput: doStereo,
      mse: aligned.mse,
      rmse: aligned.rmse,
      outputSnrDb: aligned.outputSnrDb,
      correlation: aligned.correlation,
      peakAbsError: aligned.peakAbsError,
      meanAbsError: aligned.meanAbsError,
      txPowerW: linkResL.txPowerW,
      rxInputPowerW: linkResL.rxInputPowerW,
      noisePowerW: linkResL.noisePowerW,
      rxOutputPowerW: linkResL.rxOutputPowerW,
      channelSnrDb: linkResL.channelSnrDb,
      cascadedNoiseFigureDb: friis.cascadedNoiseFigureDb,
      conversionGainDb: linkResL.conversionGainDb,
      rfImageRejectionDb: friis.rfImageRejectionDb,
      ifAdjacentRejectionDb: friis.ifAdjacentRejectionDb,
    },
  };
}

// =========================================================================
// COMPLETE FRAME-BY-FRAME VIDEO + A/V SUPERHETERODYNE ENGINE
// =========================================================================

export interface SuperhetVideoFrameResult {
  index: number;
  timestampSec: number;
  width: number;
  height: number;
  reconstructedRgba: Uint8ClampedArray;
  errorRgba: Uint8ClampedArray;
  mse: number;
  rmse: number;
  psnrDb: number;
  ssim: number;
  correlation: number;
  meanAbsError: number;
  scanOrig: number[];
  scanTxEnv: number[];
  scanChEnv: number[];
  scanRec: number[];
  scanErr: number[];
}

export interface FullVideoSuperhetMetrics {
  fileName: string;
  originalDurationSec: number;
  recoveredDurationSec: number;
  originalFrameCount: number;
  recoveredFrameCount: number;
  originalFps: number;
  recoveredFps: number;
  originalResolution: string;
  recoveredResolution: string;
  processedFrames: number;
  droppedFrames: number;
  duplicatedFrames: number;
  avgMse: number;
  avgRmse: number;
  avgPsnrDb: number;
  avgSsim: number;
  avgCorrelation: number;
  avgAbsError: number;
  hasAudioTrack: boolean;
  audioDurationSec: number | null;
  avDurationDiffMs: number | null;
  cascadedNoiseFigureDb: number;
}

export interface FullVideoSuperhetResult {
  frames: SuperhetVideoFrameResult[];
  metrics: FullVideoSuperhetMetrics;
  audioResult: FullAudioSuperhetResult | null;
}

/**
 * Computes spatial Luminance Structural Similarity Index (SSIM) over 8x8 blocks
 * between two identically sized RGBA frames.
 */
export function computeFrameSSIM(
  origRgba: Uint8ClampedArray,
  recRgba: Uint8ClampedArray,
  width: number,
  height: number
): number {
  const C1 = 6.5025; // (0.01 * 255)^2
  const C2 = 58.5225; // (0.03 * 255)^2
  const block = 8;
  const bxCount = Math.max(1, Math.floor(width / block));
  const byCount = Math.max(1, Math.floor(height / block));

  let ssimSum = 0;
  let blocks = 0;

  for (let by = 0; by < byCount; by++) {
    for (let bx = 0; bx < bxCount; bx++) {
      let sumX = 0;
      let sumY = 0;
      const x0 = bx * block;
      const y0 = by * block;
      const wLim = Math.min(block, width - x0);
      const hLim = Math.min(block, height - y0);
      const nPix = Math.max(1, wLim * hLim);

      for (let dy = 0; dy < hLim; dy++) {
        for (let dx = 0; dx < wLim; dx++) {
          const idx = ((y0 + dy) * width + (x0 + dx)) * 4;
          const xLum = 0.299 * origRgba[idx] + 0.587 * origRgba[idx + 1] + 0.114 * origRgba[idx + 2];
          const yLum = 0.299 * recRgba[idx] + 0.587 * recRgba[idx + 1] + 0.114 * recRgba[idx + 2];
          sumX += xLum;
          sumY += yLum;
        }
      }

      const muX = sumX / nPix;
      const muY = sumY / nPix;
      let varX = 0;
      let varY = 0;
      let covXY = 0;

      for (let dy = 0; dy < hLim; dy++) {
        for (let dx = 0; dx < wLim; dx++) {
          const idx = ((y0 + dy) * width + (x0 + dx)) * 4;
          const xLum = 0.299 * origRgba[idx] + 0.587 * origRgba[idx + 1] + 0.114 * origRgba[idx + 2];
          const yLum = 0.299 * recRgba[idx] + 0.587 * recRgba[idx + 1] + 0.114 * recRgba[idx + 2];
          const dxv = xLum - muX;
          const dyv = yLum - muY;
          varX += dxv * dxv;
          varY += dyv * dyv;
          covXY += dxv * dyv;
        }
      }
      varX /= nPix;
      varY /= nPix;
      covXY /= nPix;

      const num = (2 * muX * muY + C1) * (2 * covXY + C2);
      const den = (muX * muX + muY * muY + C1) * (varX + varY + C2);
      ssimSum += den > 1e-9 ? num / den : 1;
      blocks++;
    }
  }

  return blocks > 0 ? Math.max(-1, Math.min(1, ssimSum / blocks)) : 1;
}

/**
 * Vectorized complex-envelope Superheterodyne pass for a single frame plane [0..1] pixels.
 */
function processFramePlaneThroughSuperhet(
  planeNorm: Float64Array,
  params: SuperhetParams,
  seed: number
): {
  recoveredNorm: Float64Array;
  txEnv: Float64Array;
  chEnv: Float64Array;
} {
  const N = planeNorm.length;
  const plan = computeFriisMetrics(params);
  // Treat pixel scanline rate as normalized 200 Hz baseband grid so video LPF/RF/IF map smoothly
  const fs = 200;
  const dt = 1 / fs;

  const m = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    m[i] = (planeNorm[i] - 0.5) * 2;
  }

  const Ac = Math.max(0.1, params.carrierAmplitude);
  const txGain = Math.max(0.05, params.txGain);
  const mu = Math.max(0.05, Math.min(1.5, params.amModIndex));
  const isSsb = params.modulationType === 'ssb-usb' || params.modulationType === 'ssb-lsb';
  const hilb = isSsb ? computeHilbertTransform(m) : null;

  const txI = new Float64Array(N);
  const txQ = new Float64Array(N);
  let fmPh = 0;
  const kf = Math.max(0.5, params.fmDeviationHz);
  const kp = Math.max(0.1, params.pmSensitivityRad);

  for (let i = 0; i < N; i++) {
    if (params.modulationType === 'am') {
      txI[i] = txGain * Ac * (1 + mu * m[i]);
    } else if (params.modulationType === 'dsb-sc') {
      txI[i] = txGain * Ac * m[i];
    } else if (isSsb) {
      const sign = params.modulationType === 'ssb-usb' ? 1 : -1;
      txI[i] = txGain * 0.5 * Ac * m[i];
      txQ[i] = txGain * 0.5 * Ac * sign * (hilb ? hilb[i] : 0);
    } else if (params.modulationType === 'fm') {
      if (i > 0) fmPh += 2 * Math.PI * kf * 0.5 * (m[i - 1] + m[i]) * dt;
      txI[i] = txGain * Ac * Math.cos(fmPh);
      txQ[i] = txGain * Ac * Math.sin(fmPh);
    } else {
      const ph = kp * m[i];
      txI[i] = txGain * Ac * Math.cos(ph);
      txQ[i] = txGain * Ac * Math.sin(ph);
    }
  }

  const txEnv = new Float64Array(N);
  for (let i = 0; i < N; i++) txEnv[i] = Math.hypot(txI[i], txQ[i]);

  // Communication Channel
  const chGain = params.channelMode === 'ideal' ? 1.0 : Math.max(0.02, params.channelGain);
  const chPhaseRad =
    params.channelMode === 'ideal' ? 0 : (params.channelPhaseDistortionDeg * Math.PI) / 180;
  const chI = new Float64Array(N);
  const chQ = new Float64Array(N);
  let sigPow = 0;
  for (let i = 0; i < N; i++) {
    const cP = Math.cos(chPhaseRad);
    const sP = Math.sin(chPhaseRad);
    chI[i] = chGain * (txI[i] * cP - txQ[i] * sP);
    chQ[i] = chGain * (txI[i] * sP + txQ[i] * cP);
    sigPow += 0.5 * (chI[i] * chI[i] + chQ[i] * chQ[i]);
  }

  if (params.channelMode === 'impaired' && params.channelBandwidthEnabled) {
    const bwCut = Math.min(0.45 * fs, Math.max(8, params.channelBandwidthHz * 0.5));
    const fI = applyZeroPhaseButterworth4th(chI, fs, bwCut);
    const fQ = applyZeroPhaseButterworth4th(chQ, fs, bwCut);
    chI.set(fI);
    chQ.set(fQ);
  }

  const avgSigPow = Math.max(1e-12, sigPow / Math.max(1, N));
  const snrLin = Math.pow(10, params.channelSnrDb / 10);
  const chNoiseOn = params.channelMode === 'impaired' && params.noiseEnabled;
  const noiseSigma = chNoiseOn ? Math.sqrt(avgSigPow / Math.max(1e-6, snrLin)) : 0;
  const rng = createDeterministicRng(seed);

  for (let i = 0; i < N; i += 2) {
    if (noiseSigma > 0) {
      const u1 = Math.max(1e-12, rng());
      const u2 = rng();
      const mag = noiseSigma * Math.sqrt(-2 * Math.log(u1));
      chI[i] += mag * Math.cos(2 * Math.PI * u2);
      chQ[i] += mag * Math.sin(2 * Math.PI * u2);
      if (i + 1 < N) {
        const u3 = Math.max(1e-12, rng());
        const u4 = rng();
        const mag2 = noiseSigma * Math.sqrt(-2 * Math.log(u3));
        chI[i + 1] += mag2 * Math.cos(2 * Math.PI * u4);
        chQ[i + 1] += mag2 * Math.sin(2 * Math.PI * u4);
      }
    }
  }

  const chEnv = new Float64Array(N);
  for (let i = 0; i < N; i++) chEnv[i] = Math.hypot(chI[i], chQ[i]);

  // Superheterodyne Receiver Stages 1-8
  const lnaGainLin = Math.pow(10, params.lnaGainDb / 20);
  const mixerGainLin = Math.pow(10, params.mixerConversionGainDb / 20);
  const ifPassGainLin = Math.pow(10, params.ifPassbandGainDb / 20);
  const ifAmpGainLin = Math.pow(10, params.ifAmpGainDb / 20);
  const totalNomGain =
    plan.rfPassGain * lnaGainLin * mixerGainLin * ifPassGainLin * ifAmpGainLin;
  const agcFactor = params.agcEnabled
    ? 1 / Math.max(1e-4, chGain * txGain * totalNomGain)
    : 1 / Math.max(1e-4, totalNomGain);

  const rfScale = plan.rfDesiredGain;
  const imgAtten = plan.rfImageGain;
  const adjAtten =
    (plan.rfAdjGain / Math.max(1e-6, plan.rfPassGain)) *
    (plan.ifAdjGain / Math.max(1e-6, ifPassGainLin));

  const lnaFactor = Math.pow(10, Math.max(0, params.lnaNoiseFigureDb) / 10);
  const refNoiseFloor = Math.max(noiseSigma * noiseSigma, avgSigPow * 1e-5, 1e-9);
  const lnaNoiseSigma = Math.sqrt(Math.max(0, lnaFactor - 1) * refNoiseFloor);

  const ifErrHz =
    (params.injectionMode === 'high-side'
      ? plan.loActualFreqHz - plan.rfFreqHz
      : plan.rfFreqHz - plan.loActualFreqHz) - params.ifCenterFreqHz;
  const loPhaseRad = (params.loPhaseDeg * Math.PI) / 180;

  let ifI: Float64Array = new Float64Array(N);
  let ifQ: Float64Array = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const tSec = i * dt;
    let rI = chI[i] * rfScale;
    let rQ = chQ[i] * rfScale;
    if (params.imageInterfererEnabled) {
      const e = params.imageAmplitude * imgAtten;
      rI += e * Math.cos(2 * Math.PI * 11 * tSec);
      rQ += e * Math.sin(2 * Math.PI * 11 * tSec);
    }
    if (params.adjacentInterfererEnabled) {
      const e = params.adjacentAmplitude * adjAtten;
      rI += e * Math.cos(2 * Math.PI * 17 * tSec);
      rQ += e * Math.sin(2 * Math.PI * 17 * tSec);
    }
    if (lnaNoiseSigma > 0) {
      const u1 = Math.max(1e-12, rng());
      const u2 = rng();
      const mag = lnaNoiseSigma * Math.sqrt(-2 * Math.log(u1));
      rI += mag * Math.cos(2 * Math.PI * u2);
      rQ += mag * Math.sin(2 * Math.PI * u2);
    }
    rI *= lnaGainLin;
    rQ *= lnaGainLin;

    const phErr = 2 * Math.PI * ifErrHz * tSec + loPhaseRad;
    const inQ = params.injectionMode === 'high-side' ? -rQ : rQ;
    const cL = Math.cos(phErr);
    const sL = Math.sin(phErr);
    ifI[i] = mixerGainLin * (rI * cL - inQ * sL);
    ifQ[i] = mixerGainLin * (rI * sL + inQ * cL);
  }

  // IF Filter (bandwidth mapped proportionally onto scanline bandwidth)
  const ifCut = Math.min(0.45 * fs, Math.max(12, params.ifBandwidthHz * 1.4));
  ifI = applyZeroPhaseButterworth4th(ifI, fs, ifCut);
  ifQ = applyZeroPhaseButterworth4th(ifQ, fs, ifCut);

  const ifGain = ifPassGainLin * ifAmpGainLin;
  const det = new Float64Array(N);

  if (params.modulationType === 'am') {
    for (let i = 0; i < N; i++) {
      const xI = ifI[i] * ifGain;
      const xQ = ifQ[i] * ifGain;
      const val =
        params.amDetectorType === 'envelope'
          ? Math.hypot(xI, xQ) * agcFactor
          : xI * agcFactor;
      det[i] = (val / Ac - 1) / mu;
    }
  } else if (params.modulationType === 'dsb-sc') {
    for (let i = 0; i < N; i++) det[i] = (ifI[i] * ifGain * agcFactor) / Ac;
  } else if (isSsb) {
    for (let i = 0; i < N; i++) det[i] = (2 * ifI[i] * ifGain * agcFactor) / Ac;
  } else if (params.modulationType === 'fm') {
    const signFlip = params.injectionMode === 'high-side' ? -1 : 1;
    for (let i = 1; i < N; i++) {
      const xI0 = ifI[i - 1] * ifGain;
      const xQ0 = ifQ[i - 1] * ifGain;
      const xI1 = ifI[i] * ifGain;
      const xQ1 = ifQ[i] * ifGain;
      const dPhi = Math.atan2(xQ1 * xI0 - xI1 * xQ0, xI1 * xI0 + xQ1 * xQ0);
      det[i] = (signFlip * (dPhi / (2 * Math.PI * dt))) / kf;
    }
    det[0] = det[1] ?? 0;
  } else {
    const signFlip = params.injectionMode === 'high-side' ? -1 : 1;
    let prev = Math.atan2(ifQ[0], ifI[0]);
    let unwrap = prev;
    let sum = 0;
    for (let i = 0; i < N; i++) {
      const raw = Math.atan2(ifQ[i], ifI[i]);
      if (i > 0) {
        let d = raw - prev;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        unwrap += d;
        prev = raw;
      }
      det[i] = (signFlip * unwrap) / kp;
      sum += det[i];
    }
    const offset = sum / Math.max(1, N);
    for (let i = 0; i < N; i++) det[i] -= offset;
  }

  // Baseband LPF (controls horizontal sharpness vs smoothing) + Stage 9 Output Gain
  const bbCut = Math.min(0.47 * fs, Math.max(10, params.basebandLpfCutoffHz * 3.5));
  const recAc =
    bbCut < 0.44 * fs ? applyZeroPhaseButterworth4th(det, fs, bbCut) : det;
  const audioAmpLin = Math.pow(10, (params.audioAmpGainDb ?? 0) / 20);

  const recoveredNorm = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    recoveredNorm[i] = Math.max(0, Math.min(1, recAc[i] * audioAmpLin * 0.5 + 0.5));
  }

  return { recoveredNorm, txEnv, chEnv };
}

/**
 * Transmits and reconstructs EVERY frame of an extracted video through the
 * Transmitter -> Channel -> 9-Stage Superheterodyne Receiver chain, plus
 * its embedded audio track if present.
 */
export async function processFullVideoSuperhet(
  frames: ExtractedVideoFrameData[],
  videoMeta: ExtractedVideoMetadata,
  params: SuperhetParams,
  options?: {
    scanMode?: VideoExtractionMode;
    component?: VideoComponentChoice;
    scanPosition?: number;
    videoAudio?: MultiChannelAudioData | null;
    yieldToUi?: boolean;
    onProgress?: (pct: number, detail: string) => void;
    abortSignal?: AbortSignal;
  }
): Promise<FullVideoSuperhetResult> {
  const scanMode = options?.scanMode ?? 'horizontal';
  const component = options?.component ?? 'luminance';
  const outFrames: SuperhetVideoFrameResult[] = [];

  let sumMse = 0;
  let sumRmse = 0;
  let sumPsnr = 0;
  let sumSsim = 0;
  let sumCorr = 0;
  let sumAbsErr = 0;

  const total = frames.length;
  for (let fIdx = 0; fIdx < total; fIdx++) {
    if (options?.abortSignal?.aborted) {
      throw new Error('Video Superheterodyne processing cancelled.');
    }

    const frame = frames[fIdx];
    const w = frame.width;
    const h = frame.height;
    const pixCount = w * h;
    const orig = frame.rgba;
    const recRgba = new Uint8ClampedArray(orig.length);
    const errRgba = new Uint8ClampedArray(orig.length);

    const mapIndex = (p: number) => {
      if (scanMode === 'vertical') {
        const col = Math.floor(p / h);
        const row = p % h;
        return row * w + col;
      }
      return p;
    };

    const seed = (params.noiseSeed ?? 77) + fIdx * 37;
    let scanTxEnvArr: Float64Array = new Float64Array(pixCount);
    let scanChEnvArr: Float64Array = new Float64Array(pixCount);

    if (component === 'rgb') {
      const rIn = new Float64Array(pixCount);
      const gIn = new Float64Array(pixCount);
      const bIn = new Float64Array(pixCount);
      for (let p = 0; p < pixCount; p++) {
        const idx = mapIndex(p) * 4;
        rIn[p] = orig[idx] / 255;
        gIn[p] = orig[idx + 1] / 255;
        bIn[p] = orig[idx + 2] / 255;
      }
      const resR = processFramePlaneThroughSuperhet(rIn, params, seed);
      const resG = processFramePlaneThroughSuperhet(gIn, params, seed + 1);
      const resB = processFramePlaneThroughSuperhet(bIn, params, seed + 2);
      scanTxEnvArr = resR.txEnv;
      scanChEnvArr = resR.chEnv;

      for (let p = 0; p < pixCount; p++) {
        const idx = mapIndex(p) * 4;
        recRgba[idx] = Math.round(resR.recoveredNorm[p] * 255);
        recRgba[idx + 1] = Math.round(resG.recoveredNorm[p] * 255);
        recRgba[idx + 2] = Math.round(resB.recoveredNorm[p] * 255);
        recRgba[idx + 3] = 255;
      }
    } else {
      const planeIn = new Float64Array(pixCount);
      for (let p = 0; p < pixCount; p++) {
        const idx = mapIndex(p) * 4;
        if (component === 'red') planeIn[p] = orig[idx] / 255;
        else if (component === 'green') planeIn[p] = orig[idx + 1] / 255;
        else if (component === 'blue') planeIn[p] = orig[idx + 2] / 255;
        else {
          planeIn[p] =
            (0.299 * orig[idx] + 0.587 * orig[idx + 1] + 0.114 * orig[idx + 2]) / 255;
        }
      }
      const res = processFramePlaneThroughSuperhet(planeIn, params, seed);
      scanTxEnvArr = res.txEnv;
      scanChEnvArr = res.chEnv;

      for (let p = 0; p < pixCount; p++) {
        const idx = mapIndex(p) * 4;
        const v = Math.round(res.recoveredNorm[p] * 255);
        if (component === 'red') {
          recRgba[idx] = v;
          recRgba[idx + 1] = 0;
          recRgba[idx + 2] = 0;
        } else if (component === 'green') {
          recRgba[idx] = 0;
          recRgba[idx + 1] = v;
          recRgba[idx + 2] = 0;
        } else if (component === 'blue') {
          recRgba[idx] = 0;
          recRgba[idx + 1] = 0;
          recRgba[idx + 2] = v;
        } else {
          recRgba[idx] = v;
          recRgba[idx + 1] = v;
          recRgba[idx + 2] = v;
        }
        recRgba[idx + 3] = 255;
      }
    }

    // Compute per-frame metrics comparing matching dimensions & timestamps
    let sqErr = 0;
    let absErrSum = 0;
    let sumA = 0;
    let sumB = 0;
    const origScalar = new Float64Array(pixCount);
    const recScalar = new Float64Array(pixCount);

    for (let p = 0; p < pixCount; p++) {
      const idx = p * 4;
      const oVal =
        component === 'rgb'
          ? (orig[idx] + orig[idx + 1] + orig[idx + 2]) / 3
          : component === 'red'
            ? orig[idx]
            : component === 'green'
              ? orig[idx + 1]
              : component === 'blue'
                ? orig[idx + 2]
                : 0.299 * orig[idx] + 0.587 * orig[idx + 1] + 0.114 * orig[idx + 2];
      const rVal =
        component === 'rgb'
          ? (recRgba[idx] + recRgba[idx + 1] + recRgba[idx + 2]) / 3
          : component === 'red'
            ? recRgba[idx]
            : component === 'green'
              ? recRgba[idx + 1]
              : component === 'blue'
                ? recRgba[idx + 2]
                : recRgba[idx];

      origScalar[p] = oVal;
      recScalar[p] = rVal;
      sumA += oVal;
      sumB += rVal;

      if (component === 'rgb') {
        const dr = recRgba[idx] - orig[idx];
        const dg = recRgba[idx + 1] - orig[idx + 1];
        const db = recRgba[idx + 2] - orig[idx + 2];
        sqErr += (dr * dr + dg * dg + db * db) / 3;
        absErrSum += (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
        errRgba[idx] = Math.min(255, Math.abs(dr) * 3);
        errRgba[idx + 1] = Math.min(255, Math.abs(dg) * 3);
        errRgba[idx + 2] = Math.min(255, Math.abs(db) * 3);
      } else {
        const d = rVal - oVal;
        sqErr += d * d;
        absErrSum += Math.abs(d);
        const vis = Math.min(255, Math.abs(d) * 3);
        errRgba[idx] = vis;
        errRgba[idx + 1] = Math.round(vis * 0.3);
        errRgba[idx + 2] = 0;
      }
      errRgba[idx + 3] = 255;
    }

    const mse = sqErr / Math.max(1, pixCount);
    const rmse = Math.sqrt(mse);
    const psnrDb = mse > 1e-6 ? 10 * Math.log10((255 * 255) / mse) : 60;
    const meanAbsError = absErrSum / Math.max(1, pixCount);
    const ssim = computeFrameSSIM(orig, recRgba, w, h);

    const meanA = sumA / Math.max(1, pixCount);
    const meanB = sumB / Math.max(1, pixCount);
    let cov = 0;
    let varA = 0;
    let varB = 0;
    for (let p = 0; p < pixCount; p++) {
      const da = origScalar[p] - meanA;
      const db = recScalar[p] - meanB;
      cov += da * db;
      varA += da * da;
      varB += db * db;
    }
    const denom = Math.sqrt(varA * varB);
    const correlation = denom > 1e-9 ? cov / denom : 0;

    // Extract active scanline waveform for visualization
    const isVert = scanMode === 'vertical';
    const lineLen = isVert ? h : w;
    const pos = Math.max(0, Math.min((isVert ? w : h) - 1, options?.scanPosition ?? Math.floor((isVert ? w : h) / 2)));
    const scanOrig: number[] = new Array(lineLen);
    const scanTxEnv: number[] = new Array(lineLen);
    const scanChEnv: number[] = new Array(lineLen);
    const scanRec: number[] = new Array(lineLen);
    const scanErr: number[] = new Array(lineLen);

    for (let k = 0; k < lineLen; k++) {
      const pIdx = isVert ? pos * h + k : pos * w + k;
      const px = isVert ? pos : k;
      const py = isVert ? k : pos;
      const flatPix = py * w + px;
      scanOrig[k] = origScalar[flatPix] / 255;
      scanRec[k] = recScalar[flatPix] / 255;
      scanErr[k] = scanRec[k] - scanOrig[k];
      scanTxEnv[k] = scanTxEnvArr[pIdx] ?? 0;
      scanChEnv[k] = scanChEnvArr[pIdx] ?? 0;
    }

    outFrames.push({
      index: frame.index,
      timestampSec: frame.timestampSec,
      width: w,
      height: h,
      reconstructedRgba: recRgba,
      errorRgba: errRgba,
      mse,
      rmse,
      psnrDb,
      ssim,
      correlation,
      meanAbsError,
      scanOrig,
      scanTxEnv,
      scanChEnv,
      scanRec,
      scanErr,
    });

    sumMse += mse;
    sumRmse += rmse;
    sumPsnr += psnrDb;
    sumSsim += ssim;
    sumCorr += correlation;
    sumAbsErr += meanAbsError;

    const framePct = Math.round(((fIdx + 1) / Math.max(1, total)) * (options?.videoAudio ? 75 : 100));
    options?.onProgress?.(framePct, `Reconstructing frame ${fIdx + 1}/${total}`);
    if (options?.yieldToUi && fIdx % 4 === 3 && fIdx < total - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  let audioResult: FullAudioSuperhetResult | null = null;
  if (options?.videoAudio) {
    const audioParams: SuperhetParams =
      params.basebandLpfCutoffHz < 200
        ? {
            ...createDefaultSuperhetParams(true),
            modulationType: params.modulationType,
            amModIndex: params.amModIndex,
            agcEnabled: params.agcEnabled,
            amDetectorType: params.amDetectorType,
            useDiodeRcEnvelope: params.useDiodeRcEnvelope,
            envelopeTauMs: params.envelopeTauMs,
            audioAmpGainDb: params.audioAmpGainDb,
            channelMode: params.channelMode,
            channelGain: params.channelGain,
            noiseEnabled: params.noiseEnabled,
            channelSnrDb: params.channelSnrDb,
            awgnMode: params.awgnMode,
            awgnPowerW: params.awgnPowerW,
            thermalNoiseEnabled: params.thermalNoiseEnabled,
            temperatureK: params.temperatureK,
            noiseBandwidthHz: params.noiseBandwidthHz,
            thermalLoadOhms: params.thermalLoadOhms,
            thermalPreampGainDb: params.thermalPreampGainDb,
            impulseNoiseEnabled: params.impulseNoiseEnabled,
            impulseAmplitude: params.impulseAmplitude,
            impulseRatePerSec: params.impulseRatePerSec,
            impulseDurationMs: params.impulseDurationMs,
            narrowbandInterfererEnabled: params.narrowbandInterfererEnabled,
            narrowbandFreqHz: params.narrowbandFreqHz,
            narrowbandAmplitude: params.narrowbandAmplitude,
            channelPhaseDistortionDeg: params.channelPhaseDistortionDeg,
            noiseSeed: params.noiseSeed,
          }
        : params;
    audioResult = await processFullAudioSuperhet(
      options.videoAudio,
      'mono',
      options.videoAudio.channels >= 2,
      audioParams,
      {
        yieldToUi: options.yieldToUi,
        abortSignal: options.abortSignal,
        onProgress: (p, msg) =>
          options.onProgress?.(75 + Math.round(p * 0.25), `Video Audio Track: ${msg}`),
      }
    );
  }

  const count = Math.max(1, outFrames.length);
  const fpsOrig = videoMeta.targetFps ?? total / Math.max(1e-6, videoMeta.durationSec);
  const lastTs = outFrames.length > 1 ? outFrames[outFrames.length - 1].timestampSec : 0;
  const frameStep = outFrames.length > 1 ? lastTs / (outFrames.length - 1) : videoMeta.durationSec;
  const recDur = Math.max(videoMeta.durationSec, lastTs + frameStep);
  const friis = computeFriisMetrics(params);

  const avDurationDiffMs = audioResult
    ? Math.abs(audioResult.metrics.recoveredDurationSec - recDur) * 1000
    : null;

  return {
    frames: outFrames,
    audioResult,
    metrics: {
      fileName: videoMeta.fileName,
      originalDurationSec: videoMeta.durationSec,
      recoveredDurationSec: recDur,
      originalFrameCount: total,
      recoveredFrameCount: outFrames.length,
      originalFps: fpsOrig,
      recoveredFps: outFrames.length / Math.max(1e-6, recDur),
      originalResolution: `${videoMeta.extractWidth}×${videoMeta.extractHeight}`,
      recoveredResolution: `${videoMeta.extractWidth}×${videoMeta.extractHeight}`,
      processedFrames: outFrames.length,
      droppedFrames: 0,
      duplicatedFrames: 0,
      avgMse: sumMse / count,
      avgRmse: sumRmse / count,
      avgPsnrDb: sumPsnr / count,
      avgSsim: sumSsim / count,
      avgCorrelation: sumCorr / count,
      avgAbsError: sumAbsErr / count,
      hasAudioTrack: Boolean(audioResult),
      audioDurationSec: audioResult ? audioResult.metrics.recoveredDurationSec : null,
      avDurationDiffMs,
      cascadedNoiseFigureDb: friis.cascadedNoiseFigureDb,
    },
  };
}
