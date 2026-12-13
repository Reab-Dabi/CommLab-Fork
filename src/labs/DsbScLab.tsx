import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  ClipboardCheck,
  FlaskConical,
  Radio,
  RefreshCw,
  RotateCcw,
  Waves,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ChannelAnalysisPanel } from '../components/ChannelAnalysisPanel';
import { ChannelControlsCard } from '../components/ChannelControlsCard';
import { ControlSlider } from '../components/ControlSlider';
import { CtSignalControls } from '../components/CtSignalControls';
import {
  AudioPlaybackComparisonCard,
  AudioSourceControls,
  InputSourceSelector,
  VideoSourceControls,
  VideoTransmissionStageCard,
  type LabInputSource,
} from '../components/MediaInputPanel';
import { PlotlyChart } from '../components/PlotlyChart';
import { TestReportPanel } from '../components/TestReportPanel';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
  type CtMessageConfig,
} from '../dsp/ctMessageAdapter';
import {
  simulateDsbSc,
  simulateDsbScAudioPlayback,
  simulateDsbScVideoFrame,
  type DsbFilterType,
  type DsbMessageWaveform,
  type DsbScParams,
} from '../dsp/dsbSc';
import {
  createNotTestedDsbReport,
  runDsbScTestSuite,
  type LabTestReportRow,
} from '../dsp/dsbScTests';
import {
  decodeMultiChannelAudioFile,
  extractAudioInterval,
  extractFrameScanline,
  extractTemporalVideoSignal,
  extractVideoFramesFromFile,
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
import { createWavBlobFromMono } from '../dsp/webAudio';

export const DEFAULT_DSB_PARAMS: DsbScParams = {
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
  channelMode: 'impaired',
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 28,
  channelPhaseDisturbanceDeg: 0,
  channelBandwidthEnabled: false,
  channelBandwidthHz: 800,
  channelFreqSelectiveEnabled: false,
  channelFreqSelectiveTiltDb: 0,
  channelFreqSelectiveNotchDepthDb: 0,
  noiseSeed: 42,
  loAmplitude: 1.0,
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  lpfCutoffHz: 180,
  lpfOrder: 4,
  lpfType: 'fir-blackman',
  agcEnabled: true,
  costasInitPhaseDeg: 35,
  costasLoopGain: 1.5,
  squaringPhaseFlip180: false,
  windowType: 'hann',
};

type DsbViewTab =
  | 'tx-spectrum'
  | 'channel-rx'
  | 'carrier-recovery'
  | 'all-plots';
type DsbSinglePlotKey =
  | 'overlay'
  | 'message'
  | 'carrier'
  | 'transmitted'
  | 'spectrum'
  | 'received'
  | 'lo'
  | 'product'
  | 'lpf'
  | 'recovered';

const SINGLE_PLOT_OPTIONS: { id: DsbSinglePlotKey; label: string }[] = [
  { id: 'overlay', label: '10. Original vs. Recovered Message' },
  { id: 'message', label: '01. Original Message Signal m(t)' },
  { id: 'carrier', label: '02. Carrier Signal c(t)' },
  { id: 'transmitted', label: '03. DSB-SC Transmitted Signal s(t)' },
  { id: 'spectrum', label: '04. Transmitted Spectrum S(f) vs M(f)' },
  { id: 'received', label: '05. Received Signal r(t)' },
  { id: 'lo', label: '06. Local Oscillator Signal c_LO(t)' },
  { id: 'product', label: '07. Product Detector Output 2r(t)c_LO(t)' },
  { id: 'lpf', label: '08. Low-Pass Filter Output m̂_lpf(t)' },
  { id: 'recovered', label: '09. Gain-Normalized Recovered m̂(t)' },
];

export function DsbScLab() {
  const [inputSource, setInputSource] = useState<LabInputSource>('math');
  const [mathMode, setMathMode] = useState<'classic' | 'ct'>('classic');
  const [ctConfig, setCtConfig] = useState<CtMessageConfig>(() => ({
    ...DEFAULT_CT_MESSAGE_CONFIG,
    signalType: 'sawtooth',
    amplitude: 1.5,
    frequencyHz: 25,
  }));
  const [params, setParams] = useState<DsbScParams>(DEFAULT_DSB_PARAMS);
  const [activeTab, setActiveTab] = useState<DsbViewTab>('tx-spectrum');
  const [selectedPlot, setSelectedPlot] = useState<DsbSinglePlotKey>('overlay');
  const [spectrumDomain, setSpectrumDomain] = useState<'double' | 'single'>('double');
  const [bottomTab, setBottomTab] = useState<'experiments' | 'tests' | 'theory'>('experiments');
  const [testReport, setTestReport] = useState<LabTestReportRow[]>(() => createNotTestedDsbReport());

  // Audio Input State
  const [audioData, setAudioData] = useState<MultiChannelAudioData>(() =>
    generateSyntheticStereoTestAudio(44100, 1.5)
  );
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [audioStartSec, setAudioStartSec] = useState(0.05);
  const [audioIntervalSec, setAudioIntervalSec] = useState(0.04);
  const [audioBandwidthHz, setAudioBandwidthHz] = useState(1800);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [origAudioUrl, setOrigAudioUrl] = useState<string | null>(null);
  const [recAudioUrl, setRecAudioUrl] = useState<string | null>(null);

  // Video Input State
  const [videoFrames, setVideoFrames] = useState<ExtractedVideoFrameData[]>(
    () => generateSyntheticVideoFrames(160, 120, 12).frames
  );
  const [videoMeta, setVideoMeta] = useState<ExtractedVideoMetadata>(
    () => generateSyntheticVideoFrames(160, 120, 12).metadata
  );
  const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [extractionMode, setExtractionMode] = useState<VideoExtractionMode>('horizontal');
  const [scanPosition, setScanPosition] = useState(84);
  const [roiX, setRoiX] = useState(80);
  const [roiY, setRoiY] = useState(86);
  const [roiRadius, setRoiRadius] = useState(3);
  const [videoComponent, setVideoComponent] = useState<VideoComponentChoice>('luminance');
  const [videoBandwidthHz, setVideoBandwidthHz] = useState(160);
  const [isSteppingFrames, setIsSteppingFrames] = useState(false);
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);

  useEffect(() => {
    setTestReport(runDsbScTestSuite());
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

  const handleSelectInputSource = (next: LabInputSource) => {
    setIsSteppingFrames(false);
    setInputSource(next);
    if (next === 'math') {
      setParams((p) => ({
        ...DEFAULT_DSB_PARAMS,
        channelGain: p.channelGain,
        noiseEnabled: p.noiseEnabled,
        channelSnrDb: p.channelSnrDb,
        channelPhaseDisturbanceDeg: p.channelPhaseDisturbanceDeg,
        loPhaseErrorDeg: p.loPhaseErrorDeg,
        loFreqOffsetHz: p.loFreqOffsetHz,
      }));
    } else if (next === 'audio') {
      setParams((p) => ({
        ...p,
        messageAmplitude: 1.5,
        carrierAmplitude: 2.0,
        carrierFrequency: 8000,
        lpfCutoffHz: 2400,
        durationSec: audioIntervalSec,
      }));
    } else {
      setParams((p) => ({
        ...p,
        messageAmplitude: 1.5,
        carrierAmplitude: 2.0,
        carrierFrequency: 1000,
        lpfCutoffHz: 220,
        durationSec: 0.25,
      }));
    }
  };

  const handleUploadAudio = async (file: File) => {
    setAudioError(null);
    try {
      const decoded = await decodeMultiChannelAudioFile(file);
      setAudioData(decoded);
      setAudioStartSec(0);
      setAudioIntervalSec(Math.min(0.04, Math.max(0.015, decoded.durationSec * 0.2)));
      if (decoded.channels < 2 && audioChannel === 'right') setAudioChannel('mono');
      setInputSource('audio');
      setParams((p) => ({
        ...p,
        carrierFrequency: Math.max(6000, p.carrierFrequency),
        lpfCutoffHz: Math.max(2200, p.lpfCutoffHz),
      }));
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Unable to decode audio file.');
    }
  };

  const handleLoadSampleAudio = () => {
    setAudioError(null);
    setAudioData(generateSyntheticStereoTestAudio(44100, 1.5));
    setAudioStartSec(0.05);
    setAudioIntervalSec(0.04);
    setInputSource('audio');
  };

  const handleUploadVideo = async (file: File) => {
    setVideoError(null);
    setIsSteppingFrames(false);
    setVideoProgress(0);
    const url = URL.createObjectURL(file);
    try {
      const extracted = await extractVideoFramesFromFile(url, file.name, 160, 24, setVideoProgress);
      setVideoObjectUrl(url);
      setVideoMeta(extracted.metadata);
      setVideoFrames(extracted.frames);
      setSelectedFrameIdx(0);
      setScanPosition(Math.floor(extracted.metadata.extractHeight / 2));
      setRoiX(Math.floor(extracted.metadata.extractWidth / 2));
      setRoiY(Math.floor(extracted.metadata.extractHeight / 2));
      setInputSource('video');
      setParams((p) => ({
        ...p,
        carrierFrequency: 1000,
        lpfCutoffHz: 220,
        durationSec: 0.25,
      }));
    } catch (err) {
      URL.revokeObjectURL(url);
      setVideoError(err instanceof Error ? err.message : 'Unable to process uploaded video.');
    } finally {
      setVideoProgress(null);
    }
  };

  const handleLoadSampleVideo = () => {
    setVideoError(null);
    setIsSteppingFrames(false);
    const synth = generateSyntheticVideoFrames(160, 120, 12);
    setVideoObjectUrl(null);
    setVideoMeta(synth.metadata);
    setVideoFrames(synth.frames);
    setSelectedFrameIdx(0);
    setScanPosition(84);
    setRoiX(80);
    setRoiY(86);
    setInputSource('video');
  };

  const audioInterval = useMemo(() => {
    if (inputSource !== 'audio') return null;
    return extractAudioInterval(audioData, audioChannel, audioStartSec, audioIntervalSec, 4096);
  }, [inputSource, audioData, audioChannel, audioStartSec, audioIntervalSec]);

  const activeFrame = videoFrames[Math.min(selectedFrameIdx, Math.max(0, videoFrames.length - 1))];

  const videoExtracted = useMemo(() => {
    if (inputSource !== 'video' || !activeFrame) return null;
    if (extractionMode === 'temporal-roi') {
      const temporal = extractTemporalVideoSignal(
        videoFrames,
        roiX,
        roiY,
        roiRadius,
        videoComponent,
        true
      );
      return { kind: 'temporal' as const, samples: temporal.signal, meta: temporal };
    }
    const scan = extractFrameScanline(activeFrame, extractionMode, scanPosition, videoComponent, true);
    return { kind: 'scan' as const, samples: scan.signal, meta: scan };
  }, [
    inputSource,
    activeFrame,
    extractionMode,
    videoFrames,
    roiX,
    roiY,
    roiRadius,
    scanPosition,
    videoComponent,
  ]);

  const effectiveParams = useMemo<DsbScParams>(() => {
    if (inputSource === 'audio' && audioInterval) {
      return {
        ...params,
        carrierFrequency: Math.max(2500, params.carrierFrequency),
        messageBandwidthHz: audioBandwidthHz,
        durationSec: Math.max(0.01, audioInterval.actualEndSec - audioInterval.actualStartSec),
        rawMessageSamples: audioInterval.rawSamples,
        rawMessageSampleRate: audioData.sampleRate,
      };
    }
    if (inputSource === 'video' && videoExtracted) {
      return {
        ...params,
        carrierFrequency: Math.max(400, params.carrierFrequency),
        messageBandwidthHz: videoBandwidthHz,
        durationSec: 0.25,
        rawMessageSamples: Float64Array.from(videoExtracted.samples),
      };
    }
    if (inputSource === 'math' && mathMode === 'ct') {
      const fsCt = Math.max(10000, Math.ceil(params.carrierFrequency * 12));
      const ctGen = generateCtMessageSamples(ctConfig, fsCt, params.durationSec);
      return {
        ...params,
        messageAmplitude: ctConfig.amplitude,
        messageBandwidthHz: ctGen.bandwidthHz,
        rawMessageSamples: ctGen.samples,
        rawMessageSampleRate: fsCt,
      };
    }
    return {
      ...params,
      rawMessageSamples: null,
    };
  }, [
    inputSource,
    mathMode,
    ctConfig,
    params,
    audioInterval,
    audioBandwidthHz,
    audioData.sampleRate,
    videoExtracted,
    videoBandwidthHz,
  ]);

  const sim = useMemo(() => simulateDsbSc(effectiveParams), [effectiveParams]);
  const { metrics } = sim;

  const audioPlaybackResult = useMemo(() => {
    if (inputSource !== 'audio') return null;
    const chArr = getAudioChannelArray(audioData, audioChannel);
    return simulateDsbScAudioPlayback(chArr, audioData.sampleRate, {
      carrierAmplitude: params.carrierAmplitude,
      carrierFrequency: Math.max(3000, params.carrierFrequency),
      messageBandwidthHz: audioBandwidthHz,
      channelGain: params.channelGain,
      noiseEnabled: params.noiseEnabled,
      channelSnrDb: params.channelSnrDb,
      channelPhaseDisturbanceDeg: params.channelPhaseDisturbanceDeg,
      loAmplitude: params.loAmplitude,
      loPhaseErrorDeg: params.loPhaseErrorDeg,
      loFreqOffsetHz: params.loFreqOffsetHz,
      lpfCutoffHz: Math.max(400, params.lpfCutoffHz),
      lpfOrder: params.lpfOrder,
      lpfType: params.lpfType,
      maxDurationSec: 2.0,
      noiseSeed: params.noiseSeed + 311,
    });
  }, [
    inputSource,
    audioData,
    audioChannel,
    audioBandwidthHz,
    params.carrierAmplitude,
    params.carrierFrequency,
    params.channelGain,
    params.noiseEnabled,
    params.channelSnrDb,
    params.channelPhaseDisturbanceDeg,
    params.loAmplitude,
    params.loPhaseErrorDeg,
    params.loFreqOffsetHz,
    params.lpfCutoffHz,
    params.lpfOrder,
    params.lpfType,
    params.noiseSeed,
  ]);

  useEffect(() => {
    if (!audioPlaybackResult) {
      setOrigAudioUrl(null);
      setRecAudioUrl(null);
      return;
    }
    const origUrl = URL.createObjectURL(
      createWavBlobFromMono(audioPlaybackResult.originalAudio, audioPlaybackResult.sampleRate)
    );
    const recUrl = URL.createObjectURL(
      createWavBlobFromMono(audioPlaybackResult.recoveredAudio, audioPlaybackResult.sampleRate)
    );
    setOrigAudioUrl(origUrl);
    setRecAudioUrl(recUrl);
    return () => {
      URL.revokeObjectURL(origUrl);
      URL.revokeObjectURL(recUrl);
    };
  }, [audioPlaybackResult]);

  const videoFrameResult = useMemo(() => {
    if (inputSource !== 'video' || !activeFrame) return null;
    const comp = videoComponent === 'rgb' ? 'rgb' : 'luminance';
    return simulateDsbScVideoFrame(activeFrame, comp, {
      carrierAmplitude: params.carrierAmplitude,
      carrierFrequency: Math.max(400, params.carrierFrequency),
      messageBandwidthHz: videoBandwidthHz,
      channelGain: params.channelGain,
      noiseEnabled: params.noiseEnabled,
      channelSnrDb: params.channelSnrDb,
      channelPhaseDisturbanceDeg: params.channelPhaseDisturbanceDeg,
      loAmplitude: params.loAmplitude,
      loPhaseErrorDeg: params.loPhaseErrorDeg,
      loFreqOffsetHz: params.loFreqOffsetHz,
      lpfCutoffHz: Math.max(40, params.lpfCutoffHz),
      lpfOrder: params.lpfOrder,
      lpfType: params.lpfType,
      scanDurationSec: 0.25,
      noiseSeed: params.noiseSeed + selectedFrameIdx * 97,
    });
  }, [
    inputSource,
    activeFrame,
    videoComponent,
    videoBandwidthHz,
    selectedFrameIdx,
    params.carrierAmplitude,
    params.carrierFrequency,
    params.channelGain,
    params.noiseEnabled,
    params.channelSnrDb,
    params.channelPhaseDisturbanceDeg,
    params.loAmplitude,
    params.loPhaseErrorDeg,
    params.loFreqOffsetHz,
    params.lpfCutoffHz,
    params.lpfOrder,
    params.lpfType,
    params.noiseSeed,
  ]);

  const updateParam = <K extends keyof DsbScParams>(key: K, value: DsbScParams[K]) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const tMs = useMemo(() => Array.from(sim.t, (v) => v * 1000), [sim.t]);
  const zoomedWindowMs = useMemo(() => {
    const fc = effectiveParams.carrierFrequency;
    const cycles = Math.max(4, Math.min(14, Math.round(fc * 0.016)));
    return Math.min(effectiveParams.durationSec * 1000, (cycles / fc) * 1000);
  }, [effectiveParams.carrierFrequency, effectiveParams.durationSec]);

  // 1. Message + Carrier / Transmitted Time Traces
  const txTimeTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.transmitted),
        type: 'scatter',
        mode: 'lines',
        name: 'DSB-SC s(t) = Ac·m(t)cos(2πfct)',
        line: { color: '#2563eb', width: 1.5 },
        hovertemplate: 't = %{x:.2f} ms<br>s(t) = %{y:.3f} V<extra></extra>',
      },
      {
        x: tMs,
        y: Array.from(sim.message, (m) => params.carrierAmplitude * m),
        type: 'scatter',
        mode: 'lines',
        name: 'Envelope ±Ac·m(t)',
        line: { color: '#059669', width: 2, dash: 'dash' },
        hovertemplate: 't = %{x:.2f} ms<br>Ac·m(t) = %{y:.3f} V<extra></extra>',
      },
      {
        x: tMs,
        y: Array.from(sim.message, (m) => -params.carrierAmplitude * m),
        type: 'scatter',
        mode: 'lines',
        name: 'Inverted Envelope −Ac·m(t)',
        line: { color: '#94a3b8', width: 1.2, dash: 'dot' },
        showlegend: false,
      },
    ],
    [tMs, sim.transmitted, sim.message, params.carrierAmplitude]
  );

  const txTimeLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: 'DSB-SC Modulated Waveform s(t) with Phase Reversals at Message Zero-Crossings',
      },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'Voltage (V)' } },
    }),
    []
  );

  const msgCarrierTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Message m(t)',
        line: { color: '#059669', width: 2.2 },
      },
      {
        x: tMs,
        y: Array.from(sim.carrier),
        type: 'scatter',
        mode: 'lines',
        name: 'Carrier c(t) = Ac cos(2πfct)',
        line: { color: '#94a3b8', width: 1.1 },
        opacity: 0.7,
      },
    ],
    [tMs, sim.message, sim.carrier]
  );

  const msgCarrierLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Baseband Message m(t) & Unmodulated Carrier c(t)' },
      xaxis: {
        title: { text: 'Time t (ms)' },
        range: [0, Math.min(params.durationSec * 1000, Math.max(zoomedWindowMs * 2, 40))],
      },
      yaxis: { title: { text: 'Amplitude (V)' } },
    }),
    [params.durationSec, zoomedWindowMs]
  );

  // 2. Frequency Translation Spectrum (S(f) vs M(f))
  const spectrumTraces = useMemo<Data[]>(() => {
    const fc = params.carrierFrequency;
    const fMaxSpan = Math.min(metrics.sampleRateHz / 2, fc + metrics.messageBandwidthHz * 3 + 120);

    if (spectrumDomain === 'double') {
      return [
        {
          x: Array.from(sim.spectrumTransmitted.freqsDouble),
          y: Array.from(sim.spectrumTransmitted.ampDouble),
          type: 'scatter',
          mode: 'lines',
          name: 'DSB-SC S(f) (2W)',
          line: { color: '#2563eb', width: 2 },
          fill: 'tozeroy',
          fillcolor: 'rgba(37, 99, 235, 0.1)',
          hovertemplate: 'f = %{x:.1f} Hz<br>|S(f)| = %{y:.4f} V<extra></extra>',
        },
        {
          x: Array.from(sim.spectrumMessage.freqsDouble),
          y: Array.from(sim.spectrumMessage.ampDouble),
          type: 'scatter',
          mode: 'lines',
          name: 'Baseband Message M(f)',
          line: { color: '#059669', width: 1.8, dash: 'dash' },
          hovertemplate: 'f = %{x:.1f} Hz<br>|M(f)| = %{y:.4f} V<extra></extra>',
        },
      ];
    }

    return [
      {
        x: Array.from(sim.spectrumTransmitted.freqsSingle),
        y: Array.from(sim.spectrumTransmitted.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: `DSB-SC S(f) (B = ${metrics.transmittedBandwidthHz.toFixed(0)} Hz)`,
        line: { color: '#2563eb', width: 2.1 },
        fill: 'tozeroy',
        fillcolor: 'rgba(37, 99, 235, 0.1)',
        hovertemplate: 'f = %{x:.1f} Hz<br>|S(f)| = %{y:.4f} V<extra></extra>',
      },
      {
        x: Array.from(sim.spectrumMessage.freqsSingle),
        y: Array.from(sim.spectrumMessage.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: `Baseband M(f) (W = ${metrics.messageBandwidthHz.toFixed(0)} Hz)`,
        line: { color: '#059669', width: 1.8, dash: 'dash' },
      },
    ];
    void fMaxSpan;
  }, [
    sim.spectrumTransmitted,
    sim.spectrumMessage,
    spectrumDomain,
    params.carrierFrequency,
    metrics,
  ]);

  const spectrumLayout = useMemo<Partial<Layout>>(() => {
    const fc = params.carrierFrequency;
    const W = metrics.messageBandwidthHz;
    const span = Math.min(metrics.sampleRateHz / 2, fc + Math.max(W * 2.5, 160));
    const peakHint = Math.max(metrics.measuredUsbPeakV, params.messageAmplitude, 0.5) * 1.25;

    const shapes: Layout['shapes'] =
      spectrumDomain === 'double'
        ? [
            {
              type: 'line',
              x0: fc,
              x1: fc,
              y0: 0,
              y1: peakHint,
              line: { color: '#dc2626', width: 1.2, dash: 'dot' },
            },
            {
              type: 'line',
              x0: -fc,
              x1: -fc,
              y0: 0,
              y1: peakHint,
              line: { color: '#dc2626', width: 1.2, dash: 'dot' },
            },
          ]
        : [
            {
              type: 'line',
              x0: fc,
              x1: fc,
              y0: 0,
              y1: peakHint,
              line: { color: '#dc2626', width: 1.3, dash: 'dot' },
            },
            {
              type: 'rect',
              x0: Math.max(0, fc - W),
              x1: fc,
              y0: 0,
              y1: peakHint,
              fillcolor: 'rgba(245, 158, 11, 0.08)',
              line: { width: 0 },
            },
            {
              type: 'rect',
              x0: fc,
              x1: fc + W,
              y0: 0,
              y1: peakHint,
              fillcolor: 'rgba(8, 145, 178, 0.08)',
              line: { width: 0 },
            },
          ];

    const annotations: Layout['annotations'] =
      spectrumDomain === 'single'
        ? [
            {
              x: Math.max(10, fc - W * 0.55),
              y: peakHint * 0.92,
              text: 'LSB',
              showarrow: false,
              font: { size: 11, color: '#b45309' },
            },
            {
              x: fc + W * 0.55,
              y: peakHint * 0.92,
              text: 'USB',
              showarrow: false,
              font: { size: 11, color: '#0e7490' },
            },
            {
              x: fc,
              y: peakHint * 0.14,
              text: `fc=${fc} Hz (Suppressed)`,
              showarrow: true,
              ay: -24,
              font: { size: 10, color: '#dc2626' },
            },
          ]
        : [
            {
              x: fc,
              y: peakHint * 0.14,
              text: `+fc=${fc} Hz`,
              showarrow: true,
              ay: -24,
              font: { size: 10, color: '#dc2626' },
            },
            {
              x: -fc,
              y: peakHint * 0.14,
              text: `−fc=−${fc} Hz`,
              showarrow: true,
              ay: -24,
              font: { size: 10, color: '#dc2626' },
            },
          ];

    return {
      title: {
        text: `Spectrum S(f) = (Ac/2)[M(f − fc) + M(f + fc)] · B = 2W = ${(2 * W).toFixed(0)} Hz`,
      },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: spectrumDomain === 'double' ? [-span, span] : [0, span],
      },
      yaxis: { title: { text: 'Amplitude (V)' } },
      shapes,
      annotations,
    };
  }, [params.carrierFrequency, params.messageAmplitude, metrics, spectrumDomain]);

  // 3. Channel & Receiver Plots
  const channelCompareTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.received),
        type: 'scatter',
        mode: 'lines',
        name: 'Received r(t) = g·s(t) + n(t)',
        line: { color: '#0891b2', width: 1.5 },
      },
      {
        x: tMs,
        y: Array.from(sim.transmitted),
        type: 'scatter',
        mode: 'lines',
        name: 'Transmitted s(t)',
        line: { color: '#94a3b8', width: 1.2, dash: 'dot' },
      },
    ],
    [tMs, sim.received, sim.transmitted]
  );

  const detectorStageTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.productOutput),
        type: 'scatter',
        mode: 'lines',
        name: 'Before LPF: 2·r(t)·c_LO(t)',
        line: { color: '#94a3b8', width: 1.2 },
        opacity: 0.75,
      },
      {
        x: tMs,
        y: Array.from(sim.lpfOutput),
        type: 'scatter',
        mode: 'lines',
        name: 'After LPF: m̂_lpf(t)',
        line: { color: '#2563eb', width: 2.2 },
      },
    ],
    [tMs, sim.productOutput, sim.lpfOutput]
  );

  const recoveryCompareTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.recoveredMessage),
        type: 'scatter',
        mode: 'lines',
        name: 'Recovered Message m̂(t) (Normalized)',
        line: { color: '#2563eb', width: 2.3 },
        hovertemplate: 't = %{x:.2f} ms<br>m̂(t) = %{y:.3f} V<extra></extra>',
      },
      {
        x: tMs,
        y: Array.from(sim.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Original Message m(t)',
        line: { color: '#059669', width: 2, dash: 'dash' },
        hovertemplate: 't = %{x:.2f} ms<br>m(t) = %{y:.3f} V<extra></extra>',
      },
    ],
    [tMs, sim.recoveredMessage, sim.message]
  );

  // 4. Carrier Recovery Traces (Squaring Loop & Costas Loop)
  const squaringSpecTraces = useMemo<Data[]>(
    () => [
      {
        x: Array.from(sim.spectrumSquared.freqsSingle),
        y: Array.from(sim.spectrumSquared.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: 'Spectrum of r²(t)',
        line: { color: '#0891b2', width: 2 },
        fill: 'tozeroy',
        fillcolor: 'rgba(8, 145, 178, 0.1)',
      },
    ],
    [sim.spectrumSquared]
  );

  const squaringSpecLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `Squaring-Loop Spectrum of r²(t) — Discrete Component at 2fc = ${2 * params.carrierFrequency} Hz`,
      },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: [0, Math.min(metrics.sampleRateHz / 2, 2 * params.carrierFrequency + 300)],
      },
      yaxis: { title: { text: 'Amplitude (V²)' } },
    }),
    [params.carrierFrequency, metrics.sampleRateHz]
  );

  const squaringCarrierTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.carrier, (v) => v / Math.max(0.1, params.carrierAmplitude)),
        type: 'scatter',
        mode: 'lines',
        name: 'True Normalized Carrier cos(2πfct)',
        line: { color: '#059669', width: 2 },
      },
      {
        x: tMs,
        y: Array.from(sim.squaringRecoveredCarrier),
        type: 'scatter',
        mode: 'lines',
        name: params.squaringPhaseFlip180
          ? 'Recovered Carrier (180° Flipped Sign)'
          : 'Recovered Carrier (÷2 Output)',
        line: {
          color: params.squaringPhaseFlip180 ? '#dc2626' : '#2563eb',
          width: 2,
          dash: 'dash',
        },
      },
    ],
    [tMs, sim.carrier, sim.squaringRecoveredCarrier, params.carrierAmplitude, params.squaringPhaseFlip180]
  );

  const costasBranchesTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.costasInPhase),
        type: 'scatter',
        mode: 'lines',
        name: 'In-Phase Branch I_LPF(t) → m(t)',
        line: { color: '#2563eb', width: 2.1 },
      },
      {
        x: tMs,
        y: Array.from(sim.costasQuadrature),
        type: 'scatter',
        mode: 'lines',
        name: 'Quadrature Branch Q_LPF(t) → 0',
        line: { color: '#d97706', width: 1.9, dash: 'dash' },
      },
    ],
    [tMs, sim.costasInPhase, sim.costasQuadrature]
  );

  const costasPhaseTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.costasPhaseErrorDegTrace),
        type: 'scatter',
        mode: 'lines',
        name: 'VCO Phase Error φ_e(t) (deg)',
        line: { color: '#059669', width: 2.2 },
      },
    ],
    [tMs, sim.costasPhaseErrorDegTrace]
  );

  // 5. Selectable Individual Plot Data for All-Plots Inspector
  const singlePlotConfig = useMemo<{ data: Data[]; layout: Partial<Layout> }>(() => {
    switch (selectedPlot) {
      case 'message':
        return {
          data: [
            {
              x: tMs,
              y: Array.from(sim.message),
              type: 'scatter',
              mode: 'lines',
              name: 'm(t)',
              line: { color: '#059669', width: 2.2 },
            },
          ],
          layout: {
            title: { text: '01. Original Message Signal m(t)' },
            xaxis: { title: { text: 'Time t (ms)' } },
            yaxis: { title: { text: 'Amplitude m(t) (V)' } },
          },
        };
      case 'carrier':
        return {
          data: [
            {
              x: tMs,
              y: Array.from(sim.carrier),
              type: 'scatter',
              mode: 'lines',
              name: 'c(t)',
              line: { color: '#475569', width: 1.6 },
            },
          ],
          layout: {
            title: { text: '02. Carrier Signal c(t) = Ac cos(2πfct + φc)' },
            xaxis: { title: { text: 'Time t (ms)' }, range: [0, Math.max(zoomedWindowMs, 15)] },
            yaxis: { title: { text: 'Amplitude c(t) (V)' } },
          },
        };
      case 'transmitted':
        return { data: txTimeTraces, layout: txTimeLayout };
      case 'spectrum':
        return { data: spectrumTraces, layout: spectrumLayout };
      case 'received':
        return {
          data: channelCompareTraces,
          layout: {
            title: { text: '05. Channel Output r(t) vs. Transmitted s(t)' },
            xaxis: { title: { text: 'Time t (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          },
        };
      case 'lo':
        return {
          data: [
            {
              x: tMs,
              y: Array.from(sim.localOscillator),
              type: 'scatter',
              mode: 'lines',
              name: 'c_LO(t)',
              line: { color: '#0891b2', width: 1.6 },
            },
          ],
          layout: {
            title: { text: "06. Receiver Local Oscillator c_LO(t) = A'c cos(2π(fc+Δf)t + φ)" },
            xaxis: { title: { text: 'Time t (ms)' }, range: [0, Math.max(zoomedWindowMs, 15)] },
            yaxis: { title: { text: 'Amplitude (V)' } },
          },
        };
      case 'product':
        return {
          data: [
            {
              x: tMs,
              y: Array.from(sim.productOutput),
              type: 'scatter',
              mode: 'lines',
              name: '2·r(t)·c_LO(t)',
              line: { color: '#64748b', width: 1.4 },
            },
          ],
          layout: {
            title: { text: '07. Coherent Product Detector Output (Before LPF)' },
            xaxis: { title: { text: 'Time t (ms)' } },
            yaxis: { title: { text: 'Voltage (V)' } },
          },
        };
      case 'lpf':
        return {
          data: [
            {
              x: tMs,
              y: Array.from(sim.lpfOutput),
              type: 'scatter',
              mode: 'lines',
              name: 'm̂_lpf(t)',
              line: { color: '#2563eb', width: 2.2 },
            },
          ],
          layout: {
            title: { text: '08. Low-Pass Filter Output m̂_lpf(t) ≈ Ac·m(t)·cos(2πΔft + φ)' },
            xaxis: { title: { text: 'Time t (ms)' } },
            yaxis: { title: { text: 'Voltage (V)' } },
          },
        };
      case 'recovered':
        return {
          data: [
            {
              x: tMs,
              y: Array.from(sim.recoveredMessage),
              type: 'scatter',
              mode: 'lines',
              name: 'm̂(t)',
              line: { color: '#2563eb', width: 2.2 },
            },
          ],
          layout: {
            title: { text: '09. Gain-Normalized Recovered Message m̂(t)' },
            xaxis: { title: { text: 'Time t (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          },
        };
      case 'overlay':
        return {
          data: recoveryCompareTraces,
          layout: {
            title: { text: '10. Original m(t) vs. Recovered m̂(t)' },
            xaxis: { title: { text: 'Time t (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          },
        };
    }
  }, [
    selectedPlot,
    tMs,
    sim,
    zoomedWindowMs,
    txTimeTraces,
    txTimeLayout,
    spectrumTraces,
    spectrumLayout,
    channelCompareTraces,
    recoveryCompareTraces,
  ]);

  const guidedExperiments = [
    {
      id: 'dsb-exp-1',
      title: '1. Perfect Synchronization (φ = 0°, Δf = 0 Hz)',
      objective: 'Verify lossless coherent recovery of DSB-SC when the local oscillator matches carrier frequency and phase.',
      instructions: 'Apply preset and inspect Original vs. Recovered Message and Spectrum S(f).',
      expectedObservation: 'Carrier at fc = 500 Hz is suppressed; USB/LSB appear at 475 & 525 Hz; recovered m̂(t) matches m(t) with ρ = 1.000.',
      explanation: 'Multiplying s(t) = Ac·m(t)cos(ωct) by 2cos(ωct) creates Ac·m(t)[1 + cos(2ωct)]. The LPF removes the 2fc term, yielding Ac·m(t).',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({ ...DEFAULT_DSB_PARAMS });
        setActiveTab('channel-rx');
      },
    },
    {
      id: 'dsb-exp-2a',
      title: '2A. Phase Error Attenuation (φ = 45°)',
      objective: 'Verify the cos(φ) amplitude attenuation law m̂(t) = Ac·m(t)·cos(φ).',
      instructions: 'Set LO Phase Error to 45° (or vary from 0° to 90°) and watch LPF output amplitude.',
      expectedObservation: 'LPF output drops to cos(45°) ≈ 70.7% of full synchronized amplitude while waveform shape remains undistorted.',
      explanation: 'A static LO phase offset scales the baseband demodulated product by cos(φ), reducing recovered signal power by cos²(φ).',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({ ...DEFAULT_DSB_PARAMS, loPhaseErrorDeg: 45 });
        setActiveTab('channel-rx');
      },
    },
    {
      id: 'dsb-exp-2b',
      title: '2B. Quadrature Null Effect (φ = 90°)',
      objective: 'Demonstrate total message cancellation when the receiver LO is in quadrature with the transmitter carrier.',
      instructions: 'Load φ = 90° and examine the LPF output and recovered waveform.',
      expectedObservation: 'Recovered amplitude collapses to ≈ 0.000 V because cos(90°) = 0.',
      explanation: 'At φ = ±90°, the product 2cos(ωct)cos(ωct + 90°) = −sin(2ωct) has zero baseband DC/low-frequency component, eliminating the message.',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({ ...DEFAULT_DSB_PARAMS, loPhaseErrorDeg: 90 });
        setActiveTab('channel-rx');
      },
    },
    {
      id: 'dsb-exp-3',
      title: '3. Frequency Offset & Envelope Beating (Δf = 10 Hz)',
      objective: 'Observe slow amplitude beating and phase reversals produced by receiver frequency mismatch.',
      instructions: 'Set Δf = 10 Hz and observe m̂(t) = Ac·m(t)·cos(2π·Δf·t + φ) over 0.20 s.',
      expectedObservation: 'Recovered waveform oscillates smoothly inside a cos(2π·10t) envelope with polarity inversions every 50 ms.',
      explanation: 'A frequency offset Δf acts as a linearly drifting phase φ(t) = 2πΔft, multiplying the recovered message by a slow cosine beat.',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_DSB_PARAMS,
          loFreqOffsetHz: 10,
          durationSec: 0.2,
          loPhaseErrorDeg: 0,
        });
        setActiveTab('channel-rx');
      },
    },
    {
      id: 'dsb-exp-4',
      title: '4. Channel AWGN Noise Effects (SNR = 8 dB)',
      objective: 'Evaluate how additive channel noise propagates through coherent detection.',
      instructions: 'Enable AWGN at 8 dB SNR (with gain 0.6), then increase SNR toward 35 dB.',
      expectedObservation: 'At 8 dB SNR, MSE rises and recovered waveform becomes noisy; increasing SNR restores clean recovery.',
      explanation: 'Coherent detection translates in-band channel noise from [fc−W, fc+W] down to baseband, directly tracking input SNR.',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_DSB_PARAMS,
          noiseEnabled: true,
          channelGain: 0.6,
          channelSnrDb: 8,
        });
        setActiveTab('channel-rx');
      },
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div className="max-w-3xl">
          <h1 className="text-xl font-bold text-slate-900">
            Double Sideband Suppressed Carrier (DSB-SC) Modulation and Demodulation
          </h1>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
            Explore how a message signal is transmitted using two sidebands while the carrier
            component is suppressed. Investigate DSB-SC generation, frequency translation,
            transmitted spectrum, coherent detection, carrier synchronization, and receiver phase
            and frequency errors.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
            {(
              [
                { id: 'tx-spectrum', label: 'Transmitter & Spectrum' },
                { id: 'channel-rx', label: 'Channel & Receiver' },
                { id: 'carrier-recovery', label: 'Carrier Recovery' },
                { id: 'all-plots', label: 'Plot Inspector (10)' },
              ] as { id: DsbViewTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  activeTab === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setIsSteppingFrames(false);
              setInputSource('math');
              setParams(DEFAULT_DSB_PARAMS);
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Main Split Console */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Control Deck */}
        <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          {/* A. Message Input Source & Generator */}
          <div className="space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              A. Message Input Source m(t)
            </div>
            <InputSourceSelector value={inputSource} onChange={handleSelectInputSource} compact />

            {inputSource === 'math' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-600">
                    Waveform Mode
                  </span>
                  <div className="flex items-center gap-1 rounded bg-slate-100 p-0.5">
                    <button
                      type="button"
                      onClick={() => setMathMode('classic')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        mathMode === 'classic'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Preset (4)
                    </button>
                    <button
                      type="button"
                      onClick={() => setMathMode('ct')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        mathMode === 'ct'
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      All 11 CT
                    </button>
                  </div>
                </div>

                {mathMode === 'classic' ? (
                  <>
                    <div className="grid grid-cols-4 gap-1 rounded-md bg-slate-100 p-1">
                      {(
                        [
                          { id: 'sinusoid', label: 'Sine' },
                          { id: 'square', label: 'Square' },
                          { id: 'triangle', label: 'Tri' },
                          { id: 'composite', label: 'Comp' },
                        ] as { id: DsbMessageWaveform; label: string }[]
                      ).map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => updateParam('messageWaveform', w.id)}
                          className={`rounded py-1 text-xs font-medium transition-colors ${
                            params.messageWaveform === w.id
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {w.label}
                        </button>
                      ))}
                    </div>

                    <ControlSlider
                      label="Message Amplitude (Am)"
                      value={params.messageAmplitude}
                      min={0.2}
                      max={5.0}
                      step={0.1}
                      unit="V"
                      decimals={2}
                      onChange={(v) => updateParam('messageAmplitude', v)}
                    />
                    <ControlSlider
                      label="Message Frequency (fm)"
                      value={params.messageFrequency}
                      min={5}
                      max={150}
                      step={5}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('messageFrequency', v)}
                    />
                    <ControlSlider
                      label="Message Phase (φm)"
                      value={params.messagePhaseDeg}
                      min={-180}
                      max={180}
                      step={15}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => updateParam('messagePhaseDeg', v)}
                    />

                    {params.messageWaveform === 'composite' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-3">
                        <div className="text-[11px] font-semibold text-slate-700">
                          2nd Composite Tone
                        </div>
                        <ControlSlider
                          label="Tone 2 Amplitude"
                          value={params.comp2Amplitude}
                          min={0.1}
                          max={3.0}
                          step={0.05}
                          unit="V"
                          decimals={2}
                          onChange={(v) => updateParam('comp2Amplitude', v)}
                        />
                        <ControlSlider
                          label="Tone 2 Frequency"
                          value={params.comp2Frequency}
                          min={10}
                          max={200}
                          step={5}
                          unit="Hz"
                          decimals={0}
                          onChange={(v) => updateParam('comp2Frequency', v)}
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <CtSignalControls
                    config={ctConfig}
                    onChange={(next) => {
                      setCtConfig(next);
                      setParams((p) => ({
                        ...p,
                        messageAmplitude: next.amplitude,
                        messageFrequency: next.frequencyHz,
                      }));
                    }}
                    freqRange={{ min: 5, max: 150, step: 5 }}
                    amplitudeRange={{ min: 0.2, max: 4.0, step: 0.1 }}
                    label="Continuous-Time Message m(t)"
                  />
                )}

                <ControlSlider
                  label="Signal Duration (T)"
                  value={params.durationSec}
                  min={0.04}
                  max={0.4}
                  step={0.02}
                  unit="s"
                  decimals={2}
                  onChange={(v) => updateParam('durationSec', v)}
                />
              </>
            )}

            {inputSource === 'audio' && (
              <>
                <AudioSourceControls
                  audioData={audioData}
                  audioChannel={audioChannel}
                  onChannelChange={setAudioChannel}
                  audioStartSec={audioStartSec}
                  onStartSecChange={setAudioStartSec}
                  audioIntervalSec={audioIntervalSec}
                  onIntervalSecChange={setAudioIntervalSec}
                  maxIntervalSec={0.12}
                  onUploadFile={handleUploadAudio}
                  onLoadSample={handleLoadSampleAudio}
                  audioError={audioError}
                  origPlayUrl={origAudioUrl}
                  messageBandwidthHz={audioBandwidthHz}
                  onMessageBandwidthChange={setAudioBandwidthHz}
                />
                <ControlSlider
                  label="Message Scaling Amplitude (Am)"
                  value={params.messageAmplitude}
                  min={0.2}
                  max={5.0}
                  step={0.1}
                  unit="V"
                  decimals={2}
                  onChange={(v) => updateParam('messageAmplitude', v)}
                />
              </>
            )}

            {inputSource === 'video' && (
              <>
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
                  onUploadFile={handleUploadVideo}
                  onLoadSample={handleLoadSampleVideo}
                  videoProgress={videoProgress}
                  videoError={videoError}
                  messageBandwidthHz={videoBandwidthHz}
                  onMessageBandwidthChange={setVideoBandwidthHz}
                />
                <ControlSlider
                  label="Message Scaling Amplitude (Am)"
                  value={params.messageAmplitude}
                  min={0.2}
                  max={5.0}
                  step={0.1}
                  unit="V"
                  decimals={2}
                  onChange={(v) => updateParam('messageAmplitude', v)}
                />
              </>
            )}
          </div>

          {/* B. Carrier Generator */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              B. Carrier c(t) = Ac cos(2πfct + φc)
            </div>
            <ControlSlider
              label="Carrier Amplitude (Ac)"
              value={params.carrierAmplitude}
              min={0.5}
              max={5.0}
              step={0.1}
              unit="V"
              decimals={2}
              onChange={(v) => updateParam('carrierAmplitude', v)}
            />
            <ControlSlider
              label="Carrier Frequency (fc)"
              value={params.carrierFrequency}
              min={150}
              max={12000}
              step={50}
              unit="Hz"
              decimals={0}
              onChange={(v) => updateParam('carrierFrequency', v)}
            />
            <ControlSlider
              label="Carrier Phase (φc)"
              value={params.carrierPhaseDeg}
              min={-180}
              max={180}
              step={15}
              unit="deg"
              decimals={0}
              onChange={(v) => updateParam('carrierPhaseDeg', v)}
            />
          </div>

          {/* C. Channel */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              C. 06. Communication Channel
            </div>
            <ChannelControlsCard
              channelMode={params.channelMode ?? 'impaired'}
              onChannelModeChange={(m) => updateParam('channelMode', m)}
              channelGain={params.channelGain}
              onChannelGainChange={(v) => updateParam('channelGain', v)}
              noiseEnabled={params.noiseEnabled}
              onNoiseEnabledChange={(v) => updateParam('noiseEnabled', v)}
              channelSnrDb={params.channelSnrDb}
              onChannelSnrDbChange={(v) => updateParam('channelSnrDb', v)}
              bandwidthLimitEnabled={params.channelBandwidthEnabled ?? false}
              onBandwidthLimitEnabledChange={(v) => updateParam('channelBandwidthEnabled', v)}
              channelBandwidthHz={params.channelBandwidthHz ?? 800}
              onChannelBandwidthHzChange={(v) => updateParam('channelBandwidthHz', v)}
              bwMinHz={inputSource === 'audio' ? 400 : 20}
              bwMaxHz={inputSource === 'audio' ? 12000 : 1200}
              bwStepHz={inputSource === 'audio' ? 100 : 10}
              phaseDistortionDeg={params.channelPhaseDisturbanceDeg}
              onPhaseDistortionDegChange={(v) => updateParam('channelPhaseDisturbanceDeg', v)}
              freqSelectiveEnabled={params.channelFreqSelectiveEnabled ?? false}
              onFreqSelectiveEnabledChange={(v) => updateParam('channelFreqSelectiveEnabled', v)}
              freqSelectiveTiltDb={params.channelFreqSelectiveTiltDb ?? 0}
              onFreqSelectiveTiltDbChange={(v) => updateParam('channelFreqSelectiveTiltDb', v)}
              freqSelectiveNotchDepthDb={params.channelFreqSelectiveNotchDepthDb ?? 0}
              onFreqSelectiveNotchDepthDbChange={(v) =>
                updateParam('channelFreqSelectiveNotchDepthDb', v)
              }
            />
            {(params.channelMode ?? 'impaired') !== 'ideal' && params.noiseEnabled && (
              <button
                type="button"
                onClick={() => updateParam('noiseSeed', params.noiseSeed + 1)}
                className="flex items-center gap-1.5 text-[11px] font-medium text-blue-700 hover:text-blue-800"
              >
                <RefreshCw className="h-3 w-3" />
                Resample Noise Realization
              </button>
            )}
          </div>

          {/* D. Coherent Receiver & LPF */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              D. 07. Coherent Receiver &amp; LPF
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={params.agcEnabled ?? true}
                onChange={(e) => updateParam('agcEnabled', e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Receiver AGC (compensate channel gain 1/g)</span>
            </label>
            <ControlSlider
              label="LO Amplitude (A'c)"
              value={params.loAmplitude}
              min={0.2}
              max={3.0}
              step={0.1}
              unit="V"
              decimals={2}
              onChange={(v) => updateParam('loAmplitude', v)}
            />
            <ControlSlider
              label="LO Phase Error (φ)"
              value={params.loPhaseErrorDeg}
              min={-180}
              max={180}
              step={5}
              unit="deg"
              decimals={0}
              helperText={`cos(φ) = ${metrics.theoreticalPhaseScale.toFixed(3)}`}
              onChange={(v) => updateParam('loPhaseErrorDeg', v)}
            />
            <ControlSlider
              label="LO Frequency Offset (Δf)"
              value={params.loFreqOffsetHz}
              min={-40}
              max={40}
              step={1}
              unit="Hz"
              decimals={0}
              onChange={(v) => updateParam('loFreqOffsetHz', v)}
            />

            <div className="grid grid-cols-2 gap-2 pt-1">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  LPF Type
                </label>
                <select
                  value={params.lpfType}
                  onChange={(e) => updateParam('lpfType', e.target.value as DsbFilterType)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                >
                  <option value="fir-blackman">Blackman FIR</option>
                  <option value="butterworth">Butterworth IIR</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Filter Order
                </label>
                <select
                  value={params.lpfOrder}
                  onChange={(e) => updateParam('lpfOrder', Number(e.target.value))}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                >
                  <option value={2}>2nd Order</option>
                  <option value={4}>4th Order</option>
                  <option value={6}>6th Order</option>
                  <option value={8}>8th Order</option>
                </select>
              </div>
            </div>

            <ControlSlider
              label="LPF Cutoff Frequency"
              value={params.lpfCutoffHz}
              min={20}
              max={4500}
              step={20}
              unit="Hz"
              decimals={0}
              onChange={(v) => updateParam('lpfCutoffHz', v)}
            />
          </div>

          {/* E. Carrier Recovery Settings */}
          {activeTab === 'carrier-recovery' && (
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                E. Carrier Recovery Loop Controls
              </div>
              <ControlSlider
                label="Costas Initial Phase Error"
                value={params.costasInitPhaseDeg}
                min={-80}
                max={80}
                step={5}
                unit="deg"
                decimals={0}
                onChange={(v) => updateParam('costasInitPhaseDeg', v)}
              />
              <ControlSlider
                label="Costas Loop Gain"
                value={params.costasLoopGain}
                min={0.3}
                max={3.0}
                step={0.1}
                unit="×"
                decimals={1}
                onChange={(v) => updateParam('costasLoopGain', v)}
              />
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={params.squaringPhaseFlip180}
                  onChange={(e) => updateParam('squaringPhaseFlip180', e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Toggle 180° Squaring-Loop Phase Ambiguity</span>
              </label>
            </div>
          )}
        </aside>

        {/* Right Interactive Visualization & Telemetry Stage */}
        <div className="space-y-5 lg:col-span-8">
          {/* Telemetry Grid (All 13 Required Metrics) */}
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-4">
            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                Message BW (W) / DSB BW
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {metrics.messageBandwidthHz.toFixed(0)} Hz / {metrics.transmittedBandwidthHz.toFixed(0)} Hz
              </div>
            </div>
            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                LSB / USB Ranges
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                [{metrics.lsbRangeHz[0].toFixed(0)}–{metrics.lsbRangeHz[1].toFixed(0)}] · [
                {metrics.usbRangeHz[0].toFixed(0)}–{metrics.usbRangeHz[1].toFixed(0)}] Hz
              </div>
            </div>
            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                Residual Carrier at fc
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-emerald-700 tabular-nums">
                {metrics.residualCarrierV.toExponential(1)} V ({metrics.carrierSuppressionDb.toFixed(0)} dB supp.)
              </div>
            </div>
            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                Tx Power Ps = (Ac²/2)Pm
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {metrics.measuredTxPowerW.toFixed(3)} W{' '}
                <span className="text-[11px] font-normal text-slate-500">
                  (th. {metrics.theoreticalTxPowerW.toFixed(3)} W)
                </span>
              </div>
            </div>

            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                Rx Power / Channel SNR
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {metrics.receivedPowerW.toFixed(3)} W ·{' '}
                {Number.isFinite(metrics.channelSnrDb)
                  ? `${metrics.channelSnrDb.toFixed(1)} dB`
                  : 'Noise Off'}
              </div>
            </div>
            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                Recovered SNR
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {metrics.recoveredSnrDb >= 99 ? '> 95 dB' : `${metrics.recoveredSnrDb.toFixed(2)} dB`}
              </div>
            </div>
            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                MSE / Correlation ρ
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {metrics.mseV2.toExponential(1)} V² · ρ={metrics.correlation.toFixed(4)}
              </div>
            </div>
            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                Amplitude Error
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {metrics.recoveryAmplitudeErrorV.toFixed(3)} V ({metrics.recoveryAmplitudeErrorPct.toFixed(1)}%)
              </div>
            </div>
          </div>

          {/* Media Playback / Video Frame Reconstruction Cards when Audio/Video active */}
          {inputSource === 'audio' && audioPlaybackResult && (
            <AudioPlaybackComparisonCard
              title="DSB-SC Audio Transmission & Coherent Playback Comparison (Up to 2.0 s)"
              subtitle={`Web Audio API → DSB-SC (fc = ${Math.max(3000, params.carrierFrequency)} Hz, W = ${audioBandwidthHz} Hz) → Channel → Coherent Product Demodulator + LPF`}
              channelLabel={audioChannel}
              recoveredLabel="DSB-SC Coherently Recovered Audio"
              origUrl={origAudioUrl}
              recUrl={recAudioUrl}
              correlation={audioPlaybackResult.correlation}
              outputSnrDb={audioPlaybackResult.outputSnrDb}
              rmse={audioPlaybackResult.rmse}
            />
          )}

          {inputSource === 'video' && activeFrame && (
            <VideoTransmissionStageCard
              title="DSB-SC Video Frame Transmission, HTML5 Playback & Reconstruction"
              subtitle={
                extractionMode === 'temporal-roi'
                  ? `Temporal ROI (${roiX}, ${roiY}) r=${roiRadius} px across ${videoFrames.length} frames modulates the active oscilloscope waveform, while full-frame scanline reconstruction verifies spatial DSB-SC recovery.`
                  : `Extracts ${extractionMode === 'horizontal' ? `row y=${scanPosition}` : `column x=${scanPosition}`} (${videoComponent}) and reconstructs the entire frame through DSB-SC modulation & coherent detection.`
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
              reconstructedRgba={videoFrameResult?.reconstructedRgba}
              reconstructedLabel={`Reconstructed Frame (${videoComponent === 'rgb' ? 'RGB' : 'Luminance'})`}
              frameMse={videoFrameResult?.mse}
              framePsnrDb={videoFrameResult?.psnrDb}
              frameCorrelation={videoFrameResult?.correlation}
            />
          )}

          {/* Tab 1: Transmitter & Spectrum */}
          {activeTab === 'tx-spectrum' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5">
                <span className="text-xs text-slate-600">
                  <strong className="text-slate-900">Suppressed Carrier Physics: </strong>
                  All transmitted power lies in the USB and LSB sidebands; the carrier component at{' '}
                  <span className="font-mono">fc = {params.carrierFrequency} Hz</span> is suppressed.
                </span>
                <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setSpectrumDomain('double')}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${
                      spectrumDomain === 'double'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    Double-Sided ±f
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpectrumDomain('single')}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${
                      spectrumDomain === 'single'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    Single-Sided f ≥ 0
                  </button>
                </div>
              </div>

              <PlotlyChart data={txTimeTraces} layout={txTimeLayout} height={290} />
              <PlotlyChart data={spectrumTraces} layout={spectrumLayout} height={310} />
              <PlotlyChart data={msgCarrierTraces} layout={msgCarrierLayout} height={240} />
            </div>
          )}

          {/* Tab 2: 06. Communication Channel & 07. Coherent Receiver */}
          {activeTab === 'channel-rx' && (
            <div className="space-y-5">
              <ChannelAnalysisPanel
                title="06. Communication Channel — DSB-SC Passband Link"
                channelMode={params.channelMode ?? 'impaired'}
                t={sim.t}
                transmitted={sim.transmitted}
                received={sim.received}
                noise={sim.noise}
                channelFreqsHz={sim.channelFreqsHz}
                channelResponseMag={sim.channelResponseMag}
                spectrumTx={sim.spectrumTransmitted}
                spectrumRx={sim.spectrumReceived}
                minSpectrumFreqHz={Math.max(
                  0,
                  effectiveParams.carrierFrequency - Math.max(300, metrics.messageBandwidthHz * 2)
                )}
                maxSpectrumFreqHz={Math.min(
                  metrics.sampleRateHz * 0.5,
                  effectiveParams.carrierFrequency + Math.max(300, metrics.messageBandwidthHz * 2)
                )}
                txPowerW={metrics.measuredTxPowerW}
                rxPowerW={metrics.receivedPowerW}
                noisePowerW={metrics.noisePowerW}
                measuredSnrDb={metrics.channelSnrDb}
                effectiveBandwidthHz={metrics.channelEffectiveBandwidthHz}
                effectiveGain={params.channelMode === 'ideal' ? 1 : params.channelGain}
                phaseDistortionDeg={
                  params.channelMode === 'ideal' ? 0 : params.channelPhaseDisturbanceDeg
                }
                hasFreqSelective={
                  params.channelMode !== 'ideal' && Boolean(params.channelFreqSelectiveEnabled)
                }
              />

              <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    07. Receiver Systems — Coherent Product Detection &amp; Low-Pass Filtering
                  </h3>
                  <p className="text-xs text-slate-500">
                    Product mixer 2r(t)·c_LO(t), baseband LPF (cutoff {params.lpfCutoffHz} Hz, order {params.lpfOrder}), and {params.agcEnabled === false ? 'raw uncompensated' : 'AGC-normalized'} recovery.
                  </p>
                </div>
                <PlotlyChart
                  data={recoveryCompareTraces}
                  layout={{
                    title: {
                      text: `Original m(t) vs. Recovered m̂(t) (φ = ${params.loPhaseErrorDeg}°, Δf = ${params.loFreqOffsetHz} Hz, ρ = ${metrics.correlation.toFixed(4)})`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' } },
                    yaxis: { title: { text: 'Amplitude (V)' } },
                  }}
                  height={300}
                />
                <PlotlyChart
                  data={detectorStageTraces}
                  layout={{
                    title: {
                      text: `Product Detector Output Before & After LPF (fc_LPF = ${params.lpfCutoffHz} Hz, Order ${params.lpfOrder})`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' } },
                    yaxis: { title: { text: 'Voltage (V)' } },
                  }}
                  height={270}
                />
                <PlotlyChart
                  data={channelCompareTraces}
                  layout={{
                    title: { text: 'Channel Comparison: Transmitted s(t) vs. Received r(t)' },
                    xaxis: { title: { text: 'Time t (ms)' } },
                    yaxis: { title: { text: 'Voltage (V)' } },
                  }}
                  height={240}
                />
              </div>
            </div>
          )}

          {/* Tab 3: Carrier Recovery (Squaring Loop & Costas Loop) */}
          {activeTab === 'carrier-recovery' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs leading-relaxed text-slate-600 space-y-1.5">
                  <h2 className="text-sm font-semibold text-slate-900">
                    1. Squaring-Loop Recovery (180° Phase Ambiguity)
                  </h2>
                  <p>
                    Squaring the DSB-SC input yields{' '}
                    <span className="font-mono text-slate-900">
                      r²(t) = ½Ac²m²(t)[1 + cos(4πfct + 2θ)]
                    </span>
                    . Because <span className="font-mono">m²(t) ≥ 0</span> has a positive DC average, a
                    strong discrete carrier appears at <span className="font-mono">2fc</span> (
                    {2 * params.carrierFrequency} Hz), which is bandpass-filtered and divided by 2.
                  </p>
                  <p>
                    <strong>180° Ambiguity:</strong> Dividing <span className="font-mono">2θ + 2πk</span>{' '}
                    by 2 gives <span className="font-mono">θ</span> or{' '}
                    <span className="font-mono">θ ± 180°</span>, potentially inverting the sign of{' '}
                    <span className="font-mono">m̂(t)</span>.
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs leading-relaxed text-slate-600 space-y-1.5">
                  <h2 className="text-sm font-semibold text-slate-900">
                    2. Costas-Loop Synchronous Carrier Recovery
                  </h2>
                  <p>
                    The Costas loop multiplies <span className="font-mono">r(t)</span> by in-phase
                    and quadrature VCO carriers. Multiplying the two LPF branch outputs produces a
                    phase-error control signal{' '}
                    <span className="font-mono text-slate-900">e(t) ∝ −m²(t)sin(2φ_e)</span>.
                  </p>
                  <p>
                    <strong>Settling Status:</strong> Initial{' '}
                    <span className="font-mono">{params.costasInitPhaseDeg}°</span> → Final{' '}
                    <span className="font-mono font-semibold text-emerald-700">
                      {metrics.costasFinalPhaseErrDeg.toFixed(2)}°
                    </span>{' '}
                    (I-branch recovers <span className="font-mono">m(t)</span> while Q-branch nulls to
                    0).
                  </p>
                </div>
              </div>

              <PlotlyChart data={squaringSpecTraces} layout={squaringSpecLayout} height={250} />
              <PlotlyChart
                data={squaringCarrierTraces}
                layout={{
                  title: {
                    text: `Squaring-Loop ÷2 Recovered Carrier (f_meas = ${metrics.squaringRecoveredFreqHz.toFixed(2)} Hz)`,
                  },
                  xaxis: {
                    title: { text: 'Time t (ms)' },
                    range: [0, Math.min(params.durationSec * 1000, Math.max(zoomedWindowMs, 15))],
                  },
                  yaxis: { title: { text: 'Normalized Carrier' } },
                }}
                height={240}
              />
              <PlotlyChart
                data={costasBranchesTraces}
                layout={{
                  title: { text: 'Costas Loop I-Arm & Q-Arm Demodulated Branches' },
                  xaxis: { title: { text: 'Time t (ms)' } },
                  yaxis: { title: { text: 'Normalized Amplitude' } },
                }}
                height={250}
              />
              <PlotlyChart
                data={costasPhaseTraces}
                layout={{
                  title: { text: 'Costas Loop VCO Phase Error Convergence φ_e(t)' },
                  xaxis: { title: { text: 'Time t (ms)' } },
                  yaxis: { title: { text: 'Phase Error (deg)' } },
                }}
                height={230}
              />
            </div>
          )}

          {/* Tab 4: Selectable Inspector for All 10 Required Plots */}
          {activeTab === 'all-plots' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
                <label
                  htmlFor="dsb-plot-selector"
                  className="text-xs font-semibold text-slate-900"
                >
                  Select Signal / Spectrum Plot (1–10):
                </label>
                <select
                  id="dsb-plot-selector"
                  value={selectedPlot}
                  onChange={(e) => setSelectedPlot(e.target.value as DsbSinglePlotKey)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"
                >
                  {SINGLE_PLOT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <PlotlyChart data={singlePlotConfig.data} layout={singlePlotConfig.layout} height={380} />
            </div>
          )}
        </div>
      </div>

      {/* Bottom Theory, Experiments & Test Suite Section */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            DSB-SC Guided Experiments, Verification Suite &amp; Theory
          </h2>
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setBottomTab('experiments')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                bottomTab === 'experiments'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Guided Experiments (5)
            </button>
            <button
              type="button"
              onClick={() => setBottomTab('tests')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                bottomTab === 'tests'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              Test Suite ({testReport.length})
            </button>
            <button
              type="button"
              onClick={() => setBottomTab('theory')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                bottomTab === 'theory'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Theory &amp; Block Diagrams
            </button>
          </div>
        </div>

        <div className="p-5">
          {bottomTab === 'experiments' && (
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

          {bottomTab === 'tests' && (
            <TestReportPanel
              title={`DSB-SC Verification Suite (${testReport.length} Test Cases)`}
              subtitle="Executed directly against simulateDsbSc(), simulateDsbScAudioPlayback(), and simulateDsbScVideoFrame() across CT signals, transmitter, channel, coherent demodulator, carrier sync, transforms, audio, and video pipelines."
              rows={testReport}
              onExecute={() => setTestReport(runDsbScTestSuite())}
              onReset={() => setTestReport(createNotTestedDsbReport())}
            />
          )}

          {bottomTab === 'theory' && (
            <div className="space-y-6">
              {/* Block Diagrams */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold text-slate-900 mb-3 flex items-center gap-1.5">
                    <Radio className="h-3.5 w-3.5 text-blue-600" />
                    DSB-SC Transmitter Block Diagram
                  </div>
                  <svg viewBox="0 0 540 120" className="w-full h-auto text-xs" role="img" aria-label="DSB-SC Transmitter Block Diagram">
                    <rect x="10" y="25" width="110" height="44" rx="6" fill="#ffffff" stroke="#cbd5e1" />
                    <text x="65" y="45" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">Message m(t)</text>
                    <text x="65" y="60" textAnchor="middle" fill="#64748b" fontSize="9.5">BW = W</text>

                    <line x1="120" y1="47" x2="185" y2="47" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="185,43 193,47 185,51" fill="#475569" />

                    <circle cx="215" cy="47" r="20" fill="#eff6ff" stroke="#2563eb" strokeWidth="1.8" />
                    <text x="215" y="52" textAnchor="middle" fill="#1d4ed8" fontWeight="700" fontSize="15">×</text>

                    <rect x="155" y="84" width="120" height="30" rx="6" fill="#ffffff" stroke="#cbd5e1" />
                    <text x="215" y="103" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">Ac cos(2πfct)</text>
                    <line x1="215" y1="84" x2="215" y2="70" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="211,73 215,67 219,73" fill="#475569" />

                    <line x1="235" y1="47" x2="315" y2="47" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="315,43 323,47 315,51" fill="#475569" />

                    <rect x="325" y="20" width="205" height="54" rx="6" fill="#ffffff" stroke="#2563eb" />
                    <text x="427" y="42" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">s(t) = Ac m(t) cos(2πfct)</text>
                    <text x="427" y="59" textAnchor="middle" fill="#0e7490" fontSize="10">USB + LSB · Carrier Suppressed · BW = 2W</text>
                  </svg>
                </div>

                <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold text-slate-900 mb-3 flex items-center gap-1.5">
                    <Waves className="h-3.5 w-3.5 text-emerald-600" />
                    DSB-SC Coherent Receiver Block Diagram
                  </div>
                  <svg viewBox="0 0 540 120" className="w-full h-auto text-xs" role="img" aria-label="DSB-SC Coherent Receiver Block Diagram">
                    <rect x="8" y="25" width="95" height="44" rx="6" fill="#ffffff" stroke="#cbd5e1" />
                    <text x="55" y="45" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">Rx Signal r(t)</text>
                    <text x="55" y="60" textAnchor="middle" fill="#64748b" fontSize="9.5">g·s(t) + n(t)</text>

                    <line x1="103" y1="47" x2="145" y2="47" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="145,43 153,47 145,51" fill="#475569" />

                    <circle cx="174" cy="47" r="20" fill="#ecfdf5" stroke="#059669" strokeWidth="1.8" />
                    <text x="174" y="52" textAnchor="middle" fill="#047857" fontWeight="700" fontSize="15">×</text>

                    <rect x="108" y="84" width="132" height="30" rx="6" fill="#ffffff" stroke="#cbd5e1" />
                    <text x="174" y="103" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10">LO: 2cos(2π(fc+Δf)t+φ)</text>
                    <line x1="174" y1="84" x2="174" y2="70" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="170,73 174,67 178,73" fill="#475569" />

                    <line x1="194" y1="47" x2="245" y2="47" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="245,43 253,47 245,51" fill="#475569" />

                    <rect x="255" y="25" width="110" height="44" rx="6" fill="#ffffff" stroke="#cbd5e1" />
                    <text x="310" y="45" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">Low-Pass Filter</text>
                    <text x="310" y="60" textAnchor="middle" fill="#64748b" fontSize="9.5">Rejects 2fc terms</text>

                    <line x1="365" y1="47" x2="402" y2="47" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="402,43 410,47 402,51" fill="#475569" />

                    <rect x="412" y="22" width="120" height="50" rx="6" fill="#ffffff" stroke="#059669" />
                    <text x="472" y="43" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">m̂(t) = Ac m(t) cosφ</text>
                    <text x="472" y="59" textAnchor="middle" fill="#047857" fontSize="9.5">Synchronized Recovery</text>
                  </svg>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 text-xs leading-relaxed">
                <div className="space-y-3 lg:col-span-7">
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2">
                    <h3 className="font-semibold text-slate-900 flex items-center gap-1.5">
                      <Activity className="h-3.5 w-3.5 text-blue-600" />
                      Core Chapter 2 Equations &amp; Learning Objectives
                    </h3>
                    <div className="font-mono text-slate-900 space-y-1">
                      <div>Modulated Waveform: s(t) = Ac · m(t) · cos(2πfct)</div>
                      <div>Frequency Translation: S(f) = (Ac/2) [M(f − fc) + M(f + fc)]</div>
                      <div>Transmitted Bandwidth: B_DSB = 2W</div>
                      <div>Transmitted Power: Ps = (Ac² / 2) Pm  (100% information-bearing sidebands)</div>
                      <div>Coherent Output (with errors): y(t) = Ac · m(t) · cos(2πΔft + φ)</div>
                    </div>
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-1.5 text-slate-700">
                    <h3 className="font-semibold text-slate-900">
                      Practical Observations &amp; Engineering Applications
                    </h3>
                    <p>
                      Because zero carrier power is transmitted, DSB-SC achieves superior power
                      utilization compared with full-carrier signals, at the cost of requiring a
                      phase-coherent receiver (Costas loop or squaring loop).
                    </p>
                    <p>
                      Applications include balanced-modulator I/Q mixers, L−R stereo subcarrier
                      encoding, analog color chrominance subcarriers, and locked-in instrumentation.
                    </p>
                  </div>
                </div>

                <div className="lg:col-span-5 space-y-2 divide-y divide-slate-200 rounded-md border border-slate-200 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Processing Stage Summary
                  </h3>
                  <div className="pt-2">
                    <strong className="text-slate-900">Product Modulator:</strong> Shifts baseband
                    spectrum M(f) symmetrically to ±fc, creating USB [fc, fc+W] and LSB [fc−W, fc].
                  </div>
                  <div className="pt-2">
                    <strong className="text-slate-900">Coherent Detector:</strong> Multiplies r(t)
                    by local carrier and removes 2fc harmonics via LPF; exhibits quadrature null at
                    φ = ±90°.
                  </div>
                  <div className="pt-2">
                    <strong className="text-slate-900">Carrier Recovery:</strong> Costas loop tracks
                    carrier phase without doubling circuits; squaring loop recovers 2fc and divides
                    by 2 (with 180° polarity ambiguity).
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
