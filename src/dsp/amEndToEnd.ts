import { zeroPhaseLowPass4th } from './audioTx';
import {
  applyCommunicationChannel,
  type ChannelConfig,
  type ChannelMode,
  type ExtendedChannelResult,
} from './channel';
import { computeSpectrum, fftInPlace, nextPowerOfTwo } from './fft';
import { computeHilbertTransform } from './hilbert';
import {
  foldFrequencyHz,
  type ReconstructionMethod,
} from './nyquistSampling';
import { computePerformanceComparison } from './performance';
import {
  createDefaultSuperhetParams,
  type SuperhetAmDetectorType,
  type SuperhetFilterType,
  type SuperhetParams,
  type SuperhetSimulationResult,
} from './superheterodyne';
import type { SpectrumResult } from './types';

export type AmModulatorMethod = 'square-law' | 'switching';
export type AmReceiverMethod = 'envelope' | 'superhet' | 'comparison';
export type AmSamplingMode = 'instantaneous' | 'sample-and-hold';
export type AmSamplingStatus = 'adequate' | 'critical' | 'aliasing' | 'stopped';
export type MathMessageWaveform = 'sinusoid' | 'triangle' | 'square';

export type AmChannelConfig = ChannelConfig & {
  mode: ChannelMode;
  gain: number;
  noiseEnabled: boolean;
  snrDb: number;
  narrowbandFreqHz: number;
  narrowbandAmplitude: number;
  narrowbandPhaseDeg: number;
};

export interface SignalSummaryStats {
  peakV: number;
  rmsV: number;
  meanPowerW: number;
}

export interface AmTransmitterConfig {
  method: AmModulatorMethod;
  messageWaveform: MathMessageWaveform;
  messageAmplitude: number; // Am (V)
  messageFrequencyHz: number; // fm (Hz) for math source
  durationSec: number; // Main TX -> Channel -> RX simulation window (s)
  carrierAmplitude: number; // Ac (V)
  carrierFrequencyHz: number; // fc (Hz)
  modulationIndex: number; // target mu
  linkModulationIndex: boolean;
  // Square-law physical coefficients: v_out = a1 * v_in + a2 * v_in^2
  squareLawA1: number;
  squareLawA2: number;
  // Switching modulator parameters
  switchingDutyCycle: number; // 0.1..0.9 (default 0.5)
  switchingFreqHz: number; // default = fc
  rfBpfBandwidthHz: number; // RF bandpass around fc
  messageBandwidthHz: number; // estimated or configured message bandwidth W
}

export interface AmSamplingStageConfig {
  enabled: boolean; // Run or stop parallel sampling experiment without interrupting main link
  samplingRateHz: number; // Stage 2 user fs
  durationSec: number; // parallel sampling inspection window duration
  samplingPhaseDeg: number; // sampling phase offset (-180..180 deg)
  samplingMode: AmSamplingMode; // instantaneous | sample-and-hold
  reconstructionMethod: ReconstructionMethod; // sinc | linear | zoh
}

export interface AmEnvelopeDetectorConfig {
  rOhms: number; // Load resistor R (Ohm)
  cMicroFarads: number; // Capacitor C (uF)
  diodeThresholdV: number; // Diode conduction threshold V_gamma (V)
  lpfCutoffHz: number; // Output LPF cutoff (Hz)
  lpfOrder: number; // Butterworth filter order (1..8)
  agcEnabled: boolean; // Normalize amplitude before / after envelope detection
}

export interface AmReceiverConfig {
  method: AmReceiverMethod;
  envelope: AmEnvelopeDetectorConfig;
  superhet: SuperhetParams;
}

export interface AmEndToEndConfig {
  tx: AmTransmitterConfig;
  sampling: AmSamplingStageConfig;
  channel: AmChannelConfig;
  receiver: AmReceiverConfig;
}

export interface AmTransmitterStageResult {
  method: AmModulatorMethod;
  tInternal: Float64Array;
  fsInternal: number;
  durationSec: number;
  rawMessage: Float64Array;
  message: Float64Array; // conditioned message m(t)
  messageNorm: Float64Array;
  carrier: Float64Array;
  switchingWave: Float64Array; // 0/1 pulse train (populated for switching)
  modulatorInput: Float64Array; // v_sum(t) before nonlinearity / switching
  preFilterOutput: Float64Array; // v_nl(t) or v_sw(t) before RF BPF
  transmitted: Float64Array; // final RF BPF output s_tx(t)
  effectiveCarrierAmpV: number;
  effectiveModIndex: number;
  rfBpfLowHz: number;
  rfBpfHighHz: number;
  messageBandwidthHz: number;
  equationSummary: string;
  stats: {
    message: SignalSummaryStats;
    modulatorInput: SignalSummaryStats;
    preFilter: SignalSummaryStats;
    transmitted: SignalSummaryStats;
  };
  spectra: {
    message: SpectrumResult;
    carrier: SpectrumResult;
    switchingWave: SpectrumResult;
    modulatorInput: SpectrumResult;
    preFilterOutput: SpectrumResult;
    transmitted: SpectrumResult;
  };
}

export interface AmSamplingStageResult {
  enabled: boolean;
  fsUserHz: number;
  tsSec: number;
  durationSec: number;
  nyquistFreqHz: number; // fs / 2
  fMaxSignalHz: number; // fc + W
  nyquistRateHz: number; // 2 * (fc + W)
  samplingRatio: number; // fs / (2 * fMax)
  status: AmSamplingStatus;
  marginHz: number; // fs - 2*fMax
  aliasCarrierHz: number;
  aliasUsbHz: number;
  aliasLsbHz: number;
  samplingMode: AmSamplingMode;
  reconstructionMethod: ReconstructionMethod;
  samplingPhaseDeg: number;
  sampleIndices: Int32Array;
  tSamples: Float64Array;
  sampledValues: Float64Array; // discrete s[n]
  sampleAndHoldWave: Float64Array; // ZOH continuous visualization on tInternal
  reconstructedPreview: Float64Array; // reconstructed preview on parallel sampling branch (never sent to Channel)
  reconstructionError: Float64Array;
  reconstructionRmseV: number;
  reconstructionCorrelation: number;
  explanation: string;
  spectra: {
    inputTx: SpectrumResult;
    sampledDiscrete: SpectrumResult;
    reconstructed: SpectrumResult;
  };
  stats: {
    input: SignalSummaryStats;
    sampled: SignalSummaryStats;
    reconstructed: SignalSummaryStats;
  };
}

export interface AmChannelStageResult {
  mode: 'ideal' | 'impaired';
  tInternal: Float64Array;
  fsInternal: number;
  inputSignal: Float64Array; // received directly from Stage 1 TX s_tx(t)
  rawChannel: ExtendedChannelResult;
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

export interface AmEnvelopeReceiverStageResult {
  method: 'envelope';
  tInternal: Float64Array;
  fsInternal: number;
  receivedInput: Float64Array;
  conditionedInput: Float64Array; // after optional AGC front-end scaling
  rectified: Float64Array; // max(0, v_in - V_gamma)
  envelopeCapOut: Float64Array; // RC capacitor discharge voltage
  lpfRecovered: Float64Array; // baseband filtered + DC removed & scaled
  recoveredMessage: Float64Array;
  rOhms: number;
  cMicroFarads: number;
  tauSec: number;
  tauMs: number;
  diodeThresholdV: number;
  lpfCutoffHz: number;
  lpfOrder: number;
  idealTauRangeMs: [number, number];
  rcCondition: 'optimal' | 'diagonal-clipping' | 'carrier-ripple' | 'diode-cutoff';
  rcDiagnosticText: string;
  spectra: {
    input: SpectrumResult;
    rectified: SpectrumResult;
    envelopeCap: SpectrumResult;
    recovered: SpectrumResult;
  };
  stats: {
    input: SignalSummaryStats;
    rectified: SignalSummaryStats;
    envelopeCap: SignalSummaryStats;
    recovered: SignalSummaryStats;
  };
}

export interface AmSuperhetReceiverStageResult {
  method: 'superhet';
  superhet: SuperhetSimulationResult;
}

export interface ReceiverPerformanceStats {
  mse: number;
  rmse: number;
  outputSnrDb: number;
  correlation: number;
  peakError: number;
  processingDurationMs: number;
}

export interface AmComparisonReceiverStageResult {
  method: 'comparison';
  envelope: AmEnvelopeReceiverStageResult;
  superhet: AmSuperhetReceiverStageResult;
  envelopePerf: ReceiverPerformanceStats;
  superhetPerf: ReceiverPerformanceStats;
}

export type AmReceiverStageResult =
  | AmEnvelopeReceiverStageResult
  | AmSuperhetReceiverStageResult
  | AmComparisonReceiverStageResult;

export interface AmReceiverLinkMetadata {
  fsInternal: number;
  tInternal: Float64Array;
  durationSec: number;
  carrierFreqHz: number;
  messageAmplitudeV: number;
  messageBandwidthHz: number;
  effectiveCarrierAmpV: number;
  effectiveModIndex: number;
  nominalTxRmsV: number;
  fftSize: number;
}

export function buildReceiverMetadataFromTx(
  stage1: AmTransmitterStageResult,
  txConfig: AmTransmitterConfig
): AmReceiverLinkMetadata {
  return {
    fsInternal: stage1.fsInternal,
    tInternal: stage1.tInternal,
    durationSec: stage1.durationSec,
    carrierFreqHz: txConfig.carrierFrequencyHz,
    messageAmplitudeV: txConfig.messageAmplitude,
    messageBandwidthHz: stage1.messageBandwidthHz,
    effectiveCarrierAmpV: stage1.effectiveCarrierAmpV,
    effectiveModIndex: stage1.effectiveModIndex,
    nominalTxRmsV: stage1.stats.transmitted.rmsV,
    fftSize: stage1.spectra.transmitted.fftSize,
  };
}

export interface AmEndToEndMetrics {
  originalMessagePowerW: number;
  transmittedSignalPowerW: number;
  receivedChannelPowerW: number;
  recoveredMessagePowerW: number;
  channelInputSnrDb: number;
  channelOutputSnrDb: number;
  channelNoisePowerW: number;
  linkAttenuationDb: number;
  rmseV: number;
  mseV2: number;
  outputSnrDb: number;
  correlation: number;
  peakAbsErrorV: number;
  processingDurationMs: number;
  effectiveModIndex: number;
  txMethodLabel: string;
  rxMethodLabel: string;
}

export interface AmEndToEndResult {
  stage1Tx: AmTransmitterStageResult;
  stage2Sampling: AmSamplingStageResult;
  stage3Channel: AmChannelStageResult;
  stage4Receiver: AmReceiverStageResult;
  recoveredMessage: Float64Array;
  errorWaveform: Float64Array;
  metrics: AmEndToEndMetrics;
}

// =========================================================================
// MATH & FILTER HELPERS
// =========================================================================

export function computeSignalStats(arr: ArrayLike<number>): SignalSummaryStats {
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
  return {
    peakV: peak,
    rmsV: Math.sqrt(meanPowerW),
    meanPowerW,
  };
}

function evalButterworthBandpassMag(
  fAbs: number,
  centerHz: number,
  bwHz: number,
  order: number
): number {
  const halfBw = Math.max(0.5, bwHz * 0.5);
  const ratio = Math.abs(fAbs - centerHz) / halfBw;
  const n = Math.max(1, Math.min(10, Math.round(order)));
  return 1 / Math.sqrt(1 + Math.pow(ratio, 2 * n));
}

function applyZeroPhaseBandpassFFT(
  input: Float64Array,
  fs: number,
  centerHz: number,
  bwHz: number,
  order = 4
): Float64Array {
  const N = input.length;
  if (N < 8) return new Float64Array(input);
  const fftN = Math.max(128, nextPowerOfTwo(N));
  const halfN = fftN >> 1;
  const df = fs / fftN;

  const re = new Float64Array(fftN);
  const im = new Float64Array(fftN);
  for (let i = 0; i < N; i++) re[i] = input[i];

  fftInPlace(re, im, false);

  // Zero-out DC completely for RF bandpass
  re[0] = 0;
  im[0] = 0;
  const magNyq = evalButterworthBandpassMag(halfN * df, centerHz, bwHz, order);
  re[halfN] *= magNyq;
  im[halfN] *= magNyq;

  for (let k = 1; k < halfN; k++) {
    const mag = evalButterworthBandpassMag(k * df, centerHz, bwHz, order);
    re[k] *= mag;
    im[k] *= mag;
    const kNeg = fftN - k;
    re[kNeg] *= mag;
    im[kNeg] *= mag;
  }

  fftInPlace(re, im, true);
  return re.slice(0, N);
}

function applyZeroPhaseLowpassFFT(
  input: Float64Array,
  fs: number,
  cutoffHz: number,
  order = 4
): Float64Array {
  const N = input.length;
  if (N < 8) return new Float64Array(input);
  const safeCutoff = Math.min(0.46 * fs, Math.max(1, cutoffHz));
  if (order === 4) {
    return zeroPhaseLowPass4th(input, fs, safeCutoff);
  }
  const fftN = Math.max(128, nextPowerOfTwo(N));
  const halfN = fftN >> 1;
  const df = fs / fftN;
  const n = Math.max(1, Math.min(10, Math.round(order)));

  const re = new Float64Array(fftN);
  const im = new Float64Array(fftN);
  for (let i = 0; i < N; i++) re[i] = input[i];
  fftInPlace(re, im, false);

  for (let k = 1; k <= halfN; k++) {
    const f = k * df;
    const mag = 1 / Math.sqrt(1 + Math.pow(f / safeCutoff, 2 * n));
    re[k] *= mag;
    im[k] *= mag;
    if (k < halfN) {
      re[fftN - k] *= mag;
      im[fftN - k] *= mag;
    }
  }
  fftInPlace(re, im, true);
  return re.slice(0, N);
}

function generateMathWaveformSample(
  waveform: MathMessageWaveform,
  t: number,
  freqHz: number,
  amp: number
): number {
  const phase = ((t * freqHz) % 1 + 1) % 1;
  if (waveform === 'triangle') {
    const tri = 1 - 4 * Math.abs(phase - 0.5);
    return amp * tri;
  }
  if (waveform === 'square') {
    return amp * (phase < 0.5 ? 1 : -1);
  }
  return amp * Math.cos(2 * Math.PI * freqHz * t);
}

function interpArrayLinear(src: ArrayLike<number>, tFrac: number): number {
  const N = src.length;
  if (N === 0) return 0;
  if (N === 1) return src[0];
  const clamped = Math.max(0, Math.min(N - 1, tFrac));
  const i0 = Math.floor(clamped);
  const i1 = Math.min(N - 1, i0 + 1);
  const f = clamped - i0;
  return src[i0] * (1 - f) + src[i1] * f;
}

export function computeInternalTxSamplingRate(
  fcHz: number,
  msgBwHz: number,
  method: AmModulatorMethod,
  isAudioSource: boolean
): number {
  // Choose fsInternal completely independent of Stage 2 user fs so nonlinear 2*fc
  // and switching harmonics (3*fc, 5*fc) never alias internally in Stage 1.
  const minForNonlin =
    method === 'switching'
      ? Math.max(10 * fcHz, 6 * (fcHz + msgBwHz))
      : Math.max(6.5 * fcHz, 4.8 * (2 * fcHz + msgBwHz));
  if (isAudioSource) {
    return Math.min(192000, Math.max(48000, Math.ceil(minForNonlin / 2000) * 2000));
  }
  return Math.min(64000, Math.max(8000, Math.ceil(minForNonlin / 500) * 500));
}

// =========================================================================
// STAGE 1: AM TRANSMITTER (Square-Law | Switching) — ZERO CHANNEL LOGIC
// =========================================================================

export function runAmTransmitterStage(
  txConfig: AmTransmitterConfig,
  durationSec: number,
  options?: {
    rawMessageSamples?: ArrayLike<number> | null;
    isAudioSource?: boolean;
  }
): AmTransmitterStageResult {
  const fc = Math.max(40, txConfig.carrierFrequencyHz);
  const Ac = Math.max(0.2, txConfig.carrierAmplitude);
  const msgBw = Math.max(
    5,
    options?.rawMessageSamples
      ? txConfig.messageBandwidthHz
      : txConfig.messageFrequencyHz
  );
  const fsInternal = computeInternalTxSamplingRate(
    fc,
    msgBw,
    txConfig.method,
    Boolean(options?.isAudioSource)
  );
  const dur = Math.max(0.008, durationSec);
  const N = Math.max(64, Math.min(32768, Math.round(fsInternal * dur)));
  const tInternal = new Float64Array(N);
  for (let i = 0; i < N; i++) tInternal[i] = i / fsInternal;

  const rawMessage = new Float64Array(N);
  const hasExternal = Boolean(
    options?.rawMessageSamples && options.rawMessageSamples.length >= 2
  );
  if (hasExternal && options?.rawMessageSamples) {
    const ext = options.rawMessageSamples;
    const M = ext.length;
    for (let i = 0; i < N; i++) {
      const pos = N > 1 ? (i / (N - 1)) * (M - 1) : 0;
      rawMessage[i] = interpArrayLinear(ext, pos);
    }
  } else {
    for (let i = 0; i < N; i++) {
      rawMessage[i] = generateMathWaveformSample(
        txConfig.messageWaveform,
        tInternal[i],
        txConfig.messageFrequencyHz,
        txConfig.messageAmplitude
      );
    }
  }

  // Condition external or math message so normalized m_norm(t) has peak <= 1
  const message = new Float64Array(N);
  const messageNorm = new Float64Array(N);

  if (hasExternal) {
    let mean = 0;
    for (let i = 0; i < N; i++) mean += rawMessage[i];
    mean /= N;
    let peakDev = 0;
    for (let i = 0; i < N; i++) {
      const d = Math.abs(rawMessage[i] - mean);
      if (d > peakDev) peakDev = d;
    }
    const scale = peakDev > 1e-9 ? 1 / peakDev : 1;
    for (let i = 0; i < N; i++) {
      messageNorm[i] = (rawMessage[i] - mean) * scale;
      message[i] = txConfig.messageAmplitude * messageNorm[i];
    }
  } else {
    let peak = 0;
    for (let i = 0; i < N; i++) {
      const a = Math.abs(rawMessage[i]);
      if (a > peak) peak = a;
    }
    const normDiv = peak > 1e-9 ? peak : 1;
    for (let i = 0; i < N; i++) {
      message[i] = rawMessage[i];
      messageNorm[i] = rawMessage[i] / normDiv;
    }
  }

  const carrier = new Float64Array(N);
  const switchingWave = new Float64Array(N);
  const modulatorInput = new Float64Array(N);
  const preFilterOutput = new Float64Array(N);

  const safeRfBw = Math.max(
    Math.min(fc * 0.9, Math.max(txConfig.rfBpfBandwidthHz, 2.4 * msgBw)),
    Math.min(fc * 0.7, 3 * msgBw)
  );
  const rfBpfLowHz = Math.max(5, fc - safeRfBw * 0.5);
  const rfBpfHighHz = Math.min(0.47 * fsInternal, fc + safeRfBw * 0.5);

  let effectiveCarrierAmpV = Ac;
  let effectiveModIndex = txConfig.modulationIndex;
  let equationSummary = '';

  if (txConfig.method === 'square-law') {
    const a1 = Math.max(0.05, txConfig.squareLawA1);
    const a2 = Math.max(0.01, txConfig.squareLawA2);
    // Physical index from square-law expansion: v_out = a1*(c+m) + a2*(c+m)^2
    // -> carrier cos(wc*t) coefficient is a1*Ac*(1 + (2*a2/a1)*m_drive(t))
    const physMu = (2 * a2 * txConfig.messageAmplitude) / a1;
    effectiveModIndex = txConfig.linkModulationIndex
      ? txConfig.modulationIndex
      : physMu;
    // Drive m_drive(t) so fundamental RF output achieves exact effectiveModIndex
    const mDrivePeak = (effectiveModIndex * a1) / (2 * a2);

    for (let i = 0; i < N; i++) {
      const cVal = Ac * Math.cos(2 * Math.PI * fc * tInternal[i]);
      carrier[i] = cVal;
      const mDrive = mDrivePeak * messageNorm[i];
      const vSum = cVal + mDrive;
      modulatorInput[i] = vSum;
      preFilterOutput[i] = a1 * vSum + a2 * vSum * vSum;
    }
    effectiveCarrierAmpV = a1 * Ac;
    equationSummary = `v_nl(t) = ${a1.toFixed(2)}·[c(t)+m(t)] + ${a2.toFixed(2)}·[c(t)+m(t)]²  →  BPF @ ${fc.toFixed(0)} Hz (B=${safeRfBw.toFixed(0)} Hz)  ⇒  μ_eff = ${effectiveModIndex.toFixed(3)}`;
  } else {
    // Switching Modulator: [c(t) + m_drive(t)] * s_sw(t), filtered around fc
    const D = Math.max(0.1, Math.min(0.9, txConfig.switchingDutyCycle));
    const fSw = Math.max(20, txConfig.switchingFreqHz || fc);
    // Fundamental Fourier coefficient of centered unipolar pulse train of duty D:
    // s_sw(t) = D + sum_{n=1..∞} (2/(n*pi))*sin(n*pi*D)*cos(2*pi*n*f_sw*t)
    const c1 = (2 / Math.PI) * Math.sin(Math.PI * D);
    const ratioAtDuty = c1 / D; // = 4/pi at D = 0.5
    // Scale message drive so at D = 0.50 (4/pi fundamental), mDrivePeak = mu*Ac/(4/pi) -> mu_eff = mu;
    // Varying D away from 0.5 physically alters the modulation depth ratio c1/D and carrier amplitude D*Ac.
    const nominalScale = txConfig.linkModulationIndex
      ? (txConfig.modulationIndex * Ac) / (4 / Math.PI)
      : txConfig.messageAmplitude;
    effectiveModIndex = (ratioAtDuty * nominalScale) / Ac;
    effectiveCarrierAmpV = D * Ac;

    for (let i = 0; i < N; i++) {
      const t = tInternal[i];
      const cVal = Ac * Math.cos(2 * Math.PI * fc * t);
      carrier[i] = cVal;
      // Centered pulse around phase=0 so fundamental cos(2π f_sw t) is phase-locked to carrier
      const phase = ((t * fSw) % 1 + 1) % 1;
      const sSw = phase <= D * 0.5 || phase >= 1 - D * 0.5 ? 1.0 : 0.0;
      switchingWave[i] = sSw;
      const vIn = cVal + nominalScale * messageNorm[i];
      modulatorInput[i] = vIn;
      preFilterOutput[i] = vIn * sSw;
    }
    equationSummary = `v_sw(t) = [c(t)+m(t)]·s_sw(t) (f_sw=${fSw.toFixed(0)} Hz, D=${(D * 100).toFixed(0)}%)  →  BPF @ ${fc.toFixed(0)} Hz  ⇒  Ac_tx = D·Ac = ${effectiveCarrierAmpV.toFixed(2)} V, μ_eff = ${effectiveModIndex.toFixed(3)}`;
  }

  // RF Bandpass Filter removes baseband m(t), DC, and 2fc / higher switching harmonics
  const transmitted = applyZeroPhaseBandpassFFT(
    preFilterOutput,
    fsInternal,
    fc,
    safeRfBw,
    4
  );

  const fftLen = Math.min(16384, Math.max(1024, nextPowerOfTwo(N)));

  return {
    method: txConfig.method,
    tInternal,
    fsInternal,
    durationSec: dur,
    rawMessage,
    message,
    messageNorm,
    carrier,
    switchingWave,
    modulatorInput,
    preFilterOutput,
    transmitted,
    effectiveCarrierAmpV,
    effectiveModIndex,
    rfBpfLowHz,
    rfBpfHighHz,
    messageBandwidthHz: msgBw,
    equationSummary,
    stats: {
      message: computeSignalStats(message),
      modulatorInput: computeSignalStats(modulatorInput),
      preFilter: computeSignalStats(preFilterOutput),
      transmitted: computeSignalStats(transmitted),
    },
    spectra: {
      message: computeSpectrum(message, fsInternal, 'hann', fftLen),
      carrier: computeSpectrum(carrier, fsInternal, 'hann', fftLen),
      switchingWave: computeSpectrum(switchingWave, fsInternal, 'hann', fftLen),
      modulatorInput: computeSpectrum(modulatorInput, fsInternal, 'hann', fftLen),
      preFilterOutput: computeSpectrum(preFilterOutput, fsInternal, 'hann', fftLen),
      transmitted: computeSpectrum(transmitted, fsInternal, 'hann', fftLen),
    },
  };
}

// =========================================================================
// STAGE 2: PARALLEL SAMPLING SYSTEM (Experimental Branch off Stage 1 TX)
// =========================================================================

export function runAmSamplingStage(
  stage1: AmTransmitterStageResult,
  txConfig: AmTransmitterConfig,
  samplingConfig: AmSamplingStageConfig
): AmSamplingStageResult {
  const fsUserHz = Math.max(20, samplingConfig.samplingRateHz);
  const tsSec = 1 / fsUserHz;
  const fsInt = stage1.fsInternal;
  const N = stage1.tInternal.length;
  const dur = Math.max(0.008, Math.min(stage1.durationSec, samplingConfig.durationSec));

  const fc = txConfig.carrierFrequencyHz;
  const msgBw = stage1.messageBandwidthHz;
  const fMaxSignalHz = fc + msgBw;
  const nyquistRateHz = 2 * fMaxSignalHz;
  const nyquistFreqHz = fsUserHz * 0.5;
  const samplingRatio = nyquistRateHz > 0 ? fsUserHz / nyquistRateHz : Infinity;
  const marginHz = fsUserHz - nyquistRateHz;

  const aliasCarrierHz = foldFrequencyHz(fc, fsUserHz).apparentAliasFreqHz;
  const aliasUsbHz = foldFrequencyHz(fc + msgBw, fsUserHz).apparentAliasFreqHz;
  const aliasLsbHz = foldFrequencyHz(Math.abs(fc - msgBw), fsUserHz).apparentAliasFreqHz;

  if (!samplingConfig.enabled) {
    return {
      enabled: false,
      fsUserHz,
      tsSec,
      durationSec: dur,
      nyquistFreqHz,
      fMaxSignalHz,
      nyquistRateHz,
      samplingRatio,
      status: 'stopped',
      marginHz,
      aliasCarrierHz,
      aliasUsbHz,
      aliasLsbHz,
      samplingMode: samplingConfig.samplingMode,
      reconstructionMethod: samplingConfig.reconstructionMethod,
      samplingPhaseDeg: samplingConfig.samplingPhaseDeg,
      sampleIndices: new Int32Array(0),
      tSamples: new Float64Array(0),
      sampledValues: new Float64Array(0),
      sampleAndHoldWave: new Float64Array(N),
      reconstructedPreview: new Float64Array(N),
      reconstructionError: new Float64Array(N),
      reconstructionRmseV: 0,
      reconstructionCorrelation: 0,
      explanation:
        'Sampling experiment is currently stopped. Because Sampling is an isolated parallel analysis branch, the main end-to-end link (AM Transmitter → Communication Channel → Receiver) continues processing s_tx(t) uninterrupted.',
      spectra: {
        inputTx: stage1.spectra.transmitted,
        sampledDiscrete: computeSpectrum(new Float64Array(64), fsUserHz, 'hann', 256),
        reconstructed: computeSpectrum(new Float64Array(N), fsInt, 'hann', stage1.spectra.transmitted.fftSize),
      },
      stats: {
        input: stage1.stats.transmitted,
        sampled: { peakV: 0, rmsV: 0, meanPowerW: 0 },
        reconstructed: { peakV: 0, rmsV: 0, meanPowerW: 0 },
      },
    };
  }

  let status: AmSamplingStatus = 'adequate';
  if (Math.abs(fsUserHz - nyquistRateHz) <= nyquistRateHz * 0.005) {
    status = 'critical';
  } else if (fsUserHz < nyquistRateHz) {
    status = 'aliasing';
  }

  // Sampling phase offset mapped over one sampling period Ts
  const phaseFrac = (samplingConfig.samplingPhaseDeg / 360) * tsSec;
  const startOffsetSec = phaseFrac >= 0 ? phaseFrac : phaseFrac + tsSec;

  const maxSamples = Math.max(2, Math.floor((dur - startOffsetSec) / tsSec) + 1);
  const sampleCount = Math.min(8192, maxSamples);
  const sampleIndices = new Int32Array(sampleCount);
  const tSamples = new Float64Array(sampleCount);
  const sampledValues = new Float64Array(sampleCount);

  for (let n = 0; n < sampleCount; n++) {
    sampleIndices[n] = n;
    const tVal = Math.min(dur - 1e-9, startOffsetSec + n * tsSec);
    tSamples[n] = tVal;
    const pos = tVal * fsInt;
    if (samplingConfig.samplingMode === 'sample-and-hold') {
      const halfAperture = Math.max(0, Math.round(0.06 * tsSec * fsInt));
      const cIdx = Math.max(0, Math.min(N - 1, Math.round(pos)));
      const i0 = Math.max(0, cIdx - halfAperture);
      const i1 = Math.min(N - 1, cIdx + halfAperture);
      let acc = 0;
      for (let k = i0; k <= i1; k++) acc += stage1.transmitted[k];
      sampledValues[n] = acc / (i1 - i0 + 1);
    } else {
      sampledValues[n] = interpArrayLinear(stage1.transmitted, pos);
    }
  }

  // Sample-and-hold continuous waveform representation for time-domain visualization
  const sampleAndHoldWave = new Float64Array(N);
  let sPtr = 0;
  for (let i = 0; i < N; i++) {
    const t = stage1.tInternal[i];
    if (t > dur + 1e-9) {
      sampleAndHoldWave[i] = 0;
      continue;
    }
    while (sPtr + 1 < sampleCount && tSamples[sPtr + 1] <= t) {
      sPtr++;
    }
    sampleAndHoldWave[i] = sampledValues[sPtr] ?? 0;
  }

  // Reconstruct Stage 2 sampled signal for parallel branch inspection only
  const reconstructedPreview = new Float64Array(N);
  const method = samplingConfig.reconstructionMethod;
  const S = sampledValues.length;

  if (method === 'zoh' || S < 2) {
    reconstructedPreview.set(sampleAndHoldWave);
  } else if (method === 'linear') {
    let ptr = 0;
    for (let i = 0; i < N; i++) {
      const t = stage1.tInternal[i];
      if (t > dur + 1e-9) {
        reconstructedPreview[i] = 0;
        continue;
      }
      while (ptr + 1 < S - 1 && tSamples[ptr + 1] < t) ptr++;
      const t0 = tSamples[ptr];
      const t1 = tSamples[Math.min(S - 1, ptr + 1)];
      const dtSamp = t1 - t0;
      if (dtSamp <= 1e-12) {
        reconstructedPreview[i] = sampledValues[ptr];
      } else {
        const u = Math.max(0, Math.min(1, (t - t0) / dtSamp));
        reconstructedPreview[i] =
          sampledValues[ptr] * (1 - u) + sampledValues[Math.min(S - 1, ptr + 1)] * u;
      }
    }
  } else {
    const halfWin = 22;
    for (let i = 0; i < N; i++) {
      const t = stage1.tInternal[i];
      if (t > dur + 1e-9) {
        reconstructedPreview[i] = 0;
        continue;
      }
      const uCenter = (t - startOffsetSec) / tsSec;
      const nCenter = Math.round(uCenter);
      const nMin = Math.max(0, nCenter - halfWin);
      const nMax = Math.min(S - 1, nCenter + halfWin);
      let acc = 0;
      let wNorm = 0;
      for (let n = nMin; n <= nMax; n++) {
        const diff = uCenter - n;
        const sincVal =
          Math.abs(diff) < 1e-7 ? 1 : Math.sin(Math.PI * diff) / (Math.PI * diff);
        const win = 0.5 * (1 + Math.cos((Math.PI * Math.min(halfWin, Math.abs(diff))) / halfWin));
        const kernel = sincVal * win;
        acc += sampledValues[n] * kernel;
        wNorm += kernel;
      }
      reconstructedPreview[i] = wNorm > 0.2 ? acc / Math.max(0.95, Math.min(1.05, wNorm)) : acc;
    }
  }

  const activeLen = Math.max(8, Math.min(N, Math.round(dur * fsInt)));
  const reconstructionError = new Float64Array(N);
  for (let i = 0; i < activeLen; i++) {
    reconstructionError[i] = reconstructedPreview[i] - stage1.transmitted[i];
  }
  const perf = computePerformanceComparison(
    stage1.transmitted.subarray(0, activeLen),
    reconstructedPreview.subarray(0, activeLen),
    0.04
  );

  const explanation =
    status === 'adequate'
      ? `Oversampled above Nyquist: fs = ${fsUserHz.toFixed(0)} Hz > 2(fc + W) = ${nyquistRateHz.toFixed(0)} Hz (margin +${marginHz.toFixed(0)} Hz). Spectral replicas remain separated on this parallel sampling branch while Stage 1 TX continues feeding the Communication Channel directly.`
      : status === 'critical'
        ? `Critical Nyquist boundary: fs ≈ 2(fc + W) = ${nyquistRateHz.toFixed(0)} Hz. Even small phase offsets cause envelope attenuation near fs/2 on the sampled branch; the main Channel → Receiver link remains unaffected.`
        : `Aliasing detected on parallel Sampling branch! fs = ${fsUserHz.toFixed(0)} Hz < 2(fc + W) = ${nyquistRateHz.toFixed(0)} Hz. Carrier folds from ${fc.toFixed(0)} Hz to ${aliasCarrierHz.toFixed(1)} Hz and sidebands fold into [${Math.min(aliasLsbHz, aliasUsbHz).toFixed(1)}, ${Math.max(aliasLsbHz, aliasUsbHz).toFixed(1)}] Hz. Because Sampling is a parallel experiment, the Communication Channel and Receiver continue operating on the unaltered TX signal.`;

  const fftDiscrete = Math.min(4096, Math.max(256, nextPowerOfTwo(S)));
  const fftCont = stage1.spectra.transmitted.fftSize;

  return {
    enabled: true,
    fsUserHz,
    tsSec,
    durationSec: dur,
    nyquistFreqHz,
    fMaxSignalHz,
    nyquistRateHz,
    samplingRatio,
    status,
    marginHz,
    aliasCarrierHz,
    aliasUsbHz,
    aliasLsbHz,
    samplingMode: samplingConfig.samplingMode,
    reconstructionMethod: method,
    samplingPhaseDeg: samplingConfig.samplingPhaseDeg,
    sampleIndices,
    tSamples,
    sampledValues,
    sampleAndHoldWave,
    reconstructedPreview,
    reconstructionError,
    reconstructionRmseV: perf.rmse,
    reconstructionCorrelation: perf.correlation,
    explanation,
    spectra: {
      inputTx: stage1.spectra.transmitted,
      sampledDiscrete: computeSpectrum(sampledValues, fsUserHz, 'hann', fftDiscrete),
      reconstructed: computeSpectrum(reconstructedPreview.subarray(0, activeLen), fsInt, 'hann', fftCont),
    },
    stats: {
      input: stage1.stats.transmitted,
      sampled: computeSignalStats(sampledValues),
      reconstructed: computeSignalStats(reconstructedPreview.subarray(0, activeLen)),
    },
  };
}

// =========================================================================
// STAGE 3: COMMUNICATION CHANNEL (Directly Receives Stage 1 TX Output)
// =========================================================================

export function runAmChannelStage(
  stage1: AmTransmitterStageResult,
  channelConfig: AmChannelConfig,
  fcHz: number
): AmChannelStageResult {
  const fs = stage1.fsInternal;
  const input = stage1.transmitted;

  const rawChannel = applyCommunicationChannel(input, {
    ...channelConfig,
    fs,
    isBaseband: false,
    centerFreqHz: fcHz,
  });

  const fftLen = stage1.spectra.transmitted.fftSize;

  return {
    mode: channelConfig.mode,
    tInternal: stage1.tInternal,
    fsInternal: fs,
    inputSignal: input,
    rawChannel,
    spectra: {
      input: stage1.spectra.transmitted,
      afterGain: computeSpectrum(rawChannel.afterGainSignal, fs, 'hann', fftLen),
      afterBandwidth: computeSpectrum(rawChannel.afterBandwidthSignal, fs, 'hann', fftLen),
      afterPhase: computeSpectrum(rawChannel.afterPhaseSignal, fs, 'hann', fftLen),
      afterAwgn: computeSpectrum(rawChannel.afterAwgnSignal, fs, 'hann', fftLen),
      afterThermal: computeSpectrum(rawChannel.afterThermalSignal, fs, 'hann', fftLen),
      afterImpulse: computeSpectrum(rawChannel.afterImpulseSignal, fs, 'hann', fftLen),
      afterInterference: computeSpectrum(rawChannel.afterInterferenceSignal, fs, 'hann', fftLen),
      finalOutput: computeSpectrum(rawChannel.received, fs, 'hann', fftLen),
      noiseTotal: computeSpectrum(rawChannel.noise, fs, 'hann', fftLen),
    },
    stats: {
      input: stage1.stats.transmitted,
      afterGain: computeSignalStats(rawChannel.afterGainSignal),
      afterBandwidth: computeSignalStats(rawChannel.afterBandwidthSignal),
      afterPhase: computeSignalStats(rawChannel.afterPhaseSignal),
      afterAwgn: computeSignalStats(rawChannel.afterAwgnSignal),
      afterThermal: computeSignalStats(rawChannel.afterThermalSignal),
      afterImpulse: computeSignalStats(rawChannel.afterImpulseSignal),
      afterInterference: computeSignalStats(rawChannel.afterInterferenceSignal),
      finalOutput: computeSignalStats(rawChannel.received),
    },
  };
}

// =========================================================================
// STAGE 4A: PHYSICAL ENVELOPE DETECTOR (Strictly Driven by Stage 3 RX Input)
// =========================================================================

export function runAmEnvelopeDetectorStage(
  stage3: AmChannelStageResult,
  meta: AmReceiverLinkMetadata,
  envConfig: AmEnvelopeDetectorConfig
): AmEnvelopeReceiverStageResult {
  const fs = stage3.fsInternal;
  const dt = 1 / fs;
  const N = stage3.tInternal.length;
  const receivedInput = stage3.rawChannel.received;

  // Receiver-side AGC measures received RF RMS at detector front-end vs nominal TX RMS
  const conditionedInput = new Float64Array(N);
  const rxRms = computeSignalStats(receivedInput).rmsV;
  const agcGain =
    envConfig.agcEnabled && meta.nominalTxRmsV > 1e-6
      ? Math.min(200, Math.max(0.01, meta.nominalTxRmsV / Math.max(1e-6, rxRms)))
      : 1.0;
  for (let i = 0; i < N; i++) conditionedInput[i] = receivedInput[i] * agcGain;

  const vGamma = Math.max(0, envConfig.diodeThresholdV);
  const rOhms = Math.max(100, envConfig.rOhms);
  const cMicroFarads = Math.max(0.001, envConfig.cMicroFarads);
  const cFarads = cMicroFarads * 1e-6;
  const tauSec = Math.max(1e-7, rOhms * cFarads);
  const tauMs = tauSec * 1000;

  // Step 1: Half-Wave Diode Rectifier with threshold V_gamma
  const rectified = new Float64Array(N);
  let maxConductionV = 0;
  for (let i = 0; i < N; i++) {
    const v = Math.max(0, conditionedInput[i] - vGamma);
    rectified[i] = v;
    if (v > maxConductionV) maxConductionV = v;
  }

  // Step 2: RC Peak Detector ODE (fast diode charging via R_s=25 Ohm, exponential decay R*C)
  const envelopeCapOut = new Float64Array(N);
  const rDiodeSeries = 25;
  const alphaCharge = 1 - Math.exp(-dt / Math.max(1e-8, rDiodeSeries * cFarads));
  const decay = Math.exp(-dt / tauSec);
  let vCap = rectified[0];
  envelopeCapOut[0] = vCap;
  for (let i = 1; i < N; i++) {
    const vR = rectified[i];
    if (vR > vCap) {
      vCap = vCap + alphaCharge * (vR - vCap);
    } else {
      vCap = vCap * decay;
    }
    envelopeCapOut[i] = vCap;
  }

  // Step 3: Baseband Low-Pass Filter + AC-coupled DC Blocking (never reads TX baseband m(t))
  const lpfCutoffHz = Math.max(5, Math.min(0.45 * fs, envConfig.lpfCutoffHz));
  const lpfOrder = Math.max(1, Math.min(8, Math.round(envConfig.lpfOrder)));
  const lpfRaw = applyZeroPhaseLowpassFFT(envelopeCapOut, fs, lpfCutoffHz, lpfOrder);

  let lpfMean = 0;
  for (let i = 0; i < N; i++) {
    lpfMean += lpfRaw[i];
  }
  lpfMean /= N;

  const expectedEnvAc = Math.max(
    1e-4,
    meta.effectiveCarrierAmpV * Math.max(0.05, meta.effectiveModIndex)
  );
  const recoveryGain = meta.messageAmplitudeV / expectedEnvAc;

  const lpfRecovered = new Float64Array(N);
  const recoveredMessage = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const val = (lpfRaw[i] - lpfMean) * recoveryGain;
    lpfRecovered[i] = val;
    recoveredMessage[i] = val;
  }

  // Diagnostic check: 1/fc << R*C << 1/(2*pi*W*mu)
  const tCarrierMs = 1000 / Math.max(10, meta.carrierFreqHz);
  const wMax = Math.max(5, meta.messageBandwidthHz);
  const muEff = Math.max(0.1, meta.effectiveModIndex);
  const maxTrackTauMs = 1000 / (2 * Math.PI * wMax * muEff);
  const minRippleTauMs = tCarrierMs * 1.6;
  const idealLow = Math.min(minRippleTauMs, maxTrackTauMs * 0.45);
  const idealHigh = Math.max(idealLow * 1.1, maxTrackTauMs * 0.92);

  let rcCondition: AmEnvelopeReceiverStageResult['rcCondition'] = 'optimal';
  let rcDiagnosticText = '';
  if (maxConductionV < 0.02) {
    rcCondition = 'diode-cutoff';
    rcDiagnosticText = `Signal peaks remain below diode threshold Vγ = ${vGamma.toFixed(2)} V (no diode conduction). Enable AGC or increase Ac / lower Vγ.`;
  } else if (tauMs > maxTrackTauMs * 1.15) {
    rcCondition = 'diagonal-clipping';
    rcDiagnosticText = `Diagonal clipping detected: τ = R·C = ${tauMs.toFixed(2)} ms exceeds maximum modulation tracking time constant ${maxTrackTauMs.toFixed(2)} ms.`;
  } else if (tauMs < tCarrierMs * 1.2) {
    rcCondition = 'carrier-ripple';
    rcDiagnosticText = `High carrier ripple before LPF: τ = R·C = ${tauMs.toFixed(2)} ms approaches carrier period 1/fc = ${tCarrierMs.toFixed(2)} ms.`;
  } else {
    rcCondition = 'optimal';
    rcDiagnosticText = `Balanced RC envelope tracking: 1/fc (${tCarrierMs.toFixed(2)} ms) < τ (${tauMs.toFixed(2)} ms) < 1/(2π·W·μ) (${maxTrackTauMs.toFixed(2)} ms).`;
  }

  const fftLen = meta.fftSize;

  return {
    method: 'envelope',
    tInternal: stage3.tInternal,
    fsInternal: fs,
    receivedInput,
    conditionedInput,
    rectified,
    envelopeCapOut,
    lpfRecovered,
    recoveredMessage,
    rOhms,
    cMicroFarads,
    tauSec,
    tauMs,
    diodeThresholdV: vGamma,
    lpfCutoffHz,
    lpfOrder,
    idealTauRangeMs: [idealLow, idealHigh],
    rcCondition,
    rcDiagnosticText,
    spectra: {
      input: computeSpectrum(conditionedInput, fs, 'hann', fftLen),
      rectified: computeSpectrum(rectified, fs, 'hann', fftLen),
      envelopeCap: computeSpectrum(envelopeCapOut, fs, 'hann', fftLen),
      recovered: computeSpectrum(recoveredMessage, fs, 'hann', fftLen),
    },
    stats: {
      input: computeSignalStats(conditionedInput),
      rectified: computeSignalStats(rectified),
      envelopeCap: computeSignalStats(envelopeCapOut),
      recovered: computeSignalStats(recoveredMessage),
    },
  };
}

// =========================================================================
// STAGE 4B: 9-STAGE SUPERHETERODYNE RECEIVER ON STAGE 3 SIGNAL
// =========================================================================

function evalBandpassSuperhet(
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

function applySuperhetBandpassFFT(
  input: Float64Array,
  fs: number,
  centerHz: number,
  bwHz: number,
  order: number,
  type: SuperhetFilterType,
  gainLinear = 1.0
) {
  const N = input.length;
  const fftN = Math.max(128, nextPowerOfTwo(N));
  const halfN = fftN >> 1;
  const df = fs / fftN;

  const re = new Float64Array(fftN);
  const im = new Float64Array(fftN);
  for (let i = 0; i < N; i++) re[i] = input[i];
  fftInPlace(re, im, false);

  const mag0 = evalBandpassSuperhet(0, centerHz, bwHz, order, type, gainLinear);
  re[0] *= mag0;
  im[0] *= mag0;

  const magNyq = evalBandpassSuperhet(halfN * df, centerHz, bwHz, order, type, gainLinear);
  re[halfN] *= magNyq;
  im[halfN] *= magNyq;

  for (let k = 1; k < halfN; k++) {
    const mag = evalBandpassSuperhet(k * df, centerHz, bwHz, order, type, gainLinear);
    re[k] *= mag;
    im[k] *= mag;
    re[fftN - k] *= mag;
    im[fftN - k] *= mag;
  }

  fftInPlace(re, im, true);
  const output = re.slice(0, N);

  const singleLen = halfN + 1;
  const step = singleLen > 900 ? Math.ceil(singleLen / 900) : 1;
  const responseFreqsHz: number[] = [];
  const responseMag: number[] = [];
  for (let k = 0; k < singleLen; k += step) {
    const fHz = k * df;
    responseFreqsHz.push(fHz);
    responseMag.push(evalBandpassSuperhet(fHz, centerHz, bwHz, order, type, gainLinear));
  }

  return { output, responseFreqsHz, responseMag };
}

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addNoiseScaled(signal: Float64Array, rms: number, seed: number): Float64Array {
  const out = new Float64Array(signal.length);
  if (rms <= 1e-15) {
    out.set(signal);
    return out;
  }
  const rng = createSeededRng(seed);
  for (let i = 0; i < signal.length; i += 2) {
    const u1 = Math.max(1e-12, rng());
    const u2 = rng();
    const mag = rms * Math.sqrt(-2 * Math.log(u1));
    out[i] = signal[i] + mag * Math.cos(2 * Math.PI * u2);
    if (i + 1 < signal.length) {
      out[i + 1] = signal[i + 1] + mag * Math.sin(2 * Math.PI * u2);
    }
  }
  return out;
}

export function runAmSuperhetReceiverOnStage3(
  stage3: AmChannelStageResult,
  meta: AmReceiverLinkMetadata,
  superhetParams: SuperhetParams,
  telemetryRef?: {
    message: Float64Array;
    transmitted: Float64Array;
    messageSpectrum: SpectrumResult;
    txSpectrum: SpectrumResult;
  }
): AmSuperhetReceiverStageResult {
  const fs = stage3.fsInternal;
  const tGrid = stage3.tInternal;
  const N = tGrid.length;
  const span = Math.max(1e-4, meta.durationSec);
  const ch = stage3.rawChannel;

  const rfFreqHz = Math.max(20, meta.carrierFreqHz);
  const ifTargetFreqHz = Math.max(5, Math.min(rfFreqHz * 0.65, superhetParams.ifTargetFreqHz));
  const loIdealFreqHz =
    superhetParams.injectionMode === 'high-side'
      ? rfFreqHz + ifTargetFreqHz
      : Math.max(5, rfFreqHz - ifTargetFreqHz);
  const loActualFreqHz = Math.max(1, loIdealFreqHz + superhetParams.loFreqOffsetHz);
  const ifActualFreqHz = Math.abs(rfFreqHz - loActualFreqHz);
  const sumFreqHz = rfFreqHz + loActualFreqHz;
  const imageFreqHz =
    superhetParams.injectionMode === 'high-side'
      ? rfFreqHz + 2 * ifTargetFreqHz
      : Math.max(1, rfFreqHz - 2 * ifTargetFreqHz);
  const adjacentFreqHz = Math.max(1, rfFreqHz + superhetParams.adjacentOffsetHz);

  // Start directly from Stage 3 Channel output (including optional adjacent/image RX antenna signals)
  const rxAntenna = new Float64Array(ch.received);
  if (superhetParams.adjacentInterfererEnabled || superhetParams.imageInterfererEnabled) {
    const adjToneFreq = Math.max(1, Math.min(10, superhetParams.basebandLpfCutoffHz * 0.3));
    const imgToneFreq = Math.max(1, Math.min(12, superhetParams.basebandLpfCutoffHz * 0.45));
    for (let i = 0; i < N; i++) {
      const tSec = tGrid[i];
      if (superhetParams.adjacentInterfererEnabled) {
        const modEnv = 1 + 0.6 * Math.cos(2 * Math.PI * adjToneFreq * tSec);
        rxAntenna[i] +=
          superhetParams.adjacentAmplitude *
          modEnv *
          Math.cos(2 * Math.PI * adjacentFreqHz * tSec);
      }
      if (superhetParams.imageInterfererEnabled) {
        const imgEnv = 1 + 0.7 * Math.sin(2 * Math.PI * imgToneFreq * tSec);
        rxAntenna[i] +=
          superhetParams.imageAmplitude *
          imgEnv *
          Math.cos(2 * Math.PI * imageFreqHz * tSec);
      }
    }
  }

  // Stage 1: RF Preselector
  const rfPassGainDb = superhetParams.rfPassGainDb ?? (superhetParams.rfBypass ? -0.1 : -0.8);
  const rfInsertionLossDb = Math.max(0.05, -rfPassGainDb);
  const rfPassGain = Math.pow(10, rfPassGainDb / 20);
  const rfFilterRes = superhetParams.rfBypass
    ? {
        output: Float64Array.from(rxAntenna, (v) => v * rfPassGain),
        responseFreqsHz: [0, rfFreqHz, fs * 0.5],
        responseMag: [rfPassGain, rfPassGain, rfPassGain],
      }
    : applySuperhetBandpassFFT(
        rxAntenna,
        fs,
        superhetParams.rfCenterFreqHz,
        superhetParams.rfBandwidthHz,
        superhetParams.rfFilterOrder,
        superhetParams.rfFilterType,
        rfPassGain
      );
  const rfPreselectorOut = rfFilterRes.output;

  const rfDesiredGain = superhetParams.rfBypass
    ? rfPassGain
    : evalBandpassSuperhet(
        rfFreqHz,
        superhetParams.rfCenterFreqHz,
        superhetParams.rfBandwidthHz,
        superhetParams.rfFilterOrder,
        superhetParams.rfFilterType,
        rfPassGain
      );
  const rfImageGain = superhetParams.rfBypass
    ? rfPassGain
    : evalBandpassSuperhet(
        imageFreqHz,
        superhetParams.rfCenterFreqHz,
        superhetParams.rfBandwidthHz,
        superhetParams.rfFilterOrder,
        superhetParams.rfFilterType,
        rfPassGain
      );
  const rfAdjGain = superhetParams.rfBypass
    ? rfPassGain
    : evalBandpassSuperhet(
        adjacentFreqHz,
        superhetParams.rfCenterFreqHz,
        superhetParams.rfBandwidthHz,
        superhetParams.rfFilterOrder,
        superhetParams.rfFilterType,
        rfPassGain
      );
  const rfImageRejectionDb =
    20 * Math.log10(Math.max(1e-6, rfDesiredGain) / Math.max(1e-6, rfImageGain));
  const rfAdjacentRejectionDb =
    20 * Math.log10(Math.max(1e-6, rfDesiredGain) / Math.max(1e-6, rfAdjGain));

  // Stage 2: LNA
  const lnaGainLin = Math.pow(10, superhetParams.lnaGainDb / 20);
  const lnaInputPowerW = computeSignalStats(rfPreselectorOut).meanPowerW;
  const lnaFactor = Math.pow(10, Math.max(0, superhetParams.lnaNoiseFigureDb) / 10);
  const refNoiseFloor = Math.max(ch.noisePowerW, lnaInputPowerW * 1e-4, 1e-7);
  const lnaExcessNoiseRms = Math.sqrt(Math.max(0, lnaFactor - 1) * refNoiseFloor);
  const lnaOut = addNoiseScaled(
    rfPreselectorOut,
    lnaExcessNoiseRms,
    (superhetParams.noiseSeed ?? 77) + 101
  );
  for (let i = 0; i < N; i++) {
    let v = lnaOut[i] * lnaGainLin;
    if (superhetParams.lnaCompressionEnabled) {
      const sat = Math.max(0.2, superhetParams.lnaP1dBV * 1.45);
      v = sat * Math.tanh(v / sat);
    }
    lnaOut[i] = v;
  }
  const lnaOutputPowerW = computeSignalStats(lnaOut).meanPowerW;

  // Stage 3: Local Oscillator
  const loSignal = new Float64Array(N);
  const loAmp = Math.max(0.1, superhetParams.loAmplitude);
  const loPhaseRad = (superhetParams.loPhaseDeg * Math.PI) / 180;
  for (let i = 0; i < N; i++) {
    const dtLoc = tGrid[i];
    const instPhase =
      2 * Math.PI * (loActualFreqHz * dtLoc + 0.5 * superhetParams.loDriftHz * ((dtLoc * dtLoc) / span)) +
      loPhaseRad;
    loSignal[i] = loAmp * Math.cos(instPhase);
  }

  // Stage 4: Mixer
  const mixerGainLin = Math.pow(10, superhetParams.mixerConversionGainDb / 20);
  const mixerScale = (2 / loAmp) * mixerGainLin;
  const mixerOut = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    mixerOut[i] = mixerScale * lnaOut[i] * loSignal[i];
  }

  // Stage 5: IF Filter
  const ifPassGainLin = Math.pow(10, superhetParams.ifPassbandGainDb / 20);
  const ifFilterRes = applySuperhetBandpassFFT(
    mixerOut,
    fs,
    superhetParams.ifCenterFreqHz,
    superhetParams.ifBandwidthHz,
    superhetParams.ifFilterOrder,
    superhetParams.ifFilterType,
    ifPassGainLin
  );
  const ifFilterOut = ifFilterRes.output;

  const ifDesGain = evalBandpassSuperhet(
    ifTargetFreqHz,
    superhetParams.ifCenterFreqHz,
    superhetParams.ifBandwidthHz,
    superhetParams.ifFilterOrder,
    superhetParams.ifFilterType,
    ifPassGainLin
  );
  const ifSumGain = evalBandpassSuperhet(
    sumFreqHz,
    superhetParams.ifCenterFreqHz,
    superhetParams.ifBandwidthHz,
    superhetParams.ifFilterOrder,
    superhetParams.ifFilterType,
    ifPassGainLin
  );
  const ifAdjGain = evalBandpassSuperhet(
    Math.abs(adjacentFreqHz - loActualFreqHz),
    superhetParams.ifCenterFreqHz,
    superhetParams.ifBandwidthHz,
    superhetParams.ifFilterOrder,
    superhetParams.ifFilterType,
    ifPassGainLin
  );
  const ifSumRejectionDb =
    20 * Math.log10(Math.max(1e-6, ifDesGain) / Math.max(1e-6, ifSumGain));
  const ifAdjacentRejectionDb =
    20 * Math.log10(Math.max(1e-6, ifDesGain) / Math.max(1e-6, ifAdjGain));

  // Stage 6: IF Amplifier + Receiver-Derived IF AGC (never reads channel gain)
  const ifAmpGainLin = Math.pow(10, superhetParams.ifAmpGainDb / 20);
  const ifAmpFactor = Math.pow(10, Math.max(0, superhetParams.ifAmpNoiseFigureDb) / 10);
  const ifNoiseRms = Math.sqrt(
    Math.max(0, ifAmpFactor - 1) * refNoiseFloor * lnaGainLin * lnaGainLin * 0.25
  );
  const ifAmpOut = addNoiseScaled(
    ifFilterOut,
    ifNoiseRms,
    (superhetParams.noiseSeed ?? 77) + 202
  );
  for (let i = 0; i < N; i++) {
    let v = ifAmpOut[i] * ifAmpGainLin;
    if (superhetParams.ifAmpCompressionEnabled) {
      const sat = Math.max(0.2, superhetParams.ifAmpP1dBV * 1.45);
      v = sat * Math.tanh(v / sat);
    }
    ifAmpOut[i] = v;
  }
  const ifAmpStatsRaw = computeSignalStats(ifAmpOut);
  // AGC feedback/feedforward loop regulates IF amplifier gain so detector drive stays within ~2.0 to 3.0 V peak:
  const ifAgcScale =
    superhetParams.agcEnabled && ifAmpStatsRaw.rmsV > 1e-6
      ? Math.min(50, Math.max(0.02, (meta.nominalTxRmsV * 1.5) / ifAmpStatsRaw.rmsV))
      : 1.0;
  if (superhetParams.agcEnabled && ifAgcScale !== 1.0) {
    for (let i = 0; i < N; i++) {
      ifAmpOut[i] *= ifAgcScale;
    }
  }
  const ifAmpStats = computeSignalStats(ifAmpOut);
  const ifAmpOutputPowerW = ifAmpStats.meanPowerW;

  const totalNominalRxGain =
    rfPassGain * lnaGainLin * mixerGainLin * ifPassGainLin * ifAmpGainLin;
  const agcFactor =
    superhetParams.agcEnabled && meta.nominalTxRmsV > 1e-6
      ? Math.min(200, Math.max(1e-4, meta.nominalTxRmsV / Math.max(1e-6, ifAmpStats.rmsV)))
      : 1 / Math.max(1e-4, totalNominalRxGain);

  // Stage 7 & 8: Detector + Baseband LPF (AC-coupled recovery from IF output only)
  // Ensure the LPF cutoff never attenuates the message bandwidth W:
  const msgBwHz = Math.max(5, meta.messageBandwidthHz);
  const minRequiredCutoff = Math.max(15, msgBwHz * 1.25);
  const maxAllowedCutoff = Math.max(minRequiredCutoff, Math.min(ifTargetFreqHz * 0.85, 0.45 * fs));
  const userCutoff = Math.max(5, superhetParams.basebandLpfCutoffHz);
  const ifDetCutoff = Math.max(minRequiredCutoff, Math.min(maxAllowedCutoff, userCutoff));
  const lpfOrder = Math.max(1, Math.min(8, Math.round(superhetParams.basebandLpfOrder ?? 4)));
  const lpfType: SuperhetFilterType = superhetParams.basebandLpfType ?? 'butterworth';

  const runStage8Lpf = (inp: Float64Array, cutHz: number): Float64Array => {
    if (lpfOrder === 4 && lpfType === 'butterworth') {
      return zeroPhaseLowPass4th(inp, fs, cutHz);
    }
    return applySuperhetBandpassFFT(inp, fs, 0, 2 * cutHz, lpfOrder, lpfType, 1.0).output;
  };

  const effAc = Math.max(0.05, meta.effectiveCarrierAmpV);
  const effMu = Math.max(0.05, meta.effectiveModIndex);
  let scaleFactor = meta.messageAmplitudeV / (effAc * effMu);
  if (!Number.isFinite(scaleFactor) || scaleFactor <= 0.01 || scaleFactor > 100) {
    scaleFactor = meta.messageAmplitudeV > 0 ? meta.messageAmplitudeV : 1.0;
  }

  const detectorOut = new Float64Array(N);
  const lpfOut = new Float64Array(N);
  let detectorUsed = '';
  const loPhaseEffectRad =
    superhetParams.injectionMode === 'high-side' ? loPhaseRad : -loPhaseRad;

  if (superhetParams.amDetectorType === 'envelope') {
    if (superhetParams.useDiodeRcEnvelope) {
      const tauMs =
        superhetParams.envelopeTauMs ??
        1000 / Math.sqrt(Math.max(10, ifTargetFreqHz * Math.max(5, meta.messageBandwidthHz)));
      const tauSec = Math.max(1e-4, tauMs / 1000);
      const decay = Math.exp(-(1 / fs) / tauSec);
      detectorUsed = `Diode-RC Envelope (τ=${tauMs.toFixed(1)} ms) + LPF`;
      let vCap = Math.max(0, ifAmpOut[0] * agcFactor);
      detectorOut[0] = vCap;
      for (let i = 1; i < N; i++) {
        const vr = Math.max(0, ifAmpOut[i] * agcFactor);
        vCap = vr >= vCap ? vr : vCap * decay;
        detectorOut[i] = vCap;
      }
      const lp = runStage8Lpf(detectorOut, ifDetCutoff);
      let lpMean = 0;
      for (let i = 0; i < N; i++) lpMean += lp[i];
      lpMean /= N;
      for (let i = 0; i < N; i++) {
        lpfOut[i] = (lp[i] - lpMean) * scaleFactor;
      }
    } else {
      detectorUsed = 'Analytic Envelope |z_IF(t)| + LPF';
      const hilbIf = computeHilbertTransform(ifAmpOut);
      for (let i = 0; i < N; i++) {
        detectorOut[i] = Math.hypot(ifAmpOut[i], hilbIf[i]) * agcFactor;
      }
      const lp = runStage8Lpf(detectorOut, ifDetCutoff);
      let lpMean = 0;
      for (let i = 0; i < N; i++) lpMean += lp[i];
      lpMean /= N;
      for (let i = 0; i < N; i++) {
        lpfOut[i] = (lp[i] - lpMean) * scaleFactor;
      }
    }
  } else {
    detectorUsed = 'Coherent IF Product Detector + LPF';
    for (let i = 0; i < N; i++) {
      const thIf = 2 * Math.PI * ifActualFreqHz * tGrid[i] + loPhaseEffectRad;
      detectorOut[i] = ifAmpOut[i] * 2 * Math.cos(thIf) * agcFactor;
    }
    const lp = runStage8Lpf(detectorOut, ifDetCutoff);
    let lpMean = 0;
    for (let i = 0; i < N; i++) lpMean += lp[i];
    lpMean /= N;
    for (let i = 0; i < N; i++) {
      lpfOut[i] = (lp[i] - lpMean) * scaleFactor;
    }
  }

  // Stage 9: Audio Amp / Output (Receiver chain complete BEFORE any comparison with original message)
  const audioAmpGainDb = superhetParams.audioAmpGainDb ?? 0;
  const audioAmpLin = Math.pow(10, audioAmpGainDb / 20);
  const recoveredRaw = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    recoveredRaw[i] = lpfOut[i] * audioAmpLin;
  }

  const refMsg = telemetryRef?.message ?? new Float64Array(N);
  const refTx = telemetryRef?.transmitted ?? stage3.inputSignal;
  const errArr = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    errArr[i] = recoveredRaw[i] - refMsg[i];
  }

  const rxInputPowerW = computeSignalStats(rxAntenna).meanPowerW;
  const rxOutputPowerW = computeSignalStats(recoveredRaw).meanPowerW;
  const txPowerW = ch.transmittedPowerW;
  const channelAttenuationDb =
    txPowerW > 1e-15 && ch.attenuatedSignalPowerW > 1e-15
      ? 10 * Math.log10(txPowerW / ch.attenuatedSignalPowerW)
      : 0;
  const conversionGainDb =
    rxInputPowerW > 1e-15 && ifAmpOutputPowerW > 1e-15
      ? 10 * Math.log10(ifAmpOutputPowerW / rxInputPowerW)
      : 0;

  const g1 = Math.pow(10, -rfInsertionLossDb / 10);
  const f1 = 1 / g1;
  const g2 = Math.pow(10, superhetParams.lnaGainDb / 10);
  const f2 = Math.pow(10, Math.max(0, superhetParams.lnaNoiseFigureDb) / 10);
  const g3 = Math.pow(10, superhetParams.mixerConversionGainDb / 10);
  const f3 = Math.pow(10, Math.max(0, superhetParams.mixerNoiseFigureDb) / 10);
  const f4 = Math.pow(10, Math.max(0, superhetParams.ifAmpNoiseFigureDb) / 10);

  const cascadedNoiseFactor =
    f1 + (f2 - 1) / g1 + (f3 - 1) / (g1 * g2) + (f4 - 1) / (g1 * g2 * g3);
  const cascadedNoiseFigureDb = 10 * Math.log10(Math.max(1, cascadedNoiseFactor));
  const thermalSensitivityDbm =
    -174 + 10 * Math.log10(Math.max(1, superhetParams.ifBandwidthHz)) + cascadedNoiseFigureDb + 10;
  const simNoiseScale = Math.sqrt(Math.max(1e-12, cascadedNoiseFactor * refNoiseFloor));
  const simulatedSensitivityMv = simNoiseScale * Math.sqrt(10) * 1000;

  const skipFrac =
    ch.mode === 'ideal' &&
    !superhetParams.adjacentInterfererEnabled &&
    !superhetParams.imageInterfererEnabled
      ? 0.03
      : 0.05;
  const perf = telemetryRef
    ? computePerformanceComparison(refMsg, recoveredRaw, skipFrac)
    : { mse: 0, rmse: 0, outputSnrDb: 0, correlation: 0, peakError: 0, errorSignal: errArr };

  const fftLen = meta.fftSize;

  const superhetResult: SuperhetSimulationResult = {
    t: Array.from(tGrid),
    originalMessage: Array.from(refMsg),
    transmittedSignal: Array.from(refTx),
    channelOutput: Array.from(rxAntenna),
    channelOnlySignal: Array.from(ch.received),
    channelNoise: Array.from(ch.noise),
    channelThermalNoise: Array.from(ch.thermalNoise),
    channelAwgnNoise: Array.from(ch.awgnNoise),
    channelImpulseNoise: Array.from(ch.impulseNoise),
    channelNarrowbandNoise: Array.from(ch.narrowbandInterference),
    rfPreselectorOut: Array.from(rfPreselectorOut),
    lnaOut: Array.from(lnaOut),
    loSignal: Array.from(loSignal),
    mixerOut: Array.from(mixerOut),
    ifFilterOut: Array.from(ifFilterOut),
    ifAmpOut: Array.from(ifAmpOut),
    detectorOut: Array.from(detectorOut),
    lpfOut: Array.from(lpfOut),
    recoveredOutput: Array.from(recoveredRaw),
    errorWaveform: Array.from(errArr),
    rfResponseFreqsHz: rfFilterRes.responseFreqsHz,
    rfResponseMag: rfFilterRes.responseMag,
    ifResponseFreqsHz: ifFilterRes.responseFreqsHz,
    ifResponseMag: ifFilterRes.responseMag,
    channelFreqsHz: Array.from(ch.responseFreqsHz),
    channelResponseMag: Array.from(ch.responseMag),
    spectrumOrig: telemetryRef?.messageSpectrum ?? stage3.spectra.input,
    spectrumTx: telemetryRef?.txSpectrum ?? stage3.spectra.input,
    spectrumChannelRx: computeSpectrum(rxAntenna, fs, 'hann', fftLen),
    spectrumRfOut: computeSpectrum(rfPreselectorOut, fs, 'hann', fftLen),
    spectrumLnaOut: computeSpectrum(lnaOut, fs, 'hann', fftLen),
    spectrumLo: computeSpectrum(loSignal, fs, 'hann', fftLen),
    spectrumMixerOut: computeSpectrum(mixerOut, fs, 'hann', fftLen),
    spectrumIfFiltered: computeSpectrum(ifFilterOut, fs, 'hann', fftLen),
    spectrumIfAmpOut: computeSpectrum(ifAmpOut, fs, 'hann', fftLen),
    spectrumDetectorOut: computeSpectrum(detectorOut, fs, 'hann', fftLen),
    spectrumLpfOut: computeSpectrum(lpfOut, fs, 'hann', fftLen),
    spectrumRecovered: computeSpectrum(recoveredRaw, fs, 'hann', fftLen),
    metrics: {
      rfFreqHz,
      ifTargetFreqHz,
      loIdealFreqHz,
      loActualFreqHz,
      ifActualFreqHz,
      sumFreqHz,
      imageFreqHz,
      adjacentFreqHz,
      rfLowerCutoffHz: Math.max(0, superhetParams.rfCenterFreqHz - superhetParams.rfBandwidthHz * 0.5),
      rfUpperCutoffHz: superhetParams.rfCenterFreqHz + superhetParams.rfBandwidthHz * 0.5,
      ifLowerCutoffHz: Math.max(0, superhetParams.ifCenterFreqHz - superhetParams.ifBandwidthHz * 0.5),
      ifUpperCutoffHz: superhetParams.ifCenterFreqHz + superhetParams.ifBandwidthHz * 0.5,
      txPowerW,
      channelRxPowerW: ch.attenuatedSignalPowerW + ch.noisePowerW,
      channelNoisePowerW: ch.noisePowerW,
      channelAttenuationDb,
      channelSnrDb: ch.measuredSnrDb,
      rxInputPowerW,
      lnaInputPowerW,
      lnaOutputPowerW,
      ifAmpOutputPowerW,
      rxOutputPowerW,
      conversionGainDb,
      rfImageRejectionDb,
      rfAdjacentRejectionDb,
      ifSumRejectionDb,
      ifAdjacentRejectionDb,
      rfInsertionLossDb,
      cascadedNoiseFigureDb,
      cascadedNoiseFactor,
      thermalSensitivityDbm,
      simulatedSensitivityMv,
      outputSnrDb: perf.outputSnrDb,
      mse: perf.mse,
      rmse: perf.rmse,
      peakError: perf.peakError,
      correlation: perf.correlation,
      detectorUsed,
      fsUsedHz: fs,
      audioAmpGainDb,
      channelInputSnrDb: ch.inputSnrDb,
      channelOutputSnrDb: ch.outputSnrDb,
      channelThermalTheoreticalW: ch.thermalTheoreticalPowerW,
      channelThermalDbm: ch.thermalNoisePowerDbm,
      channelThermalPowerW: ch.thermalNoisePowerW,
      channelAwgnPowerW: ch.awgnPowerW,
      channelImpulsePowerW: ch.impulsePowerW,
      channelInterferencePowerW: ch.interferencePowerW,
    },
  };

  return {
    method: 'superhet',
    superhet: superhetResult,
  };
}

// =========================================================================
// COMPLETE SEQUENTIAL 4-STAGE ORCHESTRATOR
// =========================================================================

export function createDefaultAmEndToEndConfig(
  source: 'math' | 'audio' | 'video' = 'math'
): AmEndToEndConfig {
  const shBase = createDefaultSuperhetParams(source === 'audio');
  if (source === 'audio') {
    return {
      tx: {
        method: 'square-law',
        messageWaveform: 'sinusoid',
        messageAmplitude: 1.5,
        messageFrequencyHz: 440,
        durationSec: 0.03,
        carrierAmplitude: 2.0,
        carrierFrequencyHz: 12000,
        modulationIndex: 0.75,
        linkModulationIndex: true,
        squareLawA1: 1.0,
        squareLawA2: 0.25,
        switchingDutyCycle: 0.5,
        switchingFreqHz: 12000,
        rfBpfBandwidthHz: 6000,
        messageBandwidthHz: 2000,
      },
      sampling: {
        enabled: true,
        samplingRateHz: 32000,
        durationSec: 0.03,
        samplingPhaseDeg: 0,
        samplingMode: 'instantaneous',
        reconstructionMethod: 'sinc',
      },
      channel: {
        mode: 'impaired',
        gain: 0.9,
        noiseEnabled: false,
        snrDb: 25,
        awgnMode: 'snr',
        awgnPowerW: 0.005,
        thermalNoiseEnabled: false,
        temperatureK: 290,
        noiseBandwidthHz: 4000,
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
        freqSelectiveEnabled: false,
        freqSelectiveTiltDb: 0,
        freqSelectiveNotchDepthDb: 0,
        noiseSeed: 7331,
      },
      receiver: {
        method: 'envelope',
        envelope: {
          rOhms: 1000,
          cMicroFarads: 0.25, // tau = 0.25 ms -> ideal between 1/12kHz (0.083ms) and 1/(2pi*2k*0.75) (0.11ms)
          diodeThresholdV: 0.3,
          lpfCutoffHz: 2200,
          lpfOrder: 4,
          agcEnabled: true,
        },
        superhet: {
          ...shBase,
          modulationType: 'am',
          carrierFreqHz: 12000,
          carrierAmplitude: 2.0,
          amModIndex: 0.75,
          rfCenterFreqHz: 12000,
          rfBandwidthHz: 5000,
          ifTargetFreqHz: 3000,
          ifCenterFreqHz: 3000,
          ifBandwidthHz: 4200,
          amDetectorType: 'coherent',
          useDiodeRcEnvelope: true,
          envelopeTauMs: 0.4,
          basebandLpfCutoffHz: 2200,
        },
      },
    };
  }

  if (source === 'video') {
    return {
      tx: {
        method: 'square-law',
        messageWaveform: 'sinusoid',
        messageAmplitude: 1.5,
        messageFrequencyHz: 30,
        durationSec: 0.25,
        carrierAmplitude: 2.0,
        carrierFrequencyHz: 800,
        modulationIndex: 0.75,
        linkModulationIndex: true,
        squareLawA1: 1.0,
        squareLawA2: 0.25,
        switchingDutyCycle: 0.5,
        switchingFreqHz: 800,
        rfBpfBandwidthHz: 360,
        messageBandwidthHz: 140,
      },
      sampling: {
        enabled: true,
        samplingRateHz: 2400,
        durationSec: 0.25,
        samplingPhaseDeg: 0,
        samplingMode: 'instantaneous',
        reconstructionMethod: 'sinc',
      },
      channel: {
        mode: 'impaired',
        gain: 0.9,
        noiseEnabled: false,
        snrDb: 26,
        awgnMode: 'snr',
        awgnPowerW: 0.005,
        thermalNoiseEnabled: false,
        temperatureK: 290,
        noiseBandwidthHz: 400,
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
        bandwidthHz: 320,
        phaseDistortionDeg: 0,
        freqSelectiveEnabled: false,
        freqSelectiveTiltDb: 0,
        freqSelectiveNotchDepthDb: 0,
        noiseSeed: 5150,
      },
      receiver: {
        method: 'envelope',
        envelope: {
          rOhms: 1000,
          cMicroFarads: 2.0, // tau = 2.0 ms -> between 1.25 ms and 1.5 ms
          diodeThresholdV: 0.3,
          lpfCutoffHz: 150,
          lpfOrder: 4,
          agcEnabled: true,
        },
        superhet: {
          ...shBase,
          modulationType: 'am',
          carrierFreqHz: 800,
          carrierAmplitude: 2.0,
          amModIndex: 0.75,
          rfCenterFreqHz: 800,
          rfBandwidthHz: 360,
          ifTargetFreqHz: 200,
          ifCenterFreqHz: 200,
          ifBandwidthHz: 300,
          amDetectorType: 'coherent',
          useDiodeRcEnvelope: true,
          envelopeTauMs: 3.0,
          basebandLpfCutoffHz: 150,
        },
      },
    };
  }

  return {
    tx: {
      method: 'square-law',
      messageWaveform: 'sinusoid',
      messageAmplitude: 1.0,
      messageFrequencyHz: 25,
      durationSec: 0.16,
      carrierAmplitude: 2.0,
      carrierFrequencyHz: 400,
      modulationIndex: 0.5,
      linkModulationIndex: true,
      squareLawA1: 1.0,
      squareLawA2: 0.25,
      switchingDutyCycle: 0.5,
      switchingFreqHz: 400,
      rfBpfBandwidthHz: 160,
      messageBandwidthHz: 25,
    },
    sampling: {
      enabled: true,
      samplingRateHz: 1600,
      durationSec: 0.16,
      samplingPhaseDeg: 0,
      samplingMode: 'instantaneous',
      reconstructionMethod: 'sinc',
    },
    channel: {
      mode: 'impaired',
      gain: 0.9,
      noiseEnabled: false,
      snrDb: 25,
      awgnMode: 'snr',
      awgnPowerW: 0.005,
      thermalNoiseEnabled: false,
      temperatureK: 290,
      noiseBandwidthHz: 240,
      thermalLoadOhms: 50,
      thermalPreampGainDb: 110,
      impulseNoiseEnabled: false,
      impulseAmplitude: 1.0,
      impulseRatePerSec: 15,
      impulseDurationMs: 1.5,
      narrowbandInterfererEnabled: false,
      narrowbandFreqHz: 440,
      narrowbandAmplitude: 0.35,
      narrowbandPhaseDeg: 0,
      bandwidthLimitEnabled: false,
      bandwidthHz: 180,
      phaseDistortionDeg: 0,
      freqSelectiveEnabled: false,
      freqSelectiveTiltDb: 0,
      freqSelectiveNotchDepthDb: 0,
      noiseSeed: 1991,
    },
    receiver: {
      method: 'envelope',
      envelope: {
        rOhms: 1000,
        cMicroFarads: 6.0, // tau = 6 ms -> between 1/400 (2.5ms) and 1/(2pi*25*0.5) (12.7ms)
        diodeThresholdV: 0.3,
        lpfCutoffHz: 60,
        lpfOrder: 4,
        agcEnabled: true,
      },
      superhet: {
        ...shBase,
        modulationType: 'am',
        carrierFreqHz: 400,
        carrierAmplitude: 2.0,
        amModIndex: 0.5,
        rfCenterFreqHz: 400,
        rfBandwidthHz: 180,
        ifTargetFreqHz: 100,
        ifCenterFreqHz: 100,
        ifBandwidthHz: 120,
        amDetectorType: 'coherent',
        useDiodeRcEnvelope: true,
        envelopeTauMs: 6.0,
        basebandLpfCutoffHz: 60,
      },
    },
  };
}

export function simulateAmEndToEnd(
  config: AmEndToEndConfig,
  options?: {
    rawMessageSamples?: ArrayLike<number> | null;
    isAudioSource?: boolean;
  }
): AmEndToEndResult {
  const tStart =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

  // Stage 1: AM Transmitter (Independent CT simulation grid fsInternal)
  const stage1Tx = runAmTransmitterStage(config.tx, config.tx.durationSec, {
    rawMessageSamples: options?.rawMessageSamples,
    isAudioSource: options?.isAudioSource,
  });

  // Branch A (Parallel Experiment): Sampling System samples Stage 1 TX s_tx(t)
  const stage2Sampling = runAmSamplingStage(stage1Tx, config.tx, config.sampling);

  // Branch B (Main Link Stage 3): Communication Channel receives Stage 1 TX s_tx(t) DIRECTLY
  const stage3Channel = runAmChannelStage(
    stage1Tx,
    config.channel,
    config.tx.carrierFrequencyHz
  );

  // Stage 4: Receiver System processes Stage 3 output strictly (never reads original message)
  const rxMeta = buildReceiverMetadataFromTx(stage1Tx, config.tx);
  let stage4Receiver: AmReceiverStageResult;
  let recoveredMessage: Float64Array;
  let rxMethodLabel = '';

  if (config.receiver.method === 'comparison') {
    const tEnv0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const envStage = runAmEnvelopeDetectorStage(stage3Channel, rxMeta, config.receiver.envelope);
    const tEnv1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const tSh0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const shStage = runAmSuperhetReceiverOnStage3(stage3Channel, rxMeta, config.receiver.superhet, {
      message: stage1Tx.message,
      transmitted: stage1Tx.transmitted,
      messageSpectrum: stage1Tx.spectra.message,
      txSpectrum: stage1Tx.spectra.transmitted,
    });
    const tSh1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const envPerf = computePerformanceComparison(stage1Tx.message, envStage.recoveredMessage, 0.05);
    const shPerf = computePerformanceComparison(
      stage1Tx.message,
      Float64Array.from(shStage.superhet.recoveredOutput),
      0.05
    );

    stage4Receiver = {
      method: 'comparison',
      envelope: envStage,
      superhet: shStage,
      envelopePerf: {
        ...envPerf,
        processingDurationMs: Math.max(0.1, tEnv1 - tEnv0),
      },
      superhetPerf: {
        ...shPerf,
        processingDurationMs: Math.max(0.1, tSh1 - tSh0),
      },
    };
    recoveredMessage = Float64Array.from(shStage.superhet.recoveredOutput);
    rxMethodLabel = 'Parallel Comparison: Envelope Detector vs. 9-Stage Superheterodyne';
  } else if (config.receiver.method === 'envelope') {
    const envStage = runAmEnvelopeDetectorStage(stage3Channel, rxMeta, config.receiver.envelope);
    stage4Receiver = envStage;
    recoveredMessage = envStage.recoveredMessage;
    rxMethodLabel = `Envelope Detector (R=${config.receiver.envelope.rOhms}Ω, C=${config.receiver.envelope.cMicroFarads}µF, Vγ=${config.receiver.envelope.diodeThresholdV.toFixed(2)}V)`;
  } else {
    const shStage = runAmSuperhetReceiverOnStage3(stage3Channel, rxMeta, config.receiver.superhet, {
      message: stage1Tx.message,
      transmitted: stage1Tx.transmitted,
      messageSpectrum: stage1Tx.spectra.message,
      txSpectrum: stage1Tx.spectra.transmitted,
    });
    stage4Receiver = shStage;
    recoveredMessage = Float64Array.from(shStage.superhet.recoveredOutput);
  }

  const N = stage1Tx.message.length;
  const errorWaveform = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    errorWaveform[i] = recoveredMessage[i] - stage1Tx.message[i];
  }

  const perf = computePerformanceComparison(
    stage1Tx.message,
    recoveredMessage,
    0.05
  );

  const txPow = stage1Tx.stats.transmitted.meanPowerW;
  const rxChPow = stage3Channel.stats.finalOutput.meanPowerW;
  const linkAttenDb =
    txPow > 1e-15 && stage3Channel.rawChannel.attenuatedSignalPowerW > 1e-15
      ? 10 * Math.log10(txPow / stage3Channel.rawChannel.attenuatedSignalPowerW)
      : 0;

  const tEnd =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

  const txMethodLabel =
    config.tx.method === 'square-law'
      ? 'Square-Law Modulator + RF BPF'
      : `Switching Modulator (D=${(config.tx.switchingDutyCycle * 100).toFixed(0)}%) + RF BPF`;

  return {
    stage1Tx,
    stage2Sampling,
    stage3Channel,
    stage4Receiver,
    recoveredMessage,
    errorWaveform,
    metrics: {
      originalMessagePowerW: stage1Tx.stats.message.meanPowerW,
      transmittedSignalPowerW: txPow,
      receivedChannelPowerW: rxChPow,
      recoveredMessagePowerW: computeSignalStats(recoveredMessage).meanPowerW,
      channelInputSnrDb: stage3Channel.rawChannel.inputSnrDb,
      channelOutputSnrDb: stage3Channel.rawChannel.outputSnrDb,
      channelNoisePowerW: stage3Channel.rawChannel.noisePowerW,
      linkAttenuationDb: linkAttenDb,
      rmseV: perf.rmse,
      mseV2: perf.mse,
      outputSnrDb: perf.outputSnrDb,
      correlation: perf.correlation,
      peakAbsErrorV: perf.peakError,
      processingDurationMs: Math.max(0.1, tEnd - tStart),
      effectiveModIndex: stage1Tx.effectiveModIndex,
      txMethodLabel,
      rxMethodLabel,
    },
  };
}

/**
 * Maps an AmEndToEndConfig into a SuperhetParams object for full-duration
 * audio/video pipeline processing (honoring narrowband phase, TX method depth,
 * and Envelope R*C/diode vs Superheterodyne receiver mode).
 */
export function buildSyncedSuperhetParamsForMedia(
  config: Pick<AmEndToEndConfig, 'tx' | 'channel' | 'receiver'>
): SuperhetParams {
  const sh = config.receiver.superhet;
  const D = config.tx.switchingDutyCycle;
  const effMu =
    config.tx.method === 'switching'
      ? config.tx.modulationIndex * (Math.sin(Math.PI * D) / (2 * Math.max(0.1, D)))
      : config.tx.modulationIndex;

  const isEnvelope = config.receiver.method === 'envelope';
  const tauMs = config.receiver.envelope.rOhms * config.receiver.envelope.cMicroFarads * 1e-3;

  return {
    ...sh,
    modulationType: 'am',
    carrierFreqHz: config.tx.carrierFrequencyHz,
    carrierAmplitude: config.tx.carrierAmplitude,
    amModIndex: Math.max(0.05, Math.min(2.0, effMu)),
    channelMode: config.channel.mode,
    channelGain: config.channel.gain,
    noiseEnabled: config.channel.noiseEnabled,
    channelSnrDb: config.channel.snrDb,
    awgnMode: config.channel.awgnMode,
    awgnPowerW: config.channel.awgnPowerW,
    thermalNoiseEnabled: config.channel.thermalNoiseEnabled,
    temperatureK: config.channel.temperatureK,
    noiseBandwidthHz: config.channel.noiseBandwidthHz,
    thermalLoadOhms: config.channel.thermalLoadOhms,
    thermalPreampGainDb: config.channel.thermalPreampGainDb,
    impulseNoiseEnabled: config.channel.impulseNoiseEnabled,
    impulseAmplitude: config.channel.impulseAmplitude,
    impulseRatePerSec: config.channel.impulseRatePerSec,
    impulseDurationMs: config.channel.impulseDurationMs,
    narrowbandInterfererEnabled: config.channel.narrowbandInterfererEnabled,
    narrowbandFreqHz: config.channel.narrowbandFreqHz,
    narrowbandAmplitude: config.channel.narrowbandAmplitude,
    narrowbandPhaseDeg: config.channel.narrowbandPhaseDeg,
    channelBandwidthEnabled: config.channel.bandwidthLimitEnabled ?? false,
    channelBandwidthHz: config.channel.bandwidthHz ?? 5000,
    channelPhaseDistortionDeg: config.channel.phaseDistortionDeg ?? 0,
    channelFreqSelectiveEnabled: config.channel.freqSelectiveEnabled ?? false,
    channelFreqSelectiveTiltDb: config.channel.freqSelectiveTiltDb ?? 0,
    channelFreqSelectiveNotchDepthDb: config.channel.freqSelectiveNotchDepthDb ?? 0,
    amDetectorType: isEnvelope
      ? 'envelope'
      : (sh.amDetectorType as SuperhetAmDetectorType),
    useDiodeRcEnvelope: isEnvelope ? true : sh.useDiodeRcEnvelope,
    envelopeTauMs: isEnvelope ? tauMs : sh.envelopeTauMs,
    basebandLpfCutoffHz: isEnvelope
      ? config.receiver.envelope.lpfCutoffHz
      : sh.basebandLpfCutoffHz,
    basebandLpfOrder: isEnvelope
      ? config.receiver.envelope.lpfOrder
      : sh.basebandLpfOrder,
    agcEnabled: isEnvelope
      ? config.receiver.envelope.agcEnabled
      : sh.agcEnabled,
    noiseSeed: config.channel.noiseSeed,
  };
}
