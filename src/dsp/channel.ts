import { fftInPlace, nextPowerOfTwo } from './fft';
import { computeHilbertTransform } from './hilbert';

export type ChannelMode = 'ideal' | 'impaired';

export interface ChannelResult {
  received: Float64Array;
  noise: Float64Array;
  transmittedPowerW: number;
  attenuatedSignalPowerW: number;
  noisePowerW: number;
  measuredSnrDb: number;
}

export const BOLTZMANN_K = 1.380649e-23;

export interface ChannelConfig {
  mode?: ChannelMode;
  gain?: number; // Linear gain g (attenuation < 1, amplification > 1), default 1.0
  noiseEnabled?: boolean; // Enable AWGN, default true unless mode === 'ideal'
  snrDb?: number; // Target AWGN SNR in dB, default 25
  awgnMode?: 'snr' | 'power'; // Configure AWGN by target SNR (dB) or explicit noise power (W)
  awgnPowerW?: number; // Explicit AWGN variance/power when awgnMode === 'power'
  // Thermal Noise: N = k * T * B
  thermalNoiseEnabled?: boolean;
  temperatureK?: number; // System noise temperature T in Kelvin (default 290 K)
  noiseBandwidthHz?: number; // Noise equivalent bandwidth B in Hz
  thermalLoadOhms?: number; // Reference impedance R (default 50 Ohm)
  thermalPreampGainDb?: number; // Front-end voltage gain (dB) scaling kTB onto waveform (0 dB = true physical nV/uV level, higher dB brings thermal floor onto V scale)
  // Impulse Noise
  impulseNoiseEnabled?: boolean;
  impulseAmplitude?: number; // Peak impulse amplitude (V)
  impulseProbability?: number; // Per-sample onset probability [0..0.1]
  impulseRatePerSec?: number; // Impulse occurrence rate (pulses/sec) when probability is omitted
  impulseDurationMs?: number; // Impulse duration in milliseconds
  // Narrowband Interference
  narrowbandInterfererEnabled?: boolean;
  narrowbandFreqHz?: number;
  narrowbandAmplitude?: number;
  narrowbandPhaseDeg?: number;
  noiseSeed?: number; // Deterministic PRNG seed
  fs?: number; // Sampling rate (Hz), required when BW limit / phase / freq-selective active
  isBaseband?: boolean; // True for baseband signals (cutoff 0..B), false for passband centered at centerFreqHz
  centerFreqHz?: number; // Carrier center frequency fc (Hz) for passband signals
  bandwidthLimitEnabled?: boolean; // Enable channel passband/lowpass bandwidth limit
  bandwidthHz?: number; // Total passband width (Hz) for RF or cutoff (Hz) for baseband
  phaseDistortionDeg?: number; // Channel phase shift/distortion in degrees
  freqOffsetHz?: number; // Channel carrier frequency drift in Hz
  freqSelectiveEnabled?: boolean; // Enable frequency-selective tilt / multipath notch
  freqSelectiveTiltDb?: number; // Spectral tilt across passband (dB), e.g. -8 to +8
  freqSelectiveNotchDepthDb?: number; // Multipath notch depth (dB), 0 to 24
  freqSelectiveNotchOffsetHz?: number; // Notch offset from fc (RF) or absolute Hz (baseband)
}

export interface ExtendedChannelResult extends ChannelResult {
  mode: ChannelMode;
  cleanChannelSignal: Float64Array;
  thermalNoise: Float64Array;
  awgnNoise: Float64Array;
  impulseNoise: Float64Array;
  narrowbandInterference: Float64Array;
  combinedNoise: Float64Array;
  thermalTheoreticalPowerW: number;
  thermalNoisePowerDbm: number;
  thermalNoisePowerW: number;
  awgnPowerW: number;
  impulsePowerW: number;
  interferencePowerW: number;
  inputSnrDb: number;
  outputSnrDb: number;
  effectiveGain: number;
  effectiveBandwidthHz: number;
  responseFreqsHz: Float64Array;
  responseMag: Float64Array;
  responseMagDb: Float64Array;
  phaseDistortionDeg: number;
  hasBandwidthLimit: boolean;
  hasPhaseDistortion: boolean;
  hasFreqSelective: boolean;
  afterGainSignal: Float64Array;
  afterBandwidthSignal: Float64Array;
  afterPhaseSignal: Float64Array;
  afterAwgnSignal: Float64Array;
  afterThermalSignal: Float64Array;
  afterImpulseSignal: Float64Array;
  afterInterferenceSignal: Float64Array;
}

/**
 * Deterministic PRNG (Mulberry32) so tests and sliders stay reproducible
 * when seed is specified, or random when seed is omitted.
 */
function createRng(seed?: number): () => number {
  if (seed === undefined) {
    return () => Math.random();
  }
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates zero-mean AWGN and applies channel attenuation g:
 *   r(t) = g * s(t) + n(t)
 * Noise variance is calibrated to achieve target SNR(dB) = 10*log10(P_rx_sig / P_noise).
 */
export function applyAWGNChannel(
  transmitted: Float64Array,
  gain: number,
  targetSnrDb: number,
  seed?: number
): ChannelResult {
  const N = transmitted.length;
  const g = Math.max(0.01, gain);
  const rand = createRng(seed);

  let sumTxSq = 0;
  for (let i = 0; i < N; i++) {
    sumTxSq += transmitted[i] * transmitted[i];
  }
  const transmittedPowerW = N > 0 ? sumTxSq / N : 0;
  const attenuatedSignalPowerW = g * g * transmittedPowerW;

  const targetLinearSnr = Math.pow(10, targetSnrDb / 10);
  const targetNoiseVar =
    targetLinearSnr > 0 ? attenuatedSignalPowerW / targetLinearSnr : 0;
  const sigma = Math.sqrt(Math.max(0, targetNoiseVar));

  const received = new Float64Array(N);
  const noise = new Float64Array(N);

  let sumNoiseSq = 0;
  for (let i = 0; i < N; i += 2) {
    // Box-Muller transform for independent standard normal variables
    const u1 = Math.max(1e-12, rand());
    const u2 = rand();
    const mag = sigma * Math.sqrt(-2 * Math.log(u1));
    const z0 = mag * Math.cos(2 * Math.PI * u2);
    const z1 = mag * Math.sin(2 * Math.PI * u2);

    noise[i] = z0;
    received[i] = g * transmitted[i] + z0;
    sumNoiseSq += z0 * z0;

    if (i + 1 < N) {
      noise[i + 1] = z1;
      received[i + 1] = g * transmitted[i + 1] + z1;
      sumNoiseSq += z1 * z1;
    }
  }

  const noisePowerW = N > 0 ? sumNoiseSq / N : 0;
  const measuredSnrDb =
    noisePowerW > 1e-18 && attenuatedSignalPowerW > 0
      ? 10 * Math.log10(attenuatedSignalPowerW / noisePowerW)
      : Infinity;

  return {
    received,
    noise,
    transmittedPowerW,
    attenuatedSignalPowerW,
    noisePowerW,
    measuredSnrDb,
  };
}

/**
 * Full physical communication channel model supporting:
 * - Ideal (lossless, noise-free, infinite bandwidth, flat phase/magnitude)
 * - Linear gain / attenuation & amplification
 * - Smooth 6th-order Butterworth bandwidth limitation (baseband lowpass or RF bandpass)
 * - Frequency-selective passband tilt and multipath spectral notch
 * - Channel phase distortion (conjugate-symmetric analytic rotation)
 * - Channel frequency drift
 * - Calibrated AWGN n(t)
 * Returns time waveforms AND channel frequency response |H_ch(f)|.
 */
export function applyCommunicationChannel(
  transmitted: Float64Array,
  config: ChannelConfig = {}
): ExtendedChannelResult {
  const N = transmitted.length;
  const mode: ChannelMode = config.mode ?? 'impaired';
  const fs = Math.max(1, config.fs ?? 1000);
  const isBaseband = config.isBaseband ?? false;
  const centerFreqHz = Math.max(0, config.centerFreqHz ?? 0);

  let sumTxSq = 0;
  for (let i = 0; i < N; i++) {
    sumTxSq += transmitted[i] * transmitted[i];
  }
  const transmittedPowerW = N > 0 ? sumTxSq / N : 0;

  // Build frequency response grid
  const fftN = Math.max(64, nextPowerOfTwo(N));
  const halfN = fftN >> 1;
  const singleLen = halfN + 1;
  const df = fs / fftN;

  // For lightweight UI plotting while preserving fine spectral resolution, use all bins up to 1025 or downsample
  const respStep = singleLen > 1025 ? Math.ceil(singleLen / 1024) : 1;
  const respLen = Math.ceil(singleLen / respStep);
  const responseFreqsHz = new Float64Array(respLen);
  const responseMag = new Float64Array(respLen);
  const responseMagDb = new Float64Array(respLen);

  if (mode === 'ideal' || N === 0) {
    const cleanChannelSignal = new Float64Array(transmitted);
    const received = new Float64Array(transmitted);
    const noise = new Float64Array(N);
    for (let i = 0, k = 0; i < respLen && k < singleLen; i++, k += respStep) {
      responseFreqsHz[i] = k * df;
      responseMag[i] = 1;
      responseMagDb[i] = 0;
    }
    const tempK = Math.max(1, config.temperatureK ?? 290);
    const noiseBw = Math.max(1, config.noiseBandwidthHz ?? fs * 0.5);
    const thermW = BOLTZMANN_K * tempK * noiseBw;
    const thermDbm = 10 * Math.log10(Math.max(1e-30, thermW)) + 30;
    return {
      mode: 'ideal',
      received,
      noise,
      cleanChannelSignal,
      thermalNoise: new Float64Array(N),
      awgnNoise: new Float64Array(N),
      impulseNoise: new Float64Array(N),
      narrowbandInterference: new Float64Array(N),
      combinedNoise: new Float64Array(N),
      thermalTheoreticalPowerW: thermW,
      thermalNoisePowerDbm: thermDbm,
      thermalNoisePowerW: 0,
      awgnPowerW: 0,
      impulsePowerW: 0,
      interferencePowerW: 0,
      inputSnrDb: Infinity,
      outputSnrDb: Infinity,
      transmittedPowerW,
      attenuatedSignalPowerW: transmittedPowerW,
      noisePowerW: 0,
      measuredSnrDb: Infinity,
      effectiveGain: 1,
      effectiveBandwidthHz: Infinity,
      responseFreqsHz,
      responseMag,
      responseMagDb,
      phaseDistortionDeg: 0,
      hasBandwidthLimit: false,
      hasPhaseDistortion: false,
      hasFreqSelective: false,
      afterGainSignal: new Float64Array(transmitted),
      afterBandwidthSignal: new Float64Array(transmitted),
      afterPhaseSignal: new Float64Array(transmitted),
      afterAwgnSignal: new Float64Array(transmitted),
      afterThermalSignal: new Float64Array(transmitted),
      afterImpulseSignal: new Float64Array(transmitted),
      afterInterferenceSignal: new Float64Array(transmitted),
    };
  }

  const g = Math.max(0.01, config.gain ?? 1.0);
  const hasBandwidthLimit = Boolean(
    config.bandwidthLimitEnabled &&
      config.bandwidthHz !== undefined &&
      config.bandwidthHz > 0
  );
  const effectiveBandwidthHz = hasBandwidthLimit
    ? Math.max(0.25, config.bandwidthHz!)
    : Infinity;
  const phaseDistortionDeg = config.phaseDistortionDeg ?? 0;
  const hasPhaseDistortion = Math.abs(phaseDistortionDeg) > 1e-4;
  const freqOffsetHz = config.freqOffsetHz ?? 0;
  const tiltDb = config.freqSelectiveTiltDb ?? 0;
  const notchDepthDb = Math.max(0, config.freqSelectiveNotchDepthDb ?? 0);
  const hasFreqSelective = Boolean(
    config.freqSelectiveEnabled &&
      (Math.abs(tiltDb) > 1e-3 || notchDepthDb > 1e-3)
  );

  // Helper to evaluate |H_ch(f)| at any non-negative frequency f >= 0
  const evalMagResponse = (fAbs: number): number => {
    let mag = g;

    if (hasBandwidthLimit) {
      if (isBaseband || centerFreqHz <= 0) {
        const fcCut = Math.max(0.25, effectiveBandwidthHz);
        const ratio = fAbs / fcCut;
        mag *= 1 / Math.sqrt(1 + Math.pow(ratio, 12));
      } else {
        const halfBw = Math.max(0.5, effectiveBandwidthHz * 0.5);
        const ratio = Math.abs(fAbs - centerFreqHz) / halfBw;
        mag *= 1 / Math.sqrt(1 + Math.pow(ratio, 12));
      }
    }

    if (hasFreqSelective) {
      if (isBaseband || centerFreqHz <= 0) {
        const refSpan = hasBandwidthLimit
          ? effectiveBandwidthHz
          : Math.max(5, fs * 0.25);
        const u = Math.max(-1, Math.min(1, (2 * fAbs) / refSpan - 1));
        mag *= Math.pow(10, (0.5 * tiltDb * u) / 20);
        if (notchDepthDb > 0) {
          const notchHz = Math.abs(config.freqSelectiveNotchOffsetHz ?? refSpan * 0.45);
          const notchW = Math.max(0.5, 0.12 * refSpan);
          const d = (fAbs - notchHz) / notchW;
          const attDb = -notchDepthDb * Math.exp(-d * d);
          mag *= Math.pow(10, attDb / 20);
        }
      } else {
        const halfSpan = hasBandwidthLimit
          ? Math.max(2, effectiveBandwidthHz * 0.5)
          : Math.max(5, centerFreqHz * 0.35);
        const u = Math.max(-1, Math.min(1, (fAbs - centerFreqHz) / halfSpan));
        mag *= Math.pow(10, (0.5 * tiltDb * u) / 20);
        if (notchDepthDb > 0) {
          const notchHz =
            centerFreqHz + (config.freqSelectiveNotchOffsetHz ?? halfSpan * 0.35);
          const notchW = Math.max(0.5, 0.18 * halfSpan);
          const d = (fAbs - notchHz) / notchW;
          const attDb = -notchDepthDb * Math.exp(-d * d);
          mag *= Math.pow(10, attDb / 20);
        }
      }
    }

    return mag;
  };

  for (let i = 0, k = 0; i < respLen && k < singleLen; i++, k += respStep) {
    const fHz = k * df;
    const m = evalMagResponse(fHz);
    responseFreqsHz[i] = fHz;
    responseMag[i] = m;
    responseMagDb[i] = 20 * Math.log10(Math.max(m, 1e-6));
  }

  // Apply frequency-domain channel filtering + phase distortion when any linear filter/phase effect is active
  let cleanChannelSignal: Float64Array;
  const needsSpectralOp =
    hasBandwidthLimit || hasPhaseDistortion || hasFreqSelective;

  if (!needsSpectralOp) {
    cleanChannelSignal = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      cleanChannelSignal[i] = g * transmitted[i];
    }
  } else {
    const re = new Float64Array(fftN);
    const im = new Float64Array(fftN);
    for (let i = 0; i < N; i++) {
      re[i] = transmitted[i];
    }
    fftInPlace(re, im, false);

    const thetaRad = (phaseDistortionDeg * Math.PI) / 180;
    const cosPos = Math.cos(-thetaRad);
    const sinPos = Math.sin(-thetaRad);

    // DC (k = 0)
    const mag0 = evalMagResponse(0);
    re[0] *= mag0;
    im[0] *= mag0;

    // Nyquist (k = halfN)
    const magNyq = evalMagResponse(halfN * df);
    re[halfN] *= magNyq;
    im[halfN] *= magNyq;

    // Positive & conjugate negative frequencies
    for (let k = 1; k < halfN; k++) {
      const magK = evalMagResponse(k * df);
      const rPos = re[k];
      const iPos = im[k];
      if (hasPhaseDistortion) {
        re[k] = magK * (rPos * cosPos - iPos * sinPos);
        im[k] = magK * (rPos * sinPos + iPos * cosPos);
      } else {
        re[k] = magK * rPos;
        im[k] = magK * iPos;
      }

      const kNeg = fftN - k;
      const rNeg = re[kNeg];
      const iNeg = im[kNeg];
      if (hasPhaseDistortion) {
        // Conjugate rotation e^{+j theta} for negative frequencies preserves real output
        re[kNeg] = magK * (rNeg * cosPos + iNeg * sinPos);
        im[kNeg] = magK * (-rNeg * sinPos + iNeg * cosPos);
      } else {
        re[kNeg] = magK * rNeg;
        im[kNeg] = magK * iNeg;
      }
    }

    fftInPlace(re, im, true);
    cleanChannelSignal = re.slice(0, N);
  }

  // Sequential linear front-end snapshots: Gain -> Bandwidth -> Phase/FreqSelective
  const afterGainSignal = new Float64Array(N);
  for (let i = 0; i < N; i++) afterGainSignal[i] = g * transmitted[i];

  let afterBandwidthSignal: Float64Array;
  if (!hasBandwidthLimit) {
    afterBandwidthSignal = new Float64Array(afterGainSignal);
  } else {
    const bwRe = new Float64Array(fftN);
    const bwIm = new Float64Array(fftN);
    bwRe.set(afterGainSignal);
    fftInPlace(bwRe, bwIm, false);
    const evalBwOnly = (fAbs: number): number => {
      if (isBaseband || centerFreqHz <= 0) {
        const fcCut = Math.max(0.25, effectiveBandwidthHz);
        return 1 / Math.sqrt(1 + Math.pow(fAbs / fcCut, 12));
      }
      const halfBw = Math.max(0.5, effectiveBandwidthHz * 0.5);
      return 1 / Math.sqrt(1 + Math.pow(Math.abs(fAbs - centerFreqHz) / halfBw, 12));
    };
    bwRe[0] *= evalBwOnly(0);
    bwIm[0] *= evalBwOnly(0);
    bwRe[halfN] *= evalBwOnly(halfN * df);
    bwIm[halfN] *= evalBwOnly(halfN * df);
    for (let k = 1; k < halfN; k++) {
      const m = evalBwOnly(k * df);
      bwRe[k] *= m;
      bwIm[k] *= m;
      bwRe[fftN - k] *= m;
      bwIm[fftN - k] *= m;
    }
    fftInPlace(bwRe, bwIm, true);
    afterBandwidthSignal = bwRe.slice(0, N);
  }

  // Optional frequency offset (analytic single-sideband frequency drift)
  if (Math.abs(freqOffsetHz) > 1e-6) {
    const hilb = computeHilbertTransform(cleanChannelSignal);
    const shifted = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const ang = 2 * Math.PI * freqOffsetHz * (i / fs);
      shifted[i] =
        cleanChannelSignal[i] * Math.cos(ang) - hilb[i] * Math.sin(ang);
    }
    cleanChannelSignal = shifted;
  }
  const afterPhaseSignal = new Float64Array(cleanChannelSignal);

  // Compute attenuated / filtered signal power before additive noise
  let sumCleanSq = 0;
  for (let i = 0; i < N; i++) {
    sumCleanSq += cleanChannelSignal[i] * cleanChannelSignal[i];
  }
  const attenuatedSignalPowerW = N > 0 ? sumCleanSq / N : 0;

  // Individual additive noise & interference buffers
  const thermalNoise = new Float64Array(N);
  const awgnNoise = new Float64Array(N);
  const impulseNoise = new Float64Array(N);
  const narrowbandInterference = new Float64Array(N);
  const combinedNoise = new Float64Array(N);
  const received = new Float64Array(N);

  const seedBase = config.noiseSeed;
  const randThermal = createRng(seedBase !== undefined ? seedBase + 17 : undefined);
  const randImpulse = createRng(seedBase !== undefined ? seedBase + 53 : undefined);

  // 1) Thermal Noise: N = k * T * B
  const tempK = Math.max(1, config.temperatureK ?? 290);
  const noiseBw = Math.max(
    1,
    config.noiseBandwidthHz ?? (hasBandwidthLimit ? effectiveBandwidthHz : fs * 0.5)
  );
  const thermalTheoreticalPowerW = BOLTZMANN_K * tempK * noiseBw;
  const thermalNoisePowerDbm =
    10 * Math.log10(Math.max(1e-30, thermalTheoreticalPowerW)) + 30;
  const thermalPreampLin = Math.pow(10, (config.thermalPreampGainDb ?? 0) / 20);
  const thermalLoadOhms = Math.max(1, config.thermalLoadOhms ?? 50);
  const thermalSigmaV = config.thermalNoiseEnabled
    ? Math.sqrt(thermalTheoreticalPowerW * thermalLoadOhms) * thermalPreampLin
    : 0;

  let sumThermSq = 0;
  if (config.thermalNoiseEnabled && thermalSigmaV > 0) {
    for (let i = 0; i < N; i += 2) {
      const u1 = Math.max(1e-12, randThermal());
      const u2 = randThermal();
      const mag = thermalSigmaV * Math.sqrt(-2 * Math.log(u1));
      const n0 = mag * Math.cos(2 * Math.PI * u2);
      thermalNoise[i] = n0;
      sumThermSq += n0 * n0;
      if (i + 1 < N) {
        const n1 = mag * Math.sin(2 * Math.PI * u2);
        thermalNoise[i + 1] = n1;
        sumThermSq += n1 * n1;
      }
    }
  }
  const thermalNoisePowerW = N > 0 ? sumThermSq / N : 0;

  // 2) AWGN
  const noiseEnabled = config.noiseEnabled ?? true;
  let awgnPowerW = 0;
  if (noiseEnabled) {
    if (config.awgnMode === 'power' && config.awgnPowerW !== undefined) {
      const targetAwgnPow = Math.max(0, config.awgnPowerW);
      const randAwgn = createRng(seedBase);
      const sigma = Math.sqrt(targetAwgnPow);
      let sSq = 0;
      for (let i = 0; i < N; i += 2) {
        const u1 = Math.max(1e-12, randAwgn());
        const u2 = randAwgn();
        const mag = sigma * Math.sqrt(-2 * Math.log(u1));
        const z0 = mag * Math.cos(2 * Math.PI * u2);
        awgnNoise[i] = z0;
        sSq += z0 * z0;
        if (i + 1 < N) {
          const z1 = mag * Math.sin(2 * Math.PI * u2);
          awgnNoise[i + 1] = z1;
          sSq += z1 * z1;
        }
      }
      awgnPowerW = N > 0 ? sSq / N : 0;
    } else {
      const targetSnrDb = config.snrDb ?? 25;
      const awgn = applyAWGNChannel(cleanChannelSignal, 1.0, targetSnrDb, seedBase);
      awgnNoise.set(awgn.noise);
      awgnPowerW = awgn.noisePowerW;
    }
  }

  // 3) Impulse Noise (random bursts with amplitude, occurrence probability/rate, duration)
  let impulsePowerW = 0;
  if (config.impulseNoiseEnabled) {
    const impAmp = Math.max(0, config.impulseAmplitude ?? 1.5);
    const impDurSamples = Math.max(
      1,
      Math.round(((config.impulseDurationMs ?? 2.0) / 1000) * fs)
    );
    const pOnset =
      config.impulseProbability !== undefined
        ? Math.max(0, Math.min(0.25, config.impulseProbability))
        : Math.max(0, Math.min(0.25, (config.impulseRatePerSec ?? 12) / fs));

    let remaining = 0;
    let activeVal = 0;
    let sumImpSq = 0;
    for (let i = 0; i < N; i++) {
      if (remaining > 0) {
        impulseNoise[i] = activeVal;
        remaining--;
      } else if (randImpulse() < pOnset) {
        const sign = randImpulse() < 0.5 ? -1 : 1;
        activeVal = sign * impAmp * (0.65 + 0.35 * randImpulse());
        impulseNoise[i] = activeVal;
        remaining = Math.max(0, impDurSamples - 1);
      }
      sumImpSq += impulseNoise[i] * impulseNoise[i];
    }
    impulsePowerW = N > 0 ? sumImpSq / N : 0;
  }

  // 4) Narrowband Interference
  let interferencePowerW = 0;
  if (config.narrowbandInterfererEnabled) {
    const fInt = Math.max(0.5, config.narrowbandFreqHz ?? (centerFreqHz > 0 ? centerFreqHz + 15 : 15));
    const ampInt = Math.max(0, config.narrowbandAmplitude ?? 0.5);
    const phaseIntRad = ((config.narrowbandPhaseDeg ?? 0) * Math.PI) / 180;
    let sumIntSq = 0;
    for (let i = 0; i < N; i++) {
      const v = ampInt * Math.cos(2 * Math.PI * fInt * (i / fs) + phaseIntRad);
      narrowbandInterference[i] = v;
      sumIntSq += v * v;
    }
    interferencePowerW = N > 0 ? sumIntSq / N : 0;
  }

  // Combine all noise/interference components sequentially and cumulatively
  const afterAwgnSignal = new Float64Array(N);
  const afterThermalSignal = new Float64Array(N);
  const afterImpulseSignal = new Float64Array(N);
  const afterInterferenceSignal = new Float64Array(N);

  let sumTotalNoiseSq = 0;
  for (let i = 0; i < N; i++) {
    const sAwgn = cleanChannelSignal[i] + awgnNoise[i];
    const sTherm = sAwgn + thermalNoise[i];
    const sImp = sTherm + impulseNoise[i];
    const sInt = sImp + narrowbandInterference[i];

    afterAwgnSignal[i] = sAwgn;
    afterThermalSignal[i] = sTherm;
    afterImpulseSignal[i] = sImp;
    afterInterferenceSignal[i] = sInt;

    const nTot =
      thermalNoise[i] + awgnNoise[i] + impulseNoise[i] + narrowbandInterference[i];
    combinedNoise[i] = nTot;
    received[i] = cleanChannelSignal[i] + nTot;
    sumTotalNoiseSq += nTot * nTot;
  }

  const totalNoisePowerW = N > 0 ? sumTotalNoiseSq / N : 0;
  const outputSnrDb =
    totalNoisePowerW > 1e-30 && attenuatedSignalPowerW > 0
      ? 10 * Math.log10(attenuatedSignalPowerW / totalNoisePowerW)
      : Infinity;
  // Input SNR before channel loss/filtering relative to active noise floor (or ideal Infinity if clean TX)
  const inputSnrDb =
    totalNoisePowerW > 1e-30 && transmittedPowerW > 0
      ? 10 * Math.log10(transmittedPowerW / totalNoisePowerW)
      : Infinity;

  return {
    mode: 'impaired',
    received,
    noise: combinedNoise,
    cleanChannelSignal,
    thermalNoise,
    awgnNoise,
    impulseNoise,
    narrowbandInterference,
    combinedNoise,
    thermalTheoreticalPowerW,
    thermalNoisePowerDbm,
    thermalNoisePowerW,
    awgnPowerW,
    impulsePowerW,
    interferencePowerW,
    inputSnrDb,
    outputSnrDb,
    transmittedPowerW,
    attenuatedSignalPowerW,
    noisePowerW: totalNoisePowerW,
    measuredSnrDb: outputSnrDb,
    effectiveGain: g,
    effectiveBandwidthHz,
    responseFreqsHz,
    responseMag,
    responseMagDb,
    phaseDistortionDeg,
    hasBandwidthLimit,
    hasPhaseDistortion,
    hasFreqSelective,
    afterGainSignal,
    afterBandwidthSignal,
    afterPhaseSignal,
    afterAwgnSignal,
    afterThermalSignal,
    afterImpulseSignal,
    afterInterferenceSignal,
  };
}
