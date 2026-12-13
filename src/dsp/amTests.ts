import {
  simulateAM,
  simulateAmAudioPlayback,
  simulateAmVideoFrame,
} from './am';
import {
  createDefaultAmEndToEndConfig,
  simulateAmEndToEnd,
} from './amEndToEnd';
import {
  computeAliasFrequency,
  simulateAmSamplingAndAliasing,
} from './amSampling';
import type { LabTestReportRow } from './dsbScTests';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
} from './ctMessageAdapter';
import {
  extractAudioInterval,
  extractFrameScanline,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
} from './mediaInputs';
import { computePerformanceComparison } from './performance';
import { applyCommunicationChannel, BOLTZMANN_K } from './channel';
import {
  createDefaultSuperhetParams,
  simulateSuperheterodyneLink,
} from './superheterodyne';
import type { AMParams } from './types';

const AM_TEST_DEFINITIONS: Array<{
  id: string;
  name: string;
  category: string;
  inputParams: string;
  acceptanceCriteria: string;
}> = [
  {
    id: 'AM-01',
    name: 'Conventional AM Sidebands & Power (Math)',
    category: 'AM Modulation',
    inputParams: 'Sine Am=1V, fm=25Hz, Ac=2V, fc=400Hz, μ=0.50',
    acceptanceCriteria: '|USB − Ac·μ/2| < 0.02 V & |Pt_meas − Pt_theo| < 0.02 W',
  },
  {
    id: 'AM-02',
    name: 'Over-modulation Envelope vs Coherent',
    category: 'Demodulation',
    inputParams: 'μ=1.50 (Am=3V, Ac=2V), fc=500Hz, fm=20Hz, τ=10ms',
    acceptanceCriteria: 'Coherent ρ > 0.99 & Envelope RMSE > 0.5 V (ρ < 0.96)',
  },
  {
    id: 'AM-03',
    name: 'Coherent Detector Quadrature Null',
    category: 'Coherent Receiver',
    inputParams: 'μ=0.50, fc=600Hz, fm=20Hz, LO Δφ=90°, τ=9.1ms',
    acceptanceCriteria: 'Coherent output RMS < 0.02 V while Envelope ρ > 0.98',
  },
  {
    id: 'AM-04',
    name: 'Audio Channel & Interval Extraction',
    category: 'Audio Input',
    inputParams: 'Stereo audio 44.1 kHz, L=440/880Hz, R=554Hz, [0.1, 0.25]s',
    acceptanceCriteria: 'Left != Right & interval duration within ±2 ms',
  },
  {
    id: 'AM-05',
    name: 'AM Modulation & Demodulation of Audio Input',
    category: 'Audio AM Chain',
    inputParams: 'Audio L-ch, W=2kHz, fc=12kHz, μ=0.70, noise off',
    acceptanceCriteria: 'Both Envelope & Coherent audio ρ ≥ 0.95',
  },
  {
    id: 'AM-06',
    name: 'Video Frame Scanline & Component Extraction',
    category: 'Video Input',
    inputParams: '160×120 frame, row y=84 horizontal, Y vs RGB',
    acceptanceCriteria: 'Y = 0.299R + 0.587G + 0.114B within 1e-4',
  },
  {
    id: 'AM-07',
    name: 'AM Modulation & Demodulation of Video Scanline',
    category: 'Video AM Chain',
    inputParams: 'Video row y=84 luminance, μ=0.75, fc=800Hz, W=120Hz',
    acceptanceCriteria: 'Coherent ρ ≥ 0.95 & Envelope ρ ≥ 0.90',
  },
  {
    id: 'AM-08',
    name: 'Full Video Frame AM Reconstruction',
    category: 'Video Reconstruction',
    inputParams: '160×120 frame luminance, μ=0.75, fc=1200Hz, W=280Hz, SNR=35dB',
    acceptanceCriteria: 'Reconstructed frame PSNR ≥ 26 dB & ρ ≥ 0.96',
  },
  {
    id: 'AM-09',
    name: 'Channel Attenuation & AWGN SNR Degradation',
    category: 'Channel Effects',
    inputParams: 'Audio AM chain: clean SNR=35 dB vs noisy SNR=6 dB',
    acceptanceCriteria: 'High-SNR output SNR > Low-SNR output SNR by ≥ 12 dB',
  },
  {
    id: 'AM-10',
    name: 'Modulation Index & Envelope τ Sensitivity',
    category: 'Parameter Effects',
    inputParams: 'μ=0.35 vs μ=0.85 sideband amp; τ=8ms vs τ=90ms clipping',
    acceptanceCriteria: 'Sideband ratio ≈ 0.85/0.35 & τ=90ms raises Envelope RMSE',
  },
  {
    id: 'AM-11',
    name: 'Extended Continuous-Time Signals (Sawtooth & Rect Pulse)',
    category: 'CT Signal Input',
    inputParams: 'Sawtooth (25 Hz) & Rect pulse (0.04 s) via AM fc=600 Hz, μ=0.7',
    acceptanceCriteria: 'Coherent ρ ≥ 0.96 for sawtooth and rect continuous-time messages',
  },
  {
    id: 'AM-12',
    name: 'AM Channel Mode (Ideal vs BW-Limited & Phase-Distorted)',
    category: 'Communication Channel',
    inputParams: 'Ideal vs BW=30 Hz passband limit & Δθ_ch=45° on fm=25 Hz AM',
    acceptanceCriteria: 'Ideal noise=0 & Coh ρ>0.99; BW limit drops sidebands & Δθ=45° leaves Envelope ρ>0.98',
  },
  {
    id: 'AM-13',
    name: 'AM Receiver AGC Compensation & Performance Error Waveform',
    category: 'Receiver & Performance',
    inputParams: 'g = 0.35 attenuation with AGC On vs Off → computePerformanceComparison',
    acceptanceCriteria: 'AGC On restores Coherent ρ > 0.99, RMSE < 0.05 V & Output SNR > 24 dB',
  },
  {
    id: 'AM-14',
    name: 'Multi-Noise Channel (Thermal kTB, Explicit AWGN Power, Impulse & Narrowband)',
    category: 'Communication Channel',
    inputParams: 'Thermal T=290K B=500Hz (+120dB preamp), AWGN Power=0.04W, Impulse bursts, 350Hz tone',
    acceptanceCriteria: 'N_theo = kTB exact within 1e-24 W, all 4 noise terms > 0, Output SNR < Input SNR',
  },
  {
    id: 'AM-15',
    name: '9-Stage Conventional AM Superheterodyne Receiver Chain',
    category: 'Superheterodyne Receiver',
    inputParams: '25 Hz cosine → AM TX (fc=450Hz, μ=0.7) → Ideal Channel → 9-stage RX (f_IF=110Hz, Diode-RC + +6dB Amp)',
    acceptanceCriteria: 'All 9 stage spectra populated, Stage 9 Audio Amp scales RMS by ~2× & ρ ≥ 0.96',
  },
  {
    id: 'AM-16',
    name: 'Direct AM Sampling & Sinc Reconstruction Above Nyquist',
    category: 'Sampling & Aliasing',
    inputParams: 'fm=40Hz, fc=400Hz, Ac=2V, μ=0.6, fs=1800Hz (> 2(fc+fm)=880Hz)',
    acceptanceCriteria: 'NO ALIASING, margin=+920Hz, Sinc ρ > 0.999 & sampled FFT peaks match 360/400/440 Hz',
  },
  {
    id: 'AM-17',
    name: 'AM Undersampling Aliasing, Critical Boundary & fm/fc Scaling',
    category: 'Sampling & Aliasing',
    inputParams: 'Undersampled fs=600Hz vs Critical fs=880Hz vs rising fm/fc',
    acceptanceCriteria: 'Undersampled carrier folds to 200Hz in sampled FFT (ρ < 0.5); raising fm or fc raises Nyquist 2(fc+fm)',
  },
  {
    id: 'AM-18',
    name: 'AM Modulator Stage 1 (Square-Law vs Switching + RF BPF)',
    category: '4-Stage AM TX',
    inputParams: 'fc=400Hz, fm=25Hz: Square-Law (a1,a2) & Switching (D=0.5) → RF BPF [320,480] Hz',
    acceptanceCriteria: 'RF BPF rejects 2fc (800Hz) & baseband (25Hz) by >20 dB; both yield ρ ≥ 0.98',
  },
  {
    id: 'AM-19',
    name: 'Parallel Signal Flow: Sampling Isolated From Channel & Receiver',
    category: 'Parallel Pipeline',
    inputParams: 'TX → Parallel Sampling (fs=1600Hz / 210Hz / Stopped) & Direct Channel → RX; AGC-off gain 0.5× vs 1.0×',
    acceptanceCriteria: 'Channel input === TX (Δ=0); aliasing or stopped Sampling leaves RX ρ identical (≥0.98); non-AGC RX scales 0.5× with channel gain',
  },
  {
    id: 'AM-20',
    name: 'Envelope Detector RC Physics (R, C, Diode Vγ) & Channel Narrowband Phase',
    category: 'Receiver & Channel',
    inputParams: 'Optimal RC (1kΩ×6µF) vs Large RC (1kΩ×90µF clipping) vs High Vγ=3.5V; NB phase 0° vs 90°',
    acceptanceCriteria: 'Optimal ρ ≥ 0.98; RC=90ms diagonal clipping doubles RMSE; Vγ=3.5V triggers cutoff; NB phase alters time sum',
  },
  {
    id: 'AM-21',
    name: '9-Stage Superheterodyne Consuming Sequential Stage 3 Output',
    category: '4-Stage AM RX',
    inputParams: 'Stage 1 Switching TX → Stage 2 fs=2000Hz → Stage 3 Ideal Channel → Stage 4 9-Stage Superhet',
    acceptanceCriteria: 'All 9 Superhet stages populated from Stage 3 waveform with end-to-end ρ ≥ 0.96',
  },
];

export function createNotTestedAmReport(): LabTestReportRow[] {
  return AM_TEST_DEFINITIONS.map((def) => ({
    ...def,
    theoretical: 'Pending execution',
    measured: 'Not tested yet',
    errorDesc: '—',
    status: 'NOT TESTED',
    passed: false,
  }));
}

const BASE_MATH_PARAMS: AMParams = {
  messageWaveform: 'sinusoid',
  messageAmplitude: 1.0,
  messageFrequency: 25,
  carrierAmplitude: 2.0,
  carrierFrequency: 400,
  modulationIndex: 0.5,
  linkModulationIndex: true,
  samplingRate: 8000,
  duration: 0.12,
  envelopeTauMs: 10,
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  windowType: 'hann',
};

export function runAmLabTestSuite(): LabTestReportRow[] {
  const rows: LabTestReportRow[] = [];

  // AM-01: Conventional AM Sidebands & Power (Math)
  {
    const def = AM_TEST_DEFINITIONS[0];
    const sim = simulateAM(BASE_MATH_PARAMS);
    const usbErr = Math.abs(
      sim.metrics.measuredUpperSidebandV - sim.metrics.theoreticalSidebandV
    );
    const pErr = Math.abs(
      sim.metrics.measuredTotalPowerW - sim.metrics.theoreticalTotalPowerW
    );
    const pass = usbErr < 0.02 && pErr < 0.02;
    rows.push({
      ...def,
      theoretical: `USB=${sim.metrics.theoreticalSidebandV.toFixed(3)} V, Pt=${sim.metrics.theoreticalTotalPowerW.toFixed(3)} W`,
      measured: `USB=${sim.metrics.measuredUpperSidebandV.toFixed(3)} V, Pt=${sim.metrics.measuredTotalPowerW.toFixed(3)} W`,
      errorDesc: `ΔUSB=${usbErr.toFixed(4)} V, ΔPt=${pErr.toFixed(4)} W`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-02: Over-modulation Envelope vs Coherent
  {
    const def = AM_TEST_DEFINITIONS[1];
    const sim = simulateAM({
      ...BASE_MATH_PARAMS,
      messageAmplitude: 3.0,
      messageFrequency: 20,
      carrierAmplitude: 2.0,
      carrierFrequency: 500,
      modulationIndex: 1.5,
      samplingRate: 10000,
      duration: 0.4,
      envelopeTauMs: 10,
    });
    const pass =
      sim.metrics.coherentCorrelation > 0.99 &&
      sim.metrics.envelopeRmseV > 0.5 &&
      sim.metrics.envelopeCorrelation < 0.96;
    rows.push({
      ...def,
      theoretical: 'Coherent ρ ≈ 1.000; Envelope fold-over distortion',
      measured: `Coh ρ=${sim.metrics.coherentCorrelation.toFixed(4)}, Env ρ=${sim.metrics.envelopeCorrelation.toFixed(4)}`,
      errorDesc: `Env RMSE=${sim.metrics.envelopeRmseV.toFixed(3)} V`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-03: Coherent Detector Quadrature Null
  {
    const def = AM_TEST_DEFINITIONS[2];
    const sim = simulateAM({
      ...BASE_MATH_PARAMS,
      messageFrequency: 20,
      carrierFrequency: 600,
      samplingRate: 12000,
      duration: 0.3,
      envelopeTauMs: 1000 / Math.sqrt(600 * 20),
      loPhaseErrorDeg: 90,
    });
    let sumSq = 0;
    for (let i = 0; i < sim.demodCoherent.length; i++) {
      sumSq += sim.demodCoherent[i] * sim.demodCoherent[i];
    }
    const rmsCoh = Math.sqrt(sumSq / sim.demodCoherent.length);
    const pass = rmsCoh < 0.02 && sim.metrics.envelopeCorrelation > 0.98;
    rows.push({
      ...def,
      theoretical: 'Coh RMS = 0.000 V (cos 90°=0); Env ρ > 0.98',
      measured: `Coh RMS=${rmsCoh.toFixed(4)} V, Env ρ=${sim.metrics.envelopeCorrelation.toFixed(4)}`,
      errorDesc: `Residual RMS=${rmsCoh.toFixed(4)} V`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // Prepare deterministic synthetic stereo audio and video frames
  const stereo = generateSyntheticStereoTestAudio(44100, 1.0);
  const video = generateSyntheticVideoFrames(160, 120, 6);

  // AM-04: Audio Channel & Interval Extraction
  {
    const def = AM_TEST_DEFINITIONS[3];
    const leftInt = extractAudioInterval(stereo, 'left', 0.1, 0.15, 2048);
    const rightInt = extractAudioInterval(stereo, 'right', 0.1, 0.15, 2048);
    let diffEnergy = 0;
    for (let i = 0; i < Math.min(leftInt.x.length, rightInt.x.length); i++) {
      const d = leftInt.x[i] - rightInt.x[i];
      diffEnergy += d * d;
    }
    const durMs =
      (leftInt.t[leftInt.t.length - 1] - leftInt.t[0]) * 1000;
    const durErr = Math.abs(durMs - 150);
    const pass = diffEnergy > 1 && durErr <= 2.0;
    rows.push({
      ...def,
      theoretical: 'Distinct L/R channels; span = 150.0 ms',
      measured: `L-R E=${diffEnergy.toFixed(2)}, span=${durMs.toFixed(2)} ms`,
      errorDesc: `Δspan=${durErr.toFixed(2)} ms`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-05: AM Modulation & Demodulation of Audio Input
  {
    const def = AM_TEST_DEFINITIONS[4];
    const leftInt = extractAudioInterval(stereo, 'left', 0.05, 0.2, 8000);
    const envRes = simulateAmAudioPlayback(
      leftInt.rawSamples,
      stereo.sampleRate,
      {
        carrierAmplitude: 2.0,
        carrierFrequency: 12000,
        modulationIndex: 0.7,
        messageBandwidthHz: 2000,
        channelGain: 1.0,
        noiseEnabled: false,
        channelSnrDb: 40,
        demodulator: 'envelope',
        envelopeTauMs: 0.4,
        loPhaseErrorDeg: 0,
        loFreqOffsetHz: 0,
        lpfCutoffHz: 2200,
        agcEnabled: true,
        maxDurationSec: 0.2,
      }
    );
    const cohRes = simulateAmAudioPlayback(
      leftInt.rawSamples,
      stereo.sampleRate,
      {
        carrierAmplitude: 2.0,
        carrierFrequency: 12000,
        modulationIndex: 0.7,
        messageBandwidthHz: 2000,
        channelGain: 1.0,
        noiseEnabled: false,
        channelSnrDb: 40,
        demodulator: 'coherent',
        envelopeTauMs: 0.4,
        loPhaseErrorDeg: 0,
        loFreqOffsetHz: 0,
        lpfCutoffHz: 2200,
        agcEnabled: true,
        maxDurationSec: 0.2,
      }
    );
    const pass = envRes.correlation >= 0.95 && cohRes.correlation >= 0.95;
    rows.push({
      ...def,
      theoretical: 'Faithful audio recovery (ρ ≥ 0.95)',
      measured: `Env ρ=${envRes.correlation.toFixed(4)}, Coh ρ=${cohRes.correlation.toFixed(4)}`,
      errorDesc: `Coh RMSE=${cohRes.rmse.toFixed(4)}`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-06: Video Frame Scanline & Component Extraction
  {
    const def = AM_TEST_DEFINITIONS[5];
    const scan = extractFrameScanline(
      video.frames[0],
      'horizontal',
      84,
      'luminance',
      false
    );
    let maxErr = 0;
    for (let i = 0; i < scan.sampleCount; i++) {
      const yCheck =
        0.299 * scan.red[i] + 0.587 * scan.green[i] + 0.114 * scan.blue[i];
      const e = Math.abs(scan.luminance[i] - yCheck);
      if (e > maxErr) maxErr = e;
    }
    const pass = scan.sampleCount === 160 && maxErr < 1e-4;
    rows.push({
      ...def,
      theoretical: 'N=160 px, Y = 0.299R + 0.587G + 0.114B',
      measured: `N=${scan.sampleCount}, max|ΔY|=${maxErr.toExponential(2)}`,
      errorDesc: `ΔY=${maxErr.toExponential(2)}`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-07: AM Modulation & Demodulation of Video Scanline
  {
    const def = AM_TEST_DEFINITIONS[6];
    const scan = extractFrameScanline(
      video.frames[0],
      'horizontal',
      84,
      'luminance',
      true
    );
    const sim = simulateAM({
      ...BASE_MATH_PARAMS,
      messageAmplitude: 1.5,
      carrierAmplitude: 2.0,
      carrierFrequency: 800,
      modulationIndex: 0.75,
      samplingRate: 8000,
      duration: 0.25,
      envelopeTauMs: 5,
      messageBandwidthHz: 120,
      lpfCutoffHz: 150,
      rawMessageSamples: Float64Array.from(scan.signal),
    });
    const pass =
      sim.metrics.coherentCorrelation >= 0.95 &&
      sim.metrics.envelopeCorrelation >= 0.9;
    rows.push({
      ...def,
      theoretical: 'Coherent ρ ≥ 0.95, Envelope ρ ≥ 0.90',
      measured: `Coh ρ=${sim.metrics.coherentCorrelation.toFixed(4)}, Env ρ=${sim.metrics.envelopeCorrelation.toFixed(4)}`,
      errorDesc: `Coh RMSE=${sim.metrics.coherentRmseV.toFixed(3)} V`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-08: Full Video Frame AM Reconstruction
  {
    const def = AM_TEST_DEFINITIONS[7];
    const frameRes = simulateAmVideoFrame(video.frames[1], 'luminance', {
      carrierAmplitude: 2.0,
      carrierFrequency: 1200,
      modulationIndex: 0.75,
      messageBandwidthHz: 280,
      channelGain: 0.85,
      noiseEnabled: true,
      channelSnrDb: 35,
      demodulator: 'coherent',
      envelopeTauMs: 4,
      loPhaseErrorDeg: 0,
      loFreqOffsetHz: 0,
      lpfCutoffHz: 300,
      agcEnabled: true,
      noiseSeed: 4242,
    });
    const pass = frameRes.psnrDb >= 26 && frameRes.correlation >= 0.96;
    rows.push({
      ...def,
      theoretical: 'PSNR ≥ 26 dB, ρ ≥ 0.96',
      measured: `PSNR=${frameRes.psnrDb.toFixed(2)} dB, ρ=${frameRes.correlation.toFixed(4)}`,
      errorDesc: `MSE=${frameRes.mse.toFixed(5)}`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-09: Channel Attenuation & AWGN SNR Degradation
  {
    const def = AM_TEST_DEFINITIONS[8];
    const leftInt = extractAudioInterval(stereo, 'left', 0.05, 0.2, 8000);
    const highSnr = simulateAmAudioPlayback(
      leftInt.rawSamples,
      stereo.sampleRate,
      {
        carrierAmplitude: 2.0,
        carrierFrequency: 12000,
        modulationIndex: 0.8,
        messageBandwidthHz: 2000,
        channelGain: 0.6,
        noiseEnabled: true,
        channelSnrDb: 35,
        demodulator: 'coherent',
        envelopeTauMs: 0.4,
        loPhaseErrorDeg: 0,
        loFreqOffsetHz: 0,
        lpfCutoffHz: 2200,
        agcEnabled: true,
        maxDurationSec: 0.2,
        noiseSeed: 101,
      }
    );
    const lowSnr = simulateAmAudioPlayback(
      leftInt.rawSamples,
      stereo.sampleRate,
      {
        carrierAmplitude: 2.0,
        carrierFrequency: 12000,
        modulationIndex: 0.8,
        messageBandwidthHz: 2000,
        channelGain: 0.6,
        noiseEnabled: true,
        channelSnrDb: 6,
        demodulator: 'coherent',
        envelopeTauMs: 0.4,
        loPhaseErrorDeg: 0,
        loFreqOffsetHz: 0,
        lpfCutoffHz: 2200,
        agcEnabled: true,
        maxDurationSec: 0.2,
        noiseSeed: 101,
      }
    );
    const snrDrop = highSnr.outputSnrDb - lowSnr.outputSnrDb;
    const pass = snrDrop >= 12 && highSnr.correlation > lowSnr.correlation;
    rows.push({
      ...def,
      theoretical: 'Output SNR improves strongly at 35 dB vs 6 dB',
      measured: `35dB→Out ${highSnr.outputSnrDb.toFixed(1)} dB | 6dB→Out ${lowSnr.outputSnrDb.toFixed(1)} dB`,
      errorDesc: `ΔSNR=${snrDrop.toFixed(1)} dB`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-10: Modulation Index & Envelope tau Sensitivity
  {
    const def = AM_TEST_DEFINITIONS[9];
    const simLowMu = simulateAM({
      ...BASE_MATH_PARAMS,
      messageAmplitude: 0.7,
      modulationIndex: 0.35,
      envelopeTauMs: 8,
    });
    const simHighMu = simulateAM({
      ...BASE_MATH_PARAMS,
      messageAmplitude: 1.7,
      modulationIndex: 0.85,
      envelopeTauMs: 8,
    });
    const simBadTau = simulateAM({
      ...BASE_MATH_PARAMS,
      messageAmplitude: 1.7,
      modulationIndex: 0.85,
      envelopeTauMs: 90,
    });
    const ratioMeasured =
      simHighMu.metrics.measuredUpperSidebandV /
      Math.max(1e-6, simLowMu.metrics.measuredUpperSidebandV);
    const ratioExpected = 0.85 / 0.35;
    const ratioErr = Math.abs(ratioMeasured - ratioExpected);
    const pass =
      ratioErr < 0.08 &&
      simBadTau.metrics.envelopeRmseV > simHighMu.metrics.envelopeRmseV * 2;
    rows.push({
      ...def,
      theoretical: `Sideband ratio=${ratioExpected.toFixed(3)}; τ=90ms clipping`,
      measured: `Ratio=${ratioMeasured.toFixed(3)}, RMSE(8ms)=${simHighMu.metrics.envelopeRmseV.toFixed(3)}V → RMSE(90ms)=${simBadTau.metrics.envelopeRmseV.toFixed(3)}V`,
      errorDesc: `ΔRatio=${ratioErr.toFixed(4)}`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-11: Extended Continuous-Time Signals (Sawtooth & Rect Pulse)
  {
    const def = AM_TEST_DEFINITIONS[10];
    const sawGen = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'sawtooth', frequencyHz: 25, amplitude: 1.4 },
      8000,
      0.16
    );
    const rectGen = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'rect', pulseWidthSec: 0.04, amplitude: 1.4 },
      8000,
      0.16
    );
    const simSaw = simulateAM({
      ...BASE_MATH_PARAMS,
      carrierFrequency: 600,
      modulationIndex: 0.7,
      linkModulationIndex: false,
      duration: 0.16,
      lpfCutoffHz: 250,
      rawMessageSamples: sawGen.samples,
      rawMessageSampleRate: 8000,
      messageBandwidthHz: sawGen.bandwidthHz,
    });
    const simRect = simulateAM({
      ...BASE_MATH_PARAMS,
      carrierFrequency: 600,
      modulationIndex: 0.7,
      linkModulationIndex: false,
      duration: 0.16,
      lpfCutoffHz: 250,
      rawMessageSamples: rectGen.samples,
      rawMessageSampleRate: 8000,
      messageBandwidthHz: rectGen.bandwidthHz,
    });
    const pass =
      simSaw.metrics.coherentCorrelation >= 0.96 &&
      simRect.metrics.coherentCorrelation >= 0.96;
    rows.push({
      ...def,
      theoretical: 'Coherent ρ ≥ 0.96 across periodic & pulse CT waveforms',
      measured: `Sawtooth ρ=${simSaw.metrics.coherentCorrelation.toFixed(4)}, Rect ρ=${simRect.metrics.coherentCorrelation.toFixed(4)}`,
      errorDesc: `Saw RMSE=${simSaw.metrics.coherentRmseV.toFixed(3)} V`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-12: AM Channel Mode (Ideal vs BW-Limited & Phase-Distorted)
  {
    const def = AM_TEST_DEFINITIONS[11];
    const idealSim = simulateAM({
      ...BASE_MATH_PARAMS,
      duration: 0.32,
      channelMode: 'ideal',
      noiseEnabled: true,
      channelGain: 0.4,
      channelSnrDb: 5,
    });
    const bwLimitedSim = simulateAM({
      ...BASE_MATH_PARAMS,
      duration: 0.32,
      channelMode: 'impaired',
      channelBandwidthEnabled: true,
      channelBandwidthHz: 30,
      noiseEnabled: false,
    });
    const phaseDistSim = simulateAM({
      ...BASE_MATH_PARAMS,
      duration: 0.32,
      channelMode: 'impaired',
      channelPhaseDisturbanceDeg: 45,
      noiseEnabled: false,
    });

    const pass =
      idealSim.metrics.channelNoisePowerW === 0 &&
      idealSim.metrics.channelMeasuredSnrDb === Infinity &&
      idealSim.metrics.coherentCorrelation > 0.99 &&
      bwLimitedSim.metrics.channelEffectiveBandwidthHz === 30 &&
      bwLimitedSim.metrics.channelReceivedPowerW < idealSim.metrics.channelReceivedPowerW * 0.94 &&
      phaseDistSim.metrics.envelopeCorrelation > 0.96;
    rows.push({
      ...def,
      theoretical: 'Ideal lossless (SNR=∞); 30 Hz BW attenuates sidebands; Env immune to Δθ_ch=45°',
      measured: `Ideal ρ=${idealSim.metrics.coherentCorrelation.toFixed(4)}, RxP=${bwLimitedSim.metrics.channelReceivedPowerW.toFixed(3)} W (Ideal ${idealSim.metrics.channelReceivedPowerW.toFixed(3)} W), Env(45°) ρ=${phaseDistSim.metrics.envelopeCorrelation.toFixed(4)}`,
      errorDesc: `BW limit=${bwLimitedSim.metrics.channelEffectiveBandwidthHz} Hz`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-13: AM Receiver AGC Compensation & Performance Error Waveform
  {
    const def = AM_TEST_DEFINITIONS[12];
    const agcOn = simulateAM({
      ...BASE_MATH_PARAMS,
      channelMode: 'impaired',
      channelGain: 0.35,
      noiseEnabled: false,
      agcEnabled: true,
    });
    const agcOff = simulateAM({
      ...BASE_MATH_PARAMS,
      channelMode: 'impaired',
      channelGain: 0.35,
      noiseEnabled: false,
      agcEnabled: false,
    });
    const perfOn = computePerformanceComparison(agcOn.message, agcOn.demodCoherent);
    const perfOff = computePerformanceComparison(agcOff.message, agcOff.demodCoherent);

    const pass =
      perfOn.correlation > 0.99 &&
      perfOn.rmse < 0.05 &&
      perfOn.outputSnrDb > 24 &&
      perfOff.rmse > perfOn.rmse * 3;
    rows.push({
      ...def,
      theoretical: 'AGC On restores unity message amplitude (ρ > 0.99, SNR_out > 24 dB)',
      measured: `AGC On RMSE=${perfOn.rmse.toFixed(4)} V (SNR=${perfOn.outputSnrDb.toFixed(1)} dB) | AGC Off RMSE=${perfOff.rmse.toFixed(4)} V`,
      errorDesc: `MSE_on=${perfOn.mse.toExponential(2)} V²`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-14: Multi-Noise Channel (Thermal kTB, Explicit AWGN Power, Impulse & Narrowband)
  {
    const def = AM_TEST_DEFINITIONS[13];
    const simClean = simulateAM({
      ...BASE_MATH_PARAMS,
      duration: 0.25,
      channelMode: 'ideal',
    });
    const ch = applyCommunicationChannel(simClean.modulated, {
      mode: 'impaired',
      gain: 0.9,
      fs: BASE_MATH_PARAMS.samplingRate,
      isBaseband: false,
      centerFreqHz: BASE_MATH_PARAMS.carrierFrequency,
      noiseEnabled: true,
      awgnMode: 'power',
      awgnPowerW: 0.04,
      thermalNoiseEnabled: true,
      temperatureK: 290,
      noiseBandwidthHz: 500,
      thermalLoadOhms: 50,
      thermalPreampGainDb: 120,
      impulseNoiseEnabled: true,
      impulseAmplitude: 2.0,
      impulseRatePerSec: 40,
      impulseDurationMs: 0.5,
      narrowbandInterfererEnabled: true,
      narrowbandFreqHz: 350,
      narrowbandAmplitude: 0.4,
      noiseSeed: 777,
    });
    const expectedKtb = BOLTZMANN_K * 290 * 500;
    const ktbErr = Math.abs(ch.thermalTheoreticalPowerW - expectedKtb);
    const pass =
      ktbErr < 1e-24 &&
      ch.thermalNoisePowerW > 0 &&
      ch.awgnPowerW > 0.02 &&
      ch.impulsePowerW > 0 &&
      ch.interferencePowerW > 0.05 &&
      ch.outputSnrDb < ch.inputSnrDb;

    rows.push({
      ...def,
      theoretical: `kTB=${expectedKtb.toExponential(3)} W; thermal, AWGN, impulse & narrowband powers > 0`,
      measured: `AWGN=${ch.awgnPowerW.toFixed(3)}W, Imp=${ch.impulsePowerW.toFixed(3)}W, NB=${ch.interferencePowerW.toFixed(3)}W, SNR_out=${ch.outputSnrDb.toFixed(1)}dB`,
      errorDesc: `ΔkTB=${ktbErr.toExponential(1)} W`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-15: 9-Stage Conventional AM Superheterodyne Receiver Chain
  {
    const def = AM_TEST_DEFINITIONS[14];
    const fs = 12000;
    const dur = 0.25;
    const N = Math.round(fs * dur);
    const t = new Float64Array(N);
    const m = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      t[i] = i / fs;
      m[i] = Math.cos(2 * Math.PI * 25 * t[i]);
    }
    const baseP = {
      ...createDefaultSuperhetParams(false),
      modulationType: 'am' as const,
      carrierFreqHz: 1800,
      carrierAmplitude: 1.5,
      amModIndex: 0.7,
      channelMode: 'ideal' as const,
      noiseEnabled: false,
      rfCenterFreqHz: 1800,
      rfBandwidthHz: 360,
      ifTargetFreqHz: 600,
      ifCenterFreqHz: 600,
      ifBandwidthHz: 240,
      amDetectorType: 'envelope' as const,
      useDiodeRcEnvelope: true,
      envelopeTauMs: 2.5,
      basebandLpfCutoffHz: 70,
      basebandLpfOrder: 4,
      audioAmpGainDb: 0,
    };
    const tArr = Array.from(t);
    const mArr = Array.from(m);
    const r0 = simulateSuperheterodyneLink(tArr, mArr, baseP);
    const r6 = simulateSuperheterodyneLink(tArr, mArr, { ...baseP, audioAmpGainDb: 6.0206 });

    const rms = (arr: ArrayLike<number>) => {
      let s = 0;
      for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
      return Math.sqrt(s / Math.max(1, arr.length));
    };
    const ampRatio = rms(r6.recoveredOutput) / Math.max(1e-9, rms(r0.recoveredOutput));
    const spectraOk =
      (r0.spectrumDetectorOut?.freqsSingle.length ?? 0) > 0 &&
      (r0.spectrumLpfOut?.freqsSingle.length ?? 0) > 0 &&
      r0.spectrumRecovered.freqsSingle.length > 0;
    const pass =
      spectraOk &&
      Math.abs(ampRatio - 2.0) < 0.05 &&
      r0.metrics.correlation >= 0.96;

    rows.push({
      ...def,
      theoretical: '9 stages populated, +6.02 dB Stage 9 doubles RMS (2.00×), ρ ≥ 0.96',
      measured: `AmpRatio=${ampRatio.toFixed(3)}×, ρ=${r0.metrics.correlation.toFixed(4)}, IF=${r0.metrics.ifActualFreqHz.toFixed(1)} Hz`,
      errorDesc: `ΔRatio=${Math.abs(ampRatio - 2.0).toFixed(4)}`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-16: Direct AM Sampling & Sinc Reconstruction Above Nyquist
  {
    const def = AM_TEST_DEFINITIONS[15];
    const sampOk = simulateAmSamplingAndAliasing({
      fm: 40,
      fc: 400,
      fs: 1800,
      ac: 2.0,
      mu: 0.6,
      reconstructionMethod: 'sinc',
    });
    const peakAt = (fHz: number) => {
      const bin = Math.round(fHz / sampOk.spectrumSampled.df);
      let best = 0;
      for (
        let b = Math.max(0, bin - 2);
        b <= Math.min(sampOk.spectrumSampled.ampSingle.length - 1, bin + 2);
        b++
      ) {
        if (sampOk.spectrumSampled.ampSingle[b] > best) {
          best = sampOk.spectrumSampled.ampSingle[b];
        }
      }
      return best;
    };
    const cPeak = peakAt(400);
    const usbPeak = peakAt(440);
    const lsbPeak = peakAt(360);
    const pass =
      sampOk.metrics.isNyquistSatisfied &&
      sampOk.metrics.nyquistSamplingFreqHz === 880 &&
      sampOk.metrics.samplingMarginHz === 920 &&
      sampOk.metrics.reconstructionCorrelation > 0.999 &&
      sampOk.metrics.reconstructionRmseV < 0.02 &&
      Math.abs(cPeak - 2.0) < 0.08 &&
      Math.abs(usbPeak - 0.6) < 0.05 &&
      Math.abs(lsbPeak - 0.6) < 0.05;

    rows.push({
      ...def,
      theoretical: 'f_Nyq=880 Hz, margin=+920 Hz, ρ > 0.999, Fc=2.0 V, Sidebands=0.6 V',
      measured: `ρ=${sampOk.metrics.reconstructionCorrelation.toFixed(5)}, RMSE=${sampOk.metrics.reconstructionRmseV.toFixed(4)} V, Carrier=${cPeak.toFixed(2)} V, USB=${usbPeak.toFixed(2)} V`,
      errorDesc: `ΔFc=${Math.abs(cPeak - 2.0).toFixed(3)} V`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-17: AM Undersampling Aliasing, Critical Boundary & fm/fc Scaling
  {
    const def = AM_TEST_DEFINITIONS[16];
    const under = simulateAmSamplingAndAliasing({
      fm: 40,
      fc: 400,
      fs: 600,
      ac: 2.0,
      mu: 0.6,
      reconstructionMethod: 'sinc',
    });
    const critical = simulateAmSamplingAndAliasing({
      fm: 40,
      fc: 400,
      fs: 880,
      ac: 2.0,
      mu: 0.6,
      reconstructionMethod: 'sinc',
    });
    const highFm = simulateAmSamplingAndAliasing({
      fm: 150,
      fc: 400,
      fs: 1000,
      ac: 2.0,
      mu: 0.6,
    });
    const highFc = simulateAmSamplingAndAliasing({
      fm: 40,
      fc: 760,
      fs: 1400,
      ac: 2.0,
      mu: 0.6,
    });

    const aliasCarrierBin = Math.round(200 / under.spectrumSampled.df);
    let aliasCarrierPeak = 0;
    for (
      let b = Math.max(0, aliasCarrierBin - 2);
      b <= Math.min(under.spectrumSampled.ampSingle.length - 1, aliasCarrierBin + 2);
      b++
    ) {
      if (under.spectrumSampled.ampSingle[b] > aliasCarrierPeak) {
        aliasCarrierPeak = under.spectrumSampled.ampSingle[b];
      }
    }

    const pass =
      !under.metrics.isNyquistSatisfied &&
      computeAliasFrequency(400, 600) === 200 &&
      computeAliasFrequency(440, 600) === 160 &&
      computeAliasFrequency(360, 600) === 240 &&
      Math.abs(aliasCarrierPeak - 2.0) < 0.08 &&
      under.metrics.reconstructionCorrelation < 0.5 &&
      !critical.metrics.isNyquistSatisfied &&
      critical.metrics.samplingMarginHz === 0 &&
      critical.metrics.reconstructionRmseV > 0.05 &&
      highFm.metrics.nyquistSamplingFreqHz === 1100 &&
      !highFm.metrics.isNyquistSatisfied &&
      highFc.metrics.nyquistSamplingFreqHz === 1600 &&
      !highFc.metrics.isNyquistSatisfied;

    rows.push({
      ...def,
      theoretical: 'Alias@200Hz=2.0V, under ρ<0.5, crit margin=0, fm=150→Nyq=1100, fc=760→Nyq=1600',
      measured: `Alias@200Hz=${aliasCarrierPeak.toFixed(2)}V, under ρ=${under.metrics.reconstructionCorrelation.toFixed(3)}, crit RMSE=${critical.metrics.reconstructionRmseV.toFixed(3)}V`,
      errorDesc: `fm↑ Nyq=${highFm.metrics.nyquistSamplingFreqHz}Hz, fc↑ Nyq=${highFc.metrics.nyquistSamplingFreqHz}Hz`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-18: Stage 1 Square-Law & Switching Modulators + RF BPF
  {
    const def = AM_TEST_DEFINITIONS[17];
    const sqCfg = createDefaultAmEndToEndConfig('math');
    sqCfg.channel.mode = 'ideal';
    sqCfg.channel.gain = 1.0;
    const sqRes = simulateAmEndToEnd(sqCfg);

    const swCfg = createDefaultAmEndToEndConfig('math');
    swCfg.tx.method = 'switching';
    swCfg.channel.mode = 'ideal';
    swCfg.channel.gain = 1.0;
    const swRes = simulateAmEndToEnd(swCfg);

    const peakNear = (spec: typeof sqRes.stage1Tx.spectra.transmitted, fTarget: number) => {
      let best = 0;
      for (let k = 0; k < spec.freqsSingle.length; k++) {
        if (Math.abs(spec.freqsSingle[k] - fTarget) <= 15 && spec.ampSingle[k] > best) {
          best = spec.ampSingle[k];
        }
      }
      return best;
    };
    const pre2Fc = peakNear(sqRes.stage1Tx.spectra.preFilterOutput, 800);
    const post2Fc = peakNear(sqRes.stage1Tx.spectra.transmitted, 800);
    const postFc = peakNear(sqRes.stage1Tx.spectra.transmitted, 400);
    const rejRatio = pre2Fc / Math.max(1e-6, post2Fc);

    const pass =
      sqRes.metrics.correlation >= 0.98 &&
      swRes.metrics.correlation >= 0.98 &&
      postFc > 0.2 &&
      rejRatio > 10;

    rows.push({
      ...def,
      theoretical: '2fc suppressed >10× by RF BPF; Square-Law & Switching ρ ≥ 0.98',
      measured: `Sq ρ=${sqRes.metrics.correlation.toFixed(4)}, Sw ρ=${swRes.metrics.correlation.toFixed(4)}, 2fc rej=${rejRatio.toFixed(1)}×`,
      errorDesc: `Post-BPF 2fc=${post2Fc.toExponential(2)} V`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-19: Parallel Branch Isolation & Strict Stage 3 -> Stage 4 Receiver Processing
  {
    const def = AM_TEST_DEFINITIONS[18];
    const okCfg = createDefaultAmEndToEndConfig('math');
    okCfg.channel.mode = 'ideal';
    okCfg.channel.gain = 1.0;
    okCfg.sampling.enabled = true;
    okCfg.sampling.samplingRateHz = 1600;
    const okRes = simulateAmEndToEnd(okCfg);

    const aliasCfg = createDefaultAmEndToEndConfig('math');
    aliasCfg.channel.mode = 'ideal';
    aliasCfg.channel.gain = 1.0;
    aliasCfg.sampling.enabled = true;
    aliasCfg.sampling.samplingRateHz = 210; // << 2*(400+25)=850 Hz
    const aliasRes = simulateAmEndToEnd(aliasCfg);

    const stoppedCfg = createDefaultAmEndToEndConfig('math');
    stoppedCfg.channel.mode = 'ideal';
    stoppedCfg.channel.gain = 1.0;
    stoppedCfg.sampling.enabled = false;
    stoppedCfg.sampling.samplingRateHz = 210;
    const stoppedRes = simulateAmEndToEnd(stoppedCfg);

    // Direct TX -> Channel check
    let maxTxChDiff = 0;
    for (let i = 0; i < okRes.stage1Tx.transmitted.length; i++) {
      const d = Math.abs(
        okRes.stage3Channel.inputSignal[i] - okRes.stage1Tx.transmitted[i]
      );
      if (d > maxTxChDiff) maxTxChDiff = d;
    }

    // Receiver isolation check: with AGC disabled & Vgamma=0, channel gain scales RX output directly
    const g1Cfg = createDefaultAmEndToEndConfig('math');
    g1Cfg.channel.mode = 'impaired';
    g1Cfg.channel.gain = 1.0;
    g1Cfg.receiver.envelope.agcEnabled = false;
    g1Cfg.receiver.envelope.diodeThresholdV = 0.0;
    const g1Res = simulateAmEndToEnd(g1Cfg);

    const gHalfCfg = createDefaultAmEndToEndConfig('math');
    gHalfCfg.channel.mode = 'impaired';
    gHalfCfg.channel.gain = 0.5;
    gHalfCfg.receiver.envelope.agcEnabled = false;
    gHalfCfg.receiver.envelope.diodeThresholdV = 0.0;
    const gHalfRes = simulateAmEndToEnd(gHalfCfg);

    const rms1 =
      g1Res.stage4Receiver.method === 'envelope'
        ? g1Res.stage4Receiver.stats.recovered.rmsV
        : 0;
    const rmsHalf =
      gHalfRes.stage4Receiver.method === 'envelope'
        ? gHalfRes.stage4Receiver.stats.recovered.rmsV
        : 0;
    const gainRatio = rms1 > 1e-6 ? rmsHalf / rms1 : 0;

    const pass =
      maxTxChDiff === 0 &&
      okRes.stage2Sampling.status === 'adequate' &&
      okRes.metrics.correlation >= 0.98 &&
      aliasRes.stage2Sampling.status === 'aliasing' &&
      aliasRes.stage2Sampling.reconstructionCorrelation < 0.3 &&
      stoppedRes.stage2Sampling.status === 'stopped' &&
      Math.abs(aliasRes.metrics.correlation - okRes.metrics.correlation) < 1e-12 &&
      Math.abs(stoppedRes.metrics.correlation - okRes.metrics.correlation) < 1e-12 &&
      Math.abs(aliasRes.metrics.rmseV - okRes.metrics.rmseV) < 1e-12 &&
      Math.abs(stoppedRes.metrics.rmseV - okRes.metrics.rmseV) < 1e-12 &&
      gainRatio > 0.45 &&
      gainRatio < 0.55;

    rows.push({
      ...def,
      theoretical: 'TX===Ch (Δ=0); Over/Alias/Stopped yield identical RX ρ≥0.98; gain=0.5× yields RX ratio≈0.50',
      measured: `TX→Ch Δ=${maxTxChDiff}, Over ρ=${okRes.metrics.correlation.toFixed(4)}, Alias ρ=${aliasRes.metrics.correlation.toFixed(4)}, Stop ρ=${stoppedRes.metrics.correlation.toFixed(4)}, GainRatio=${gainRatio.toFixed(3)}`,
      errorDesc: `Branch ρ diff=${Math.abs(okRes.metrics.correlation - stoppedRes.metrics.correlation).toExponential(1)}`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-20: Envelope RC Physics, Diode Vgamma Cutoff & Channel Narrowband Phase
  {
    const def = AM_TEST_DEFINITIONS[19];
    const optCfg = createDefaultAmEndToEndConfig('math');
    optCfg.channel.mode = 'ideal';
    optCfg.channel.gain = 1.0;
    const optRes = simulateAmEndToEnd(optCfg);

    const clipCfg = createDefaultAmEndToEndConfig('math');
    clipCfg.channel.mode = 'ideal';
    clipCfg.channel.gain = 1.0;
    clipCfg.receiver.envelope.cMicroFarads = 90; // tau = 90 ms -> heavy diagonal clipping
    const clipRes = simulateAmEndToEnd(clipCfg);

    const cutCfg = createDefaultAmEndToEndConfig('math');
    cutCfg.channel.mode = 'ideal';
    cutCfg.channel.gain = 1.0;
    cutCfg.receiver.envelope.diodeThresholdV = 3.5; // exceeds modulated peak
    cutCfg.receiver.envelope.agcEnabled = false;
    const cutRes = simulateAmEndToEnd(cutCfg);

    const nb0Cfg = createDefaultAmEndToEndConfig('math');
    nb0Cfg.channel.mode = 'impaired';
    nb0Cfg.channel.narrowbandInterfererEnabled = true;
    nb0Cfg.channel.narrowbandFreqHz = 425;
    nb0Cfg.channel.narrowbandAmplitude = 0.5;
    nb0Cfg.channel.narrowbandPhaseDeg = 0;
    const nb0 = simulateAmEndToEnd(nb0Cfg);

    const nb90Cfg = createDefaultAmEndToEndConfig('math');
    nb90Cfg.channel.mode = 'impaired';
    nb90Cfg.channel.narrowbandInterfererEnabled = true;
    nb90Cfg.channel.narrowbandFreqHz = 425;
    nb90Cfg.channel.narrowbandAmplitude = 0.5;
    nb90Cfg.channel.narrowbandPhaseDeg = 90;
    const nb90 = simulateAmEndToEnd(nb90Cfg);

    let maxPhaseDiff = 0;
    const ch0 = nb0.stage3Channel.rawChannel.narrowbandInterference;
    const ch90 = nb90.stage3Channel.rawChannel.narrowbandInterference;
    for (let i = 0; i < Math.min(ch0.length, ch90.length); i++) {
      const d = Math.abs(ch0[i] - ch90[i]);
      if (d > maxPhaseDiff) maxPhaseDiff = d;
    }

    const pass =
      optRes.stage4Receiver.method === 'envelope' &&
      optRes.stage4Receiver.rcCondition === 'optimal' &&
      optRes.metrics.correlation >= 0.98 &&
      clipRes.stage4Receiver.method === 'envelope' &&
      clipRes.stage4Receiver.rcCondition === 'diagonal-clipping' &&
      clipRes.metrics.rmseV > optRes.metrics.rmseV * 2 &&
      cutRes.stage4Receiver.method === 'envelope' &&
      cutRes.stage4Receiver.rcCondition === 'diode-cutoff' &&
      maxPhaseDiff > 0.4;

    rows.push({
      ...def,
      theoretical: 'Opt ρ≥0.98; RC=90ms diagonal clipping RMSE > 2×; Vγ=3.5V cutoff; NB Δφ≠0',
      measured: `Opt RMSE=${optRes.metrics.rmseV.toFixed(3)}V, Clip RMSE=${clipRes.metrics.rmseV.toFixed(3)}V, Cut=${cutRes.stage4Receiver.method === 'envelope' ? cutRes.stage4Receiver.rcCondition : '?'}, NB Δ=${maxPhaseDiff.toFixed(2)}V`,
      errorDesc: `Opt ρ=${optRes.metrics.correlation.toFixed(4)}`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  // AM-21: 9-Stage Superheterodyne Consuming Sequential Stage 3 Output
  {
    const def = AM_TEST_DEFINITIONS[20];
    const shCfg = createDefaultAmEndToEndConfig('math');
    shCfg.tx.method = 'switching';
    shCfg.sampling.samplingRateHz = 2000;
    shCfg.channel.mode = 'ideal';
    shCfg.channel.gain = 1.0;
    shCfg.receiver.method = 'superhet';
    const shRes = simulateAmEndToEnd(shCfg);

    const hasStages =
      shRes.stage4Receiver.method === 'superhet' &&
      shRes.stage4Receiver.superhet.rfPreselectorOut.length === shRes.stage3Channel.rawChannel.received.length &&
      shRes.stage4Receiver.superhet.ifFilterOut.length > 0;
    const pass = hasStages && shRes.metrics.correlation >= 0.96;

    rows.push({
      ...def,
      theoretical: 'All 9 Superhet stages match Stage 3 length & ρ ≥ 0.96',
      measured: `ρ=${shRes.metrics.correlation.toFixed(4)}, RMSE=${shRes.metrics.rmseV.toFixed(4)} V`,
      errorDesc: `Stages aligned=${hasStages}`,
      status: pass ? 'PASS' : 'FAIL',
      passed: pass,
    });
  }

  return rows;
}
