import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  FlaskConical,
  GitCompare,
  Radio,
  RefreshCw,
  RotateCcw,
  Waves,
  XCircle,
} from 'lucide-react';
import type { Data } from 'plotly.js';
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
import { PmFmComparisonPanel } from '../components/PmFmComparisonPanel';
import { TestReportPanel } from '../components/TestReportPanel';
import {
  evaluateArmstrongDesign,
  KNOWN_J0_NULL_BETAS,
  type ArmstrongDesignInput,
} from '../dsp/angleMod';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
  type CtMessageConfig,
} from '../dsp/ctMessageAdapter';
import type { LabTestReportRow } from '../dsp/dsbScTests';
import {
  simulateFm,
  simulateFmAudioPlayback,
  simulateFmVideoFrame,
  solveFmParameters,
  type FmControlMode,
  type FmDetectorType,
  type FmGenerationMethod,
  type FmMessageWaveform,
  type FmParams,
} from '../dsp/fm';
import { createNotTestedFmReport, runFmTestSuite } from '../dsp/fmTests';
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
import type { WindowType } from '../dsp/types';
import { createWavBlobFromMono } from '../dsp/webAudio';

export const DEFAULT_FM_PARAMS: FmParams = {
  messageWaveform: 'cosine',
  messageAmplitude: 1.5,
  messageFrequency: 25,
  messagePhaseDeg: 0,
  comp2Amplitude: 0.75,
  comp2Frequency: 60,
  comp2PhaseDeg: 0,
  durationSec: 0.16,
  rawMessageSamples: null,
  carrierAmplitude: 2.0,
  carrierFrequency: 800,
  carrierPhaseDeg: 0,
  kf: 60,
  txMethod: 'direct-vco',
  vcoDriftHz: 0,
  armstrongMultiplier: 6,
  channelMode: 'impaired',
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 28,
  channelFreqOffsetHz: 0,
  channelPhaseDisturbanceDeg: 0,
  channelBandwidthEnabled: false,
  channelBandwidthHz: 1200,
  channelFreqSelectiveEnabled: false,
  channelFreqSelectiveTiltDb: 0,
  channelFreqSelectiveNotchDepthDb: 0,
  noiseSeed: 42,
  limiterEnabled: true,
  activeDetector: 'pll',
  pllBandwidthHz: 220,
  pllLoopGain: 1.3,
  pllTrackingRangeHz: 350,
  lpfCutoffHz: 140,
  windowType: 'hann',
};

const DEFAULT_ARMSTRONG_DESIGN: ArmstrongDesignInput = {
  targetCarrierHz: 96e6,
  targetMaxDeviationHz: 75e3,
  maxAudioBandwidthHz: 15e3,
  initialCarrierHz: 200e3,
  initialBeta: 0.02,
  n1: 25,
  mixerLoHz: 14.6e6,
  mixerMode: 'difference',
  n2: 10,
};

type FmViewTab = 'tx' | 'spectrum' | 'arch' | 'channel' | 'rx' | 'compare';

function toDbArray(arr: Float64Array): number[] {
  return Array.from(arr, (v) => 20 * Math.log10(Math.max(v, 1e-6)));
}

export function FmLab() {
  const [inputSource, setInputSource] = useState<LabInputSource>('math');
  const [mathMode, setMathMode] = useState<'classic' | 'ct'>('classic');
  const [ctConfig, setCtConfig] = useState<CtMessageConfig>(() => ({
    ...DEFAULT_CT_MESSAGE_CONFIG,
    amplitude: 1.5,
    frequencyHz: 25,
    durationSec: 0.16,
  }));
  const [params, setParams] = useState<FmParams>(DEFAULT_FM_PARAMS);
  const [controlMode, setControlMode] = useState<FmControlMode>('direct');
  const [targetBetaF, setTargetBetaF] = useState<number>(3.6);
  const [targetDeltaFHz, setTargetDeltaFHz] = useState<number>(90);
  const [syncZoomAllPlots, setSyncZoomAllPlots] = useState<boolean>(false);
  const [viewTab, setViewTab] = useState<FmViewTab>('tx');
  const [bottomTab, setBottomTab] = useState<'experiments' | 'tests' | 'theory'>('experiments');
  const [spectrumDomain, setSpectrumDomain] = useState<'double' | 'single'>('double');
  const [spectrumScale, setSpectrumScale] = useState<'linear' | 'db'>('linear');
  const [zoomPercent, setZoomPercent] = useState(35);
  const [armstrongDesign, setArmstrongDesign] =
    useState<ArmstrongDesignInput>(DEFAULT_ARMSTRONG_DESIGN);
  const [testReport, setTestReport] = useState<LabTestReportRow[]>(() => createNotTestedFmReport());
  const [activeExpId, setActiveExpId] = useState<string | null>(null);

  // Audio Input State
  const [audioData, setAudioData] = useState<MultiChannelAudioData>(() =>
    generateSyntheticStereoTestAudio(44100, 1.5)
  );
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [audioStartSec, setAudioStartSec] = useState(0.05);
  const [audioIntervalSec, setAudioIntervalSec] = useState(0.04);
  const [audioBandwidthHz, setAudioBandwidthHz] = useState(1800);
  const [audioGain, setAudioGain] = useState(1.0);
  const [audioNormalize, setAudioNormalize] = useState(true);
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
    setTestReport(runFmTestSuite());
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

  const audioClip = useMemo(
    () => extractAudioInterval(audioData, audioChannel, audioStartSec, audioIntervalSec, 4096),
    [audioData, audioChannel, audioStartSec, audioIntervalSec]
  );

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

  const activeAm =
    inputSource === 'math' && mathMode === 'ct' ? ctConfig.amplitude : params.messageAmplitude;
  const activeFm =
    inputSource === 'math' && mathMode === 'ct' ? ctConfig.frequencyHz : params.messageFrequency;

  const solvedFm = useMemo(
    () =>
      solveFmParameters({
        mode: inputSource === 'math' ? controlMode : 'direct',
        messageAmplitude: activeAm,
        messageFrequency: activeFm,
        kf: params.kf,
        targetBetaF,
        targetDeltaFHz,
      }),
    [inputSource, controlMode, activeAm, activeFm, params.kf, targetBetaF, targetDeltaFHz]
  );

  const effectiveParams = useMemo<FmParams>(() => {
    const resolvedKf = solvedFm.kf;
    if (inputSource === 'audio') {
      return {
        ...params,
        kf: resolvedKf,
        rawMessageSamples: audioClip.rawSamples,
        rawMessageSampleRate: audioData.sampleRate,
        messageBandwidthHz: audioBandwidthHz,
        audioGain,
        audioNormalize,
        durationSec: audioIntervalSec,
      };
    }
    if (inputSource === 'video' && videoExtracted) {
      return {
        ...params,
        kf: resolvedKf,
        carrierFrequency: Math.max(500, params.carrierFrequency),
        messageBandwidthHz: videoBandwidthHz,
        durationSec: 0.25,
        rawMessageSamples: Float64Array.from(videoExtracted.samples),
      };
    }
    if (inputSource === 'math' && mathMode === 'ct') {
      const fsCt = 16000;
      const ctGen = generateCtMessageSamples(ctConfig, fsCt, params.durationSec);
      return {
        ...params,
        kf: resolvedKf,
        messageAmplitude: ctConfig.amplitude,
        messageFrequency: ctConfig.frequencyHz,
        messageBandwidthHz: ctGen.bandwidthHz,
        durationSec: params.durationSec,
        rawMessageSamples: ctGen.samples,
        rawMessageSampleRate: fsCt,
        audioNormalize: false,
        audioGain: 1.0,
      };
    }
    return {
      ...params,
      kf: resolvedKf,
      rawMessageSamples: null,
    };
  }, [
    inputSource,
    mathMode,
    ctConfig,
    params,
    solvedFm.kf,
    audioClip.rawSamples,
    audioData.sampleRate,
    audioBandwidthHz,
    audioGain,
    audioNormalize,
    audioIntervalSec,
    videoExtracted,
    videoBandwidthHz,
  ]);

  const sim = useMemo(() => simulateFm(effectiveParams), [effectiveParams]);
  const armstrongCalc = useMemo(
    () => evaluateArmstrongDesign(armstrongDesign),
    [armstrongDesign]
  );

  const audioPlayback = useMemo(() => {
    if (inputSource !== 'audio') return null;
    const channelArr = getAudioChannelArray(audioData, audioChannel);
    return simulateFmAudioPlayback(channelArr, audioData.sampleRate, {
      kf: effectiveParams.kf,
      carrierAmplitude: params.carrierAmplitude,
      carrierFrequency: Math.max(8000, params.carrierFrequency),
      messageBandwidthHz: audioBandwidthHz,
      channelGain: params.channelGain,
      noiseEnabled: params.noiseEnabled,
      channelSnrDb: params.channelSnrDb,
      channelFreqOffsetHz: params.channelFreqOffsetHz,
      channelPhaseDisturbanceDeg: params.channelPhaseDisturbanceDeg,
      limiterEnabled: params.limiterEnabled,
      detector: params.activeDetector,
      pllBandwidthHz: Math.max(1800, params.pllBandwidthHz),
      pllLoopGain: params.pllLoopGain,
      pllTrackingRangeHz: Math.max(2500, params.pllTrackingRangeHz),
      lpfCutoffHz: Math.max(audioBandwidthHz * 1.15, params.lpfCutoffHz),
      maxDurationSec: 1.25,
      noiseSeed: params.noiseSeed,
    });
  }, [
    inputSource,
    audioData,
    audioChannel,
    params.kf,
    params.carrierAmplitude,
    params.carrierFrequency,
    audioBandwidthHz,
    params.channelGain,
    params.noiseEnabled,
    params.channelSnrDb,
    params.channelFreqOffsetHz,
    params.channelPhaseDisturbanceDeg,
    params.limiterEnabled,
    params.activeDetector,
    params.pllBandwidthHz,
    params.pllLoopGain,
    params.pllTrackingRangeHz,
    params.lpfCutoffHz,
    params.noiseSeed,
  ]);

  useEffect(() => {
    if (!audioPlayback) {
      setOrigAudioUrl(null);
      setRecAudioUrl(null);
      return;
    }
    const origBlob = createWavBlobFromMono(
      Float32Array.from(audioPlayback.originalAudio),
      audioPlayback.sampleRate
    );
    const recBlob = createWavBlobFromMono(
      Float32Array.from(audioPlayback.recoveredAudio),
      audioPlayback.sampleRate
    );
    const oUrl = URL.createObjectURL(origBlob);
    const rUrl = URL.createObjectURL(recBlob);
    setOrigAudioUrl(oUrl);
    setRecAudioUrl(rUrl);
    return () => {
      URL.revokeObjectURL(oUrl);
      URL.revokeObjectURL(rUrl);
    };
  }, [audioPlayback]);

  const videoFrameResult = useMemo(() => {
    if (inputSource !== 'video' || !activeFrame) return null;
    const comp = videoComponent === 'rgb' ? 'rgb' : 'luminance';
    return simulateFmVideoFrame(activeFrame, comp, {
      kf: effectiveParams.kf,
      carrierAmplitude: params.carrierAmplitude,
      carrierFrequency: Math.max(600, params.carrierFrequency),
      messageBandwidthHz: videoBandwidthHz,
      channelGain: params.channelGain,
      noiseEnabled: params.noiseEnabled,
      channelSnrDb: params.channelSnrDb,
      channelFreqOffsetHz: params.channelFreqOffsetHz,
      channelPhaseDisturbanceDeg: params.channelPhaseDisturbanceDeg,
      limiterEnabled: params.limiterEnabled,
      detector: params.activeDetector,
      pllBandwidthHz: Math.max(120, params.pllBandwidthHz),
      pllLoopGain: params.pllLoopGain,
      pllTrackingRangeHz: Math.max(150, params.pllTrackingRangeHz),
      lpfCutoffHz: Math.max(40, params.lpfCutoffHz),
      scanDurationSec: 0.1,
      noiseSeed: params.noiseSeed + selectedFrameIdx * 97,
    });
  }, [
    inputSource,
    activeFrame,
    videoComponent,
    videoBandwidthHz,
    selectedFrameIdx,
    params.kf,
    params.carrierAmplitude,
    params.carrierFrequency,
    params.channelGain,
    params.noiseEnabled,
    params.channelSnrDb,
    params.channelFreqOffsetHz,
    params.channelPhaseDisturbanceDeg,
    params.limiterEnabled,
    params.activeDetector,
    params.pllBandwidthHz,
    params.pllLoopGain,
    params.pllTrackingRangeHz,
    params.lpfCutoffHz,
    params.noiseSeed,
  ]);

  const handleSelectInputSource = (mode: LabInputSource) => {
    setIsSteppingFrames(false);
    setInputSource(mode);
    setActiveExpId(null);
    if (mode === 'audio') {
      setParams((p) => ({
        ...p,
        messageAmplitude: 1.0,
        carrierFrequency: 12000,
        kf: 1200,
        pllBandwidthHz: 3200,
        pllTrackingRangeHz: 4500,
        lpfCutoffHz: 2200,
        durationSec: audioIntervalSec,
      }));
    } else if (mode === 'video') {
      setParams((p) => ({
        ...p,
        messageAmplitude: 1.0,
        carrierFrequency: 1100,
        kf: 140,
        pllBandwidthHz: 260,
        pllTrackingRangeHz: 400,
        lpfCutoffHz: 220,
        durationSec: 0.25,
      }));
    } else {
      setParams((p) => ({
        ...DEFAULT_FM_PARAMS,
        channelGain: p.channelGain,
        noiseEnabled: p.noiseEnabled,
        channelSnrDb: p.channelSnrDb,
      }));
    }
  };

  const handleUploadAudio = async (file: File) => {
    setAudioError(null);
    try {
      const decoded = await decodeMultiChannelAudioFile(file);
      setAudioData(decoded);
      setAudioStartSec(0);
      setAudioIntervalSec(Math.min(0.05, Math.max(0.02, decoded.durationSec * 0.2)));
      if (decoded.channels < 2 && audioChannel === 'right') setAudioChannel('mono');
      handleSelectInputSource('audio');
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Failed to decode audio file.');
    }
  };

  const handleLoadSampleAudio = () => {
    setAudioError(null);
    setAudioData(generateSyntheticStereoTestAudio(44100, 1.5));
    setAudioStartSec(0.05);
    setAudioIntervalSec(0.04);
    handleSelectInputSource('audio');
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
      handleSelectInputSource('video');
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
    handleSelectInputSource('video');
  };

  const runGuidedExperiment = (id: string) => {
    setIsSteppingFrames(false);
    setActiveExpId(id);
    if (id === 'tx-audio') {
      handleSelectInputSource('audio');
      setViewTab('rx');
      return;
    }

    setInputSource('math');
    setMathMode('classic');
    setControlMode('direct');
    switch (id) {
      case 'tx-kf':
        setParams({ ...DEFAULT_FM_PARAMS, kf: 100, messageAmplitude: 1.5, carrierFrequency: 900 });
        setViewTab('tx');
        break;
      case 'tx-am':
        setParams({ ...DEFAULT_FM_PARAMS, kf: 60, messageAmplitude: 2.5, messageFrequency: 25 });
        setViewTab('tx');
        break;
      case 'tx-fm':
        setParams({
          ...DEFAULT_FM_PARAMS,
          kf: 60,
          messageAmplitude: 1.5,
          messageFrequency: 75,
          carrierFrequency: 900,
          lpfCutoffHz: 180,
        });
        setViewTab('spectrum');
        break;
      case 'tx-bessel':
        setParams({
          ...DEFAULT_FM_PARAMS,
          messageWaveform: 'cosine',
          messageAmplitude: 1.0,
          messageFrequency: 50,
          kf: KNOWN_J0_NULL_BETAS[0] * 50,
          carrierFrequency: 900,
          durationSec: 0.2,
        });
        setViewTab('spectrum');
        break;
      case 'tx-armstrong':
        setParams({ ...DEFAULT_FM_PARAMS, txMethod: 'armstrong', armstrongMultiplier: 8 });
        setArmstrongDesign(DEFAULT_ARMSTRONG_DESIGN);
        setViewTab('arch');
        break;
      case 'rx-slope':
        setParams({ ...DEFAULT_FM_PARAMS, activeDetector: 'slope', noiseEnabled: false });
        setViewTab('rx');
        break;
      case 'rx-balanced':
        setParams({ ...DEFAULT_FM_PARAMS, activeDetector: 'balanced', noiseEnabled: false });
        setViewTab('rx');
        break;
      case 'rx-quad':
        setParams({ ...DEFAULT_FM_PARAMS, activeDetector: 'quadrature', noiseEnabled: false });
        setViewTab('rx');
        break;
      case 'rx-pll':
        setParams({ ...DEFAULT_FM_PARAMS, activeDetector: 'pll', noiseEnabled: false });
        setViewTab('rx');
        break;
      case 'rx-limiter':
        setParams({
          ...DEFAULT_FM_PARAMS,
          channelGain: 0.45,
          noiseEnabled: true,
          channelSnrDb: 16,
          limiterEnabled: true,
          activeDetector: 'pll',
        });
        setViewTab('rx');
        break;
      case 'rx-threshold':
        setParams({
          ...DEFAULT_FM_PARAMS,
          kf: 80,
          noiseEnabled: true,
          channelSnrDb: 4,
          limiterEnabled: true,
          activeDetector: 'pll',
        });
        setViewTab('rx');
        break;
    }
  };

  const timeMs = useMemo(() => Array.from(sim.t, (v) => v * 1000), [sim.t]);
  const totalMs = sim.t[sim.t.length - 1] * 1000;
  const zoomMaxMs = Math.max(5, (totalMs * zoomPercent) / 100);
  const plotXRange = syncZoomAllPlots ? [0, zoomMaxMs] : [0, totalMs];

  const specFreqs = useMemo(
    () =>
      Array.from(
        spectrumDomain === 'double' ? sim.spectrumFm.freqsDouble : sim.spectrumFm.freqsSingle
      ),
    [sim.spectrumFm, spectrumDomain]
  );

  const specFmMag = useMemo(() => {
    const src = spectrumDomain === 'double' ? sim.spectrumFm.ampDouble : sim.spectrumFm.ampSingle;
    return spectrumScale === 'db' ? toDbArray(src) : Array.from(src);
  }, [sim.spectrumFm, spectrumDomain, spectrumScale]);

  const specNbMag = useMemo(() => {
    const src =
      spectrumDomain === 'double'
        ? sim.spectrumNarrowbandApprox.ampDouble
        : sim.spectrumNarrowbandApprox.ampSingle;
    return spectrumScale === 'db' ? toDbArray(src) : Array.from(src);
  }, [sim.spectrumNarrowbandApprox, spectrumDomain, spectrumScale]);

  const detectorStageData: { title: string; data: Data[]; xTitle: string; yTitle: string } = useMemo(() => {
    if (params.activeDetector === 'slope') {
      return {
        title: 'Slope Detector Stage: Off-Tuned LC Skirt H(f) (FM → AM Envelope Conversion)',
        data: [
          {
            x: Array.from(sim.slopeFilterFreqs),
            y: Array.from(sim.slopeFilterMag),
            type: 'scatter',
            mode: 'lines',
            name: 'Bandpass Skirt |H(f)|',
            line: { color: '#2563eb', width: 2 },
          },
          {
            x: [params.carrierFrequency, params.carrierFrequency],
            y: [0, 1],
            type: 'scatter',
            mode: 'lines',
            name: `Carrier fc = ${params.carrierFrequency} Hz`,
            line: { color: '#dc2626', width: 1.5, dash: 'dash' },
          },
        ],
        xTitle: 'Frequency (Hz)',
        yTitle: 'Filter Gain |H(f)|',
      };
    }
    if (params.activeDetector === 'balanced') {
      return {
        title: 'Balanced Discriminator: Upper Tank Envelope − Lower Tank Envelope',
        data: [
          {
            x: timeMs,
            y: Array.from(sim.balancedUpperBranch),
            type: 'scatter',
            mode: 'lines',
            name: 'Upper Tank Envelope',
            line: { color: '#2563eb', width: 1.5 },
          },
          {
            x: timeMs,
            y: Array.from(sim.balancedLowerBranch),
            type: 'scatter',
            mode: 'lines',
            name: 'Lower Tank Envelope',
            line: { color: '#f59e0b', width: 1.5 },
          },
          {
            x: timeMs,
            y: Array.from(sim.balancedCombined),
            type: 'scatter',
            mode: 'lines',
            name: 'Balanced Differential Output',
            line: { color: '#059669', width: 2 },
          },
        ],
        xTitle: 'Time t (ms)',
        yTitle: 'Amplitude (V)',
      };
    }
    if (params.activeDetector === 'quadrature') {
      return {
        title: 'Quadrature Detector: 90° Tank Phase-Shifted Multiplier & LPF Output',
        data: [
          {
            x: timeMs,
            y: Array.from(sim.quadLpfOut),
            type: 'scatter',
            mode: 'lines',
            name: 'Quadrature Phase-Slope LPF Output',
            line: { color: '#7c3aed', width: 2 },
          },
        ],
        xTitle: 'Time t (ms)',
        yTitle: 'Detector Output (V)',
      };
    }
    return {
      title: `PLL FM Detector: Loop Filter Frequency Control (${sim.metrics.pllLocked ? 'LOCKED' : 'UNLOCKED'}, Err = ${sim.metrics.pllTrackingErrorRadRms.toFixed(4)} rad)`,
      data: [
        {
          x: timeMs,
          y: Array.from(sim.freqDeviationHz),
          type: 'scatter',
          mode: 'lines',
          name: 'Tx Freq Deviation kf·m(t) (Hz)',
          line: { color: '#0f172a', width: 2 },
        },
        {
          x: timeMs,
          y: Array.from(sim.pllLoopFilterOutHz),
          type: 'scatter',
          mode: 'lines',
          name: 'PLL Loop Filter Control Δf̂_VCO(t) (Hz)',
          line: { color: '#059669', width: 1.9, dash: 'dash' },
        },
      ],
      xTitle: 'Time t (ms)',
      yTitle: 'Frequency Offset (Hz)',
    };
  }, [params.activeDetector, params.carrierFrequency, sim, timeMs]);

  const allDetectorsOverlay: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(sim.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Original m(t)',
        line: { color: '#0f172a', width: 2.2 },
      },
      {
        x: timeMs,
        y: Array.from(sim.recoveredSlope),
        type: 'scatter',
        mode: 'lines',
        name: 'Slope',
        line: { color: '#f59e0b', width: 1.3 },
      },
      {
        x: timeMs,
        y: Array.from(sim.recoveredBalanced),
        type: 'scatter',
        mode: 'lines',
        name: 'Balanced',
        line: { color: '#2563eb', width: 1.4, dash: 'dot' },
      },
      {
        x: timeMs,
        y: Array.from(sim.recoveredQuadrature),
        type: 'scatter',
        mode: 'lines',
        name: 'Quadrature',
        line: { color: '#7c3aed', width: 1.4, dash: 'dashdot' },
      },
      {
        x: timeMs,
        y: Array.from(sim.recoveredPll),
        type: 'scatter',
        mode: 'lines',
        name: 'PLL FM',
        line: { color: '#059669', width: 2, dash: 'dash' },
      },
    ],
    [timeMs, sim]
  );

  const telemetryCards = [
    { label: 'Message BW W', value: `${sim.metrics.messageBandwidthHz.toFixed(0)} Hz` },
    { label: 'Carrier Amp Ac', value: `${sim.metrics.carrierAmplitudeV.toFixed(2)} V` },
    { label: 'Carrier Freq fc', value: `${sim.metrics.carrierFrequencyHz.toFixed(0)} Hz` },
    { label: 'Sensitivity kf', value: `${sim.metrics.kfHzPerV.toFixed(1)} Hz/V` },
    { label: 'Peak Freq Δf', value: `${sim.metrics.peakFrequencyDeviationHz.toFixed(1)} Hz` },
    {
      label: 'Mod Index βf',
      value: `${sim.metrics.fmModulationIndex.toFixed(3)} (${sim.metrics.isNarrowband ? 'NBFM' : 'WBFM'})`,
    },
    { label: 'Dev Ratio D', value: sim.metrics.deviationRatioD.toFixed(3) },
    { label: 'Carson BW B_FM', value: `${sim.metrics.carsonBandwidthHz.toFixed(1)} Hz` },
    { label: 'Measured BW', value: `${sim.metrics.measuredBandwidthHz.toFixed(1)} Hz` },
    {
      label: 'Channel SNR',
      value: Number.isFinite(sim.metrics.measuredChannelSnrDb)
        ? `${sim.metrics.measuredChannelSnrDb.toFixed(1)} dB`
        : '∞ (Clean)',
    },
    {
      label: 'Limiter Env Var',
      value: `${sim.metrics.envelopeBeforeLimiterVarPct.toFixed(1)}% → ${sim.metrics.envelopeAfterLimiterVarPct.toFixed(1)}%`,
    },
    {
      label: 'Active Detector',
      value: params.activeDetector.toUpperCase(),
    },
    {
      label: 'Output SNR / MSE',
      value: `${sim.metrics.recoveredSnrDb.toFixed(1)} dB / ${sim.metrics.mseV2.toExponential(1)}`,
    },
    { label: 'Correlation ρ', value: sim.metrics.correlation.toFixed(5) },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-4xl">
            <div className="text-xs font-medium text-slate-500">
              Chapter 3 · Angle Modulation · Direct VCO &amp; Armstrong Indirect FM · 4 FM Detectors
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              Frequency Modulation (FM) – Transmitter and Receiver Laboratory
            </h1>
            <p className="text-xs leading-relaxed text-slate-600">
              Explore wide-swing frequency modulation{' '}
              <span className="font-mono font-medium text-slate-800">
                s_FM(t) = Ac cos[2πfct + 2πkf ∫m(τ)dτ]
              </span>
              , instantaneous frequency{' '}
              <span className="font-mono font-medium text-slate-800">fi(t) = fc + kf m(t)</span>,
              Bessel sideband nulls, Carson&apos;s rule, Direct VCO vs. Armstrong Indirect 96 MHz
              broadcast synthesis, AWGN + FM threshold effect, and 4 real FM detectors side by side.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setIsSteppingFrames(false);
              setInputSource('math');
              setMathMode('classic');
              setControlMode('direct');
              setTargetBetaF(3.6);
              setTargetDeltaFHz(90);
              setParams(DEFAULT_FM_PARAMS);
              setArmstrongDesign(DEFAULT_ARMSTRONG_DESIGN);
              setActiveExpId(null);
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset FM Lab
          </button>
        </div>

        {/* 14-Metric Live Telemetry Strip */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-7">
          {telemetryCards.map((c) => (
            <div
              key={c.label}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2"
            >
              <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 truncate">
                {c.label}
              </div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums truncate">
                {c.value}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Main Workspace */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left Control Rail */}
        <aside className="rounded-lg border border-slate-200 bg-white p-4 space-y-4 lg:col-span-4">
          {/* 3-Way Input Source */}
          <div>
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Message Source
            </div>
            <InputSourceSelector value={inputSource} onChange={handleSelectInputSource} compact />
          </div>

          {inputSource === 'math' && (
            <div className="space-y-3 border-t border-slate-100 pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  1. Message Generator m(t)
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
                    Preset (5)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMathMode('ct')}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                      mathMode === 'ct'
                        ? 'bg-white text-emerald-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All 11 CT
                  </button>
                </div>
              </div>

              {mathMode === 'classic' ? (
                <>
                  <select
                    value={params.messageWaveform}
                    onChange={(e) =>
                      setParams((p) => ({
                        ...p,
                        messageWaveform: e.target.value as FmMessageWaveform,
                      }))
                    }
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                  >
                    <option value="cosine">Cosine Wave — Am cos(2πfmt + φm)</option>
                    <option value="sine">Sine Wave — Am sin(2πfmt + φm)</option>
                    <option value="triangle">Triangle Wave</option>
                    <option value="square">Square Wave (Clean Phase Ramp in FM)</option>
                    <option value="composite">Two-Tone Composite</option>
                  </select>

                  <ControlSlider
                    label="Message Amplitude Am"
                    value={params.messageAmplitude}
                    min={0.2}
                    max={3.0}
                    step={0.1}
                    unit="V"
                    decimals={1}
                    onChange={(v) => setParams((p) => ({ ...p, messageAmplitude: v }))}
                  />
                  <ControlSlider
                    label="Message Frequency fm"
                    value={params.messageFrequency}
                    min={5}
                    max={100}
                    step={1}
                    unit="Hz"
                    decimals={0}
                    onChange={(v) => setParams((p) => ({ ...p, messageFrequency: v }))}
                  />
                  {params.messageWaveform === 'composite' && (
                    <div className="space-y-2.5 rounded-md border border-slate-200 bg-slate-50 p-2.5">
                      <ControlSlider
                        label="Tone 2 Amplitude"
                        value={params.comp2Amplitude}
                        min={0.1}
                        max={2.0}
                        step={0.05}
                        unit="V"
                        decimals={2}
                        onChange={(v) => setParams((p) => ({ ...p, comp2Amplitude: v }))}
                      />
                      <ControlSlider
                        label="Tone 2 Frequency"
                        value={params.comp2Frequency}
                        min={10}
                        max={150}
                        step={5}
                        unit="Hz"
                        decimals={0}
                        onChange={(v) => setParams((p) => ({ ...p, comp2Frequency: v }))}
                      />
                    </div>
                  )}
                  <ControlSlider
                    label="Simulation Duration T"
                    value={params.durationSec}
                    min={0.04}
                    max={0.4}
                    step={0.02}
                    unit="s"
                    decimals={2}
                    onChange={(v) => setParams((p) => ({ ...p, durationSec: v }))}
                  />
                </>
              ) : (
                <>
                  <CtSignalControls
                    config={ctConfig}
                    onChange={setCtConfig}
                    freqRange={{ min: 5, max: 100, step: 1 }}
                    amplitudeRange={{ min: 0.2, max: 3.0, step: 0.1 }}
                    label="Continuous-Time Message m(t)"
                  />
                  <ControlSlider
                    label="Simulation Duration T"
                    value={params.durationSec}
                    min={0.04}
                    max={0.4}
                    step={0.02}
                    unit="s"
                    decimals={2}
                    onChange={(v) => setParams((p) => ({ ...p, durationSec: v }))}
                  />
                </>
              )}
            </div>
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
                onUploadFile={handleUploadAudio}
                onLoadSample={handleLoadSampleAudio}
                audioError={audioError}
                origPlayUrl={origAudioUrl}
                messageBandwidthHz={audioBandwidthHz}
                onMessageBandwidthChange={setAudioBandwidthHz}
                bandwidthMin={400}
                bandwidthMax={4000}
              />
              <div className="space-y-2.5 rounded-md border border-slate-200 bg-slate-50 p-2.5">
                <label className="flex items-center justify-between text-xs font-medium text-slate-700 cursor-pointer">
                  <span>Normalize Peak Audio to Am</span>
                  <input
                    type="checkbox"
                    checked={audioNormalize}
                    onChange={(e) => setAudioNormalize(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                </label>
                <ControlSlider
                  label="Audio Input Gain"
                  value={audioGain}
                  min={0.2}
                  max={2.0}
                  step={0.1}
                  unit="×"
                  decimals={1}
                  onChange={setAudioGain}
                />
              </div>
            </div>
          )}

          {inputSource === 'video' && (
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
          )}

          {/* Carrier & FM Generation */}
          <div className="space-y-3 border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                2. FM Transmitter &amp; Architecture
              </div>
              {inputSource === 'math' && (
                <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                  {controlMode === 'direct' ? 'Mode A: Direct' : 'Mode B: Target'}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
              {(
                [
                  { id: 'direct-vco', label: 'Direct VCO' },
                  { id: 'armstrong', label: 'Armstrong Indirect' },
                ] as { id: FmGenerationMethod; label: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, txMethod: m.id }))}
                  className={`rounded px-2 py-1 text-xs font-semibold ${
                    params.txMethod === m.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {inputSource === 'math' && (
              <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Parameter Control Mode
                </div>
                <div className="grid grid-cols-2 gap-1 rounded bg-slate-200/70 p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      setParams((p) => ({ ...p, kf: Number(solvedFm.kf.toFixed(2)) }));
                      setControlMode('direct');
                    }}
                    className={`rounded px-2 py-1 transition-colors ${
                      controlMode === 'direct'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Mode A: Direct (kf)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTargetBetaF(Number(solvedFm.betaF.toFixed(2)));
                      setTargetDeltaFHz(Number(solvedFm.deltaFHz.toFixed(1)));
                      setControlMode((m) => (m === 'direct' ? 'target-beta' : m));
                    }}
                    className={`rounded px-2 py-1 transition-colors ${
                      controlMode !== 'direct'
                        ? 'bg-white text-emerald-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Mode B: Target
                  </button>
                </div>

                {controlMode !== 'direct' && (
                  <div className="grid grid-cols-2 gap-1 rounded bg-white p-0.5 border border-slate-200 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => {
                        setTargetBetaF(Number(solvedFm.betaF.toFixed(2)));
                        setControlMode('target-beta');
                      }}
                      className={`rounded px-2 py-1 ${
                        controlMode === 'target-beta'
                          ? 'bg-emerald-600 text-white font-semibold'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Target βf
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTargetDeltaFHz(Number(solvedFm.deltaFHz.toFixed(1)));
                        setControlMode('target-deltaf');
                      }}
                      className={`rounded px-2 py-1 ${
                        controlMode === 'target-deltaf'
                          ? 'bg-emerald-600 text-white font-semibold'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Target Δf
                    </button>
                  </div>
                )}
              </div>
            )}

            <ControlSlider
              label="Carrier Amplitude Ac"
              value={params.carrierAmplitude}
              min={0.5}
              max={5.0}
              step={0.1}
              unit="V"
              decimals={1}
              onChange={(v) => setParams((p) => ({ ...p, carrierAmplitude: v }))}
            />
            <ControlSlider
              label="Carrier Frequency fc"
              value={params.carrierFrequency}
              min={inputSource === 'audio' ? 6000 : inputSource === 'video' ? 400 : 350}
              max={inputSource === 'audio' ? 18000 : 2500}
              step={inputSource === 'audio' ? 500 : 50}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, carrierFrequency: v }))}
            />

            {inputSource !== 'math' || controlMode === 'direct' ? (
              <ControlSlider
                label="Frequency Sensitivity kf [Controlled]"
                value={params.kf}
                min={inputSource === 'audio' ? 200 : 2}
                max={inputSource === 'audio' ? 3500 : 240}
                step={inputSource === 'audio' ? 100 : 2}
                unit="Hz/V"
                decimals={0}
                onChange={(v) => setParams((p) => ({ ...p, kf: v }))}
              />
            ) : controlMode === 'target-beta' ? (
              <ControlSlider
                label="Target Mod Index βf [Controlled]"
                value={targetBetaF}
                min={0.1}
                max={12.0}
                step={0.1}
                unit=""
                decimals={2}
                onChange={(v) => {
                  setTargetBetaF(v);
                  const next = solveFmParameters({
                    mode: 'target-beta',
                    messageAmplitude: activeAm,
                    messageFrequency: activeFm,
                    kf: params.kf,
                    targetBetaF: v,
                    targetDeltaFHz,
                  });
                  setTargetDeltaFHz(Number(next.deltaFHz.toFixed(1)));
                  setParams((p) => ({ ...p, kf: next.kf }));
                }}
              />
            ) : (
              <ControlSlider
                label="Target Peak Freq Dev Δf [Controlled]"
                value={targetDeltaFHz}
                min={5}
                max={400}
                step={2}
                unit="Hz"
                decimals={1}
                onChange={(v) => {
                  setTargetDeltaFHz(v);
                  const next = solveFmParameters({
                    mode: 'target-deltaf',
                    messageAmplitude: activeAm,
                    messageFrequency: activeFm,
                    kf: params.kf,
                    targetBetaF,
                    targetDeltaFHz: v,
                  });
                  setTargetBetaF(Number(next.betaF.toFixed(2)));
                  setParams((p) => ({ ...p, kf: next.kf }));
                }}
              />
            )}

            {/* Controlled vs Calculated Parameter Summary */}
            <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 space-y-1 font-mono text-[11px] tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">
                  kf{' '}
                  {inputSource !== 'math' || controlMode === 'direct'
                    ? '(Controlled)'
                    : controlMode === 'target-beta'
                      ? '(Calc: βf·fm/Am)'
                      : '(Calc: Δf/Am)'}
                </span>
                <span className="font-semibold text-slate-900">{solvedFm.kf.toFixed(2)} Hz/V</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">
                  Δf = kf·Am {inputSource === 'math' && controlMode === 'target-deltaf' ? '(Controlled)' : '(Calculated)'}
                </span>
                <span className="font-semibold text-emerald-700">{solvedFm.deltaFHz.toFixed(2)} Hz</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">
                  βf = Δf/fm {inputSource === 'math' && controlMode === 'target-beta' ? '(Controlled)' : '(Calculated)'}
                </span>
                <span className="font-semibold text-blue-700">{solvedFm.betaF.toFixed(3)}</span>
              </div>
            </div>

            {params.txMethod === 'direct-vco' ? (
              <ControlSlider
                label="VCO Carrier Drift"
                value={params.vcoDriftHz}
                min={-60}
                max={60}
                step={2}
                unit="Hz"
                decimals={0}
                onChange={(v) => setParams((p) => ({ ...p, vcoDriftHz: v }))}
              />
            ) : (
              <ControlSlider
                label="Armstrong Multiplier M"
                value={params.armstrongMultiplier}
                min={2}
                max={24}
                step={1}
                unit="×"
                decimals={0}
                onChange={(v) => setParams((p) => ({ ...p, armstrongMultiplier: v }))}
              />
            )}
          </div>

          {/* Channel */}
          <div className="space-y-3 border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              3. 06. Communication Channel
            </div>
            <ChannelControlsCard
              channelMode={params.channelMode ?? 'impaired'}
              onChannelModeChange={(m) => setParams((p) => ({ ...p, channelMode: m }))}
              channelGain={params.channelGain}
              onChannelGainChange={(v) => setParams((p) => ({ ...p, channelGain: v }))}
              noiseEnabled={params.noiseEnabled}
              onNoiseEnabledChange={(v) => setParams((p) => ({ ...p, noiseEnabled: v }))}
              channelSnrDb={params.channelSnrDb}
              onChannelSnrDbChange={(v) => setParams((p) => ({ ...p, channelSnrDb: v }))}
              bandwidthLimitEnabled={params.channelBandwidthEnabled ?? false}
              onBandwidthLimitEnabledChange={(v) =>
                setParams((p) => ({ ...p, channelBandwidthEnabled: v }))
              }
              channelBandwidthHz={params.channelBandwidthHz ?? 1200}
              onChannelBandwidthHzChange={(v) =>
                setParams((p) => ({ ...p, channelBandwidthHz: v }))
              }
              bwMinHz={inputSource === 'audio' ? 500 : 80}
              bwMaxHz={inputSource === 'audio' ? 14000 : 3500}
              bwStepHz={inputSource === 'audio' ? 100 : 20}
              phaseDistortionDeg={params.channelPhaseDisturbanceDeg}
              onPhaseDistortionDegChange={(v) =>
                setParams((p) => ({ ...p, channelPhaseDisturbanceDeg: v }))
              }
              showFreqOffset
              freqOffsetHz={params.channelFreqOffsetHz}
              onFreqOffsetHzChange={(v) => setParams((p) => ({ ...p, channelFreqOffsetHz: v }))}
              freqOffsetMaxHz={150}
              freqSelectiveEnabled={params.channelFreqSelectiveEnabled ?? false}
              onFreqSelectiveEnabledChange={(v) =>
                setParams((p) => ({ ...p, channelFreqSelectiveEnabled: v }))
              }
              freqSelectiveTiltDb={params.channelFreqSelectiveTiltDb ?? 0}
              onFreqSelectiveTiltDbChange={(v) =>
                setParams((p) => ({ ...p, channelFreqSelectiveTiltDb: v }))
              }
              freqSelectiveNotchDepthDb={params.channelFreqSelectiveNotchDepthDb ?? 0}
              onFreqSelectiveNotchDepthDbChange={(v) =>
                setParams((p) => ({ ...p, channelFreqSelectiveNotchDepthDb: v }))
              }
            />
            {(params.channelMode ?? 'impaired') !== 'ideal' && params.noiseEnabled && (
              <button
                type="button"
                onClick={() => setParams((p) => ({ ...p, noiseSeed: p.noiseSeed + 1 }))}
                className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 hover:text-emerald-800"
              >
                <RefreshCw className="h-3 w-3" />
                Resample Noise Realization
              </button>
            )}
          </div>

          {/* Receiver */}
          <div className="space-y-3 border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              4. 07. FM Receiver &amp; Detector
            </div>
            <label className="flex items-center justify-between text-xs font-medium text-slate-700 cursor-pointer">
              <span>Amplitude Limiter Active</span>
              <input
                type="checkbox"
                checked={params.limiterEnabled}
                onChange={(e) => setParams((p) => ({ ...p, limiterEnabled: e.target.checked }))}
                className="rounded border-slate-300 text-emerald-600"
              />
            </label>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">
                Active FM Detector Topology
              </label>
              <select
                value={params.activeDetector}
                onChange={(e) =>
                  setParams((p) => ({ ...p, activeDetector: e.target.value as FmDetectorType }))
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
              >
                <option value="pll">PLL FM Detector (Highest Linearity)</option>
                <option value="balanced">Balanced Frequency Discriminator</option>
                <option value="quadrature">Quadrature Coincidence Detector</option>
                <option value="slope">Slope Detector (Single LC Skirt)</option>
              </select>
            </div>
            <ControlSlider
              label="PLL Loop Bandwidth"
              value={params.pllBandwidthHz}
              min={40}
              max={inputSource === 'audio' ? 5000 : 600}
              step={10}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, pllBandwidthHz: v }))}
            />
            <ControlSlider
              label="Post-Detection LPF Cutoff"
              value={params.lpfCutoffHz}
              min={40}
              max={inputSource === 'audio' ? 4500 : 400}
              step={10}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, lpfCutoffHz: v }))}
            />
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">
                FFT Window
              </label>
              <select
                value={params.windowType}
                onChange={(e) =>
                  setParams((p) => ({ ...p, windowType: e.target.value as WindowType }))
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
              >
                <option value="hann">Hann Window</option>
                <option value="hamming">Hamming Window</option>
                <option value="blackman">Blackman Window</option>
                <option value="rectangular">Rectangular</option>
              </select>
            </div>
          </div>
        </aside>

        {/* Right Stage */}
        <div className="space-y-4 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5">
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'tx', label: 'Transmitter & Deviation', Icon: Radio },
                  { id: 'spectrum', label: 'Spectrum & Bessel', Icon: Waves },
                  { id: 'arch', label: 'VCO & Armstrong (96 MHz)', Icon: Cpu },
                  { id: 'channel', label: 'Channel', Icon: Activity },
                  { id: 'rx', label: 'Receiver & 4 Detectors', Icon: Activity },
                  { id: 'compare', label: 'PM vs FM', Icon: GitCompare },
                ] as { id: FmViewTab; label: string; Icon: typeof Radio }[]
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setViewTab(id)}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    viewTab === id
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>

            {viewTab === 'tx' && (
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncZoomAllPlots}
                    onChange={(e) => setSyncZoomAllPlots(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  Sync Zoom on Plots 1–5
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-slate-500">Carrier Zoom:</span>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={zoomPercent}
                    onChange={(e) => setZoomPercent(Number(e.target.value))}
                    className="w-24 lab-slider"
                  />
                  <span className="font-mono text-[11px] text-slate-700 tabular-nums">
                    {zoomMaxMs.toFixed(1)} ms
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Media Playback / Video Frame Reconstruction Cards when Audio/Video active */}
          {inputSource === 'audio' && audioPlayback && (
            <AudioPlaybackComparisonCard
              title="FM Audio Transmission & Reconstruction Playback"
              subtitle={`Real Web Audio samples modulated at fc = ${Math.max(8000, params.carrierFrequency)} Hz (kf = ${effectiveParams.kf.toFixed(1)} Hz/V), passed through AWGN, and demodulated via ${params.activeDetector.toUpperCase()}.`}
              channelLabel={audioChannel}
              recoveredLabel={`FM Recovered (${params.activeDetector.toUpperCase()})`}
              origUrl={origAudioUrl}
              recUrl={recAudioUrl}
              correlation={audioPlayback.correlation}
              outputSnrDb={audioPlayback.outputSnrDb}
              rmse={audioPlayback.rmse}
            />
          )}

          {inputSource === 'video' && activeFrame && (
            <VideoTransmissionStageCard
              title="FM Video Frame Transmission, HTML5 Playback & Detector Reconstruction"
              subtitle={
                extractionMode === 'temporal-roi'
                  ? `Temporal ROI (${roiX}, ${roiY}) r=${roiRadius} px across ${videoFrames.length} frames modulates FM frequency deviation, while full-frame scanline FM + ${params.activeDetector.toUpperCase()} verifies video recovery.`
                  : `Extracts ${extractionMode === 'horizontal' ? `row y=${scanPosition}` : `column x=${scanPosition}`} (${videoComponent}) and reconstructs the entire frame through FM modulation, limiting, and ${params.activeDetector.toUpperCase()} detection.`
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
              reconstructedLabel={`FM Reconstructed Frame (${videoComponent === 'rgb' ? 'RGB' : 'Luminance'})`}
              frameMse={videoFrameResult?.mse}
              framePsnrDb={videoFrameResult?.psnrDb}
              frameCorrelation={videoFrameResult?.correlation}
            />
          )}

          {/* Transmitter View */}
          {viewTab === 'tx' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs xl:col-span-7">
                  <div className="font-semibold text-slate-900 mb-2">
                    FM Transmitter → Channel → Detector Chain
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-slate-700">
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-1">
                      m(t) [{inputSource === 'audio' ? 'Audio' : inputSource === 'video' ? 'Video' : mathMode === 'ct' ? ctConfig.signalType : params.messageWaveform}]
                    </span>
                    <span>→</span>
                    <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-900">
                      FM Modulator (kf={effectiveParams.kf.toFixed(1)}, βf={sim.metrics.fmModulationIndex.toFixed(2)})
                    </span>
                    <span>→</span>
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-1">
                      {params.channelMode === 'ideal' ? 'Ideal' : params.noiseEnabled ? `AWGN (${params.channelSnrDb} dB)` : 'Clean Ch'}
                    </span>
                    <span>→</span>
                    <span className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-blue-900">
                      {params.limiterEnabled ? 'Limiter → ' : ''}{params.activeDetector.toUpperCase()} Detector
                    </span>
                    <span>→</span>
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-1">
                      m̂(t) (ρ={sim.metrics.correlation.toFixed(4)})
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 font-mono text-[11px] tabular-nums">
                    <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                      <div className="text-[10px] font-sans uppercase text-slate-500">Phase Integral Corr</div>
                      <div className="font-semibold text-slate-900">ρ(Δφ, ∫m) = {sim.metrics.phaseIntCorrelation.toFixed(5)}</div>
                    </div>
                    <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                      <div className="text-[10px] font-sans uppercase text-slate-500">Freq Proportionality</div>
                      <div className="font-semibold text-slate-900">ρ(Δf, m) = {sim.metrics.freqMsgCorrelation.toFixed(5)}</div>
                    </div>
                    <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                      <div className="text-[10px] font-sans uppercase text-slate-500">dψ/dt Verification</div>
                      <div className="font-semibold text-slate-900">RMSE {sim.metrics.freqDevNumericalRmseHz.toExponential(2)} Hz</div>
                    </div>
                  </div>
                </div>

                {/* FM Mathematical Relationships & Live Numerical Values Box */}
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 text-xs xl:col-span-5 space-y-1.5">
                  <div className="font-semibold text-slate-900">
                    FM Mathematical Relationships &amp; Live Calculated Values
                  </div>
                  <div className="font-mono text-[11px] text-slate-800 space-y-1 tabular-nums">
                    <div>s_FM(t) = {effectiveParams.carrierAmplitude.toFixed(2)} cos[2π({effectiveParams.carrierFrequency})t + 2π({effectiveParams.kf.toFixed(1)})∫m(τ)dτ]</div>
                    <div>Δφ(t) = 2πkf ∫m(τ)dτ · Peak Δφ = {sim.metrics.peakPhaseDeviationRad.toFixed(3)} rad · βf = Δf/fm = {sim.metrics.fmModulationIndex.toFixed(3)}</div>
                    <div>fi(t) = fc + kf·m(t) · Δfi(t) = kf·m(t) centered at 0 Hz (fc = {effectiveParams.carrierFrequency} Hz)</div>
                    <div>Δf = kf·Am = {sim.metrics.peakFrequencyDeviationHz.toFixed(2)} Hz · Carson B_FM = {sim.metrics.carsonBandwidthHz.toFixed(1)} Hz</div>
                  </div>
                </div>
              </div>

              {/* 6 Separate Clearly Labeled FM Plots */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <PlotlyChart
                  data={[
                    {
                      x: timeMs,
                      y: Array.from(sim.message),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Message m(t)',
                      line: { color: '#059669', width: 2 },
                    },
                  ]}
                  layout={{
                    title: { text: '1. Message Signal m(t)' },
                    xaxis: { title: { text: 'Time t (ms)' }, range: plotXRange },
                    yaxis: { title: { text: 'Amplitude m(t) (V)' } },
                  }}
                  height={235}
                />

                <PlotlyChart
                  data={[
                    {
                      x: timeMs,
                      y: Array.from(sim.messageIntegral),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Integrated Message ∫m(τ)dτ (V·s)',
                      line: { color: '#0284c7', width: 2 },
                    },
                  ]}
                  layout={{
                    title: { text: '2. Integrated Message Signal ∫₀ᵗ m(τ) dτ (90° Lag for Sinusoid)' },
                    xaxis: { title: { text: 'Time t (ms)' }, range: plotXRange },
                    yaxis: { title: { text: 'Integral ∫m(τ)dτ (V·s)' } },
                  }}
                  height={235}
                />

                <PlotlyChart
                  data={[
                    {
                      x: timeMs,
                      y: Array.from(sim.phaseDeviationRad),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Phase Deviation Δφ(t) = 2πkf ∫m(τ)dτ',
                      line: { color: '#2563eb', width: 2 },
                    },
                  ]}
                  layout={{
                    title: {
                      text: `3. Phase Deviation Δφ(t) = 2πkf ∫m(τ)dτ · Peak = ${sim.metrics.peakPhaseDeviationRad.toFixed(3)} rad`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' }, range: plotXRange },
                    yaxis: { title: { text: 'Phase Deviation Δφ(t) (rad)' } },
                  }}
                  height={235}
                />

                <PlotlyChart
                  data={[
                    {
                      x: timeMs,
                      y: Array.from(sim.instFreqHz),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Inst. Frequency fi(t) = fc + kf·m(t)',
                      line: { color: '#dc2626', width: 2 },
                    },
                    {
                      x: [0, totalMs],
                      y: [effectiveParams.carrierFrequency, effectiveParams.carrierFrequency],
                      type: 'scatter',
                      mode: 'lines',
                      name: `Carrier Center fc = ${effectiveParams.carrierFrequency} Hz`,
                      line: { color: '#64748b', width: 1.2, dash: 'dash' },
                    },
                  ]}
                  layout={{
                    title: {
                      text: `4. Instantaneous Frequency fi(t) = fc + kf·m(t) (Centered at fc = ${effectiveParams.carrierFrequency} Hz)`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' }, range: plotXRange },
                    yaxis: { title: { text: 'Inst. Frequency fi(t) (Hz)' } },
                  }}
                  height={235}
                />

                <PlotlyChart
                  data={[
                    {
                      x: timeMs,
                      y: Array.from(sim.freqDeviationHz),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Theoretical Δfi(t) = kf·m(t)',
                      line: { color: '#059669', width: 2.2 },
                    },
                    {
                      x: timeMs,
                      y: Array.from(sim.numericalFreqDeviationHz),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Numerical (1/2π)·dψ/dt − fc',
                      line: { color: '#f59e0b', width: 1.5, dash: 'dash' },
                    },
                    {
                      x: [0, totalMs],
                      y: [0, 0],
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Zero Deviation Reference',
                      line: { color: '#94a3b8', width: 1, dash: 'dot' },
                      hoverinfo: 'skip',
                    },
                  ]}
                  layout={{
                    title: {
                      text: `5. Frequency Deviation Δfi(t) = kf·m(t) (Centered at 0 Hz · Peak Δf = ${sim.metrics.peakFrequencyDeviationHz.toFixed(1)} Hz)`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' }, range: plotXRange },
                    yaxis: { title: { text: 'Freq Deviation Δfi(t) (Hz)' } },
                  }}
                  height={250}
                />

                <PlotlyChart
                  data={[
                    {
                      x: timeMs,
                      y: Array.from(sim.fmSignal),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'FM Signal s_FM(t)',
                      line: { color: '#0f172a', width: 1.75 },
                    },
                    {
                      x: timeMs,
                      y: Array.from(sim.narrowbandApprox),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'NBFM Approximation',
                      line: { color: '#f59e0b', width: 1.35, dash: 'dot' },
                    },
                  ]}
                  layout={{
                    title: {
                      text: `6. FM Modulated Carrier s_FM(t) (Compression m > 0, Expansion m < 0) · Env Var = ${sim.metrics.constantEnvelopeVariationPct.toFixed(3)}%`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' }, range: [0, zoomMaxMs] },
                    yaxis: { title: { text: 'Voltage s_FM(t) (V)' } },
                  }}
                  height={250}
                />
              </div>
            </div>
          )}

          {/* Spectrum & Bessel View */}
          {viewTab === 'spectrum' && (
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    FM Spectrum, Bessel Sidebands &amp; Carson&apos;s Rule
                  </div>
                  <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                    βf = {sim.metrics.fmModulationIndex.toFixed(3)} · D ={' '}
                    {sim.metrics.deviationRatioD.toFixed(3)} · Carson B_FM ={' '}
                    {sim.metrics.carsonBandwidthHz.toFixed(1)} Hz · Measured BW ={' '}
                    {sim.metrics.measuredBandwidthHz.toFixed(1)} Hz
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {KNOWN_J0_NULL_BETAS.slice(0, 2).map((betaVal, idx) => (
                    <button
                      key={betaVal}
                      type="button"
                      onClick={() =>
                        setParams((p) => ({
                          ...p,
                          messageWaveform: 'cosine',
                          messageAmplitude: 1.0,
                          kf: Number((betaVal * p.messageFrequency).toFixed(2)),
                        }))
                      }
                      className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-mono font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      J0 Null #{idx + 1} (βf={betaVal.toFixed(4)})
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setSpectrumDomain((d) => (d === 'double' ? 'single' : 'double'))
                    }
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                  >
                    {spectrumDomain === 'double' ? '±f Double' : '+f Single'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpectrumScale((s) => (s === 'linear' ? 'db' : 'linear'))}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                  >
                    {spectrumScale === 'linear' ? 'Linear (V)' : 'dBV'}
                  </button>
                </div>
              </div>

              <PlotlyChart
                data={[
                  {
                    x: specFreqs,
                    y: specFmMag,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Exact FM Spectrum |S_FM(f)|',
                    line: { color: '#059669', width: 2 },
                  },
                  {
                    x: specFreqs,
                    y: specNbMag,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'NBFM Approx |S_NBFM(f)|',
                    line: { color: '#f59e0b', width: 1.5, dash: 'dot' },
                  },
                ]}
                layout={{
                  title: {
                    text: `FM Magnitude Spectrum vs. NBFM Approximation (Carson Band = ${sim.metrics.carsonBandwidthHz.toFixed(1)} Hz)`,
                  },
                  xaxis: {
                    title: { text: 'Frequency (Hz)' },
                    range:
                      spectrumDomain === 'single'
                        ? [
                            Math.max(0, params.carrierFrequency - sim.metrics.carsonBandwidthHz * 0.9),
                            params.carrierFrequency + sim.metrics.carsonBandwidthHz * 0.9,
                          ]
                        : [
                            -(params.carrierFrequency + sim.metrics.carsonBandwidthHz * 0.9),
                            params.carrierFrequency + sim.metrics.carsonBandwidthHz * 0.9,
                          ],
                  },
                  yaxis: {
                    title: { text: spectrumScale === 'db' ? 'Magnitude (dBV)' : 'Amplitude (V)' },
                  },
                }}
                height={310}
              />

              <div className="overflow-x-auto rounded border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Sideband Order</th>
                      <th className="px-3 py-2 font-semibold">Lower / Upper Freq (Hz)</th>
                      <th className="px-3 py-2 font-semibold">Bessel Coefficient Jn(βf)</th>
                      <th className="px-3 py-2 font-semibold">Relative Amplitude</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono text-[11px] tabular-nums">
                    {sim.besselRows.slice(0, 12).map((row) => (
                      <tr key={row.order} className={row.isSignificant ? 'bg-white' : 'bg-slate-50 text-slate-400'}>
                        <td className="px-3 py-1.5 font-semibold text-slate-900">
                          {row.order === 0 ? '0 (Carrier J0)' : `±${row.order}`}
                        </td>
                        <td className="px-3 py-1.5">
                          {row.order === 0
                            ? `${params.carrierFrequency.toFixed(1)} Hz`
                            : `${row.lowerFreqHz.toFixed(1)} / ${row.upperFreqHz.toFixed(1)} Hz`}
                        </td>
                        <td className="px-3 py-1.5">{row.besselCoeff.toFixed(4)}</td>
                        <td className="px-3 py-1.5">
                          {row.relativeAmplitudePct.toFixed(2)}% ({row.carrierOrSidebandVoltageV.toFixed(3)} V)
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Direct VCO & Armstrong Broadcast Design Calculator */}
          {viewTab === 'arch' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Armstrong Indirect Broadcast FM Design Calculator (Chapter 3 Worked Example)
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Stage flow: m(t) → [Integrator] → [NBPM @ fc1 = 200 kHz, β1 = 0.02] → [Multiplier n1] → [Mixer LO] → [Multiplier n2] → [BPF] → 96 MHz FM (Δf = 75 kHz).
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setArmstrongDesign(DEFAULT_ARMSTRONG_DESIGN)}
                      className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      Load Ch.3 Valid Chain (25 / 14.6 MHz / 10)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setArmstrongDesign((d) => ({ ...d, n1: 32, n2: 24 }))
                      }
                      className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
                    >
                      Test Invalid Chain
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
                  <ControlSlider
                    label="First Multiplier n1"
                    value={armstrongDesign.n1}
                    min={1}
                    max={128}
                    step={1}
                    unit="×"
                    decimals={0}
                    onChange={(v) => setArmstrongDesign((d) => ({ ...d, n1: v }))}
                  />
                  <ControlSlider
                    label="Mixer LO Frequency"
                    value={armstrongDesign.mixerLoHz / 1e6}
                    min={1.0}
                    max={25.0}
                    step={0.1}
                    unit="MHz"
                    decimals={1}
                    onChange={(v) => setArmstrongDesign((d) => ({ ...d, mixerLoHz: v * 1e6 }))}
                  />
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">
                      Mixer Sideband Mode
                    </label>
                    <select
                      value={armstrongDesign.mixerMode}
                      onChange={(e) =>
                        setArmstrongDesign((d) => ({
                          ...d,
                          mixerMode: e.target.value as 'sum' | 'difference',
                        }))
                      }
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                    >
                      <option value="difference">|fc1·n1 − f_LO| (Difference)</option>
                      <option value="sum">fc1·n1 + f_LO (Sum)</option>
                    </select>
                  </div>
                  <ControlSlider
                    label="Second Multiplier n2"
                    value={armstrongDesign.n2}
                    min={1}
                    max={96}
                    step={1}
                    unit="×"
                    decimals={0}
                    onChange={(v) => setArmstrongDesign((d) => ({ ...d, n2: v }))}
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-4 font-mono text-xs tabular-nums">
                  <div className="rounded border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[10px] uppercase text-slate-500 font-sans">1. NBPM Stage</div>
                    <div className="mt-1 font-semibold">fc1 = {(armstrongDesign.initialCarrierHz / 1e3).toFixed(0)} kHz</div>
                    <div>Δf1 = {armstrongCalc.initialDeviationHz.toFixed(0)} Hz (β1 = {armstrongDesign.initialBeta})</div>
                  </div>
                  <div className="rounded border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[10px] uppercase text-slate-500 font-sans">2. After n1 = {armstrongDesign.n1}×</div>
                    <div className="mt-1 font-semibold">f2 = {(armstrongCalc.afterN1CarrierHz / 1e6).toFixed(3)} MHz</div>
                    <div>Δf2 = {(armstrongCalc.afterN1DeviationHz / 1e3).toFixed(2)} kHz</div>
                  </div>
                  <div className="rounded border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[10px] uppercase text-slate-500 font-sans">3. After Mixer</div>
                    <div className="mt-1 font-semibold">f3 = {(armstrongCalc.afterMixerCarrierHz / 1e6).toFixed(3)} MHz</div>
                    <div>Δf3 = {(armstrongCalc.afterMixerDeviationHz / 1e3).toFixed(2)} kHz (Δf unchanged!)</div>
                  </div>
                  <div
                    className={`rounded border p-3 ${
                      armstrongCalc.isFullyValid
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                        : 'border-rose-300 bg-rose-50 text-rose-950'
                    }`}
                  >
                    <div className="flex items-center justify-between font-sans text-[10px] uppercase font-semibold">
                      <span>4. Final Output (×{armstrongDesign.n2})</span>
                      {armstrongCalc.isFullyValid ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 text-rose-700" />
                      )}
                    </div>
                    <div className="mt-1 font-semibold">
                      fc = {(armstrongCalc.finalCarrierHz / 1e6).toFixed(3)} MHz
                    </div>
                    <div>
                      Δf = {(armstrongCalc.finalDeviationHz / 1e3).toFixed(2)} kHz (M = {armstrongCalc.totalMultiplier}×)
                    </div>
                  </div>
                </div>
              </div>

              <PlotlyChart
                data={[
                  {
                    x: timeMs,
                    y: Array.from(sim.armstrongNbpmSignal),
                    type: 'scatter',
                    mode: 'lines',
                    name: `1. NBPM Stage (β_init=${sim.metrics.armstrongInitialBeta.toFixed(3)} at fc/${params.armstrongMultiplier})`,
                    line: { color: '#f59e0b', width: 1.5 },
                  },
                  {
                    x: timeMs,
                    y: Array.from(sim.armstrongMultipliedSignal),
                    type: 'scatter',
                    mode: 'lines',
                    name: `2. After ${params.armstrongMultiplier}× Multiplier (βf=${sim.metrics.fmModulationIndex.toFixed(3)})`,
                    line: { color: '#059669', width: 1.8 },
                  },
                ]}
                layout={{
                  title: { text: 'Baseband Simulation: Armstrong NBPM Stage vs. Frequency-Multiplied FM Output' },
                  xaxis: { title: { text: 'Time t (ms)' }, range: [0, zoomMaxMs] },
                  yaxis: { title: { text: 'Voltage (V)' } },
                }}
                height={290}
              />
            </div>
          )}

          {/* Channel Analysis View */}
          {viewTab === 'channel' && (
            <ChannelAnalysisPanel
              title="06. Communication Channel — FM Wideband / Narrowband Link"
              channelMode={params.channelMode ?? 'impaired'}
              t={sim.t}
              transmitted={sim.fmSignal}
              received={sim.received}
              noise={sim.noise}
              channelFreqsHz={sim.channelFreqsHz}
              channelResponseMag={sim.channelResponseMag}
              spectrumTx={sim.spectrumFm}
              spectrumRx={sim.spectrumReceived}
              minSpectrumFreqHz={Math.max(
                0,
                effectiveParams.carrierFrequency - sim.metrics.carsonBandwidthHz * 1.1
              )}
              maxSpectrumFreqHz={Math.min(
                sim.metrics.sampleRateHz * 0.5,
                effectiveParams.carrierFrequency + sim.metrics.carsonBandwidthHz * 1.1
              )}
              txPowerW={sim.metrics.transmittedPowerW}
              rxPowerW={sim.metrics.receivedPowerW}
              noisePowerW={sim.metrics.noisePowerW}
              measuredSnrDb={sim.metrics.measuredChannelSnrDb}
              effectiveBandwidthHz={sim.metrics.channelEffectiveBandwidthHz}
              effectiveGain={params.channelMode === 'ideal' ? 1 : params.channelGain}
              phaseDistortionDeg={
                params.channelMode === 'ideal' ? 0 : params.channelPhaseDisturbanceDeg
              }
              freqOffsetHz={params.channelMode === 'ideal' ? 0 : params.channelFreqOffsetHz}
              hasFreqSelective={
                params.channelMode !== 'ideal' && Boolean(params.channelFreqSelectiveEnabled)
              }
            />
          )}

          {/* Receiver & 4 Detectors */}
          {viewTab === 'rx' && (
            <div className="space-y-4">
              <PlotlyChart
                data={[
                  {
                    x: timeMs,
                    y: Array.from(sim.received),
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Channel Output r(t)',
                    line: { color: '#94a3b8', width: 1.3 },
                  },
                  {
                    x: timeMs,
                    y: Array.from(sim.limitedSignal),
                    type: 'scatter',
                    mode: 'lines',
                    name: params.limiterEnabled ? 'After Amplitude Limiter' : 'Normalized r(t)',
                    line: { color: '#059669', width: 1.6 },
                  },
                ]}
                layout={{
                  title: {
                    text: `Channel Signal & Amplitude Limiter (${sim.metrics.envelopeBeforeLimiterVarPct.toFixed(2)}% → ${sim.metrics.envelopeAfterLimiterVarPct.toFixed(2)}% envelope var)`,
                  },
                  xaxis: { title: { text: 'Time t (ms)' }, range: [0, zoomMaxMs] },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                }}
                height={240}
              />

              <PlotlyChart
                data={detectorStageData.data}
                layout={{
                  title: { text: detectorStageData.title },
                  xaxis: { title: { text: detectorStageData.xTitle } },
                  yaxis: { title: { text: detectorStageData.yTitle } },
                }}
                height={265}
              />

              <PlotlyChart
                data={allDetectorsOverlay}
                layout={{
                  title: { text: 'Side-by-Side Comparison: All 4 FM Detectors vs. Original m(t)' },
                  xaxis: { title: { text: 'Time t (ms)' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                }}
                height={290}
              />

              {/* Fair Detector Performance Table */}
              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Detector</th>
                      <th className="px-4 py-2.5 font-semibold">MSE (V²)</th>
                      <th className="px-4 py-2.5 font-semibold">RMSE (V)</th>
                      <th className="px-4 py-2.5 font-semibold">Correlation ρ</th>
                      <th className="px-4 py-2.5 font-semibold">Output SNR (dB)</th>
                      <th className="px-4 py-2.5 font-semibold">Harmonic Distortion (THD)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono text-[11px] tabular-nums">
                    {sim.detectorComparison.map((row) => (
                      <tr
                        key={row.detector}
                        className={
                          row.detector === params.activeDetector
                            ? 'bg-emerald-50/70 font-semibold'
                            : 'bg-white hover:bg-slate-50'
                        }
                      >
                        <td className="px-4 py-2 font-sans text-xs text-slate-900">
                          {row.label}
                          {row.detector === params.activeDetector ? ' (Active)' : ''}
                        </td>
                        <td className="px-4 py-2">{row.mseV2.toExponential(2)}</td>
                        <td className="px-4 py-2">{row.rmseV.toFixed(4)}</td>
                        <td className="px-4 py-2">{row.correlation.toFixed(5)}</td>
                        <td className="px-4 py-2">{row.outputSnrDb.toFixed(2)} dB</td>
                        <td className="px-4 py-2">{row.thdPct.toFixed(2)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* PM vs FM Comparison */}
          {viewTab === 'compare' && <PmFmComparisonPanel contextLab="fm" />}
        </div>
      </section>

      {/* Bottom Tabs */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-5 py-3">
          {(
            [
              { id: 'experiments', label: 'Guided Experiments (6 Tx + 6 Rx)', Icon: FlaskConical },
              { id: 'tests', label: 'Automated Verification (31 Tests)', Icon: ClipboardCheck },
              { id: 'theory', label: 'Theory & Block Diagrams', Icon: BookOpen },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setBottomTab(id)}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                bottomTab === id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="p-5">
          {bottomTab === 'experiments' && (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Transmitter Experiments (Tx-1 to Tx-6)
                </h3>
                {[
                  {
                    id: 'tx-kf',
                    title: 'Tx-1: Effect of Frequency Sensitivity kf',
                    desc: 'Increase kf to widen Δf = kf Am and expand carrier cycles when m(t) < 0 vs. compress when m(t) > 0.',
                  },
                  {
                    id: 'tx-am',
                    title: 'Tx-2: Effect of Message Amplitude Am',
                    desc: 'Increasing Am raises both Δf = kf Am and modulation index βf proportionally.',
                  },
                  {
                    id: 'tx-fm',
                    title: 'Tx-3: Effect of Message Frequency fm',
                    desc: 'In FM, peak deviation Δf stays invariant while βf = Δf/fm decreases inversely with fm!',
                  },
                  {
                    id: 'tx-bessel',
                    title: 'Tx-4: Bessel Spectrum & J0 Carrier Null',
                    desc: 'Tune βf = 2.4048 so J0(βf) = 0 extinguishes the carrier and inspect sideband magnitudes.',
                  },
                  {
                    id: 'tx-armstrong',
                    title: 'Tx-5: Armstrong 96 MHz Indirect FM Chain',
                    desc: 'Verify n1 = 25, LO = 14.6 MHz (difference), n2 = 10 producing 96.000 MHz & 75.00 kHz deviation.',
                  },
                  {
                    id: 'tx-audio',
                    title: 'Tx-6: Audio FM Modulation & Playback',
                    desc: 'Transmit real Web Audio samples over an FM AWGN channel and audition original vs. recovered WAV.',
                  },
                ].map((exp) => (
                  <button
                    key={exp.id}
                    type="button"
                    onClick={() => runGuidedExperiment(exp.id)}
                    className={`w-full text-left rounded-md border p-3 transition-colors ${
                      activeExpId === exp.id
                        ? 'border-emerald-600 bg-emerald-50/60'
                        : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900">{exp.title}</div>
                    <div className="mt-0.5 text-[11px] text-slate-600">{exp.desc}</div>
                  </button>
                ))}
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Receiver Experiments (Rx-1 to Rx-6)
                </h3>
                {[
                  {
                    id: 'rx-slope',
                    title: 'Rx-1: Slope Detector FM-to-AM Skirt',
                    desc: 'Observe envelope conversion on a single off-tuned LC bandpass skirt and inspect second-harmonic distortion.',
                  },
                  {
                    id: 'rx-balanced',
                    title: 'Rx-2: Balanced Frequency Discriminator',
                    desc: 'Push-pull upper/lower resonant tanks cancel even-order distortion and improve linearity over single-slope.',
                  },
                  {
                    id: 'rx-quad',
                    title: 'Rx-3: Quadrature Coincidence Detector',
                    desc: 'Multiply r(t) by its 90°-nominal resonant tank shifted version to extract instantaneous frequency.',
                  },
                  {
                    id: 'rx-pll',
                    title: 'Rx-4: PLL FM Demodulator',
                    desc: 'Track instantaneous frequency directly through the closed-loop VCO control voltage for best SNR & lowest THD.',
                  },
                  {
                    id: 'rx-limiter',
                    title: 'Rx-5: Amplitude Limiter Noise Suppression',
                    desc: 'Inspect how clipping + bandpass strips AM envelope fluctuations caused by channel noise before FM detection.',
                  },
                  {
                    id: 'rx-threshold',
                    title: 'Rx-6: FM Threshold Effect (SNR = 4 dB Cliff)',
                    desc: 'Lower channel SNR below ~10 dB to observe impulsive click noise and the sharp FM threshold cliff.',
                  },
                ].map((exp) => (
                  <button
                    key={exp.id}
                    type="button"
                    onClick={() => runGuidedExperiment(exp.id)}
                    className={`w-full text-left rounded-md border p-3 transition-colors ${
                      activeExpId === exp.id
                        ? 'border-emerald-600 bg-emerald-50/60'
                        : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900">{exp.title}</div>
                    <div className="mt-0.5 text-[11px] text-slate-600">{exp.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {bottomTab === 'tests' && (
            <TestReportPanel
              title="Frequency Modulation (FM) Laboratory — 31-Case Automated Verification Suite"
              subtitle="Validates FM equations, instant frequency, βf/D/Carson scaling, Bessel nulls, Armstrong 96 MHz chain, all 4 detectors, FM threshold, and audio playback."
              rows={testReport}
              onExecute={() => setTestReport(runFmTestSuite())}
              onReset={() => setTestReport(createNotTestedFmReport())}
            />
          )}

          {bottomTab === 'theory' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 text-xs text-slate-700 leading-relaxed">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2">
                <h3 className="font-semibold text-slate-900">1. Direct VCO &amp; Armstrong Indirect FM</h3>
                <p className="font-mono text-[11px] bg-white p-2 rounded border border-slate-200">
                  s_FM(t) = Ac cos[2πfct + 2πkf ∫m(τ)dτ]
                  <br />
                  fi(t) = fc + kf m(t),   Δf = kf max|m(t)|,   βf = Δf / fm,   B_FM ≈ 2(Δf + W)
                </p>
                <p>
                  Direct FM modulates a voltage-controlled oscillator directly, yielding large{' '}
                  <span className="font-mono">Δf</span> but risking crystal drift. Armstrong indirect
                  FM starts with a crystal-stabilized narrowband phase modulator (integrating{' '}
                  <span className="font-mono">m(t)</span> first) and uses frequency multipliers{' '}
                  <span className="font-mono">n1·n2</span> plus a heterodyne mixer (which shifts{' '}
                  <span className="font-mono">fc</span> without altering <span className="font-mono">Δf</span>).
                </p>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2">
                <h3 className="font-semibold text-slate-900">2. Four FM Demodulation Topologies &amp; Threshold</h3>
                <p>
                  • <span className="font-semibold">Slope Detector:</span> Converts frequency swings into AM on one LC skirt; simple but exhibits curved-skirt even harmonic distortion.
                  <br />• <span className="font-semibold">Balanced Discriminator:</span> Two opposed resonant tanks (<span className="font-mono">fc ± Δ</span>) cancel even harmonics.
                  <br />• <span className="font-semibold">Quadrature Detector:</span> Phase-shifts by −90° at <span className="font-mono">fc</span> and multiplies with <span className="font-mono">r(t)</span>.
                  <br />• <span className="font-semibold">PLL FM Detector:</span> Loop filter VCO control tracks <span className="font-mono">kf m(t)</span> directly with minimal distortion and extended FM threshold.
                </p>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
