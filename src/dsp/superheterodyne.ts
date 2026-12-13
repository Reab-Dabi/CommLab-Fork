import { zeroPhaseLowPass4th } from './audioTx';
import { applyCommunicationChannel, type ChannelMode } from './channel';
import { fftInPlace, computeSpectrum, nextPowerOfTwo } from './fft';
import { computeHilbertTransform } from './hilbert';
import { computePerformanceComparison } from './performance';
import type { SpectrumResult } from './types';

export type SuperhetModulationType =
  | 'am'
  | 'dsb-sc'
  | 'ssb-usb'
  | 'ssb-lsb'
  | 'fm'
  | 'pm';

export type SuperhetInjectionMode = 'high-side' | 'low-side';
export type SuperhetFilterType = 'butterworth' | 'chebyshev' | 'ideal';
export type SuperhetAmDetectorType = 'envelope' | 'coherent';

export interface SuperhetParams {
  // Transmitter
  modulationType: SuperhetModulationType;
  carrierFreqHz: number; // f_RF
  carrierAmplitude: number; // A_c
  messageAmplitudeGain: number; // k_m
  amModIndex: number; // mu for AM
  fmDeviationHz: number; // Delta f for FM
  pmSensitivityRad: number; // k_p for PM
  txGain: number; // Linear TX output gain

  // Multi-signal RF environment (Part 6 experiments)
  adjacentInterfererEnabled: boolean;
  adjacentOffsetHz: number; // Offset from f_RF
  adjacentAmplitude: number;
  imageInterfererEnabled: boolean;
  imageAmplitude: number;

  // Communication Channel
  channelMode: ChannelMode;
  channelGain: number;
  noiseEnabled: boolean;
  channelSnrDb: number;
  awgnMode?: 'snr' | 'power';
  awgnPowerW?: number;
  thermalNoiseEnabled?: boolean;
  temperatureK?: number;
  noiseBandwidthHz?: number;
  thermalLoadOhms?: number;
  thermalPreampGainDb?: number;
  impulseNoiseEnabled?: boolean;
  impulseAmplitude?: number;
  impulseRatePerSec?: number;
  impulseDurationMs?: number;
  narrowbandInterfererEnabled?: boolean;
  narrowbandFreqHz?: number;
  narrowbandAmplitude?: number;
  narrowbandPhaseDeg?: number;
  channelBandwidthEnabled: boolean;
  channelBandwidthHz: number;
  channelPhaseDistortionDeg: number;
  channelFreqSelectiveEnabled: boolean;
  channelFreqSelectiveTiltDb: number;
  channelFreqSelectiveNotchDepthDb: number;

  // Stage 1: RF Preselector
  rfBypass: boolean;
  rfCenterFreqHz: number;
  rfBandwidthHz: number;
  rfFilterOrder: number;
  rfFilterType: SuperhetFilterType;
  rfPassGainDb?: number;

  // Stage 2: LNA
  lnaGainDb: number;
  lnaNoiseFigureDb: number;
  lnaCompressionEnabled: boolean;
  lnaP1dBV: number;

  // Stage 3: Local Oscillator
  injectionMode: SuperhetInjectionMode;
  ifTargetFreqHz: number; // Desired f_IF
  loAmplitude: number;
  loPhaseDeg: number;
  loFreqOffsetHz: number;
  loDriftHz: number;

  // Stage 4: Mixer
  mixerConversionGainDb: number;
  mixerNoiseFigureDb: number;

  // Stage 5: IF Filter
  ifCenterFreqHz: number;
  ifBandwidthHz: number;
  ifFilterOrder: number;
  ifFilterType: SuperhetFilterType;
  ifPassbandGainDb: number;

  // Stage 6: IF Amplifier
  ifAmpGainDb: number;
  ifAmpNoiseFigureDb: number;
  ifAmpCompressionEnabled: boolean;
  ifAmpP1dBV: number;
  agcEnabled: boolean;

  // Stage 7 & 8: Detector & Baseband LPF
  amDetectorType: SuperhetAmDetectorType;
  useDiodeRcEnvelope?: boolean;
  envelopeTauMs?: number;
  basebandLpfCutoffHz: number;
  basebandLpfOrder?: number;
  basebandLpfType?: SuperhetFilterType;

  // Stage 9: Audio Amplifier / Output Stage
  audioAmpGainDb?: number;

  noiseSeed?: number;
}

export function createDefaultSuperhetParams(isAudio = false): SuperhetParams {
  if (isAudio) {
    return {
      modulationType: 'am',
      carrierFreqHz: 12000,
      carrierAmplitude: 1.5,
      messageAmplitudeGain: 1.0,
      amModIndex: 0.75,
      fmDeviationHz: 1800,
      pmSensitivityRad: 1.5,
      txGain: 1.0,
      adjacentInterfererEnabled: false,
      adjacentOffsetHz: 3000,
      adjacentAmplitude: 1.2,
      imageInterfererEnabled: false,
      imageAmplitude: 1.0,
      channelMode: 'impaired',
      channelGain: 0.8,
      noiseEnabled: true,
      channelSnrDb: 24,
      channelBandwidthEnabled: false,
      channelBandwidthHz: 9000,
      channelPhaseDistortionDeg: 0,
      channelFreqSelectiveEnabled: false,
      channelFreqSelectiveTiltDb: 0,
      channelFreqSelectiveNotchDepthDb: 0,
      rfBypass: false,
      rfCenterFreqHz: 12000,
      rfBandwidthHz: 8000,
      rfFilterOrder: 4,
      rfFilterType: 'butterworth',
      lnaGainDb: 14,
      lnaNoiseFigureDb: 2.0,
      lnaCompressionEnabled: false,
      lnaP1dBV: 4.0,
      injectionMode: 'high-side',
      ifTargetFreqHz: 4000,
      loAmplitude: 1.0,
      loPhaseDeg: 0,
      loFreqOffsetHz: 0,
      loDriftHz: 0,
      mixerConversionGainDb: 0,
      mixerNoiseFigureDb: 6.0,
      ifCenterFreqHz: 4000,
      ifBandwidthHz: 6800,
      ifFilterOrder: 5,
      ifFilterType: 'butterworth',
      ifPassbandGainDb: 0,
      ifAmpGainDb: 12,
      ifAmpNoiseFigureDb: 4.0,
      ifAmpCompressionEnabled: false,
      ifAmpP1dBV: 8.0,
      agcEnabled: true,
      amDetectorType: 'coherent',
      basebandLpfCutoffHz: 3400,
      noiseSeed: 77,
    };
  }

  return {
    modulationType: 'am',
    carrierFreqHz: 180,
    carrierAmplitude: 1.5,
    messageAmplitudeGain: 1.0,
    amModIndex: 0.75,
    fmDeviationHz: 20,
    pmSensitivityRad: 1.5,
    txGain: 1.0,
    adjacentInterfererEnabled: false,
    adjacentOffsetHz: 35,
    adjacentAmplitude: 1.2,
    imageInterfererEnabled: false,
    imageAmplitude: 1.0,
    channelMode: 'impaired',
    channelGain: 0.8,
    noiseEnabled: true,
    channelSnrDb: 24,
    channelBandwidthEnabled: false,
    channelBandwidthHz: 160,
    channelPhaseDistortionDeg: 0,
    channelFreqSelectiveEnabled: false,
    channelFreqSelectiveTiltDb: 0,
    channelFreqSelectiveNotchDepthDb: 0,
    rfBypass: false,
    rfCenterFreqHz: 180,
    rfBandwidthHz: 60,
    rfFilterOrder: 4,
    rfFilterType: 'butterworth',
    lnaGainDb: 14,
    lnaNoiseFigureDb: 2.0,
    lnaCompressionEnabled: false,
    lnaP1dBV: 4.0,
    injectionMode: 'high-side',
    ifTargetFreqHz: 45,
    loAmplitude: 1.0,
    loPhaseDeg: 0,
    loFreqOffsetHz: 0,
    loDriftHz: 0,
    mixerConversionGainDb: 0,
    mixerNoiseFigureDb: 6.0,
    ifCenterFreqHz: 45,
    ifBandwidthHz: 40,
    ifFilterOrder: 5,
    ifFilterType: 'butterworth',
    ifPassbandGainDb: 0,
    ifAmpGainDb: 12,
    ifAmpNoiseFigureDb: 4.0,
    ifAmpCompressionEnabled: false,
    ifAmpP1dBV: 8.0,
    agcEnabled: true,
    amDetectorType: 'coherent',
    basebandLpfCutoffHz: 24,
    noiseSeed: 77,
  };
}

export interface SuperhetStageMetrics {
  // Frequency plan
  rfFreqHz: number;
  ifTargetFreqHz: number;
  loIdealFreqHz: number;
  loActualFreqHz: number;
  ifActualFreqHz: number;
  sumFreqHz: number;
  imageFreqHz: number;
  adjacentFreqHz: number;
  rfLowerCutoffHz: number;
  rfUpperCutoffHz: number;
  ifLowerCutoffHz: number;
  ifUpperCutoffHz: number;

  // Powers & Gains
  txPowerW: number;
  channelRxPowerW: number;
  channelNoisePowerW: number;
  channelAttenuationDb: number;
  channelSnrDb: number;
  rxInputPowerW: number;
  lnaInputPowerW: number;
  lnaOutputPowerW: number;
  ifAmpOutputPowerW: number;
  rxOutputPowerW: number;
  conversionGainDb: number;

  // Selectivity & Rejection
  rfImageRejectionDb: number;
  rfAdjacentRejectionDb: number;
  ifSumRejectionDb: number;
  ifAdjacentRejectionDb: number;

  // Friis Noise Figure & Sensitivity
  rfInsertionLossDb: number;
  cascadedNoiseFigureDb: number;
  cascadedNoiseFactor: number;
  thermalSensitivityDbm: number;
  simulatedSensitivityMv: number;

  // End-to-End Fidelity & Extended Channel / Stage 9 Metrics
  outputSnrDb: number;
  mse: number;
  rmse: number;
  peakError: number;
  correlation: number;
  detectorUsed: string;
  fsUsedHz: number;
  audioAmpGainDb?: number;
  channelInputSnrDb?: number;
  channelOutputSnrDb?: number;
  channelThermalTheoreticalW?: number;
  channelThermalDbm?: number;
  channelThermalPowerW?: number;
  channelAwgnPowerW?: number;
  channelImpulsePowerW?: number;
  channelInterferencePowerW?: number;
}

export interface SuperhetSimulationResult {
  t: number[];
  originalMessage: number[];
  transmittedSignal: number[];
  channelOutput: number[]; // Received signal at RX antenna (including interferers if enabled)
  channelOnlySignal: number[]; // Channel output before interferers
  channelNoise: number[];
  channelThermalNoise?: number[];
  channelAwgnNoise?: number[];
  channelImpulseNoise?: number[];
  channelNarrowbandNoise?: number[];
  rfPreselectorOut: number[];
  lnaOut: number[];
  loSignal: number[];
  mixerOut: number[];
  ifFilterOut: number[];
  ifAmpOut: number[];
  detectorOut: number[];
  lpfOut?: number[];
  recoveredOutput: number[];
  errorWaveform: number[];

  // Filter frequency responses
  rfResponseFreqsHz: number[];
  rfResponseMag: number[];
  ifResponseFreqsHz: number[];
  ifResponseMag: number[];
  channelFreqsHz: number[];
  channelResponseMag: number[];

  // Stage Spectra (all 9 stages covered)
  spectrumOrig: SpectrumResult;
  spectrumTx: SpectrumResult;
  spectrumChannelRx: SpectrumResult;
  spectrumRfOut: SpectrumResult;
  spectrumLnaOut?: SpectrumResult;
  spectrumLo: SpectrumResult;
  spectrumMixerOut: SpectrumResult;
  spectrumIfFiltered: SpectrumResult;
  spectrumIfAmpOut?: SpectrumResult;
  spectrumDetectorOut?: SpectrumResult;
  spectrumLpfOut?: SpectrumResult;
  spectrumRecovered: SpectrumResult;

  metrics: SuperhetStageMetrics;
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

function addGaussianNoise(
  signal: Float64Array,
  rmsNoise: number,
  seed: number
): Float64Array {
  const out = new Float64Array(signal.length);
  if (rmsNoise <= 1e-15) {
    out.set(signal);
    return out;
  }
  const rand = createDeterministicRng(seed);
  for (let i = 0; i < signal.length; i += 2) {
    const u1 = Math.max(1e-12, rand());
    const u2 = rand();
    const mag = rmsNoise * Math.sqrt(-2 * Math.log(u1));
    out[i] = signal[i] + mag * Math.cos(2 * Math.PI * u2);
    if (i + 1 < signal.length) {
      out[i + 1] = signal[i + 1] + mag * Math.sin(2 * Math.PI * u2);
    }
  }
  return out;
}

function evalBandpassMag(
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
    // Smooth raised edge within 5% of cutoff to prevent Gibbs explosion while acting nearly brick-wall
    if (ratio <= 0.98) return gainLinear;
    if (ratio >= 1.06) return gainLinear * 1e-4;
    const t = (ratio - 0.98) / 0.08;
    return gainLinear * (0.5 * (1 + Math.cos(Math.PI * t)));
  }

  if (type === 'chebyshev') {
    // Type-I Chebyshev approximation with 0.5 dB passband ripple (epsilon = 0.3493)
    const eps = 0.3493;
    let tn: number;
    if (ratio <= 1) {
      tn = Math.cos(n * Math.acos(ratio));
    } else {
      tn = Math.cosh(n * Math.acosh(ratio));
    }
    return gainLinear / Math.sqrt(1 + eps * eps * tn * tn);
  }

  // Butterworth magnitude response
  return gainLinear / Math.sqrt(1 + Math.pow(ratio, 2 * n));
}

function applyBandpassFilterFFT(
  input: Float64Array,
  fs: number,
  centerHz: number,
  bwHz: number,
  order: number,
  type: SuperhetFilterType,
  gainLinear = 1.0
): {
  output: Float64Array;
  responseFreqsHz: number[];
  responseMag: number[];
} {
  const N = input.length;
  const fftN = Math.max(128, nextPowerOfTwo(N));
  const halfN = fftN >> 1;
  const df = fs / fftN;

  const re = new Float64Array(fftN);
  const im = new Float64Array(fftN);
  for (let i = 0; i < N; i++) re[i] = input[i];

  fftInPlace(re, im, false);

  const mag0 = evalBandpassMag(0, centerHz, bwHz, order, type, gainLinear);
  re[0] *= mag0;
  im[0] *= mag0;

  const magNyq = evalBandpassMag(halfN * df, centerHz, bwHz, order, type, gainLinear);
  re[halfN] *= magNyq;
  im[halfN] *= magNyq;

  for (let k = 1; k < halfN; k++) {
    const mag = evalBandpassMag(k * df, centerHz, bwHz, order, type, gainLinear);
    re[k] *= mag;
    im[k] *= mag;
    const kNeg = fftN - k;
    re[kNeg] *= mag;
    im[kNeg] *= mag;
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
    responseMag.push(evalBandpassMag(fHz, centerHz, bwHz, order, type, gainLinear));
  }

  return { output, responseFreqsHz, responseMag };
}

function applySoftCompression(input: Float64Array, p1dBV: number): Float64Array {
  const sat = Math.max(0.2, p1dBV * 1.45);
  const out = new Float64Array(input.length);
  for (let i = 0; i < input.length; i++) {
    out[i] = sat * Math.tanh(input[i] / sat);
  }
  return out;
}

function signalPower(arr: ArrayLike<number>): number {
  const N = arr.length;
  if (N === 0) return 0;
  let s = 0;
  for (let i = 0; i < N; i++) s += arr[i] * arr[i];
  return s / N;
}

/**
 * Simulates the complete End-to-End Communication Chain:
 * Message Source -> Transmitter -> Communication Channel -> 9-Stage Superheterodyne Receiver -> Recovered Output
 */
export function simulateSuperheterodyneLink(
  tInput: number[],
  xInput: number[],
  params: SuperhetParams
): SuperhetSimulationResult {
  const M = Math.min(tInput.length, xInput.length);
  if (M < 8) {
    const emptySpec = computeSpectrum(new Float64Array(64), 100, 'hann', 64);
    const z = [0];
    return {
      t: z,
      originalMessage: z,
      transmittedSignal: z,
      channelOutput: z,
      channelOnlySignal: z,
      channelNoise: z,
      channelThermalNoise: z,
      channelAwgnNoise: z,
      channelImpulseNoise: z,
      channelNarrowbandNoise: z,
      rfPreselectorOut: z,
      lnaOut: z,
      loSignal: z,
      mixerOut: z,
      ifFilterOut: z,
      ifAmpOut: z,
      detectorOut: z,
      lpfOut: z,
      recoveredOutput: z,
      errorWaveform: z,
      rfResponseFreqsHz: [0, 50],
      rfResponseMag: [1, 1],
      ifResponseFreqsHz: [0, 50],
      ifResponseMag: [1, 1],
      channelFreqsHz: [0, 50],
      channelResponseMag: [1, 1],
      spectrumOrig: emptySpec,
      spectrumTx: emptySpec,
      spectrumChannelRx: emptySpec,
      spectrumRfOut: emptySpec,
      spectrumLnaOut: emptySpec,
      spectrumLo: emptySpec,
      spectrumMixerOut: emptySpec,
      spectrumIfFiltered: emptySpec,
      spectrumIfAmpOut: emptySpec,
      spectrumDetectorOut: emptySpec,
      spectrumLpfOut: emptySpec,
      spectrumRecovered: emptySpec,
      metrics: {
        rfFreqHz: params.carrierFreqHz,
        ifTargetFreqHz: params.ifTargetFreqHz,
        loIdealFreqHz: params.carrierFreqHz + params.ifTargetFreqHz,
        loActualFreqHz: params.carrierFreqHz + params.ifTargetFreqHz,
        ifActualFreqHz: params.ifTargetFreqHz,
        sumFreqHz: 2 * params.carrierFreqHz + params.ifTargetFreqHz,
        imageFreqHz: params.carrierFreqHz + 2 * params.ifTargetFreqHz,
        adjacentFreqHz: params.carrierFreqHz + params.adjacentOffsetHz,
        rfLowerCutoffHz: params.rfCenterFreqHz - params.rfBandwidthHz * 0.5,
        rfUpperCutoffHz: params.rfCenterFreqHz + params.rfBandwidthHz * 0.5,
        ifLowerCutoffHz: params.ifCenterFreqHz - params.ifBandwidthHz * 0.5,
        ifUpperCutoffHz: params.ifCenterFreqHz + params.ifBandwidthHz * 0.5,
        txPowerW: 0,
        channelRxPowerW: 0,
        channelNoisePowerW: 0,
        channelAttenuationDb: 0,
        channelSnrDb: Infinity,
        rxInputPowerW: 0,
        lnaInputPowerW: 0,
        lnaOutputPowerW: 0,
        ifAmpOutputPowerW: 0,
        rxOutputPowerW: 0,
        conversionGainDb: 0,
        rfImageRejectionDb: 0,
        rfAdjacentRejectionDb: 0,
        ifSumRejectionDb: 0,
        ifAdjacentRejectionDb: 0,
        rfInsertionLossDb: 0.5,
        cascadedNoiseFigureDb: 2.5,
        cascadedNoiseFactor: 1.78,
        thermalSensitivityDbm: -100,
        simulatedSensitivityMv: 1,
        outputSnrDb: 0,
        mse: 0,
        rmse: 0,
        peakError: 0,
        correlation: 1,
        detectorUsed: 'Coherent',
        fsUsedHz: 100,
      },
    };
  }

  const t0 = tInput[0];
  const span = Math.max(1e-4, tInput[M - 1] - t0);

  // Frequency Plan
  const rfFreqHz = Math.max(20, params.carrierFreqHz);
  const ifTargetFreqHz = Math.max(5, Math.min(rfFreqHz * 0.65, params.ifTargetFreqHz));
  const loIdealFreqHz =
    params.injectionMode === 'high-side'
      ? rfFreqHz + ifTargetFreqHz
      : Math.max(5, rfFreqHz - ifTargetFreqHz);
  const loActualFreqHz = Math.max(1, loIdealFreqHz + params.loFreqOffsetHz);
  const ifActualFreqHz = Math.abs(rfFreqHz - loActualFreqHz);
  const sumFreqHz = rfFreqHz + loActualFreqHz;
  const imageFreqHz =
    params.injectionMode === 'high-side'
      ? rfFreqHz + 2 * ifTargetFreqHz
      : Math.max(1, rfFreqHz - 2 * ifTargetFreqHz);
  const adjacentFreqHz = Math.max(1, rfFreqHz + params.adjacentOffsetHz);

  // Choose oversampled simulation grid above Nyquist for sumFreqHz & imageFreqHz
  const highestFreq = Math.max(
    sumFreqHz + 2 * params.basebandLpfCutoffHz,
    imageFreqHz + params.basebandLpfCutoffHz,
    adjacentFreqHz + params.basebandLpfCutoffHz
  );
  const minSamples = Math.ceil(span * Math.max(3.6 * highestFreq, 1200));
  const targetN = Math.min(16384, Math.max(M, minSamples));
  const fs = (targetN - 1) / span;

  const tGrid = new Array<number>(targetN);
  const message = new Float64Array(targetN);
  for (let i = 0; i < targetN; i++) {
    const pos = targetN > 1 ? (i / (targetN - 1)) * (M - 1) : 0;
    const i0 = Math.floor(pos);
    const i1 = Math.min(M - 1, i0 + 1);
    const frac = pos - i0;
    tGrid[i] = t0 + (pos / Math.max(1, M - 1)) * span;
    message[i] =
      (xInput[i0] * (1 - frac) + xInput[i1] * frac) * params.messageAmplitudeGain;
  }

  let meanMsg = 0;
  for (let i = 0; i < targetN; i++) meanMsg += message[i];
  meanMsg /= targetN;

  let maxDev = 0;
  for (let i = 0; i < targetN; i++) {
    const d = Math.abs(message[i] - (params.modulationType === 'am' ? meanMsg : 0));
    if (d > maxDev) maxDev = d;
  }
  const normScale = maxDev > 1e-6 ? maxDev : 1;

  // ==========================================================
  // STAGE B: TRANSMITTER
  // ==========================================================
  const Ac = Math.max(0.1, params.carrierAmplitude);
  const txGain = Math.max(0.05, params.txGain);
  const tx = new Float64Array(targetN);

  if (params.modulationType === 'am') {
    const mu = Math.max(0.05, Math.min(1.5, params.amModIndex));
    for (let i = 0; i < targetN; i++) {
      const mNorm = (message[i] - meanMsg) / normScale;
      tx[i] =
        txGain *
        Ac *
        (1 + mu * mNorm) *
        Math.cos(2 * Math.PI * rfFreqHz * (tGrid[i] - t0));
    }
  } else if (params.modulationType === 'dsb-sc') {
    for (let i = 0; i < targetN; i++) {
      tx[i] =
        txGain *
        Ac *
        message[i] *
        Math.cos(2 * Math.PI * rfFreqHz * (tGrid[i] - t0));
    }
  } else if (params.modulationType === 'ssb-usb' || params.modulationType === 'ssb-lsb') {
    const hilb = computeHilbertTransform(message);
    const sign = params.modulationType === 'ssb-usb' ? -1 : 1;
    for (let i = 0; i < targetN; i++) {
      const th = 2 * Math.PI * rfFreqHz * (tGrid[i] - t0);
      tx[i] =
        txGain *
        0.5 *
        Ac *
        (message[i] * Math.cos(th) + sign * hilb[i] * Math.sin(th));
    }
  } else if (params.modulationType === 'fm') {
    const kf = Math.max(0.5, params.fmDeviationHz) / normScale;
    let phaseAcc = 0;
    const dt = 1 / fs;
    for (let i = 0; i < targetN; i++) {
      if (i > 0) {
        phaseAcc += 2 * Math.PI * kf * 0.5 * (message[i - 1] + message[i]) * dt;
      }
      const th = 2 * Math.PI * rfFreqHz * (tGrid[i] - t0) + phaseAcc;
      tx[i] = txGain * Ac * Math.cos(th);
    }
  } else {
    // PM
    const kp = Math.max(0.1, params.pmSensitivityRad) / normScale;
    for (let i = 0; i < targetN; i++) {
      const th = 2 * Math.PI * rfFreqHz * (tGrid[i] - t0) + kp * message[i];
      tx[i] = txGain * Ac * Math.cos(th);
    }
  }

  // ==========================================================
  // STAGE C: COMMUNICATION CHANNEL
  // ==========================================================
  const ch = applyCommunicationChannel(tx, {
    mode: params.channelMode,
    gain: params.channelGain,
    noiseEnabled: params.noiseEnabled,
    snrDb: params.channelSnrDb,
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
    narrowbandPhaseDeg: params.narrowbandPhaseDeg,
    noiseSeed: params.noiseSeed ?? 77,
    fs,
    isBaseband: false,
    centerFreqHz: rfFreqHz,
    bandwidthLimitEnabled: params.channelBandwidthEnabled,
    bandwidthHz: params.channelBandwidthHz,
    phaseDistortionDeg: params.channelPhaseDistortionDeg,
    freqSelectiveEnabled: params.channelFreqSelectiveEnabled,
    freqSelectiveTiltDb: params.channelFreqSelectiveTiltDb,
    freqSelectiveNotchDepthDb: params.channelFreqSelectiveNotchDepthDb,
  });

  // Add optional adjacent-channel and image-frequency RF interferers arriving at RX antenna
  const rxAntenna = new Float64Array(ch.received);
  if (params.adjacentInterfererEnabled || params.imageInterfererEnabled) {
    const adjToneFreq = Math.max(1, Math.min(10, params.basebandLpfCutoffHz * 0.3));
    const imgToneFreq = Math.max(1, Math.min(12, params.basebandLpfCutoffHz * 0.45));
    for (let i = 0; i < targetN; i++) {
      const dtLoc = tGrid[i] - t0;
      if (params.adjacentInterfererEnabled) {
        const modEnv = 1 + 0.6 * Math.cos(2 * Math.PI * adjToneFreq * dtLoc);
        rxAntenna[i] +=
          params.adjacentAmplitude *
          modEnv *
          Math.cos(2 * Math.PI * adjacentFreqHz * dtLoc);
      }
      if (params.imageInterfererEnabled) {
        const imgEnv = 1 + 0.7 * Math.sin(2 * Math.PI * imgToneFreq * dtLoc);
        rxAntenna[i] +=
          params.imageAmplitude *
          imgEnv *
          Math.cos(2 * Math.PI * imageFreqHz * dtLoc);
      }
    }
  }

  // ==========================================================
  // STAGE D: 9-STAGE SUPERHETERODYNE RECEIVER
  // ==========================================================

  // 1. RF Preselector (Bandpass Filter + Adjustable Gain)
  const rfPassGainDb = params.rfPassGainDb ?? (params.rfBypass ? -0.1 : -0.8);
  const rfInsertionLossDb = Math.max(0.05, -rfPassGainDb);
  const rfPassGain = Math.pow(10, rfPassGainDb / 20);
  const rfFilterRes = params.rfBypass
    ? {
        output: Float64Array.from(rxAntenna, (v) => v * rfPassGain),
        responseFreqsHz: [0, rfFreqHz, fs * 0.5],
        responseMag: [rfPassGain, rfPassGain, rfPassGain],
      }
    : applyBandpassFilterFFT(
        rxAntenna,
        fs,
        params.rfCenterFreqHz,
        params.rfBandwidthHz,
        params.rfFilterOrder,
        params.rfFilterType,
        rfPassGain
      );
  const rfPreselectorOut = rfFilterRes.output;

  const rfImageGain = params.rfBypass
    ? rfPassGain
    : evalBandpassMag(
        imageFreqHz,
        params.rfCenterFreqHz,
        params.rfBandwidthHz,
        params.rfFilterOrder,
        params.rfFilterType,
        rfPassGain
      );
  const rfDesiredGain = params.rfBypass
    ? rfPassGain
    : evalBandpassMag(
        rfFreqHz,
        params.rfCenterFreqHz,
        params.rfBandwidthHz,
        params.rfFilterOrder,
        params.rfFilterType,
        rfPassGain
      );
  const rfAdjGain = params.rfBypass
    ? rfPassGain
    : evalBandpassMag(
        adjacentFreqHz,
        params.rfCenterFreqHz,
        params.rfBandwidthHz,
        params.rfFilterOrder,
        params.rfFilterType,
        rfPassGain
      );
  const rfImageRejectionDb =
    20 * Math.log10(Math.max(1e-6, rfDesiredGain) / Math.max(1e-6, rfImageGain));
  const rfAdjacentRejectionDb =
    20 * Math.log10(Math.max(1e-6, rfDesiredGain) / Math.max(1e-6, rfAdjGain));

  // 2. Low-Noise Amplifier (LNA)
  const lnaGainLin = Math.pow(10, params.lnaGainDb / 20);
  const lnaInputPowerW = signalPower(rfPreselectorOut);
  const lnaFactor = Math.pow(10, Math.max(0, params.lnaNoiseFigureDb) / 10);
  // Excess LNA noise scaled relative to front-end floor
  const refNoiseFloor = Math.max(ch.noisePowerW, lnaInputPowerW * 1e-4, 1e-7);
  const lnaExcessNoiseRms = Math.sqrt(Math.max(0, lnaFactor - 1) * refNoiseFloor);
  let lnaOut = addGaussianNoise(rfPreselectorOut, lnaExcessNoiseRms, (params.noiseSeed ?? 77) + 101);
  for (let i = 0; i < targetN; i++) lnaOut[i] *= lnaGainLin;
  if (params.lnaCompressionEnabled) {
    lnaOut = applySoftCompression(lnaOut, params.lnaP1dBV);
  }
  const lnaOutputPowerW = signalPower(lnaOut);

  // 3. Local Oscillator (LO)
  const loSignal = new Float64Array(targetN);
  const loAmp = Math.max(0.1, params.loAmplitude);
  const loPhaseRad = (params.loPhaseDeg * Math.PI) / 180;
  for (let i = 0; i < targetN; i++) {
    const dtLoc = tGrid[i] - t0;
    // Instantaneous LO frequency with optional linear drift across window
    const instPhase =
      2 * Math.PI * (loActualFreqHz * dtLoc + 0.5 * params.loDriftHz * (dtLoc * dtLoc / span)) +
      loPhaseRad;
    loSignal[i] = loAmp * Math.cos(instPhase);
  }

  // 4. Mixer (Real Multiplication v_mix = K_mix * v_LNA * v_LO)
  const mixerGainLin = Math.pow(10, params.mixerConversionGainDb / 20);
  const mixerScale = (2 / loAmp) * mixerGainLin; // Normalized so 0 dB conversion gain preserves RF envelope at IF
  const mixerOut = new Float64Array(targetN);
  for (let i = 0; i < targetN; i++) {
    mixerOut[i] = mixerScale * lnaOut[i] * loSignal[i];
  }

  // 5. Intermediate Frequency (IF) Filter
  const ifPassGainLin = Math.pow(10, params.ifPassbandGainDb / 20);
  const ifFilterRes = applyBandpassFilterFFT(
    mixerOut,
    fs,
    params.ifCenterFreqHz,
    params.ifBandwidthHz,
    params.ifFilterOrder,
    params.ifFilterType,
    ifPassGainLin
  );
  const ifFilterOut = ifFilterRes.output;

  const ifDesGain = evalBandpassMag(
    ifTargetFreqHz,
    params.ifCenterFreqHz,
    params.ifBandwidthHz,
    params.ifFilterOrder,
    params.ifFilterType,
    ifPassGainLin
  );
  const ifSumGain = evalBandpassMag(
    sumFreqHz,
    params.ifCenterFreqHz,
    params.ifBandwidthHz,
    params.ifFilterOrder,
    params.ifFilterType,
    ifPassGainLin
  );
  const ifAdjMappedHz = Math.abs(adjacentFreqHz - loActualFreqHz);
  const ifAdjGain = evalBandpassMag(
    ifAdjMappedHz,
    params.ifCenterFreqHz,
    params.ifBandwidthHz,
    params.ifFilterOrder,
    params.ifFilterType,
    ifPassGainLin
  );
  const ifSumRejectionDb =
    20 * Math.log10(Math.max(1e-6, ifDesGain) / Math.max(1e-6, ifSumGain));
  const ifAdjacentRejectionDb =
    20 * Math.log10(Math.max(1e-6, ifDesGain) / Math.max(1e-6, ifAdjGain));

  // 6. IF Amplifier (Gain + IF Noise + optional compression + AGC normalization)
  const ifAmpGainLin = Math.pow(10, params.ifAmpGainDb / 20);
  const ifAmpFactor = Math.pow(10, Math.max(0, params.ifAmpNoiseFigureDb) / 10);
  const ifNoiseRms = Math.sqrt(
    Math.max(0, ifAmpFactor - 1) * refNoiseFloor * lnaGainLin * lnaGainLin * 0.25
  );
  let ifAmpOut = addGaussianNoise(ifFilterOut, ifNoiseRms, (params.noiseSeed ?? 77) + 202);
  for (let i = 0; i < targetN; i++) ifAmpOut[i] *= ifAmpGainLin;
  if (params.ifAmpCompressionEnabled) {
    ifAmpOut = applySoftCompression(ifAmpOut, params.ifAmpP1dBV);
  }
  const ifAmpOutputPowerW = signalPower(ifAmpOut);

  // Total nominal front-end voltage gain (RF * LNA * Mixer * IF Filter * IF Amp)
  const totalNominalRxGain =
    rfPassGain * lnaGainLin * mixerGainLin * ifPassGainLin * ifAmpGainLin;
  const chGainEff = ch.effectiveGain;
  const agcFactor = params.agcEnabled
    ? 1 / Math.max(1e-4, chGainEff * txGain * totalNominalRxGain)
    : 1 / Math.max(1e-4, totalNominalRxGain);

  // 7 & 8. Detector & Baseband LPF (with configurable LPF order/type + Diode-RC AM Envelope Detector option)
  const safeLpfHz = Math.min(0.42 * fs, Math.max(1, params.basebandLpfCutoffHz));
  const ifDetCutoff = Math.min(ifTargetFreqHz * 0.72, safeLpfHz);
  const lpfOrder = Math.max(1, Math.min(10, Math.round(params.basebandLpfOrder ?? 4)));
  const lpfType: SuperhetFilterType = params.basebandLpfType ?? 'butterworth';
  const runStage8Lpf = (inp: Float64Array, cutoffHz: number): Float64Array => {
    if (lpfOrder === 4 && lpfType === 'butterworth') {
      return zeroPhaseLowPass4th(inp, fs, cutoffHz);
    }
    return applyBandpassFilterFFT(inp, fs, 0, 2 * cutoffHz, lpfOrder, lpfType, 1.0).output;
  };

  const detectorOut = new Float64Array(targetN);
  let lpfOut: Float64Array = new Float64Array(targetN);
  let detectorUsed = '';

  const loPhaseEffectRad =
    params.injectionMode === 'high-side' ? loPhaseRad : -loPhaseRad;

  if (params.modulationType === 'am') {
    if (params.amDetectorType === 'envelope') {
      if (params.useDiodeRcEnvelope) {
        const tauMs =
          params.envelopeTauMs ??
          1000 / Math.sqrt(Math.max(10, ifTargetFreqHz * Math.max(1, params.basebandLpfCutoffHz * 0.4)));
        const tauSec = Math.max(2e-4, tauMs / 1000);
        const decay = Math.exp(-(1 / fs) / tauSec);
        detectorUsed = `Diode-RC Envelope Detector (τ = ${tauMs.toFixed(1)} ms) + Baseband LPF`;
        const scaledIf = new Float64Array(targetN);
        for (let i = 0; i < targetN; i++) scaledIf[i] = ifAmpOut[i] * agcFactor;
        const vCap = new Float64Array(targetN);
        vCap[0] = Math.max(0, scaledIf[0]);
        for (let i = 1; i < targetN; i++) {
          const vRect = Math.max(0, scaledIf[i]);
          vCap[i] = vRect >= vCap[i - 1] ? vRect : vCap[i - 1] * decay;
        }
        for (let i = 0; i < targetN; i++) detectorOut[i] = vCap[i];
        const lp = runStage8Lpf(detectorOut, ifDetCutoff);
        let lpMean = 0;
        for (let i = 0; i < targetN; i++) lpMean += lp[i];
        lpMean /= targetN;
        const mu = Math.max(0.05, Math.min(1.5, params.amModIndex));
        for (let i = 0; i < targetN; i++) {
          lpfOut[i] = meanMsg + ((lp[i] - lpMean) / Math.max(0.05, Ac * mu)) * normScale;
        }
      } else {
        detectorUsed = 'Envelope Detector (Analytic |z_IF(t)| + Baseband LPF)';
        const hilbIf = computeHilbertTransform(ifAmpOut);
        for (let i = 0; i < targetN; i++) {
          detectorOut[i] = Math.hypot(ifAmpOut[i], hilbIf[i]) * agcFactor;
        }
        const lpf = runStage8Lpf(detectorOut, ifDetCutoff);
        const mu = Math.max(0.05, Math.min(1.5, params.amModIndex));
        for (let i = 0; i < targetN; i++) {
          const mNormRec = lpf[i] / Ac - 1;
          lpfOut[i] = meanMsg + (mNormRec / mu) * normScale;
        }
      }
    } else {
      detectorUsed = 'Coherent IF Product Detector (f_IF Reference + LPF)';
      for (let i = 0; i < targetN; i++) {
        const thIf = 2 * Math.PI * ifTargetFreqHz * (tGrid[i] - t0) + loPhaseEffectRad;
        detectorOut[i] = ifAmpOut[i] * 2 * Math.cos(thIf) * agcFactor;
      }
      const lpf = runStage8Lpf(detectorOut, ifDetCutoff);
      const mu = Math.max(0.05, Math.min(1.5, params.amModIndex));
      for (let i = 0; i < targetN; i++) {
        const mNormRec = lpf[i] / Ac - 1;
        lpfOut[i] = meanMsg + (mNormRec / mu) * normScale;
      }
    }
  } else if (params.modulationType === 'dsb-sc') {
    detectorUsed = 'Coherent IF Product Detector (DSB-SC @ f_IF + LPF)';
    for (let i = 0; i < targetN; i++) {
      const thIf = 2 * Math.PI * ifTargetFreqHz * (tGrid[i] - t0) + loPhaseEffectRad;
      detectorOut[i] = (ifAmpOut[i] * 2 * Math.cos(thIf) * agcFactor) / Ac;
    }
    lpfOut = runStage8Lpf(detectorOut, ifDetCutoff);
  } else if (
    params.modulationType === 'ssb-usb' ||
    params.modulationType === 'ssb-lsb'
  ) {
    detectorUsed = `Coherent IF Product Detector (${params.modulationType.toUpperCase()} @ f_IF + LPF)`;
    for (let i = 0; i < targetN; i++) {
      const thIf = 2 * Math.PI * ifTargetFreqHz * (tGrid[i] - t0) + loPhaseEffectRad;
      detectorOut[i] = (2 * ifAmpOut[i] * 2 * Math.cos(thIf) * agcFactor) / Ac;
    }
    lpfOut = runStage8Lpf(detectorOut, ifDetCutoff);
  } else if (params.modulationType === 'fm') {
    detectorUsed = 'IF Analytic Quadrature Frequency Discriminator + LPF';
    const hilbIf = computeHilbertTransform(ifAmpOut);
    const phase = new Float64Array(targetN);
    for (let i = 0; i < targetN; i++) {
      phase[i] = Math.atan2(hilbIf[i], ifAmpOut[i]);
    }
    for (let i = 1; i < targetN; i++) {
      let d = phase[i] - phase[i - 1];
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      phase[i] = phase[i - 1] + d;
    }
    const kf = Math.max(0.5, params.fmDeviationHz) / normScale;
    const signFlip = params.injectionMode === 'high-side' ? -1 : 1;
    const dt = 1 / fs;
    for (let i = 0; i < targetN; i++) {
      const dPhiDt =
        i === 0
          ? (phase[1] - phase[0]) / dt
          : i === targetN - 1
            ? (phase[i] - phase[i - 1]) / dt
            : (phase[i + 1] - phase[i - 1]) / (2 * dt);
      const instFreqHz = dPhiDt / (2 * Math.PI);
      detectorOut[i] = (signFlip * (instFreqHz - ifTargetFreqHz)) / kf;
    }
    lpfOut = runStage8Lpf(detectorOut, safeLpfHz);
  } else {
    // PM
    detectorUsed = 'IF Analytic Phase Detector + LPF';
    const hilbIf = computeHilbertTransform(ifAmpOut);
    const phase = new Float64Array(targetN);
    for (let i = 0; i < targetN; i++) {
      phase[i] = Math.atan2(hilbIf[i], ifAmpOut[i]);
    }
    for (let i = 1; i < targetN; i++) {
      let d = phase[i] - phase[i - 1];
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      phase[i] = phase[i - 1] + d;
    }
    const kp = Math.max(0.1, params.pmSensitivityRad) / normScale;
    const signFlip = params.injectionMode === 'high-side' ? -1 : 1;
    const residual = new Float64Array(targetN);
    for (let i = 0; i < targetN; i++) {
      residual[i] = signFlip * (phase[i] - 2 * Math.PI * ifTargetFreqHz * (tGrid[i] - t0));
    }
    let meanRes = 0;
    for (let i = 0; i < targetN; i++) meanRes += residual[i];
    meanRes /= targetN;
    for (let i = 0; i < targetN; i++) {
      detectorOut[i] = (residual[i] - meanRes) / kp + meanMsg;
    }
    lpfOut = runStage8Lpf(detectorOut, safeLpfHz);
  }

  // ==========================================================
  // STAGE 9: AUDIO AMPLIFIER / OUTPUT STAGE & METRICS
  // ==========================================================
  const audioAmpGainDb = params.audioAmpGainDb ?? 0;
  const audioAmpGainLin = Math.pow(10, audioAmpGainDb / 20);
  const recoveredRaw = new Float64Array(targetN);
  for (let i = 0; i < targetN; i++) {
    recoveredRaw[i] = lpfOut[i] * audioAmpGainLin;
  }

  const txPowerW = ch.transmittedPowerW;
  const rxInputPowerW = signalPower(rxAntenna);
  const rxOutputPowerW = signalPower(recoveredRaw);
  const channelAttenuationDb =
    txPowerW > 1e-15 && ch.attenuatedSignalPowerW > 1e-15
      ? 10 * Math.log10(txPowerW / ch.attenuatedSignalPowerW)
      : 0;

  const conversionGainDb =
    rxInputPowerW > 1e-15 && ifAmpOutputPowerW > 1e-15
      ? 10 * Math.log10(ifAmpOutputPowerW / rxInputPowerW)
      : params.lnaGainDb +
        params.mixerConversionGainDb +
        params.ifPassbandGainDb +
        params.ifAmpGainDb -
        rfInsertionLossDb;

  const g1 = Math.pow(10, -rfInsertionLossDb / 10);
  const f1 = 1 / g1;
  const g2 = Math.pow(10, params.lnaGainDb / 10);
  const f2 = Math.pow(10, Math.max(0, params.lnaNoiseFigureDb) / 10);
  const g3 = Math.pow(10, params.mixerConversionGainDb / 10);
  const f3 = Math.pow(10, Math.max(0, params.mixerNoiseFigureDb) / 10);
  const f4 = Math.pow(10, Math.max(0, params.ifAmpNoiseFigureDb) / 10);

  const cascadedNoiseFactor =
    f1 + (f2 - 1) / g1 + (f3 - 1) / (g1 * g2) + (f4 - 1) / (g1 * g2 * g3);
  const cascadedNoiseFigureDb = 10 * Math.log10(Math.max(1, cascadedNoiseFactor));

  const thermalSensitivityDbm =
    -174 +
    10 * Math.log10(Math.max(1, params.ifBandwidthHz)) +
    cascadedNoiseFigureDb +
    10;
  const simNoiseScale = Math.sqrt(Math.max(1e-12, cascadedNoiseFactor * refNoiseFloor));
  const simulatedSensitivityMv = simNoiseScale * Math.sqrt(10) * 1000;

  const skipFrac = params.channelMode === 'ideal' && !params.adjacentInterfererEnabled && !params.imageInterfererEnabled ? 0.02 : 0.04;
  const perf = computePerformanceComparison(message, recoveredRaw, skipFrac);

  const decOrig = new Array<number>(M);
  const decTx = new Array<number>(M);
  const decChRx = new Array<number>(M);
  const decChOnly = new Array<number>(M);
  const decNoise = new Array<number>(M);
  const decThermNoise = new Array<number>(M);
  const decAwgnNoise = new Array<number>(M);
  const decImpNoise = new Array<number>(M);
  const decNbNoise = new Array<number>(M);
  const decRfOut = new Array<number>(M);
  const decLnaOut = new Array<number>(M);
  const decLo = new Array<number>(M);
  const decMixerOut = new Array<number>(M);
  const decIfFilt = new Array<number>(M);
  const decIfAmp = new Array<number>(M);
  const decDetOut = new Array<number>(M);
  const decLpfOut = new Array<number>(M);
  const decRec = new Array<number>(M);
  const decErr = new Array<number>(M);

  for (let i = 0; i < M; i++) {
    const srcIdx = M > 1 ? Math.round((i / (M - 1)) * (targetN - 1)) : 0;
    decOrig[i] = message[srcIdx];
    decTx[i] = tx[srcIdx];
    decChRx[i] = rxAntenna[srcIdx];
    decChOnly[i] = ch.received[srcIdx];
    decNoise[i] = ch.noise[srcIdx];
    decThermNoise[i] = ch.thermalNoise[srcIdx];
    decAwgnNoise[i] = ch.awgnNoise[srcIdx];
    decImpNoise[i] = ch.impulseNoise[srcIdx];
    decNbNoise[i] = ch.narrowbandInterference[srcIdx];
    decRfOut[i] = rfPreselectorOut[srcIdx];
    decLnaOut[i] = lnaOut[srcIdx];
    decLo[i] = loSignal[srcIdx];
    decMixerOut[i] = mixerOut[srcIdx];
    decIfFilt[i] = ifFilterOut[srcIdx];
    decIfAmp[i] = ifAmpOut[srcIdx];
    decDetOut[i] = detectorOut[srcIdx];
    decLpfOut[i] = lpfOut[srcIdx];
    decRec[i] = recoveredRaw[srcIdx];
    decErr[i] = recoveredRaw[srcIdx] - message[srcIdx];
  }

  // Stage Spectra (complete coverage for Stages 1-9)
  const minFft = Math.min(8192, Math.max(1024, nextPowerOfTwo(targetN)));
  const spectrumOrig = computeSpectrum(message, fs, 'hann', minFft);
  const spectrumTx = computeSpectrum(tx, fs, 'hann', minFft);
  const spectrumChannelRx = computeSpectrum(rxAntenna, fs, 'hann', minFft);
  const spectrumRfOut = computeSpectrum(rfPreselectorOut, fs, 'hann', minFft);
  const spectrumLnaOut = computeSpectrum(lnaOut, fs, 'hann', minFft);
  const spectrumLo = computeSpectrum(loSignal, fs, 'hann', minFft);
  const spectrumMixerOut = computeSpectrum(mixerOut, fs, 'hann', minFft);
  const spectrumIfFiltered = computeSpectrum(ifFilterOut, fs, 'hann', minFft);
  const spectrumIfAmpOut = computeSpectrum(ifAmpOut, fs, 'hann', minFft);
  const spectrumDetectorOut = computeSpectrum(detectorOut, fs, 'hann', minFft);
  const spectrumLpfOut = computeSpectrum(lpfOut, fs, 'hann', minFft);
  const spectrumRecovered = computeSpectrum(recoveredRaw, fs, 'hann', minFft);

  return {
    t: tInput.slice(0, M),
    originalMessage: decOrig,
    transmittedSignal: decTx,
    channelOutput: decChRx,
    channelOnlySignal: decChOnly,
    channelNoise: decNoise,
    channelThermalNoise: decThermNoise,
    channelAwgnNoise: decAwgnNoise,
    channelImpulseNoise: decImpNoise,
    channelNarrowbandNoise: decNbNoise,
    rfPreselectorOut: decRfOut,
    lnaOut: decLnaOut,
    loSignal: decLo,
    mixerOut: decMixerOut,
    ifFilterOut: decIfFilt,
    ifAmpOut: decIfAmp,
    detectorOut: decDetOut,
    lpfOut: decLpfOut,
    recoveredOutput: decRec,
    errorWaveform: decErr,
    rfResponseFreqsHz: rfFilterRes.responseFreqsHz,
    rfResponseMag: rfFilterRes.responseMag,
    ifResponseFreqsHz: ifFilterRes.responseFreqsHz,
    ifResponseMag: ifFilterRes.responseMag,
    channelFreqsHz: Array.from(ch.responseFreqsHz),
    channelResponseMag: Array.from(ch.responseMag),
    spectrumOrig,
    spectrumTx,
    spectrumChannelRx,
    spectrumRfOut,
    spectrumLnaOut,
    spectrumLo,
    spectrumMixerOut,
    spectrumIfFiltered,
    spectrumIfAmpOut,
    spectrumDetectorOut,
    spectrumLpfOut,
    spectrumRecovered,
    metrics: {
      rfFreqHz,
      ifTargetFreqHz,
      loIdealFreqHz,
      loActualFreqHz,
      ifActualFreqHz,
      sumFreqHz,
      imageFreqHz,
      adjacentFreqHz,
      rfLowerCutoffHz: Math.max(0, params.rfCenterFreqHz - params.rfBandwidthHz * 0.5),
      rfUpperCutoffHz: params.rfCenterFreqHz + params.rfBandwidthHz * 0.5,
      ifLowerCutoffHz: Math.max(0, params.ifCenterFreqHz - params.ifBandwidthHz * 0.5),
      ifUpperCutoffHz: params.ifCenterFreqHz + params.ifBandwidthHz * 0.5,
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
}
