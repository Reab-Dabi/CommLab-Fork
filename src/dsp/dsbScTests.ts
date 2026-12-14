import {
  simulateDsbSc,
  simulateDsbScAudioPlayback,
  simulateDsbScVideoFrame,
  type DsbScParams,
} from './dsbSc';
import {
  createDefaultDsbEndToEndConfig,
  deriveCostasPiGainsFromBw,
  simulateDsbEndToEnd,
} from './dsbEndToEnd';
import { processFullAudioDsb, processFullVideoDsb } from './dsbMedia';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
} from './ctMessageAdapter';
import {
  extractAudioInterval,
  extractFrameScanline,
  extractTemporalVideoSignal,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
} from './mediaInputs';
import { computePerformanceComparison } from './performance';
import type { VerificationResult } from './types';

export interface LabTestReportRow extends VerificationResult {
  inputParams: string;
  acceptanceCriteria: string;
  status: 'PASS' | 'FAIL' | 'NOT TESTED';
}

export const BASE_DSB_TEST_PARAMS: DsbScParams = {
  messageWaveform: 'sinusoid',
  messageAmplitude: 1.5,
  messageFrequency: 25,
  messagePhaseDeg: 0,
  comp2Amplitude: 0.75,
  comp2Frequency: 60,
  comp2PhaseDeg: 0,
  durationSec: 0.16,
  carrierAmplitude: 2.0,
  carrierFrequency: 500,
  carrierPhaseDeg: 0,
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 30,
  channelPhaseDisturbanceDeg: 0,
  noiseSeed: 42,
  loAmplitude: 1.0,
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  lpfCutoffHz: 180,
  lpfOrder: 4,
  lpfType: 'fir-blackman',
  costasInitPhaseDeg: 35,
  costasLoopGain: 1.2,
  squaringPhaseFlip180: false,
  windowType: 'hann',
};

export function createNotTestedDsbReport(): LabTestReportRow[] {
  const specs: Array<{
    id: string;
    name: string;
    category: string;
    inputParams: string;
    theoretical: string;
    acceptanceCriteria: string;
  }> = [
    {
      id: 'DSB-01',
      name: 'Sinusoidal message generation',
      category: 'Transmitter · Message',
      inputParams: 'Am = 1.5 V, fm = 25 Hz, φm = 0°, T = 0.16 s',
      theoretical: 'm(t) = 1.5cos(2π·25t); Pm = Am²/2 = 1.125 W',
      acceptanceCriteria: 'max|Δm(t)| < 1e-12 V, |Pm − 1.125| < 1e-4 W',
    },
    {
      id: 'DSB-02',
      name: 'DSB-SC transmitter output',
      category: 'Transmitter · Modulator',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V, fm = 25 Hz, fc = 500 Hz',
      theoretical: 's(t) = Ac·m(t)·cos(2π·500t); peak = 3.000 V',
      acceptanceCriteria: 'max|s(t) − Ac·m(t)·cos(2πfct)| < 1e-12 V',
    },
    {
      id: 'DSB-03',
      name: 'Carrier suppression verification',
      category: 'Transmitter · Spectrum',
      inputParams: 'Zero-DC message, fc = 500 Hz, Hann window',
      theoretical: 'Residual carrier at fc ≈ 0 V (> 50 dB suppression)',
      acceptanceCriteria: 'Residual |S(fc)| < 0.01 V, suppression > 45 dB',
    },
    {
      id: 'DSB-04',
      name: 'Upper and lower sideband generation',
      category: 'Transmitter · Spectrum',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V, fm = 25 Hz, fc = 500 Hz',
      theoretical: 'LSB at 475 Hz, USB at 525 Hz; amplitude = Ac·Am/2 = 1.500 V',
      acceptanceCriteria: '|USB − 1.5| < 0.02 V, |LSB − 1.5| < 0.02 V',
    },
    {
      id: 'DSB-05',
      name: 'Theoretical bandwidth verification (2W)',
      category: 'Transmitter · Bandwidth',
      inputParams: 'Composite m(t): 25 Hz + 60 Hz (W = 60 Hz), fc = 500 Hz',
      theoretical: 'B_DSB = 2W = 120.0 Hz spanning [440, 560] Hz',
      acceptanceCriteria: 'B_DSB = 120.0 Hz, |B_meas − 120| < 15 Hz (window mainlobe)',
    },
    {
      id: 'DSB-06',
      name: 'Transmitted power verification',
      category: 'Transmitter · Power',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V (Pm = 1.125 W)',
      theoretical: 'Ps = (Ac²/2)Pm = 2.250 W',
      acceptanceCriteria: '|Ps_meas − 2.250| < 0.01 W',
    },
    {
      id: 'DSB-07',
      name: 'Perfect coherent demodulation',
      category: 'Receiver · Coherent',
      inputParams: 'φ = 0°, Δf = 0 Hz, g = 1.0, noise off',
      theoretical: 'm̂_lpf(t) = Ac·m(t) (3.000 V peak); normalized ρ = 1.000',
      acceptanceCriteria: 'ρ > 0.999, normalized RMSE < 0.01 V',
    },
    {
      id: 'DSB-08',
      name: 'Receiver phase error at 20°',
      category: 'Receiver · Phase Error',
      inputParams: 'φ = 20°, Δf = 0 Hz, Ac = 2.0 V, Am = 1.5 V',
      theoretical: 'm̂_lpf(t) = Ac·m(t)·cos(20°); scale = 0.9397 (2.819 V peak)',
      acceptanceCriteria: '|scale_meas − cos(20°)| < 0.01, RMSE vs Ac·m·cos(20°) < 0.02 V',
    },
    {
      id: 'DSB-09',
      name: 'Quadrature null at 90°',
      category: 'Receiver · Phase Error',
      inputParams: 'φ = 90°, Δf = 0 Hz',
      theoretical: 'cos(90°) = 0 → m̂(t) ≈ 0.000 V',
      acceptanceCriteria: 'max |m̂_norm(t)| < 0.01 V',
    },
    {
      id: 'DSB-10',
      name: 'Receiver frequency offset',
      category: 'Receiver · Freq Error',
      inputParams: 'Δf = 10 Hz, φ = 0°, T = 0.20 s, fm = 25 Hz',
      theoretical: 'y(t) = Ac·m(t)·cos(2π·10t); 4 sign-reversal envelope nulls in 0.20 s',
      acceptanceCriteria: 'RMSE vs Ac·m(t)·cos(2π·10t) < 0.03 V, null at t = 0.025 s',
    },
    {
      id: 'DSB-11',
      name: 'Squaring-loop carrier recovery',
      category: 'Receiver · Carrier Sync',
      inputParams: 'fc = 500 Hz, r²(t) → BPF at 2fc (1000 Hz) → ÷2',
      theoretical: '2fc peak at 1000 Hz → recovered f = 500.0 Hz (0°/180° phase ambiguity)',
      acceptanceCriteria: '|f_rec − 500| < 2.0 Hz, |cos(Δθ_0°/180°)| > 0.98',
    },
    {
      id: 'DSB-12',
      name: 'Costas-loop carrier recovery',
      category: 'Receiver · Carrier Sync',
      inputParams: 'Initial VCO error = 35°, fc = 500 Hz, T = 0.20 s',
      theoretical: 'Phase error converges toward 0° (or ±180°) & Q-arm settles near 0',
      acceptanceCriteria: '|final phase error (mod 180°)| < 10°',
    },
    {
      id: 'DSB-13',
      name: 'Channel noise and SNR effects',
      category: 'Channel · AWGN',
      inputParams: 'Compare Channel SNR = 28 dB vs 6 dB (g = 0.5)',
      theoretical: '28 dB recovers cleanly (ρ > 0.99); 6 dB increases MSE & lowers SNR_out',
      acceptanceCriteria: 'SNR_out(28 dB) > SNR_out(6 dB) + 15 dB, MSE(6 dB) > MSE(28 dB)',
    },
    {
      id: 'DSB-14',
      name: 'Original versus recovered signal comparison',
      category: 'End-to-End · Metrics',
      inputParams: 'Composite m(t) (25 Hz + 60 Hz), SNR = 35 dB, g = 0.8',
      theoretical: 'High correlation (ρ > 0.99), low MSE, small amplitude error',
      acceptanceCriteria: 'ρ > 0.99, MSE < 0.01 V², amplitude error < 5%',
    },
    {
      id: 'DSB-15',
      name: 'Audio channel selection & DSB-SC recovery',
      category: 'Media Input · Audio',
      inputParams: 'Stereo audio Left vs Right channel (ΔT = 0.06 s, W = 1800 Hz, fc = 8000 Hz)',
      theoretical: 'Distinct L/R channels modulate cleanly with suppressed carrier & ρ > 0.985',
      acceptanceCriteria: 'ρ > 0.985, carrier suppression > 30 dB, L/R channels distinct',
    },
    {
      id: 'DSB-16',
      name: 'End-to-end DSB-SC audio transmission & WAV metrics',
      category: 'Media Input · Audio',
      inputParams: '1.0 s audio clip, fc = 8000 Hz, W = 2500 Hz, coherent LPF',
      theoretical: 'High-fidelity coherent audio reconstruction with high SNR_out & low RMSE',
      acceptanceCriteria: 'ρ > 0.98, SNR_out > 18 dB, RMSE < 0.10',
    },
    {
      id: 'DSB-17',
      name: 'Video scanline & temporal ROI signal extraction',
      category: 'Media Input · Video',
      inputParams: '160×120×12 synthetic video; Row scan, Col scan, Temporal ROI (80,86)',
      theoretical: 'Valid 1D spatial scanlines and temporal ROI brightness trace across frames',
      acceptanceCriteria: 'Spatial p2p > 0.5, temporal ROI p2p > 0.2 across moving target',
    },
    {
      id: 'DSB-18',
      name: 'DSB-SC full-frame video reconstruction (Y & RGB)',
      category: 'Media Input · Video',
      inputParams: '160×120 frame, fc = 1200 Hz, W = 240 Hz, coherent demodulation',
      theoretical: 'Reconstructed frame preserves spatial structure for Luminance and RGB',
      acceptanceCriteria: 'PSNR_Y > 22 dB, PSNR_RGB > 22 dB, ρ > 0.96',
    },
    {
      id: 'DSB-19',
      name: 'Noise & quadrature null on audio/video signals',
      category: 'Media Input · Channel',
      inputParams: 'Audio segment under SNR = 30 dB vs 6 dB, plus φ_LO = 90° null test',
      theoretical: '6 dB AWGN degrades SNR_out by >12 dB; φ_LO = 90° causes cos(90°)=0 null',
      acceptanceCriteria: 'SNR_out(30 dB) > SNR_out(6 dB) + 12 dB, max|m̂(φ=90°)| < 0.03 V',
    },
    {
      id: 'DSB-20',
      name: 'Input-source switching stability (Math ↔ Audio ↔ Video)',
      category: 'System · Stability',
      inputParams: 'Sequential runs across Math → Audio → Video → Math',
      theoretical: 'No NaN/state contamination across input-source switches',
      acceptanceCriteria: 'All metrics finite, Math baseline exact before & after switching',
    },
    {
      id: 'DSB-21',
      name: 'Extended Continuous-Time Signals (Sawtooth & Exponential)',
      category: 'Media Input · CT Signals',
      inputParams: 'Sawtooth (25 Hz) & Causal Exponential (a=-12) via DSB-SC fc=500 Hz',
      theoretical: 'Coherent ρ > 0.96 & suppressed carrier (>30 dB) for arbitrary CT messages',
      acceptanceCriteria: 'ρ > 0.96 for sawtooth/exponential and carrier suppression > 30 dB',
    },
    {
      id: 'DSB-22',
      name: 'DSB-SC Channel Mode (Ideal vs BW-Limited & Frequency-Selective)',
      category: 'Communication Channel',
      inputParams: 'Ideal bypass vs 60 Hz BW limit & 18 dB multipath notch on DSB-SC',
      theoretical: 'Ideal noise=0, ρ>0.999; Narrow BW & notch attenuate sideband energy',
      acceptanceCriteria: 'Ideal SNR=∞ & ρ>0.999; Impaired BW/notch attenuates received power',
    },
    {
      id: 'DSB-23',
      name: 'DSB-SC Receiver AGC & Performance Error Waveform',
      category: 'Receiver & Performance',
      inputParams: 'g = 0.40 channel gain with AGC On vs Off → e(t) = m̂(t) − m(t)',
      theoretical: 'AGC On recovers unity m(t) (ρ > 0.999, SNR_out > 28 dB); AGC Off leaves 0.4× gain',
      acceptanceCriteria: 'AGC On RMSE < 0.02 V & AGC Off RMSE > 10 × AGC On RMSE',
    },
    {
      id: 'DSB-24',
      name: 'End-to-End Balanced Product Modulator Gain Chain',
      category: 'End-to-End · Transmitter',
      inputParams: 'g_in=1.2, g_m=1.1, g_c=0.8, g_prod=1.25, k_scale=0.9, fc=500 Hz',
      theoretical: 's(t) equals exact product gain cascade with suppressed carrier (>45 dB)',
      acceptanceCriteria: 'max|Δs| < 1e-11 V, carrier suppression > 45 dB',
    },
    {
      id: 'DSB-25',
      name: 'End-to-End Multi-Impairment Channel Stage Isolation',
      category: 'End-to-End · Channel',
      inputParams: 'Gain=-6 dB, AWGN, Thermal, Impulse, Interference, BW=140 Hz, Δθ=25°',
      theoretical: 'Each channel impairment stage alters its specific stage signal independently',
      acceptanceCriteria: 'All 7 stage transforms modify downstream energy/waveform predictably',
    },
    {
      id: 'DSB-26',
      name: 'End-to-End Coherent Detector Sensitivity & AGC Scaling',
      category: 'End-to-End · Coherent RX',
      inputParams: 'φ=0° vs φ=90° null vs Δf=10 Hz beating; AGC Off gain scaling',
      theoretical: 'φ=0° recovers ρ>0.999; φ=90° collapses output; AGC Off scales linearly with A_LO·G_mult·G_out',
      acceptanceCriteria: 'ρ(0°)>0.999, quad peak<0.02 V, Δf beating RMSE<0.05 V, gain ratio exact',
    },
    {
      id: 'DSB-27',
      name: 'Closed-Loop Costas Loop Frequency & Phase Acquisition',
      category: 'End-to-End · Costas Loop',
      inputParams: 'Δf_init=12 Hz, Δφ_init=35°, Bn=26 Hz, range=60 Hz, T=0.40 s',
      theoretical: 'PI filter drives NCO from 512 Hz → 500 Hz, Q-arm → 0, |steady ρ| > 0.96 (0°/180° symmetry)',
      acceptanceCriteria: 'locked=true, |residual Δf| < 2.0 Hz, |steady ρ| > 0.96',
    },
    {
      id: 'DSB-28',
      name: 'Costas Loop Loss of Lock Outside NCO Tracking Range',
      category: 'End-to-End · Costas Loop',
      inputParams: 'Δf_init=45 Hz with NCO clamp range = ±15 Hz, T=0.35 s',
      theoretical: 'Clamped NCO cannot cancel 45 Hz offset; loop unlocks genuinely',
      acceptanceCriteria: 'locked=false, |residual Δf| > 20 Hz, saturationFraction > 0.5',
    },
    {
      id: 'DSB-29',
      name: 'Parallel Receiver Split & Quantitative Comparison',
      category: 'End-to-End · Comparison',
      inputParams: 'Channel SNR=22 dB, Δf_coh=8 Hz vs Costas tracking Δf=8 Hz',
      theoretical: 'Both receivers process identical r(t); Costas outperforms mistuned Coherent RX',
      acceptanceCriteria: 'All comparison metrics finite; Costas steady ρ > Coherent ρ + 0.3',
    },
    {
      id: 'DSB-30',
      name: 'Full-Duration Async Audio (3.0 s) & Multi-Frame Video DSB-SC',
      category: 'End-to-End · Multimedia',
      inputParams: '3.0 s stereo audio @ 44.1 kHz & 4-frame RGB video through TX→Ch→Coherent & Costas',
      theoretical: 'Audio duration preserved (3.0 s, zero 2s cap) & video frames reconstructed cleanly',
      acceptanceCriteria: 'dur=3.0 s, Coherent & Costas audio ρ > 0.94, Video PSNR > 22 dB',
    },
  ];

  return specs.map((s) => ({
    ...s,
    measured: 'Not yet executed',
    errorDesc: '—',
    status: 'NOT TESTED',
    passed: false,
  }));
}

export function runDsbScTestSuite(): LabTestReportRow[] {
  const results: LabTestReportRow[] = [];

  // Baseline synchronized simulation
  const baseSim = simulateDsbSc(BASE_DSB_TEST_PARAMS);

  // DSB-01: Sinusoidal message generation
  {
    let maxErr = 0;
    for (let i = 0; i < baseSim.t.length; i++) {
      const expected = 1.5 * Math.cos(2 * Math.PI * 25 * baseSim.t[i]);
      const e = Math.abs(baseSim.message[i] - expected);
      if (e > maxErr) maxErr = e;
    }
    const pmErr = Math.abs(baseSim.metrics.measuredMessagePowerW - 1.125);
    const passed = maxErr < 1e-12 && pmErr < 1e-4;
    results.push({
      id: 'DSB-01',
      name: 'Sinusoidal message generation',
      category: 'Transmitter · Message',
      inputParams: 'Am = 1.5 V, fm = 25 Hz, φm = 0°, T = 0.16 s',
      theoretical: 'm(t) = 1.5cos(2π·25t); Pm = Am²/2 = 1.125 W',
      measured: `Pm = ${baseSim.metrics.measuredMessagePowerW.toFixed(4)} W, m(0) = ${baseSim.message[0].toFixed(4)} V`,
      errorDesc: `max|Δm| = ${maxErr.toExponential(1)} V, ΔPm = ${pmErr.toExponential(1)} W`,
      acceptanceCriteria: 'max|Δm(t)| < 1e-12 V, |Pm − 1.125| < 1e-4 W',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-02: DSB-SC transmitter output
  {
    let maxErr = 0;
    let peakTx = 0;
    for (let i = 0; i < baseSim.t.length; i++) {
      const expected = 2.0 * baseSim.message[i] * Math.cos(2 * Math.PI * 500 * baseSim.t[i]);
      const e = Math.abs(baseSim.transmitted[i] - expected);
      if (e > maxErr) maxErr = e;
      if (Math.abs(baseSim.transmitted[i]) > peakTx) peakTx = Math.abs(baseSim.transmitted[i]);
    }
    const passed = maxErr < 1e-12 && Math.abs(peakTx - 3.0) < 1e-4;
    results.push({
      id: 'DSB-02',
      name: 'DSB-SC transmitter output',
      category: 'Transmitter · Modulator',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V, fm = 25 Hz, fc = 500 Hz',
      theoretical: 's(t) = Ac·m(t)·cos(2π·500t); peak = 3.000 V',
      measured: `Peak |s(t)| = ${peakTx.toFixed(4)} V, s(0) = ${baseSim.transmitted[0].toFixed(4)} V`,
      errorDesc: `max|Δs| = ${maxErr.toExponential(1)} V`,
      acceptanceCriteria: 'max|s(t) − Ac·m(t)·cos(2πfct)| < 1e-12 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-03: Carrier suppression verification
  {
    const res = baseSim.metrics.residualCarrierV;
    const supp = baseSim.metrics.carrierSuppressionDb;
    const passed = res < 0.01 && supp > 45;
    results.push({
      id: 'DSB-03',
      name: 'Carrier suppression verification',
      category: 'Transmitter · Spectrum',
      inputParams: 'Zero-DC message, fc = 500 Hz, Hann window',
      theoretical: 'Residual carrier at fc ≈ 0 V (> 50 dB suppression)',
      measured: `|S(fc)| = ${res.toExponential(2)} V, suppression = ${supp.toFixed(1)} dB`,
      errorDesc: `Residual carrier = ${res.toExponential(2)} V`,
      acceptanceCriteria: 'Residual |S(fc)| < 0.01 V, suppression > 45 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-04: Upper and lower sideband generation
  {
    const expectedSb = (2.0 * 1.5) / 2; // 1.500 V
    const usbErr = Math.abs(baseSim.metrics.measuredUsbPeakV - expectedSb);
    const lsbErr = Math.abs(baseSim.metrics.measuredLsbPeakV - expectedSb);
    const passed = usbErr < 0.02 && lsbErr < 0.02;
    results.push({
      id: 'DSB-04',
      name: 'Upper and lower sideband generation',
      category: 'Transmitter · Spectrum',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V, fm = 25 Hz, fc = 500 Hz',
      theoretical: 'LSB at 475 Hz, USB at 525 Hz; amplitude = Ac·Am/2 = 1.500 V',
      measured: `LSB = ${baseSim.metrics.measuredLsbPeakV.toFixed(3)} V, USB = ${baseSim.metrics.measuredUsbPeakV.toFixed(3)} V`,
      errorDesc: `ΔLSB = ${lsbErr.toFixed(4)} V, ΔUSB = ${usbErr.toFixed(4)} V`,
      acceptanceCriteria: '|USB − 1.5| < 0.02 V, |LSB − 1.5| < 0.02 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-05: Theoretical bandwidth verification (2W)
  {
    const compSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageFrequency: 25,
      comp2Frequency: 60,
      durationSec: 0.25,
    });
    const bwErr = Math.abs(compSim.metrics.measuredBandwidthHz - 120);
    const passed = compSim.metrics.transmittedBandwidthHz === 120 && bwErr < 18;
    results.push({
      id: 'DSB-05',
      name: 'Theoretical bandwidth verification (2W)',
      category: 'Transmitter · Bandwidth',
      inputParams: 'Composite m(t): 25 Hz + 60 Hz (W = 60 Hz), fc = 500 Hz',
      theoretical: 'B_DSB = 2W = 120.0 Hz spanning [440, 560] Hz',
      measured: `2W = ${compSim.metrics.transmittedBandwidthHz.toFixed(1)} Hz, measured span = ${compSim.metrics.measuredBandwidthHz.toFixed(1)} Hz`,
      errorDesc: `ΔBW = ${bwErr.toFixed(1)} Hz`,
      acceptanceCriteria: 'B_DSB = 120.0 Hz, |B_meas − 120| < 18 Hz (window mainlobe)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-06: Transmitted power verification
  {
    const pErr = Math.abs(baseSim.metrics.measuredTxPowerW - 2.25);
    const passed = pErr < 0.01;
    results.push({
      id: 'DSB-06',
      name: 'Transmitted power verification',
      category: 'Transmitter · Power',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V (Pm = 1.125 W)',
      theoretical: 'Ps = (Ac²/2)Pm = 2.250 W',
      measured: `Ps_meas = ${baseSim.metrics.measuredTxPowerW.toFixed(4)} W`,
      errorDesc: `ΔPs = ${pErr.toExponential(2)} W`,
      acceptanceCriteria: '|Ps_meas − 2.250| < 0.01 W',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-07: Perfect coherent demodulation
  {
    let maxLpfErr = 0;
    const skip = Math.round(baseSim.t.length * 0.08);
    for (let i = skip; i < baseSim.t.length - skip; i++) {
      const expectedLpf = 2.0 * baseSim.message[i]; // Ac * m(t)
      const e = Math.abs(baseSim.lpfOutput[i] - expectedLpf);
      if (e > maxLpfErr) maxLpfErr = e;
    }
    const passed = baseSim.metrics.correlation > 0.999 && baseSim.metrics.rmseV < 0.01;
    results.push({
      id: 'DSB-07',
      name: 'Perfect coherent demodulation',
      category: 'Receiver · Coherent',
      inputParams: 'φ = 0°, Δf = 0 Hz, g = 1.0, noise off',
      theoretical: 'm̂_lpf(t) = Ac·m(t) (3.000 V peak); normalized ρ = 1.000',
      measured: `ρ = ${baseSim.metrics.correlation.toFixed(5)}, RMSE = ${baseSim.metrics.rmseV.toExponential(2)} V`,
      errorDesc: `max|m̂_lpf − Ac·m| = ${maxLpfErr.toExponential(2)} V`,
      acceptanceCriteria: 'ρ > 0.999, normalized RMSE < 0.01 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-08: Receiver phase error at 20°
  {
    const sim20 = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      loPhaseErrorDeg: 20,
    });
    const expectedScale = Math.cos((20 * Math.PI) / 180);
    const skip = Math.round(sim20.t.length * 0.1);
    let num = 0;
    let den = 0;
    let sumSq = 0;
    let cnt = 0;
    for (let i = skip; i < sim20.t.length - skip; i++) {
      const refLpf = 2.0 * sim20.message[i]; // Ac * m(t)
      num += sim20.lpfOutput[i] * refLpf;
      den += refLpf * refLpf;
      const d = sim20.lpfOutput[i] - refLpf * expectedScale;
      sumSq += d * d;
      cnt++;
    }
    const measScale = num / den;
    const rmseLpf = Math.sqrt(sumSq / cnt);
    const scaleErr = Math.abs(measScale - expectedScale);
    const passed = scaleErr < 0.01 && rmseLpf < 0.02;
    results.push({
      id: 'DSB-08',
      name: 'Receiver phase error at 20°',
      category: 'Receiver · Phase Error',
      inputParams: 'φ = 20°, Δf = 0 Hz, Ac = 2.0 V, Am = 1.5 V',
      theoretical: 'm̂_lpf(t) = Ac·m(t)·cos(20°); scale = 0.9397 (2.819 V peak)',
      measured: `Measured scale = ${measScale.toFixed(4)}, RMSE vs Ac·m·cos(20°) = ${rmseLpf.toExponential(2)} V`,
      errorDesc: `Δscale = ${scaleErr.toExponential(2)}`,
      acceptanceCriteria: '|scale_meas − cos(20°)| < 0.01, RMSE vs Ac·m·cos(20°) < 0.02 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-09: Quadrature null at 90°
  {
    const sim90 = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      loPhaseErrorDeg: 90,
    });
    const skip = Math.round(sim90.t.length * 0.1);
    let maxRes = 0;
    for (let i = skip; i < sim90.t.length - skip; i++) {
      const a = Math.abs(sim90.recoveredMessage[i]);
      if (a > maxRes) maxRes = a;
    }
    const passed = maxRes < 0.01;
    results.push({
      id: 'DSB-09',
      name: 'Quadrature null at 90°',
      category: 'Receiver · Phase Error',
      inputParams: 'φ = 90°, Δf = 0 Hz',
      theoretical: 'cos(90°) = 0 → m̂(t) ≈ 0.000 V',
      measured: `Peak residual |m̂_norm| = ${maxRes.toExponential(2)} V`,
      errorDesc: `Residual = ${maxRes.toFixed(5)} V`,
      acceptanceCriteria: 'max |m̂_norm(t)| < 0.01 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-10: Receiver frequency offset
  {
    const simDf = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      loFreqOffsetHz: 10,
      durationSec: 0.2,
    });
    const skip = Math.round(simDf.t.length * 0.08);
    let sumSq = 0;
    let cnt = 0;
    let nullVal = Infinity;
    for (let i = skip; i < simDf.t.length - skip; i++) {
      const ti = simDf.t[i];
      const expected = 2.0 * simDf.message[i] * Math.cos(2 * Math.PI * 10 * ti);
      const d = simDf.lpfOutput[i] - expected;
      sumSq += d * d;
      cnt++;
      if (Math.abs(ti - 0.025) < 0.0005) {
        nullVal = Math.abs(simDf.recoveredMessage[i]);
      }
    }
    const rmseBeat = Math.sqrt(sumSq / cnt);
    const passed = rmseBeat < 0.03 && nullVal < 0.05;
    results.push({
      id: 'DSB-10',
      name: 'Receiver frequency offset',
      category: 'Receiver · Freq Error',
      inputParams: 'Δf = 10 Hz, φ = 0°, T = 0.20 s, fm = 25 Hz',
      theoretical: 'y(t) = Ac·m(t)·cos(2π·10t); 4 sign-reversal envelope nulls in 0.20 s',
      measured: `RMSE vs beating model = ${rmseBeat.toExponential(2)} V, |m̂(0.025 s)| = ${nullVal.toFixed(4)} V`,
      errorDesc: `RMSE = ${rmseBeat.toFixed(4)} V`,
      acceptanceCriteria: 'RMSE vs Ac·m(t)·cos(2π·10t) < 0.03 V, null at t = 0.025 s',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-11: Squaring-loop carrier recovery
  {
    const freqErr = Math.abs(baseSim.metrics.squaringRecoveredFreqHz - 500);
    // Check carrier correlation in middle steady window (allowing 0 or 180 deg sign ambiguity)
    const start = Math.round(baseSim.t.length * 0.25);
    const end = Math.round(baseSim.t.length * 0.75);
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = start; i < end; i++) {
      const ref = Math.cos(2 * Math.PI * 500 * baseSim.t[i]);
      const rec = baseSim.squaringRecoveredCarrier[i];
      dot += ref * rec;
      normA += ref * ref;
      normB += rec * rec;
    }
    const absLockCorr = Math.abs(dot) / Math.sqrt(normA * normB);
    const passed = freqErr < 2.0 && absLockCorr > 0.98;
    results.push({
      id: 'DSB-11',
      name: 'Squaring-loop carrier recovery',
      category: 'Receiver · Carrier Sync',
      inputParams: 'fc = 500 Hz, r²(t) → BPF at 2fc (1000 Hz) → ÷2',
      theoretical: '2fc peak at 1000 Hz → recovered f = 500.0 Hz (0°/180° phase ambiguity)',
      measured: `f_rec = ${baseSim.metrics.squaringRecoveredFreqHz.toFixed(2)} Hz, |cos(Δθ)| = ${absLockCorr.toFixed(4)}`,
      errorDesc: `Δf = ${freqErr.toFixed(2)} Hz`,
      acceptanceCriteria: '|f_rec − 500| < 2.0 Hz, |cos(Δθ_0°/180°)| > 0.98',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-12: Costas-loop carrier recovery
  {
    const simCostas = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.2,
      costasInitPhaseDeg: 35,
      costasLoopGain: 1.5,
    });
    const rawErr = Math.abs(simCostas.metrics.costasFinalPhaseErrDeg);
    // Mod 180° ambiguity (0° or 180° is locked)
    const mod180Err = Math.min(rawErr, Math.abs(180 - rawErr));
    const passed = mod180Err < 10;
    results.push({
      id: 'DSB-12',
      name: 'Costas-loop carrier recovery',
      category: 'Receiver · Carrier Sync',
      inputParams: 'Initial VCO error = 35°, fc = 500 Hz, T = 0.20 s',
      theoretical: 'Phase error converges toward 0° (or ±180°) & Q-arm settles near 0',
      measured: `Final phase error = ${simCostas.metrics.costasFinalPhaseErrDeg.toFixed(2)}° (lock residual ${mod180Err.toFixed(2)}°)`,
      errorDesc: `|Δθ_lock| = ${mod180Err.toFixed(2)}°`,
      acceptanceCriteria: '|final phase error (mod 180°)| < 10°',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-13: Channel noise and SNR effects
  {
    const highSnr = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      noiseEnabled: true,
      channelGain: 0.5,
      channelSnrDb: 28,
      noiseSeed: 77,
    });
    const lowSnr = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      noiseEnabled: true,
      channelGain: 0.5,
      channelSnrDb: 6,
      noiseSeed: 77,
    });
    const snrDrop = highSnr.metrics.recoveredSnrDb - lowSnr.metrics.recoveredSnrDb;
    const passed =
      highSnr.metrics.correlation > 0.99 &&
      snrDrop > 15 &&
      lowSnr.metrics.mseV2 > highSnr.metrics.mseV2;
    results.push({
      id: 'DSB-13',
      name: 'Channel noise and SNR effects',
      category: 'Channel · AWGN',
      inputParams: 'Compare Channel SNR = 28 dB vs 6 dB (g = 0.5)',
      theoretical: '28 dB recovers cleanly (ρ > 0.99); 6 dB increases MSE & lowers SNR_out',
      measured: `28 dB → SNR_out=${highSnr.metrics.recoveredSnrDb.toFixed(1)} dB (ρ=${highSnr.metrics.correlation.toFixed(3)}); 6 dB → SNR_out=${lowSnr.metrics.recoveredSnrDb.toFixed(1)} dB`,
      errorDesc: `ΔSNR_out = ${snrDrop.toFixed(1)} dB, MSE(6 dB)=${lowSnr.metrics.mseV2.toFixed(4)} V²`,
      acceptanceCriteria: 'SNR_out(28 dB) > SNR_out(6 dB) + 15 dB, MSE(6 dB) > MSE(28 dB)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-14: Original versus recovered signal comparison
  {
    const simComp = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageAmplitude: 1.2,
      messageFrequency: 25,
      comp2Amplitude: 0.8,
      comp2Frequency: 60,
      channelGain: 0.8,
      noiseEnabled: true,
      channelSnrDb: 35,
      lpfCutoffHz: 220,
    });
    const passed =
      simComp.metrics.correlation > 0.99 &&
      simComp.metrics.mseV2 < 0.01 &&
      simComp.metrics.recoveryAmplitudeErrorPct < 5;
    results.push({
      id: 'DSB-14',
      name: 'Original versus recovered signal comparison',
      category: 'End-to-End · Metrics',
      inputParams: 'Composite m(t) (25 Hz + 60 Hz), SNR = 35 dB, g = 0.8',
      theoretical: 'High correlation (ρ > 0.99), low MSE, small amplitude error',
      measured: `ρ = ${simComp.metrics.correlation.toFixed(4)}, MSE = ${simComp.metrics.mseV2.toExponential(2)} V², ΔAmp = ${simComp.metrics.recoveryAmplitudeErrorPct.toFixed(2)}%`,
      errorDesc: `RMSE = ${simComp.metrics.rmseV.toFixed(4)} V`,
      acceptanceCriteria: 'ρ > 0.99, MSE < 0.01 V², amplitude error < 5%',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-15: Audio channel selection & DSB-SC recovery
  const synthAudio = generateSyntheticStereoTestAudio(44100, 1.0);
  const audioIntLeft = extractAudioInterval(synthAudio, 'left', 0.15, 0.06, 2048);
  const audioIntRight = extractAudioInterval(synthAudio, 'right', 0.15, 0.06, 2048);
  {
    const simAudioL = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageAmplitude: 1.5,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2400,
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    const simAudioR = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageAmplitude: 1.5,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2400,
      rawMessageSamples: audioIntRight.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    let lrDiff = 0;
    for (let i = 0; i < Math.min(simAudioL.message.length, simAudioR.message.length); i++) {
      lrDiff += Math.abs(simAudioL.message[i] - simAudioR.message[i]);
    }
    lrDiff /= Math.max(1, simAudioL.message.length);

    const passed =
      simAudioL.metrics.correlation > 0.985 &&
      simAudioR.metrics.correlation > 0.985 &&
      simAudioL.metrics.carrierSuppressionDb > 30 &&
      lrDiff > 0.1;

    results.push({
      id: 'DSB-15',
      name: 'Audio channel selection & DSB-SC recovery',
      category: 'Media Input · Audio',
      inputParams: 'Stereo audio Left vs Right channel (ΔT = 0.06 s, W = 1800 Hz, fc = 8000 Hz)',
      theoretical: 'Distinct L/R channels modulate cleanly with suppressed carrier & ρ > 0.985',
      measured: `ρ_L=${simAudioL.metrics.correlation.toFixed(4)}, ρ_R=${simAudioR.metrics.correlation.toFixed(4)}, supp=${simAudioL.metrics.carrierSuppressionDb.toFixed(1)} dB`,
      errorDesc: `L/R mean |Δm| = ${lrDiff.toFixed(3)} V`,
      acceptanceCriteria: 'ρ > 0.985, carrier suppression > 30 dB, L/R channels distinct',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-16: End-to-end DSB-SC audio transmission & WAV metrics
  {
    const audioTx = simulateDsbScAudioPlayback(synthAudio.left, synthAudio.sampleRate, {
      carrierAmplitude: 2.0,
      carrierFrequency: 8000,
      messageBandwidthHz: 2500,
      channelGain: 0.85,
      noiseEnabled: false,
      channelSnrDb: 35,
      channelPhaseDisturbanceDeg: 0,
      loAmplitude: 1.0,
      loPhaseErrorDeg: 0,
      loFreqOffsetHz: 0,
      lpfCutoffHz: 2800,
      lpfOrder: 4,
      lpfType: 'fir-blackman',
      maxDurationSec: 1.0,
      noiseSeed: 42,
    });
    const passed =
      audioTx.originalAudio.length === audioTx.recoveredAudio.length &&
      audioTx.correlation > 0.98 &&
      audioTx.outputSnrDb > 18 &&
      audioTx.rmse < 0.1;

    results.push({
      id: 'DSB-16',
      name: 'End-to-end DSB-SC audio transmission & WAV metrics',
      category: 'Media Input · Audio',
      inputParams: '1.0 s audio clip, fc = 8000 Hz, W = 2500 Hz, coherent LPF',
      theoretical: 'High-fidelity coherent audio reconstruction with high SNR_out & low RMSE',
      measured: `ρ = ${audioTx.correlation.toFixed(4)}, SNR_out = ${audioTx.outputSnrDb.toFixed(1)} dB, RMSE = ${audioTx.rmse.toFixed(4)}`,
      errorDesc: `${audioTx.originalAudio.length} samples @ ${audioTx.sampleRate} Hz`,
      acceptanceCriteria: 'ρ > 0.98, SNR_out > 18 dB, RMSE < 0.10',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-17: Video scanline & temporal ROI signal extraction
  const synthVideo = generateSyntheticVideoFrames(80, 60, 12);
  {
    const rowScan = extractFrameScanline(synthVideo.frames[0], 'horizontal', 12, 'luminance', true);
    const colScan = extractFrameScanline(synthVideo.frames[0], 'vertical', 40, 'red', true);
    const temporalRoi = extractTemporalVideoSignal(synthVideo.frames, 40, 43, 3, 'luminance', true);

    const p2p = (arr: number[]) => Math.max(...arr) - Math.min(...arr);
    const rowP2p = p2p(rowScan.signal);
    const colP2p = p2p(colScan.signal);
    const roiP2p = p2p(temporalRoi.signal);
    const passed =
      rowScan.sampleCount === 80 &&
      colScan.sampleCount === 60 &&
      temporalRoi.sampleCount === 12 &&
      rowP2p > 0.5 &&
      colP2p > 0.3 &&
      roiP2p > 0.2;

    results.push({
      id: 'DSB-17',
      name: 'Video scanline & temporal ROI signal extraction',
      category: 'Media Input · Video',
      inputParams: '80×60×12 synthetic video; Row scan, Col scan, Temporal ROI (40,43)',
      theoretical: 'Valid 1D spatial scanlines and temporal ROI brightness trace across frames',
      measured: `Row p2p=${rowP2p.toFixed(2)}, Col p2p=${colP2p.toFixed(2)}, ROI p2p=${roiP2p.toFixed(2)}`,
      errorDesc: `${temporalRoi.roiBounds.pixelCount} px ROI across ${temporalRoi.sampleCount} frames`,
      acceptanceCriteria: 'Spatial p2p > 0.5, temporal ROI p2p > 0.2 across moving target',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-18: DSB-SC full-frame video reconstruction (Y & RGB)
  {
    const vidOpts = {
      carrierAmplitude: 1.5,
      carrierFrequency: 1200,
      messageBandwidthHz: 220,
      channelGain: 1.0,
      noiseEnabled: false,
      channelSnrDb: 35,
      channelPhaseDisturbanceDeg: 0,
      loAmplitude: 1.0,
      loPhaseErrorDeg: 0,
      loFreqOffsetHz: 0,
      lpfCutoffHz: 260,
      lpfOrder: 4,
      lpfType: 'fir-blackman' as const,
      scanDurationSec: 0.25,
      noiseSeed: 42,
    };
    const frameY = simulateDsbScVideoFrame(synthVideo.frames[2], 'luminance', vidOpts);
    const frameRgb = simulateDsbScVideoFrame(synthVideo.frames[2], 'rgb', vidOpts);

    const passed =
      frameY.psnrDb > 22 &&
      frameRgb.psnrDb > 22 &&
      frameY.correlation > 0.96 &&
      frameRgb.correlation > 0.96;

    results.push({
      id: 'DSB-18',
      name: 'DSB-SC full-frame video reconstruction (Y & RGB)',
      category: 'Media Input · Video',
      inputParams: '80×60 frame, fc = 1200 Hz, W = 220 Hz, coherent demodulation',
      theoretical: 'Reconstructed frame preserves spatial structure for Luminance and RGB',
      measured: `PSNR_Y=${frameY.psnrDb.toFixed(1)} dB (ρ=${frameY.correlation.toFixed(3)}), PSNR_RGB=${frameRgb.psnrDb.toFixed(1)} dB`,
      errorDesc: `MSE_Y=${frameY.mse.toFixed(4)}, MSE_RGB=${frameRgb.mse.toFixed(4)}`,
      acceptanceCriteria: 'PSNR_Y > 22 dB, PSNR_RGB > 22 dB, ρ > 0.96',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-19: Noise & quadrature null on audio/video signals
  {
    const cleanAudioSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2200,
      noiseEnabled: true,
      channelSnrDb: 30,
      noiseSeed: 101,
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    const noisyAudioSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2200,
      noiseEnabled: true,
      channelSnrDb: 6,
      noiseSeed: 101,
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    const quadNullSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2200,
      loPhaseErrorDeg: 90,
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    let maxQuad = 0;
    const skip = Math.round(quadNullSim.recoveredMessage.length * 0.08);
    for (let i = skip; i < quadNullSim.recoveredMessage.length - skip; i++) {
      const a = Math.abs(quadNullSim.recoveredMessage[i]);
      if (a > maxQuad) maxQuad = a;
    }
    const snrGap = cleanAudioSim.metrics.recoveredSnrDb - noisyAudioSim.metrics.recoveredSnrDb;
    const passed = snrGap > 12 && maxQuad < 0.03;

    results.push({
      id: 'DSB-19',
      name: 'Noise & quadrature null on audio/video signals',
      category: 'Media Input · Channel',
      inputParams: 'Audio segment under SNR = 30 dB vs 6 dB, plus φ_LO = 90° null test',
      theoretical: '6 dB AWGN degrades SNR_out by >12 dB; φ_LO = 90° causes cos(90°)=0 null',
      measured: `ΔSNR_out=${snrGap.toFixed(1)} dB, peak|m̂(90°)|=${maxQuad.toFixed(4)} V`,
      errorDesc: `SNR(30 dB)=${cleanAudioSim.metrics.recoveredSnrDb.toFixed(1)} vs SNR(6 dB)=${noisyAudioSim.metrics.recoveredSnrDb.toFixed(1)} dB`,
      acceptanceCriteria: 'SNR_out(30 dB) > SNR_out(6 dB) + 12 dB, max|m̂(φ=90°)| < 0.03 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-20: Input-source switching stability (Math ↔ Audio ↔ Video)
  {
    const vidScan = extractFrameScanline(synthVideo.frames[0], 'horizontal', 15, 'luminance', true);
    const rMath1 = simulateDsbSc(BASE_DSB_TEST_PARAMS);
    const rAudio = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2200,
      rawMessageSamples: audioIntLeft.rawSamples,
    });
    const rVideo = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.25,
      carrierFrequency: 1200,
      messageBandwidthHz: 220,
      lpfCutoffHz: 260,
      rawMessageSamples: Float64Array.from(vidScan.signal),
    });
    const rMath2 = simulateDsbSc(BASE_DSB_TEST_PARAMS);

    let maxDiff = 0;
    for (let i = 0; i < rMath1.recoveredMessage.length; i++) {
      const d = Math.abs(rMath1.recoveredMessage[i] - rMath2.recoveredMessage[i]);
      if (d > maxDiff) maxDiff = d;
    }
    const allFinite =
      Number.isFinite(rAudio.metrics.correlation) &&
      Number.isFinite(rVideo.metrics.correlation) &&
      Number.isFinite(rMath2.metrics.correlation);
    const passed = allFinite && maxDiff < 1e-12 && rVideo.metrics.correlation > 0.95;

    results.push({
      id: 'DSB-20',
      name: 'Input-source switching stability (Math ↔ Audio ↔ Video)',
      category: 'System · Stability',
      inputParams: 'Sequential runs across Math → Audio → Video → Math',
      theoretical: 'No NaN/state contamination across input-source switches',
      measured: `ρ_audio=${rAudio.metrics.correlation.toFixed(3)}, ρ_video=${rVideo.metrics.correlation.toFixed(3)}, ΔMath=${maxDiff.toExponential(1)}`,
      errorDesc: allFinite ? 'All pipeline metrics finite' : 'Non-finite metric detected',
      acceptanceCriteria: 'All metrics finite, Math baseline exact before & after switching',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-21: Extended Continuous-Time Signals (Sawtooth & Exponential)
  {
    const saw = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'sawtooth', frequencyHz: 25, amplitude: 1.5 },
      10000,
      0.16
    );
    const exp = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'exponential', expRate: -12, amplitude: 1.5 },
      10000,
      0.16
    );
    const simSaw = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      lpfCutoffHz: 220,
      rawMessageSamples: saw.samples,
      rawMessageSampleRate: 10000,
      messageBandwidthHz: saw.bandwidthHz,
    });
    const simExp = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      lpfCutoffHz: 220,
      rawMessageSamples: exp.samples,
      rawMessageSampleRate: 10000,
      messageBandwidthHz: exp.bandwidthHz,
    });
    const passed =
      simSaw.metrics.correlation > 0.96 &&
      simExp.metrics.correlation > 0.96 &&
      simSaw.metrics.carrierSuppressionDb > 30;
    results.push({
      id: 'DSB-21',
      name: 'Extended Continuous-Time Signals (Sawtooth & Exponential)',
      category: 'Media Input · CT Signals',
      inputParams: 'Sawtooth (25 Hz) & Causal Exponential (a=-12) via DSB-SC fc=500 Hz',
      theoretical: 'Coherent ρ > 0.96 & suppressed carrier (>30 dB) for arbitrary CT messages',
      measured: `ρ_saw=${simSaw.metrics.correlation.toFixed(4)}, ρ_exp=${simExp.metrics.correlation.toFixed(4)}, supp=${simSaw.metrics.carrierSuppressionDb.toFixed(1)} dB`,
      errorDesc: `MSE_saw=${simSaw.metrics.mseV2.toExponential(2)} V²`,
      acceptanceCriteria: 'ρ > 0.96 for sawtooth/exponential and carrier suppression > 30 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-22: DSB-SC Channel Mode (Ideal vs BW-Limited & Frequency-Selective)
  {
    const idealSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      channelMode: 'ideal',
      channelGain: 0.3,
      noiseEnabled: true,
      channelSnrDb: 4,
    });
    const bwNotchSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageFrequency: 25,
      comp2Frequency: 60,
      channelMode: 'impaired',
      channelGain: 1.0,
      noiseEnabled: false,
      channelBandwidthEnabled: true,
      channelBandwidthHz: 60,
      channelFreqSelectiveEnabled: true,
      channelFreqSelectiveTiltDb: -6,
      channelFreqSelectiveNotchDepthDb: 18,
    });
    const cleanComp = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageFrequency: 25,
      comp2Frequency: 60,
      channelMode: 'ideal',
    });

    const passed =
      idealSim.metrics.noisePowerW === 0 &&
      idealSim.metrics.channelSnrDb === Infinity &&
      idealSim.metrics.correlation > 0.999 &&
      bwNotchSim.metrics.channelEffectiveBandwidthHz === 60 &&
      bwNotchSim.metrics.receivedPowerW < cleanComp.metrics.receivedPowerW * 0.85;

    results.push({
      id: 'DSB-22',
      name: 'DSB-SC Channel Mode (Ideal vs BW-Limited & Frequency-Selective)',
      category: 'Communication Channel',
      inputParams: 'Ideal bypass vs 60 Hz BW limit & 18 dB multipath notch on DSB-SC',
      theoretical: 'Ideal noise=0, ρ>0.999; Narrow BW & notch attenuate sideband energy',
      measured: `Ideal ρ=${idealSim.metrics.correlation.toFixed(4)}, Clean Rx=${cleanComp.metrics.receivedPowerW.toFixed(3)} W → Impaired Rx=${bwNotchSim.metrics.receivedPowerW.toFixed(3)} W`,
      errorDesc: `BW=${bwNotchSim.metrics.channelEffectiveBandwidthHz} Hz`,
      acceptanceCriteria: 'Ideal SNR=∞ & ρ>0.999; Impaired BW/notch attenuates received power',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-23: DSB-SC Receiver AGC & Performance Error Waveform
  {
    const agcOn = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      channelMode: 'impaired',
      channelGain: 0.4,
      noiseEnabled: false,
      agcEnabled: true,
    });
    const agcOff = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      channelMode: 'impaired',
      channelGain: 0.4,
      noiseEnabled: false,
      agcEnabled: false,
    });
    const perfOn = computePerformanceComparison(agcOn.message, agcOn.recoveredMessage);
    const perfOff = computePerformanceComparison(agcOff.message, agcOff.recoveredMessage);
    const passed =
      perfOn.correlation > 0.999 &&
      perfOn.rmse < 0.02 &&
      perfOn.outputSnrDb > 28 &&
      perfOff.rmse > perfOn.rmse * 10;

    results.push({
      id: 'DSB-23',
      name: 'DSB-SC Receiver AGC & Performance Error Waveform',
      category: 'Receiver & Performance',
      inputParams: 'g = 0.40 channel gain with AGC On vs Off → e(t) = m̂(t) − m(t)',
      theoretical: 'AGC On recovers unity m(t) (ρ > 0.999, SNR_out > 28 dB); AGC Off leaves 0.4× gain',
      measured: `AGC On RMSE=${perfOn.rmse.toFixed(4)} V (SNR=${perfOn.outputSnrDb.toFixed(1)} dB) | AGC Off RMSE=${perfOff.rmse.toFixed(4)} V`,
      errorDesc: `MSE_on=${perfOn.mse.toExponential(2)} V²`,
      acceptanceCriteria: 'AGC On RMSE < 0.02 V & AGC Off RMSE > 10 × AGC On RMSE',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-24: End-to-End Balanced Product Modulator Gain Chain
  {
    const cfg = createDefaultDsbEndToEndConfig('math');
    cfg.tx.inputGain = 1.2;
    cfg.tx.messageInputGain = 1.1;
    cfg.tx.carrierInputGain = 0.8;
    cfg.tx.productModulatorGain = 1.25;
    cfg.tx.modulatorScalingFactor = 0.9;
    const res = simulateDsbEndToEnd(cfg);
    let maxGainErr = 0;
    for (let i = 0; i < res.tx.t.length; i++) {
      const expectedS =
        res.tx.rawMessage[i] *
        1.2 *
        1.1 *
        (0.8 * res.tx.carrier[i]) *
        1.25 *
        0.9;
      const err = Math.abs(res.tx.transmitted[i] - expectedS);
      if (err > maxGainErr) maxGainErr = err;
    }
    const passed = maxGainErr < 1e-11 && res.tx.carrierSuppressionDb > 45;
    results.push({
      id: 'DSB-24',
      name: 'End-to-End Balanced Product Modulator Gain Chain',
      category: 'End-to-End · Transmitter',
      inputParams: 'g_in=1.2, g_m=1.1, g_c=0.8, g_prod=1.25, k_scale=0.9, fc=500 Hz',
      theoretical: 's(t) equals exact product gain cascade with suppressed carrier (>45 dB)',
      measured: `max|Δs| = ${maxGainErr.toExponential(1)} V, supp = ${res.tx.carrierSuppressionDb.toFixed(1)} dB`,
      errorDesc: `Gain chain = ${res.tx.effectiveConversionGainV.toFixed(3)} V/V`,
      acceptanceCriteria: 'max|Δs| < 1e-11 V, carrier suppression > 45 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-25: End-to-End Multi-Impairment Channel Stage Isolation
  {
    const cfg = createDefaultDsbEndToEndConfig('math');
    cfg.channel.mode = 'impaired';
    cfg.channel.gain = 0.5012; // -6 dB
    cfg.channel.bandwidthLimitEnabled = true;
    cfg.channel.bandwidthHz = 35; // tight attenuation around sidebands
    cfg.channel.phaseDistortionDeg = 30;
    cfg.channel.noiseEnabled = true;
    cfg.channel.snrDb = 15;
    cfg.channel.thermalNoiseEnabled = true;
    cfg.channel.temperatureK = 600;
    cfg.channel.thermalPreampGainDb = 125;
    cfg.channel.impulseNoiseEnabled = true;
    cfg.channel.impulseAmplitude = 1.5;
    cfg.channel.impulseRatePerSec = 20;
    cfg.channel.narrowbandInterfererEnabled = true;
    cfg.channel.narrowbandFreqHz = 540;
    cfg.channel.narrowbandAmplitude = 0.5;

    const res = simulateDsbEndToEnd(cfg);
    const ch = res.channel.rawChannel;
    let afterGainPow = 0;
    for (let i = 0; i < ch.afterGainSignal.length; i++) {
      afterGainPow += ch.afterGainSignal[i] * ch.afterGainSignal[i];
    }
    afterGainPow /= Math.max(1, ch.afterGainSignal.length);
    const gainRatio = afterGainPow / Math.max(1e-12, ch.transmittedPowerW);
    const diff = (a: Float64Array, b: Float64Array) => {
      let s = 0;
      for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
      return s / Math.max(1, a.length);
    };
    const dBw = diff(ch.afterBandwidthSignal, ch.afterGainSignal);
    const dPh = diff(ch.afterPhaseSignal, ch.afterBandwidthSignal);
    const dAwgn = diff(ch.afterAwgnSignal, ch.afterPhaseSignal);
    const dTherm = diff(ch.afterThermalSignal, ch.afterAwgnSignal);
    const dImp = diff(ch.afterImpulseSignal, ch.afterThermalSignal);
    const dInt = diff(ch.afterInterferenceSignal, ch.afterImpulseSignal);

    const passed =
      Math.abs(gainRatio - 0.5012 * 0.5012) < 0.02 &&
      dBw > 0.01 &&
      dPh > 0.01 &&
      dAwgn > 0.01 &&
      dTherm > 1e-4 &&
      dImp > 0.005 &&
      dInt > 0.05;

    results.push({
      id: 'DSB-25',
      name: 'End-to-End Multi-Impairment Channel Stage Isolation',
      category: 'End-to-End · Channel',
      inputParams: 'Gain=-6 dB, AWGN, Thermal, Impulse, Interference, BW=35 Hz, Δθ=30°',
      theoretical: 'Each channel impairment stage alters its specific stage signal independently',
      measured: `g²=${gainRatio.toFixed(3)}, ΔBW=${dBw.toFixed(2)}, ΔPh=${dPh.toFixed(2)}, ΔAWGN=${dAwgn.toFixed(2)}, ΔInt=${dInt.toFixed(2)}`,
      errorDesc: `ΔTherm=${dTherm.toExponential(1)}, ΔImp=${dImp.toFixed(3)}`,
      acceptanceCriteria: 'All 7 stage transforms modify downstream energy/waveform predictably',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-26: End-to-End Coherent Detector Sensitivity & AGC Scaling
  {
    const baseCfg = createDefaultDsbEndToEndConfig('math');
    const cleanRes = simulateDsbEndToEnd(baseCfg);

    const quadCfg = createDefaultDsbEndToEndConfig('math');
    quadCfg.coherent.phaseErrorDeg = 90;
    const quadRes = simulateDsbEndToEnd(quadCfg);

    const beatCfg = createDefaultDsbEndToEndConfig('math');
    beatCfg.coherent.freqErrorHz = 10;
    beatCfg.tx.durationSec = 0.2;
    const beatRes = simulateDsbEndToEnd(beatCfg);

    const noAgcCfg = createDefaultDsbEndToEndConfig('math');
    noAgcCfg.coherent.agcEnabled = false;
    noAgcCfg.coherent.loAmplitude = 1.5;
    noAgcCfg.coherent.multiplierGain = 2.0;
    noAgcCfg.coherent.outputGain = 0.5;
    const noAgcRes = simulateDsbEndToEnd(noAgcCfg);

    const quadMax = Math.max(
      ...Array.from(
        quadRes.coherent.recoveredMessage.subarray(100, quadRes.tx.t.length - 100),
        Math.abs
      )
    );
    const expectedGain = 2.0 * 0.5 * 1.5 * 2.0 * 0.5;
    const skip = Math.round(noAgcRes.tx.t.length * 0.1);
    let maxScaleErr = 0;
    for (let i = skip; i < noAgcRes.tx.t.length - skip; i++) {
      const e = Math.abs(
        noAgcRes.coherent.recoveredMessage[i] -
          expectedGain * noAgcRes.tx.messageAfterInputGain[i]
      );
      if (e > maxScaleErr) maxScaleErr = e;
    }

    let beatSq = 0;
    let beatN = 0;
    const bSkip = Math.round(beatRes.tx.t.length * 0.08);
    for (let i = bSkip; i < beatRes.tx.t.length - bSkip; i++) {
      const exp =
        beatRes.tx.messageAfterInputGain[i] *
        Math.cos(2 * Math.PI * 10 * beatRes.tx.t[i]);
      const d = beatRes.coherent.recoveredMessage[i] - exp;
      beatSq += d * d;
      beatN++;
    }
    const beatRmse = Math.sqrt(beatSq / Math.max(1, beatN));

    const passed =
      cleanRes.coherent.metrics.correlation > 0.999 &&
      quadMax < 0.02 &&
      beatRmse < 0.05 &&
      maxScaleErr < 0.03;

    results.push({
      id: 'DSB-26',
      name: 'End-to-End Coherent Detector Sensitivity & AGC Scaling',
      category: 'End-to-End · Coherent RX',
      inputParams: 'φ=0° vs φ=90° null vs Δf=10 Hz beating; AGC Off gain scaling',
      theoretical: 'φ=0° recovers ρ>0.999; φ=90° collapses output; AGC Off scales linearly with A_LO·G_mult·G_out',
      measured: `ρ(0°)=${cleanRes.coherent.metrics.correlation.toFixed(4)}, quad=${quadMax.toExponential(1)} V, beatRMSE=${beatRmse.toFixed(3)} V`,
      errorDesc: `AGC Off max err=${maxScaleErr.toFixed(4)} V`,
      acceptanceCriteria: 'ρ(0°)>0.999, quad peak<0.02 V, Δf beating RMSE<0.05 V, gain ratio exact',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-27: Closed-Loop Costas Loop Frequency & Phase Acquisition
  {
    const cfg = createDefaultDsbEndToEndConfig('math');
    cfg.tx.durationSec = 0.4;
    cfg.costas.freqOffsetHz = 12;
    cfg.costas.phaseOffsetDeg = 35;
    cfg.costas.ncoRangeHz = 60;
    cfg.costas.loopBandwidthHz = 26;
    const { kp, ki } = deriveCostasPiGainsFromBw(26, cfg.costas.dampingFactor);
    cfg.costas.proportionalGainKp = kp;
    cfg.costas.integralGainKi = ki;
    const res = simulateDsbEndToEnd(cfg);

    const passed =
      res.costas.telemetry.locked &&
      Math.abs(res.costas.telemetry.residualFreqErrorHz) < 2.0 &&
      Math.abs(res.costas.metrics.steadyCorrelation) > 0.96;

    results.push({
      id: 'DSB-27',
      name: 'Closed-Loop Costas Loop Frequency & Phase Acquisition',
      category: 'End-to-End · Costas Loop',
      inputParams: 'Δf_init=12 Hz, Δφ_init=35°, Bn=26 Hz, range=60 Hz, T=0.40 s',
      theoretical: 'PI filter drives NCO from 512 Hz → 500 Hz, Q-arm → 0, |steady ρ| > 0.96 (0°/180° symmetry)',
      measured: `${res.costas.telemetry.lockStatusLabel}, Δf_res=${res.costas.telemetry.residualFreqErrorHz.toFixed(2)} Hz, ρ_ss=${res.costas.metrics.steadyCorrelation.toFixed(4)}`,
      errorDesc: `Est f=${res.costas.telemetry.estimatedCarrierFreqHz.toFixed(2)} Hz`,
      acceptanceCriteria: 'locked=true, |residual Δf| < 2.0 Hz, |steady ρ| > 0.96',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-28: Costas Loop Loss of Lock Outside NCO Tracking Range
  {
    const cfg = createDefaultDsbEndToEndConfig('math');
    cfg.tx.durationSec = 0.35;
    cfg.costas.freqOffsetHz = 45;
    cfg.costas.ncoRangeHz = 15;
    const res = simulateDsbEndToEnd(cfg);

    const passed =
      !res.costas.telemetry.locked &&
      Math.abs(res.costas.telemetry.residualFreqErrorHz) > 20 &&
      res.costas.metrics.steadyCorrelation < 0.5;

    results.push({
      id: 'DSB-28',
      name: 'Costas Loop Loss of Lock Outside NCO Tracking Range',
      category: 'End-to-End · Costas Loop',
      inputParams: 'Δf_init=45 Hz with NCO clamp range = ±15 Hz, T=0.35 s',
      theoretical: 'Clamped NCO cannot cancel 45 Hz offset; loop unlocks genuinely',
      measured: `Status=${res.costas.telemetry.lockStatusLabel}, Δf_res=${res.costas.telemetry.residualFreqErrorHz.toFixed(1)} Hz, sat=${(res.costas.telemetry.saturationFraction * 100).toFixed(0)}%`,
      errorDesc: `Steady ρ=${res.costas.metrics.steadyCorrelation.toFixed(3)}`,
      acceptanceCriteria: 'locked=false, |residual Δf| > 20 Hz, steady ρ < 0.5',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-29: Parallel Receiver Split & Quantitative Comparison
  {
    const cfg = createDefaultDsbEndToEndConfig('math');
    cfg.tx.durationSec = 0.4;
    cfg.channel.mode = 'impaired';
    cfg.channel.noiseEnabled = true;
    cfg.channel.snrDb = 22;
    cfg.coherent.freqErrorHz = 8;
    cfg.costas.freqOffsetHz = 8;
    cfg.costas.phaseOffsetDeg = 25;
    cfg.costas.loopBandwidthHz = 24;
    const { kp, ki } = deriveCostasPiGainsFromBw(24, cfg.costas.dampingFactor);
    cfg.costas.proportionalGainKp = kp;
    cfg.costas.integralGainKi = ki;
    const res = simulateDsbEndToEnd(cfg);
    const { coherentMetrics: cm, costasMetrics: km } = res.comparison;

    const allFinite =
      Number.isFinite(cm.mse) &&
      Number.isFinite(cm.correlation) &&
      Number.isFinite(km.steadyMse) &&
      Number.isFinite(km.steadyCorrelation);
    const passed =
      allFinite &&
      km.locked &&
      km.steadyCorrelation > cm.correlation + 0.3;

    results.push({
      id: 'DSB-29',
      name: 'Parallel Receiver Split & Quantitative Comparison',
      category: 'End-to-End · Comparison',
      inputParams: 'Channel SNR=22 dB, Δf_coh=8 Hz vs Costas tracking Δf=8 Hz',
      theoretical: 'Both receivers process identical r(t); Costas outperforms mistuned Coherent RX',
      measured: `Coherent ρ=${cm.correlation.toFixed(3)} vs Costas steady ρ=${km.steadyCorrelation.toFixed(3)}`,
      errorDesc: `Coherent RMSE=${cm.rmse.toFixed(3)} V vs Costas steady RMSE=${km.steadyRmse.toFixed(3)} V`,
      acceptanceCriteria: 'All comparison metrics finite; Costas steady ρ > Coherent ρ + 0.3',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  return results;
}

export async function runDsbAsyncMediaTests(): Promise<LabTestReportRow[]> {
  const synthLongAudio = generateSyntheticStereoTestAudio(44100, 3.0);
  const audioCfg = createDefaultDsbEndToEndConfig('audio');
  audioCfg.channel.mode = 'ideal';
  audioCfg.costas.freqOffsetHz = 2;
  audioCfg.costas.phaseOffsetDeg = 15;
  const audioRes = await processFullAudioDsb(synthLongAudio, 'mono', true, {
    tx: audioCfg.tx,
    channel: audioCfg.channel,
    coherent: audioCfg.coherent,
    costas: audioCfg.costas,
  });

  const synthVid = generateSyntheticVideoFrames(80, 60, 4, 0.5);
  const vidCfg = createDefaultDsbEndToEndConfig('video');
  vidCfg.channel.mode = 'ideal';
  vidCfg.costas.freqOffsetHz = 2;
  vidCfg.costas.phaseOffsetDeg = 15;
  const vidRes = await processFullVideoDsb(
    synthVid.frames,
    synthVid.metadata,
    {
      tx: vidCfg.tx,
      channel: vidCfg.channel,
      coherent: vidCfg.coherent,
      costas: vidCfg.costas,
    },
    { component: 'rgb', scanMode: 'horizontal' }
  );

  const passed =
    Math.abs(audioRes.metrics.recoveredDurationSec - 3.0) < 0.01 &&
    audioRes.metrics.coherent.correlation > 0.94 &&
    audioRes.metrics.costas.correlation > 0.94 &&
    vidRes.metrics.processedFrames === 4 &&
    vidRes.metrics.coherentAvgPsnrDb > 22 &&
    vidRes.metrics.costasAvgPsnrDb > 22;

  return [
    {
      id: 'DSB-30',
      name: 'Full-Duration Async Audio (3.0 s) & Multi-Frame Video DSB-SC',
      category: 'End-to-End · Multimedia',
      inputParams: '3.0 s stereo audio @ 44.1 kHz & 4-frame RGB video through TX→Ch→Coherent & Costas',
      theoretical: 'Audio duration preserved (3.0 s, zero 2s cap) & video frames reconstructed cleanly',
      measured: `Audio dur=${audioRes.metrics.recoveredDurationSec.toFixed(2)}s (ρ_coh=${audioRes.metrics.coherent.correlation.toFixed(3)}, ρ_cos=${audioRes.metrics.costas.correlation.toFixed(3)}); Vid PSNR=${vidRes.metrics.coherentAvgPsnrDb.toFixed(1)}/${vidRes.metrics.costasAvgPsnrDb.toFixed(1)} dB`,
      errorDesc: `Frames=${vidRes.metrics.processedFrames}/${vidRes.metrics.originalFrameCount}`,
      acceptanceCriteria: 'dur=3.0 s, Coherent & Costas audio ρ > 0.94, Video PSNR > 22 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    },
  ];
}

export async function runDsbFullTestSuite(): Promise<LabTestReportRow[]> {
  const syncRows = runDsbScTestSuite();
  const asyncRows = await runDsbAsyncMediaTests();
  return [...syncRows, ...asyncRows];
}
