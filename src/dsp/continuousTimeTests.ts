import {
  computeContinuousFourierTransform,
  computeContinuousHilbert,
  generateCTSignal,
  type CTSignalParams,
} from './continuousTime';
import { applyCommunicationChannel } from './channel';
import { simulateCtTransmissionStage } from './ctMessageAdapter';
import {
  computeSampledArrayCTFT,
  computeSampledArrayHilbert,
  extractAudioInterval,
  extractFrameScanline,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
} from './mediaInputs';
import {
  computeFourierSeries,
  computeSampledFourierSeries,
  reconstructVideoFrameFourierSeries,
} from './fourierSeries';
import { extractPeriodicAudioSegment } from './mediaTransforms';
import { computePerformanceComparison } from './performance';
import {
  analyzeNyquistSampling,
  buildUnifiedSignalPipeline,
  type InteractiveDftConfig,
} from './nyquistSampling';
import {
  createDefaultSuperhetParams,
  simulateSuperheterodyneLink,
} from './superheterodyne';
import type { VerificationResult } from './types';

export interface CTTestReportRow extends VerificationResult {
  inputParams: string;
  acceptanceCriteria: string;
  status: 'PASS' | 'FAIL' | 'NOT TESTED';
}

const BASE_CT_PARAMS: CTSignalParams = {
  signalType: 'cosine',
  amplitude: 1.0,
  frequencyHz: 5.0,
  phaseDeg: 0,
  timeShiftSec: 0,
  dcOffset: 0,
  expRate: -2.0,
  causalExponential: true,
  durationSec: 2.0,
  impulseWidthSec: 0.02,
  pulseWidthSec: 0.2,
  comp1: {
    enabled: true,
    type: 'cosine',
    amplitude: 1.0,
    frequencyHz: 5.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  comp2: {
    enabled: true,
    type: 'cosine',
    amplitude: 0.5,
    frequencyHz: 10.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  comp3: {
    enabled: false,
    type: 'cosine',
    amplitude: 0,
    frequencyHz: 1.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  maxFreqHz: 10.0,
};

function sinc(x: number): number {
  if (Math.abs(x) < 1e-12) return 1.0;
  return Math.sin(Math.PI * x) / (Math.PI * x);
}

export function createNotTestedCTReport(): CTTestReportRow[] {
  const specs: Array<{
    id: string;
    name: string;
    category: string;
    inputParams: string;
    theoretical: string;
    acceptanceCriteria: string;
  }> = [
    {
      id: 'CT-01',
      name: 'Sinusoidal Signal Generation',
      category: 'Signal Generation',
      inputParams: 'A = 2 V, f = 5 Hz, φ = 0°, DC = 0 V, T = 2.0 s',
      theoretical: 'x(t) = 2cos(2π·5t); A = 2.000 V, f = 5.00 Hz, φ = 0.0°',
      acceptanceCriteria: 'ΔA < 1e-6 V, Δf < 0.05 Hz, Δφ < 0.5°, max|Δx| < 1e-12 V',
    },
    {
      id: 'CT-02',
      name: 'Exponential Signal Generation',
      category: 'Signal Generation',
      inputParams: 'x(t) = 3e^(−2t)u(t), T = 4.0 s',
      theoretical: 'x(t<0) = 0, x(0) = 3.000 V, x(0.5) = 1.1036 V, x(1.0) = 0.4060 V',
      acceptanceCriteria: 'x(t<0) = 0, |x(0)−3| < 1e-9 V, max|Δx| < 1e-12 V',
    },
    {
      id: 'CT-03',
      name: 'Unit Step Signal',
      category: 'Signal Generation',
      inputParams: 'x(t) = 2u(t−1), T = 4.0 s (t ∈ [−2, 2] s)',
      theoretical: 'x(t<1) = 0 V, x(t>1) = 2.000 V, transition at t₀ = 1.000 s',
      acceptanceCriteria: '|x(t<1)| = 0, |x(t>1)−2| < 1e-12 V, |t_trans−1| < 0.005 s',
    },
    {
      id: 'CT-04',
      name: 'Ramp Signal',
      category: 'Signal Generation',
      inputParams: 'x(t) = 3t·u(t), T = 4.0 s (t ∈ [−2, 2] s)',
      theoretical: 'x(t≤0) = 0 V, linear for t ≥ 0 with slope 3.000 V/s',
      acceptanceCriteria: 'max|x(t≤0)| = 0, |slope−3.0| < 1e-9 V/s, max|Δx| < 1e-12 V',
    },
    {
      id: 'CT-05',
      name: 'Composite Signal Generation',
      category: 'Signal Generation',
      inputParams: 'x(t) = cos(2π·5t) + 0.5cos(2π·10t), T = 2.0 s',
      theoretical: 'Exact linear sum; x(0) = 1.500 V',
      acceptanceCriteria: '|x(0)−1.5| < 1e-12 V, max|Δx| < 1e-12 V',
    },
    {
      id: 'CT-06',
      name: 'Fourier Transform of a Sinusoidal Signal',
      category: 'Fourier Transform',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, f ∈ [−10, 10] Hz',
      theoretical: 'Peaks at ±5.00 Hz; finite-window |X(±5)| = A·T/2 = 1.000 V·s, Im ≈ 0',
      acceptanceCriteria: '|f_peak± ± 5| < 0.05 Hz, ||X(±5)|−1.0| < 0.01 V·s, |Im| < 1e-4 V·s',
    },
    {
      id: 'CT-07',
      name: 'Fourier Transform of an Exponential Signal',
      category: 'Fourier Transform',
      inputParams: 'x(t) = e^(−2t)u(t), a = 2, T = 8.0 s, f ∈ [−10, 10] Hz',
      theoretical: 'X(f) = 1/(2 + j2πf); |X(0)| = 0.5000 V·s',
      acceptanceCriteria: 'max |X_num(f) − 1/(2+j2πf)| < 0.01 V·s (truncation + quadrature)',
    },
    {
      id: 'CT-08',
      name: 'Fourier Transform of a Rectangular Pulse',
      category: 'Fourier Transform',
      inputParams: 'A = 1 V, pulse width τ = 0.2 s centered at 0, T_win = 2.0 s',
      theoretical: 'X(f) = 0.2 sinc(0.2f); |X(0)| = 0.2000 V·s, zeros at ±5 Hz, ±10 Hz',
      acceptanceCriteria: 'max|Δ|X|| < 0.003 V·s, |X(±5)| < 0.002 V·s, |X(±10)| < 0.002 V·s',
    },
    {
      id: 'CT-09',
      name: 'Hilbert Transform of a Cosine Signal',
      category: 'Hilbert Transform',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'H{x(t)} = sin(2π·5t); A = 1.000 V, f = 5.00 Hz, phase shift = −90.0°',
      acceptanceCriteria: 'max|H_num − sin(2π·5t)| < 0.01 V, |Δφ + 90°| < 0.5°',
    },
    {
      id: 'CT-10',
      name: 'Analytic Signal Generation',
      category: 'Analytic Signal',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'z(t) = cos(2π·5t) + j sin(2π·5t); |z(t)| = 1.000 V',
      acceptanceCriteria: 'max|Re{z}−cos| < 1e-12 V, max|Im{z}−sin| < 0.01 V, max||z|−1| < 0.01 V',
    },
    {
      id: 'CT-11',
      name: 'Instantaneous Amplitude and Phase',
      category: 'Analytic Signal',
      inputParams: 'x(t) = 2cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'Envelope |z(t)| = 2.000 V; unwrapped phase 2π·5t (1800°/s, fi = 5.00 Hz)',
      acceptanceCriteria: 'max||z|−2.0| < 0.01 V, max|Δθ_rel| < 0.5°, max|fi−5.0| < 0.05 Hz',
    },
    {
      id: 'CT-12',
      name: 'Hilbert Transform of a Composite Signal',
      category: 'Hilbert Transform',
      inputParams: 'x(t) = cos(2π·5t) + 0.5cos(2π·10t), T = 2.0 s, N = 801',
      theoretical: 'H{x(t)} = sin(2π·5t) + 0.5sin(2π·10t)',
      acceptanceCriteria: 'max|H_num − (sin(2π·5t) + 0.5sin(2π·10t))| < 0.015 V',
    },
    {
      id: 'CT-13',
      name: 'Audio Channel & Interval Waveform Extraction',
      category: 'Audio Input',
      inputParams: 'Stereo audio (44.1 kHz, 1.5 s), Left/Right/Mono interval [0.20, 0.25] s',
      theoretical: 'x_mono[n] = 0.5(x_L[n] + x_R[n]), L≠R, interval length = 2205 samples',
      acceptanceCriteria: 'max|x_mono − 0.5(L+R)| < 1e-6, exact duration = 0.050 s',
    },
    {
      id: 'CT-14',
      name: 'Fourier & Hilbert Transforms of Audio Signal',
      category: 'Audio Transforms',
      inputParams: 'Left audio channel (440 Hz + 880 Hz), interval [0.20, 0.25] s',
      theoretical: 'CTFT peaks near ±440 & ±880 Hz; analytic signal |z(t)| traces audio envelope',
      acceptanceCriteria: 'Peak near ±440 Hz (±15 Hz), |z(t)| ≥ |x(t)| across all samples',
    },
    {
      id: 'CT-15',
      name: 'Video Frame & Scanline Luminance/RGB Extraction',
      category: 'Video Input',
      inputParams: '160×120 RGBA frame, horizontal row y=30 & vertical col x=80',
      theoretical: 'Y = 0.299R + 0.587G + 0.114B across 160 horizontal / 120 vertical pixels',
      acceptanceCriteria: 'max|Y_meas − (0.299R+0.587G+0.114B)| < 1e-12, exact scan lengths 160 & 120',
    },
    {
      id: 'CT-16',
      name: 'Fourier & Hilbert Transforms of Video Scanline',
      category: 'Video Transforms',
      inputParams: 'Horizontal luminance scanline over spatial grating row y=80 (4 cycles/scan)',
      theoretical: 'CTFT peaks near ±4.0 cycles/scan; Hilbert envelope |z(u)| smooth',
      acceptanceCriteria: 'Dominant spatial peaks at ±4.0 ± 0.5 cycles/scan, |z(u)| ≥ |x(u)|',
    },
    {
      id: 'CT-17',
      name: 'CT TX → AWGN Channel → RX Link Recovery',
      category: 'Channel & Link',
      inputParams: 'x(t)=2cos(2π·5t) via Baseband, AM, DSB-SC & SSB-USB (fc=80Hz, SNR=30dB)',
      theoretical: 'AGC + LPF recovery achieves ρ ≥ 0.96 & Output SNR ≥ 16 dB across all 4 modes',
      acceptanceCriteria: 'All 4 TX modes achieve ρ ≥ 0.96 and Output SNR ≥ 16 dB',
    },
    {
      id: 'CT-18',
      name: 'CT Channel SNR & MSE Degradation Sensitivity',
      category: 'Performance Metrics',
      inputParams: 'DSB-SC link at 32 dB SNR vs 5 dB SNR (g = 0.6, AGC on)',
      theoretical: 'High-SNR Output SNR exceeds Low-SNR by ≥ 15 dB and Low-SNR RMSE > High-SNR RMSE',
      acceptanceCriteria: 'ΔOutSNR ≥ 15 dB & RMSE(5dB) > 3 × RMSE(32dB)',
    },
    {
      id: 'CT-19',
      name: 'Ideal Channel Lossless Pass & Bandwidth Limitation',
      category: 'Communication Channel',
      inputParams: '5 Hz + 45 Hz cosine into Ideal channel vs 18 Hz LPF-limited channel',
      theoretical: 'Ideal: zero noise, 0 diff, SNR=∞; BW-limited attenuates 45 Hz tone by >15 dB',
      acceptanceCriteria: 'Ideal max|Δ|=0, noise=0; BW-limited |H(45Hz)| < 0.2|H(5Hz)|',
    },
    {
      id: 'CT-20',
      name: 'Channel Phase Distortion & Frequency-Selective Multipath',
      category: 'Communication Channel',
      inputParams: 'Baseband 25 Hz tone, Δθ_ch=45°, Tilt=+6 dB, Multipath notch=18 dB @ 25 Hz',
      theoretical: 'Multipath notch reduces |H_ch(25Hz)| by >12 dB; 45° phase distortion shifts waveform',
      acceptanceCriteria: 'Notch attenuation > 12 dB & phase shift alters waveform correlation < 0.8',
    },
    {
      id: 'CT-21',
      name: 'Performance KPIs & Error Waveform Consistency',
      category: 'Performance Analysis',
      inputParams: 'Original x(t)=2cos(2π·5t) vs distorted y(t)=1.8cos(2π·5t)+0.15sin(2π·5t)',
      theoretical: 'e(t)=y(t)−x(t), RMS_orig=√2 V, AvgP=2.0 W, RMSE²=MSE, high ρ',
      acceptanceCriteria: 'max|e(t)−(y−x)| < 1e-12, |P_orig−2.0| < 0.01 W, |RMSE²−MSE| < 1e-12',
    },
    {
      id: 'CT-22',
      name: 'Fourier Series Coefficients (Trigonometric & Complex)',
      category: 'Fourier Series',
      inputParams: 'Odd square wave (A=1V, f0=2Hz, N=9) & Rectangular train (D=0.25, even)',
      theoretical: 'Square: b1=4/π≈1.2732, b3=4/(3π)≈0.4244, |a_n|≈0; Rect: a0/2=0.25, Cn=a_n/2',
      acceptanceCriteria: 'max|b_n−theo| < 0.005 V, |a0/2−0.25| < 0.003 V, max|Trig−Complex| < 1e-12',
    },
    {
      id: 'CT-23',
      name: 'Fourier Series Convergence & Gibbs Phenomenon',
      category: 'Fourier Series',
      inputParams: 'Square wave (discontinuous) vs Triangle wave (continuous), N=15 vs N=30',
      theoretical: 'Square retains ~8.9% Gibbs overshoot (RMSE drops with N); Triangle < 0.5% overshoot',
      acceptanceCriteria: 'Square Gibbs 7–11%, RMSE(30)<RMSE(5); Triangle overshoot < 0.5%',
    },
    {
      id: 'CT-24',
      name: 'Superheterodyne Mixer Sum/Diff & RF-to-IF Conversion',
      category: 'Superheterodyne',
      inputParams: 'DSB-SC f_RF=180 Hz, f_IF=45 Hz, High-Side f_LO=225 Hz (g=1, no noise)',
      theoretical: 'Mixer spectrum peaks at f_IF=45 Hz and f_sum=405 Hz; IF Filter removes sum (>30 dB)',
      acceptanceCriteria: 'Mixer peaks within ±2 Hz of 45 & 405 Hz; IF sum rejection > 30 dB',
    },
    {
      id: 'CT-25',
      name: 'Superheterodyne High-Side & Low-Side Injection',
      category: 'Superheterodyne',
      inputParams: 'f_RF=180 Hz, f_IF=45 Hz (High-Side vs Low-Side) with FM signal',
      theoretical: 'High: f_LO=225 Hz, f_img=270 Hz; Low: f_LO=135 Hz, f_img=90 Hz; both recover m(t)',
      acceptanceCriteria: 'Exact LO/Image frequencies & ρ > 0.98 in both injection modes',
    },
    {
      id: 'CT-26',
      name: 'Image Frequency Aliasing & RF Preselector Rejection',
      category: 'Superheterodyne',
      inputParams: 'Image interferer at 270 Hz (A=1.8 V): RF Bypassed vs Order-6 Preselector (40 Hz BW)',
      theoretical: 'Bypassed RF leaks 270 Hz → f_IF; Preselector rejects image by > 30 dB & restores ρ',
      acceptanceCriteria: 'RF rejection > 30 dB & ρ_filtered − ρ_bypassed > 0.25',
    },
    {
      id: 'CT-27',
      name: 'IF Selectivity & Multi-Modulation Superhet Recovery',
      category: 'Superheterodyne',
      inputParams: 'Adjacent signal (+28 Hz) w/ narrow IF (26 Hz) + Link recovery across AM/DSB/SSB/FM',
      theoretical: 'IF adjacent rejection > 15 dB & ρ ≥ 0.96 across AM, DSB-SC, SSB-USB & FM',
      acceptanceCriteria: 'IF adj rejection > 15 dB & all 4 modulation modes achieve ρ ≥ 0.96',
    },
    {
      id: 'CT-28',
      name: 'Friis Cascaded Noise Figure & Link Budget Metrics',
      category: 'Superheterodyne',
      inputParams: 'LNA(G=14dB, NF=2dB) vs Low-Gain High-NF LNA(G=4dB, NF=9dB); Channel g=0.5',
      theoretical: 'Friis F_total=F1+(F2−1)/G1+(F3−1)/(G1G2)+(F4−1)/(G1G2G3); Low-NF improves NF_tot',
      acceptanceCriteria: '|NF_meas − NF_Friis| < 1e-6 dB, |Atten − 6.02 dB| < 0.05 dB, NF_high > NF_low + 5 dB',
    },
    {
      id: 'CT-29',
      name: 'User-Defined Math Expression & Sampling Rate Control',
      category: 'Signal Generation',
      inputParams: 'x(t) = 2*cos(2*pi*5*t) + 0.5*sin(2*pi*15*t) @ fs = 1000 Hz, T = 2.0 s',
      theoretical: 'Expression parses cleanly; dominant peaks at 5 Hz (1.0V) & 15 Hz (0.25V); fs=1000 Hz',
      acceptanceCriteria: 'expressionError = null, samplingFrequencyHz = 1000, dominant peaks ±0.2 Hz',
    },
    {
      id: 'CT-30',
      name: 'Periodic Audio Segment & Video Frame Spatial Fourier Series',
      category: 'Fourier Series',
      inputParams: 'Stereo audio periodic segment extraction + 80×60 video frame FS (N=8 vs N=36)',
      theoretical: 'Periodic audio RMSE < 0.05 (N=24); Video frame PSNR(N=36) > PSNR(N=8) + 4 dB',
      acceptanceCriteria: 'Audio FS RMSE < 0.05, f0 > 60 Hz & Video FS PSNR(36) > PSNR(8) + 4 dB',
    },
  ];

  return specs.map((spec) => ({
    id: spec.id,
    name: spec.name,
    category: spec.category,
    inputParams: spec.inputParams,
    theoretical: spec.theoretical,
    measured: 'Not yet executed',
    errorDesc: '—',
    acceptanceCriteria: spec.acceptanceCriteria,
    status: 'NOT TESTED',
    passed: false,
  }));
}

export function runContinuousTimeTestSuite(): CTTestReportRow[] {
  const results: CTTestReportRow[] = [];

  // CT-01: Sinusoidal Signal Generation
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 2.0,
      frequencyHz: 5.0,
      phaseDeg: 0,
      dcOffset: 0,
      durationSec: 2.0,
      maxFreqHz: 10.0,
    };
    const sig = generateCTSignal(params, 1001);
    const ft = computeContinuousFourierTransform(params, 1001, 401);

    let maxWaveErr = 0;
    for (let i = 0; i < sig.t.length; i++) {
      const expected = 2.0 * Math.cos(2 * Math.PI * 5.0 * sig.t[i]);
      const e = Math.abs(sig.x[i] - expected);
      if (e > maxWaveErr) maxWaveErr = e;
    }

    const posPeak = ft.dominantFrequencies.find((p) => p.frequencyHz > 0);
    const measFreq = posPeak ? posPeak.frequencyHz : NaN;
    const peakIdx = ft.f.findIndex((f) => Math.abs(f - 5.0) < 0.03);
    const measPhaseDeg = peakIdx >= 0 ? ft.phaseDeg[peakIdx] : NaN;
    const centerIdx = Math.floor(sig.t.length / 2);
    const xAtZero = sig.x[centerIdx];

    const ampErr = Math.abs(sig.peakMax - 2.0);
    const freqErr = Math.abs(measFreq - 5.0);
    const phaseErr = Math.abs(measPhaseDeg - 0);

    const passed =
      ampErr < 1e-6 &&
      freqErr < 0.05 &&
      phaseErr < 0.5 &&
      maxWaveErr < 1e-12 &&
      Math.abs(xAtZero - 2.0) < 1e-12;

    results.push({
      id: 'CT-01',
      name: 'Sinusoidal Signal Generation',
      category: 'Signal Generation',
      inputParams: 'A = 2 V, f = 5 Hz, φ = 0°, DC = 0 V, T = 2.0 s',
      theoretical: 'x(t) = 2cos(2π·5t); A = 2.000 V, f = 5.00 Hz, φ = 0.0°',
      measured: `A = ${sig.peakMax.toFixed(3)} V, f = ${measFreq.toFixed(2)} Hz, φ = ${measPhaseDeg.toFixed(1)}°, x(0) = ${xAtZero.toFixed(3)} V`,
      errorDesc: `max|Δx| = ${maxWaveErr.toExponential(2)} V, ΔA = ${ampErr.toExponential(1)} V, Δf = ${freqErr.toFixed(3)} Hz`,
      acceptanceCriteria: 'ΔA < 1e-6 V, Δf < 0.05 Hz, Δφ < 0.5°, max|Δx| < 1e-12 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-02: Exponential Signal Generation
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'exponential',
      amplitude: 3.0,
      expRate: -2.0,
      causalExponential: true,
      timeShiftSec: 0,
      dcOffset: 0,
      durationSec: 4.0,
    };
    const sig = generateCTSignal(params, 1001); // dt = 0.004 s -> hits t=0, t=0.5, t=1.0 exactly
    let maxNeg = 0;
    let maxErr = 0;
    let x0 = NaN;
    let xHalf = NaN;
    let xOne = NaN;

    for (let i = 0; i < sig.t.length; i++) {
      const ti = sig.t[i];
      const xi = sig.x[i];
      if (ti < -1e-9) {
        if (Math.abs(xi) > maxNeg) maxNeg = Math.abs(xi);
      }
      if (Math.abs(ti) < 1e-9) x0 = xi;
      if (Math.abs(ti - 0.5) < 1e-9) xHalf = xi;
      if (Math.abs(ti - 1.0) < 1e-9) xOne = xi;
      const expected = ti >= 0 ? 3.0 * Math.exp(-2.0 * ti) : 0;
      const e = Math.abs(xi - expected);
      if (e > maxErr) maxErr = e;
    }

    const initErr = Math.abs(x0 - 3.0);
    const passed = maxNeg === 0 && initErr < 1e-9 && maxErr < 1e-12;

    results.push({
      id: 'CT-02',
      name: 'Exponential Signal Generation',
      category: 'Signal Generation',
      inputParams: 'x(t) = 3e^(−2t)u(t), T = 4.0 s',
      theoretical: 'x(t<0) = 0, x(0) = 3.000 V, x(0.5) = 1.1036 V, x(1.0) = 0.4060 V',
      measured: `max|x(t<0)| = ${maxNeg.toFixed(1)}, x(0) = ${x0.toFixed(3)} V, x(0.5) = ${xHalf.toFixed(4)} V, x(1.0) = ${xOne.toFixed(4)} V`,
      errorDesc: `max|Δx| = ${maxErr.toExponential(2)} V, Δx(0) = ${initErr.toExponential(1)} V`,
      acceptanceCriteria: 'x(t<0) = 0, |x(0)−3| < 1e-9 V, max|Δx| < 1e-12 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-03: Unit Step Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'step',
      amplitude: 2.0,
      timeShiftSec: 1.0,
      dcOffset: 0,
      durationSec: 4.0,
    };
    const sig = generateCTSignal(params, 1001); // dt = 0.004 s -> hits t = 1.000 s exactly at i = 750
    let maxBefore = 0;
    let maxAfterErr = 0;
    let tTrans = NaN;
    let xAtOne = NaN;

    for (let i = 0; i < sig.t.length; i++) {
      const ti = sig.t[i];
      const xi = sig.x[i];
      if (ti < 1.0 - 1e-9) {
        if (Math.abs(xi) > maxBefore) maxBefore = Math.abs(xi);
      } else if (ti > 1.0 + 1e-9) {
        const e = Math.abs(xi - 2.0);
        if (e > maxAfterErr) maxAfterErr = e;
      } else {
        xAtOne = xi;
      }
      if (Number.isNaN(tTrans) && xi >= 1.0) {
        tTrans = ti;
      }
    }

    const transErr = Math.abs(tTrans - 1.0);
    const passed = maxBefore === 0 && maxAfterErr < 1e-12 && transErr < 0.005;

    results.push({
      id: 'CT-03',
      name: 'Unit Step Signal',
      category: 'Signal Generation',
      inputParams: 'x(t) = 2u(t−1), T = 4.0 s (t ∈ [−2, 2] s)',
      theoretical: 'x(t<1) = 0 V, x(t>1) = 2.000 V, transition at t₀ = 1.000 s',
      measured: `x(t<1) = ${maxBefore.toFixed(3)} V, x(1.0) = ${xAtOne.toFixed(3)} V, x(t>1) = ${(2.0 - maxAfterErr).toFixed(3)} V, t_trans = ${tTrans.toFixed(3)} s`,
      errorDesc: `Δt_trans = ${transErr.toFixed(4)} s, Δafter = ${maxAfterErr.toExponential(1)} V`,
      acceptanceCriteria: '|x(t<1)| = 0, |x(t>1)−2| < 1e-12 V, |t_trans−1| < 0.005 s',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-04: Ramp Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'ramp',
      amplitude: 3.0,
      timeShiftSec: 0,
      dcOffset: 0,
      durationSec: 4.0,
    };
    const sig = generateCTSignal(params, 1001);
    let maxPre = 0;
    let maxErr = 0;
    let x0 = NaN;
    let xEnd = NaN;

    for (let i = 0; i < sig.t.length; i++) {
      const ti = sig.t[i];
      const xi = sig.x[i];
      if (ti <= 1e-9) {
        if (Math.abs(xi) > maxPre) maxPre = Math.abs(xi);
      }
      if (Math.abs(ti) < 1e-9) x0 = xi;
      if (i === sig.t.length - 1) xEnd = xi;
      const expected = ti > 0 ? 3.0 * ti : 0;
      const e = Math.abs(xi - expected);
      if (e > maxErr) maxErr = e;
    }

    const slopeMeasured = (xEnd - x0) / 2.0; // over [0, 2] s
    const slopeErr = Math.abs(slopeMeasured - 3.0);
    const passed = maxPre === 0 && slopeErr < 1e-9 && maxErr < 1e-12;

    results.push({
      id: 'CT-04',
      name: 'Ramp Signal',
      category: 'Signal Generation',
      inputParams: 'x(t) = 3t·u(t), T = 4.0 s (t ∈ [−2, 2] s)',
      theoretical: 'x(t≤0) = 0 V, linear for t ≥ 0 with slope 3.000 V/s',
      measured: `max|x(t≤0)| = ${maxPre.toFixed(1)} V, x(0) = ${x0.toFixed(3)} V, slope = ${slopeMeasured.toFixed(4)} V/s`,
      errorDesc: `Δslope = ${slopeErr.toExponential(2)} V/s, max|Δx| = ${maxErr.toExponential(2)} V`,
      acceptanceCriteria: 'max|x(t≤0)| = 0, |slope−3.0| < 1e-9 V/s, max|Δx| < 1e-12 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-05: Composite Signal Generation
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'composite',
      dcOffset: 0,
      durationSec: 2.0,
      comp1: {
        enabled: true,
        type: 'cosine',
        amplitude: 1.0,
        frequencyHz: 5.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
      comp2: {
        enabled: true,
        type: 'cosine',
        amplitude: 0.5,
        frequencyHz: 10.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
      comp3: {
        enabled: false,
        type: 'cosine',
        amplitude: 0,
        frequencyHz: 1.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
    };
    const sig = generateCTSignal(params, 1001);
    let maxErr = 0;
    for (let i = 0; i < sig.t.length; i++) {
      const ti = sig.t[i];
      const expected = Math.cos(2 * Math.PI * 5 * ti) + 0.5 * Math.cos(2 * Math.PI * 10 * ti);
      const e = Math.abs(sig.x[i] - expected);
      if (e > maxErr) maxErr = e;
    }
    const x0 = sig.x[Math.floor(sig.t.length / 2)];
    const passed = Math.abs(x0 - 1.5) < 1e-12 && maxErr < 1e-12;

    results.push({
      id: 'CT-05',
      name: 'Composite Signal Generation',
      category: 'Signal Generation',
      inputParams: 'x(t) = cos(2π·5t) + 0.5cos(2π·10t), T = 2.0 s',
      theoretical: 'Exact linear sum; x(0) = 1.500 V',
      measured: `x(0) = ${x0.toFixed(4)} V, peak range [${sig.peakMin.toFixed(3)}, ${sig.peakMax.toFixed(3)}] V`,
      errorDesc: `max|Δx| = ${maxErr.toExponential(2)} V`,
      acceptanceCriteria: '|x(0)−1.5| < 1e-12 V, max|Δx| < 1e-12 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-06: Fourier Transform of a Sinusoidal Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 1.0,
      frequencyHz: 5.0,
      phaseDeg: 0,
      dcOffset: 0,
      durationSec: 2.0,
      maxFreqHz: 10.0,
    };
    const ft = computeContinuousFourierTransform(params, 1001, 401); // df = 0.05 Hz -> hits -5.00 and +5.00 exactly
    const idxPos = ft.f.findIndex((f) => Math.abs(f - 5.0) < 1e-6);
    const idxNeg = ft.f.findIndex((f) => Math.abs(f + 5.0) < 1e-6);
    const posPeak = ft.dominantFrequencies.find((p) => p.frequencyHz > 0);
    const negPeak = ft.dominantFrequencies.find((p) => p.frequencyHz < 0);

    const expectedMag = (1.0 * 2.0) / 2; // A * T / 2 = 1.0 V*s under CTFT X(f)=∫x(t)e^-j2πft dt
    const magPos = idxPos >= 0 ? ft.magnitude[idxPos] : NaN;
    const magNeg = idxNeg >= 0 ? ft.magnitude[idxNeg] : NaN;
    const imMax = Math.max(
      idxPos >= 0 ? Math.abs(ft.imag[idxPos]) : Infinity,
      idxNeg >= 0 ? Math.abs(ft.imag[idxNeg]) : Infinity
    );
    const magErr = Math.max(Math.abs(magPos - expectedMag), Math.abs(magNeg - expectedMag));
    const freqErr =
      posPeak && negPeak
        ? Math.max(Math.abs(posPeak.frequencyHz - 5.0), Math.abs(negPeak.frequencyHz + 5.0))
        : Infinity;

    const passed = freqErr < 0.05 && magErr < 0.01 && imMax < 1e-4;

    results.push({
      id: 'CT-06',
      name: 'Fourier Transform of a Sinusoidal Signal',
      category: 'Fourier Transform',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, f ∈ [−10, 10] Hz',
      theoretical: 'Peaks at ±5.00 Hz; finite-window |X(±5)| = A·T/2 = 1.000 V·s, Im ≈ 0',
      measured: `Peaks at ${negPeak?.frequencyHz.toFixed(2) ?? '?'} Hz (|X|=${magNeg.toFixed(4)}) & +${posPeak?.frequencyHz.toFixed(2) ?? '?'} Hz (|X|=${magPos.toFixed(4)})`,
      errorDesc: `Δ|X| = ${magErr.toFixed(4)} V·s, Δf = ${freqErr.toFixed(3)} Hz, max|Im| = ${imMax.toExponential(1)}`,
      acceptanceCriteria: '|f_peak± ± 5| < 0.05 Hz, ||X(±5)|−1.0| < 0.01 V·s, |Im| < 1e-4 V·s',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-07: Fourier Transform of an Exponential Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'exponential',
      amplitude: 1.0,
      expRate: -2.0,
      causalExponential: true,
      timeShiftSec: 0,
      dcOffset: 0,
      durationSec: 8.0, // [-4, 4] s -> e^(-2*4) = 3.35e-4 tail truncation
      maxFreqHz: 10.0,
    };
    const ft = computeContinuousFourierTransform(params, 1601, 401);
    let maxComplexErr = 0;
    let maxMagErr = 0;
    const a = 2.0;

    for (let k = 0; k < ft.f.length; k++) {
      const w = 2 * Math.PI * ft.f[k];
      const denom = a * a + w * w;
      const theoRe = a / denom;
      const theoIm = -w / denom;
      const theoMag = 1.0 / Math.sqrt(denom);

      const errComplex = Math.hypot(ft.real[k] - theoRe, ft.imag[k] - theoIm);
      const errMag = Math.abs(ft.magnitude[k] - theoMag);
      if (errComplex > maxComplexErr) maxComplexErr = errComplex;
      if (errMag > maxMagErr) maxMagErr = errMag;
    }

    const dcIdx = Math.floor(ft.f.length / 2);
    const passed = maxComplexErr < 0.01;

    results.push({
      id: 'CT-07',
      name: 'Fourier Transform of an Exponential Signal',
      category: 'Fourier Transform',
      inputParams: 'x(t) = e^(−2t)u(t), a = 2, T = 8.0 s, f ∈ [−10, 10] Hz',
      theoretical: 'X(f) = 1/(2 + j2πf); |X(0)| = 0.5000 V·s',
      measured: `|X(0)| = ${ft.magnitude[dcIdx].toFixed(4)} V·s, |X(1)| = ${ft.magnitude[dcIdx + 20].toFixed(4)} V·s (theory ${(1 / Math.hypot(2, 2 * Math.PI)).toFixed(4)})`,
      errorDesc: `max|X_num − X_theo| = ${maxComplexErr.toFixed(5)} V·s, maxΔ|X| = ${maxMagErr.toFixed(5)} V·s`,
      acceptanceCriteria: 'max |X_num(f) − 1/(2+j2πf)| < 0.01 V·s (truncation + quadrature)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-08: Fourier Transform of a Rectangular Pulse
  {
    const tau = 0.2;
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'rect',
      amplitude: 1.0,
      pulseWidthSec: tau,
      timeShiftSec: 0,
      dcOffset: 0,
      durationSec: 2.0,
      maxFreqHz: 15.0,
    };
    const ft = computeContinuousFourierTransform(params, 1001, 601); // df = 0.05 Hz
    let maxMagErr = 0;
    for (let k = 0; k < ft.f.length; k++) {
      const theoMag = Math.abs(tau * sinc(ft.f[k] * tau));
      const err = Math.abs(ft.magnitude[k] - theoMag);
      if (err > maxMagErr) maxMagErr = err;
    }

    const dcIdx = Math.floor(ft.f.length / 2);
    const z5Pos = ft.f.findIndex((f) => Math.abs(f - 5.0) < 1e-6);
    const z5Neg = ft.f.findIndex((f) => Math.abs(f + 5.0) < 1e-6);
    const z10Pos = ft.f.findIndex((f) => Math.abs(f - 10.0) < 1e-6);
    const z10Neg = ft.f.findIndex((f) => Math.abs(f + 10.0) < 1e-6);

    const dcErr = Math.abs(ft.magnitude[dcIdx] - 0.2);
    const zero5 = Math.max(ft.magnitude[z5Pos], ft.magnitude[z5Neg]);
    const zero10 = Math.max(ft.magnitude[z10Pos], ft.magnitude[z10Neg]);
    const passed = dcErr < 0.002 && maxMagErr < 0.003 && zero5 < 0.002 && zero10 < 0.002;

    results.push({
      id: 'CT-08',
      name: 'Fourier Transform of a Rectangular Pulse',
      category: 'Fourier Transform',
      inputParams: 'A = 1 V, pulse width τ = 0.2 s centered at 0, T_win = 2.0 s',
      theoretical: 'X(f) = 0.2 sinc(0.2f); |X(0)| = 0.2000 V·s, zeros at ±5 Hz, ±10 Hz',
      measured: `|X(0)| = ${ft.magnitude[dcIdx].toFixed(4)} V·s, |X(±5)| = ${zero5.toFixed(5)} V·s, |X(±10)| = ${zero10.toFixed(5)} V·s`,
      errorDesc: `max|Δ|X|| = ${maxMagErr.toFixed(5)} V·s, ΔDC = ${dcErr.toExponential(1)} V·s`,
      acceptanceCriteria: 'max|Δ|X|| < 0.003 V·s, |X(±5)| < 0.002 V·s, |X(±10)| < 0.002 V·s',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-09: Hilbert Transform of a Cosine Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 1.0,
      frequencyHz: 5.0,
      phaseDeg: 0,
      dcOffset: 0,
      durationSec: 2.0,
    };
    const h = computeContinuousHilbert(params, 801);
    let maxErr = 0;
    let peakH = 0;
    for (let i = 0; i < h.t.length; i++) {
      const expected = Math.sin(2 * Math.PI * 5.0 * h.t[i]);
      const e = Math.abs(h.hilbert[i] - expected);
      if (e > maxErr) maxErr = e;
      if (Math.abs(h.hilbert[i]) > peakH) peakH = Math.abs(h.hilbert[i]);
    }
    const phaseShift = h.measuredPhaseShiftDeg ?? NaN;
    const phaseErr = Math.abs(phaseShift + 90.0);
    const passed = maxErr < 0.01 && phaseErr < 0.5;

    results.push({
      id: 'CT-09',
      name: 'Hilbert Transform of a Cosine Signal',
      category: 'Hilbert Transform',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'H{x(t)} = sin(2π·5t); A = 1.000 V, f = 5.00 Hz, phase shift = −90.0°',
      measured: `Peak |H{x}| = ${peakH.toFixed(4)} V, quadrature phase shift = ${phaseShift.toFixed(2)}°`,
      errorDesc: `max|H_num − sin| = ${maxErr.toExponential(2)} V, Δφ = ${phaseErr.toFixed(3)}°`,
      acceptanceCriteria: 'max|H_num − sin(2π·5t)| < 0.01 V, |Δφ + 90°| < 0.5°',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-10: Analytic Signal Generation
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 1.0,
      frequencyHz: 5.0,
      phaseDeg: 0,
      dcOffset: 0,
      durationSec: 2.0,
    };
    const h = computeContinuousHilbert(params, 801);
    let maxReErr = 0;
    let maxImErr = 0;
    let maxMagErr = 0;
    for (let i = 0; i < h.t.length; i++) {
      const cosExpected = Math.cos(2 * Math.PI * 5.0 * h.t[i]);
      const sinExpected = Math.sin(2 * Math.PI * 5.0 * h.t[i]);
      const mag = Math.hypot(h.analyticReal[i], h.analyticImag[i]);

      const er = Math.abs(h.analyticReal[i] - cosExpected);
      const ei = Math.abs(h.analyticImag[i] - sinExpected);
      const em = Math.abs(mag - 1.0);
      if (er > maxReErr) maxReErr = er;
      if (ei > maxImErr) maxImErr = ei;
      if (em > maxMagErr) maxMagErr = em;
    }

    const passed = maxReErr < 1e-12 && maxImErr < 0.01 && maxMagErr < 0.01;

    results.push({
      id: 'CT-10',
      name: 'Analytic Signal Generation',
      category: 'Analytic Signal',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'z(t) = cos(2π·5t) + j sin(2π·5t); |z(t)| = 1.000 V',
      measured: `max|ΔRe{z}| = ${maxReErr.toExponential(1)} V, max|ΔIm{z}| = ${maxImErr.toExponential(2)} V, |z| = 1.000 ± ${maxMagErr.toExponential(1)} V`,
      errorDesc: `max|Δ|z|| = ${maxMagErr.toExponential(2)} V`,
      acceptanceCriteria: 'max|Re{z}−cos| < 1e-12 V, max|Im{z}−sin| < 0.01 V, max||z|−1| < 0.01 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-11: Instantaneous Amplitude and Phase
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 2.0,
      frequencyHz: 5.0,
      phaseDeg: 0,
      dcOffset: 0,
      durationSec: 2.0,
    };
    const h = computeContinuousHilbert(params, 801);
    const t0 = h.t[0];
    const phase0Deg = h.instantaneousPhaseDeg[0];

    let maxEnvErr = 0;
    let maxPhaseRelErrDeg = 0;
    let maxFreqErr = 0;
    let meanInstFreq = 0;

    for (let i = 0; i < h.t.length; i++) {
      const envErr = Math.abs(h.instantaneousAmplitude[i] - 2.0);
      if (envErr > maxEnvErr) maxEnvErr = envErr;

      // Relative unwrapped phase from tStart: Δθ(t) = 2π·5·(t - t0) in degrees = 1800 * (t - t0)
      const measRelPhase = h.instantaneousPhaseDeg[i] - phase0Deg;
      const theoRelPhase = 360 * 5.0 * (h.t[i] - t0);
      const pErr = Math.abs(measRelPhase - theoRelPhase);
      if (pErr > maxPhaseRelErrDeg) maxPhaseRelErrDeg = pErr;

      const fErr = Math.abs(h.instantaneousFreqHz[i] - 5.0);
      if (fErr > maxFreqErr) maxFreqErr = fErr;
      meanInstFreq += h.instantaneousFreqHz[i];
    }
    meanInstFreq /= h.t.length;

    const passed = maxEnvErr < 0.01 && maxPhaseRelErrDeg < 0.5 && maxFreqErr < 0.05;

    results.push({
      id: 'CT-11',
      name: 'Instantaneous Amplitude and Phase',
      category: 'Analytic Signal',
      inputParams: 'x(t) = 2cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'Envelope |z(t)| = 2.000 V; unwrapped phase 2π·5t (1800°/s, fi = 5.00 Hz)',
      measured: `|z| = 2.000 ± ${maxEnvErr.toExponential(1)} V, mean fi = ${meanInstFreq.toFixed(4)} Hz, Δθ_end = ${(h.instantaneousPhaseDeg[h.t.length - 1] - phase0Deg).toFixed(2)}°`,
      errorDesc: `max|Δ|z|| = ${maxEnvErr.toExponential(2)} V, max|Δθ_rel| = ${maxPhaseRelErrDeg.toFixed(3)}°, max|Δfi| = ${maxFreqErr.toFixed(4)} Hz`,
      acceptanceCriteria: 'max||z|−2.0| < 0.01 V, max|Δθ_rel| < 0.5°, max|fi−5.0| < 0.05 Hz',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-12: Hilbert Transform of a Composite Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'composite',
      dcOffset: 0,
      durationSec: 2.0,
      comp1: {
        enabled: true,
        type: 'cosine',
        amplitude: 1.0,
        frequencyHz: 5.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
      comp2: {
        enabled: true,
        type: 'cosine',
        amplitude: 0.5,
        frequencyHz: 10.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
      comp3: {
        enabled: false,
        type: 'cosine',
        amplitude: 0,
        frequencyHz: 1.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
    };
    const h = computeContinuousHilbert(params, 801);
    let maxErr = 0;
    let rmsErrSum = 0;
    for (let i = 0; i < h.t.length; i++) {
      const ti = h.t[i];
      const expected = Math.sin(2 * Math.PI * 5 * ti) + 0.5 * Math.sin(2 * Math.PI * 10 * ti);
      const e = Math.abs(h.hilbert[i] - expected);
      if (e > maxErr) maxErr = e;
      rmsErrSum += e * e;
    }
    const rmsErr = Math.sqrt(rmsErrSum / h.t.length);
    const passed = maxErr < 0.015;

    results.push({
      id: 'CT-12',
      name: 'Hilbert Transform of a Composite Signal',
      category: 'Hilbert Transform',
      inputParams: 'x(t) = cos(2π·5t) + 0.5cos(2π·10t), T = 2.0 s, N = 801',
      theoretical: 'H{x(t)} = sin(2π·5t) + 0.5sin(2π·10t)',
      measured: `RMSE = ${rmsErr.toExponential(2)} V, max |H_num − H_theo| = ${maxErr.toExponential(2)} V`,
      errorDesc: `max|ΔH| = ${maxErr.toExponential(2)} V`,
      acceptanceCriteria: 'max|H_num − (sin(2π·5t) + 0.5sin(2π·10t))| < 0.015 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-13: Audio Channel & Interval Waveform Extraction
  {
    const audio = generateSyntheticStereoTestAudio(44100, 1.5);
    const segL = extractAudioInterval(audio, 'left', 0.2, 0.05, 4096);
    const segR = extractAudioInterval(audio, 'right', 0.2, 0.05, 4096);
    const segM = extractAudioInterval(audio, 'mono', 0.2, 0.05, 4096);

    let maxMonoErr = 0;
    let maxLrDiff = 0;
    for (let i = 0; i < segM.x.length; i++) {
      const e = Math.abs(segM.x[i] - 0.5 * (segL.x[i] + segR.x[i]));
      if (e > maxMonoErr) maxMonoErr = e;
      const d = Math.abs(segL.x[i] - segR.x[i]);
      if (d > maxLrDiff) maxLrDiff = d;
    }
    const durMeas = segM.actualEndSec - segM.actualStartSec;
    const passed =
      maxMonoErr < 1e-6 &&
      maxLrDiff > 0.1 &&
      segM.rawSamples.length === 2205 &&
      Math.abs(durMeas - 0.05) < 1e-4;

    results.push({
      id: 'CT-13',
      name: 'Audio Channel & Interval Waveform Extraction',
      category: 'Audio Input',
      inputParams: 'Stereo audio (44.1 kHz, 1.5 s), Left/Right/Mono interval [0.20, 0.25] s',
      theoretical: 'x_mono[n] = 0.5(x_L[n] + x_R[n]), L≠R, interval length = 2205 samples',
      measured: `N = ${segM.rawSamples.length} samples, dur = ${durMeas.toFixed(3)} s, max|L−R| = ${maxLrDiff.toFixed(3)} V`,
      errorDesc: `max|mono − 0.5(L+R)| = ${maxMonoErr.toExponential(1)} V`,
      acceptanceCriteria: 'max|x_mono − 0.5(L+R)| < 1e-6, exact duration = 0.050 s',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-14: Fourier & Hilbert Transforms of Audio Signal
  {
    const audio = generateSyntheticStereoTestAudio(44100, 1.5);
    const segL = extractAudioInterval(audio, 'left', 0.2, 0.08, 1600);
    const ft = computeSampledArrayCTFT(segL.x, segL.t, 1200, 481);
    const hilb = computeSampledArrayHilbert(segL.x, segL.t);

    const posPeak = ft.dominantFrequencies.find((p) => p.frequencyHz > 0);
    const peakFreqErr = posPeak ? Math.abs(posPeak.frequencyHz - 440) : Infinity;
    let envValid = true;
    for (let i = 0; i < hilb.x.length; i++) {
      if (hilb.instantaneousAmplitude[i] + 1e-9 < Math.abs(hilb.x[i])) {
        envValid = false;
        break;
      }
    }
    const passed = peakFreqErr < 15 && envValid && hilb.hilbert.length === segL.x.length;

    results.push({
      id: 'CT-14',
      name: 'Fourier & Hilbert Transforms of Audio Signal',
      category: 'Audio Transforms',
      inputParams: 'Left audio channel (440 Hz + 880 Hz), interval [0.20, 0.28] s',
      theoretical: 'CTFT peaks near ±440 & ±880 Hz; analytic signal |z(t)| traces audio envelope',
      measured: `Dominant peak = ${posPeak?.frequencyHz.toFixed(1) ?? '?'} Hz, |z(t)| ≥ |x(t)| = ${envValid}`,
      errorDesc: `Δf_peak = ${peakFreqErr.toFixed(2)} Hz`,
      acceptanceCriteria: 'Peak near ±440 Hz (±15 Hz), |z(t)| ≥ |x(t)| across all samples',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-15: Video Frame & Scanline Luminance/RGB Extraction
  {
    const vid = generateSyntheticVideoFrames(160, 120, 8);
    const frame = vid.frames[2];
    const hScan = extractFrameScanline(frame, 'horizontal', 30, 'luminance', false);
    const vScan = extractFrameScanline(frame, 'vertical', 80, 'red', false);

    let maxLumErr = 0;
    for (let i = 0; i < hScan.sampleCount; i++) {
      const expectedY = 0.299 * hScan.red[i] + 0.587 * hScan.green[i] + 0.114 * hScan.blue[i];
      const e = Math.abs(hScan.luminance[i] - expectedY);
      if (e > maxLumErr) maxLumErr = e;
    }
    const passed =
      hScan.sampleCount === 160 && vScan.sampleCount === 120 && maxLumErr < 1e-12;

    results.push({
      id: 'CT-15',
      name: 'Video Frame & Scanline Luminance/RGB Extraction',
      category: 'Video Input',
      inputParams: '160×120 RGBA frame, horizontal row y=30 & vertical col x=80',
      theoretical: 'Y = 0.299R + 0.587G + 0.114B across 160 horizontal / 120 vertical pixels',
      measured: `H-scan = ${hScan.sampleCount} px, V-scan = ${vScan.sampleCount} px`,
      errorDesc: `max|Y − (0.299R+0.587G+0.114B)| = ${maxLumErr.toExponential(1)}`,
      acceptanceCriteria: 'max|Y_meas − (0.299R+0.587G+0.114B)| < 1e-12, exact scan lengths 160 & 120',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-16: Fourier & Hilbert Transforms of Video Scanline
  {
    const vid = generateSyntheticVideoFrames(160, 120, 8);
    const frame = vid.frames[0];
    // Row y=68 is inside the sinusoidal grating region (4 cycles across frame width)
    const hScan = extractFrameScanline(frame, 'horizontal', 68, 'luminance', true);
    // Remove DC mean so grating fundamental at +-4 cycles/scan stands out cleanly
    const mean = hScan.signal.reduce((a, b) => a + b, 0) / hScan.signal.length;
    const acSignal = hScan.signal.map((v) => v - mean);

    const ft = computeSampledArrayCTFT(acSignal, hScan.axis, 12, 481);
    const hilb = computeSampledArrayHilbert(acSignal, hScan.axis);
    const posPeak = ft.dominantFrequencies.find((p) => p.frequencyHz > 0.5);
    const peakErr = posPeak ? Math.abs(posPeak.frequencyHz - 4.0) : Infinity;

    let envValid = true;
    for (let i = 0; i < hilb.x.length; i++) {
      if (hilb.instantaneousAmplitude[i] + 1e-9 < Math.abs(hilb.x[i])) {
        envValid = false;
        break;
      }
    }
    const passed = peakErr < 0.5 && envValid;

    results.push({
      id: 'CT-16',
      name: 'Fourier & Hilbert Transforms of Video Scanline',
      category: 'Video Transforms',
      inputParams: 'Horizontal luminance scanline over spatial grating row y=68 (4 cycles/scan)',
      theoretical: 'CTFT peaks near ±4.0 cycles/scan; Hilbert envelope |z(u)| smooth',
      measured: `Spatial peak = ${posPeak?.frequencyHz.toFixed(2) ?? '?'} cyc/scan, |z| ≥ |x| = ${envValid}`,
      errorDesc: `Δf_spatial = ${peakErr.toFixed(3)} cyc/scan`,
      acceptanceCriteria: 'Dominant spatial peaks at ±4.0 ± 0.5 cycles/scan, |z(u)| ≥ |x(u)|',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-17: CT TX -> AWGN Channel -> RX Link Recovery
  {
    const sig = generateCTSignal(
      { ...BASE_CT_PARAMS, signalType: 'cosine', amplitude: 2.0, frequencyHz: 5.0, durationSec: 2.0 },
      1001
    );
    const modes = ['direct', 'am', 'dsb-sc', 'ssb-usb'] as const;
    const modeStats = modes.map((mode) =>
      simulateCtTransmissionStage(sig.t, sig.x, {
        modulationMode: mode,
        carrierFrequencyHz: 80,
        carrierAmplitude: 2.0,
        modulationIndex: 0.75,
        channelGain: 0.8,
        noiseEnabled: true,
        channelSnrDb: 30,
        agcEnabled: true,
        rxLpfCutoffHz: 20,
        noiseSeed: 42,
      })
    );
    const minRho = Math.min(...modeStats.map((s) => s.correlation));
    const minOutSnr = Math.min(...modeStats.map((s) => s.outputSnrDb));
    const passed = minRho >= 0.96 && minOutSnr >= 16;

    results.push({
      id: 'CT-17',
      name: 'CT TX → AWGN Channel → RX Link Recovery',
      category: 'Channel & Link',
      inputParams: 'x(t)=2cos(2π·5t) via Baseband, AM, DSB-SC & SSB-USB (fc=80Hz, SNR=30dB)',
      theoretical: 'AGC + LPF recovery achieves ρ ≥ 0.96 & Output SNR ≥ 16 dB across all 4 modes',
      measured: `min ρ = ${minRho.toFixed(4)}, min Output SNR = ${minOutSnr.toFixed(1)} dB`,
      errorDesc: `AM ρ=${modeStats[1].correlation.toFixed(3)}, DSB ρ=${modeStats[2].correlation.toFixed(3)}, SSB ρ=${modeStats[3].correlation.toFixed(3)}`,
      acceptanceCriteria: 'All 4 TX modes achieve ρ ≥ 0.96 and Output SNR ≥ 16 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-18: CT Channel SNR & MSE Degradation Sensitivity
  {
    const sig = generateCTSignal(
      { ...BASE_CT_PARAMS, signalType: 'cosine', amplitude: 2.0, frequencyHz: 5.0, durationSec: 2.0 },
      1001
    );
    const high = simulateCtTransmissionStage(sig.t, sig.x, {
      modulationMode: 'dsb-sc',
      carrierFrequencyHz: 80,
      carrierAmplitude: 2.0,
      modulationIndex: 0.75,
      channelGain: 0.6,
      noiseEnabled: true,
      channelSnrDb: 32,
      agcEnabled: true,
      rxLpfCutoffHz: 15,
      noiseSeed: 99,
    });
    const low = simulateCtTransmissionStage(sig.t, sig.x, {
      modulationMode: 'dsb-sc',
      carrierFrequencyHz: 80,
      carrierAmplitude: 2.0,
      modulationIndex: 0.75,
      channelGain: 0.6,
      noiseEnabled: true,
      channelSnrDb: 5,
      agcEnabled: true,
      rxLpfCutoffHz: 15,
      noiseSeed: 99,
    });
    const snrGap = high.outputSnrDb - low.outputSnrDb;
    const passed = snrGap >= 15 && low.rmse > 3 * high.rmse;

    results.push({
      id: 'CT-18',
      name: 'CT Channel SNR & MSE Degradation Sensitivity',
      category: 'Performance Metrics',
      inputParams: 'DSB-SC link at 32 dB SNR vs 5 dB SNR (g = 0.6, AGC on)',
      theoretical: 'High-SNR Output SNR exceeds Low-SNR by ≥ 15 dB and Low-SNR RMSE > High-SNR RMSE',
      measured: `32 dB → Out ${high.outputSnrDb.toFixed(1)} dB (RMSE ${high.rmse.toFixed(4)}) | 5 dB → Out ${low.outputSnrDb.toFixed(1)} dB (RMSE ${low.rmse.toFixed(4)})`,
      errorDesc: `ΔOutSNR = ${snrGap.toFixed(1)} dB, RMSE ratio = ${(low.rmse / Math.max(1e-6, high.rmse)).toFixed(1)}×`,
      acceptanceCriteria: 'ΔOutSNR ≥ 15 dB & RMSE(5dB) > 3 × RMSE(32dB)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-19: Ideal Channel Lossless Pass & Bandwidth Limitation
  {
    const fs = 500;
    const N = 1000;
    const sig = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const t = i / fs;
      sig[i] = Math.cos(2 * Math.PI * 5 * t) + Math.cos(2 * Math.PI * 45 * t);
    }
    const idealCh = applyCommunicationChannel(sig, {
      mode: 'ideal',
      fs,
      isBaseband: true,
    });
    let maxIdealDiff = 0;
    for (let i = 0; i < N; i++) {
      const d = Math.abs(idealCh.received[i] - sig[i]);
      if (d > maxIdealDiff) maxIdealDiff = d;
    }

    const bwCh = applyCommunicationChannel(sig, {
      mode: 'impaired',
      gain: 1.0,
      noiseEnabled: false,
      fs,
      isBaseband: true,
      bandwidthLimitEnabled: true,
      bandwidthHz: 18,
    });
    const idx5 = bwCh.responseFreqsHz.findIndex((f) => f >= 5);
    const idx45 = bwCh.responseFreqsHz.findIndex((f) => f >= 45);
    const h5 = idx5 >= 0 ? bwCh.responseMag[idx5] : 1;
    const h45 = idx45 >= 0 ? bwCh.responseMag[idx45] : 1;

    const passed =
      maxIdealDiff === 0 &&
      idealCh.noisePowerW === 0 &&
      idealCh.measuredSnrDb === Infinity &&
      h5 > 0.95 &&
      h45 < 0.2 * h5;

    results.push({
      id: 'CT-19',
      name: 'Ideal Channel Lossless Pass & Bandwidth Limitation',
      category: 'Communication Channel',
      inputParams: '5 Hz + 45 Hz cosine into Ideal channel vs 18 Hz LPF-limited channel',
      theoretical: 'Ideal: zero noise, 0 diff, SNR=∞; BW-limited attenuates 45 Hz tone by >15 dB',
      measured: `Ideal Δ=${maxIdealDiff.toExponential(1)}, |H(5Hz)|=${h5.toFixed(3)}, |H(45Hz)|=${h45.toFixed(4)}`,
      errorDesc: `Stopband ratio=${(h45 / Math.max(1e-6, h5)).toFixed(4)}`,
      acceptanceCriteria: 'Ideal max|Δ|=0, noise=0; BW-limited |H(45Hz)| < 0.2|H(5Hz)|',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-20: Channel Phase Distortion & Frequency-Selective Multipath
  {
    const fs = 500;
    const N = 1000;
    const tone = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      tone[i] = Math.cos(2 * Math.PI * 25 * (i / fs));
    }
    const notchCh = applyCommunicationChannel(tone, {
      mode: 'impaired',
      gain: 1.0,
      noiseEnabled: false,
      fs,
      isBaseband: true,
      bandwidthLimitEnabled: true,
      bandwidthHz: 80,
      freqSelectiveEnabled: true,
      freqSelectiveTiltDb: 0,
      freqSelectiveNotchDepthDb: 18,
      freqSelectiveNotchOffsetHz: 25,
    });
    const idx25 = notchCh.responseFreqsHz.findIndex((f) => f >= 25);
    const h25Db = idx25 >= 0 ? notchCh.responseMagDb[idx25] : 0;

    const phaseCh = applyCommunicationChannel(tone, {
      mode: 'impaired',
      gain: 1.0,
      noiseEnabled: false,
      fs,
      isBaseband: true,
      phaseDistortionDeg: 55,
    });
    const perfPhase = computePerformanceComparison(tone, phaseCh.received, 0.05);
    const passed = h25Db < -12 && perfPhase.correlation < 0.75;

    results.push({
      id: 'CT-20',
      name: 'Channel Phase Distortion & Frequency-Selective Multipath',
      category: 'Communication Channel',
      inputParams: 'Baseband 25 Hz tone, Δθ_ch=55°, Multipath notch=18 dB @ 25 Hz',
      theoretical: 'Multipath notch reduces |H_ch(25Hz)| by >12 dB; 55° phase distortion shifts waveform',
      measured: `|H(25Hz)|=${h25Db.toFixed(2)} dB, Phase-distorted ρ=${perfPhase.correlation.toFixed(4)}`,
      errorDesc: `Notch depth=${Math.abs(h25Db).toFixed(1)} dB`,
      acceptanceCriteria: 'Notch attenuation > 12 dB & phase shift alters waveform correlation < 0.75',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-21: Performance KPIs & Error Waveform Consistency
  {
    const N = 1000;
    const orig = new Float64Array(N);
    const rec = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const th = 2 * Math.PI * 5 * (i / 500);
      orig[i] = 2.0 * Math.cos(th);
      rec[i] = 1.8 * Math.cos(th) + 0.15 * Math.sin(th);
    }
    const perf = computePerformanceComparison(orig, rec, 0);
    let maxErrWaveDiff = 0;
    for (let i = 0; i < N; i++) {
      const d = Math.abs(perf.errorSignal[i] - (rec[i] - orig[i]));
      if (d > maxErrWaveDiff) maxErrWaveDiff = d;
    }
    const rmseSqErr = Math.abs(perf.rmse * perf.rmse - perf.mse);
    const powErr = Math.abs(perf.origStats.avgPowerW - 2.0);
    const passed =
      maxErrWaveDiff < 1e-12 &&
      powErr < 0.01 &&
      rmseSqErr < 1e-12 &&
      perf.correlation > 0.99 &&
      perf.outputSnrDb > 18;

    results.push({
      id: 'CT-21',
      name: 'Performance KPIs & Error Waveform Consistency',
      category: 'Performance Analysis',
      inputParams: 'Original x(t)=2cos(2π·5t) vs distorted y(t)=1.8cos(2π·5t)+0.15sin(2π·5t)',
      theoretical: 'e(t)=y(t)−x(t), RMS_orig=√2 V, AvgP=2.0 W, RMSE²=MSE, high ρ',
      measured: `P_orig=${perf.origStats.avgPowerW.toFixed(3)} W, RMSE=${perf.rmse.toFixed(4)} V, OutSNR=${perf.outputSnrDb.toFixed(1)} dB`,
      errorDesc: `max|Δe|=${maxErrWaveDiff.toExponential(1)}, |RMSE²−MSE|=${rmseSqErr.toExponential(1)}`,
      acceptanceCriteria: 'max|e(t)−(y−x)| < 1e-12, |P_orig−2.0| < 0.01 W, |RMSE²−MSE| < 1e-12',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-22: Fourier Series Coefficients (Trigonometric & Complex)
  {
    const sqFs = computeFourierSeries({
      signalType: 'square',
      fundamentalFreqHz: 2.0,
      amplitude: 1.0,
      numHarmonics: 9,
      dutyCycle: 0.5,
      symmetry: 'odd',
      dcOffset: 0,
      cyclesToPlot: 2,
    });
    const rectFs = computeFourierSeries({
      signalType: 'rectangular',
      fundamentalFreqHz: 2.0,
      amplitude: 1.0,
      numHarmonics: 7,
      dutyCycle: 0.25,
      symmetry: 'even',
      dcOffset: 0,
      cyclesToPlot: 2,
    });

    const b1Err = Math.abs(sqFs.coefficients[1].bn - 4 / Math.PI);
    const b2Err = Math.abs(sqFs.coefficients[2].bn);
    const b3Err = Math.abs(sqFs.coefficients[3].bn - 4 / (3 * Math.PI));
    const maxAnSq = Math.max(...sqFs.coefficients.map((c) => Math.abs(c.an)));
    const rectDcErr = Math.abs(rectFs.c0 - 0.25);
    const rectC1Theo = (1 / Math.PI) * Math.sin(Math.PI * 0.25);
    const rectC1Err = Math.abs(rectFs.coefficients[1].cnMag - rectC1Theo);

    let maxTrigComplexDiff = 0;
    for (let i = 0; i < sqFs.reconstructedTrig.length; i++) {
      const d = Math.abs(sqFs.reconstructedTrig[i] - sqFs.reconstructedComplex[i]);
      if (d > maxTrigComplexDiff) maxTrigComplexDiff = d;
    }

    const passed =
      b1Err < 0.005 &&
      b2Err < 0.003 &&
      b3Err < 0.005 &&
      maxAnSq < 0.003 &&
      rectDcErr < 0.003 &&
      rectC1Err < 0.003 &&
      maxTrigComplexDiff < 1e-12;

    results.push({
      id: 'CT-22',
      name: 'Fourier Series Coefficients (Trigonometric & Complex)',
      category: 'Fourier Series',
      inputParams: 'Odd square wave (A=1V, f0=2Hz, N=9) & Rectangular train (D=0.25, even)',
      theoretical: 'Square: b1=4/π≈1.2732, b3=4/(3π)≈0.4244, |a_n|≈0; Rect: a0/2=0.25, |C1|=sin(π/4)/π≈0.2251',
      measured: `b1=${sqFs.coefficients[1].bn.toFixed(4)}, b3=${sqFs.coefficients[3].bn.toFixed(4)}, Rect C0=${rectFs.c0.toFixed(4)}, |C1|=${rectFs.coefficients[1].cnMag.toFixed(4)}`,
      errorDesc: `Δb1=${b1Err.toExponential(1)}, ΔC0=${rectDcErr.toExponential(1)}, |Trig−Cpx|=${maxTrigComplexDiff.toExponential(1)}`,
      acceptanceCriteria: 'max|b_n−theo| < 0.005 V, |a0/2−0.25| < 0.003 V, max|Trig−Complex| < 1e-12',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-23: Fourier Series Convergence & Gibbs Phenomenon
  {
    const sq30 = computeFourierSeries({
      signalType: 'square',
      fundamentalFreqHz: 2.0,
      amplitude: 1.0,
      numHarmonics: 30,
      dutyCycle: 0.5,
      symmetry: 'odd',
      dcOffset: 0,
      cyclesToPlot: 2,
    });
    const tri15 = computeFourierSeries({
      signalType: 'triangle',
      fundamentalFreqHz: 2.0,
      amplitude: 1.0,
      numHarmonics: 15,
      dutyCycle: 0.5,
      symmetry: 'even',
      dcOffset: 0,
      cyclesToPlot: 2,
    });

    const p5 = sq30.convergenceCurve.find((c) => c.nHarmonics === 5);
    const p30 = sq30.convergenceCurve.find((c) => c.nHarmonics === 30);
    const rmseImproved = p5 && p30 ? p30.rmse < p5.rmse : false;
    const passed =
      sq30.gibbsOvershootPct >= 7.0 &&
      sq30.gibbsOvershootPct <= 11.5 &&
      rmseImproved &&
      tri15.gibbsOvershootPct < 0.5;

    results.push({
      id: 'CT-23',
      name: 'Fourier Series Convergence & Gibbs Phenomenon',
      category: 'Fourier Series',
      inputParams: 'Square wave (discontinuous, N=30) vs Triangle wave (continuous, N=15)',
      theoretical: 'Square retains ~8.9% Gibbs overshoot (RMSE drops with N); Triangle < 0.5% overshoot',
      measured: `Square Gibbs=${sq30.gibbsOvershootPct.toFixed(2)}% (RMSE ${p5?.rmse.toFixed(3)}→${p30?.rmse.toFixed(3)}), Triangle=${tri15.gibbsOvershootPct.toFixed(3)}%`,
      errorDesc: `ΔGibbs vs 8.95% = ${(sq30.gibbsOvershootPct - 8.95).toFixed(2)}%`,
      acceptanceCriteria: 'Square Gibbs 7–11.5%, RMSE(30)<RMSE(5); Triangle overshoot < 0.5%',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-24: Superheterodyne Mixer Sum/Diff & RF-to-IF Conversion
  {
    const sig = generateCTSignal(
      { ...BASE_CT_PARAMS, signalType: 'cosine', amplitude: 1.5, frequencyHz: 4.0, durationSec: 2.0 },
      1001
    );
    const p = {
      ...createDefaultSuperhetParams(false),
      modulationType: 'dsb-sc' as const,
      carrierFreqHz: 180,
      rfCenterFreqHz: 180,
      ifTargetFreqHz: 45,
      ifCenterFreqHz: 45,
      injectionMode: 'high-side' as const,
      channelMode: 'ideal' as const,
      noiseEnabled: false,
    };
    const res = simulateSuperheterodyneLink(sig.t, sig.x, p);
    // Inspect mixerOut spectrum around f_IF = 45 Hz and f_sum = 405 Hz
    const fS = res.spectrumMixerOut.freqsSingle;
    const aS = res.spectrumMixerOut.ampSingle;
    let peakIfAmp = 0;
    let peakIfFreq = 0;
    let peakSumAmp = 0;
    let peakSumFreq = 0;
    for (let k = 0; k < fS.length; k++) {
      if (fS[k] > 25 && fS[k] < 65 && aS[k] > peakIfAmp) {
        peakIfAmp = aS[k];
        peakIfFreq = fS[k];
      }
      if (fS[k] > 380 && fS[k] < 430 && aS[k] > peakSumAmp) {
        peakSumAmp = aS[k];
        peakSumFreq = fS[k];
      }
    }
    const ifErr = Math.abs(peakIfFreq - 45);
    const sumErr = Math.abs(peakSumFreq - 405);
    const passed =
      ifErr < 5.0 &&
      sumErr < 5.0 &&
      peakIfAmp > 0.1 &&
      peakSumAmp > 0.1 &&
      res.metrics.ifSumRejectionDb > 30;

    results.push({
      id: 'CT-24',
      name: 'Superheterodyne Mixer Sum/Diff & RF-to-IF Conversion',
      category: 'Superheterodyne',
      inputParams: 'DSB-SC f_RF=180 Hz, f_IF=45 Hz, High-Side f_LO=225 Hz (g=1, no noise)',
      theoretical: 'Mixer spectrum peaks near f_IF=45 Hz (45±4 Hz) & f_sum=405 Hz; IF Filter removes sum (>30 dB)',
      measured: `Mixer f_diff=${peakIfFreq.toFixed(1)} Hz, f_sum=${peakSumFreq.toFixed(1)} Hz, IF Sum Rej=${res.metrics.ifSumRejectionDb.toFixed(1)} dB`,
      errorDesc: `Δf_IF=${ifErr.toFixed(1)} Hz, Δf_sum=${sumErr.toFixed(1)} Hz`,
      acceptanceCriteria: 'Mixer peaks within ±5 Hz of 45 & 405 Hz; IF sum rejection > 30 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-25: Superheterodyne High-Side & Low-Side Injection
  {
    const sig = generateCTSignal(
      { ...BASE_CT_PARAMS, signalType: 'cosine', amplitude: 1.5, frequencyHz: 4.0, durationSec: 2.0 },
      1001
    );
    const base = {
      ...createDefaultSuperhetParams(false),
      modulationType: 'fm' as const,
      carrierFreqHz: 180,
      rfCenterFreqHz: 180,
      ifTargetFreqHz: 45,
      ifCenterFreqHz: 45,
      ifBandwidthHz: 60,
      channelMode: 'ideal' as const,
      noiseEnabled: false,
    };
    const high = simulateSuperheterodyneLink(sig.t, sig.x, { ...base, injectionMode: 'high-side' });
    const low = simulateSuperheterodyneLink(sig.t, sig.x, { ...base, injectionMode: 'low-side' });

    const passed =
      Math.abs(high.metrics.loActualFreqHz - 225) < 1e-6 &&
      Math.abs(high.metrics.imageFreqHz - 270) < 1e-6 &&
      Math.abs(low.metrics.loActualFreqHz - 135) < 1e-6 &&
      Math.abs(low.metrics.imageFreqHz - 90) < 1e-6 &&
      high.metrics.correlation > 0.98 &&
      low.metrics.correlation > 0.98;

    results.push({
      id: 'CT-25',
      name: 'Superheterodyne High-Side & Low-Side Injection',
      category: 'Superheterodyne',
      inputParams: 'f_RF=180 Hz, f_IF=45 Hz (High-Side vs Low-Side) with FM signal',
      theoretical: 'High: f_LO=225 Hz, f_img=270 Hz; Low: f_LO=135 Hz, f_img=90 Hz; both recover m(t)',
      measured: `High(LO=${high.metrics.loActualFreqHz}, img=${high.metrics.imageFreqHz}, ρ=${high.metrics.correlation.toFixed(3)}) | Low(LO=${low.metrics.loActualFreqHz}, img=${low.metrics.imageFreqHz}, ρ=${low.metrics.correlation.toFixed(3)})`,
      errorDesc: `min ρ = ${Math.min(high.metrics.correlation, low.metrics.correlation).toFixed(4)}`,
      acceptanceCriteria: 'Exact LO/Image frequencies & ρ > 0.98 in both injection modes',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-26: Image Frequency Aliasing & RF Preselector Rejection
  {
    const sig = generateCTSignal(
      { ...BASE_CT_PARAMS, signalType: 'cosine', amplitude: 1.5, frequencyHz: 4.0, durationSec: 2.0 },
      1001
    );
    const common = {
      ...createDefaultSuperhetParams(false),
      modulationType: 'am' as const,
      carrierFreqHz: 180,
      rfCenterFreqHz: 180,
      ifTargetFreqHz: 45,
      ifCenterFreqHz: 45,
      injectionMode: 'high-side' as const,
      imageInterfererEnabled: true,
      imageAmplitude: 1.8,
      channelMode: 'ideal' as const,
      noiseEnabled: false,
    };
    const bypassed = simulateSuperheterodyneLink(sig.t, sig.x, { ...common, rfBypass: true });
    const filtered = simulateSuperheterodyneLink(sig.t, sig.x, {
      ...common,
      rfBypass: false,
      rfBandwidthHz: 40,
      rfFilterOrder: 6,
    });
    const rhoGain = filtered.metrics.correlation - bypassed.metrics.correlation;
    const passed =
      filtered.metrics.rfImageRejectionDb > 30 &&
      bypassed.metrics.correlation < 0.7 &&
      filtered.metrics.correlation > 0.98 &&
      rhoGain > 0.25;

    results.push({
      id: 'CT-26',
      name: 'Image Frequency Aliasing & RF Preselector Rejection',
      category: 'Superheterodyne',
      inputParams: 'Image interferer at 270 Hz (A=1.8 V): RF Bypassed vs Order-6 Preselector (40 Hz BW)',
      theoretical: 'Bypassed RF leaks 270 Hz → f_IF; Preselector rejects image by > 30 dB & restores ρ',
      measured: `Bypassed ρ=${bypassed.metrics.correlation.toFixed(3)} | Filtered Rej=${filtered.metrics.rfImageRejectionDb.toFixed(1)} dB, ρ=${filtered.metrics.correlation.toFixed(3)}`,
      errorDesc: `Δρ = +${rhoGain.toFixed(3)}, RF Rej = ${filtered.metrics.rfImageRejectionDb.toFixed(1)} dB`,
      acceptanceCriteria: 'RF rejection > 30 dB & ρ_filtered − ρ_bypassed > 0.25',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-27: IF Selectivity & Multi-Modulation Superhet Recovery
  {
    const sig = generateCTSignal(
      { ...BASE_CT_PARAMS, signalType: 'cosine', amplitude: 1.5, frequencyHz: 4.0, durationSec: 2.0 },
      1001
    );
    const adjTest = simulateSuperheterodyneLink(sig.t, sig.x, {
      ...createDefaultSuperhetParams(false),
      adjacentInterfererEnabled: true,
      adjacentOffsetHz: 28,
      adjacentAmplitude: 1.5,
      rfBandwidthHz: 90,
      ifBandwidthHz: 26,
      ifFilterOrder: 6,
      noiseEnabled: false,
    });

    const mods = ['am', 'dsb-sc', 'ssb-usb', 'fm'] as const;
    const rhos = mods.map((mod) =>
      simulateSuperheterodyneLink(sig.t, sig.x, {
        ...createDefaultSuperhetParams(false),
        modulationType: mod,
        ifBandwidthHz: mod === 'fm' ? 60 : 40,
        channelSnrDb: 28,
      }).metrics.correlation
    );
    const minRho = Math.min(...rhos);
    const passed = adjTest.metrics.ifAdjacentRejectionDb > 15 && minRho >= 0.96;

    results.push({
      id: 'CT-27',
      name: 'IF Selectivity & Multi-Modulation Superhet Recovery',
      category: 'Superheterodyne',
      inputParams: 'Adjacent signal (+28 Hz) w/ narrow IF (26 Hz) + Link recovery across AM/DSB/SSB/FM',
      theoretical: 'IF adjacent rejection > 15 dB & ρ ≥ 0.96 across AM, DSB-SC, SSB-USB & FM',
      measured: `IF Adj Rej=${adjTest.metrics.ifAdjacentRejectionDb.toFixed(1)} dB | min ρ=${minRho.toFixed(4)}`,
      errorDesc: `AM=${rhos[0].toFixed(3)}, DSB=${rhos[1].toFixed(3)}, SSB=${rhos[2].toFixed(3)}, FM=${rhos[3].toFixed(3)}`,
      acceptanceCriteria: 'IF adj rejection > 15 dB & all 4 modulation modes achieve ρ ≥ 0.96',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-28: Friis Cascaded Noise Figure & Link Budget Metrics
  {
    const sig = generateCTSignal(
      { ...BASE_CT_PARAMS, signalType: 'cosine', amplitude: 1.5, frequencyHz: 4.0, durationSec: 2.0 },
      1001
    );
    const lowNf = simulateSuperheterodyneLink(sig.t, sig.x, {
      ...createDefaultSuperhetParams(false),
      channelMode: 'impaired',
      channelGain: 0.5,
      noiseEnabled: false,
      rfBypass: false,
      lnaGainDb: 14,
      lnaNoiseFigureDb: 2.0,
      mixerConversionGainDb: 0,
      mixerNoiseFigureDb: 6.0,
      ifAmpNoiseFigureDb: 4.0,
    });
    const highNf = simulateSuperheterodyneLink(sig.t, sig.x, {
      ...createDefaultSuperhetParams(false),
      channelMode: 'impaired',
      channelGain: 0.5,
      noiseEnabled: false,
      rfBypass: false,
      lnaGainDb: 4,
      lnaNoiseFigureDb: 9.0,
      mixerConversionGainDb: 0,
      mixerNoiseFigureDb: 8.0,
      ifAmpNoiseFigureDb: 6.0,
    });

    // Exact Friis verification for lowNf: rfLoss = 0.8 dB
    const g1 = Math.pow(10, -0.8 / 10);
    const f1 = 1 / g1;
    const g2 = Math.pow(10, 14 / 10);
    const f2 = Math.pow(10, 2 / 10);
    const g3 = 1.0;
    const f3 = Math.pow(10, 6 / 10);
    const f4 = Math.pow(10, 4 / 10);
    const theoF = f1 + (f2 - 1) / g1 + (f3 - 1) / (g1 * g2) + (f4 - 1) / (g1 * g2 * g3);
    const theoNfDb = 10 * Math.log10(theoF);

    const nfErr = Math.abs(lowNf.metrics.cascadedNoiseFigureDb - theoNfDb);
    const attenErr = Math.abs(lowNf.metrics.channelAttenuationDb - 20 * Math.log10(2)); // 6.0206 dB
    const passed =
      nfErr < 1e-6 &&
      attenErr < 0.05 &&
      highNf.metrics.cascadedNoiseFigureDb > lowNf.metrics.cascadedNoiseFigureDb + 5;

    results.push({
      id: 'CT-28',
      name: 'Friis Cascaded Noise Figure & Link Budget Metrics',
      category: 'Superheterodyne',
      inputParams: 'LNA(G=14dB, NF=2dB) vs Low-Gain High-NF LNA(G=4dB, NF=9dB); Channel g=0.5',
      theoretical: `Friis NF=${theoNfDb.toFixed(3)} dB, Channel Atten=6.02 dB; High-NF > Low-NF + 5 dB`,
      measured: `Low NF=${lowNf.metrics.cascadedNoiseFigureDb.toFixed(3)} dB, High NF=${highNf.metrics.cascadedNoiseFigureDb.toFixed(3)} dB, Atten=${lowNf.metrics.channelAttenuationDb.toFixed(2)} dB`,
      errorDesc: `ΔNF=${nfErr.toExponential(1)} dB, ΔAtten=${attenErr.toFixed(3)} dB`,
      acceptanceCriteria: '|NF_meas − NF_Friis| < 1e-6 dB, |Atten − 6.02 dB| < 0.05 dB, NF_high > NF_low + 5 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-29: User-Defined Math Expression & Sampling Rate Control
  {
    const exprParams: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'expression',
      expressionText: '2*cos(2*pi*5*t) + 0.5*sin(2*pi*15*t)',
      samplingRateHz: 1000,
      durationSec: 2.0,
      maxFreqHz: 30,
    };
    const exprSig = generateCTSignal(exprParams);
    const ft = computeContinuousFourierTransform(exprParams, 1001, 401);
    const peak5 = ft.dominantFrequencies.find((d) => Math.abs(Math.abs(d.frequencyHz) - 5) <= 0.35);
    const peak15 = ft.dominantFrequencies.find((d) => Math.abs(Math.abs(d.frequencyHz) - 15) <= 0.35);
    const fsErr = Math.abs((ft.samplingFrequencyHz ?? 0) - 1000);
    const passed =
      !exprSig.expressionError &&
      exprSig.t.length === 2001 &&
      fsErr < 1 &&
      Boolean(peak5) &&
      Boolean(peak15) &&
      (ft.frequencyResolutionHz ?? 0) > 0;

    results.push({
      id: 'CT-29',
      name: 'User-Defined Math Expression & Sampling Rate Control',
      category: 'Signal Generation',
      inputParams: 'x(t) = 2*cos(2*pi*5*t) + 0.5*sin(2*pi*15*t) @ fs = 1000 Hz, T = 2.0 s',
      theoretical: 'No parse errors, fs=1000 Hz, CTFT peaks at 5 Hz & 15 Hz',
      measured: `fs=${(ft.samplingFrequencyHz ?? 0).toFixed(1)} Hz, Δf=${(ft.frequencyResolutionHz ?? 0).toFixed(3)} Hz, peaks=${peak5 ? '5Hz ' : ''}${peak15 ? '15Hz' : ''}`,
      errorDesc: exprSig.expressionError ?? `N=${exprSig.t.length} samples`,
      acceptanceCriteria: 'expressionError = null, samplingFrequencyHz = 1000, dominant peaks ±0.35 Hz',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-30: Periodic Audio Segment & Video Frame Spatial Fourier Series
  {
    const audio = generateSyntheticStereoTestAudio(44100, 1.0);
    const seg = extractPeriodicAudioSegment(audio, 'left', 0.1, 2);
    const audioFs = computeSampledFourierSeries(
      seg.segment,
      seg.segmentDurationSec,
      24,
      seg.startSec
    );
    const vid = generateSyntheticVideoFrames(80, 60, 2, 0.2);
    const frameLo = reconstructVideoFrameFourierSeries(vid.frames[0].rgba, 80, 60, 'luminance', 8);
    const frameHi = reconstructVideoFrameFourierSeries(vid.frames[0].rgba, 80, 60, 'luminance', 36);
    const psnrGain = frameHi.psnrDb - frameLo.psnrDb;
    const passed =
      seg.estimatedFundamentalHz > 60 &&
      audioFs.rmse < 0.05 &&
      psnrGain > 4.0;

    results.push({
      id: 'CT-30',
      name: 'Periodic Audio Segment & Video Frame Spatial Fourier Series',
      category: 'Fourier Series',
      inputParams: 'Stereo audio periodic segment extraction + 80×60 video frame FS (N=8 vs N=36)',
      theoretical: 'Periodic audio RMSE < 0.05 (N=24); Video frame PSNR(N=36) > PSNR(N=8) + 4 dB',
      measured: `Audio f0=${seg.estimatedFundamentalHz.toFixed(1)} Hz (RMSE=${audioFs.rmse.toFixed(4)}) | Video PSNR: ${frameLo.psnrDb.toFixed(1)}→${frameHi.psnrDb.toFixed(1)} dB`,
      errorDesc: `ΔPSNR=+${psnrGain.toFixed(2)} dB`,
      acceptanceCriteria: 'Audio FS RMSE < 0.05, f0 > 60 Hz & Video FS PSNR(36) > PSNR(8) + 4 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-31: Aliasing & Nyquist Analyzer (Dedicated Stems, Folding Frequency & Reconstruction)
  {
    const nyqSigParams: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 1.5,
      frequencyHz: 15,
      durationSec: 0.4,
      maxFreqHz: 40,
    };
    const ctRef = generateCTSignal(nyqSigParams);
    const sigData = { t: Array.from(ctRef.t), x: Array.from(ctRef.x) };

    const overRes = analyzeNyquistSampling({
      inputSource: 'math',
      params: nyqSigParams,
      signalData: sigData,
      fs: 80,
      reconstructionMethod: 'sinc',
      plotFreqSpanHz: 100,
    });
    const critRes = analyzeNyquistSampling({
      inputSource: 'math',
      params: nyqSigParams,
      signalData: sigData,
      fs: 30,
      reconstructionMethod: 'sinc',
      plotFreqSpanHz: 100,
    });
    const underRes = analyzeNyquistSampling({
      inputSource: 'math',
      params: nyqSigParams,
      signalData: sigData,
      fs: 20,
      reconstructionMethod: 'sinc',
      plotFreqSpanHz: 100,
    });

    const stemSpacingOk =
      overRes.sampleIndices.length >= 10 &&
      Math.abs(overRes.tSamples[1] - overRes.tSamples[0] - 1 / 80) < 1e-9;
    const passed =
      overRes.status === 'oversampling' &&
      overRes.statusColor === 'green' &&
      overRes.reconstructionCorrelation > 0.99 &&
      critRes.status === 'critical' &&
      critRes.statusColor === 'yellow' &&
      underRes.status === 'undersampling' &&
      underRes.statusColor === 'red' &&
      Math.abs(underRes.apparentAliasFreqHz - 5) < 1e-6 &&
      stemSpacingOk &&
      overRes.tsSec === 1 / 80 &&
      overRes.nyquistFreqHz === 40 &&
      overRes.nyquistRateHz === 30;

    results.push({
      id: 'CT-31',
      name: 'Nyquist & Aliasing Analyzer (Oversampling / Critical / Folded Alias)',
      category: 'Sampling & Aliasing',
      inputParams: 'fm=15Hz cosine: Over fs=80Hz, Crit fs=30Hz, Under fs=20Hz (Nyquist=30Hz)',
      theoretical: 'Green(Over, ρ>0.99), Yellow(Crit), Red(Under, f_alias=|15−20|=5.00 Hz), Ts=1/fs',
      measured: `Over ρ=${overRes.reconstructionCorrelation.toFixed(4)}, Crit=${critRes.status}, Under f_alias=${underRes.apparentAliasFreqHz.toFixed(2)} Hz`,
      errorDesc: `Δf_alias=${Math.abs(underRes.apparentAliasFreqHz - 5).toExponential(1)} Hz`,
      acceptanceCriteria: 'Green/Yellow/Red classification exact, folded f_alias=5Hz & over ρ > 0.99',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-32: Unified Sampling -> DFT/IFFT -> Hilbert Workflow (Math, Audio & Video)
  {
    const mathSig = generateCTSignal({
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 1.0,
      frequencyHz: 10,
      durationSec: 0.5,
    });
    const audio = generateSyntheticStereoTestAudio(8000, 0.25);
    const audioInt = extractAudioInterval(audio, 'left', 0.02, 0.05, 512);
    const vid = generateSyntheticVideoFrames(128, 96, 2, 0.2);
    const vidLine = extractFrameScanline(vid.frames[0], 'horizontal', 48, 'luminance', true);

    const baseDftConfig: InteractiveDftConfig = {
      preset: 'all',
      lowCutoffHz: 50,
      highCutoffHz: 200,
      topKCount: 8,
      excludedPositiveBins: [],
    };

    const pMath = buildUnifiedSignalPipeline({
      tContinuous: Array.from(mathSig.t),
      xContinuous: Array.from(mathSig.x),
      tSamples: Array.from(mathSig.t),
      xSamples: Array.from(mathSig.x),
      sampleIndices: Array.from({ length: mathSig.t.length }, (_, i) => i),
      fs: 1 / Math.max(1e-9, mathSig.t[1] - mathSig.t[0]),
      dftConfig: baseDftConfig,
    });
    const pAudio = buildUnifiedSignalPipeline({
      tContinuous: Array.from(audioInt.t),
      xContinuous: Array.from(audioInt.x),
      tSamples: Array.from(audioInt.t),
      xSamples: Array.from(audioInt.x),
      sampleIndices: Array.from({ length: audioInt.t.length }, (_, i) => i),
      fs: 1 / Math.max(1e-9, audioInt.t[1] - audioInt.t[0]),
      dftConfig: baseDftConfig,
    });
    const pVid = buildUnifiedSignalPipeline({
      tContinuous: Array.from(vidLine.axis),
      xContinuous: Array.from(vidLine.signal),
      tSamples: Array.from(vidLine.axis),
      xSamples: Array.from(vidLine.signal),
      sampleIndices: Array.from({ length: vidLine.axis.length }, (_, i) => i),
      fs: 1 / Math.max(1e-9, vidLine.axis[1] - vidLine.axis[0]),
      dftConfig: { ...baseDftConfig, preset: 'top-k', topKCount: 12 },
    });

    const passed =
      pMath.dft.rmse < 1e-6 &&
      pMath.hilbert.hilbertRecoveryRmse === 0 &&
      pAudio.dft.rmse < 1e-6 &&
      pAudio.hilbert.hilbertRecoveryRmse === 0 &&
      pVid.dft.correlation > 0.9 &&
      pVid.hilbert.hilbertRecoveryRmse === 0;

    results.push({
      id: 'CT-32',
      name: 'Unified DFT/IFFT & Hilbert Pipeline (Math, Audio & Video)',
      category: 'Signal Transforms',
      inputParams: 'All-bin IFFT on Math & Audio, Top-12 IFFT on Video scanline + Hilbert analytic Re{xa}=x',
      theoretical: 'All-bin DFT→IFFT RMSE < 1e-6; Top-12 Video ρ > 0.90; Re{x_a}=x exact',
      measured: `Math RMSE=${pMath.dft.rmse.toExponential(1)}, Audio RMSE=${pAudio.dft.rmse.toExponential(1)}, Video Top-12 ρ=${pVid.dft.correlation.toFixed(4)}`,
      errorDesc: `Hilbert Re{xa} RMSE=${pMath.hilbert.hilbertRecoveryRmse}`,
      acceptanceCriteria: 'Unified pipeline supports Math/Audio/Video with exact IFFT & Hilbert recovery',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  return results;
}
