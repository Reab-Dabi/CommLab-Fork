import { zeroPhaseLowPass4th } from './audioTx';
import {
  applyCommunicationChannel,
  type ChannelConfig,
  type ChannelMode,
  type ExtendedChannelResult,
} from './channel';
import { computeSpectrum, findDominantPeak, nextPowerOfTwo } from './fft';
import { computePerformanceComparison } from './performance';
import type { SpectrumResult, WindowType } from './types';

export type DsbEndToEndWaveform = 'sinusoid' | 'square' | 'triangle' | 'composite';
export type DsbEndToEndFilterType = 'butterworth' | 'fir-blackman';
export type DsbReceiverMode = 'coherent' | 'costas' | 'comparison';

export interface SignalSummaryStats {
  peakV: number;
  rmsV: number;
  meanPowerW: number;
}

export type DsbChannelConfig = ChannelConfig & {
  mode: ChannelMode;
  gain: number;
  noiseEnabled: boolean;
  snrDb: number;
  narrowbandFreqHz: number;
  narrowbandAmplitude: number;
  narrowbandPhaseDeg: number;
};

export interface DsbTransmitterConfig {
  messageWaveform: DsbEndToEndWaveform;
  messageAmplitude: number; // Am (V)
  messageFrequencyHz: number; // fm (Hz)
  messagePhaseDeg: number; // phi_m (deg)
  comp2Amplitude: number;
  comp2FrequencyHz: number;
  comp2PhaseDeg: number;
  inputGain: number; // Input message gain before modulator
  durationSec: number; // Simulation duration T (s)

  // Carrier Generator
  carrierAmplitude: number; // Ac (V)
  carrierFrequencyHz: number; // fc (Hz)
  carrierPhaseDeg: number; // phi_c (deg)

  // Balanced (Product) Modulator parameters
  messageInputGain: number; // g_m
  carrierInputGain: number; // g_c
  productModulatorGain: number; // g_prod
  modulatorScalingFactor: number; // k_scale

  messageBandwidthHz: number; // Estimated/configured message bandwidth W (Hz)
  windowType: WindowType;
}

export interface DsbCoherentReceiverConfig {
  loFrequencyHz: number; // f_LO (Hz)
  linkLoToCarrierFreq: boolean;
  loAmplitude: number; // A_LO (V)
  loPhaseDeg: number; // phi_LO (deg)
  freqErrorHz: number; // Delta f (Hz)
  phaseErrorDeg: number; // phi_err (deg)
  multiplierGain: number; // G_mult
  lpfCutoffHz: number; // Hz
  lpfOrder: number; // 2, 4, 6, 8
  lpfType: DsbEndToEndFilterType;
  outputGain: number; // G_out
  agcEnabled: boolean;
}

export interface DsbCostasLoopConfig {
  initialNcoFreqHz: number; // f_nco0 (Hz)
  linkNcoToCarrierFreq: boolean;
  initialNcoPhaseDeg: number; // phi_nco0 (deg)
  freqOffsetHz: number; // Initial frequency offset (Hz)
  phaseOffsetDeg: number; // Initial phase offset (deg)
  proportionalGainKp: number; // Loop filter Kp (Hz/rad normalized)
  integralGainKi: number; // Loop filter Ki (Hz/(rad*s) normalized)
  loopBandwidthHz: number; // Bn (Hz)
  dampingFactor: number; // zeta
  ncoRangeHz: number; // +/- Delta f_max (Hz)
  iLpfCutoffHz: number; // In-phase arm LPF cutoff (Hz)
  qLpfCutoffHz: number; // Quadrature arm LPF cutoff (Hz)
  outputFilterCutoffHz: number; // Final receiver output filter cutoff (Hz)
  outputGain: number; // Final output scaling
  agcEnabled: boolean;
}

export interface DsbEndToEndConfig {
  tx: DsbTransmitterConfig;
  channel: DsbChannelConfig;
  coherent: DsbCoherentReceiverConfig;
  costas: DsbCostasLoopConfig;
}

export interface DsbTransmitterStageResult {
  t: Float64Array;
  fs: number;
  durationSec: number;
  rawMessage: Float64Array; // Original m_raw(t)
  messageAfterInputGain: Float64Array; // m_in(t) = inputGain * m_raw(t)
  carrier: Float64Array; // c(t) = Ac * cos(2pi fc t + phi_c)
  modulatorMessageInput: Float64Array; // g_m * m_in(t)
  modulatorCarrierInput: Float64Array; // g_c * c(t)
  productOutput: Float64Array; // g_prod * m_mod(t) * c_mod(t)
  transmitted: Float64Array; // s(t) = k_scale * productOutput(t)
  effectiveConversionGainV: number; // Ac * g_m * g_c * g_prod * k_scale
  messageBandwidthHz: number;
  transmittedBandwidthHz: number;
  usbRangeHz: [number, number];
  lsbRangeHz: [number, number];
  measuredUsbPeakV: number;
  measuredLsbPeakV: number;
  residualCarrierV: number;
  carrierSuppressionDb: number;
  equationSummary: string;
  stats: {
    rawMessage: SignalSummaryStats;
    messageAfterInputGain: SignalSummaryStats;
    carrier: SignalSummaryStats;
    modulatorMessageInput: SignalSummaryStats;
    modulatorCarrierInput: SignalSummaryStats;
    productOutput: SignalSummaryStats;
    transmitted: SignalSummaryStats;
  };
  spectra: {
    rawMessage: SpectrumResult;
    messageAfterInputGain: SpectrumResult;
    carrier: SpectrumResult;
    modulatorMessageInput: SpectrumResult;
    modulatorCarrierInput: SpectrumResult;
    productOutput: SpectrumResult;
    transmitted: SpectrumResult;
  };
}

export interface DsbChannelStageResult {
  mode: ChannelMode;
  t: Float64Array;
  fs: number;
  inputSignal: Float64Array;
  rawChannel: ExtendedChannelResult;
  channelFreqOffsetHz: number;
  spectra: {
    input: SpectrumResult;
    afterGain: SpectrumResult;
    afterBandwidth: SpectrumResult;
    afterPhase: SpectrumResult;
    afterAwgn: SpectrumResult;
    afterThermal: SpectrumResult;
    afterImpulse: SpectrumResult;
    afterInterference: SpectrumResult;
    finalOutput: SpectrumResult;
    noiseTotal: SpectrumResult;
  };
  stats: {
    input: SignalSummaryStats;
    afterGain: SignalSummaryStats;
    afterBandwidth: SignalSummaryStats;
    afterPhase: SignalSummaryStats;
    afterAwgn: SignalSummaryStats;
    afterThermal: SignalSummaryStats;
    afterImpulse: SignalSummaryStats;
    afterInterference: SignalSummaryStats;
    finalOutput: SignalSummaryStats;
  };
}

export interface DsbCoherentReceiverStageResult {
  t: Float64Array;
  fs: number;
  receivedInput: Float64Array;
  localOscillator: Float64Array;
  multiplierOutput: Float64Array;
  lpfOutput: Float64Array;
  recoveredMessage: Float64Array;
  errorWaveform: Float64Array;
  effectiveLoFreqHz: number;
  effectiveLoPhaseDeg: number;
  lpfCutoffHz: number;
  lpfOrder: number;
  lpfType: DsbEndToEndFilterType;
  theoreticalPhaseScale: number; // cos(phi)
  spectra: {
    receivedInput: SpectrumResult;
    localOscillator: SpectrumResult;
    multiplierOutput: SpectrumResult;
    lpfOutput: SpectrumResult;
    recoveredMessage: SpectrumResult;
  };
  stats: {
    receivedInput: SignalSummaryStats;
    localOscillator: SignalSummaryStats;
    multiplierOutput: SignalSummaryStats;
    lpfOutput: SignalSummaryStats;
    recoveredMessage: SignalSummaryStats;
  };
  metrics: {
    mse: number;
    rmse: number;
    correlation: number;
    outputSnrDb: number;
    recoveryDelayMs: number;
  };
}

export interface DsbCostasReceiverStageResult {
  t: Float64Array;
  fs: number;
  receivedInput: Float64Array;
  inPhaseCarrier: Float64Array;
  quadratureCarrier: Float64Array;
  iMultiplierOutput: Float64Array;
  qMultiplierOutput: Float64Array;
  iFilteredOutput: Float64Array;
  qFilteredOutput: Float64Array;
  phaseErrorSignal: Float64Array; // e(t) = I(t)*Q(t)
  loopFilterOutput: Float64Array; // Delta f_ctrl(t) in Hz
  ncoFreqHzTrace: Float64Array; // Instantaneous NCO frequency (Hz)
  phaseErrorDegTrace: Float64Array; // Instantaneous phase error vs incoming carrier (deg)
  recoveredCarrier: Float64Array; // cos(theta_nco)
  recoveredMessage: Float64Array; // Final recovered baseband output
  errorWaveform: Float64Array;
  spectra: {
    receivedInput: SpectrumResult;
    inPhaseCarrier: SpectrumResult;
    quadratureCarrier: SpectrumResult;
    iMultiplierOutput: SpectrumResult;
    qMultiplierOutput: SpectrumResult;
    iFilteredOutput: SpectrumResult;
    qFilteredOutput: SpectrumResult;
    recoveredCarrier: SpectrumResult;
    recoveredMessage: SpectrumResult;
  };
  stats: {
    receivedInput: SignalSummaryStats;
    iFilteredOutput: SignalSummaryStats;
    qFilteredOutput: SignalSummaryStats;
    recoveredMessage: SignalSummaryStats;
  };
  telemetry: {
    locked: boolean;
    lockStatusLabel: 'Locked' | 'Locked (180° Ambiguity)' | 'Acquiring' | 'Unlocked';
    phaseAmbiguity180: boolean;
    signPolarity: 1 | -1;
    targetRxFreqHz: number;
    initialNcoFreqHz: number;
    estimatedCarrierFreqHz: number;
    estimatedPhaseDeg: number;
    residualFreqErrorHz: number;
    finalPhaseErrorDeg: number;
    steadyStatePhaseErrorDeg: number;
    acquisitionDelayMs: number | null; // null if not locked
    kpUsed: number;
    kiUsed: number;
    loopBandwidthHz: number;
    dampingFactor: number;
    ncoRangeHz: number;
    saturationFraction: number;
  };
  metrics: {
    mse: number;
    rmse: number;
    correlation: number;
    outputSnrDb: number;
    steadyMse: number;
    steadyRmse: number;
    steadyCorrelation: number;
    steadyOutputSnrDb: number;
    recoveryDelayMs: number | null;
  };
}

export interface DsbReceiverComparisonResult {
  coherent: DsbCoherentReceiverStageResult;
  costas: DsbCostasReceiverStageResult;
  coherentMetrics: {
    mse: number;
    rmse: number;
    correlation: number;
    outputSnrDb: number;
    recoveryDelayMs: number;
  };
  costasMetrics: {
    mse: number;
    rmse: number;
    correlation: number;
    outputSnrDb: number;
    steadyMse: number;
    steadyRmse: number;
    steadyCorrelation: number;
    steadyOutputSnrDb: number;
    recoveryDelayMs: number | null;
    phaseAmbiguity180: boolean;
    locked: boolean;
  };
}

export interface DsbEndToEndResult {
  tx: DsbTransmitterStageResult;
  channel: DsbChannelStageResult;
  coherent: DsbCoherentReceiverStageResult;
  costas: DsbCostasReceiverStageResult;
  comparison: DsbReceiverComparisonResult;
}

// =========================================================================
// MATH & FILTER PRIMITIVES
// =========================================================================

export function computeDsbSignalStats(arr: ArrayLike<number>): SignalSummaryStats {
  const N = arr.length;
  if (N === 0) return { peakV: 0, rmsV: 0, meanPowerW: 0 };
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < N; i++) {
    const v = arr[i];
    const av = Math.abs(v);
    if (av > peak) peak = av;
    sumSq += v * v;
  }
  const meanPowerW = sumSq / N;
  return { peakV: peak, rmsV: Math.sqrt(meanPowerW), meanPowerW };
}

function interpLinear(src: ArrayLike<number>, pos: number): number {
  const N = src.length;
  if (N === 0) return 0;
  if (N === 1) return src[0];
  const c = Math.max(0, Math.min(N - 1, pos));
  const i0 = Math.floor(c);
  const i1 = Math.min(N - 1, i0 + 1);
  const f = c - i0;
  return src[i0] * (1 - f) + src[i1] * f;
}

function designLowpassBiquad(fs: number, cutoffHz: number, q = Math.SQRT1_2) {
  const fc = Math.min(0.45 * fs, Math.max(0.5, cutoffHz));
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

export function applyDsbLowPass(
  signal: Float64Array,
  fs: number,
  cutoffHz: number,
  order: number,
  type: DsbEndToEndFilterType
): Float64Array {
  const N = signal.length;
  if (N < 8) return new Float64Array(signal);
  const fcNorm = Math.min(0.45, Math.max(0.0005, cutoffHz / fs));

  if (type === 'fir-blackman') {
    const tapsBase = Math.max(21, Math.min(255, order * 24 + 1));
    const M = tapsBase % 2 === 0 ? tapsBase + 1 : tapsBase;
    const half = (M - 1) / 2;
    const h = new Float64Array(M);
    let sum = 0;
    for (let n = 0; n < M; n++) {
      const k = n - half;
      const sinc = k === 0 ? 2 * fcNorm : Math.sin(2 * Math.PI * fcNorm * k) / (Math.PI * k);
      const w =
        0.42 -
        0.5 * Math.cos((2 * Math.PI * n) / (M - 1)) +
        0.08 * Math.cos((4 * Math.PI * n) / (M - 1));
      h[n] = sinc * w;
      sum += h[n];
    }
    if (sum > 0) for (let n = 0; n < M; n++) h[n] /= sum;
    const out = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      let acc = 0;
      for (let m = 0; m < M; m++) {
        const idx = Math.max(0, Math.min(N - 1, n + m - half));
        acc += signal[idx] * h[m];
      }
      out[n] = acc;
    }
    return out;
  }

  // Zero-phase Butterworth cascade of order/2 biquad passes (default 4th order uses zeroPhaseLowPass4th)
  const clampedOrder = Math.max(2, Math.min(8, Math.round(order)));
  if (clampedOrder === 4) {
    return zeroPhaseLowPass4th(signal, fs, Math.min(0.45 * fs, Math.max(1, cutoffHz)));
  }

  const buf = new Float64Array(signal);
  const stages = Math.max(1, Math.round(clampedOrder / 2));
  const c = designLowpassBiquad(fs, cutoffHz, Math.SQRT1_2);
  for (let s = 0; s < stages; s++) {
    let x1 = buf[0],
      x2 = buf[0],
      y1 = buf[0],
      y2 = buf[0];
    for (let i = 0; i < N; i++) {
      const x0 = buf[i];
      const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      buf[i] = y0;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
    }
    buf.reverse();
    x1 = buf[0];
    x2 = buf[0];
    y1 = buf[0];
    y2 = buf[0];
    for (let i = 0; i < N; i++) {
      const x0 = buf[i];
      const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      buf[i] = y0;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
    }
    buf.reverse();
  }
  return buf;
}

export function deriveCostasPiGainsFromBw(
  loopBandwidthHz: number,
  dampingFactor: number
): { kp: number; ki: number } {
  const bn = Math.max(1, loopBandwidthHz);
  const zeta = Math.max(0.2, Math.min(2.5, dampingFactor));
  const wn = (2 * bn) / (zeta + 1 / (4 * zeta));
  const kp = (2 * zeta * wn) / (2 * Math.PI);
  const ki = (wn * wn) / (2 * Math.PI);
  return { kp, ki };
}

export function deriveCostasBwFromPiGains(
  kp: number,
  ki: number
): { loopBandwidthHz: number; dampingFactor: number } {
  const safeKi = Math.max(0.1, ki);
  const safeKp = Math.max(0.05, kp);
  const wn = Math.sqrt(2 * Math.PI * safeKi);
  const zeta = Math.max(0.15, Math.min(3.0, (2 * Math.PI * safeKp) / (2 * wn)));
  const bn = (wn / 2) * (zeta + 1 / (4 * zeta));
  return { loopBandwidthHz: bn, dampingFactor: zeta };
}

function generateMathSample(
  tx: DsbTransmitterConfig,
  t: number
): number {
  const phi1 = (tx.messagePhaseDeg * Math.PI) / 180;
  const f1 = tx.messageFrequencyHz;
  const a1 = tx.messageAmplitude;
  if (tx.messageWaveform === 'square') {
    return a1 * (Math.sin(2 * Math.PI * f1 * t + phi1) >= 0 ? 1 : -1);
  }
  if (tx.messageWaveform === 'triangle') {
    const ph = ((t * f1 + tx.messagePhaseDeg / 360) % 1 + 1) % 1;
    return a1 * (1 - 4 * Math.abs(ph - 0.5));
  }
  if (tx.messageWaveform === 'composite') {
    const phi2 = (tx.comp2PhaseDeg * Math.PI) / 180;
    return (
      a1 * Math.cos(2 * Math.PI * f1 * t + phi1) +
      tx.comp2Amplitude * Math.cos(2 * Math.PI * tx.comp2FrequencyHz * t + phi2)
    );
  }
  return a1 * Math.cos(2 * Math.PI * f1 * t + phi1);
}

export function computeDsbInternalFs(
  fcHz: number,
  msgBwHz: number,
  isAudioSource: boolean
): number {
  const base = Math.max(8 * fcHz, 6 * (fcHz + msgBwHz));
  if (isAudioSource) {
    return Math.min(192000, Math.max(48000, Math.ceil(base / 2000) * 2000));
  }
  return Math.min(64000, Math.max(8000, Math.ceil(base / 500) * 500));
}

// =========================================================================
// STAGE 1: DSB-SC TRANSMITTER (BALANCED PRODUCT MODULATOR)
// =========================================================================

export function runDsbTransmitterStage(
  tx: DsbTransmitterConfig,
  options?: {
    rawMessageSamples?: ArrayLike<number> | null;
    isAudioSource?: boolean;
  }
): DsbTransmitterStageResult {
  const fc = Math.max(30, tx.carrierFrequencyHz);
  const Ac = Math.max(0.05, tx.carrierAmplitude);
  const phiC = (tx.carrierPhaseDeg * Math.PI) / 180;
  const hasExternal = Boolean(options?.rawMessageSamples && options.rawMessageSamples.length >= 2);

  const msgBw = hasExternal
    ? Math.max(5, tx.messageBandwidthHz)
    : tx.messageWaveform === 'composite'
      ? Math.max(tx.messageFrequencyHz, tx.comp2FrequencyHz)
      : tx.messageWaveform === 'square' || tx.messageWaveform === 'triangle'
        ? tx.messageFrequencyHz * 5
        : tx.messageFrequencyHz;

  const fs = computeDsbInternalFs(fc, msgBw, Boolean(options?.isAudioSource));
  const dur = Math.max(0.01, tx.durationSec);
  const N = Math.max(128, Math.min(32768, Math.round(fs * dur)));
  const t = new Float64Array(N);
  for (let i = 0; i < N; i++) t[i] = i / fs;

  const rawMessage = new Float64Array(N);
  if (hasExternal && options?.rawMessageSamples) {
    const ext = options.rawMessageSamples;
    const M = ext.length;
    let peak = 0;
    let mean = 0;
    for (let i = 0; i < M; i++) mean += ext[i];
    mean /= M;
    for (let i = 0; i < M; i++) {
      const a = Math.abs(ext[i] - mean);
      if (a > peak) peak = a;
    }
    const scale = peak > 1e-9 ? tx.messageAmplitude / peak : 1;
    for (let i = 0; i < N; i++) {
      const pos = N > 1 ? (i / (N - 1)) * (M - 1) : 0;
      rawMessage[i] = (interpLinear(ext, pos) - mean) * scale;
    }
  } else {
    for (let i = 0; i < N; i++) {
      rawMessage[i] = generateMathSample(tx, t[i]);
    }
  }

  const gIn = tx.inputGain;
  const gM = tx.messageInputGain;
  const gC = tx.carrierInputGain;
  const gProd = tx.productModulatorGain;
  const kScale = tx.modulatorScalingFactor;

  const messageAfterInputGain = new Float64Array(N);
  const carrier = new Float64Array(N);
  const modulatorMessageInput = new Float64Array(N);
  const modulatorCarrierInput = new Float64Array(N);
  const productOutput = new Float64Array(N);
  const transmitted = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    const mIn = gIn * rawMessage[i];
    const cRaw = Ac * Math.cos(2 * Math.PI * fc * t[i] + phiC);
    const mMod = gM * mIn;
    const cMod = gC * cRaw;
    const pOut = gProd * mMod * cMod;
    const sTx = kScale * pOut;

    messageAfterInputGain[i] = mIn;
    carrier[i] = cRaw;
    modulatorMessageInput[i] = mMod;
    modulatorCarrierInput[i] = cMod;
    productOutput[i] = pOut;
    transmitted[i] = sTx;
  }

  const fftLen = Math.min(16384, Math.max(1024, nextPowerOfTwo(N)));
  const win = tx.windowType ?? 'hann';
  const specTx = computeSpectrum(transmitted, fs, win, fftLen);
  const span = Math.max(msgBw * 1.4, 30);
  const usbPeak = findDominantPeak(specTx, fc + 1, Math.min(fs * 0.49, fc + span), false);
  const lsbPeak = findDominantPeak(specTx, Math.max(1, fc - span), Math.max(2, fc - 1), false);

  const df = fs / fftLen;
  const carrierIdx = Math.round(fc / df);
  let residualCarrierV = 0;
  for (let k = Math.max(0, carrierIdx - 1); k <= Math.min(specTx.ampSingle.length - 1, carrierIdx + 1); k++) {
    if (specTx.ampSingle[k] > residualCarrierV) residualCarrierV = specTx.ampSingle[k];
  }
  const sidePeak = Math.max(usbPeak.amplitudeV, lsbPeak.amplitudeV, 1e-12);
  const carrierSuppressionDb = 20 * Math.log10(sidePeak / Math.max(1e-9, residualCarrierV));

  const effectiveConversionGainV = Ac * gIn * gM * gC * gProd * kScale;
  const equationSummary = `s(t) = k·g_prod·(g_m·g_in·m(t))·(g_c·Ac·cos(2π·${fc.toFixed(0)}t + ${tx.carrierPhaseDeg.toFixed(0)}°)) = ${effectiveConversionGainV.toFixed(3)}·m_norm(t)·cos(ωc t + φc)`;

  return {
    t,
    fs,
    durationSec: dur,
    rawMessage,
    messageAfterInputGain,
    carrier,
    modulatorMessageInput,
    modulatorCarrierInput,
    productOutput,
    transmitted,
    effectiveConversionGainV,
    messageBandwidthHz: msgBw,
    transmittedBandwidthHz: 2 * msgBw,
    usbRangeHz: [fc, fc + msgBw],
    lsbRangeHz: [Math.max(0, fc - msgBw), fc],
    measuredUsbPeakV: usbPeak.amplitudeV,
    measuredLsbPeakV: lsbPeak.amplitudeV,
    residualCarrierV,
    carrierSuppressionDb,
    equationSummary,
    stats: {
      rawMessage: computeDsbSignalStats(rawMessage),
      messageAfterInputGain: computeDsbSignalStats(messageAfterInputGain),
      carrier: computeDsbSignalStats(carrier),
      modulatorMessageInput: computeDsbSignalStats(modulatorMessageInput),
      modulatorCarrierInput: computeDsbSignalStats(modulatorCarrierInput),
      productOutput: computeDsbSignalStats(productOutput),
      transmitted: computeDsbSignalStats(transmitted),
    },
    spectra: {
      rawMessage: computeSpectrum(rawMessage, fs, win, fftLen),
      messageAfterInputGain: computeSpectrum(messageAfterInputGain, fs, win, fftLen),
      carrier: computeSpectrum(carrier, fs, win, fftLen),
      modulatorMessageInput: computeSpectrum(modulatorMessageInput, fs, win, fftLen),
      modulatorCarrierInput: computeSpectrum(modulatorCarrierInput, fs, win, fftLen),
      productOutput: computeSpectrum(productOutput, fs, win, fftLen),
      transmitted: specTx,
    },
  };
}

// =========================================================================
// STAGE 2: COMMUNICATION CHANNEL
// =========================================================================

export function runDsbChannelStage(
  txStage: DsbTransmitterStageResult,
  channelConfig: DsbChannelConfig,
  fcHz: number,
  windowType: WindowType = 'hann'
): DsbChannelStageResult {
  const fs = txStage.fs;
  const input = txStage.transmitted;
  const rawChannel = applyCommunicationChannel(input, {
    ...channelConfig,
    fs,
    isBaseband: false,
    centerFreqHz: fcHz,
  });
  const fftLen = txStage.spectra.transmitted.fftSize;

  return {
    mode: channelConfig.mode,
    t: txStage.t,
    fs,
    inputSignal: input,
    rawChannel,
    channelFreqOffsetHz: channelConfig.mode === 'impaired' ? (channelConfig.freqOffsetHz ?? 0) : 0,
    spectra: {
      input: txStage.spectra.transmitted,
      afterGain: computeSpectrum(rawChannel.afterGainSignal, fs, windowType, fftLen),
      afterBandwidth: computeSpectrum(rawChannel.afterBandwidthSignal, fs, windowType, fftLen),
      afterPhase: computeSpectrum(rawChannel.afterPhaseSignal, fs, windowType, fftLen),
      afterAwgn: computeSpectrum(rawChannel.afterAwgnSignal, fs, windowType, fftLen),
      afterThermal: computeSpectrum(rawChannel.afterThermalSignal, fs, windowType, fftLen),
      afterImpulse: computeSpectrum(rawChannel.afterImpulseSignal, fs, windowType, fftLen),
      afterInterference: computeSpectrum(rawChannel.afterInterferenceSignal, fs, windowType, fftLen),
      finalOutput: computeSpectrum(rawChannel.received, fs, windowType, fftLen),
      noiseTotal: computeSpectrum(rawChannel.noise, fs, windowType, fftLen),
    },
    stats: {
      input: txStage.stats.transmitted,
      afterGain: computeDsbSignalStats(rawChannel.afterGainSignal),
      afterBandwidth: computeDsbSignalStats(rawChannel.afterBandwidthSignal),
      afterPhase: computeDsbSignalStats(rawChannel.afterPhaseSignal),
      afterAwgn: computeDsbSignalStats(rawChannel.afterAwgnSignal),
      afterThermal: computeDsbSignalStats(rawChannel.afterThermalSignal),
      afterImpulse: computeDsbSignalStats(rawChannel.afterImpulseSignal),
      afterInterference: computeDsbSignalStats(rawChannel.afterInterferenceSignal),
      finalOutput: computeDsbSignalStats(rawChannel.received),
    },
  };
}

// =========================================================================
// STAGE 3A: RECEIVER 1 — COHERENT DETECTOR
// =========================================================================

export function runDsbCoherentReceiverStage(
  txRef: DsbTransmitterStageResult,
  channelStage: DsbChannelStageResult,
  txConfig: DsbTransmitterConfig,
  rxConfig: DsbCoherentReceiverConfig
): DsbCoherentReceiverStageResult {
  const fs = channelStage.fs;
  const t = channelStage.t;
  const N = t.length;
  const receivedInput = channelStage.rawChannel.received;
  const win = txConfig.windowType ?? 'hann';
  const fftLen = txRef.spectra.transmitted.fftSize;

  const baseLoFreq = rxConfig.linkLoToCarrierFreq
    ? txConfig.carrierFrequencyHz
    : rxConfig.loFrequencyHz;
  const effectiveLoFreqHz = Math.max(5, baseLoFreq + rxConfig.freqErrorHz);
  const effectiveLoPhaseDeg = rxConfig.loPhaseDeg + rxConfig.phaseErrorDeg;
  const loPhaseRad = (effectiveLoPhaseDeg * Math.PI) / 180;
  const aLo = Math.max(0.05, rxConfig.loAmplitude);
  const gMult = rxConfig.multiplierGain;
  const gOut = rxConfig.outputGain;

  const localOscillator = new Float64Array(N);
  const multiplierOutput = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    const lo = aLo * Math.cos(2 * Math.PI * effectiveLoFreqHz * t[i] + loPhaseRad);
    localOscillator[i] = lo;
    multiplierOutput[i] = gMult * receivedInput[i] * lo;
  }

  const safeCutoff = Math.max(5, Math.min(0.45 * fs, rxConfig.lpfCutoffHz));
  const lpfOutput = applyDsbLowPass(
    multiplierOutput,
    fs,
    safeCutoff,
    rxConfig.lpfOrder,
    rxConfig.lpfType
  );

  // Reference message is m_in(t) = inputGain * m_raw(t) (what TX actually modulated)
  const refMessage = txRef.messageAfterInputGain;

  // Coherent calibration:
  // Product LPF ideal baseband term is 0.5 * g_mult * A_LO * g_ch * (Ac*g_m*g_c*g_prod*k_scale) * m(t)
  // Without peeking at TX message or channel gain when AGC is on, receiver AGC measures received RMS vs expected TX RMS.
  const txCarrierConvFactor = Math.max(
    1e-4,
    txConfig.carrierAmplitude *
      txConfig.messageInputGain *
      txConfig.carrierInputGain *
      txConfig.productModulatorGain *
      txConfig.modulatorScalingFactor
  );
  const rxRms = computeDsbSignalStats(receivedInput).rmsV;
  const txRms = Math.max(1e-6, txRef.stats.transmitted.rmsV);
  const estChGain = rxConfig.agcEnabled ? Math.max(0.02, rxRms / txRms) : 1.0;

  // When AGC is ON, normalize out estChGain * A_LO * G_mult so output tracks reference level * G_out.
  // When AGC is OFF, normalize only by nominal TX carrier conversion (0.5 * txCarrierConvFactor) so
  // user changes to channelGain, A_LO, multiplierGain, and outputGain directly affect recovered output!
  const normDenom = rxConfig.agcEnabled
    ? Math.max(1e-5, 0.5 * aLo * Math.max(0.05, Math.abs(gMult)) * estChGain * txCarrierConvFactor)
    : Math.max(1e-5, 0.5 * txCarrierConvFactor);
  const recoveredMessage = new Float64Array(N);
  const errorWaveform = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    const val = (lpfOutput[i] / normDenom) * gOut;
    recoveredMessage[i] = val;
    errorWaveform[i] = val - refMessage[i];
  }

  const perf = computePerformanceComparison(refMessage, recoveredMessage, 0.05);
  const recoveryDelayMs =
    rxConfig.lpfType === 'fir-blackman'
      ? 0 // Symmetric linear-phase zero-centered FIR
      : 0; // Zero-phase forward-backward Butterworth LPF

  return {
    t,
    fs,
    receivedInput,
    localOscillator,
    multiplierOutput,
    lpfOutput,
    recoveredMessage,
    errorWaveform,
    effectiveLoFreqHz,
    effectiveLoPhaseDeg,
    lpfCutoffHz: safeCutoff,
    lpfOrder: rxConfig.lpfOrder,
    lpfType: rxConfig.lpfType,
    theoreticalPhaseScale: Math.cos((rxConfig.phaseErrorDeg * Math.PI) / 180),
    spectra: {
      receivedInput: channelStage.spectra.finalOutput,
      localOscillator: computeSpectrum(localOscillator, fs, win, fftLen),
      multiplierOutput: computeSpectrum(multiplierOutput, fs, win, fftLen),
      lpfOutput: computeSpectrum(lpfOutput, fs, win, fftLen),
      recoveredMessage: computeSpectrum(recoveredMessage, fs, win, fftLen),
    },
    stats: {
      receivedInput: channelStage.stats.finalOutput,
      localOscillator: computeDsbSignalStats(localOscillator),
      multiplierOutput: computeDsbSignalStats(multiplierOutput),
      lpfOutput: computeDsbSignalStats(lpfOutput),
      recoveredMessage: computeDsbSignalStats(recoveredMessage),
    },
    metrics: {
      mse: perf.mse,
      rmse: perf.rmse,
      correlation: perf.correlation,
      outputSnrDb: perf.outputSnrDb,
      recoveryDelayMs,
    },
  };
}

// =========================================================================
// STAGE 3B: RECEIVER 2 — REAL CLOSED-LOOP COSTAS LOOP
// =========================================================================

export function runDsbCostasReceiverStage(
  txRef: DsbTransmitterStageResult,
  channelStage: DsbChannelStageResult,
  txConfig: DsbTransmitterConfig,
  costasConfig: DsbCostasLoopConfig
): DsbCostasReceiverStageResult {
  const fs = channelStage.fs;
  const dt = 1 / fs;
  const t = channelStage.t;
  const N = t.length;
  const receivedInput = channelStage.rawChannel.received;
  const win = txConfig.windowType ?? 'hann';
  const fftLen = txRef.spectra.transmitted.fftSize;

  const fcTx = txConfig.carrierFrequencyHz;
  const chDriftHz = channelStage.channelFreqOffsetHz;
  const targetRxFreqHz = fcTx + chDriftHz;
  const chPhaseRad =
    ((txConfig.carrierPhaseDeg + (channelStage.mode === 'impaired' ? (channelStage.rawChannel.phaseDistortionDeg ?? 0) : 0)) *
      Math.PI) /
    180;

  const baseNcoFreq = costasConfig.linkNcoToCarrierFreq
    ? fcTx
    : costasConfig.initialNcoFreqHz;
  const initialNcoFreqHz = Math.max(5, baseNcoFreq + costasConfig.freqOffsetHz);
  const initPhaseRad =
    ((costasConfig.initialNcoPhaseDeg + costasConfig.phaseOffsetDeg) * Math.PI) / 180;

  const ncoRangeHz = Math.max(0.5, costasConfig.ncoRangeHz);
  const kpHzPerRad = Math.max(0, costasConfig.proportionalGainKp);
  const kiHzPerRadSec = Math.max(0, costasConfig.integralGainKi);

  // Real causal 2nd-order Butterworth IIR filters on I and Q arms inside feedback loop
  const iCutoff = Math.max(5, Math.min(0.42 * fs, costasConfig.iLpfCutoffHz));
  const qCutoff = Math.max(5, Math.min(0.42 * fs, costasConfig.qLpfCutoffHz));
  const iBiquad = designLowpassBiquad(fs, iCutoff, Math.SQRT1_2);
  const qBiquad = designLowpassBiquad(fs, qCutoff, Math.SQRT1_2);

  // Measure received RMS power strictly from r(t) for consistent phase-detector normalization K_d
  const rxPowerTotal = Math.max(1e-7, channelStage.stats.finalOutput.meanPowerW);
  const pdNorm = Math.max(1e-6, 2 * rxPowerTotal);

  const inPhaseCarrier = new Float64Array(N);
  const quadratureCarrier = new Float64Array(N);
  const iMultiplierOutput = new Float64Array(N);
  const qMultiplierOutput = new Float64Array(N);
  const iFilteredOutput = new Float64Array(N);
  const qFilteredOutput = new Float64Array(N);
  const phaseErrorSignal = new Float64Array(N);
  const loopFilterOutput = new Float64Array(N);
  const ncoFreqHzTrace = new Float64Array(N);
  const phaseErrorDegTrace = new Float64Array(N);
  const recoveredCarrier = new Float64Array(N);

  let ix1 = 0,
    ix2 = 0,
    iy1 = 0,
    iy2 = 0;
  let qx1 = 0,
    qx2 = 0,
    qy1 = 0,
    qy2 = 0;

  let ncoPhase = initPhaseRad;
  let loopIntegratorHz = 0;
  let saturatedSamples = 0;

  for (let n = 0; n < N; n++) {
    // True instantaneous carrier phase inside r(t) for telemetry measurement only
    const trueRxPhase = 2 * Math.PI * targetRxFreqHz * t[n] + chPhaseRad;
    let phiDiff = ((ncoPhase - trueRxPhase) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    if (phiDiff > Math.PI) phiDiff -= 2 * Math.PI;
    phaseErrorDegTrace[n] = (phiDiff * 180) / Math.PI;

    // 1. NCO outputs in-phase cos(theta) and quadrature -sin(theta)
    const cI = Math.cos(ncoPhase);
    const cQ = -Math.sin(ncoPhase);
    inPhaseCarrier[n] = cI;
    quadratureCarrier[n] = cQ;
    recoveredCarrier[n] = cI;

    // 2. I and Q product multipliers (gain 2 so baseband term has unit carrier mix factor)
    const mixI = 2 * receivedInput[n] * cI;
    const mixQ = 2 * receivedInput[n] * cQ;
    iMultiplierOutput[n] = mixI;
    qMultiplierOutput[n] = mixQ;

    // 3. Causal 2nd-order Butterworth I/Q arm low-pass filters
    const iFilt =
      iBiquad.b0 * mixI +
      iBiquad.b1 * ix1 +
      iBiquad.b2 * ix2 -
      iBiquad.a1 * iy1 -
      iBiquad.a2 * iy2;
    ix2 = ix1;
    ix1 = mixI;
    iy2 = iy1;
    iy1 = iFilt;
    iFilteredOutput[n] = iFilt;

    const qFilt =
      qBiquad.b0 * mixQ +
      qBiquad.b1 * qx1 +
      qBiquad.b2 * qx2 -
      qBiquad.a1 * qy1 -
      qBiquad.a2 * qy2;
    qx2 = qx1;
    qx1 = mixQ;
    qy2 = qy1;
    qy1 = qFilt;
    qFilteredOutput[n] = qFilt;

    // 4. Costas phase-error detector: e(t) = I(t) * Q(t)
    const rawErr = iFilt * qFilt;
    phaseErrorSignal[n] = rawErr;

    // Normalized phase error ~ 0.5 * sin(2 * (theta_rx - theta_nco))
    const eNorm = rawErr / pdNorm;

    // 5. PI Loop Filter with anti-windup range clamping (+/- ncoRangeHz)
    const nextInteg = loopIntegratorHz + kiHzPerRadSec * eNorm * dt;
    const clampedInteg = Math.max(-ncoRangeHz, Math.min(ncoRangeHz, nextInteg));
    let dfCtrl = kpHzPerRad * eNorm + clampedInteg;
    if (dfCtrl > ncoRangeHz) {
      dfCtrl = ncoRangeHz;
      saturatedSamples++;
    } else if (dfCtrl < -ncoRangeHz) {
      dfCtrl = -ncoRangeHz;
      saturatedSamples++;
    } else {
      loopIntegratorHz = clampedInteg;
    }

    const instFreqHz = Math.max(1, initialNcoFreqHz + dfCtrl);
    loopFilterOutput[n] = dfCtrl;
    ncoFreqHzTrace[n] = instFreqHz;

    // 6. NCO phase accumulator
    ncoPhase += 2 * Math.PI * instFreqHz * dt;
  }

  // Final Output LPF & scaling (matched to receiver amplitude calibration)
  const outCutoff = Math.max(5, Math.min(0.45 * fs, costasConfig.outputFilterCutoffHz));
  const filteredOut = applyDsbLowPass(iFilteredOutput, fs, outCutoff, 4, 'butterworth');

  const txCarrierConvFactor = Math.max(
    1e-4,
    txConfig.carrierAmplitude *
      txConfig.messageInputGain *
      txConfig.carrierInputGain *
      txConfig.productModulatorGain *
      txConfig.modulatorScalingFactor
  );
  const rxRms = computeDsbSignalStats(receivedInput).rmsV;
  const txRms = Math.max(1e-6, txRef.stats.transmitted.rmsV);
  const estChGain = costasConfig.agcEnabled ? Math.max(0.02, rxRms / txRms) : 1.0;
  const normDenom = Math.max(1e-5, estChGain * txCarrierConvFactor);

  const refMessage = txRef.messageAfterInputGain;
  const recoveredMessage = new Float64Array(N);
  const errorWaveform = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    const val = (filteredOut[i] / normDenom) * costasConfig.outputGain;
    recoveredMessage[i] = val;
    errorWaveform[i] = val - refMessage[i];
  }

  // Telemetry: Steady-state frequency, phase, lock status & acquisition delay
  const tailStart = Math.floor(N * 0.75);
  const tailCount = Math.max(1, N - tailStart);
  let sumFreqTail = 0;
  let sumAbsMod180Tail = 0;
  let sumRawPhaseTail = 0;
  for (let i = tailStart; i < N; i++) {
    sumFreqTail += ncoFreqHzTrace[i];
    const pDeg = phaseErrorDegTrace[i];
    sumRawPhaseTail += pDeg;
    const mod180 = Math.min(Math.abs(pDeg), Math.abs(180 - Math.abs(pDeg)));
    sumAbsMod180Tail += mod180;
  }
  const estimatedCarrierFreqHz = sumFreqTail / tailCount;
  const steadyStatePhaseErrorDeg = sumAbsMod180Tail / tailCount;
  const meanRawPhaseTail = sumRawPhaseTail / tailCount;
  const finalPhaseErrorDeg = phaseErrorDegTrace[N - 1];
  const residualFreqErrorHz = targetRxFreqHz - estimatedCarrierFreqHz;

  const phaseAmbiguity180 = Math.abs(meanRawPhaseTail) > 90;
  const signPolarity: 1 | -1 = phaseAmbiguity180 ? -1 : 1;

  // Lock detection: steady-state mod-180 phase error < 15 deg AND freq error < max(2 Hz, 0.5% fc)
  const freqTol = Math.max(2.0, targetRxFreqHz * 0.005);
  const locked =
    steadyStatePhaseErrorDeg < 15 && Math.abs(residualFreqErrorHz) < freqTol;

  // Acquisition delay = earliest time from which lock criteria remain satisfied until end
  let acquisitionDelayMs: number | null = null;
  if (locked) {
    const winHold = Math.max(3, Math.round(fs * 0.01)); // must hold continuously
    let lockIdx = N - 1;
    for (let i = N - 1; i >= 0; i--) {
      const pMod = Math.min(
        Math.abs(phaseErrorDegTrace[i]),
        Math.abs(180 - Math.abs(phaseErrorDegTrace[i]))
      );
      const fErr = Math.abs(targetRxFreqHz - ncoFreqHzTrace[i]);
      if (pMod <= 15 && fErr <= Math.max(2.5, freqTol * 1.4)) {
        lockIdx = i;
      } else {
        if (N - 1 - i > winHold) {
          break;
        }
      }
    }
    acquisitionDelayMs = t[Math.min(N - 1, lockIdx)] * 1000;
  }

  let lockStatusLabel: DsbCostasReceiverStageResult['telemetry']['lockStatusLabel'] = 'Unlocked';
  if (locked) {
    lockStatusLabel = phaseAmbiguity180 ? 'Locked (180° Ambiguity)' : 'Locked';
  } else if (
    Math.abs(targetRxFreqHz - estimatedCarrierFreqHz) <
    Math.abs(targetRxFreqHz - initialNcoFreqHz) * 0.7
  ) {
    lockStatusLabel = 'Acquiring';
  }

  const fullPerf = computePerformanceComparison(refMessage, recoveredMessage, 0.05);
  // Steady-state metrics over last 35% (or post-lock window)
  const ssStart = Math.min(
    Math.floor(N * 0.65),
    acquisitionDelayMs !== null ? Math.min(Math.floor(N * 0.75), Math.round((acquisitionDelayMs / 1000) * fs)) : Math.floor(N * 0.65)
  );
  const steadyPerf = computePerformanceComparison(
    refMessage.subarray(ssStart),
    recoveredMessage.subarray(ssStart),
    0.02
  );

  return {
    t,
    fs,
    receivedInput,
    inPhaseCarrier,
    quadratureCarrier,
    iMultiplierOutput,
    qMultiplierOutput,
    iFilteredOutput,
    qFilteredOutput,
    phaseErrorSignal,
    loopFilterOutput,
    ncoFreqHzTrace,
    phaseErrorDegTrace,
    recoveredCarrier,
    recoveredMessage,
    errorWaveform,
    spectra: {
      receivedInput: channelStage.spectra.finalOutput,
      inPhaseCarrier: computeSpectrum(inPhaseCarrier, fs, win, fftLen),
      quadratureCarrier: computeSpectrum(quadratureCarrier, fs, win, fftLen),
      iMultiplierOutput: computeSpectrum(iMultiplierOutput, fs, win, fftLen),
      qMultiplierOutput: computeSpectrum(qMultiplierOutput, fs, win, fftLen),
      iFilteredOutput: computeSpectrum(iFilteredOutput, fs, win, fftLen),
      qFilteredOutput: computeSpectrum(qFilteredOutput, fs, win, fftLen),
      recoveredCarrier: computeSpectrum(recoveredCarrier, fs, win, fftLen),
      recoveredMessage: computeSpectrum(recoveredMessage, fs, win, fftLen),
    },
    stats: {
      receivedInput: channelStage.stats.finalOutput,
      iFilteredOutput: computeDsbSignalStats(iFilteredOutput),
      qFilteredOutput: computeDsbSignalStats(qFilteredOutput),
      recoveredMessage: computeDsbSignalStats(recoveredMessage),
    },
    telemetry: {
      locked,
      lockStatusLabel,
      phaseAmbiguity180,
      signPolarity,
      targetRxFreqHz,
      initialNcoFreqHz,
      estimatedCarrierFreqHz,
      estimatedPhaseDeg: meanRawPhaseTail,
      residualFreqErrorHz,
      finalPhaseErrorDeg,
      steadyStatePhaseErrorDeg,
      acquisitionDelayMs,
      kpUsed: kpHzPerRad,
      kiUsed: kiHzPerRadSec,
      loopBandwidthHz: costasConfig.loopBandwidthHz,
      dampingFactor: costasConfig.dampingFactor,
      ncoRangeHz,
      saturationFraction: saturatedSamples / Math.max(1, N),
    },
    metrics: {
      mse: fullPerf.mse,
      rmse: fullPerf.rmse,
      correlation: fullPerf.correlation,
      outputSnrDb: fullPerf.outputSnrDb,
      steadyMse: steadyPerf.mse,
      steadyRmse: steadyPerf.rmse,
      steadyCorrelation: steadyPerf.correlation,
      steadyOutputSnrDb: steadyPerf.outputSnrDb,
      recoveryDelayMs: acquisitionDelayMs,
    },
  };
}

// =========================================================================
// COMPLETE END-TO-END ORCHESTRATOR (TX -> CHANNEL -> PARALLEL RX1 & RX2)
// =========================================================================

export function simulateDsbEndToEnd(
  config: DsbEndToEndConfig,
  options?: {
    rawMessageSamples?: ArrayLike<number> | null;
    isAudioSource?: boolean;
  }
): DsbEndToEndResult {
  const tx = runDsbTransmitterStage(config.tx, options);
  const channel = runDsbChannelStage(
    tx,
    config.channel,
    config.tx.carrierFrequencyHz,
    config.tx.windowType
  );
  const coherent = runDsbCoherentReceiverStage(tx, channel, config.tx, config.coherent);
  const costas = runDsbCostasReceiverStage(tx, channel, config.tx, config.costas);

  const comparison: DsbReceiverComparisonResult = {
    coherent,
    costas,
    coherentMetrics: {
      mse: coherent.metrics.mse,
      rmse: coherent.metrics.rmse,
      correlation: coherent.metrics.correlation,
      outputSnrDb: coherent.metrics.outputSnrDb,
      recoveryDelayMs: coherent.metrics.recoveryDelayMs,
    },
    costasMetrics: {
      mse: costas.metrics.mse,
      rmse: costas.metrics.rmse,
      correlation: costas.metrics.correlation,
      outputSnrDb: costas.metrics.outputSnrDb,
      steadyMse: costas.metrics.steadyMse,
      steadyRmse: costas.metrics.steadyRmse,
      steadyCorrelation: costas.metrics.steadyCorrelation,
      steadyOutputSnrDb: costas.metrics.steadyOutputSnrDb,
      recoveryDelayMs: costas.metrics.recoveryDelayMs,
      phaseAmbiguity180: costas.telemetry.phaseAmbiguity180,
      locked: costas.telemetry.locked,
    },
  };

  return { tx, channel, coherent, costas, comparison };
}

export function createDefaultDsbEndToEndConfig(
  source: 'math' | 'audio' | 'video' = 'math'
): DsbEndToEndConfig {
  const defaultBn = source === 'audio' ? 50 : source === 'video' ? 35 : 35;
  const defaultZeta = 0.85;
  const { kp, ki } = deriveCostasPiGainsFromBw(defaultBn, defaultZeta);

  if (source === 'audio') {
    return {
      tx: {
        messageWaveform: 'sinusoid',
        messageAmplitude: 1.5,
        messageFrequencyHz: 440,
        messagePhaseDeg: 0,
        comp2Amplitude: 0.8,
        comp2FrequencyHz: 880,
        comp2PhaseDeg: 0,
        inputGain: 1.0,
        durationSec: 0.04,
        carrierAmplitude: 2.0,
        carrierFrequencyHz: 12000,
        carrierPhaseDeg: 0,
        messageInputGain: 1.0,
        carrierInputGain: 1.0,
        productModulatorGain: 1.0,
        modulatorScalingFactor: 1.0,
        messageBandwidthHz: 2500,
        windowType: 'hann',
      },
      channel: {
        mode: 'impaired',
        gain: 0.9,
        noiseEnabled: false,
        snrDb: 28,
        awgnMode: 'snr',
        awgnPowerW: 0.005,
        thermalNoiseEnabled: false,
        temperatureK: 290,
        noiseBandwidthHz: 5000,
        thermalLoadOhms: 50,
        thermalPreampGainDb: 110,
        impulseNoiseEnabled: false,
        impulseAmplitude: 1.0,
        impulseRatePerSec: 12,
        impulseDurationMs: 1.5,
        narrowbandInterfererEnabled: false,
        narrowbandFreqHz: 12600,
        narrowbandAmplitude: 0.35,
        narrowbandPhaseDeg: 0,
        bandwidthLimitEnabled: false,
        bandwidthHz: 7000,
        phaseDistortionDeg: 0,
        freqOffsetHz: 0,
        freqSelectiveEnabled: false,
        freqSelectiveTiltDb: 0,
        freqSelectiveNotchDepthDb: 0,
        noiseSeed: 7331,
      },
      coherent: {
        loFrequencyHz: 12000,
        linkLoToCarrierFreq: true,
        loAmplitude: 1.0,
        loPhaseDeg: 0,
        freqErrorHz: 0,
        phaseErrorDeg: 0,
        multiplierGain: 1.0,
        lpfCutoffHz: 3200,
        lpfOrder: 4,
        lpfType: 'butterworth',
        outputGain: 1.0,
        agcEnabled: true,
      },
      costas: {
        initialNcoFreqHz: 12000,
        linkNcoToCarrierFreq: true,
        initialNcoPhaseDeg: 0,
        freqOffsetHz: 5,
        phaseOffsetDeg: 25,
        proportionalGainKp: Number(kp.toFixed(2)),
        integralGainKi: Number(ki.toFixed(1)),
        loopBandwidthHz: defaultBn,
        dampingFactor: defaultZeta,
        ncoRangeHz: 80,
        iLpfCutoffHz: 3500,
        qLpfCutoffHz: 3500,
        outputFilterCutoffHz: 3200,
        outputGain: 1.0,
        agcEnabled: true,
      },
    };
  }

  if (source === 'video') {
    return {
      tx: {
        messageWaveform: 'sinusoid',
        messageAmplitude: 1.5,
        messageFrequencyHz: 30,
        messagePhaseDeg: 0,
        comp2Amplitude: 0.8,
        comp2FrequencyHz: 60,
        comp2PhaseDeg: 0,
        inputGain: 1.0,
        durationSec: 0.25,
        carrierAmplitude: 2.0,
        carrierFrequencyHz: 800,
        carrierPhaseDeg: 0,
        messageInputGain: 1.0,
        carrierInputGain: 1.0,
        productModulatorGain: 1.0,
        modulatorScalingFactor: 1.0,
        messageBandwidthHz: 180,
        windowType: 'hann',
      },
      channel: {
        mode: 'impaired',
        gain: 0.9,
        noiseEnabled: false,
        snrDb: 28,
        awgnMode: 'snr',
        awgnPowerW: 0.005,
        thermalNoiseEnabled: false,
        temperatureK: 290,
        noiseBandwidthHz: 500,
        thermalLoadOhms: 50,
        thermalPreampGainDb: 110,
        impulseNoiseEnabled: false,
        impulseAmplitude: 1.0,
        impulseRatePerSec: 12,
        impulseDurationMs: 1.5,
        narrowbandInterfererEnabled: false,
        narrowbandFreqHz: 860,
        narrowbandAmplitude: 0.35,
        narrowbandPhaseDeg: 0,
        bandwidthLimitEnabled: false,
        bandwidthHz: 420,
        phaseDistortionDeg: 0,
        freqOffsetHz: 0,
        freqSelectiveEnabled: false,
        freqSelectiveTiltDb: 0,
        freqSelectiveNotchDepthDb: 0,
        noiseSeed: 5150,
      },
      coherent: {
        loFrequencyHz: 800,
        linkLoToCarrierFreq: true,
        loAmplitude: 1.0,
        loPhaseDeg: 0,
        freqErrorHz: 0,
        phaseErrorDeg: 0,
        multiplierGain: 1.0,
        lpfCutoffHz: 200,
        lpfOrder: 4,
        lpfType: 'butterworth',
        outputGain: 1.0,
        agcEnabled: true,
      },
      costas: {
        initialNcoFreqHz: 800,
        linkNcoToCarrierFreq: true,
        initialNcoPhaseDeg: 0,
        freqOffsetHz: 5,
        phaseOffsetDeg: 25,
        proportionalGainKp: Number(kp.toFixed(2)),
        integralGainKi: Number(ki.toFixed(1)),
        loopBandwidthHz: defaultBn,
        dampingFactor: defaultZeta,
        ncoRangeHz: 50,
        iLpfCutoffHz: 220,
        qLpfCutoffHz: 220,
        outputFilterCutoffHz: 200,
        outputGain: 1.0,
        agcEnabled: true,
      },
    };
  }

  return {
    tx: {
      messageWaveform: 'sinusoid',
      messageAmplitude: 1.5,
      messageFrequencyHz: 25,
      messagePhaseDeg: 0,
      comp2Amplitude: 0.8,
      comp2FrequencyHz: 60,
      comp2PhaseDeg: 0,
      inputGain: 1.0,
      durationSec: 0.25,
      carrierAmplitude: 2.0,
      carrierFrequencyHz: 500,
      carrierPhaseDeg: 0,
      messageInputGain: 1.0,
      carrierInputGain: 1.0,
      productModulatorGain: 1.0,
      modulatorScalingFactor: 1.0,
      messageBandwidthHz: 25,
      windowType: 'hann',
    },
    channel: {
      mode: 'ideal',
      gain: 1.0,
      noiseEnabled: false,
      snrDb: 28,
      awgnMode: 'snr',
      awgnPowerW: 0.005,
      thermalNoiseEnabled: false,
      temperatureK: 290,
      noiseBandwidthHz: 250,
      thermalLoadOhms: 50,
      thermalPreampGainDb: 110,
      impulseNoiseEnabled: false,
      impulseAmplitude: 1.0,
      impulseRatePerSec: 15,
      impulseDurationMs: 1.5,
      narrowbandInterfererEnabled: false,
      narrowbandFreqHz: 540,
      narrowbandAmplitude: 0.35,
      narrowbandPhaseDeg: 0,
      bandwidthLimitEnabled: false,
      bandwidthHz: 200,
      phaseDistortionDeg: 0,
      freqOffsetHz: 0,
      freqSelectiveEnabled: false,
      freqSelectiveTiltDb: 0,
      freqSelectiveNotchDepthDb: 0,
      noiseSeed: 2025,
    },
    coherent: {
      loFrequencyHz: 500,
      linkLoToCarrierFreq: true,
      loAmplitude: 1.0,
      loPhaseDeg: 0,
      freqErrorHz: 0,
      phaseErrorDeg: 0,
      multiplierGain: 1.0,
      lpfCutoffHz: 120,
      lpfOrder: 4,
      lpfType: 'butterworth',
      outputGain: 1.0,
      agcEnabled: true,
    },
    costas: {
      initialNcoFreqHz: 500,
      linkNcoToCarrierFreq: true,
      initialNcoPhaseDeg: 0,
      freqOffsetHz: 5,
      phaseOffsetDeg: 30,
      proportionalGainKp: Number(kp.toFixed(2)),
      integralGainKi: Number(ki.toFixed(1)),
      loopBandwidthHz: defaultBn,
      dampingFactor: defaultZeta,
      ncoRangeHz: 50,
      iLpfCutoffHz: 200,
      qLpfCutoffHz: 200,
      outputFilterCutoffHz: 120,
      outputGain: 1.0,
      agcEnabled: true,
    },
  };
}
