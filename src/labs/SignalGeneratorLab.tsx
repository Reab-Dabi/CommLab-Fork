import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FlaskConical,
  HelpCircle,
  Play,
  RotateCcw,
  Sparkles,
  Waves,
  XCircle,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ControlSlider } from '../components/ControlSlider';
import { FourierSeriesPanel } from '../components/FourierSeriesPanel';
import {
  AudioSourceControls,
  InputSourceSelector,
  VideoSourceControls,
  VideoTransmissionStageCard,
  type LabInputSource,
} from '../components/MediaInputPanel';
import { MediaTransformStudio } from '../components/MediaTransformStudio';
import { NyquistAliasingPanel } from '../components/NyquistAliasingPanel';
import { PlotlyChart } from '../components/PlotlyChart';
import { UnifiedTransformWorkflowPanel } from '../components/UnifiedTransformWorkflowPanel';
import {
  analyzeNyquistSampling,
  estimateMessageBandwidthHz,
} from '../dsp/nyquistSampling';
import {
  computeContinuousFourierTransform,
  computeContinuousHilbert,
  generateCTSignal,
  getValidatedCTExpression,
  type CTComponentType,
  type CTCompositeComponent,
  type CTFourierResult,
  type CTHilbertResult,
  type CTSignalData,
  type CTSignalParams,
  type CTSignalType,
} from '../dsp/continuousTime';
import {
  createNotTestedCTReport,
  runContinuousTimeTestSuite,
  type CTTestReportRow,
} from '../dsp/continuousTimeTests';
import {
  computeSampledArrayCTFT,
  computeSampledArrayHilbert,
  decodeMultiChannelAudioFile,
  extractAudioInterval,
  extractAudioTrackFromVideoFile,
  extractFrameScanline,
  extractFullVideoFrames,
  extractTemporalVideoSignal,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
  getAudioChannelArray,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
  type MultiChannelAudioData,
  type VideoComponentChoice,
  type VideoExtractionMode,
} from '../dsp/mediaInputs';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';
import { createWavBlobFromMono, createWavBlobFromStereo } from '../dsp/webAudio';

type CTInputSource = LabInputSource;

type Lab1Section = 'signal-spectrum' | 'fourier' | 'hilbert';

const SIGNAL_TRANSFORM_TEST_IDS = new Set([
  'CT-01',
  'CT-02',
  'CT-03',
  'CT-04',
  'CT-05',
  'CT-06',
  'CT-07',
  'CT-08',
  'CT-09',
  'CT-10',
  'CT-11',
  'CT-12',
  'CT-13',
  'CT-14',
  'CT-15',
  'CT-16',
  'CT-22',
  'CT-23',
  'CT-29',
  'CT-30',
]);

export const DEFAULT_CT_PARAMS: CTSignalParams = {
  signalType: 'cosine',
  amplitude: 2.0,
  frequencyHz: 4.0,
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
    amplitude: 2.0,
    frequencyHz: 3.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  comp2: {
    enabled: true,
    type: 'sine',
    amplitude: 1.2,
    frequencyHz: 7.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  comp3: {
    enabled: false,
    type: 'cosine',
    amplitude: 0.8,
    frequencyHz: 11.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  expressionText: '2 * cos(2 * pi * 4 * t) + sin(2 * pi * 7 * t)',
  samplingRateHz: 500,
  maxFreqHz: 15,
};

const SIGNAL_OPTIONS: { id: CTSignalType; label: string }[] = [
  { id: 'sine', label: 'Sinusoidal' },
  { id: 'cosine', label: 'Cosine' },
  { id: 'square', label: 'Square Wave' },
  { id: 'triangle', label: 'Triangular Wave' },
  { id: 'sawtooth', label: 'Sawtooth Wave' },
  { id: 'composite', label: 'Composite Signal (Multi-Signal)' },
  { id: 'expression', label: 'User-Defined Expression' },
  { id: 'exponential', label: 'Exponential' },
  { id: 'step', label: 'Unit Step' },
  { id: 'impulse', label: 'Unit Impulse' },
  { id: 'rect', label: 'Rectangular Pulse' },
  { id: 'ramp', label: 'Ramp' },
];

const COMPONENT_TYPE_OPTIONS: { id: CTComponentType; label: string }[] = [
  { id: 'cosine', label: 'Cosine' },
  { id: 'sine', label: 'Sine' },
  { id: 'square', label: 'Square' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'sawtooth', label: 'Sawtooth' },
  { id: 'exponential', label: 'Exponential' },
  { id: 'step', label: 'Unit Step' },
];

interface GuidedExperiment {
  id: string;
  title: string;
  objective: string;
  instructions: string;
  expectedObservation: string;
  explanation: string;
  apply: () => void;
}

export function SignalGeneratorLab() {
  const [inputSource, setInputSource] = useState<CTInputSource>('math');
  const [params, setParams] = useState<CTSignalParams>(DEFAULT_CT_PARAMS);
  const [activeView, setActiveView] = useState<Lab1Section>('signal-spectrum');
  const [fourierMode, setFourierMode] = useState<'transform' | 'series'>('transform');
  const [fourierSubTab, setFourierSubTab] = useState<'mag-phase' | 'real-imag'>('mag-phase');
  const [hilbertSubTab, setHilbertSubTab] = useState<'pair-analytic' | 'instantaneous'>(
    'pair-analytic'
  );
  const [eduTab, setEduTab] = useState<'experiments' | 'tests' | 'theory' | 'guide'>(
    'experiments'
  );
  const [generationNonce, setGenerationNonce] = useState(0);
  const [testReport, setTestReport] = useState<CTTestReportRow[]>(() =>
    createNotTestedCTReport().filter((r) => SIGNAL_TRANSFORM_TEST_IDS.has(r.id))
  );

  // Audio Input State (default 3.0 s stereo clip)
  const [audioData, setAudioData] = useState<MultiChannelAudioData>(() =>
    generateSyntheticStereoTestAudio(44100, 3.0)
  );
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('left');
  const [preserveStereo, setPreserveStereo] = useState(true);
  const [audioStartSec, setAudioStartSec] = useState(0.2);
  const [audioIntervalSec, setAudioIntervalSec] = useState(0.06);
  const [audioMaxFreqHz, setAudioMaxFreqHz] = useState(1500);
  const [audioAnalyzeFs, setAudioAnalyzeFs] = useState(4000);
  const [audioError, setAudioError] = useState<string | null>(null);

  // Video Input State (default 3.0 s @ 10 fps = 30 frames)
  const [targetVideoFps, setTargetVideoFps] = useState(10);
  const initialVideo = useMemo(() => generateSyntheticVideoFrames(160, 120, 30, 3.0), []);
  const [videoMeta, setVideoMeta] = useState<ExtractedVideoMetadata>(initialVideo.metadata);
  const [videoFrames, setVideoFrames] = useState<ExtractedVideoFrameData[]>(initialVideo.frames);
  const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [extractionMode, setExtractionMode] = useState<VideoExtractionMode>('horizontal');
  const [scanPosition, setScanPosition] = useState(68);
  const [roiX, setRoiX] = useState(80);
  const [roiY, setRoiY] = useState(86);
  const [roiRadius, setRoiRadius] = useState(3);
  const [videoComponent, setVideoComponent] = useState<VideoComponentChoice>('luminance');
  const [videoRemoveDc, setVideoRemoveDc] = useState(false);
  const [videoMaxFreqCycles, setVideoMaxFreqCycles] = useState(20);
  const [videoTemporalMaxFreqHz, setVideoTemporalMaxFreqHz] = useState(8);
  const [videoAnalyzeFs, setVideoAnalyzeFs] = useState(60);
  const [isSteppingFrames, setIsSteppingFrames] = useState(false);
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);

  const executeTestSuite = () => {
    const ctRows = runContinuousTimeTestSuite().filter((r) =>
      SIGNAL_TRANSFORM_TEST_IDS.has(r.id)
    );
    setTestReport(ctRows);
  };

  useEffect(() => {
    const ctRows = runContinuousTimeTestSuite().filter((r) =>
      SIGNAL_TRANSFORM_TEST_IDS.has(r.id)
    );
    setTestReport(ctRows);
  }, []);

  useEffect(() => {
    return () => {
      if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
    };
  }, [videoObjectUrl]);

  useEffect(() => {
    if (!isSteppingFrames || inputSource !== 'video' || videoFrames.length < 2) return;
    const id = window.setInterval(() => {
      setSelectedFrameIdx((idx) => (idx + 1) % videoFrames.length);
    }, 450);
    return () => window.clearInterval(id);
  }, [isSteppingFrames, inputSource, videoFrames.length]);

  // Audio playback URL for Original Audio Player (complete stereo or selected mono channel)
  const [audioPlayUrl, setAudioPlayUrl] = useState<string | null>(null);
  useEffect(() => {
    const useStereo = preserveStereo && audioData.channels >= 2;
    const blob = useStereo
      ? createWavBlobFromStereo(audioData.left, audioData.right, audioData.sampleRate)
      : createWavBlobFromMono(getAudioChannelArray(audioData, audioChannel), audioData.sampleRate);
    const url = URL.createObjectURL(blob);
    setAudioPlayUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [audioData, audioChannel, preserveStereo]);

  const switchInputSource = (src: CTInputSource) => {
    setIsSteppingFrames(false);
    setInputSource(src);
  };

  const handleAudioUpload = async (file: File) => {
    setAudioError(null);
    try {
      const decoded = await decodeMultiChannelAudioFile(file);
      setAudioData(decoded);
      setAudioStartSec(0);
      setAudioIntervalSec(Math.min(0.08, Math.max(0.02, decoded.durationSec * 0.2)));
      if (decoded.channels < 2 && audioChannel === 'right') {
        setAudioChannel('mono');
      }
      switchInputSource('audio');
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Unable to decode audio file.');
    }
  };

  const handleLoadSampleAudio = () => {
    setAudioError(null);
    setAudioData(generateSyntheticStereoTestAudio(44100, 3.0));
    setAudioStartSec(0.2);
    setAudioIntervalSec(0.06);
    switchInputSource('audio');
  };

  const handleVideoUpload = async (file: File) => {
    setVideoError(null);
    setIsSteppingFrames(false);
    setVideoProgress(0);
    const url = URL.createObjectURL(file);
    try {
      const [extracted, embeddedAudio] = await Promise.all([
        extractFullVideoFrames(url, file.name, {
          targetWidth: 160,
          targetFps: targetVideoFps,
          fileSizeBytes: file.size,
          mimeType: file.type || undefined,
          onProgress: (pct) => setVideoProgress(pct),
        }),
        extractAudioTrackFromVideoFile(file),
      ]);
      setVideoObjectUrl(url);
      setVideoMeta({
        ...extracted.metadata,
        hasAudioTrack: Boolean(embeddedAudio),
      });
      setVideoFrames(extracted.frames);
      setSelectedFrameIdx(0);
      setScanPosition(Math.floor(extracted.metadata.extractHeight / 2));
      setRoiX(Math.floor(extracted.metadata.extractWidth / 2));
      setRoiY(Math.floor(extracted.metadata.extractHeight / 2));
      switchInputSource('video');
    } catch (err) {
      URL.revokeObjectURL(url);
      setVideoError(err instanceof Error ? err.message : 'Unable to decode video file.');
    } finally {
      setVideoProgress(null);
    }
  };

  const handleLoadSampleVideo = () => {
    const sample = generateSyntheticVideoFrames(160, 120, 30, 3.0);
    setIsSteppingFrames(false);
    setVideoError(null);
    setVideoObjectUrl(null);
    setVideoMeta(sample.metadata);
    setVideoFrames(sample.frames);
    setSelectedFrameIdx(0);
    setScanPosition(68);
    setRoiX(80);
    setRoiY(86);
    switchInputSource('video');
  };

  const activeFrame =
    videoFrames[Math.min(selectedFrameIdx, videoFrames.length - 1)] ?? videoFrames[0];

  useEffect(() => {
    if (!activeFrame || extractionMode === 'temporal-roi') return;
    const maxPos =
      extractionMode === 'horizontal' ? activeFrame.height - 1 : activeFrame.width - 1;
    if (scanPosition > maxPos) {
      setScanPosition(Math.floor(maxPos / 2));
    }
  }, [activeFrame, extractionMode, scanPosition]);

  const testSummary = useMemo(() => {
    const passed = testReport.filter((r) => r.status === 'PASS').length;
    const failed = testReport.filter((r) => r.status === 'FAIL').length;
    const notTested = testReport.filter((r) => r.status === 'NOT TESTED').length;
    return { passed, failed, notTested, total: testReport.length };
  }, [testReport]);

  // Extracted Audio Interval & Overview
  const audioInterval = useMemo(
    () => extractAudioInterval(audioData, audioChannel, audioStartSec, audioIntervalSec, 1800),
    [audioData, audioChannel, audioStartSec, audioIntervalSec]
  );

  const audioOverview = useMemo(() => {
    const total = audioData.mono.length;
    const stride = Math.max(1, Math.floor(total / 900));
    const t: number[] = [];
    const mono: number[] = [];
    const left: number[] = [];
    const right: number[] = [];
    for (let i = 0; i < total; i += stride) {
      t.push(i / audioData.sampleRate);
      mono.push(audioData.mono[i]);
      left.push(audioData.left[i]);
      right.push(audioData.right[i]);
    }
    return { t, mono, left, right };
  }, [audioData]);

  // Extracted Video Scanline or Temporal ROI
  const videoScan = useMemo(() => {
    const mode = extractionMode === 'temporal-roi' ? 'horizontal' : extractionMode;
    const raw = extractFrameScanline(activeFrame, mode, scanPosition, videoComponent, false);
    if (!videoRemoveDc) return raw;
    const mean = raw.signal.reduce((a, b) => a + b, 0) / Math.max(1, raw.signal.length);
    return {
      ...raw,
      signal: raw.signal.map((v) => v - mean),
    };
  }, [activeFrame, extractionMode, scanPosition, videoComponent, videoRemoveDc]);

  const videoTemporal = useMemo(() => {
    const raw = extractTemporalVideoSignal(
      videoFrames,
      roiX,
      roiY,
      roiRadius,
      videoComponent,
      false
    );
    if (!videoRemoveDc) return raw;
    const subtractMean = (arr: number[]) => {
      const m = arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
      return arr.map((v) => v - m);
    };
    return {
      ...raw,
      signal: subtractMean(raw.signal),
      red: subtractMean(raw.red),
      green: subtractMean(raw.green),
      blue: subtractMean(raw.blue),
      luminance: subtractMean(raw.luminance),
    };
  }, [videoFrames, roiX, roiY, roiRadius, videoComponent, videoRemoveDc]);

  const signalData = useMemo<CTSignalData>(() => {
    void generationNonce;
    if (inputSource === 'math') {
      return generateCTSignal(params, 1001);
    }
    const isTemporal = inputSource === 'video' && extractionMode === 'temporal-roi';
    const t =
      inputSource === 'audio'
        ? audioInterval.t
        : isTemporal
          ? videoTemporal.timestampsSec
          : videoScan.axis;
    const x =
      inputSource === 'audio'
        ? audioInterval.x
        : isTemporal
          ? videoTemporal.signal
          : videoScan.signal;
    const N = x.length;
    const dt = N > 1 ? Math.max(1e-7, (t[N - 1] - t[0]) / (N - 1)) : 1;
    let energy = 0;
    let sum = 0;
    let pMax = -Infinity;
    let pMin = Infinity;
    for (let i = 0; i < N; i++) {
      const v = x[i];
      const w = i === 0 || i === N - 1 ? 0.5 : 1;
      energy += w * v * v * dt;
      sum += v;
      if (v > pMax) pMax = v;
      if (v < pMin) pMin = v;
    }
    return {
      t,
      x,
      equationText:
        inputSource === 'audio'
          ? `Audio x(t) [${audioChannel.toUpperCase()}] over [${audioInterval.actualStartSec.toFixed(2)}, ${audioInterval.actualEndSec.toFixed(2)}] s`
          : isTemporal
            ? `Video Temporal ROI (${roiX}, ${roiY}) r=${roiRadius} across ${videoFrames.length} frames · ${videoComponent.toUpperCase()}`
            : `Video Frame #${activeFrame.index + 1} · ${extractionMode === 'horizontal' ? `Row y=${scanPosition}` : `Col x=${scanPosition}`} · ${videoComponent.toUpperCase()}`,
      energyEstimate: energy,
      meanValue: sum / Math.max(1, N),
      peakMax: pMax,
      peakMin: pMin,
    };
  }, [
    generationNonce,
    inputSource,
    params,
    audioInterval,
    audioChannel,
    extractionMode,
    videoTemporal,
    videoScan,
    roiX,
    roiY,
    roiRadius,
    videoFrames.length,
    activeFrame.index,
    scanPosition,
    videoComponent,
  ]);

  const activeMaxFreq =
    inputSource === 'math'
      ? params.maxFreqHz
      : inputSource === 'audio'
        ? audioMaxFreqHz
        : extractionMode === 'temporal-roi'
          ? videoTemporalMaxFreqHz
          : videoMaxFreqCycles;

  const fourierData = useMemo<CTFourierResult>(() => {
    void generationNonce;
    if (inputSource === 'math') {
      return computeContinuousFourierTransform(params, 1001, 401);
    }
    return computeSampledArrayCTFT(signalData.x, signalData.t, activeMaxFreq, 401);
  }, [generationNonce, inputSource, params, signalData, activeMaxFreq]);

  const hilbertData = useMemo<CTHilbertResult>(() => {
    void generationNonce;
    if (inputSource === 'math') {
      return computeContinuousHilbert(params, 801);
    }
    return computeSampledArrayHilbert(signalData.x, signalData.t);
  }, [generationNonce, inputSource, params, signalData]);

  // Analytic signal spectrum Z(f) for Hilbert Transform frequency-domain plot (Part 4)
  const hilbertAnalyticSpectrum = useMemo(() => {
    const zSampled = computeSampledArrayCTFT(
      hilbertData.analyticReal,
      hilbertData.t,
      activeMaxFreq,
      301
    );
    const zImagCtft = computeSampledArrayCTFT(
      hilbertData.analyticImag,
      hilbertData.t,
      activeMaxFreq,
      301
    );
    // Z(f) = FT{x(t) + j x_hat(t)} = X(f) + j * H_ft(f)
    const zMag: number[] = new Array(zSampled.f.length);
    for (let k = 0; k < zSampled.f.length; k++) {
      const re = zSampled.real[k] - zImagCtft.imag[k];
      const im = zSampled.imag[k] + zImagCtft.real[k];
      zMag[k] = Math.hypot(re, im);
    }
    return {
      f: zSampled.f,
      xMag: zSampled.magnitude,
      zMag,
    };
  }, [hilbertData, activeMaxFreq]);

  const updateParam = <K extends keyof CTSignalParams>(key: K, value: CTSignalParams[K]) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const updateComponent = (
    compKey: 'comp1' | 'comp2' | 'comp3',
    patch: Partial<CTCompositeComponent>
  ) => {
    setParams((prev) => ({
      ...prev,
      [compKey]: { ...prev[compKey], ...patch },
    }));
  };

  const hasFrequency =
    params.signalType === 'sine' ||
    params.signalType === 'cosine' ||
    params.signalType === 'square' ||
    params.signalType === 'triangle' ||
    params.signalType === 'sawtooth' ||
    params.signalType === 'expression';

  const exprValidation = useMemo(
    () =>
      params.signalType === 'expression'
        ? getValidatedCTExpression(params.expressionText)
        : { ast: null, error: null },
    [params.signalType, params.expressionText]
  );

  const activeSamplingRateHz =
    inputSource === 'math'
      ? signalData.samplingRateHz ?? params.samplingRateHz ?? 500
      : inputSource === 'audio'
        ? audioData.sampleRate
        : videoMeta.targetFps ?? videoFrames.length / Math.max(0.2, videoMeta.durationSec);

  const analyzerSamplingRateHz =
    inputSource === 'math'
      ? params.samplingRateHz ?? 500
      : inputSource === 'audio'
        ? audioAnalyzeFs
        : videoAnalyzeFs;

  const detectedBandwidth = useMemo(
    () => estimateMessageBandwidthHz(inputSource, params, signalData),
    [inputSource, params, signalData]
  );

  const sharedNyquistAnalysis = useMemo(
    () =>
      analyzeNyquistSampling({
        inputSource,
        params,
        signalData,
        fs: analyzerSamplingRateHz,
        reconstructionMethod: 'sinc',
        plotFreqSpanHz: activeMaxFreq,
      }),
    [inputSource, params, signalData, analyzerSamplingRateHz, activeMaxFreq]
  );

  const freqResDisplayHz =
    fourierData.frequencyResolutionHz ??
    1 / Math.max(0.001, signalData.t.length > 1 ? signalData.t[signalData.t.length - 1] - signalData.t[0] : 1);

  const signalDurationDisplay =
    signalData.t.length > 1
      ? signalData.t[signalData.t.length - 1] - signalData.t[0]
      : 0;

  // Time-domain Plot (Purple for Original Message per Part 7)
  const timeTraces = useMemo<Data[]>(() => {
    if (inputSource === 'video' && videoComponent === 'rgb') {
      const isTemporal = extractionMode === 'temporal-roi';
      const xAxis = isTemporal ? videoTemporal.timestampsSec : videoScan.axis;
      const rArr = isTemporal ? videoTemporal.red : videoScan.red;
      const gArr = isTemporal ? videoTemporal.green : videoScan.green;
      const bArr = isTemporal ? videoTemporal.blue : videoScan.blue;
      const yArr = isTemporal ? videoTemporal.luminance : videoScan.luminance;
      return [
        {
          x: xAxis,
          y: rArr,
          type: 'scatter',
          mode: isTemporal ? 'lines+markers' : 'lines',
          name: 'Red (R)',
          line: { color: SIGNAL_COLORS.noise, width: 1.8 },
        },
        {
          x: xAxis,
          y: gArr,
          type: 'scatter',
          mode: isTemporal ? 'lines+markers' : 'lines',
          name: 'Green (G)',
          line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8 },
        },
        {
          x: xAxis,
          y: bArr,
          type: 'scatter',
          mode: isTemporal ? 'lines+markers' : 'lines',
          name: 'Blue (B)',
          line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.8 },
        },
        {
          x: xAxis,
          y: yArr,
          type: 'scatter',
          mode: isTemporal ? 'lines+markers' : 'lines',
          name: 'Luminance (Y)',
          line: { color: SIGNAL_COLORS.originalMessage, width: 1.8, dash: 'dash' },
        },
      ];
    }

    return [
      {
        x: signalData.t,
        y: signalData.x,
        type: 'scatter',
        mode:
          inputSource === 'video' && extractionMode === 'temporal-roi'
            ? 'lines+markers'
            : 'lines',
        name:
          inputSource === 'math'
            ? 'Original Signal x(t)'
            : inputSource === 'audio'
              ? `Audio (${audioChannel})`
              : extractionMode === 'temporal-roi'
                ? `Video Temporal ROI (${videoComponent})`
                : `Video (${videoComponent})`,
        line: { color: SIGNAL_COLORS.originalMessage, width: 2.2 },
        hovertemplate: 't = %{x:.3f}<br>Amp = %{y:.3f} V<extra></extra>',
      },
    ];
  }, [
    inputSource,
    extractionMode,
    videoComponent,
    videoScan,
    videoTemporal,
    signalData,
    audioChannel,
  ]);

  const timeLayout = useMemo<Partial<Layout>>(() => {
    if (inputSource === 'audio') {
      return {
        title: {
          text: `Audio Interval Waveform (${audioChannel.toUpperCase()} · [${audioInterval.actualStartSec.toFixed(2)}, ${audioInterval.actualEndSec.toFixed(2)}] s)`,
        },
        xaxis: { title: { text: 'Time t (s)' } },
        yaxis: { title: { text: 'Normalized Amplitude' } },
      };
    }
    if (inputSource === 'video') {
      if (extractionMode === 'temporal-roi') {
        return {
          title: {
            text: `Video Temporal ROI Signal — Pixel/Box (${roiX}, ${roiY}) Across ${videoFrames.length} Frames`,
          },
          xaxis: { title: { text: 'Video Time t (s)' } },
          yaxis: { title: { text: 'Normalized Intensity' } },
        };
      }
      return {
        title: {
          text: `Video Scanline Waveform — Frame #${activeFrame.index + 1}, ${extractionMode === 'horizontal' ? `Row y=${scanPosition}` : `Col x=${scanPosition}`}`,
        },
        xaxis: { title: { text: 'Normalized Spatial Scan Coordinate u ∈ [0, 1]' } },
        yaxis: { title: { text: 'Normalized Intensity (0–1)' } },
      };
    }
    return {
      title: {
        text: `Time-Domain Waveform — ${
          SIGNAL_OPTIONS.find((s) => s.id === params.signalType)?.label
        }`,
      },
      xaxis: { title: { text: 'Time t (s)' } },
      yaxis: { title: { text: 'Amplitude x(t) (V)' } },
    };
  }, [
    inputSource,
    audioChannel,
    audioInterval,
    extractionMode,
    roiX,
    roiY,
    videoFrames.length,
    activeFrame.index,
    scanPosition,
    params.signalType,
  ]);

  const freqUnitLabel =
    inputSource === 'video' && extractionMode !== 'temporal-roi'
      ? 'Spatial Freq (cycles/scan)'
      : 'Frequency f (Hz)';

  // Fourier Magnitude & Phase Plots
  const fourierMagTraces = useMemo<Data[]>(
    () => [
      {
        x: fourierData.f,
        y: fourierData.magnitude,
        type: 'scatter',
        mode: 'lines',
        name: '|X(f)|',
        line: { color: SIGNAL_COLORS.originalMessage, width: 2.2 },
        fill: 'tozeroy',
        fillcolor: SIGNAL_FILLS.originalMessage,
        hovertemplate: 'f = %{x:.2f}<br>|X(f)| = %{y:.4f}<extra></extra>',
      },
    ],
    [fourierData]
  );

  const fourierMagLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Frequency-Domain Magnitude Spectrum |X(f)|' },
      xaxis: {
        title: { text: freqUnitLabel },
        range: [-activeMaxFreq, activeMaxFreq],
      },
      yaxis: { title: { text: 'Magnitude |X(f)|' } },
    }),
    [activeMaxFreq, freqUnitLabel]
  );

  const fourierPhaseTraces = useMemo<Data[]>(
    () => [
      {
        x: fourierData.f,
        y: fourierData.phaseDeg,
        type: 'scatter',
        mode: 'lines',
        name: '∠X(f)',
        line: { color: SIGNAL_COLORS.localOscillator, width: 2 },
        hovertemplate: 'f = %{x:.2f}<br>∠X(f) = %{y:.1f}°<extra></extra>',
      },
    ],
    [fourierData]
  );

  const fourierPhaseLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Frequency-Domain Phase Spectrum ∠X(f)' },
      xaxis: {
        title: { text: freqUnitLabel },
        range: [-activeMaxFreq, activeMaxFreq],
      },
      yaxis: { title: { text: 'Phase (degrees)' }, range: [-190, 190] },
    }),
    [activeMaxFreq, freqUnitLabel]
  );

  const fourierRealImagTraces = useMemo<Data[]>(
    () => [
      {
        x: fourierData.f,
        y: fourierData.real,
        type: 'scatter',
        mode: 'lines',
        name: 'Re{X(f)}',
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.1 },
        hovertemplate: 'f = %{x:.2f} Hz<br>Re = %{y:.4f} V·s<extra></extra>',
      },
      {
        x: fourierData.f,
        y: fourierData.imag,
        type: 'scatter',
        mode: 'lines',
        name: 'Im{X(f)}',
        line: { color: SIGNAL_COLORS.noise, width: 2.1, dash: 'dash' },
        hovertemplate: 'f = %{x:.2f} Hz<br>Im = %{y:.4f} V·s<extra></extra>',
      },
    ],
    [fourierData]
  );

  const fourierRealImagLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Fourier Transform Real & Imaginary Components' },
      xaxis: {
        title: { text: freqUnitLabel },
        range: [-activeMaxFreq, activeMaxFreq],
      },
      yaxis: { title: { text: 'Amplitude Density' } },
    }),
    [activeMaxFreq, freqUnitLabel]
  );

  // Hilbert Transform Plot: x(t) (Purple) and x_hat(t) (Teal) on same time axis
  const hilbertPairTraces = useMemo<Data[]>(
    () => [
      {
        x: hilbertData.t,
        y: hilbertData.x,
        type: 'scatter',
        mode: 'lines',
        name: 'Original x(t)',
        line: { color: SIGNAL_COLORS.originalMessage, width: 2.2 },
        hovertemplate: 't = %{x:.3f} s<br>x(t) = %{y:.3f} V<extra></extra>',
      },
      {
        x: hilbertData.t,
        y: hilbertData.hilbert,
        type: 'scatter',
        mode: 'lines',
        name: 'Hilbert Transform x̂(t) = H{x(t)}',
        line: { color: SIGNAL_COLORS.localOscillator, width: 2.2, dash: 'dash' },
        hovertemplate: 't = %{x:.3f} s<br>x̂(t) = %{y:.3f} V<extra></extra>',
      },
    ],
    [hilbertData]
  );

  const hilbertPairLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Original Signal x(t) and Hilbert Transform x̂(t) on Same Time Axis' },
      xaxis: { title: { text: 'Time t (s)' } },
      yaxis: { title: { text: 'Amplitude (V)' } },
    }),
    []
  );

  const analyticTraces = useMemo<Data[]>(
    () => [
      {
        x: hilbertData.t,
        y: hilbertData.analyticReal,
        type: 'scatter',
        mode: 'lines',
        name: 'Re{z(t)} = x(t)',
        line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
      },
      {
        x: hilbertData.t,
        y: hilbertData.analyticImag,
        type: 'scatter',
        mode: 'lines',
        name: 'Im{z(t)} = H{x(t)}',
        line: { color: SIGNAL_COLORS.localOscillator, width: 1.8, dash: 'dot' },
      },
      {
        x: hilbertData.t,
        y: hilbertData.instantaneousAmplitude,
        type: 'scatter',
        mode: 'lines',
        name: 'Instantaneous Envelope |z(t)|',
        line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.3 },
      },
    ],
    [hilbertData]
  );

  const analyticLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Analytic Signal z(t) = x(t) + jH{x(t)} & Instantaneous Envelope |z(t)|' },
      xaxis: { title: { text: 'Time t (s)' } },
      yaxis: { title: { text: 'Amplitude (V)' } },
    }),
    []
  );

  const instPhaseTraces = useMemo<Data[]>(
    () => [
      {
        x: hilbertData.t,
        y: hilbertData.instantaneousPhaseDeg,
        type: 'scatter',
        mode: 'lines',
        name: 'θ(t) = arg(z(t))',
        line: { color: SIGNAL_COLORS.channelOutput, width: 2.1 },
      },
    ],
    [hilbertData]
  );

  const instPhaseLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Instantaneous Phase θ(t) (Unwrapped)' },
      xaxis: { title: { text: 'Time t (s)' } },
      yaxis: { title: { text: 'Phase θ(t) (deg)' } },
    }),
    []
  );

  const instFreqTraces = useMemo<Data[]>(
    () => [
      {
        x: hilbertData.t,
        y: hilbertData.instantaneousFreqHz,
        type: 'scatter',
        mode: 'lines',
        name: 'f_i(t) = (1/2π) dθ/dt',
        line: { color: SIGNAL_COLORS.ifSignal, width: 2.1 },
      },
    ],
    [hilbertData]
  );

  const instFreqLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Instantaneous Frequency f_i(t)' },
      xaxis: { title: { text: 'Time t (s)' } },
      yaxis: { title: { text: 'Frequency (Hz)' } },
    }),
    []
  );

  const guidedExperiments: GuidedExperiment[] = [
    {
      id: 'exp-freq-shift',
      title: '1. Sinusoidal Frequency & Its Fourier Transform',
      objective:
        'Observe how changing the frequency f₀ of a continuous-time cosine signal shifts its spectral peaks in |X(f)|.',
      instructions:
        'Load this experiment (f = 4 Hz), view |X(f)|, then increase the Frequency slider to 8 Hz and 12 Hz.',
      expectedObservation:
        'Symmetric spectral peaks appear at −f₀ and +f₀ and move outward symmetrically as f₀ increases, while peak height stays A·T/2.',
      explanation:
        'By the Fourier frequency-scaling relation, cos(2πf₀t) ↔ ½[δ(f − f₀) + δ(f + f₀)]. Over a finite observation duration T, each Dirac impulse takes the shape of a sinc lobe centered at ±f₀.',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_CT_PARAMS,
          signalType: 'cosine',
          amplitude: 2.0,
          frequencyHz: 4.0,
          phaseDeg: 0,
          timeShiftSec: 0,
          dcOffset: 0,
          durationSec: 2.0,
          maxFreqHz: 16,
        });
        setActiveView('fourier');
        setFourierMode('transform');
        setFourierSubTab('mag-phase');
      },
    },
    {
      id: 'exp-fourier-series',
      title: '2. Fourier Series Harmonics & Gibbs Phenomenon',
      objective:
        'Explore trigonometric and complex exponential Fourier Series reconstruction and observe Gibbs overshoot on discontinuous periodic signals.',
      instructions:
        'Open Fourier Series mode, compare Square Wave vs. Triangular Wave, and vary Harmonics N from 3 to 45.',
      expectedObservation:
        'Square wave exhibits ~9% overshoot near jumps regardless of N (Gibbs phenomenon), whereas Triangular wave converges smoothly as 1/n².',
      explanation:
        'Periodic signals decompose into discrete harmonic lines at n·f₀. Discontinuous jumps produce 1/n harmonic decay and Wilbraham–Gibbs ringing.',
      apply: () => {
        setActiveView('fourier');
        setFourierMode('series');
      },
    },
    {
      id: 'exp-exponential',
      title: '3. Fourier Transform of Exponential Signals',
      objective:
        'Investigate the continuous-time magnitude, phase, real, and imaginary parts of a causal decaying exponential x(t) = A e^(−at) u(t).',
      instructions:
        'Load this experiment (a = −3 s⁻¹), inspect |X(f)| and ∠X(f), then vary the Exponential Rate toward −1 s⁻¹ and −6 s⁻¹.',
      expectedObservation:
        '|X(f)| forms a smooth low-pass Lorentzian curve peaking at f = 0 Hz with height A/a, while ∠X(f) follows −arctan(2πf/a).',
      explanation:
        'Faster decay in time (larger |a|) spreads energy across a wider band of frequencies. Real/Imaginary view confirms X(f) = A/(a + j2πf).',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_CT_PARAMS,
          signalType: 'exponential',
          amplitude: 3.0,
          expRate: -3.0,
          causalExponential: true,
          timeShiftSec: 0,
          dcOffset: 0,
          durationSec: 3.0,
          maxFreqHz: 6,
        });
        setActiveView('fourier');
        setFourierMode('transform');
        setFourierSubTab('mag-phase');
      },
    },
    {
      id: 'exp-hilbert-phase',
      title: '4. Phase Relationship in the Hilbert Transform',
      objective:
        'Observe the exact −90° quadrature phase shift between a cosine signal x(t) and its Hilbert transform x̂(t).',
      instructions:
        'Load this experiment and inspect x(t) (purple) alongside H{x(t)} (dashed teal) on the same time axis and in the analytic spectrum.',
      expectedObservation:
        'For x(t) = A cos(2πft), x̂(t) equals A sin(2πft), and |Z(f)| suppresses negative frequencies while doubling positive frequencies.',
      explanation:
        'The Hilbert Transform multiplies positive frequencies by −j (−90°) and negative frequencies by +j (+90°), yielding the one-sided analytic signal z(t) = x(t) + jH{x(t)}.',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_CT_PARAMS,
          signalType: 'cosine',
          amplitude: 2.0,
          frequencyHz: 3.0,
          phaseDeg: 0,
          timeShiftSec: 0,
          dcOffset: 0,
          durationSec: 1.5,
        });
        setActiveView('hilbert');
        setHilbertSubTab('pair-analytic');
      },
    },
    {
      id: 'exp-analytic-inst',
      title: '5. Analytic Signal, Instantaneous Amplitude & Phase',
      objective:
        'Generate z(t) = x(t) + jH{x(t)} and examine its instantaneous envelope |z(t)|, phase θ(t), and frequency f_i(t).',
      instructions:
        'Load this experiment (4 Hz + 5.5 Hz composite beating signal) and inspect Envelope |z(t)|, θ(t), and f_i(t).',
      expectedObservation:
        'The green envelope |z(t)| smoothly traces the outer boundary of the beating waveform while f_i(t) tracks the effective frequency.',
      explanation:
        'For a real bandpass signal, the analytic signal z(t) isolates the true time-varying envelope |z(t)| = √(x² + x̂²) and instantaneous phase θ(t) = arg(z(t)).',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_CT_PARAMS,
          signalType: 'composite',
          dcOffset: 0,
          durationSec: 2.0,
          maxFreqHz: 12,
          comp1: {
            enabled: true,
            type: 'cosine',
            amplitude: 1.5,
            frequencyHz: 4.0,
            phaseDeg: 0,
            timeShiftSec: 0,
            expRate: -2,
          },
          comp2: {
            enabled: true,
            type: 'cosine',
            amplitude: 1.5,
            frequencyHz: 5.5,
            phaseDeg: 0,
            timeShiftSec: 0,
            expRate: -2,
          },
          comp3: {
            enabled: false,
            type: 'cosine',
            amplitude: 0,
            frequencyHz: 1,
            phaseDeg: 0,
            timeShiftSec: 0,
            expRate: -2,
          },
        });
        setActiveView('hilbert');
        setHilbertSubTab('instantaneous');
      },
    },
    {
      id: 'exp-custom-expr',
      title: '6. User-Defined Expression & Sampling Resolution',
      objective:
        'Evaluate custom algebraic combinations of signals and inspect CTFT frequency resolution Δf = 1/T alongside sampling rate fs.',
      instructions:
        'Load this experiment, modify the custom expression or adjust Sampling Frequency (fs) and Signal Duration (T), and inspect |X(f)|.',
      expectedObservation:
        'Spectral peaks appear at the exact constituent frequencies of your expression while increasing T narrows mainlobes (smaller Δf = 1/T).',
      explanation:
        'Continuous-time numerical integration X(f) ≈ Δt Σ x[n]e^(−j2πfnΔt) agrees with analytical transforms whenever fs satisfies Nyquist (> 2 fmax).',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_CT_PARAMS,
          signalType: 'expression',
          expressionText: '2 * cos(2 * pi * 4 * t) + sin(2 * pi * 9 * t)',
          samplingRateHz: 500,
          durationSec: 2.0,
          maxFreqHz: 15,
        });
        setActiveView('fourier');
        setFourierMode('transform');
        setFourierSubTab('mag-phase');
      },
    },
  ];

  const renderComponentEditor = (
    compKey: 'comp1' | 'comp2' | 'comp3',
    label: string,
    comp: CTCompositeComponent,
    allowDisable: boolean
  ) => (
    <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-800">{label}</span>
        <div className="flex items-center gap-2">
          <select
            value={comp.type}
            disabled={!comp.enabled}
            onChange={(e) =>
              updateComponent(compKey, { type: e.target.value as CTComponentType })
            }
            className="rounded border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-800 disabled:opacity-50"
          >
            {COMPONENT_TYPE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
          {allowDisable && (
            <label className="flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={comp.enabled}
                onChange={(e) => updateComponent(compKey, { enabled: e.target.checked })}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>On</span>
            </label>
          )}
        </div>
      </div>

      {comp.enabled && (
        <div className="space-y-3 pt-1">
          <ControlSlider
            label="Amplitude"
            value={comp.amplitude}
            min={0.1}
            max={5.0}
            step={0.1}
            unit="V"
            decimals={1}
            onChange={(v) => updateComponent(compKey, { amplitude: v })}
          />
          {comp.type !== 'exponential' && comp.type !== 'step' && (
            <>
              <ControlSlider
                label="Frequency"
                value={comp.frequencyHz}
                min={0.5}
                max={20}
                step={0.5}
                unit="Hz"
                decimals={1}
                onChange={(v) => updateComponent(compKey, { frequencyHz: v })}
              />
              <ControlSlider
                label="Phase"
                value={comp.phaseDeg}
                min={-180}
                max={180}
                step={15}
                unit="deg"
                decimals={0}
                onChange={(v) => updateComponent(compKey, { phaseDeg: v })}
              />
            </>
          )}
          {comp.type === 'exponential' && (
            <ControlSlider
              label="Rate a"
              value={comp.expRate}
              min={-8}
              max={4}
              step={0.5}
              unit="1/s"
              decimals={1}
              onChange={(v) => updateComponent(compKey, { expRate: v })}
            />
          )}
        </div>
      )}
    </div>
  );

  // Reusable Signal Input Source Controls (strictly signal generation only, no TX/Channel/RX)
  const renderSignalSourcePanel = () => (
    <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
      <div className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Signal Input Source
        </div>
        <InputSourceSelector value={inputSource} onChange={switchInputSource} compact />
      </div>

      {inputSource === 'math' && (
        <>
          <div className="space-y-2 border-t border-slate-100 pt-4">
            <label
              htmlFor="ct-signal-select"
              className="text-xs font-semibold uppercase tracking-wider text-slate-500 block"
            >
              Continuous-Time Signal Type
            </label>
            <select
              id="ct-signal-select"
              value={params.signalType}
              onChange={(e) => updateParam('signalType', e.target.value as CTSignalType)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {SIGNAL_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {params.signalType === 'expression' && (
            <div className="space-y-2 rounded-md border border-blue-200 bg-blue-50/40 p-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-blue-950">
                  Mathematical Expression x(t)
                </label>
                <span className="font-mono text-[10px] text-slate-500">
                  t, A, f, phi, pi, sin, cos, sinc, exp
                </span>
              </div>
              <input
                type="text"
                value={params.expressionText ?? ''}
                onChange={(e) => updateParam('expressionText', e.target.value)}
                placeholder="e.g. A * cos(2 * pi * f * t + phi) + 0.5 * sin(2 * pi * 9 * t)"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              {exprValidation.error && (
                <div className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">
                  Syntax error: {exprValidation.error}
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: 'Two-Tone', expr: '2 * cos(2 * pi * 4 * t) + sin(2 * pi * 7 * t)' },
                  { label: 'AM Envelope', expr: 'A * (1 + 0.6 * cos(2 * pi * 1.5 * t)) * cos(2 * pi * f * t)' },
                  { label: 'Damped Sine', expr: 'A * exp(-2.5 * abs(t)) * sin(2 * pi * f * t)' },
                  { label: 'Sinc Pulse', expr: 'A * sinc(4 * t)' },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => updateParam('expressionText', preset.expr)}
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Active Mathematical Equation
            </div>
            <div className="mt-1.5 font-mono text-xs font-semibold text-slate-900 break-words leading-relaxed">
              {signalData.equationText}
            </div>
          </div>
        </>
      )}

      {inputSource === 'audio' && (
        <div className="space-y-3">
          <AudioSourceControls
            audioData={audioData}
            audioChannel={audioChannel}
            onChannelChange={setAudioChannel}
            audioStartSec={audioStartSec}
            onStartSecChange={setAudioStartSec}
            audioIntervalSec={audioIntervalSec}
            onIntervalSecChange={setAudioIntervalSec}
            maxIntervalSec={1.0}
            onUploadFile={handleAudioUpload}
            onLoadSample={handleLoadSampleAudio}
            audioError={audioError}
            origPlayUrl={audioPlayUrl}
            preserveStereo={preserveStereo}
            onPreserveStereoChange={setPreserveStereo}
          />
          <ControlSlider
            label="Analyzer Sampling Frequency (fs)"
            value={audioAnalyzeFs}
            min={400}
            max={Math.max(8000, audioData.sampleRate)}
            step={100}
            unit="Hz"
            decimals={0}
            helperText={`Ts = ${(1000 / Math.max(400, audioAnalyzeFs)).toFixed(2)} ms · fN = ${(audioAnalyzeFs / 2).toFixed(0)} Hz`}
            onChange={setAudioAnalyzeFs}
          />
          <ControlSlider
            label="Plot Frequency Span (±F_plot)"
            value={audioMaxFreqHz}
            min={200}
            max={6000}
            step={100}
            unit="Hz"
            decimals={0}
            helperText="Display axis span only (distinct from signal fmax)"
            onChange={setAudioMaxFreqHz}
          />
        </div>
      )}

      {inputSource === 'video' && (
        <div className="space-y-3">
          <VideoSourceControls
            videoMeta={videoMeta}
            frames={videoFrames}
            selectedFrameIdx={selectedFrameIdx}
            onFrameIdxChange={setSelectedFrameIdx}
            extractionMode={extractionMode}
            onExtractionModeChange={setExtractionMode}
            scanPosition={scanPosition}
            onScanPositionChange={setScanPosition}
            roiX={roiX}
            onRoiXChange={setRoiX}
            roiY={roiY}
            onRoiYChange={setRoiY}
            roiRadius={roiRadius}
            onRoiRadiusChange={setRoiRadius}
            videoComponent={videoComponent}
            onVideoComponentChange={setVideoComponent}
            onUploadFile={handleVideoUpload}
            onLoadSample={handleLoadSampleVideo}
            videoProgress={videoProgress}
            videoError={videoError}
            targetVideoFps={targetVideoFps}
            onTargetVideoFpsChange={setTargetVideoFps}
          />

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={videoRemoveDc}
              onChange={(e) => setVideoRemoveDc(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Subtract DC Mean (highlights AC harmonics)</span>
          </label>

          <ControlSlider
            label="Analyzer Sampling Frequency (fs)"
            value={videoAnalyzeFs}
            min={4}
            max={200}
            step={2}
            unit="Hz"
            decimals={0}
            helperText={`Nyquist fN = ${(videoAnalyzeFs / 2).toFixed(1)} · fmax = ${detectedBandwidth.fmaxHz.toFixed(1)}`}
            onChange={setVideoAnalyzeFs}
          />

          {extractionMode === 'temporal-roi' ? (
            <ControlSlider
              label="Temporal Plot Span (±F_plot)"
              value={videoTemporalMaxFreqHz}
              min={2}
              max={25}
              step={1}
              unit="Hz"
              decimals={0}
              onChange={setVideoTemporalMaxFreqHz}
            />
          ) : (
            <ControlSlider
              label="Spatial Plot Span (±F_plot)"
              value={videoMaxFreqCycles}
              min={6}
              max={50}
              step={2}
              unit="cyc/scan"
              decimals={0}
              onChange={setVideoMaxFreqCycles}
            />
          )}
        </div>
      )}

      {inputSource === 'math' && params.signalType !== 'composite' ? (
        <div className="space-y-4 border-t border-slate-100 pt-4">
          <ControlSlider
            label="Amplitude (A)"
            value={params.amplitude}
            min={0.2}
            max={5.0}
            step={0.1}
            unit="V"
            decimals={2}
            onChange={(v) => updateParam('amplitude', v)}
          />

          {hasFrequency && (
            <ControlSlider
              label="Phase Shift (φ)"
              value={params.phaseDeg}
              min={-180}
              max={180}
              step={15}
              unit="deg"
              decimals={0}
              onChange={(v) => updateParam('phaseDeg', v)}
            />
          )}

          {params.signalType === 'exponential' && (
            <div className="space-y-3">
              <ControlSlider
                label="Growth / Decay Rate (a)"
                value={params.expRate}
                min={-8.0}
                max={4.0}
                step={0.25}
                unit="1/s"
                decimals={2}
                helperText={
                  params.expRate < 0
                    ? 'Decaying (a < 0)'
                    : params.expRate > 0
                      ? 'Growing (a > 0)'
                      : 'Constant'
                }
                onChange={(v) => updateParam('expRate', v)}
              />
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={params.causalExponential}
                  onChange={(e) => updateParam('causalExponential', e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Causal u(t − t₀) (unchecked = two-sided e^(−|a||t − t₀|))</span>
              </label>
            </div>
          )}

          {params.signalType === 'impulse' && (
            <ControlSlider
              label="Numerical Pulse Width (ε)"
              value={params.impulseWidthSec}
              min={0.01}
              max={0.08}
              step={0.005}
              unit="s"
              decimals={3}
              helperText="Unit-area approximation"
              onChange={(v) => updateParam('impulseWidthSec', v)}
            />
          )}

          {params.signalType === 'rect' && (
            <ControlSlider
              label="Pulse Duration (τ)"
              value={params.pulseWidthSec}
              min={0.05}
              max={1.0}
              step={0.05}
              unit="s"
              decimals={2}
              helperText={`Zeros at ±${(1 / Math.max(0.05, params.pulseWidthSec)).toFixed(1)} Hz`}
              onChange={(v) => updateParam('pulseWidthSec', v)}
            />
          )}

          <ControlSlider
            label="Time Shift (t₀)"
            value={params.timeShiftSec}
            min={-1.0}
            max={1.0}
            step={0.05}
            unit="s"
            decimals={2}
            helperText="x(t − t₀)"
            onChange={(v) => updateParam('timeShiftSec', v)}
          />

          <ControlSlider
            label="DC Offset (C)"
            value={params.dcOffset}
            min={-3.0}
            max={3.0}
            step={0.1}
            unit="V"
            decimals={2}
            onChange={(v) => updateParam('dcOffset', v)}
          />
        </div>
      ) : inputSource === 'math' ? (
        <div className="space-y-3 border-t border-slate-100 pt-4">
          {renderComponentEditor('comp1', 'Component 1 · x₁(t)', params.comp1, false)}
          {renderComponentEditor('comp2', 'Component 2 · x₂(t)', params.comp2, true)}
          {renderComponentEditor('comp3', 'Component 3 · x₃(t)', params.comp3, true)}
          <ControlSlider
            label="DC Offset (C)"
            value={params.dcOffset}
            min={-3.0}
            max={3.0}
            step={0.1}
            unit="V"
            decimals={2}
            onChange={(v) => updateParam('dcOffset', v)}
          />
        </div>
      ) : null}

      {inputSource === 'math' && (
        <div className="space-y-4 border-t border-slate-100 pt-4">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Time, Sampling &amp; Frequency Span
          </span>
          {hasFrequency && (
            <ControlSlider
              label="Message Frequency (fm)"
              value={params.frequencyHz}
              min={0.5}
              max={40}
              step={0.5}
              unit="Hz"
              decimals={1}
              helperText={`Auto fmax = ${detectedBandwidth.fmaxHz.toFixed(1)} Hz · Nyquist = ${(2 * detectedBandwidth.fmaxHz).toFixed(1)} Hz`}
              onChange={(v) => updateParam('frequencyHz', v)}
            />
          )}
          <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] font-mono text-slate-700">
            <div>
              Signal Bandwidth (fmax): <strong>{detectedBandwidth.fmaxHz.toFixed(2)} Hz</strong>
            </div>
            <div className="text-[10px] font-sans text-slate-500 mt-0.5">
              {detectedBandwidth.sourceLabel}
            </div>
          </div>
          <ControlSlider
            label="Sampling Frequency (fs)"
            value={params.samplingRateHz ?? 500}
            min={4}
            max={1000}
            step={1}
            unit="Hz"
            decimals={0}
            helperText={`Ts = ${(1000 / Math.max(4, params.samplingRateHz ?? 500)).toFixed(2)} ms · fN = ${((params.samplingRateHz ?? 500) / 2).toFixed(1)} Hz`}
            onChange={(v) => updateParam('samplingRateHz', v)}
          />
          <ControlSlider
            label="Signal Duration (T)"
            value={params.durationSec}
            min={0.5}
            max={6.0}
            step={0.5}
            unit="s"
            decimals={1}
            helperText={`[−${(params.durationSec / 2).toFixed(1)}, +${(
              params.durationSec / 2
            ).toFixed(1)}] s · Δf = ${(1 / Math.max(0.2, params.durationSec)).toFixed(2)} Hz`}
            onChange={(v) => updateParam('durationSec', v)}
          />
          <ControlSlider
            label="Plot Frequency Span (±F_plot)"
            value={params.maxFreqHz}
            min={4}
            max={60}
            step={2}
            unit="Hz"
            decimals={0}
            helperText="Axis display range only — distinct from message fm/fmax"
            onChange={(v) => updateParam('maxFreqHz', v)}
          />
        </div>
      )}
    </aside>
  );

  // Render Audio/Video preview card when applicable in Mathematical Analysis views
  const renderMediaPreviewBanner = () => (
    <>
      {inputSource === 'audio' && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900">
              Audio Input Waveform (Full Duration · Selected Interval Highlighted)
            </span>
            <span className="font-mono text-slate-500">
              Selected: [{audioInterval.actualStartSec.toFixed(2)},{' '}
              {audioInterval.actualEndSec.toFixed(2)}] s ({audioInterval.rawSamples.length} samples)
            </span>
          </div>
          <PlotlyChart
            data={[
              {
                x: audioOverview.t,
                y: audioOverview.left,
                type: 'scatter',
                mode: 'lines',
                name: 'Left (Ch 1)',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.1 },
                opacity: audioChannel === 'left' ? 1 : 0.35,
              },
              ...(audioData.channels > 1
                ? [
                    {
                      x: audioOverview.t,
                      y: audioOverview.right,
                      type: 'scatter' as const,
                      mode: 'lines' as const,
                      name: 'Right (Ch 2)',
                      line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.1 },
                      opacity: audioChannel === 'right' ? 1 : 0.35,
                    },
                  ]
                : []),
              {
                x: audioOverview.t,
                y: audioOverview.mono,
                type: 'scatter',
                mode: 'lines',
                name: 'Mono (L+R)/2',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.2, dash: 'dot' as const },
                opacity: audioChannel === 'mono' ? 0.95 : 0.25,
              },
            ]}
            layout={{
              xaxis: { title: { text: 'Audio Time t (s)' } },
              yaxis: { title: { text: 'Amplitude' } },
              shapes: [
                {
                  type: 'rect',
                  x0: audioInterval.actualStartSec,
                  x1: audioInterval.actualEndSec,
                  y0: -1.05,
                  y1: 1.05,
                  fillcolor: 'rgba(124, 58, 237, 0.12)',
                  line: { color: SIGNAL_COLORS.originalMessage, width: 1 },
                },
              ],
            }}
            height={180}
          />
        </div>
      )}

      {inputSource === 'video' && activeFrame && (
        <VideoTransmissionStageCard
          title="Extracted Video Frame, HTML5 Playback & 1D Signal Source"
          subtitle={
            extractionMode === 'temporal-roi'
              ? `Tracks ROI (${roiX}, ${roiY}) r=${roiRadius} px across ${videoFrames.length} frames (${videoComponent.toUpperCase()}) · Range [${signalData.peakMin.toFixed(3)}, ${signalData.peakMax.toFixed(3)}]`
              : `Slices 2D RGBA frame (${activeFrame.width}×${activeFrame.height} px) along ${extractionMode === 'horizontal' ? `row y=${scanPosition}` : `column x=${scanPosition}`} (${videoScan.sampleCount} samples, ${videoComponent.toUpperCase()}).`
          }
          videoObjectUrl={videoObjectUrl}
          activeFrame={activeFrame}
          framesLength={videoFrames.length}
          selectedFrameIdx={selectedFrameIdx}
          onFrameIdxChange={setSelectedFrameIdx}
          isSteppingFrames={isSteppingFrames}
          onToggleStepping={() => setIsSteppingFrames((v) => !v)}
          extractionMode={extractionMode}
          scanPosition={scanPosition}
          roiX={roiX}
          roiY={roiY}
          roiRadius={roiRadius}
          videoComponent={videoComponent}
        />
      )}
    </>
  );

  return (
    <div className="space-y-6">
      {/* Header & Pure Signal Analysis Navigation */}
      <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Signal &amp; Transform Library
            </h1>
            <p className="mt-0.5 text-xs text-slate-600">
              End-to-End Communication Systems Simulator — Pure signal generation, Fourier Series
              analysis &amp; reconstruction, Continuous-Time Fourier Transform (CTFT), and Hilbert
              Transform for mathematical, audio, and video inputs.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setIsSteppingFrames(false);
              setInputSource('math');
              setParams(DEFAULT_CT_PARAMS);
              setActiveView('signal-spectrum');
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Library
          </button>
        </div>

        <div className="border-t border-slate-100 pt-3 space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Signal Generation &amp; Mathematical Transforms
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setGenerationNonce((n) => n + 1);
                setActiveView('signal-spectrum');
              }}
              className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                activeView === 'signal-spectrum'
                  ? 'border-purple-700 bg-purple-700 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              1. Signal &amp; Spectrum
            </button>

            <button
              type="button"
              onClick={() => {
                setGenerationNonce((n) => n + 1);
                setActiveView('fourier');
              }}
              className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                activeView === 'fourier'
                  ? 'border-cyan-700 bg-cyan-700 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Waves className="h-3.5 w-3.5" />
              2. Fourier Analysis (CTFT &amp; Series)
            </button>

            <button
              type="button"
              onClick={() => {
                setGenerationNonce((n) => n + 1);
                setActiveView('hilbert');
              }}
              className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                activeView === 'hilbert'
                  ? 'border-teal-700 bg-teal-700 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              3. Hilbert Transform
            </button>
          </div>
        </div>
      </div>

      {/* ==================================================================
          SECTION 1: SIGNAL & SPECTRUM (Pure Signal Generation & Analysis)
         ================================================================== */}
      {activeView === 'signal-spectrum' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {renderSignalSourcePanel()}
          <div className="space-y-5 lg:col-span-8">
            {renderMediaPreviewBanner()}

            {/* Readout Summary */}
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-4 lg:grid-cols-7">
              <div className="rounded bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">Signal Duration</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {signalDurationDisplay.toFixed(3)} s
                </div>
              </div>
              <div className="rounded bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">Sampling (fs)</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {activeSamplingRateHz.toFixed(0)} Hz
                </div>
              </div>
              <div className="rounded bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">Resolution (Δf)</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {freqResDisplayHz.toFixed(2)} Hz
                </div>
              </div>
              <div className="rounded bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">99% Bandwidth</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {(fourierData.bandwidthHz ?? activeMaxFreq).toFixed(2)} Hz
                </div>
              </div>
              <div className="rounded bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">Peak Max / Min</div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                  {signalData.peakMax.toFixed(2)} / {signalData.peakMin.toFixed(2)} V
                </div>
              </div>
              <div className="rounded bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">Mean Value</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {signalData.meanValue.toFixed(3)} V
                </div>
              </div>
              <div className="rounded bg-slate-50 p-2.5">
                <div className="text-[11px] text-slate-500">Energy ∫x²dt</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {signalData.energyEstimate.toFixed(3)} V²·s
                </div>
              </div>
            </div>

            <PlotlyChart data={timeTraces} layout={timeLayout} height={300} />

            {/* Aliasing & Nyquist Analyzer + Dedicated Stem Plot */}
            <NyquistAliasingPanel
              inputSource={inputSource}
              params={params}
              signalData={signalData}
              fs={analyzerSamplingRateHz}
              plotFreqSpanHz={activeMaxFreq}
              onApplyPreset={(patch, fsNew) => {
                setInputSource('math');
                setParams((prev) => ({
                  ...prev,
                  ...patch,
                  samplingRateHz: fsNew,
                }));
              }}
            />

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <PlotlyChart data={fourierMagTraces} layout={fourierMagLayout} height={270} />
              <PlotlyChart data={fourierPhaseTraces} layout={fourierPhaseLayout} height={270} />
            </div>

            {/* Dominant Frequency Components */}
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Dominant Frequency Components
                </h2>
                <span className="font-mono text-xs text-slate-500">
                  Window Duration: {signalDurationDisplay.toFixed(2)} s · Plot Span: ±{activeMaxFreq}
                </span>
              </div>
              {fourierData.dominantFrequencies.length > 0 ? (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {fourierData.dominantFrequencies.map((pk, idx) => (
                    <div
                      key={`${pk.frequencyHz}-${idx}`}
                      className="rounded border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs tabular-nums"
                    >
                      <div className="text-[11px] text-slate-500">Component {idx + 1}</div>
                      <div className="font-semibold text-purple-800">
                        {pk.frequencyHz.toFixed(2)} Hz · |X|={pk.magnitude.toFixed(3)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-600">
                  Broadband / DC-centered spectrum with continuous energy distribution.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================
          SECTION 2: FOURIER ANALYSIS (Fourier Transform + Fourier Series)
         ================================================================== */}
      {activeView === 'fourier' && (
        <div className="space-y-5">
          {/* Sub-mode switcher: A. Fourier Transform vs B. Fourier Series */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Fourier Analysis Mode:
              </span>
              <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setFourierMode('transform')}
                  className={`rounded px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                    fourierMode === 'transform'
                      ? 'bg-white text-cyan-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  A. Fourier Transform (CTFT)
                </button>
                <button
                  type="button"
                  onClick={() => setFourierMode('series')}
                  className={`rounded px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                    fourierMode === 'series'
                      ? 'bg-white text-cyan-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  B. Fourier Series (Periodic)
                </button>
              </div>
            </div>

            <div className="text-xs text-slate-600">
              {fourierMode === 'transform'
                ? 'Continuous spectrum X(f) for finite-energy & general continuous-time signals'
                : 'Discrete harmonic decomposition (a₀, aₙ, bₙ, Cₙ) for periodic signals'}
            </div>
          </div>

          {fourierMode === 'transform' ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {renderSignalSourcePanel()}
              <div className="space-y-4 lg:col-span-8">
                {renderMediaPreviewBanner()}

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5">
                  <div className="text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">
                      Continuous-Time Fourier Transform:{' '}
                    </span>
                    <span className="font-mono">X(f) = ∫ x(t) e^(−j2πft) dt</span>
                  </div>

                  <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                    <button
                      type="button"
                      onClick={() => setFourierSubTab('mag-phase')}
                      className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                        fourierSubTab === 'mag-phase'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Magnitude &amp; Phase
                    </button>
                    <button
                      type="button"
                      onClick={() => setFourierSubTab('real-imag')}
                      className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                        fourierSubTab === 'real-imag'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Real &amp; Imaginary
                    </button>
                  </div>
                </div>

                <PlotlyChart data={timeTraces} layout={timeLayout} height={240} />

                {fourierSubTab === 'mag-phase' ? (
                  <div className="space-y-4">
                    <PlotlyChart data={fourierMagTraces} layout={fourierMagLayout} height={280} />
                    <PlotlyChart
                      data={fourierPhaseTraces}
                      layout={fourierPhaseLayout}
                      height={240}
                    />
                  </div>
                ) : (
                  <PlotlyChart
                    data={fourierRealImagTraces}
                    layout={fourierRealImagLayout}
                    height={340}
                  />
                )}

                <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-slate-900">
                      Dominant Spectral Peaks, Resolution &amp; FFT ↔ CTFT Relationship
                    </h2>
                    <span className="font-mono text-xs text-slate-500">
                      fs = {activeSamplingRateHz.toFixed(1)} Hz · Δf = {freqResDisplayHz.toFixed(3)} Hz · BW ≈{' '}
                      {(fourierData.bandwidthHz ?? activeMaxFreq).toFixed(2)} Hz
                    </span>
                  </div>
                  {fourierData.fftCtftRelationNote && (
                    <div className="rounded border border-cyan-200 bg-cyan-50/60 px-3 py-2 text-xs text-cyan-950">
                      {fourierData.fftCtftRelationNote}
                    </div>
                  )}
                  <p className="text-xs leading-relaxed text-slate-700">
                    {fourierData.theoreticalSummary}
                  </p>
                  {fourierData.dominantFrequencies.length > 0 && (
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 pt-1">
                      {fourierData.dominantFrequencies.map((pk, idx) => (
                        <div
                          key={`${pk.frequencyHz}-${idx}`}
                          className="rounded border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs tabular-nums"
                        >
                          <div className="text-[11px] text-slate-500">Peak {idx + 1}</div>
                          <div className="font-semibold text-slate-900">
                            {pk.frequencyHz.toFixed(2)} Hz · {pk.magnitude.toFixed(3)} V·s
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {(inputSource === 'audio' || inputSource === 'video') && (
                  <MediaTransformStudio
                    mode="ctft"
                    mediaType={inputSource}
                    audioData={audioData}
                    audioChannel={audioChannel}
                    preserveStereo={preserveStereo}
                    videoMeta={videoMeta}
                    videoFrames={videoFrames}
                    videoComponent={videoComponent}
                    scanRow={scanPosition}
                  />
                )}

                <UnifiedTransformWorkflowPanel
                  inputSource={inputSource}
                  sourceLabel={signalData.equationText}
                  nyquistAnalysis={sharedNyquistAnalysis}
                  focusStage="fourier"
                />
              </div>
            </div>
          ) : (
            <FourierSeriesPanel
              activeInputSource={inputSource}
              onInputSourceChange={switchInputSource}
              audioData={audioData}
              audioChannel={audioChannel}
              onAudioChannelChange={setAudioChannel}
              audioStartSec={audioStartSec}
              onAudioStartSecChange={setAudioStartSec}
              videoFrames={videoFrames}
              selectedFrameIdx={selectedFrameIdx}
              onFrameIdxChange={setSelectedFrameIdx}
              videoComponent={videoComponent}
              onVideoComponentChange={setVideoComponent}
              scanPosition={scanPosition}
              onScanPositionChange={setScanPosition}
              extractionMode={extractionMode}
            />
          )}
        </div>
      )}

      {/* ==================================================================
          SECTION 3: HILBERT TRANSFORM (Pure Mathematical Analysis)
         ================================================================== */}
      {activeView === 'hilbert' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {renderSignalSourcePanel()}
          <div className="space-y-4 lg:col-span-8">
            {renderMediaPreviewBanner()}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5">
              <div className="text-xs text-slate-700">
                <span className="font-semibold text-slate-900">Hilbert &amp; Analytic Signal: </span>
                <span className="font-mono">z(t) = x(t) + jH&#123;x(t)&#125;</span>
              </div>

              <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setHilbertSubTab('pair-analytic')}
                  className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    hilbertSubTab === 'pair-analytic'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Hilbert Pair, Analytic z(t) &amp; Spectrum
                </button>
                <button
                  type="button"
                  onClick={() => setHilbertSubTab('instantaneous')}
                  className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    hilbertSubTab === 'instantaneous'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Instantaneous Amplitude, Phase &amp; Freq
                </button>
              </div>
            </div>

            {hilbertSubTab === 'pair-analytic' ? (
              <div className="space-y-4">
                <PlotlyChart data={hilbertPairTraces} layout={hilbertPairLayout} height={280} />
                <PlotlyChart data={analyticTraces} layout={analyticLayout} height={280} />
                <PlotlyChart
                  data={[
                    {
                      x: hilbertAnalyticSpectrum.f,
                      y: hilbertAnalyticSpectrum.xMag,
                      type: 'scatter',
                      mode: 'lines',
                      name: '|X(f)| Real Signal Spectrum',
                      line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
                    },
                    {
                      x: hilbertAnalyticSpectrum.f,
                      y: hilbertAnalyticSpectrum.zMag,
                      type: 'scatter',
                      mode: 'lines',
                      name: '|Z(f)| Analytic Signal Spectrum (2U(f)X(f))',
                      line: { color: SIGNAL_COLORS.localOscillator, width: 2.0, dash: 'dash' },
                    },
                  ]}
                  layout={{
                    title: {
                      text: 'Frequency Domain: Real Signal |X(f)| vs. One-Sided Analytic Spectrum |Z(f)|',
                    },
                    xaxis: { title: { text: freqUnitLabel }, range: [-activeMaxFreq, activeMaxFreq] },
                    yaxis: { title: { text: 'Magnitude' }, rangemode: 'tozero' },
                  }}
                  height={250}
                />
              </div>
            ) : (
              <div className="space-y-4">
                <PlotlyChart data={analyticTraces} layout={analyticLayout} height={260} />
                <PlotlyChart data={instPhaseTraces} layout={instPhaseLayout} height={235} />
                <PlotlyChart data={instFreqTraces} layout={instFreqLayout} height={235} />
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Hilbert Transform &amp; Analytic Signal Interpretation
                </h2>
                {hilbertData.measuredPhaseShiftDeg !== null && (
                  <span className="font-mono text-xs font-semibold text-teal-700 tabular-nums">
                    Measured Quadrature Shift: {hilbertData.measuredPhaseShiftDeg.toFixed(2)}°
                  </span>
                )}
              </div>
              <p className="text-xs leading-relaxed text-slate-700">
                {hilbertData.theoreticalRelationship}
              </p>
            </div>

            {(inputSource === 'audio' || inputSource === 'video') && (
              <MediaTransformStudio
                mode="hilbert"
                mediaType={inputSource}
                audioData={audioData}
                audioChannel={audioChannel}
                preserveStereo={preserveStereo}
                videoMeta={videoMeta}
                videoFrames={videoFrames}
                videoComponent={videoComponent}
                scanRow={scanPosition}
              />
            )}

            <UnifiedTransformWorkflowPanel
              inputSource={inputSource}
              sourceLabel={signalData.equationText}
              nyquistAnalysis={sharedNyquistAnalysis}
              focusStage="hilbert"
            />
          </div>
        </div>
      )}

      {/* ==================================================================
          EDUCATIONAL EXPERIMENTS, TEST REPORT, EQUATIONS & GUIDE
         ================================================================== */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Signal &amp; Transform Library Theory, Guided Experiments &amp; Verification
            </h2>
          </div>

          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setEduTab('experiments')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                eduTab === 'experiments'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Guided Experiments (6)
            </button>
            <button
              type="button"
              onClick={() => setEduTab('tests')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                eduTab === 'tests'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              Test Suite ({testSummary.total})
            </button>
            <button
              type="button"
              onClick={() => setEduTab('theory')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                eduTab === 'theory'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Equations &amp; Parameters
            </button>
            <button
              type="button"
              onClick={() => setEduTab('guide')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                eduTab === 'guide'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <HelpCircle className="h-3.5 w-3.5" />
              Library Guide
            </button>
          </div>
        </div>

        <div className="p-5">
          {eduTab === 'experiments' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {guidedExperiments.map((exp) => (
                <div
                  key={exp.id}
                  className="flex flex-col justify-between rounded-md border border-slate-200 bg-slate-50/70 p-4"
                >
                  <div className="space-y-2 text-xs leading-relaxed">
                    <h3 className="text-sm font-semibold text-slate-900">{exp.title}</h3>
                    <p className="text-slate-700">
                      <span className="font-semibold text-slate-900">Objective: </span>
                      {exp.objective}
                    </p>
                    <p className="text-slate-600">
                      <span className="font-semibold text-slate-900">Instructions: </span>
                      {exp.instructions}
                    </p>
                    <p className="text-slate-700">
                      <span className="font-semibold text-slate-900">Expected Observation: </span>
                      {exp.expectedObservation}
                    </p>
                    <p className="text-slate-600">
                      <span className="font-semibold text-slate-900">Explanation: </span>
                      {exp.explanation}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={exp.apply}
                    className="mt-4 w-full rounded-md border border-blue-600 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 transition-colors whitespace-nowrap"
                  >
                    Load Experiment
                  </button>
                </div>
              ))}
            </div>
          )}

          {eduTab === 'tests' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-slate-900">
                    Signal &amp; Transform Verification Test Report ({testSummary.total} Test Cases)
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 font-mono tabular-nums">
                    <span className="text-emerald-700 font-semibold">
                      PASS: {testSummary.passed}
                    </span>
                    <span className="text-rose-700 font-semibold">
                      FAIL: {testSummary.failed}
                    </span>
                    <span className="text-slate-600 font-semibold">
                      NOT TESTED: {testSummary.notTested}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={executeTestSuite}
                    className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Execute All {testSummary.total} Tests
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setTestReport(
                        createNotTestedCTReport().filter((r) =>
                          SIGNAL_TRANSFORM_TEST_IDS.has(r.id)
                        )
                      )
                    }
                    className="flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Clear (NOT TESTED)
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">ID</th>
                      <th className="px-3 py-2.5 font-semibold">Test Case Name</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Category</th>
                      <th className="px-3 py-2.5 font-semibold">Input Parameters</th>
                      <th className="px-3 py-2.5 font-semibold">Theoretical Result</th>
                      <th className="px-3 py-2.5 font-semibold">Measured Result</th>
                      <th className="px-3 py-2.5 font-semibold">Error / Deviation</th>
                      <th className="px-3 py-2.5 font-semibold">Acceptance Criteria</th>
                      <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {testReport.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/70 align-top">
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {row.id}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-900 min-w-[160px]">
                          {row.name}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                          {row.category}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700 min-w-[180px]">
                          {row.inputParams}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700 min-w-[180px]">
                          {row.theoretical}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-900 min-w-[190px]">
                          {row.measured}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 min-w-[150px]">
                          {row.errorDesc}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 min-w-[170px]">
                          {row.acceptanceCriteria}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {row.status === 'PASS' ? (
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              PASS
                            </span>
                          ) : row.status === 'FAIL' ? (
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-rose-700">
                              <XCircle className="h-3.5 w-3.5" />
                              FAIL
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-500">
                              <Clock className="h-3.5 w-3.5" />
                              NOT TESTED
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {eduTab === 'theory' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="space-y-3">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold text-slate-500">
                    Continuous-Time Fourier Transform (CTFT) &amp; Fourier Series
                  </div>
                  <div className="mt-1 font-mono text-xs font-semibold text-slate-900 space-y-1">
                    <div>X(f) = ∫ x(t) e^(−j2πft) dt</div>
                    <div>x(t) = a₀/2 + Σ [aₙ cos(nω₀t) + bₙ sin(nω₀t)] = Σ Cₙ e^(jnω₀t)</div>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Fourier Series represents periodic signals with discrete harmonic weights, while
                    CTFT provides a continuous spectral density across positive and negative frequencies.
                  </p>
                </div>

                <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold text-slate-500">
                    Hilbert Transform &amp; Analytic Signal
                  </div>
                  <div className="mt-1 font-mono text-xs font-semibold text-slate-900">
                    H&#123;x(t)&#125; = (1/π) P.V. ∫ x(τ)/(t − τ) dτ | z(t) = x(t) + jH&#123;x(t)&#125;
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold text-slate-500">
                    FFT ↔ CTFT Numerical Approximation &amp; Periodic Extension
                  </div>
                  <div className="mt-1 font-mono text-xs font-semibold text-slate-900 space-y-1">
                    <div>X_CTFT(k Δf) ≈ Δt · FFT&#123;x[n]&#125;[k]   |   Δf = 1/T = fs/N</div>
                    <div>x_rec(t) = IFFT&#123;H(f) · X(f)&#125;</div>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Discrete FFT bins sample the CTFT every Δf = 1/T Hz over [−fs/2, +fs/2]. For
                    uploaded audio and video, inverse FFT and inverse Hilbert transforms reconstruct
                    complete waveforms and full video sequences without truncation.
                  </p>
                </div>
              </div>
            </div>
          )}

          {eduTab === 'guide' && (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 text-xs leading-relaxed text-slate-700">
              <div className="space-y-2">
                <h3 className="font-semibold text-slate-900">Signal &amp; Transform Library Workflow</h3>
                <ol className="space-y-1.5 list-decimal list-inside">
                  <li>
                    Select Mathematical Signals (sine, cosine, square, triangle, sawtooth, composite,
                    or custom user-defined expression), Uploaded Audio, or Uploaded Video in{' '}
                    <strong>1. Signal &amp; Spectrum</strong>.
                  </li>
                  <li>
                    Open <strong>2. Fourier Analysis</strong> to explore Continuous-Time Fourier
                    Transform (with full audio CTFT+IFFT playback &amp; 2D video FFT/IFFT sequence
                    reconstruction) and periodic Fourier Series harmonic synthesis.
                  </li>
                  <li>
                    Inspect <strong>3. Hilbert Transform</strong> for quadrature components,
                    analytic signal z(t) = x(t) + jH&#123;x(t)&#125;, instantaneous envelope/phase/frequency,
                    and full audio &amp; video Hilbert outputs.
                  </li>
                </ol>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2">
                <h3 className="font-semibold text-slate-900">Color Coding Legend</h3>
                <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                  <span style={{ color: SIGNAL_COLORS.originalMessage }}>■ Original Signal (Purple)</span>
                  <span style={{ color: SIGNAL_COLORS.transmittedSignal }}>■ Harmonic / Re&#123;X&#125; (Blue)</span>
                  <span style={{ color: SIGNAL_COLORS.channelOutput }}>■ Instantaneous Phase (Orange)</span>
                  <span style={{ color: SIGNAL_COLORS.noise }}>■ Im&#123;X&#125; / Error (Red)</span>
                  <span style={{ color: SIGNAL_COLORS.recoveredSignal }}>■ Reconstructed / |z| (Green)</span>
                  <span style={{ color: SIGNAL_COLORS.localOscillator }}>■ Hilbert H&#123;x&#125; (Teal)</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
