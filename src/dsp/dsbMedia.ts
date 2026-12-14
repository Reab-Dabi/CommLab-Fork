import { computeSpectrum } from './fft';
import type {
  AudioChannelChoice,
  ExtractedVideoFrameData,
  ExtractedVideoMetadata,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from './mediaInputs';
import { computePerformanceComparison } from './performance';
import type {
  FullAudioSuperhetResult,
  FullVideoSuperhetResult,
  SuperhetVideoFrameResult,
} from './superhetMedia';
import type { SpectrumResult } from './types';
import { createWavBlobFromMono, createWavBlobFromStereo } from './webAudio';
import type {
  DsbChannelConfig,
  DsbCoherentReceiverConfig,
  DsbCostasLoopConfig,
  DsbTransmitterConfig,
} from './dsbEndToEnd';

interface BiquadCoeff {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function designBiquad(fs: number, cutoffHz: number, q = Math.SQRT1_2): BiquadCoeff {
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

function runBiquadPass(data: Float64Array, coeff: BiquadCoeff) {
  let x1 = data[0] ?? 0;
  let x2 = x1;
  let y1 = x1;
  let y2 = x1;
  const { b0, b1, b2, a1, a2 } = coeff;
  for (let i = 0; i < data.length; i++) {
    const x0 = data[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    data[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
}

function applyZeroPhaseButterworth4th(
  input: Float64Array,
  fs: number,
  cutoffHz: number
): Float64Array {
  if (input.length < 4) return new Float64Array(input);
  const c1 = designBiquad(fs, cutoffHz, 0.5411961);
  const c2 = designBiquad(fs, cutoffHz, 1.306563);
  const buf = new Float64Array(input);
  runBiquadPass(buf, c1);
  runBiquadPass(buf, c2);
  buf.reverse();
  runBiquadPass(buf, c1);
  runBiquadPass(buf, c2);
  buf.reverse();
  return buf;
}

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function computeFrameSSIM(
  origRgba: Uint8ClampedArray,
  recRgba: Uint8ClampedArray,
  width: number,
  height: number
): number {
  const N = width * height;
  if (N === 0) return 0;
  let meanX = 0;
  let meanY = 0;
  const x = new Float64Array(N);
  const y = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const idx = i * 4;
    const lx = 0.299 * origRgba[idx] + 0.587 * origRgba[idx + 1] + 0.114 * origRgba[idx + 2];
    const ly = 0.299 * recRgba[idx] + 0.587 * recRgba[idx + 1] + 0.114 * recRgba[idx + 2];
    x[i] = lx;
    y[i] = ly;
    meanX += lx;
    meanY += ly;
  }
  meanX /= N;
  meanY /= N;
  let varX = 0;
  let varY = 0;
  let cov = 0;
  for (let i = 0; i < N; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    varX += dx * dx;
    varY += dy * dy;
    cov += dx * dy;
  }
  varX /= N;
  varY /= N;
  cov /= N;
  const c1 = 6.5025;
  const c2 = 58.5225;
  const num = (2 * meanX * meanY + c1) * (2 * cov + c2);
  const den = (meanX * meanX + meanY * meanY + c1) * (varX + varY + c2);
  return den > 0 ? Math.max(0, Math.min(1, num / den)) : 0;
}

export interface DsbMediaParams {
  tx: DsbTransmitterConfig;
  channel: DsbChannelConfig;
  coherent: DsbCoherentReceiverConfig;
  costas: DsbCostasLoopConfig;
}

export interface FullAudioDsbMetrics {
  originalDurationSec: number;
  recoveredDurationSec: number;
  originalSampleCount: number;
  recoveredSampleCount: number;
  sampleRateHz: number;
  channelsProcessed: number;
  isStereoOutput: boolean;
  coherent: {
    mse: number;
    rmse: number;
    correlation: number;
    outputSnrDb: number;
    recoveryDelayMs: number;
  };
  costas: {
    mse: number;
    rmse: number;
    correlation: number;
    outputSnrDb: number;
    acquisitionDelayMs: number | null;
    locked: boolean;
    phaseAmbiguity180: boolean;
    residualFreqErrorHz: number;
  };
}

export interface FullAudioDsbResult {
  coherentSuperhetCompat: FullAudioSuperhetResult;
  costasSuperhetCompat: FullAudioSuperhetResult;
  coherentWavBlob: Blob;
  costasWavBlob: Blob;
  coherentRecoveredMono: Float32Array;
  costasRecoveredMono: Float32Array;
  previewTimeSec: number[];
  previewOrig: number[];
  previewCoherent: number[];
  previewCostas: number[];
  previewErrCoherent: number[];
  previewErrCostas: number[];
  spectrumOrig: SpectrumResult;
  spectrumCoherent: SpectrumResult;
  spectrumCostas: SpectrumResult;
  metrics: FullAudioDsbMetrics;
}

export interface FullVideoDsbResult {
  coherentVideoCompat: FullVideoSuperhetResult;
  costasVideoCompat: FullVideoSuperhetResult;
  metrics: {
    fileName: string;
    originalDurationSec: number;
    recoveredDurationSec: number;
    originalFrameCount: number;
    processedFrames: number;
    coherentAvgPsnrDb: number;
    coherentAvgSsim: number;
    coherentAvgCorrelation: number;
    costasAvgPsnrDb: number;
    costasAvgSsim: number;
    costasAvgCorrelation: number;
    costasLockedFrames: number;
    hasAudioTrack: boolean;
  };
}

interface ChunkedDsbAudioPassResult {
  coherentOut: Float64Array;
  costasOut: Float64Array;
  previewTimeSec: number[];
  previewOrig: number[];
  previewTxEnv: number[];
  previewChEnv: number[];
  previewCoherent: number[];
  previewCostas: number[];
  previewErrCoh: number[];
  previewErrCostas: number[];
  costasLocked: boolean;
  costasPhaseAmbiguity180: boolean;
  costasAcqDelayMs: number | null;
  costasResidualFreqErrHz: number;
  txPowerW: number;
  rxInputPowerW: number;
  noisePowerW: number;
  channelSnrDb: number;
}

async function runChunkedComplexDsbChannel(
  samples: Float64Array,
  fs: number,
  params: DsbMediaParams,
  seedBase: number,
  options?: {
    yieldToUi?: boolean;
    onChunkProgress?: (pct: number) => void;
    abortSignal?: AbortSignal;
    maxCapturePoints?: number;
  }
): Promise<ChunkedDsbAudioPassResult> {
  const N = samples.length;
  const dt = 1 / fs;
  const { tx, channel, coherent, costas } = params;

  const fc = tx.carrierFrequencyHz;
  const Ac = tx.carrierAmplitude;
  const phiC = (tx.carrierPhaseDeg * Math.PI) / 180;
  const txConv =
    Ac *
    tx.inputGain *
    tx.messageInputGain *
    tx.carrierInputGain *
    tx.productModulatorGain *
    tx.modulatorScalingFactor;

  const isImpaired = channel.mode === 'impaired';
  const chGain = isImpaired ? Math.max(0.01, channel.gain) : 1.0;
  const chPhaseRad = isImpaired ? ((channel.phaseDistortionDeg ?? 0) * Math.PI) / 180 : 0;
  const chDriftHz = isImpaired ? (channel.freqOffsetHz ?? 0) : 0;
  const chBwEnabled = isImpaired && Boolean(channel.bandwidthLimitEnabled);
  const chBwHalf = Math.min(0.45 * fs, Math.max(20, (channel.bandwidthHz ?? 6000) * 0.5));

  // Coherent detector state
  const baseLoFreq = coherent.linkLoToCarrierFreq ? fc : coherent.loFrequencyHz;
  const cohFreqErr = baseLoFreq + coherent.freqErrorHz - fc;
  const cohPhaseRad0 = ((coherent.loPhaseDeg + coherent.phaseErrorDeg) * Math.PI) / 180;
  const aLo = Math.max(0.05, coherent.loAmplitude);

  // Costas loop state (baseband-equivalent NCO phase relative to fc)
  const baseNcoFreq = costas.linkNcoToCarrierFreq ? fc : costas.initialNcoFreqHz;
  const ncoInitOffsetHz = baseNcoFreq + costas.freqOffsetHz - fc;
  let ncoPhaseBb = ((costas.initialNcoPhaseDeg + costas.phaseOffsetDeg) * Math.PI) / 180;
  let costasIntegHz = 0;
  const ncoRangeHz = Math.max(0.5, costas.ncoRangeHz);
  const kp = Math.max(0, costas.proportionalGainKp);
  const ki = Math.max(0, costas.integralGainKi);

  const iBiquad = designBiquad(fs, Math.min(0.42 * fs, Math.max(20, costas.iLpfCutoffHz)));
  const qBiquad = designBiquad(fs, Math.min(0.42 * fs, Math.max(20, costas.qLpfCutoffHz)));
  let ix1 = 0,
    ix2 = 0,
    iy1 = 0,
    iy2 = 0;
  let qx1 = 0,
    qx2 = 0,
    qy1 = 0,
    qy2 = 0;

  // Estimate input message power to predict TX passband RMS
  let msgSqSum = 0;
  for (let i = 0; i < N; i++) msgSqSum += samples[i] * samples[i];
  const msgPowerW = msgSqSum / Math.max(1, N);
  const txPowerW = 0.5 * txConv * txConv * msgPowerW;
  const txRms = Math.sqrt(Math.max(1e-12, txPowerW));
  const rxCleanPowerW = chGain * chGain * txPowerW;

  // Precompute noise variances
  const awgnTargetPow =
    isImpaired && channel.noiseEnabled
      ? channel.awgnMode === 'power'
        ? Math.max(0, channel.awgnPowerW ?? 0.005)
        : rxCleanPowerW / Math.pow(10, channel.snrDb / 10)
      : 0;
  const sigmaAwgn = Math.sqrt(Math.max(0, awgnTargetPow));

  const thermTheoPow =
    1.380649e-23 *
    Math.max(1, channel.temperatureK ?? 290) *
    Math.max(1, channel.noiseBandwidthHz ?? 4000);
  const preampLinPow = Math.pow(10, (channel.thermalPreampGainDb ?? 110) / 10);
  const thermPow = isImpaired && channel.thermalNoiseEnabled ? thermTheoPow * preampLinPow : 0;
  const sigmaTherm = Math.sqrt(Math.max(0, thermPow));

  const impEnabled = isImpaired && Boolean(channel.impulseNoiseEnabled);
  const impAmp = channel.impulseAmplitude ?? 1.0;
  const impProb = (channel.impulseRatePerSec ?? 12) / fs;
  const impDurSamples = Math.max(1, Math.round(((channel.impulseDurationMs ?? 1.5) / 1000) * fs));
  let impRemaining = 0;
  let impSign = 1;

  const nbEnabled = isImpaired && Boolean(channel.narrowbandInterfererEnabled);
  const nbAmp = channel.narrowbandAmplitude ?? 0.35;
  const nbDeltaHz = (channel.narrowbandFreqHz ?? fc + 500) - fc;
  const nbPhase0 = ((channel.narrowbandPhaseDeg ?? 0) * Math.PI) / 180;

  const pdNorm = Math.max(1e-6, 2 * rxCleanPowerW);

  const cohRaw = new Float64Array(N);
  const costasRaw = new Float64Array(N);
  const rng = createRng(seedBase);
  const gaussPair = () => {
    const u1 = Math.max(1e-12, rng());
    const u2 = rng();
    const r = Math.sqrt(-2 * Math.log(u1));
    return [r * Math.cos(2 * Math.PI * u2), r * Math.sin(2 * Math.PI * u2)] as const;
  };

  const maxCapture = options?.maxCapturePoints ?? 1400;
  const stride = Math.max(1, Math.floor(N / maxCapture));
  const previewTimeSec: number[] = [];
  const previewOrig: number[] = [];
  const previewTxEnv: number[] = [];
  const previewChEnv: number[] = [];
  const previewCohTmp: number[] = [];
  const previewCostasTmp: number[] = [];

  let rxInPowSum = 0;
  let noisePowSum = 0;
  let sumErrTail = 0;
  let sumFreqTail = 0;
  let sumRawPhaseTail = 0;
  let tailCount = 0;
  const tailStartIdx = Math.floor(N * 0.75);
  let acqLockIdx = N - 1;
  let holdCounter = 0;
  const winHold = Math.max(3, Math.round(fs * 0.01));

  const CHUNK_LEN = 16384;
  const totalChunks = Math.ceil(N / CHUNK_LEN);

  for (let c = 0; c < totalChunks; c++) {
    if (options?.abortSignal?.aborted) {
      throw new Error('DSB-SC audio processing cancelled.');
    }
    const start = c * CHUNK_LEN;
    const end = Math.min(N, start + CHUNK_LEN);
    const len = end - start;

    let envI: Float64Array = new Float64Array(len);
    let envQ: Float64Array = new Float64Array(len);
    const cosPhiC = Math.cos(phiC);
    const sinPhiC = Math.sin(phiC);

    for (let i = 0; i < len; i++) {
      const mVal = samples[start + i];
      envI[i] = chGain * txConv * mVal * cosPhiC;
      envQ[i] = chGain * txConv * mVal * sinPhiC;
    }

    if (chBwEnabled && chBwHalf < 0.44 * fs) {
      envI = applyZeroPhaseButterworth4th(envI, fs, chBwHalf);
      envQ = applyZeroPhaseButterworth4th(envQ, fs, chBwHalf);
    }

    for (let i = 0; i < len; i++) {
      const idx = start + i;
      const t = idx * dt;

      // Channel phase distortion & frequency drift
      const driftRad = chPhaseRad + 2 * Math.PI * chDriftHz * t;
      const cd = Math.cos(driftRad);
      const sd = Math.sin(driftRad);
      const rCleanI = envI[i] * cd - envQ[i] * sd;
      const rCleanQ = envI[i] * sd + envQ[i] * cd;

      // Noise terms (AWGN + Thermal + Impulse + Narrowband Interference)
      let nI = 0;
      let nQ = 0;
      if (sigmaAwgn > 0) {
        const [g0, g1] = gaussPair();
        nI += sigmaAwgn * g0;
        nQ += sigmaAwgn * g1;
      }
      if (sigmaTherm > 0) {
        const [g0, g1] = gaussPair();
        nI += sigmaTherm * g0;
        nQ += sigmaTherm * g1;
      }
      if (impEnabled) {
        if (impRemaining <= 0 && rng() < impProb) {
          impRemaining = impDurSamples;
          impSign = rng() < 0.5 ? -1 : 1;
        }
        if (impRemaining > 0) {
          nI += impSign * impAmp;
          impRemaining--;
        }
      }
      if (nbEnabled) {
        const ph = 2 * Math.PI * nbDeltaHz * t + nbPhase0;
        nI += nbAmp * Math.cos(ph);
        nQ += nbAmp * Math.sin(ph);
      }

      const rI = rCleanI + nI;
      const rQ = rCleanQ + nQ;
      rxInPowSum += 0.5 * (rI * rI + rQ * rQ);
      noisePowSum += 0.5 * (nI * nI + nQ * nQ);

      // Coherent detector (complex envelope projection)
      const loTheta = 2 * Math.PI * cohFreqErr * t + cohPhaseRad0;
      const cLoI = aLo * Math.cos(loTheta);
      const cLoQ = aLo * Math.sin(loTheta);
      cohRaw[idx] = 0.5 * coherent.multiplierGain * (rI * cLoI + rQ * cLoQ);

      // Costas loop sample-by-sample closed loop
      const cI = Math.cos(ncoPhaseBb);
      const cQ = Math.sin(ncoPhaseBb);
      const mixI = rI * cI + rQ * cQ;
      const mixQ = -rI * cQ + rQ * cI;

      const iFilt =
        iBiquad.b0 * mixI + iBiquad.b1 * ix1 + iBiquad.b2 * ix2 - iBiquad.a1 * iy1 - iBiquad.a2 * iy2;
      ix2 = ix1;
      ix1 = mixI;
      iy2 = iy1;
      iy1 = iFilt;

      const qFilt =
        qBiquad.b0 * mixQ + qBiquad.b1 * qx1 + qBiquad.b2 * qx2 - qBiquad.a1 * qy1 - qBiquad.a2 * qy2;
      qx2 = qx1;
      qx1 = mixQ;
      qy2 = qy1;
      qy1 = qFilt;

      costasRaw[idx] = mixI;

      const errNorm = (iFilt * qFilt) / pdNorm;
      const nextInteg = costasIntegHz + ki * errNorm * dt;
      const clampedInteg = Math.max(-ncoRangeHz, Math.min(ncoRangeHz, nextInteg));
      let dfCtrl = kp * errNorm + clampedInteg;
      if (dfCtrl > ncoRangeHz) {
        dfCtrl = ncoRangeHz;
      } else if (dfCtrl < -ncoRangeHz) {
        dfCtrl = -ncoRangeHz;
      } else {
        costasIntegHz = clampedInteg;
      }

      const instOffsetHz = ncoInitOffsetHz + dfCtrl;
      ncoPhaseBb += 2 * Math.PI * instOffsetHz * dt;

      // Track Costas phase convergence vs true channel phase trajectory
      const trueBbPhase = phiC + driftRad;
      let phiDiff = ((ncoPhaseBb - trueBbPhase) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
      if (phiDiff > Math.PI) phiDiff -= 2 * Math.PI;
      const pDeg = (phiDiff * 180) / Math.PI;
      const mod180 = Math.min(Math.abs(pDeg), Math.abs(180 - Math.abs(pDeg)));
      const fErr = Math.abs(chDriftHz - instOffsetHz);

      if (mod180 <= 15 && fErr <= Math.max(2.5, fc * 0.005)) {
        holdCounter++;
        if (holdCounter === winHold) {
          acqLockIdx = Math.max(0, idx - winHold + 1);
        }
      } else {
        holdCounter = 0;
        acqLockIdx = N - 1;
      }

      if (idx >= tailStartIdx) {
        sumErrTail += mod180;
        sumFreqTail += instOffsetHz;
        sumRawPhaseTail += pDeg;
        tailCount++;
      }

      if (idx % stride === 0) {
        previewTimeSec.push(t);
        previewOrig.push(samples[idx] * tx.inputGain);
        previewTxEnv.push(Math.abs(txConv * samples[idx]));
        previewChEnv.push(Math.hypot(rI, rQ));
      }
    }

    options?.onChunkProgress?.(Math.round(((c + 1) / Math.max(1, totalChunks)) * 88));
    if (options?.yieldToUi && c < totalChunks - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  // Output Baseband LPFs + scaling
  const cohFiltered = applyZeroPhaseButterworth4th(
    cohRaw,
    fs,
    Math.min(0.45 * fs, Math.max(50, coherent.lpfCutoffHz))
  );
  const costasFiltered = applyZeroPhaseButterworth4th(
    costasRaw,
    fs,
    Math.min(0.45 * fs, Math.max(50, costas.outputFilterCutoffHz))
  );

  const rxInputPowerW = rxInPowSum / Math.max(1, N);
  const rxRms = Math.sqrt(Math.max(1e-12, rxInputPowerW));
  const estChGainCoh = coherent.agcEnabled ? Math.max(0.02, rxRms / txRms) : 1.0;
  const cohDenom = coherent.agcEnabled
    ? Math.max(1e-5, 0.5 * aLo * Math.max(0.05, Math.abs(coherent.multiplierGain)) * estChGainCoh * txConv)
    : Math.max(1e-5, 0.5 * txConv);

  const estChGainCostas = costas.agcEnabled ? Math.max(0.02, rxRms / txRms) : 1.0;
  const costasDenom = Math.max(1e-5, estChGainCostas * txConv);

  const coherentOut = new Float64Array(N);
  const costasOut = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    coherentOut[i] = (cohFiltered[i] / cohDenom) * coherent.outputGain;
    costasOut[i] = (costasFiltered[i] / costasDenom) * costas.outputGain;
    if (i % stride === 0) {
      previewCohTmp.push(coherentOut[i]);
      previewCostasTmp.push(costasOut[i]);
    }
  }

  const previewErrCoh = previewCohTmp.map((v, k) => v - (previewOrig[k] ?? 0));
  const previewErrCostas = previewCostasTmp.map((v, k) => v - (previewOrig[k] ?? 0));

  const noisePowerW = noisePowSum / Math.max(1, N);
  const channelSnrDb =
    noisePowerW > 1e-18 && rxCleanPowerW > 0
      ? 10 * Math.log10(rxCleanPowerW / noisePowerW)
      : Infinity;

  const meanPhaseErrTail = sumErrTail / Math.max(1, tailCount);
  const meanFreqOffsetTail = sumFreqTail / Math.max(1, tailCount);
  const residualFreqErrHz = chDriftHz - meanFreqOffsetTail;
  const costasLocked =
    meanPhaseErrTail < 15 && Math.abs(residualFreqErrHz) < Math.max(2.0, fc * 0.005);

  return {
    coherentOut,
    costasOut,
    previewTimeSec,
    previewOrig,
    previewTxEnv,
    previewChEnv,
    previewCoherent: previewCohTmp,
    previewCostas: previewCostasTmp,
    previewErrCoh,
    previewErrCostas,
    costasLocked,
    costasPhaseAmbiguity180: Math.abs(sumRawPhaseTail / Math.max(1, tailCount)) > 90,
    costasAcqDelayMs: costasLocked ? (acqLockIdx / fs) * 1000 : null,
    costasResidualFreqErrHz: residualFreqErrHz,
    txPowerW,
    rxInputPowerW,
    noisePowerW,
    channelSnrDb,
  };
}

export async function processFullAudioDsb(
  audioData: MultiChannelAudioData,
  audioChannel: AudioChannelChoice,
  preserveStereo: boolean,
  params: DsbMediaParams,
  options?: {
    yieldToUi?: boolean;
    onProgress?: (pct: number, detail: string) => void;
    abortSignal?: AbortSignal;
  }
): Promise<FullAudioDsbResult> {
  const fs = audioData.sampleRate;
  const isStereo = preserveStereo && audioData.channels >= 2;
  const primarySrc =
    audioChannel === 'left'
      ? audioData.left
      : audioChannel === 'right'
        ? audioData.right
        : audioData.mono;
  const primary = Float64Array.from(primarySrc);
  const N = primary.length;

  options?.onProgress?.(4, `Processing full DSB-SC audio (${(N / fs).toFixed(2)} s)…`);
  const resL = await runChunkedComplexDsbChannel(primary, fs, params, params.channel.noiseSeed ?? 2025, {
    yieldToUi: options?.yieldToUi,
    abortSignal: options?.abortSignal,
    onChunkProgress: (p) =>
      options?.onProgress?.(
        4 + Math.round(p * (isStereo ? 0.45 : 0.9)),
        isStereo ? 'DSB-SC Left channel TX → Channel → Coherent & Costas RX' : 'DSB-SC Audio TX → Channel → Coherent & Costas RX'
      ),
  });

  let cohR = resL.coherentOut;
  let costasR = resL.costasOut;
  if (isStereo) {
    const rightSrc = Float64Array.from(audioData.right);
    const resR = await runChunkedComplexDsbChannel(
      rightSrc,
      fs,
      params,
      (params.channel.noiseSeed ?? 2025) + 997,
      {
        yieldToUi: options?.yieldToUi,
        abortSignal: options?.abortSignal,
        onChunkProgress: (p) =>
          options?.onProgress?.(50 + Math.round(p * 0.45), 'DSB-SC Right channel TX → Channel → Receivers'),
      }
    );
    cohR = resR.coherentOut;
    costasR = resR.costasOut;
  }

  const cohMono32 = new Float32Array(N);
  const costasMono32 = new Float32Array(N);
  const cohR32 = new Float32Array(N);
  const costasR32 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    cohMono32[i] = isStereo ? 0.5 * (resL.coherentOut[i] + cohR[i]) : resL.coherentOut[i];
    costasMono32[i] = isStereo ? 0.5 * (resL.costasOut[i] + costasR[i]) : resL.costasOut[i];
    if (isStereo) {
      cohR32[i] = cohR[i];
      costasR32[i] = costasR[i];
    }
  }

  const coherentWavBlob = isStereo
    ? createWavBlobFromStereo(Float32Array.from(resL.coherentOut), cohR32, fs)
    : createWavBlobFromMono(cohMono32, fs);

  const costasWavBlob = isStereo
    ? createWavBlobFromStereo(Float32Array.from(resL.costasOut), costasR32, fs)
    : createWavBlobFromMono(costasMono32, fs);

  const refMsg = new Float64Array(N);
  for (let i = 0; i < N; i++) refMsg[i] = primary[i] * params.tx.inputGain;

  const perfCoh = computePerformanceComparison(refMsg, resL.coherentOut, 0.02);
  const perfCostas = computePerformanceComparison(refMsg, resL.costasOut, 0.02);

  const specLen = Math.min(N, 8192);
  const specOrig = computeSpectrum(refMsg.subarray(0, specLen), fs, 'hann', 4096);
  const specCoh = computeSpectrum(resL.coherentOut.subarray(0, specLen), fs, 'hann', 4096);
  const specCostas = computeSpectrum(resL.costasOut.subarray(0, specLen), fs, 'hann', 4096);

  const meanAbs = (arr: Float64Array) => {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += Math.abs(arr[i]);
    return s / Math.max(1, arr.length);
  };
  const maeCoh = meanAbs(perfCoh.errorSignal);
  const maeCostas = meanAbs(perfCostas.errorSignal);

  const dur = N / fs;
  const baseSuperhetMetrics = {
    fileName: audioData.fileName,
    originalDurationSec: dur,
    recoveredDurationSec: dur,
    originalSampleCount: N,
    recoveredSampleCount: N,
    originalSampleRate: fs,
    recoveredSampleRate: fs,
    processingSampleRate: fs,
    channelsProcessed: isStereo ? 2 : 1,
    isStereoOutput: isStereo,
    txPowerW: resL.txPowerW,
    rxInputPowerW: resL.rxInputPowerW,
    noisePowerW: resL.noisePowerW,
    channelSnrDb: resL.channelSnrDb,
    rxOutputPowerW: 0,
    conversionGainDb: 0,
    cascadedNoiseFigureDb: 0,
    rfImageRejectionDb: 0,
    ifAdjacentRejectionDb: 0,
  };

  const coherentSuperhetCompat: FullAudioSuperhetResult = {
    recoveredLeft: Float32Array.from(resL.coherentOut),
    recoveredRight: isStereo ? cohR32 : null,
    recoveredWavBlob: coherentWavBlob,
    previewTimeSec: resL.previewTimeSec,
    previewOrig: resL.previewOrig,
    previewTxEnv: resL.previewTxEnv,
    previewChEnv: resL.previewChEnv,
    previewRec: resL.previewCoherent,
    previewErr: resL.previewErrCoh,
    spectrumOrig: specOrig,
    spectrumRec: specCoh,
    metrics: {
      ...baseSuperhetMetrics,
      rxOutputPowerW: perfCoh.recStats.avgPowerW,
      mse: perfCoh.mse,
      rmse: perfCoh.rmse,
      outputSnrDb: perfCoh.outputSnrDb,
      correlation: perfCoh.correlation,
      peakAbsError: perfCoh.peakError,
      meanAbsError: maeCoh,
    },
  };

  const costasSuperhetCompat: FullAudioSuperhetResult = {
    recoveredLeft: Float32Array.from(resL.costasOut),
    recoveredRight: isStereo ? costasR32 : null,
    recoveredWavBlob: costasWavBlob,
    previewTimeSec: resL.previewTimeSec,
    previewOrig: resL.previewOrig,
    previewTxEnv: resL.previewTxEnv,
    previewChEnv: resL.previewChEnv,
    previewRec: resL.previewCostas,
    previewErr: resL.previewErrCostas,
    spectrumOrig: specOrig,
    spectrumRec: specCostas,
    metrics: {
      ...baseSuperhetMetrics,
      rxOutputPowerW: perfCostas.recStats.avgPowerW,
      mse: perfCostas.mse,
      rmse: perfCostas.rmse,
      outputSnrDb: perfCostas.outputSnrDb,
      correlation: perfCostas.correlation,
      peakAbsError: perfCostas.peakError,
      meanAbsError: maeCostas,
    },
  };

  options?.onProgress?.(100, 'Complete DSB-SC audio link ready');

  return {
    coherentSuperhetCompat,
    costasSuperhetCompat,
    coherentWavBlob,
    costasWavBlob,
    coherentRecoveredMono: cohMono32,
    costasRecoveredMono: costasMono32,
    previewTimeSec: resL.previewTimeSec,
    previewOrig: resL.previewOrig,
    previewCoherent: resL.previewCoherent,
    previewCostas: resL.previewCostas,
    previewErrCoherent: resL.previewErrCoh,
    previewErrCostas: resL.previewErrCostas,
    spectrumOrig: specOrig,
    spectrumCoherent: specCoh,
    spectrumCostas: specCostas,
    metrics: {
      originalDurationSec: dur,
      recoveredDurationSec: dur,
      originalSampleCount: N,
      recoveredSampleCount: N,
      sampleRateHz: fs,
      channelsProcessed: isStereo ? 2 : 1,
      isStereoOutput: isStereo,
      coherent: {
        mse: perfCoh.mse,
        rmse: perfCoh.rmse,
        correlation: perfCoh.correlation,
        outputSnrDb: perfCoh.outputSnrDb,
        recoveryDelayMs: 0,
      },
      costas: {
        mse: perfCostas.mse,
        rmse: perfCostas.rmse,
        correlation: perfCostas.correlation,
        outputSnrDb: perfCostas.outputSnrDb,
        acquisitionDelayMs: resL.costasAcqDelayMs,
        locked: resL.costasLocked,
        phaseAmbiguity180: resL.costasPhaseAmbiguity180,
        residualFreqErrorHz: resL.costasResidualFreqErrHz,
      },
    },
  };
}

function processVideoPlaneSynchronously(
  planeNorm01: Float64Array,
  params: DsbMediaParams,
  seed: number
): {
  coh01: Float64Array;
  costas01: Float64Array;
  txEnv: Float64Array;
  chEnv: Float64Array;
  costasLocked: boolean;
} {
  const N = planeNorm01.length;
  const fs = 10000;
  const dt = 1 / fs;
  const { tx, channel, coherent, costas } = params;
  const fc = tx.carrierFrequencyHz;
  const phiC = (tx.carrierPhaseDeg * Math.PI) / 180;
  const txConv =
    tx.carrierAmplitude *
    tx.inputGain *
    tx.messageInputGain *
    tx.carrierInputGain *
    tx.productModulatorGain *
    tx.modulatorScalingFactor;

  const isImpaired = channel.mode === 'impaired';
  const chGain = isImpaired ? Math.max(0.01, channel.gain) : 1.0;
  const chPhaseRad = isImpaired ? ((channel.phaseDistortionDeg ?? 0) * Math.PI) / 180 : 0;
  const chDriftHz = isImpaired ? (channel.freqOffsetHz ?? 0) : 0;
  const chBwEnabled = isImpaired && Boolean(channel.bandwidthLimitEnabled);
  const chBwHalf = Math.min(0.45 * fs, Math.max(50, (channel.bandwidthHz ?? 500) * 1.2));

  const mBipolar = new Float64Array(N);
  let mSqSum = 0;
  for (let i = 0; i < N; i++) {
    const v = (planeNorm01[i] - 0.5) * 2;
    mBipolar[i] = v;
    mSqSum += v * v;
  }
  const rxCleanPow = Math.max(1e-8, 0.5 * Math.pow(chGain * txConv, 2) * (mSqSum / Math.max(1, N)));
  const txRms = Math.sqrt(Math.max(1e-8, 0.5 * txConv * txConv * (mSqSum / Math.max(1, N))));

  let envI: Float64Array = new Float64Array(N);
  let envQ: Float64Array = new Float64Array(N);
  const txEnv = new Float64Array(N);
  const cosPhiC = Math.cos(phiC);
  const sinPhiC = Math.sin(phiC);
  for (let i = 0; i < N; i++) {
    const amp = txConv * mBipolar[i];
    txEnv[i] = Math.abs(amp);
    envI[i] = chGain * amp * cosPhiC;
    envQ[i] = chGain * amp * sinPhiC;
  }

  if (chBwEnabled && chBwHalf < 0.44 * fs) {
    envI = applyZeroPhaseButterworth4th(envI, fs, chBwHalf);
    envQ = applyZeroPhaseButterworth4th(envQ, fs, chBwHalf);
  }

  const awgnPow =
    isImpaired && channel.noiseEnabled
      ? channel.awgnMode === 'power'
        ? Math.max(0, channel.awgnPowerW ?? 0.005)
        : rxCleanPow / Math.pow(10, channel.snrDb / 10)
      : 0;
  const sigmaAwgn = Math.sqrt(awgnPow);

  const thermTheo =
    1.380649e-23 *
    Math.max(1, channel.temperatureK ?? 290) *
    Math.max(1, channel.noiseBandwidthHz ?? 500);
  const thermPow =
    isImpaired && channel.thermalNoiseEnabled
      ? thermTheo * Math.pow(10, (channel.thermalPreampGainDb ?? 110) / 10)
      : 0;
  const sigmaTherm = Math.sqrt(thermPow);

  const impEnabled = isImpaired && Boolean(channel.impulseNoiseEnabled);
  const impAmp = channel.impulseAmplitude ?? 1.0;
  const impProb = (channel.impulseRatePerSec ?? 12) / fs;
  const impDur = Math.max(1, Math.round(((channel.impulseDurationMs ?? 1.5) / 1000) * fs));
  let impRem = 0;
  let impSign = 1;

  const nbEnabled = isImpaired && Boolean(channel.narrowbandInterfererEnabled);
  const nbAmp = channel.narrowbandAmplitude ?? 0.35;
  const nbDeltaHz = (channel.narrowbandFreqHz ?? fc + 50) - fc;
  const nbPhase0 = ((channel.narrowbandPhaseDeg ?? 0) * Math.PI) / 180;

  const rng = createRng(seed);
  const gauss = () => {
    const u1 = Math.max(1e-12, rng());
    const u2 = rng();
    const r = Math.sqrt(-2 * Math.log(u1));
    return [r * Math.cos(2 * Math.PI * u2), r * Math.sin(2 * Math.PI * u2)] as const;
  };

  const baseLo = coherent.linkLoToCarrierFreq ? fc : coherent.loFrequencyHz;
  const cohFreqErr = baseLo + coherent.freqErrorHz - fc;
  const cohPhase0 = ((coherent.loPhaseDeg + coherent.phaseErrorDeg) * Math.PI) / 180;
  const aLo = Math.max(0.05, coherent.loAmplitude);

  const baseNco = costas.linkNcoToCarrierFreq ? fc : costas.initialNcoFreqHz;
  const ncoInitOff = baseNco + costas.freqOffsetHz - fc;
  let ncoPhaseBb = ((costas.initialNcoPhaseDeg + costas.phaseOffsetDeg) * Math.PI) / 180;
  let integHz = 0;
  const ncoRange = Math.max(0.5, costas.ncoRangeHz);
  const kp = Math.max(0, costas.proportionalGainKp);
  const ki = Math.max(0, costas.integralGainKi);
  const pdNorm = Math.max(1e-6, 2 * rxCleanPow);

  const iBiquad = designBiquad(fs, Math.min(0.42 * fs, Math.max(120, costas.iLpfCutoffHz * 3)));
  const qBiquad = designBiquad(fs, Math.min(0.42 * fs, Math.max(120, costas.qLpfCutoffHz * 3)));
  let ix1 = 0,
    ix2 = 0,
    iy1 = 0,
    iy2 = 0;
  let qx1 = 0,
    qx2 = 0,
    qy1 = 0,
    qy2 = 0;

  const chEnv = new Float64Array(N);
  const cohRaw = new Float64Array(N);
  const costasRaw = new Float64Array(N);
  let rxPowSum = 0;
  let errSumTail = 0;
  let tailCnt = 0;
  const tailIdx = Math.floor(N * 0.75);

  for (let i = 0; i < N; i++) {
    const t = i * dt;
    const dr = chPhaseRad + 2 * Math.PI * chDriftHz * t;
    const cd = Math.cos(dr);
    const sd = Math.sin(dr);
    const rcI = envI[i] * cd - envQ[i] * sd;
    const rcQ = envI[i] * sd + envQ[i] * cd;

    let nI = 0;
    let nQ = 0;
    if (sigmaAwgn > 0) {
      const [g0, g1] = gauss();
      nI += sigmaAwgn * g0;
      nQ += sigmaAwgn * g1;
    }
    if (sigmaTherm > 0) {
      const [g0, g1] = gauss();
      nI += sigmaTherm * g0;
      nQ += sigmaTherm * g1;
    }
    if (impEnabled) {
      if (impRem <= 0 && rng() < impProb) {
        impRem = impDur;
        impSign = rng() < 0.5 ? -1 : 1;
      }
      if (impRem > 0) {
        nI += impSign * impAmp;
        impRem--;
      }
    }
    if (nbEnabled) {
      const ph = 2 * Math.PI * nbDeltaHz * t + nbPhase0;
      nI += nbAmp * Math.cos(ph);
      nQ += nbAmp * Math.sin(ph);
    }

    const rI = rcI + nI;
    const rQ = rcQ + nQ;
    chEnv[i] = Math.hypot(rI, rQ);
    rxPowSum += 0.5 * (rI * rI + rQ * rQ);

    const loTheta = 2 * Math.PI * cohFreqErr * t + cohPhase0;
    cohRaw[i] = 0.5 * coherent.multiplierGain * (rI * aLo * Math.cos(loTheta) + rQ * aLo * Math.sin(loTheta));

    const cI = Math.cos(ncoPhaseBb);
    const cQ = Math.sin(ncoPhaseBb);
    const mixI = rI * cI + rQ * cQ;
    const mixQ = -rI * cQ + rQ * cI;

    const iFilt = iBiquad.b0 * mixI + iBiquad.b1 * ix1 + iBiquad.b2 * ix2 - iBiquad.a1 * iy1 - iBiquad.a2 * iy2;
    ix2 = ix1;
    ix1 = mixI;
    iy2 = iy1;
    iy1 = iFilt;

    const qFilt = qBiquad.b0 * mixQ + qBiquad.b1 * qx1 + qBiquad.b2 * qx2 - qBiquad.a1 * qy1 - qBiquad.a2 * qy2;
    qx2 = qx1;
    qx1 = mixQ;
    qy2 = qy1;
    qy1 = qFilt;

    costasRaw[i] = mixI;

    const errNorm = (iFilt * qFilt) / pdNorm;
    const nextInt = Math.max(-ncoRange, Math.min(ncoRange, integHz + ki * errNorm * dt));
    let dfCtrl = kp * errNorm + nextInt;
    if (dfCtrl > ncoRange) dfCtrl = ncoRange;
    else if (dfCtrl < -ncoRange) dfCtrl = -ncoRange;
    else integHz = nextInt;
    ncoPhaseBb += 2 * Math.PI * (ncoInitOff + dfCtrl) * dt;

    if (i >= tailIdx) {
      const truePh = phiC + dr;
      let diff = ((ncoPhaseBb - truePh) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
      if (diff > Math.PI) diff -= 2 * Math.PI;
      const deg = Math.abs((diff * 180) / Math.PI);
      errSumTail += Math.min(deg, Math.abs(180 - deg));
      tailCnt++;
    }
  }

  const cohCut = Math.min(0.45 * fs, Math.max(80, coherent.lpfCutoffHz * 12));
  const costasCut = Math.min(0.45 * fs, Math.max(80, costas.outputFilterCutoffHz * 12));
  const cohFilt = cohCut < 0.44 * fs ? applyZeroPhaseButterworth4th(cohRaw, fs, cohCut) : cohRaw;
  const costasFilt = costasCut < 0.44 * fs ? applyZeroPhaseButterworth4th(costasRaw, fs, costasCut) : costasRaw;

  const rxRms = Math.sqrt(Math.max(1e-8, rxPowSum / Math.max(1, N)));
  const estCoh = coherent.agcEnabled ? Math.max(0.02, rxRms / txRms) : 1.0;
  const cohDenom = coherent.agcEnabled
    ? Math.max(1e-5, 0.5 * aLo * Math.max(0.05, Math.abs(coherent.multiplierGain)) * estCoh * txConv)
    : Math.max(1e-5, 0.5 * txConv);

  const estCostas = costas.agcEnabled ? Math.max(0.02, rxRms / txRms) : 1.0;
  const costasDenom = Math.max(1e-5, estCostas * txConv);

  const coh01 = new Float64Array(N);
  const costas01 = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const cVal = (cohFilt[i] / cohDenom) * coherent.outputGain;
    const kVal = (costasFilt[i] / costasDenom) * costas.outputGain;
    coh01[i] = Math.max(0, Math.min(1, cVal * 0.5 + 0.5));
    costas01[i] = Math.max(0, Math.min(1, kVal * 0.5 + 0.5));
  }

  return {
    coh01,
    costas01,
    txEnv,
    chEnv,
    costasLocked: errSumTail / Math.max(1, tailCnt) < 20,
  };
}

function buildVideoFrameResult(
  frame: ExtractedVideoFrameData,
  recNorm: Float64Array[],
  txEnvArr: Float64Array,
  chEnvArr: Float64Array,
  component: VideoComponentChoice,
  scanMode: VideoExtractionMode,
  scanPosition?: number
): SuperhetVideoFrameResult {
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

  if (component === 'rgb') {
    for (let p = 0; p < pixCount; p++) {
      const idx = mapIndex(p) * 4;
      recRgba[idx] = Math.round(recNorm[0][p] * 255);
      recRgba[idx + 1] = Math.round(recNorm[1][p] * 255);
      recRgba[idx + 2] = Math.round(recNorm[2][p] * 255);
      recRgba[idx + 3] = 255;
    }
  } else {
    for (let p = 0; p < pixCount; p++) {
      const idx = mapIndex(p) * 4;
      const v = Math.round(recNorm[0][p] * 255);
      recRgba[idx] = component === 'green' || component === 'blue' ? 0 : v;
      recRgba[idx + 1] = component === 'red' || component === 'blue' ? 0 : v;
      recRgba[idx + 2] = component === 'red' || component === 'green' ? 0 : v;
      recRgba[idx + 3] = 255;
    }
  }

  let sqErr = 0;
  let absErr = 0;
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
      absErr += (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
      errRgba[idx] = Math.min(255, Math.abs(dr) * 3);
      errRgba[idx + 1] = Math.min(255, Math.abs(dg) * 3);
      errRgba[idx + 2] = Math.min(255, Math.abs(db) * 3);
    } else {
      const d = rVal - oVal;
      sqErr += d * d;
      absErr += Math.abs(d);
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
  const ssim = computeFrameSSIM(orig, recRgba, w, h);

  const meanA = sumA / Math.max(1, pixCount);
  const meanB = sumB / Math.max(1, pixCount);
  let cov = 0,
    varA = 0,
    varB = 0;
  for (let p = 0; p < pixCount; p++) {
    const da = origScalar[p] - meanA;
    const db = recScalar[p] - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }
  const correlation = Math.sqrt(varA * varB) > 1e-9 ? cov / Math.sqrt(varA * varB) : 0;

  const isVert = scanMode === 'vertical';
  const lineLen = isVert ? h : w;
  const pos = Math.max(
    0,
    Math.min((isVert ? w : h) - 1, scanPosition ?? Math.floor((isVert ? w : h) / 2))
  );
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
    scanTxEnv[k] = txEnvArr[pIdx] ?? 0;
    scanChEnv[k] = chEnvArr[pIdx] ?? 0;
  }

  return {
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
    meanAbsError: absErr / Math.max(1, pixCount),
    scanOrig,
    scanTxEnv,
    scanChEnv,
    scanRec,
    scanErr,
  };
}

export async function processFullVideoDsb(
  frames: ExtractedVideoFrameData[],
  videoMeta: ExtractedVideoMetadata,
  params: DsbMediaParams,
  options?: {
    scanMode?: VideoExtractionMode;
    component?: VideoComponentChoice;
    scanPosition?: number;
    videoAudio?: MultiChannelAudioData | null;
    yieldToUi?: boolean;
    onProgress?: (pct: number, detail: string) => void;
    abortSignal?: AbortSignal;
  }
): Promise<FullVideoDsbResult> {
  const scanMode = options?.scanMode ?? 'horizontal';
  const component = options?.component ?? 'luminance';
  const cohFrames: SuperhetVideoFrameResult[] = [];
  const costasFrames: SuperhetVideoFrameResult[] = [];

  let cohPsnr = 0,
    cohSsim = 0,
    cohCorr = 0,
    cohMse = 0,
    cohRmse = 0,
    cohMae = 0;
  let costasPsnr = 0,
    costasSsim = 0,
    costasCorr = 0,
    costasMse = 0,
    costasRmse = 0,
    costasMae = 0;
  let costasLockedFrames = 0;

  const total = frames.length;
  for (let fIdx = 0; fIdx < total; fIdx++) {
    if (options?.abortSignal?.aborted) {
      throw new Error('DSB-SC video reconstruction cancelled.');
    }

    const frame = frames[fIdx];
    const w = frame.width;
    const h = frame.height;
    const pixCount = w * h;
    const orig = frame.rgba;
    const seed = (params.channel.noiseSeed ?? 5150) + fIdx * 41;

    const mapIndex = (p: number) => {
      if (scanMode === 'vertical') {
        const col = Math.floor(p / h);
        const row = p % h;
        return row * w + col;
      }
      return p;
    };

    if (component === 'rgb') {
      const planes = [new Float64Array(pixCount), new Float64Array(pixCount), new Float64Array(pixCount)];
      for (let p = 0; p < pixCount; p++) {
        const idx = mapIndex(p) * 4;
        planes[0][p] = orig[idx] / 255;
        planes[1][p] = orig[idx + 1] / 255;
        planes[2][p] = orig[idx + 2] / 255;
      }
      const r0 = processVideoPlaneSynchronously(planes[0], params, seed);
      const r1 = processVideoPlaneSynchronously(planes[1], params, seed + 1);
      const r2 = processVideoPlaneSynchronously(planes[2], params, seed + 2);
      if (r0.costasLocked) costasLockedFrames++;

      const cf = buildVideoFrameResult(frame, [r0.coh01, r1.coh01, r2.coh01], r0.txEnv, r0.chEnv, component, scanMode, options?.scanPosition);
      const kf = buildVideoFrameResult(frame, [r0.costas01, r1.costas01, r2.costas01], r0.txEnv, r0.chEnv, component, scanMode, options?.scanPosition);
      cohFrames.push(cf);
      costasFrames.push(kf);
      cohPsnr += cf.psnrDb;
      cohSsim += cf.ssim;
      cohCorr += cf.correlation;
      cohMse += cf.mse;
      cohRmse += cf.rmse;
      cohMae += cf.meanAbsError;
      costasPsnr += kf.psnrDb;
      costasSsim += kf.ssim;
      costasCorr += kf.correlation;
      costasMse += kf.mse;
      costasRmse += kf.rmse;
      costasMae += kf.meanAbsError;
    } else {
      const plane = new Float64Array(pixCount);
      for (let p = 0; p < pixCount; p++) {
        const idx = mapIndex(p) * 4;
        plane[p] =
          component === 'red'
            ? orig[idx] / 255
            : component === 'green'
              ? orig[idx + 1] / 255
              : component === 'blue'
                ? orig[idx + 2] / 255
                : (0.299 * orig[idx] + 0.587 * orig[idx + 1] + 0.114 * orig[idx + 2]) / 255;
      }
      const res = processVideoPlaneSynchronously(plane, params, seed);
      if (res.costasLocked) costasLockedFrames++;
      const cf = buildVideoFrameResult(frame, [res.coh01], res.txEnv, res.chEnv, component, scanMode, options?.scanPosition);
      const kf = buildVideoFrameResult(frame, [res.costas01], res.txEnv, res.chEnv, component, scanMode, options?.scanPosition);
      cohFrames.push(cf);
      costasFrames.push(kf);
      cohPsnr += cf.psnrDb;
      cohSsim += cf.ssim;
      cohCorr += cf.correlation;
      cohMse += cf.mse;
      cohRmse += cf.rmse;
      cohMae += cf.meanAbsError;
      costasPsnr += kf.psnrDb;
      costasSsim += kf.ssim;
      costasCorr += kf.correlation;
      costasMse += kf.mse;
      costasRmse += kf.rmse;
      costasMae += kf.meanAbsError;
    }

    const pct = Math.round(((fIdx + 1) / Math.max(1, total)) * (options?.videoAudio ? 75 : 100));
    options?.onProgress?.(pct, `Reconstructing DSB-SC frame ${fIdx + 1}/${total}`);
    if (options?.yieldToUi && fIdx < total - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  let audioRes: FullAudioDsbResult | null = null;
  if (options?.videoAudio) {
    const audioParams: DsbMediaParams = {
      ...params,
      coherent: {
        ...params.coherent,
        lpfCutoffHz: Math.max(1500, params.coherent.lpfCutoffHz),
      },
      costas: {
        ...params.costas,
        iLpfCutoffHz: Math.max(1800, params.costas.iLpfCutoffHz),
        qLpfCutoffHz: Math.max(1800, params.costas.qLpfCutoffHz),
        outputFilterCutoffHz: Math.max(1500, params.costas.outputFilterCutoffHz),
      },
    };
    audioRes = await processFullAudioDsb(
      options.videoAudio,
      'mono',
      options.videoAudio.channels >= 2,
      audioParams,
      {
        yieldToUi: options.yieldToUi,
        abortSignal: options.abortSignal,
        onProgress: (p, msg) =>
          options.onProgress?.(75 + Math.round(p * 0.25), `Video Audio: ${msg}`),
      }
    );
  }

  const count = Math.max(1, total);
  const fpsOrig = videoMeta.targetFps ?? total / Math.max(1e-6, videoMeta.durationSec);
  const lastTs = cohFrames.length > 1 ? cohFrames[cohFrames.length - 1].timestampSec : 0;
  const frameStep = cohFrames.length > 1 ? lastTs / (cohFrames.length - 1) : videoMeta.durationSec;
  const recDur = Math.max(videoMeta.durationSec, lastTs + frameStep);

  const buildCompat = (
    frList: SuperhetVideoFrameResult[],
    audioCompat: FullAudioSuperhetResult | null,
    psnrSum: number,
    ssimSum: number,
    corrSum: number,
    mseSum: number,
    rmseSum: number,
    maeSum: number
  ): FullVideoSuperhetResult => ({
    frames: frList,
    audioResult: audioCompat,
    metrics: {
      fileName: videoMeta.fileName,
      originalDurationSec: videoMeta.durationSec,
      recoveredDurationSec: recDur,
      originalFrameCount: total,
      recoveredFrameCount: frList.length,
      originalFps: fpsOrig,
      recoveredFps: frList.length / Math.max(1e-6, recDur),
      originalResolution: `${videoMeta.extractWidth}×${videoMeta.extractHeight}`,
      recoveredResolution: `${videoMeta.extractWidth}×${videoMeta.extractHeight}`,
      processedFrames: frList.length,
      droppedFrames: 0,
      duplicatedFrames: 0,
      avgMse: mseSum / count,
      avgRmse: rmseSum / count,
      avgPsnrDb: psnrSum / count,
      avgSsim: ssimSum / count,
      avgCorrelation: corrSum / count,
      avgAbsError: maeSum / count,
      hasAudioTrack: Boolean(audioCompat),
      audioDurationSec: audioCompat ? audioCompat.metrics.recoveredDurationSec : null,
      avDurationDiffMs: audioCompat
        ? Math.abs(audioCompat.metrics.recoveredDurationSec - recDur) * 1000
        : null,
      cascadedNoiseFigureDb: 0,
    },
  });

  return {
    coherentVideoCompat: buildCompat(
      cohFrames,
      audioRes?.coherentSuperhetCompat ?? null,
      cohPsnr,
      cohSsim,
      cohCorr,
      cohMse,
      cohRmse,
      cohMae
    ),
    costasVideoCompat: buildCompat(
      costasFrames,
      audioRes?.costasSuperhetCompat ?? null,
      costasPsnr,
      costasSsim,
      costasCorr,
      costasMse,
      costasRmse,
      costasMae
    ),
    metrics: {
      fileName: videoMeta.fileName,
      originalDurationSec: videoMeta.durationSec,
      recoveredDurationSec: recDur,
      originalFrameCount: total,
      processedFrames: cohFrames.length,
      coherentAvgPsnrDb: cohPsnr / count,
      coherentAvgSsim: cohSsim / count,
      coherentAvgCorrelation: cohCorr / count,
      costasAvgPsnrDb: costasPsnr / count,
      costasAvgSsim: costasSsim / count,
      costasAvgCorrelation: costasCorr / count,
      costasLockedFrames,
      hasAudioTrack: Boolean(audioRes),
    },
  };
}
