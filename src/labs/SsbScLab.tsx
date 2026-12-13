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
import { type DsbFilterType } from '../dsp/dsbSc';
import type { LabTestReportRow } from '../dsp/dsbScTests';
import {
  simulateSsbSc,
  simulateSsbScAudioPlayback,
  simulateSsbScVideoFrame,
  type SsbGenerationMethod,
  type SsbMessageWaveform,
  type SsbScParams,
  type SsbSideband,
} from '../dsp/ssbSc';
import { createNotTestedSsbReport, runSsbScTestSuite } from '../dsp/ssbScTests';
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

export const DEFAULT_SSB_PARAMS: SsbScParams = {
  messageWaveform: 'sinusoid',
  messageAmplitude: 1.5,
  messageFrequency: 500,
  messagePhaseDeg: 0,
  comp2Amplitude: 1.0,
  comp2Frequency: 1500,
  comp2PhaseDeg: 0,
  durationSec: 0.04,
  customAudioSamples: null,
  customAudioSampleRate: 44100,
  customAudioName: '',
  carrierAmplitude: 2.0,
  carrierFrequency: 8000,
  carrierPhaseDeg: 0,
  method: 'phase-shift',
  sideband: 'USB',
  autoAlignFilter: true,
  bpfLowHz: 8040,
  bpfHighHz: 10500,
  bpfBandwidthHz: 2500,
  bpfTransitionHz: 350,
  phaseShiftErrorDeg: 0,
  channelMode: 'impaired',
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 28,
  channelPhaseDisturbanceDeg: 0,
  channelBandwidthEnabled: false,
  channelBandwidthHz: 3000,
  channelFreqSelectiveEnabled: false,
  channelFreqSelectiveTiltDb: 0,
  channelFreqSelectiveNotchDepthDb: 0,
  noiseSeed: 42,
  loAmplitude: 1.0,
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  lpfCutoffHz: 4200,
  lpfOrder: 4,
  lpfType: 'fir-blackman',
  agcEnabled: true,
  windowType: 'hann',
};

type SsbViewTab = 'tx-spectrum' | 'channel-rx' | 'all-plots';
type SsbSinglePlotKey =
  | 'overlay'
  | 'message'
  | 'hilbert'
  | 'dsb'
  | 'usb'
  | 'lsb'
  | 'spec-dsb'
  | 'spec-usb'
  | 'spec-lsb'
  | 'bpf-response'
  | 'received'
  | 'lo'
  | 'product'
  | 'recovered';

const SINGLE_PLOT_OPTIONS: { id: SsbSinglePlotKey; label: string }[] = [
  { id: 'overlay', label: '14. Original m(t) vs. Recovered m̂(t)' },
  { id: 'message', label: '01. Original Message Signal m(t)' },
  { id: 'hilbert', label: '02. Hilbert-Transformed Message m̂_H(t)' },
  { id: 'dsb', label: '03. DSB-SC Intermediate Signal s_DSB(t)' },
  { id: 'usb', label: '04. USB Transmitted Signal s_USB(t)' },
  { id: 'lsb', label: '05. LSB Transmitted Signal s_LSB(t)' },
  { id: 'spec-dsb', label: '06. DSB-SC Spectrum S_DSB(f)' },
  { id: 'spec-usb', label: '07. USB Spectrum S_USB(f)' },
  { id: 'spec-lsb', label: '08. LSB Spectrum S_LSB(f)' },
  { id: 'bpf-response', label: '09. Bandpass Filter |H_BPF(f)| vs. DSB-SC Spectrum' },
  { id: 'received', label: '10. Received SSB Signal r(t)' },
  { id: 'lo', label: '11. Local Oscillator Signal c_LO(t)' },
  { id: 'product', label: '12. Product Detector Output 2r(t)c_LO(t)' },
  { id: 'recovered', label: '13. Recovered Message m̂(t)' },
];

export function SsbScLab() {
  const [inputSource, setInputSource] = useState<LabInputSource>('math');
  const [mathMode, setMathMode] = useState<'classic' | 'ct'>('classic');
  const [ctConfig, setCtConfig] = useState<CtMessageConfig>(() => ({
    ...DEFAULT_CT_MESSAGE_CONFIG,
    signalType: 'sawtooth',
    amplitude: 1.5,
    frequencyHz: 500,
    comp2FrequencyHz: 1500,
    pulseWidthSec: 0.012,
    impulseWidthSec: 0.005,
  }));
  const [params, setParams] = useState<SsbScParams>(DEFAULT_SSB_PARAMS);
  const [activeTab, setActiveTab] = useState<SsbViewTab>('tx-spectrum');
  const [selectedPlot, setSelectedPlot] = useState<SsbSinglePlotKey>('overlay');
  const [spectrumDomain, setSpectrumDomain] = useState<'double' | 'single'>('single');
  const [bottomTab, setBottomTab] = useState<'experiments' | 'tests' | 'theory'>('experiments');
  const [testReport, setTestReport] = useState<LabTestReportRow[]>(() => createNotTestedSsbReport());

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
  const [videoBandwidthHz, setVideoBandwidthHz] = useState(180);
  const [isSteppingFrames, setIsSteppingFrames] = useState(false);
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);

  useEffect(() => {
    setTestReport(runSsbScTestSuite());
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
        ...DEFAULT_SSB_PARAMS,
        method: p.method,
        sideband: p.sideband,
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
        carrierFrequency: 10000,
        bpfBandwidthHz: 2500,
        lpfCutoffHz: 2400,
        durationSec: audioIntervalSec,
      }));
    } else {
      setParams((p) => ({
        ...p,
        messageAmplitude: 1.5,
        carrierAmplitude: 2.0,
        carrierFrequency: 1500,
        bpfBandwidthHz: 240,
        bpfTransitionHz: 150,
        lpfCutoffHz: 280,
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
        carrierFrequency: Math.max(8000, p.carrierFrequency),
        bpfBandwidthHz: Math.max(2200, p.bpfBandwidthHz),
        lpfCutoffHz: Math.max(2200, p.lpfCutoffHz),
      }));
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Failed to decode uploaded audio file.');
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
        carrierFrequency: 1500,
        bpfBandwidthHz: 240,
        bpfTransitionHz: 150,
        lpfCutoffHz: 280,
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
      return { kind: 'temporal' as const, samples: temporal.signal };
    }
    const scan = extractFrameScanline(activeFrame, extractionMode, scanPosition, videoComponent, true);
    return { kind: 'scan' as const, samples: scan.signal };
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

  const effectiveParams = useMemo<SsbScParams>(() => {
    if (inputSource === 'audio' && audioInterval) {
      return {
        ...params,
        carrierFrequency: Math.max(4000, params.carrierFrequency),
        messageBandwidthHz: audioBandwidthHz,
        durationSec: Math.max(0.01, audioInterval.actualEndSec - audioInterval.actualStartSec),
        rawMessageSamples: audioInterval.rawSamples,
        rawMessageSampleRate: audioData.sampleRate,
      };
    }
    if (inputSource === 'video' && videoExtracted) {
      return {
        ...params,
        carrierFrequency: Math.max(600, params.carrierFrequency),
        messageBandwidthHz: videoBandwidthHz,
        durationSec: 0.25,
        rawMessageSamples: Float64Array.from(videoExtracted.samples),
      };
    }
    if (inputSource === 'math' && mathMode === 'ct') {
      const fsCt = Math.max(48000, Math.ceil(params.carrierFrequency * 8));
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

  const sim = useMemo(() => simulateSsbSc(effectiveParams), [effectiveParams]);
  const { metrics } = sim;

  const audioPlaybackResult = useMemo(() => {
    if (inputSource !== 'audio') return null;
    const chArr = getAudioChannelArray(audioData, audioChannel);
    return simulateSsbScAudioPlayback(chArr, audioData.sampleRate, {
      carrierAmplitude: params.carrierAmplitude,
      carrierFrequency: Math.max(4000, params.carrierFrequency),
      messageBandwidthHz: audioBandwidthHz,
      sideband: params.sideband,
      method: params.method,
      phaseShiftErrorDeg: params.phaseShiftErrorDeg,
      bpfTransitionHz: params.bpfTransitionHz,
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
    params.sideband,
    params.method,
    params.phaseShiftErrorDeg,
    params.bpfTransitionHz,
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
    return simulateSsbScVideoFrame(activeFrame, comp, {
      carrierAmplitude: params.carrierAmplitude,
      carrierFrequency: Math.max(600, params.carrierFrequency),
      messageBandwidthHz: videoBandwidthHz,
      sideband: params.sideband,
      method: params.method,
      phaseShiftErrorDeg: params.phaseShiftErrorDeg,
      bpfTransitionHz: params.bpfTransitionHz,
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
    params.sideband,
    params.method,
    params.phaseShiftErrorDeg,
    params.bpfTransitionHz,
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

  const updateParam = <K extends keyof SsbScParams>(key: K, value: SsbScParams[K]) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const tMs = useMemo(() => Array.from(sim.t, (v) => v * 1000), [sim.t]);
  const zoomedWindowMs = useMemo(() => {
    const fc = effectiveParams.carrierFrequency;
    const cycles = Math.max(10, Math.min(28, Math.round(fc * 0.004)));
    return Math.min(effectiveParams.durationSec * 1000, (cycles / fc) * 1000);
  }, [effectiveParams.carrierFrequency, effectiveParams.durationSec]);

  // 1. Transmitted SSB vs DSB-SC Time Domain
  const txSsbVsDsbTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.dsbSignal),
        type: 'scatter',
        mode: 'lines',
        name: 'DSB-SC Intermediate s_DSB(t)',
        line: { color: '#94a3b8', width: 1.2 },
        opacity: 0.65,
      },
      {
        x: tMs,
        y: Array.from(sim.transmitted),
        type: 'scatter',
        mode: 'lines',
        name: `SSB (${params.sideband}) s_SSB(t)`,
        line: { color: '#2563eb', width: 1.8 },
      },
    ],
    [tMs, sim.dsbSignal, sim.transmitted, params.sideband]
  );

  // 2. Message & Hilbert Transform
  const msgHilbertTraces = useMemo<Data[]>(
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
        y: Array.from(sim.hilbertMessage),
        type: 'scatter',
        mode: 'lines',
        name: 'Hilbert Transform m̂_H(t) (90° phase shift)',
        line: { color: '#d97706', width: 1.9, dash: 'dash' },
      },
    ],
    [tMs, sim.message, sim.hilbertMessage]
  );

  // 3. Phase-Shift I & Q Branches (when phase-shift method active)
  const iqBranchTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.inPhaseBranch),
        type: 'scatter',
        mode: 'lines',
        name: 'I-Branch: (Ac/2)m(t)cos(2πfct)',
        line: { color: '#2563eb', width: 1.4 },
      },
      {
        x: tMs,
        y: Array.from(sim.quadratureBranch),
        type: 'scatter',
        mode: 'lines',
        name: 'Q-Branch: (Ac/2)m̂(t)sin(2πfct + δ)',
        line: { color: '#dc2626', width: 1.4, dash: 'dot' },
      },
    ],
    [tMs, sim.inPhaseBranch, sim.quadratureBranch]
  );

  // 4. Spectrum Comparison: DSB-SC vs Active SSB + Filter Response
  const ssbSpectrumTraces = useMemo<Data[]>(() => {
    if (spectrumDomain === 'double') {
      return [
        {
          x: Array.from(sim.spectrumDsb.freqsDouble),
          y: Array.from(sim.spectrumDsb.ampDouble),
          type: 'scatter',
          mode: 'lines',
          name: 'DSB-SC S_DSB(f) (2W)',
          line: { color: '#94a3b8', width: 1.6, dash: 'dot' },
        },
        {
          x: Array.from(sim.spectrumTransmitted.freqsDouble),
          y: Array.from(sim.spectrumTransmitted.ampDouble),
          type: 'scatter',
          mode: 'lines',
          name: `SSB ${params.sideband} S_SSB(f) (W)`,
          line: { color: '#2563eb', width: 2.2 },
          fill: 'tozeroy',
          fillcolor: 'rgba(37, 99, 235, 0.12)',
        },
        {
          x: Array.from(sim.spectrumMessage.freqsDouble),
          y: Array.from(sim.spectrumMessage.ampDouble),
          type: 'scatter',
          mode: 'lines',
          name: 'Baseband M(f)',
          line: { color: '#059669', width: 1.5, dash: 'dash' },
        },
      ];
    }

    const traces: Data[] = [
      {
        x: Array.from(sim.spectrumDsb.freqsSingle),
        y: Array.from(sim.spectrumDsb.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: `DSB-SC (B = ${metrics.dsbBandwidthHz.toFixed(0)} Hz)`,
        line: { color: '#94a3b8', width: 1.7, dash: 'dot' },
      },
      {
        x: Array.from(sim.spectrumTransmitted.freqsSingle),
        y: Array.from(sim.spectrumTransmitted.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: `SSB ${params.sideband} (B = ${metrics.ssbBandwidthHz.toFixed(0)} Hz)`,
        line: { color: '#2563eb', width: 2.3 },
        fill: 'tozeroy',
        fillcolor: 'rgba(37, 99, 235, 0.12)',
      },
    ];

    if (params.method === 'filtering') {
      const scalePeak = Math.max(metrics.desiredSidebandPeakV, 0.5);
      traces.push({
        x: Array.from(sim.filterResponseFreqs),
        y: Array.from(sim.filterResponseMag, (g) => g * scalePeak),
        type: 'scatter',
        mode: 'lines',
        name: `BPF |H(f)| [${metrics.effectiveBpfLowHz.toFixed(0)}–${metrics.effectiveBpfHighHz.toFixed(0)} Hz]`,
        line: { color: '#d97706', width: 1.8, dash: 'dash' },
      });
    }

    return traces;
  }, [
    spectrumDomain,
    sim.spectrumDsb,
    sim.spectrumTransmitted,
    sim.spectrumMessage,
    sim.filterResponseFreqs,
    sim.filterResponseMag,
    params.sideband,
    params.method,
    metrics,
  ]);

  const ssbSpectrumLayout = useMemo<Partial<Layout>>(() => {
    const fc = effectiveParams.carrierFrequency;
    const W = metrics.messageBandwidthHz;
    const span = Math.min(metrics.sampleRateHz / 2, fc + Math.max(W * 1.6, 500));
    const minPos = spectrumDomain === 'single' ? Math.max(0, fc - Math.max(W * 1.8, 600)) : -span;
    const peakHint = Math.max(metrics.desiredSidebandPeakV, params.messageAmplitude, 0.5) * 1.25;

    return {
      title: {
        text: `SSB (${params.sideband}) vs. DSB-SC Spectrum · B_SSB = W = ${W.toFixed(0)} Hz (50% BW Reduction)`,
      },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: [minPos, span],
      },
      yaxis: { title: { text: 'Amplitude (V)' } },
      shapes: [
        {
          type: 'line',
          x0: fc,
          x1: fc,
          y0: 0,
          y1: peakHint,
          line: { color: '#dc2626', width: 1.2, dash: 'dot' },
        },
      ],
      annotations: [
        {
          x: fc,
          y: peakHint * 0.92,
          text: `fc=${fc} Hz (Suppressed)`,
          showarrow: false,
          font: { size: 10, color: '#dc2626' },
        },
      ],
    };
  }, [effectiveParams.carrierFrequency, params.sideband, params.messageAmplitude, metrics, spectrumDomain]);

  // 5. Receiver Plots
  const recoveryOverlayTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.recoveredMessage),
        type: 'scatter',
        mode: 'lines',
        name: 'Recovered Message m̂(t) (Normalized)',
        line: { color: '#2563eb', width: 2.3 },
      },
      {
        x: tMs,
        y: Array.from(sim.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Original Message m(t)',
        line: { color: '#059669', width: 2, dash: 'dash' },
      },
    ],
    [tMs, sim.recoveredMessage, sim.message]
  );

  const recoveredSpecTraces = useMemo<Data[]>(
    () => [
      {
        x: Array.from(sim.spectrumMessage.freqsSingle),
        y: Array.from(sim.spectrumMessage.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: 'Original Baseband M(f)',
        line: { color: '#059669', width: 2, dash: 'dash' },
      },
      {
        x: Array.from(sim.spectrumRecovered.freqsSingle),
        y: Array.from(sim.spectrumRecovered.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: 'Recovered Baseband M_rec(f)',
        line: { color: '#2563eb', width: 2.2 },
        fill: 'tozeroy',
        fillcolor: 'rgba(37, 99, 235, 0.1)',
      },
    ],
    [sim.spectrumMessage, sim.spectrumRecovered]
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

  const channelCompareTraces = useMemo<Data[]>(
    () => [
      {
        x: tMs,
        y: Array.from(sim.received),
        type: 'scatter',
        mode: 'lines',
        name: 'Received r(t) = g·s_SSB(t) + n(t)',
        line: { color: '#0891b2', width: 1.5 },
      },
      {
        x: tMs,
        y: Array.from(sim.transmitted),
        type: 'scatter',
        mode: 'lines',
        name: `Transmitted s_${params.sideband}(t)`,
        line: { color: '#94a3b8', width: 1.2, dash: 'dot' },
      },
    ],
    [tMs, sim.received, sim.transmitted, params.sideband]
  );

  // 6. Plot Inspector covering all 14 required plots
  const singlePlotConfig = useMemo<{ data: Data[]; layout: Partial<Layout> }>(() => {
    const fc = effectiveParams.carrierFrequency;
    const W = metrics.messageBandwidthHz;
    const fMin = Math.max(0, fc - Math.max(W * 2, 500));
    const fMax = Math.min(metrics.sampleRateHz / 2, fc + Math.max(W * 2, 500));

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
            yaxis: { title: { text: 'Amplitude (V)' } },
          },
        };
      case 'hilbert':
        return {
          data: msgHilbertTraces,
          layout: {
            title: { text: '02. Hilbert-Transformed Message m̂_H(t) = H{m(t)} vs. m(t)' },
            xaxis: { title: { text: 'Time t (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          },
        };
      case 'dsb':
        return {
          data: [
            {
              x: tMs,
              y: Array.from(sim.dsbSignal),
              type: 'scatter',
              mode: 'lines',
              name: 's_DSB(t)',
              line: { color: '#475569', width: 1.5 },
            },
          ],
          layout: {
            title: { text: '03. DSB-SC Intermediate Signal s_DSB(t) = Ac·m(t)·cos(2πfct)' },
            xaxis: { title: { text: 'Time t (ms)' }, range: [0, Math.min(params.durationSec * 1000, Math.max(zoomedWindowMs * 2, 10))] },
            yaxis: { title: { text: 'Voltage (V)' } },
          },
        };
      case 'usb':
        return {
          data: [
            {
              x: tMs,
              y: Array.from(sim.usbSignal),
              type: 'scatter',
              mode: 'lines',
              name: 's_USB(t)',
              line: { color: '#2563eb', width: 1.6 },
            },
          ],
          layout: {
            title: { text: '04. USB Transmitted Signal s_USB(t)' },
            xaxis: { title: { text: 'Time t (ms)' }, range: [0, Math.min(params.durationSec * 1000, Math.max(zoomedWindowMs * 2, 10))] },
            yaxis: { title: { text: 'Voltage (V)' } },
          },
        };
      case 'lsb':
        return {
          data: [
            {
              x: tMs,
              y: Array.from(sim.lsbSignal),
              type: 'scatter',
              mode: 'lines',
              name: 's_LSB(t)',
              line: { color: '#0891b2', width: 1.6 },
            },
          ],
          layout: {
            title: { text: '05. LSB Transmitted Signal s_LSB(t)' },
            xaxis: { title: { text: 'Time t (ms)' }, range: [0, Math.min(params.durationSec * 1000, Math.max(zoomedWindowMs * 2, 10))] },
            yaxis: { title: { text: 'Voltage (V)' } },
          },
        };
      case 'spec-dsb':
        return {
          data: [
            {
              x: Array.from(sim.spectrumDsb.freqsSingle),
              y: Array.from(sim.spectrumDsb.ampSingle),
              type: 'scatter',
              mode: 'lines',
              name: 'S_DSB(f)',
              line: { color: '#475569', width: 2 },
              fill: 'tozeroy',
              fillcolor: 'rgba(71, 85, 105, 0.1)',
            },
          ],
          layout: {
            title: { text: '06. DSB-SC Spectrum S_DSB(f) (Both Sidebands, B = 2W)' },
            xaxis: { title: { text: 'Frequency f (Hz)' }, range: [fMin, fMax] },
            yaxis: { title: { text: 'Amplitude (V)' } },
          },
        };
      case 'spec-usb':
        return {
          data: [
            {
              x: Array.from(sim.spectrumUsb.freqsSingle),
              y: Array.from(sim.spectrumUsb.ampSingle),
              type: 'scatter',
              mode: 'lines',
              name: 'S_USB(f)',
              line: { color: '#2563eb', width: 2.1 },
              fill: 'tozeroy',
              fillcolor: 'rgba(37, 99, 235, 0.12)',
            },
          ],
          layout: {
            title: { text: '07. USB Spectrum S_USB(f) (Upper Sideband Only, B = W)' },
            xaxis: { title: { text: 'Frequency f (Hz)' }, range: [fMin, fMax] },
            yaxis: { title: { text: 'Amplitude (V)' } },
          },
        };
      case 'spec-lsb':
        return {
          data: [
            {
              x: Array.from(sim.spectrumLsb.freqsSingle),
              y: Array.from(sim.spectrumLsb.ampSingle),
              type: 'scatter',
              mode: 'lines',
              name: 'S_LSB(f)',
              line: { color: '#0891b2', width: 2.1 },
              fill: 'tozeroy',
              fillcolor: 'rgba(8, 145, 178, 0.12)',
            },
          ],
          layout: {
            title: { text: '08. LSB Spectrum S_LSB(f) (Lower Sideband Only, B = W)' },
            xaxis: { title: { text: 'Frequency f (Hz)' }, range: [fMin, fMax] },
            yaxis: { title: { text: 'Amplitude (V)' } },
          },
        };
      case 'bpf-response': {
        const scalePeak = Math.max(metrics.desiredSidebandPeakV, 0.5);
        return {
          data: [
            {
              x: Array.from(sim.spectrumDsb.freqsSingle),
              y: Array.from(sim.spectrumDsb.ampSingle),
              type: 'scatter',
              mode: 'lines',
              name: 'DSB-SC Spectrum S_DSB(f)',
              line: { color: '#94a3b8', width: 1.8 },
            },
            {
              x: Array.from(sim.filterResponseFreqs),
              y: Array.from(sim.filterResponseMag, (g) => g * scalePeak),
              type: 'scatter',
              mode: 'lines',
              name: `BPF |H_BPF(f)| (${params.sideband})`,
              line: { color: '#d97706', width: 2.2 },
            },
          ],
          layout: {
            title: {
              text: `09. Bandpass Filter Response |H_BPF(f)| Overlaid with DSB-SC Spectrum (Transition = ${params.bpfTransitionHz} Hz)`,
            },
            xaxis: { title: { text: 'Frequency f (Hz)' }, range: [fMin, fMax] },
            yaxis: { title: { text: 'Amplitude / Scaled Gain' } },
          },
        };
      }
      case 'received':
        return {
          data: channelCompareTraces,
          layout: {
            title: { text: '10. Received SSB Signal r(t) vs. Transmitted s_SSB(t)' },
            xaxis: { title: { text: 'Time t (ms)' } },
            yaxis: { title: { text: 'Voltage (V)' } },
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
            title: { text: "11. Receiver Local Oscillator c_LO(t) = A'c cos(2π(fc+Δf)t + φ)" },
            xaxis: { title: { text: 'Time t (ms)' }, range: [0, Math.min(params.durationSec * 1000, Math.max(zoomedWindowMs, 3))] },
            yaxis: { title: { text: 'Voltage (V)' } },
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
            title: { text: '12. Product Detector Output 2·r(t)·c_LO(t) (Before LPF)' },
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
            title: { text: '13. Gain-Normalized Recovered Message m̂(t)' },
            xaxis: { title: { text: 'Time t (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          },
        };
      case 'overlay':
        return {
          data: recoveryOverlayTraces,
          layout: {
            title: { text: '14. Original m(t) vs. Recovered m̂(t)' },
            xaxis: { title: { text: 'Time t (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          },
        };
    }
  }, [
    selectedPlot,
    tMs,
    sim,
    params,
    metrics,
    zoomedWindowMs,
    msgHilbertTraces,
    channelCompareTraces,
    recoveryOverlayTraces,
  ]);

  const guidedExperiments = [
    {
      id: 'ssb-exp-1',
      title: '1. USB vs. LSB Filtering & Sharp Cutoff Challenge',
      objective:
        'Isolate a single sideband from DSB-SC via bandpass filtering and see how transition width affects suppression.',
      instructions:
        'Load preset, compare USB vs LSB in Spectrum view, then widen BPF Transition Width to 1200 Hz.',
      expectedObservation:
        'Narrow transition suppresses the unwanted sideband > 45 dB; wide transition leaks residual opposite-sideband energy.',
      explanation:
        'Practical voice signals have minimal energy below ~300 Hz, providing a 600 Hz guard gap between USB and LSB for real bandpass filters.',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_SSB_PARAMS,
          method: 'filtering',
          sideband: 'USB',
          bpfTransitionHz: 350,
          loPhaseErrorDeg: 0,
          loFreqOffsetHz: 0,
          noiseEnabled: false,
        });
        setActiveTab('tx-spectrum');
      },
    },
    {
      id: 'ssb-exp-2',
      title: '2. Phase-Shift Method & Quadrature Error (15°)',
      objective:
        'Verify sideband cancellation via the Hilbert transform and observe image leakage under quadrature mismatch.',
      instructions:
        'Load preset (15° quadrature error) and observe the residual LSB spike at 7500 Hz alongside USB at 8500 Hz.',
      expectedObservation:
        'At 0° error, suppression exceeds 55 dB; at 15° quadrature mismatch, unwanted sideband leaks at ~17.6 dB rejection.',
      explanation:
        'Phase-shift cancellation requires exact 90° phase orthogonality over the entire message band; small errors degrade image rejection.',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_SSB_PARAMS,
          method: 'phase-shift',
          sideband: 'USB',
          phaseShiftErrorDeg: 15,
          loPhaseErrorDeg: 0,
          loFreqOffsetHz: 0,
          noiseEnabled: false,
        });
        setActiveTab('tx-spectrum');
      },
    },
    {
      id: 'ssb-exp-3',
      title: '3. Coherent Receiver Phase Error (φ = 45°)',
      objective:
        'Demonstrate SSB phase distortion (m·cosφ ± m̂·sinφ) and contrast it with DSB-SC pure attenuation.',
      instructions:
        'Load φ = 45° on a square or multi-tone message and compare Original m(t) vs Recovered m̂(t).',
      expectedObservation:
        'Waveform shape distorts into a mixture of m(t) and its Hilbert transform m̂(t), rather than vanishing at 90°.',
      explanation:
        'Unlike DSB-SC (which suffers a quadrature null at 90°), SSB retains amplitude at φ=90° as ±(Ac/2)m̂(t) with phase distortion.',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_SSB_PARAMS,
          messageWaveform: 'square',
          messageFrequency: 300,
          method: 'phase-shift',
          sideband: 'USB',
          loPhaseErrorDeg: 45,
          loFreqOffsetHz: 0,
          noiseEnabled: false,
        });
        setActiveTab('channel-rx');
      },
    },
    {
      id: 'ssb-exp-4',
      title: '4. Lecture Frequency-Offset Example (1000 & 3000 Hz, Δf = 50 Hz)',
      objective:
        'Reproduce the Chapter 2 frequency-shift pitch distortion experiment on a two-tone message.',
      instructions:
        'Inspect the Recovered Baseband Spectrum M_rec(f), then toggle between USB and LSB.',
      expectedObservation:
        'For USB, 1000 & 3000 Hz shift down to 950 & 2950 Hz. Switch to LSB and they shift up to 1050 & 3050 Hz.',
      explanation:
        'Because SSB has only one sideband, an LO offset Δf shifts every spectral component linearly (f_i − Δf for USB, f_i + Δf for LSB), altering harmonic ratios.',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_SSB_PARAMS,
          messageWaveform: 'composite',
          messageAmplitude: 1.0,
          messageFrequency: 1000,
          comp2Amplitude: 1.0,
          comp2Frequency: 3000,
          carrierFrequency: 15000,
          durationSec: 0.08,
          method: 'phase-shift',
          sideband: 'USB',
          loPhaseErrorDeg: 0,
          loFreqOffsetHz: 50,
          lpfCutoffHz: 5000,
          noiseEnabled: false,
        });
        setActiveTab('channel-rx');
      },
    },
    {
      id: 'ssb-exp-5',
      title: '5. Channel AWGN Noise & 50% Power / BW Savings',
      objective:
        'Observe SSB noise immunity and verify half-bandwidth (W) and half-power (P_SSB = ½ P_DSB) operation.',
      instructions:
        'Compare P_SSB vs P_DSB in telemetry and sweep Channel SNR between 8 dB and 35 dB.',
      expectedObservation:
        'B_SSB = W (50% reduction vs DSB-SC 2W) and P_SSB = 0.5·P_DSB; pre-detection noise bandwidth is also halved.',
      explanation:
        'Transmitting only one sideband halves occupied RF bandwidth and cuts transmitter power in half while preserving full baseband SNR.',
      apply: () => {
        setIsSteppingFrames(false);
        setInputSource('math');
        setParams({
          ...DEFAULT_SSB_PARAMS,
          noiseEnabled: true,
          channelGain: 0.75,
          channelSnrDb: 12,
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
            Single Sideband Suppressed Carrier (SSB-SC) Modulation and Demodulation
          </h1>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
            Explore how Single Sideband modulation reduces transmission bandwidth by 50% compared to
            DSB-SC by transmitting only the upper or lower sideband. Compare the filtering and
            phase-shift (Hilbert) generation methods and investigate coherent detection errors.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
            {(
              [
                { id: 'tx-spectrum', label: 'Transmitter & Sidebands' },
                { id: 'channel-rx', label: 'Channel & Receiver' },
                { id: 'all-plots', label: 'Plot Inspector (14)' },
              ] as { id: SsbViewTab; label: string }[]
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
              setParams(DEFAULT_SSB_PARAMS);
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
                        ] as { id: SsbMessageWaveform; label: string }[]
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
                      min={100}
                      max={3000}
                      step={50}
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
                          step={0.1}
                          unit="V"
                          decimals={2}
                          onChange={(v) => updateParam('comp2Amplitude', v)}
                        />
                        <ControlSlider
                          label="Tone 2 Frequency"
                          value={params.comp2Frequency}
                          min={200}
                          max={4000}
                          step={50}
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
                    freqRange={{ min: 150, max: 3000, step: 50 }}
                    amplitudeRange={{ min: 0.2, max: 4.0, step: 0.1 }}
                    label="Continuous-Time Message m(t)"
                  />
                )}

                <ControlSlider
                  label="Signal Duration (T)"
                  value={params.durationSec}
                  min={0.02}
                  max={0.2}
                  step={0.01}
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

          {/* B. Carrier & SSB Generation Method */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              B. Carrier &amp; SSB Generation
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="text-[11px] font-medium text-slate-600 mb-1">Sideband</div>
                <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
                  {(['USB', 'LSB'] as SsbSideband[]).map((sb) => (
                    <button
                      key={sb}
                      type="button"
                      onClick={() => updateParam('sideband', sb)}
                      className={`rounded py-1 text-xs font-semibold transition-colors ${
                        params.sideband === sb
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {sb}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-600 mb-1">Method</div>
                <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
                  {(
                    [
                      { id: 'filtering', label: 'Filter' },
                      { id: 'phase-shift', label: 'Hilbert' },
                    ] as { id: SsbGenerationMethod; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => updateParam('method', m.id)}
                      className={`rounded py-1 text-xs font-semibold transition-colors ${
                        params.method === m.id
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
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
              min={1000}
              max={24000}
              step={250}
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

            {params.method === 'filtering' ? (
              <div className="rounded-md border border-amber-200 bg-amber-50/50 p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-amber-900">
                    Bandpass Filter (Method 1)
                  </span>
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={params.autoAlignFilter}
                      onChange={(e) => updateParam('autoAlignFilter', e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Auto-align to fc</span>
                  </label>
                </div>

                {params.autoAlignFilter ? (
                  <ControlSlider
                    label="Passband Width"
                    value={params.bpfBandwidthHz}
                    min={150}
                    max={6000}
                    step={50}
                    unit="Hz"
                    decimals={0}
                    helperText={`Active BPF: ${metrics.effectiveBpfLowHz.toFixed(0)}–${metrics.effectiveBpfHighHz.toFixed(0)} Hz`}
                    onChange={(v) => updateParam('bpfBandwidthHz', v)}
                  />
                ) : (
                  <>
                    <ControlSlider
                      label="Manual BPF Low Cutoff"
                      value={params.bpfLowHz}
                      min={200}
                      max={26000}
                      step={50}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('bpfLowHz', v)}
                    />
                    <ControlSlider
                      label="Manual BPF High Cutoff"
                      value={params.bpfHighHz}
                      min={400}
                      max={30000}
                      step={50}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('bpfHighHz', v)}
                    />
                  </>
                )}

                <ControlSlider
                  label="Filter Transition Width"
                  value={params.bpfTransitionHz}
                  min={100}
                  max={1800}
                  step={50}
                  unit="Hz"
                  decimals={0}
                  helperText="Wider transitions demonstrate sideband leakage"
                  onChange={(v) => updateParam('bpfTransitionHz', v)}
                />
              </div>
            ) : (
              <div className="rounded-md border border-blue-200 bg-blue-50/40 p-3 space-y-2">
                <div className="text-[11px] font-semibold text-blue-900">
                  Phase-Shift / Hilbert Settings (Method 2)
                </div>
                <ControlSlider
                  label="Quadrature Phase-Shifter Error"
                  value={params.phaseShiftErrorDeg}
                  min={-45}
                  max={45}
                  step={1}
                  unit="deg"
                  decimals={0}
                  helperText="0° = ideal 90° cancellation; non-zero leaks opposite sideband"
                  onChange={(v) => updateParam('phaseShiftErrorDeg', v)}
                />
              </div>
            )}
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
              channelBandwidthHz={params.channelBandwidthHz ?? 3000}
              onChannelBandwidthHzChange={(v) => updateParam('channelBandwidthHz', v)}
              bwMinHz={inputSource === 'audio' ? 400 : 100}
              bwMaxHz={inputSource === 'audio' ? 12000 : 6000}
              bwStepHz={100}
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
              helperText={
                params.sideband === 'USB'
                  ? 'm̂ ∝ m·cosφ + m̂_H·sinφ'
                  : 'm̂ ∝ m·cosφ − m̂_H·sinφ'
              }
              onChange={(v) => updateParam('loPhaseErrorDeg', v)}
            />
            <ControlSlider
              label="LO Frequency Offset (Δf)"
              value={params.loFreqOffsetHz}
              min={-200}
              max={200}
              step={5}
              unit="Hz"
              decimals={0}
              helperText={
                metrics.shiftedTone2Hz !== null
                  ? `Shifted tones: ${metrics.shiftedTone1Hz.toFixed(0)} Hz & ${metrics.shiftedTone2Hz.toFixed(0)} Hz`
                  : `Shifted tone: ${metrics.shiftedTone1Hz.toFixed(0)} Hz`
              }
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
              min={150}
              max={7500}
              step={50}
              unit="Hz"
              decimals={0}
              onChange={(v) => updateParam('lpfCutoffHz', v)}
            />
          </div>
        </aside>

        {/* Right Interactive Visualization & Telemetry Stage */}
        <div className="space-y-5 lg:col-span-8">
          {/* Telemetry Grid */}
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-4">
            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                SSB BW / DSB BW
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {metrics.ssbBandwidthHz.toFixed(0)} / {metrics.dsbBandwidthHz.toFixed(0)} Hz (
                {metrics.bandwidthReductionPct.toFixed(0)}% red.)
              </div>
            </div>
            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                Sideband Suppression
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-emerald-700 tabular-nums">
                {metrics.sidebandSuppressionDb.toFixed(1)} dB ({metrics.activeSideband})
              </div>
            </div>
            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                P_SSB vs P_DSB
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {metrics.measuredSsbPowerW.toFixed(3)} W / {metrics.theoreticalDsbPowerW.toFixed(3)} W
              </div>
            </div>
            <div className="rounded-md bg-slate-50 p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                Residual Carrier at fc
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {metrics.residualCarrierV.toExponential(1)} V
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
                LO Phase / Shifted Tones
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                φ={metrics.phaseErrorDeg}° ·{' '}
                {metrics.shiftedTone2Hz !== null
                  ? `${metrics.shiftedTone1Hz.toFixed(0)} & ${metrics.shiftedTone2Hz.toFixed(0)} Hz`
                  : `${metrics.shiftedTone1Hz.toFixed(0)} Hz`}
              </div>
            </div>
          </div>

          {/* Media Playback / Video Frame Reconstruction Cards when Audio/Video active */}
          {inputSource === 'audio' && audioPlaybackResult && (
            <AudioPlaybackComparisonCard
              title="SSB-SC Audio Transmission & Coherent Playback Comparison (Up to 2.0 s)"
              subtitle={`Web Audio API → SSB-${params.sideband} (${params.method === 'filtering' ? 'BPF Filtering' : 'Hilbert Phase-Shift'}, fc = ${Math.max(4000, params.carrierFrequency)} Hz, W = ${audioBandwidthHz} Hz) → Channel → Coherent Product Demodulator + LPF`}
              channelLabel={audioChannel}
              recoveredLabel={`SSB-${params.sideband} Recovered Audio`}
              origUrl={origAudioUrl}
              recUrl={recAudioUrl}
              correlation={audioPlaybackResult.correlation}
              outputSnrDb={audioPlaybackResult.outputSnrDb}
              rmse={audioPlaybackResult.rmse}
            />
          )}

          {inputSource === 'video' && activeFrame && (
            <VideoTransmissionStageCard
              title="SSB-SC Video Frame Transmission, HTML5 Playback & Reconstruction"
              subtitle={
                extractionMode === 'temporal-roi'
                  ? `Temporal ROI (${roiX}, ${roiY}) r=${roiRadius} px across ${videoFrames.length} frames modulates the active SSB-${params.sideband} signal, while full-frame scanline reconstruction verifies spatial SSB recovery.`
                  : `Extracts ${extractionMode === 'horizontal' ? `row y=${scanPosition}` : `column x=${scanPosition}`} (${videoComponent}) and reconstructs the entire frame through SSB-${params.sideband} (${params.method}) modulation & coherent detection.`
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
              reconstructedLabel={`Reconstructed Frame (${params.sideband}, ${videoComponent === 'rgb' ? 'RGB' : 'Luminance'})`}
              frameMse={videoFrameResult?.mse}
              framePsnrDb={videoFrameResult?.psnrDb}
              frameCorrelation={videoFrameResult?.correlation}
            />
          )}

          {/* Tab 1: Transmitter & Sideband Analysis */}
          {activeTab === 'tx-spectrum' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5">
                <span className="text-xs text-slate-600">
                  <strong className="text-slate-900">
                    {params.method === 'filtering'
                      ? 'Bandpass Filtering Method: '
                      : 'Phase-Shift (Hilbert) Method: '}
                  </strong>
                  {params.method === 'filtering'
                    ? `Passes ${params.sideband} [${metrics.effectiveBpfLowHz.toFixed(0)}–${metrics.effectiveBpfHighHz.toFixed(0)} Hz] and suppresses the opposite sideband by ${metrics.sidebandSuppressionDb.toFixed(1)} dB.`
                    : `Cancels the unwanted sideband using m̂_H(t) = H{m(t)}; quadrature error ${params.phaseShiftErrorDeg}° yields ${metrics.sidebandSuppressionDb.toFixed(1)} dB suppression.`}
                </span>
                <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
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
                </div>
              </div>

              <PlotlyChart data={ssbSpectrumTraces} layout={ssbSpectrumLayout} height={310} />
              <PlotlyChart
                data={txSsbVsDsbTraces}
                layout={{
                  title: {
                    text: `SSB (${params.sideband}) Transmitted Waveform vs. DSB-SC Intermediate Signal`,
                  },
                  xaxis: {
                    title: { text: 'Time t (ms)' },
                    range: [0, Math.min(params.durationSec * 1000, Math.max(zoomedWindowMs * 2, 12))],
                  },
                  yaxis: { title: { text: 'Voltage (V)' } },
                }}
                height={270}
              />
              {params.method === 'phase-shift' ? (
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  <PlotlyChart
                    data={msgHilbertTraces}
                    layout={{
                      title: { text: 'Message m(t) & Hilbert Transform m̂_H(t)' },
                      xaxis: { title: { text: 'Time t (ms)' } },
                      yaxis: { title: { text: 'Amplitude (V)' } },
                    }}
                    height={250}
                  />
                  <PlotlyChart
                    data={iqBranchTraces}
                    layout={{
                      title: { text: 'Phase-Shift Modulator I & Q Branches' },
                      xaxis: {
                        title: { text: 'Time t (ms)' },
                        range: [0, Math.min(params.durationSec * 1000, Math.max(zoomedWindowMs * 2, 10))],
                      },
                      yaxis: { title: { text: 'Voltage (V)' } },
                    }}
                    height={250}
                  />
                </div>
              ) : (
                <PlotlyChart
                  data={msgHilbertTraces}
                  layout={{
                    title: { text: 'Baseband Message m(t) & Hilbert Transform m̂_H(t)' },
                    xaxis: { title: { text: 'Time t (ms)' } },
                    yaxis: { title: { text: 'Amplitude (V)' } },
                  }}
                  height={240}
                />
              )}
            </div>
          )}

          {/* Tab 2: 06. Communication Channel & 07. Coherent Receiver */}
          {activeTab === 'channel-rx' && (
            <div className="space-y-5">
              <ChannelAnalysisPanel
                title={`06. Communication Channel — SSB-${params.sideband} Passband Link`}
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
                  effectiveParams.carrierFrequency - Math.max(1500, metrics.messageBandwidthHz * 1.6)
                )}
                maxSpectrumFreqHz={Math.min(
                  metrics.sampleRateHz * 0.5,
                  effectiveParams.carrierFrequency + Math.max(1500, metrics.messageBandwidthHz * 1.6)
                )}
                txPowerW={metrics.measuredSsbPowerW}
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
                    07. Receiver Systems — SSB Coherent Demodulator &amp; LPF
                  </h3>
                  <p className="text-xs text-slate-500">
                    Product detector 2r(t)·c_LO(t), baseband LPF (cutoff {params.lpfCutoffHz} Hz, order {params.lpfOrder}), and {params.agcEnabled === false ? 'uncompensated' : 'AGC-normalized'} recovery.
                  </p>
                </div>
                <PlotlyChart
                  data={recoveryOverlayTraces}
                  layout={{
                    title: {
                      text: `Original m(t) vs. Recovered m̂(t) (φ = ${params.loPhaseErrorDeg}°, Δf = ${params.loFreqOffsetHz} Hz, ρ = ${metrics.correlation.toFixed(4)})`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' } },
                    yaxis: { title: { text: 'Amplitude (V)' } },
                  }}
                  height={290}
                />
                <PlotlyChart
                  data={recoveredSpecTraces}
                  layout={{
                    title: {
                      text: `Recovered Baseband Spectrum M_rec(f) vs. M(f) (Δf = ${params.loFreqOffsetHz} Hz frequency shift)`,
                    },
                    xaxis: {
                      title: { text: 'Frequency f (Hz)' },
                      range: [0, Math.max(4500, metrics.messageBandwidthHz * 1.6 + Math.abs(params.loFreqOffsetHz))],
                    },
                    yaxis: { title: { text: 'Amplitude (V)' } },
                  }}
                  height={280}
                />
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  <PlotlyChart
                    data={detectorStageTraces}
                    layout={{
                      title: { text: 'Product Detector Before & After LPF' },
                      xaxis: { title: { text: 'Time t (ms)' } },
                      yaxis: { title: { text: 'Voltage (V)' } },
                    }}
                    height={240}
                  />
                  <PlotlyChart
                    data={channelCompareTraces}
                    layout={{
                      title: { text: 'Channel Comparison: s_SSB(t) vs. r(t)' },
                      xaxis: {
                        title: { text: 'Time t (ms)' },
                        range: [0, Math.min(params.durationSec * 1000, Math.max(zoomedWindowMs * 2, 12))],
                      },
                      yaxis: { title: { text: 'Voltage (V)' } },
                    }}
                    height={240}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Tab 3: Plot Inspector for All 14 Required Plots */}
          {activeTab === 'all-plots' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
                <label
                  htmlFor="ssb-plot-selector"
                  className="text-xs font-semibold text-slate-900"
                >
                  Select Signal / Spectrum Plot (1–14):
                </label>
                <select
                  id="ssb-plot-selector"
                  value={selectedPlot}
                  onChange={(e) => setSelectedPlot(e.target.value as SsbSinglePlotKey)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"
                >
                  {SINGLE_PLOT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <PlotlyChart data={singlePlotConfig.data} layout={singlePlotConfig.layout} height={390} />
            </div>
          )}
        </div>
      </div>

      {/* Bottom Theory, Experiments & Test Suite Section */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            SSB-SC Guided Experiments, Verification Suite &amp; Theory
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
              title={`SSB-SC Verification Suite (${testReport.length} Test Cases)`}
              subtitle="Executed directly against simulateSsbSc(), simulateSsbScAudioPlayback(), and simulateSsbScVideoFrame() across CT signals, filtering & phase-shift generation, Hilbert transform, sideband suppression, transforms, audio playback, and video reconstruction."
              rows={testReport}
              onExecute={() => setTestReport(runSsbScTestSuite())}
              onReset={() => setTestReport(createNotTestedSsbReport())}
            />
          )}

          {bottomTab === 'theory' && (
            <div className="space-y-6">
              {/* Block Diagrams */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {/* 1. Filtering Method */}
                <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold text-slate-900 mb-3 flex items-center gap-1.5">
                    <Radio className="h-3.5 w-3.5 text-blue-600" />
                    1. Filtering Method Transmitter
                  </div>
                  <svg viewBox="0 0 420 130" className="w-full h-auto" role="img" aria-label="SSB Filtering Transmitter">
                    <rect x="8" y="25" width="76" height="40" rx="5" fill="#fff" stroke="#cbd5e1" />
                    <text x="46" y="49" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">m(t)</text>
                    <line x1="84" y1="45" x2="118" y2="45" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="118,41 125,45 118,49" fill="#475569" />

                    <circle cx="145" cy="45" r="18" fill="#eff6ff" stroke="#2563eb" strokeWidth="1.7" />
                    <text x="145" y="50" textAnchor="middle" fill="#1d4ed8" fontWeight="700" fontSize="14">×</text>
                    <rect x="102" y="84" width="86" height="28" rx="5" fill="#fff" stroke="#cbd5e1" />
                    <text x="145" y="102" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="9.5">Ac cos(2πfct)</text>
                    <line x1="145" y1="84" x2="145" y2="66" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="141,69 145,63 149,69" fill="#475569" />

                    <line x1="163" y1="45" x2="195" y2="45" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="195,41 202,45 195,49" fill="#475569" />

                    <rect x="204" y="23" width="102" height="44" rx="5" fill="#fffbeb" stroke="#d97706" strokeWidth="1.5" />
                    <text x="255" y="42" textAnchor="middle" fill="#92400e" fontWeight="600" fontSize="10.5">Sideband BPF</text>
                    <text x="255" y="57" textAnchor="middle" fill="#b45309" fontSize="9">Select USB or LSB</text>

                    <line x1="306" y1="45" x2="335" y2="45" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="335,41 342,45 335,49" fill="#475569" />

                    <rect x="344" y="23" width="68" height="44" rx="5" fill="#fff" stroke="#2563eb" />
                    <text x="378" y="42" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">s_SSB(t)</text>
                    <text x="378" y="57" textAnchor="middle" fill="#0e7490" fontSize="9">BW = W</text>
                  </svg>
                </div>

                {/* 2. Phase-Shift Method */}
                <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold text-slate-900 mb-3 flex items-center gap-1.5">
                    <Waves className="h-3.5 w-3.5 text-cyan-600" />
                    2. Phase-Shift (Hilbert) Transmitter
                  </div>
                  <svg viewBox="0 0 420 155" className="w-full h-auto" role="img" aria-label="SSB Phase-Shift Transmitter">
                    <rect x="8" y="55" width="55" height="36" rx="5" fill="#fff" stroke="#cbd5e1" />
                    <text x="35" y="77" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">m(t)</text>
                    <line x1="63" y1="73" x2="88" y2="73" stroke="#475569" strokeWidth="1.5" />
                    <line x1="88" y1="30" x2="88" y2="116" stroke="#475569" strokeWidth="1.5" />

                    {/* Top I branch */}
                    <line x1="88" y1="30" x2="210" y2="30" stroke="#475569" strokeWidth="1.5" />
                    <circle cx="228" cy="30" r="15" fill="#eff6ff" stroke="#2563eb" strokeWidth="1.5" />
                    <text x="228" y="34" textAnchor="middle" fill="#1d4ed8" fontWeight="700" fontSize="13">×</text>
                    <text x="228" y="10" textAnchor="middle" fill="#475569" fontSize="9">(Ac/2)cos(ωct)</text>

                    {/* Bottom Q branch */}
                    <line x1="88" y1="116" x2="112" y2="116" stroke="#475569" strokeWidth="1.5" />
                    <rect x="114" y="98" width="76" height="36" rx="5" fill="#fff" stroke="#d97706" />
                    <text x="152" y="114" textAnchor="middle" fill="#92400e" fontWeight="600" fontSize="9.5">Hilbert −90°</text>
                    <text x="152" y="127" textAnchor="middle" fill="#b45309" fontSize="9">m̂_H(t)</text>
                    <line x1="190" y1="116" x2="213" y2="116" stroke="#475569" strokeWidth="1.5" />
                    <circle cx="228" cy="116" r="15" fill="#eff6ff" stroke="#2563eb" strokeWidth="1.5" />
                    <text x="228" y="120" textAnchor="middle" fill="#1d4ed8" fontWeight="700" fontSize="13">×</text>
                    <text x="228" y="146" textAnchor="middle" fill="#475569" fontSize="9">(Ac/2)sin(ωct)</text>

                    {/* Summer */}
                    <line x1="243" y1="30" x2="295" y2="30" stroke="#475569" strokeWidth="1.5" />
                    <line x1="295" y1="30" x2="295" y2="55" stroke="#475569" strokeWidth="1.5" />
                    <line x1="243" y1="116" x2="295" y2="116" stroke="#475569" strokeWidth="1.5" />
                    <line x1="295" y1="116" x2="295" y2="91" stroke="#475569" strokeWidth="1.5" />

                    <circle cx="295" cy="73" r="17" fill="#ecfdf5" stroke="#059669" strokeWidth="1.7" />
                    <text x="295" y="77" textAnchor="middle" fill="#047857" fontWeight="700" fontSize="12">∓</text>

                    <line x1="312" y1="73" x2="340" y2="73" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="340,69 347,73 340,77" fill="#475569" />
                    <rect x="349" y="51" width="65" height="44" rx="5" fill="#fff" stroke="#2563eb" />
                    <text x="381" y="70" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">s_SSB(t)</text>
                    <text x="381" y="84" textAnchor="middle" fill="#0e7490" fontSize="8.5">−USB / +LSB</text>
                  </svg>
                </div>

                {/* 3. Coherent Receiver */}
                <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold text-slate-900 mb-3 flex items-center gap-1.5">
                    <Activity className="h-3.5 w-3.5 text-emerald-600" />
                    3. SSB Coherent Receiver
                  </div>
                  <svg viewBox="0 0 420 130" className="w-full h-auto" role="img" aria-label="SSB Coherent Receiver">
                    <rect x="8" y="25" width="76" height="40" rx="5" fill="#fff" stroke="#cbd5e1" />
                    <text x="46" y="43" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">Rx r(t)</text>
                    <text x="46" y="57" textAnchor="middle" fill="#64748b" fontSize="8.5">g·s_SSB+n</text>

                    <line x1="84" y1="45" x2="112" y2="45" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="112,41 119,45 112,49" fill="#475569" />

                    <circle cx="139" cy="45" r="18" fill="#ecfdf5" stroke="#059669" strokeWidth="1.7" />
                    <text x="139" y="50" textAnchor="middle" fill="#047857" fontWeight="700" fontSize="14">×</text>
                    <rect x="84" y="84" width="110" height="28" rx="5" fill="#fff" stroke="#cbd5e1" />
                    <text x="139" y="102" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="9">2cos(2π(fc+Δf)t+φ)</text>
                    <line x1="139" y1="84" x2="139" y2="66" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="135,69 139,63 143,69" fill="#475569" />

                    <line x1="157" y1="45" x2="195" y2="45" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="195,41 202,45 195,49" fill="#475569" />

                    <rect x="204" y="23" width="90" height="44" rx="5" fill="#fff" stroke="#cbd5e1" />
                    <text x="249" y="42" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">Low-Pass Filter</text>
                    <text x="249" y="57" textAnchor="middle" fill="#64748b" fontSize="8.5">Removes 2fc</text>

                    <line x1="294" y1="45" x2="322" y2="45" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="322,41 329,45 322,49" fill="#475569" />

                    <rect x="331" y="23" width="82" height="44" rx="5" fill="#fff" stroke="#059669" />
                    <text x="372" y="42" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10">m̂_lpf(t)</text>
                    <text x="372" y="57" textAnchor="middle" fill="#047857" fontSize="8.5">(Ac/2)[m·cosφ±m̂·sinφ]</text>
                  </svg>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 text-xs leading-relaxed">
                <div className="space-y-3 lg:col-span-7">
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2">
                    <h3 className="font-semibold text-slate-900">
                      Core Chapter 2 SSB-SC Equations &amp; Bandwidth/Power Comparison
                    </h3>
                    <div className="font-mono text-slate-900 space-y-1">
                      <div>USB Time Signal: s_USB(t) = (Ac/2) [m(t)cos(2πfct) − m̂_H(t)sin(2πfct)]</div>
                      <div>LSB Time Signal: s_LSB(t) = (Ac/2) [m(t)cos(2πfct) + m̂_H(t)sin(2πfct)]</div>
                      <div>Bandwidth: B_SSB = W  vs.  B_DSB = 2W  (50% bandwidth savings)</div>
                      <div>Power: P_SSB = (Ac² / 4) Pm  vs.  P_DSB = (Ac² / 2) Pm  (50% Tx power)</div>
                      <div>Coherent Phase Error: m̂_lpf(t) = (Ac/2) [m(t)cosφ ± m̂_H(t)sinφ]</div>
                      <div>Frequency Offset Δf: USB → |f_i − Δf|,  LSB → |f_i + Δf|</div>
                    </div>
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-1.5 text-slate-700">
                    <h3 className="font-semibold text-slate-900">
                      Practical Filter Limitations &amp; Engineering Applications
                    </h3>
                    <p>
                      The filtering method struggles when m(t) contains energy near DC (0 Hz), because
                      the USB and LSB meet at fc with zero transition band. Speech telephony solves
                      this naturally because human speech carries negligible power below 300 Hz, leaving
                      a 600 Hz guard band for practical crystal/mechanical filters.
                    </p>
                    <p>
                      Engineering applications include long-distance HF maritime/aeronautical/amateur
                      voice communications, legacy Frequency-Division Multiplexing (FDM) telephone
                      trunks, and narrowband VHF/UHF telemetry links.
                    </p>
                  </div>
                </div>

                <div className="lg:col-span-5 space-y-2 divide-y divide-slate-200 rounded-md border border-slate-200 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    SSB vs. DSB-SC Tradeoff Summary
                  </h3>
                  <div className="pt-2">
                    <strong className="text-slate-900">Bandwidth Efficiency:</strong> SSB occupies
                    exactly B = W, doubling the number of channels in a fixed RF allocation compared
                    with DSB-SC (2W).
                  </div>
                  <div className="pt-2">
                    <strong className="text-slate-900">Phase Error Sensitivity:</strong> Unlike
                    DSB-SC (which nulls at φ = ±90°), SSB converts phase error into linear Hilbert
                    phase distortion — tolerable in speech, but disruptive to square/pulse shapes.
                  </div>
                  <div className="pt-2">
                    <strong className="text-slate-900">Frequency Error Sensitivity:</strong> Even a
                    small Δf (e.g., 50 Hz) shifts every output harmonic, producing characteristic
                    pitch distortion ("Donald Duck" effect) on voice and audio.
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
