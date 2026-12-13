import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  ClipboardCheck,
  FlaskConical,
  GitCompare,
  Radio,
  RefreshCw,
  RotateCcw,
  Waves,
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
import { KNOWN_J0_NULL_BETAS } from '../dsp/angleMod';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
  type CtMessageConfig,
} from '../dsp/ctMessageAdapter';
import type { LabTestReportRow } from '../dsp/dsbScTests';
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
import {
  simulatePm,
  simulatePmAudioPlayback,
  simulatePmVideoFrame,
  solvePmParameters,
  type PmControlMode,
  type PmMessageWaveform,
  type PmParams,
} from '../dsp/pm';
import { createNotTestedPmReport, runPmTestSuite } from '../dsp/pmTests';
import type { WindowType } from '../dsp/types';
import { createWavBlobFromMono } from '../dsp/webAudio';

export const DEFAULT_PM_PARAMS: PmParams = {
  messageWaveform: 'cosine',
  messageAmplitude: 1.5,
  messageFrequency: 25,
  messagePhaseDeg: 0,
  comp2Amplitude: 0.75,
  comp2Frequency: 60,
  comp2PhaseDeg: 0,
  durationSec: 0.16,
  smoothSquare: true,
  rawMessageSamples: null,
  carrierAmplitude: 2.0,
  carrierFrequency: 600,
  carrierPhaseDeg: 0,
  kp: 1.2,
  channelMode: 'impaired',
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 28,
  channelPhaseDisturbanceDeg: 0,
  channelFreqOffsetHz: 0,
  channelBandwidthEnabled: false,
  channelBandwidthHz: 900,
  channelFreqSelectiveEnabled: false,
  channelFreqSelectiveTiltDb: 0,
  channelFreqSelectiveNotchDepthDb: 0,
  noiseSeed: 42,
  limiterEnabled: true,
  pllBandwidthHz: 200,
  pllLoopGain: 1.3,
  pllTrackingRangeHz: 180,
  lpfCutoffHz: 140,
  windowType: 'hann',
};

type PmViewTab = 'tx' | 'spectrum' | 'channel' | 'rx' | 'compare' | 'all';

function toDbArray(arr: Float64Array): number[] {
  return Array.from(arr, (v) => 20 * Math.log10(Math.max(v, 1e-6)));
}

export function PmLab() {
  const [inputSource, setInputSource] = useState<LabInputSource>('math');
  const [mathMode, setMathMode] = useState<'classic' | 'ct'>('classic');
  const [ctConfig, setCtConfig] = useState<CtMessageConfig>(() => ({
    ...DEFAULT_CT_MESSAGE_CONFIG,
    amplitude: 1.5,
    frequencyHz: 25,
    durationSec: 0.16,
  }));
  const [params, setParams] = useState<PmParams>(DEFAULT_PM_PARAMS);
  const [controlMode, setControlMode] = useState<PmControlMode>('direct');
  const [targetBetaP, setTargetBetaP] = useState<number>(1.8);
  const [targetDeltaFpHz, setTargetDeltaFpHz] = useState<number>(45);
  const [syncZoomAllPlots, setSyncZoomAllPlots] = useState<boolean>(false);
  const [viewTab, setViewTab] = useState<PmViewTab>('tx');
  const [bottomTab, setBottomTab] = useState<'experiments' | 'tests' | 'theory'>('experiments');
  const [spectrumDomain, setSpectrumDomain] = useState<'double' | 'single'>('double');
  const [spectrumScale, setSpectrumScale] = useState<'linear' | 'db'>('linear');
  const [zoomPercent, setZoomPercent] = useState(35);
  const [testReport, setTestReport] = useState<LabTestReportRow[]>(() => createNotTestedPmReport());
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
    setTestReport(runPmTestSuite());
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

  const solvedPm = useMemo(
    () =>
      solvePmParameters({
        mode: inputSource === 'math' ? controlMode : 'direct',
        messageAmplitude: activeAm,
        messageFrequency: activeFm,
        kp: params.kp,
        targetBetaP,
        targetDeltaFpHz,
      }),
    [inputSource, controlMode, activeAm, activeFm, params.kp, targetBetaP, targetDeltaFpHz]
  );

  const effectiveParams = useMemo<PmParams>(() => {
    const resolvedKp = solvedPm.kp;
    if (inputSource === 'audio') {
      return {
        ...params,
        kp: resolvedKp,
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
        kp: resolvedKp,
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
        kp: resolvedKp,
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
      kp: resolvedKp,
      rawMessageSamples: null,
    };
  }, [
    inputSource,
    mathMode,
    ctConfig,
    params,
    solvedPm.kp,
    audioClip.rawSamples,
    audioData.sampleRate,
    audioBandwidthHz,
    audioGain,
    audioNormalize,
    audioIntervalSec,
    videoExtracted,
    videoBandwidthHz,
  ]);

  const sim = useMemo(() => simulatePm(effectiveParams), [effectiveParams]);

  const audioPlayback = useMemo(() => {
    if (inputSource !== 'audio') return null;
    const channelArr = getAudioChannelArray(audioData, audioChannel);
    return simulatePmAudioPlayback(channelArr, audioData.sampleRate, {
      kp: effectiveParams.kp,
      carrierAmplitude: params.carrierAmplitude,
      carrierFrequency: Math.max(6000, params.carrierFrequency),
      messageBandwidthHz: audioBandwidthHz,
      channelGain: params.channelGain,
      noiseEnabled: params.noiseEnabled,
      channelSnrDb: params.channelSnrDb,
      channelPhaseDisturbanceDeg: params.channelPhaseDisturbanceDeg,
      channelFreqOffsetHz: params.channelFreqOffsetHz,
      limiterEnabled: params.limiterEnabled,
      pllBandwidthHz: Math.max(1500, params.pllBandwidthHz),
      pllLoopGain: params.pllLoopGain,
      pllTrackingRangeHz: Math.max(2000, params.pllTrackingRangeHz),
      lpfCutoffHz: Math.max(audioBandwidthHz * 1.15, params.lpfCutoffHz),
      maxDurationSec: 1.25,
      noiseSeed: params.noiseSeed,
    });
  }, [
    inputSource,
    audioData,
    audioChannel,
    params.kp,
    params.carrierAmplitude,
    params.carrierFrequency,
    audioBandwidthHz,
    params.channelGain,
    params.noiseEnabled,
    params.channelSnrDb,
    params.channelPhaseDisturbanceDeg,
    params.channelFreqOffsetHz,
    params.limiterEnabled,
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
    return simulatePmVideoFrame(activeFrame, comp, {
      kp: effectiveParams.kp,
      carrierAmplitude: params.carrierAmplitude,
      carrierFrequency: Math.max(600, params.carrierFrequency),
      messageBandwidthHz: videoBandwidthHz,
      channelGain: params.channelGain,
      noiseEnabled: params.noiseEnabled,
      channelSnrDb: params.channelSnrDb,
      channelPhaseDisturbanceDeg: params.channelPhaseDisturbanceDeg,
      channelFreqOffsetHz: params.channelFreqOffsetHz,
      limiterEnabled: params.limiterEnabled,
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
    params.kp,
    params.carrierAmplitude,
    params.carrierFrequency,
    params.channelGain,
    params.noiseEnabled,
    params.channelSnrDb,
    params.channelPhaseDisturbanceDeg,
    params.channelFreqOffsetHz,
    params.limiterEnabled,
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
        carrierFrequency: Math.max(8000, p.carrierFrequency),
        pllBandwidthHz: 3200,
        pllTrackingRangeHz: 3500,
        lpfCutoffHz: 2200,
        durationSec: audioIntervalSec,
      }));
    } else if (mode === 'video') {
      setParams((p) => ({
        ...p,
        messageAmplitude: 1.0,
        carrierFrequency: 1000,
        kp: 1.4,
        pllBandwidthHz: 240,
        pllTrackingRangeHz: 260,
        lpfCutoffHz: 220,
        durationSec: 0.25,
      }));
    } else {
      setParams((p) => ({
        ...DEFAULT_PM_PARAMS,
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
    setInputSource('math');
    setMathMode('classic');
    setControlMode('direct');
    switch (id) {
      case 'tx-kp':
        setParams({ ...DEFAULT_PM_PARAMS, kp: 2.6, messageAmplitude: 1.5, carrierFrequency: 600 });
        setViewTab('tx');
        break;
      case 'tx-am':
        setParams({ ...DEFAULT_PM_PARAMS, kp: 1.2, messageAmplitude: 2.4, messageFrequency: 25 });
        setViewTab('tx');
        break;
      case 'tx-fm':
        setParams({
          ...DEFAULT_PM_PARAMS,
          kp: 1.2,
          messageAmplitude: 1.5,
          messageFrequency: 65,
          carrierFrequency: 800,
          lpfCutoffHz: 180,
        });
        setViewTab('tx');
        break;
      case 'tx-bessel':
        setParams({
          ...DEFAULT_PM_PARAMS,
          messageWaveform: 'sine',
          messageAmplitude: 1.0,
          kp: KNOWN_J0_NULL_BETAS[0],
          messageFrequency: 40,
          carrierFrequency: 800,
          durationSec: 0.2,
        });
        setViewTab('spectrum');
        break;
      case 'tx-nonsin':
        setParams({
          ...DEFAULT_PM_PARAMS,
          messageWaveform: 'square',
          smoothSquare: true,
          messageAmplitude: 1.2,
          messageFrequency: 20,
          kp: 1.4,
          carrierFrequency: 800,
        });
        setViewTab('tx');
        break;
      case 'rx-ideal':
        setParams({ ...DEFAULT_PM_PARAMS, noiseEnabled: false, pllBandwidthHz: 220, pllLoopGain: 1.4 });
        setViewTab('rx');
        break;
      case 'rx-noise':
        setParams({
          ...DEFAULT_PM_PARAMS,
          channelGain: 0.45,
          noiseEnabled: true,
          channelSnrDb: 12,
          limiterEnabled: true,
        });
        setViewTab('rx');
        break;
      case 'rx-track':
        setParams({
          ...DEFAULT_PM_PARAMS,
          kp: 1.8,
          channelPhaseDisturbanceDeg: 35,
          pllBandwidthHz: 240,
          pllLoopGain: 1.5,
        });
        setViewTab('rx');
        break;
      case 'rx-bw':
        setParams({
          ...DEFAULT_PM_PARAMS,
          noiseEnabled: true,
          channelSnrDb: 16,
          pllBandwidthHz: 55,
          pllLoopGain: 0.9,
        });
        setViewTab('rx');
        break;
      case 'rx-offset':
        setParams({
          ...DEFAULT_PM_PARAMS,
          channelFreqOffsetHz: 220,
          pllTrackingRangeHz: 120,
          pllBandwidthHz: 180,
        });
        setViewTab('rx');
        break;
      case 'rx-alt':
        setParams({
          ...DEFAULT_PM_PARAMS,
          messageWaveform: 'cosine',
          kp: 1.4,
          noiseEnabled: false,
        });
        setViewTab('rx');
        break;
    }
  };

  const timeMs = useMemo(() => Array.from(sim.t, (v) => v * 1000), [sim.t]);
  const totalMs = sim.t[sim.t.length - 1] * 1000;
  const zoomMaxMs = Math.max(5, (totalMs * zoomPercent) / 100);

  const specFreqs = useMemo(
    () =>
      Array.from(
        spectrumDomain === 'double' ? sim.spectrumPm.freqsDouble : sim.spectrumPm.freqsSingle
      ),
    [sim.spectrumPm, spectrumDomain]
  );

  const specPmMag = useMemo(() => {
    const src = spectrumDomain === 'double' ? sim.spectrumPm.ampDouble : sim.spectrumPm.ampSingle;
    return spectrumScale === 'db' ? toDbArray(src) : Array.from(src);
  }, [sim.spectrumPm, spectrumDomain, spectrumScale]);

  const specNbMag = useMemo(() => {
    const src =
      spectrumDomain === 'double'
        ? sim.spectrumNarrowbandApprox.ampDouble
        : sim.spectrumNarrowbandApprox.ampSingle;
    return spectrumScale === 'db' ? toDbArray(src) : Array.from(src);
  }, [sim.spectrumNarrowbandApprox, spectrumDomain, spectrumScale]);

  const plotXRange = syncZoomAllPlots ? [0, zoomMaxMs] : [0, totalMs];

  const txMsgPlotData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(sim.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Message m(t)',
        line: { color: '#2563eb', width: 2 },
      },
    ],
    [timeMs, sim.message]
  );

  const txPhaseDevPlotData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(sim.phaseDeviationRad),
        type: 'scatter',
        mode: 'lines',
        name: 'Phase Deviation Δφ(t) = kp·m(t)',
        line: { color: '#7c3aed', width: 2 },
      },
    ],
    [timeMs, sim.phaseDeviationRad]
  );

  const txDerivativePlotData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(sim.messageDerivative),
        type: 'scatter',
        mode: 'lines',
        name: 'Derivative dm(t)/dt (V/s)',
        line: { color: '#0284c7', width: 2 },
      },
    ],
    [timeMs, sim.messageDerivative]
  );

  const txFreqDevPlotData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(sim.freqDeviationHz),
        type: 'scatter',
        mode: 'lines',
        name: 'Theoretical Δfi(t) = (kp/2π)·dm/dt',
        line: { color: '#059669', width: 2.2 },
      },
      {
        x: timeMs,
        y: Array.from(sim.numericalFreqDeviationHz),
        type: 'scatter',
        mode: 'lines',
        name: 'Numerical (1/2π)·dψ/dt − fc',
        line: { color: '#f59e0b', width: 1.6, dash: 'dash' },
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
    ],
    [timeMs, totalMs, sim.freqDeviationHz, sim.numericalFreqDeviationHz]
  );

  const txInstFreqPlotData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(sim.instFreqHz),
        type: 'scatter',
        mode: 'lines',
        name: 'Instantaneous Freq fi(t) = fc + Δfi(t)',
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
    ],
    [timeMs, totalMs, sim.instFreqHz, effectiveParams.carrierFrequency]
  );

  const txPmWaveData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(sim.pmSignal),
        type: 'scatter',
        mode: 'lines',
        name: 'PM Output s_PM(t)',
        line: { color: '#0f172a', width: 1.75 },
      },
      {
        x: timeMs,
        y: Array.from(sim.narrowbandApprox),
        type: 'scatter',
        mode: 'lines',
        name: 'NBPM Approx',
        line: { color: '#f59e0b', width: 1.4, dash: 'dot' },
      },
    ],
    [timeMs, sim.pmSignal, sim.narrowbandApprox]
  );

  const rxRecoveryData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(sim.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Original m(t)',
        line: { color: '#0f172a', width: 2 },
      },
      {
        x: timeMs,
        y: Array.from(sim.recoveredMessagePll),
        type: 'scatter',
        mode: 'lines',
        name: 'PLL Recovered m̂(t)',
        line: { color: '#2563eb', width: 2, dash: 'dash' },
      },
      {
        x: timeMs,
        y: Array.from(sim.recoveredMessageFreqIntRaw),
        type: 'scatter',
        mode: 'lines',
        name: 'Alt. Freq-Det + Integrator (Raw Drift)',
        line: { color: '#dc2626', width: 1.3, dash: 'dot' },
      },
    ],
    [timeMs, sim.message, sim.recoveredMessagePll, sim.recoveredMessageFreqIntRaw]
  );

  const rxPllPhaseData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(sim.phaseDeviationRad),
        type: 'scatter',
        mode: 'lines',
        name: 'Tx Phase Dev kp·m(t)',
        line: { color: '#0f172a', width: 2 },
      },
      {
        x: timeMs,
        y: Array.from(sim.pllTrackedPhaseDevRad),
        type: 'scatter',
        mode: 'lines',
        name: 'PLL Tracked Phase φ̂(t)',
        line: { color: '#059669', width: 1.9, dash: 'dash' },
      },
    ],
    [timeMs, sim.phaseDeviationRad, sim.pllTrackedPhaseDevRad]
  );

  const besselChartData: Data[] = useMemo(
    () => [
      {
        x: sim.besselRows.map((r) => (r.order === 0 ? 'J0 (Carrier)' : `J${r.order} (±${r.order}fm)`)),
        y: sim.besselRows.map((r) => r.carrierOrSidebandVoltageV),
        type: 'bar',
        name: 'Theoretical Ac|Jn(βp)| (V)',
        marker: { color: '#2563eb' },
      },
    ],
    [sim.besselRows]
  );

  const telemetryCards = [
    { label: 'Message BW W', value: `${sim.metrics.messageBandwidthHz.toFixed(0)} Hz` },
    { label: 'Carrier Amp Ac', value: `${sim.metrics.carrierAmplitudeV.toFixed(2)} V` },
    { label: 'Carrier Freq fc', value: `${sim.metrics.carrierFrequencyHz.toFixed(0)} Hz` },
    { label: 'Sensitivity kp', value: `${sim.metrics.kpRadPerV.toFixed(2)} rad/V` },
    { label: 'Peak Phase Δφ', value: `${sim.metrics.peakPhaseDeviationRad.toFixed(3)} rad` },
    { label: 'Peak Freq Δf', value: `${sim.metrics.peakFrequencyDeviationHz.toFixed(1)} Hz` },
    {
      label: 'Mod Index βp',
      value: `${sim.metrics.pmModulationIndex.toFixed(3)} (${sim.metrics.isNarrowband ? 'NBPM' : 'WBPM'})`,
    },
    { label: 'Carson BW B_PM', value: `${sim.metrics.carsonBandwidthHz.toFixed(1)} Hz` },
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
      label: 'Phase Err RMS',
      value: `${sim.metrics.phaseEstimationErrorRadRms.toFixed(4)} rad (${sim.metrics.pllLocked ? 'Locked' : 'Unlocked'})`,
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
              Chapter 3 · Angle Modulation · Independent Transmitter &amp; Receiver Simulator
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              Phase Modulation (PM) – Transmitter and Receiver Laboratory
            </h1>
            <p className="text-xs leading-relaxed text-slate-600">
              Investigate direct phase modulation{' '}
              <span className="font-mono font-medium text-slate-800">
                s_PM(t) = Ac cos[2πfct + kp m(t)]
              </span>
              , instantaneous phase and frequency deviation, Bessel-function sidebands and carrier
              nulls, Carson&apos;s bandwidth rule, AWGN + amplitude limiting, and coherent PLL phase
              demodulation compared against frequency-detector + integrator recovery.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setIsSteppingFrames(false);
              setInputSource('math');
              setMathMode('classic');
              setControlMode('direct');
              setTargetBetaP(1.8);
              setTargetDeltaFpHz(45);
              setParams(DEFAULT_PM_PARAMS);
              setActiveExpId(null);
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset PM Lab
          </button>
        </div>

        {/* 13-Metric Live Telemetry Strip */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7">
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
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Waveform Shape
                    </label>
                    <select
                      value={params.messageWaveform}
                      onChange={(e) =>
                        setParams((p) => ({
                          ...p,
                          messageWaveform: e.target.value as PmMessageWaveform,
                        }))
                      }
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                    >
                      <option value="cosine">Cosine Wave — Am cos(2πfmt + φm)</option>
                      <option value="sine">Sine Wave — Am sin(2πfmt + φm)</option>
                      <option value="triangle">Triangle Wave</option>
                      <option value="square">Square Wave</option>
                      <option value="composite">Two-Tone Composite</option>
                    </select>
                  </div>

                  {params.messageWaveform === 'square' && (
                    <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 space-y-1.5 text-[11px] text-amber-900">
                      <label className="flex items-center justify-between gap-2 font-semibold cursor-pointer">
                        <span>Band-Limited Smoothing (Physical Edge)</span>
                        <input
                          type="checkbox"
                          checked={params.smoothSquare}
                          onChange={(e) =>
                            setParams((p) => ({ ...p, smoothSquare: e.target.checked }))
                          }
                          className="rounded border-slate-300 text-blue-600"
                        />
                      </label>
                      <p className="leading-snug text-amber-800">
                        An ideal square wave has step discontinuities where dm/dt → ±∞, creating
                        impulse spikes in fi(t). Enable smoothing to inspect finite rise-time physics.
                      </p>
                    </div>
                  )}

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
                  <ControlSlider
                    label="Message Phase φm"
                    value={params.messagePhaseDeg}
                    min={-180}
                    max={180}
                    step={5}
                    unit="°"
                    decimals={0}
                    onChange={(v) => setParams((p) => ({ ...p, messagePhaseDeg: v }))}
                  />

                  {params.messageWaveform === 'composite' && (
                    <div className="space-y-2.5 rounded-md border border-slate-200 bg-slate-50 p-2.5">
                      <div className="text-[11px] font-semibold text-slate-700">
                        Second Tone Component
                      </div>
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
                    className="rounded border-slate-300 text-blue-600"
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

          {/* Carrier & Phase Modulator */}
          <div className="space-y-3 border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                2. Carrier &amp; PM Modulator
              </div>
              {inputSource === 'math' && (
                <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800">
                  {controlMode === 'direct' ? 'Mode A: Direct' : 'Mode B: Target'}
                </span>
              )}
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
                      setParams((p) => ({ ...p, kp: Number(solvedPm.kp.toFixed(3)) }));
                      setControlMode('direct');
                    }}
                    className={`rounded px-2 py-1 transition-colors ${
                      controlMode === 'direct'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Mode A: Direct (kp)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTargetBetaP(Number(solvedPm.betaP.toFixed(2)));
                      setTargetDeltaFpHz(Number(solvedPm.deltaFpHz.toFixed(1)));
                      setControlMode((m) => (m === 'direct' ? 'target-beta' : m));
                    }}
                    className={`rounded px-2 py-1 transition-colors ${
                      controlMode !== 'direct'
                        ? 'bg-white text-blue-700 shadow-xs'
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
                        setTargetBetaP(Number(solvedPm.betaP.toFixed(2)));
                        setControlMode('target-beta');
                      }}
                      className={`rounded px-2 py-1 ${
                        controlMode === 'target-beta'
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Target βp
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTargetDeltaFpHz(Number(solvedPm.deltaFpHz.toFixed(1)));
                        setControlMode('target-deltaf');
                      }}
                      className={`rounded px-2 py-1 ${
                        controlMode === 'target-deltaf'
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Target Δfp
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
              min={inputSource === 'audio' ? 4000 : inputSource === 'video' ? 400 : 250}
              max={inputSource === 'audio' ? 16000 : 2500}
              step={inputSource === 'audio' ? 500 : 50}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, carrierFrequency: v }))}
            />

            {inputSource !== 'math' || controlMode === 'direct' ? (
              <ControlSlider
                label="Phase Sensitivity kp [Controlled]"
                value={params.kp}
                min={0.05}
                max={6.0}
                step={0.05}
                unit="rad/V"
                decimals={2}
                onChange={(v) => setParams((p) => ({ ...p, kp: v }))}
              />
            ) : controlMode === 'target-beta' ? (
              <ControlSlider
                label="Target Mod Index βp [Controlled]"
                value={targetBetaP}
                min={0.1}
                max={10.0}
                step={0.05}
                unit="rad"
                decimals={2}
                onChange={(v) => {
                  setTargetBetaP(v);
                  const next = solvePmParameters({
                    mode: 'target-beta',
                    messageAmplitude: activeAm,
                    messageFrequency: activeFm,
                    kp: params.kp,
                    targetBetaP: v,
                    targetDeltaFpHz,
                  });
                  setTargetDeltaFpHz(Number(next.deltaFpHz.toFixed(1)));
                  setParams((p) => ({ ...p, kp: next.kp }));
                }}
              />
            ) : (
              <ControlSlider
                label="Target Peak Freq Dev Δfp [Controlled]"
                value={targetDeltaFpHz}
                min={5}
                max={400}
                step={1}
                unit="Hz"
                decimals={1}
                onChange={(v) => {
                  setTargetDeltaFpHz(v);
                  const next = solvePmParameters({
                    mode: 'target-deltaf',
                    messageAmplitude: activeAm,
                    messageFrequency: activeFm,
                    kp: params.kp,
                    targetBetaP,
                    targetDeltaFpHz: v,
                  });
                  setTargetBetaP(Number(next.betaP.toFixed(2)));
                  setParams((p) => ({ ...p, kp: next.kp }));
                }}
              />
            )}

            {/* Controlled vs Calculated Parameter Summary */}
            <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 space-y-1 font-mono text-[11px] tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">
                  kp{' '}
                  {inputSource !== 'math' || controlMode === 'direct'
                    ? '(Controlled)'
                    : controlMode === 'target-beta'
                      ? '(Calc: βp/Am)'
                      : '(Calc: Δfp/(Am·fm))'}
                </span>
                <span className="font-semibold text-slate-900">{solvedPm.kp.toFixed(3)} rad/V</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">
                  βp = kp·Am {inputSource === 'math' && controlMode === 'target-beta' ? '(Controlled)' : '(Calculated)'}
                </span>
                <span className="font-semibold text-blue-700">{solvedPm.betaP.toFixed(3)} rad</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">
                  Δfp = βp·fm {inputSource === 'math' && controlMode === 'target-deltaf' ? '(Controlled)' : '(Calculated)'}
                </span>
                <span className="font-semibold text-emerald-700">{solvedPm.deltaFpHz.toFixed(2)} Hz</span>
              </div>
            </div>

            <ControlSlider
              label="Initial Carrier Phase φc"
              value={params.carrierPhaseDeg}
              min={-180}
              max={180}
              step={5}
              unit="°"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, carrierPhaseDeg: v }))}
            />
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
              channelBandwidthHz={params.channelBandwidthHz ?? 900}
              onChannelBandwidthHzChange={(v) =>
                setParams((p) => ({ ...p, channelBandwidthHz: v }))
              }
              bwMinHz={inputSource === 'audio' ? 400 : 40}
              bwMaxHz={inputSource === 'audio' ? 12000 : 2500}
              bwStepHz={inputSource === 'audio' ? 100 : 20}
              phaseDistortionDeg={params.channelPhaseDisturbanceDeg}
              onPhaseDistortionDegChange={(v) =>
                setParams((p) => ({ ...p, channelPhaseDisturbanceDeg: v }))
              }
              showFreqOffset
              freqOffsetHz={params.channelFreqOffsetHz}
              onFreqOffsetHzChange={(v) => setParams((p) => ({ ...p, channelFreqOffsetHz: v }))}
              freqOffsetMaxHz={250}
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
                className="flex items-center gap-1.5 text-[11px] font-medium text-blue-700 hover:text-blue-800"
              >
                <RefreshCw className="h-3 w-3" />
                Resample Noise Realization
              </button>
            )}
          </div>

          {/* Receiver */}
          <div className="space-y-3 border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              4. 07. PM Receiver (Limiter + PLL)
            </div>
            <label className="flex items-center justify-between text-xs font-medium text-slate-700 cursor-pointer">
              <span>Amplitude Limiter Active</span>
              <input
                type="checkbox"
                checked={params.limiterEnabled}
                onChange={(e) => setParams((p) => ({ ...p, limiterEnabled: e.target.checked }))}
                className="rounded border-slate-300 text-blue-600"
              />
            </label>
            <ControlSlider
              label="PLL Loop Bandwidth"
              value={params.pllBandwidthHz}
              min={30}
              max={inputSource === 'audio' ? 5000 : 600}
              step={10}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, pllBandwidthHz: v }))}
            />
            <ControlSlider
              label="PLL Loop Gain"
              value={params.pllLoopGain}
              min={0.2}
              max={3.0}
              step={0.1}
              unit="×"
              decimals={1}
              onChange={(v) => setParams((p) => ({ ...p, pllLoopGain: v }))}
            />
            <ControlSlider
              label="PLL Tracking Range"
              value={params.pllTrackingRangeHz}
              min={40}
              max={inputSource === 'audio' ? 5000 : 500}
              step={10}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, pllTrackingRangeHz: v }))}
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
          {/* View Tab Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5">
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'tx', label: 'Transmitter & Phase', Icon: Radio },
                  { id: 'spectrum', label: 'Spectrum & Bessel', Icon: Waves },
                  { id: 'channel', label: 'Channel', Icon: Activity },
                  { id: 'rx', label: 'Receiver & PLL', Icon: Activity },
                  { id: 'compare', label: 'PM vs FM', Icon: GitCompare },
                  { id: 'all', label: 'All Signals', Icon: Activity },
                ] as { id: PmViewTab; label: string; Icon: typeof Radio }[]
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setViewTab(id)}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    viewTab === id
                      ? 'bg-blue-600 text-white'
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
                    className="rounded border-slate-300 text-blue-600"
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
              title="PM Audio Transmission & Reconstruction Playback"
              subtitle={`Real Web Audio samples modulated at fc = ${Math.max(6000, params.carrierFrequency)} Hz (kp = ${effectiveParams.kp.toFixed(2)} rad/V), transmitted through AWGN, and recovered via PLL PM demodulator.`}
              channelLabel={audioChannel}
              recoveredLabel="PLL Recovered Audio"
              origUrl={origAudioUrl}
              recUrl={recAudioUrl}
              correlation={audioPlayback.correlation}
              outputSnrDb={audioPlayback.outputSnrDb}
              rmse={audioPlayback.rmse}
            />
          )}

          {inputSource === 'video' && activeFrame && (
            <VideoTransmissionStageCard
              title="PM Video Frame Transmission, HTML5 Playback & PLL Reconstruction"
              subtitle={
                extractionMode === 'temporal-roi'
                  ? `Temporal ROI (${roiX}, ${roiY}) r=${roiRadius} px across ${videoFrames.length} frames drives PM phase deviation, while full-frame scanline PM + PLL verifies video recovery.`
                  : `Extracts ${extractionMode === 'horizontal' ? `row y=${scanPosition}` : `column x=${scanPosition}`} (${videoComponent}) and reconstructs the entire frame through PM modulation, limiting, and PLL recovery.`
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
              reconstructedLabel={`PM Reconstructed Frame (${videoComponent === 'rgb' ? 'RGB' : 'Luminance'})`}
              frameMse={videoFrameResult?.mse}
              framePsnrDb={videoFrameResult?.psnrDb}
              frameCorrelation={videoFrameResult?.correlation}
            />
          )}

          {/* Transmitter View */}
          {(viewTab === 'tx' || viewTab === 'all') && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs xl:col-span-7">
                  <div className="font-semibold text-slate-900 mb-2">
                    PM Transmitter → Channel → PLL Receiver Chain
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-slate-700">
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-1">
                      m(t) [{inputSource === 'audio' ? 'Audio' : inputSource === 'video' ? 'Video' : mathMode === 'ct' ? ctConfig.signalType : params.messageWaveform}]
                    </span>
                    <span>→</span>
                    <span className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-blue-900">
                      PM Modulator (kp={effectiveParams.kp.toFixed(2)}, βp={sim.metrics.pmModulationIndex.toFixed(2)})
                    </span>
                    <span>→</span>
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-1">
                      {params.channelMode === 'ideal' ? 'Ideal' : params.noiseEnabled ? `AWGN (${params.channelSnrDb} dB)` : 'Clean Ch'}
                    </span>
                    <span>→</span>
                    <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-900">
                      {params.limiterEnabled ? 'Limiter → ' : ''}PLL Phase Demodulator
                    </span>
                    <span>→</span>
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-1">
                      m̂(t) (ρ={sim.metrics.correlation.toFixed(4)})
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 font-mono text-[11px] tabular-nums">
                    <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                      <div className="text-[10px] font-sans uppercase text-slate-500">Phase Proportionality</div>
                      <div className="font-semibold text-slate-900">ρ(Δφ, m) = {sim.metrics.phaseMsgCorrelation.toFixed(5)}</div>
                    </div>
                    <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                      <div className="text-[10px] font-sans uppercase text-slate-500">m(t) vs dm/dt Angle</div>
                      <div className="font-semibold text-slate-900">{sim.metrics.messageDerivPhaseDiffDeg.toFixed(2)}°</div>
                    </div>
                    <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                      <div className="text-[10px] font-sans uppercase text-slate-500">Num. Diff. Error</div>
                      <div className="font-semibold text-slate-900">RMSE {sim.metrics.freqDevNumericalRmseHz.toExponential(2)} Hz</div>
                    </div>
                  </div>
                </div>

                {/* Mathematical Relationships & Live Numerical Values Box */}
                <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-4 text-xs xl:col-span-5 space-y-1.5">
                  <div className="font-semibold text-slate-900">
                    PM Mathematical Relationships &amp; Live Calculated Values
                  </div>
                  <div className="font-mono text-[11px] text-slate-800 space-y-1 tabular-nums">
                    <div>s_PM(t) = {effectiveParams.carrierAmplitude.toFixed(2)} cos[2π({effectiveParams.carrierFrequency})t + {effectiveParams.kp.toFixed(3)}·m(t)]</div>
                    <div>Δφ(t) = kp·m(t) · Peak = {sim.metrics.peakPhaseDeviationRad.toFixed(3)} rad · βp = kp·Am = {sim.metrics.pmModulationIndex.toFixed(3)}</div>
                    <div>fi(t) = fc + (kp/2π)·dm/dt · Δfi(t) centered at 0 Hz (fc = {effectiveParams.carrierFrequency} Hz)</div>
                    <div>Δfp = βp·fm = {sim.metrics.peakFrequencyDeviationHz.toFixed(2)} Hz · Max Num Err = {sim.metrics.freqDevNumericalMaxErrHz.toExponential(2)} Hz</div>
                  </div>
                </div>
              </div>

              {/* 6 Separate Clearly Labeled PM Plots */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <PlotlyChart
                  data={txMsgPlotData}
                  layout={{
                    title: { text: '1. Message Signal m(t)' },
                    xaxis: { title: { text: 'Time t (ms)' }, range: plotXRange },
                    yaxis: { title: { text: 'Amplitude m(t) (V)' } },
                  }}
                  height={235}
                />

                <PlotlyChart
                  data={txPhaseDevPlotData}
                  layout={{
                    title: {
                      text: `2. Phase Deviation Δφ(t) = kp·m(t) · Peak = ${sim.metrics.peakPhaseDeviationRad.toFixed(3)} rad`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' }, range: plotXRange },
                    yaxis: { title: { text: 'Phase Deviation Δφ(t) (rad)' } },
                  }}
                  height={235}
                />

                <PlotlyChart
                  data={txDerivativePlotData}
                  layout={{
                    title: {
                      text: `3. Message Derivative dm(t)/dt (Angle vs m(t): ${sim.metrics.messageDerivPhaseDiffDeg.toFixed(1)}° quadrature)`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' }, range: plotXRange },
                    yaxis: { title: { text: 'Slope dm/dt (V/s)' } },
                  }}
                  height={235}
                />

                <PlotlyChart
                  data={txFreqDevPlotData}
                  layout={{
                    title: {
                      text: `4. Frequency Deviation Δfi(t) = (kp/2π)dm/dt (Centered at 0 Hz · Num RMSE = ${sim.metrics.freqDevNumericalRmseHz.toExponential(2)} Hz)`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' }, range: plotXRange },
                    yaxis: { title: { text: 'Freq Deviation Δfi(t) (Hz)' } },
                  }}
                  height={235}
                />

                <PlotlyChart
                  data={txInstFreqPlotData}
                  layout={{
                    title: {
                      text: `5. Instantaneous Frequency fi(t) = fc + Δfi(t) (Centered at fc = ${effectiveParams.carrierFrequency} Hz)`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' }, range: plotXRange },
                    yaxis: { title: { text: 'Inst. Frequency fi(t) (Hz)' } },
                  }}
                  height={250}
                />

                <PlotlyChart
                  data={txPmWaveData}
                  layout={{
                    title: {
                      text: `6. PM Modulated Carrier s_PM(t) · Envelope Var = ${sim.metrics.constantEnvelopeVariationPct.toFixed(3)}%`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' }, range: [0, zoomMaxMs] },
                    yaxis: { title: { text: 'Voltage s_PM(t) (V)' } },
                  }}
                  height={250}
                />
              </div>
            </div>
          )}

          {/* Spectrum & Bessel View */}
          {(viewTab === 'spectrum' || viewTab === 'all') && (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-slate-900">
                      PM Magnitude Spectrum &amp; Bessel Sideband Analysis
                    </div>
                    <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                      Regime: {sim.metrics.isNarrowband ? 'Narrowband PM (βp < 0.3)' : 'Wideband PM'} ·
                      Carson B_PM = {sim.metrics.carsonBandwidthHz.toFixed(1)} Hz · Measured BW ={' '}
                      {sim.metrics.measuredBandwidthHz.toFixed(1)} Hz · Significant Pairs ={' '}
                      {sim.metrics.besselSignificantSidebandPairs}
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
                            messageWaveform: 'sine',
                            messageAmplitude: 1.0,
                            kp: Number(betaVal.toFixed(4)),
                          }))
                        }
                        className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-mono font-semibold text-blue-800 hover:bg-blue-100"
                      >
                        J0 Null #{idx + 1} (βp={betaVal.toFixed(4)})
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
                      y: specPmMag,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Exact PM Spectrum |S_PM(f)|',
                      line: { color: '#2563eb', width: 2 },
                    },
                    {
                      x: specFreqs,
                      y: specNbMag,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Narrowband PM Approx |S_NBPM(f)|',
                      line: { color: '#f59e0b', width: 1.5, dash: 'dot' },
                    },
                  ]}
                  layout={{
                    title: {
                      text: `PM Spectrum vs. NBPM Approximation (Carson B_PM = ${sim.metrics.carsonBandwidthHz.toFixed(1)} Hz)`,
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
                  height={320}
                />

                <PlotlyChart
                  data={besselChartData}
                  layout={{
                    title: {
                      text: `Bessel Coefficients Ac|Jn(βp)| for βp = ${sim.metrics.pmModulationIndex.toFixed(3)} rad`,
                    },
                    xaxis: { title: { text: 'Sideband Order n' } },
                    yaxis: { title: { text: 'Theoretical Line Amplitude (V)' } },
                  }}
                  height={250}
                />

                <div className="overflow-x-auto rounded border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Order n</th>
                        <th className="px-3 py-2 font-semibold">LSB (Hz)</th>
                        <th className="px-3 py-2 font-semibold">USB (Hz)</th>
                        <th className="px-3 py-2 font-semibold">Jn(βp)</th>
                        <th className="px-3 py-2 font-semibold">Ac|Jn(βp)|</th>
                        <th className="px-3 py-2 font-semibold">Rel. Amp</th>
                        <th className="px-3 py-2 font-semibold">Significant (&ge; 1%)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 font-mono text-[11px] tabular-nums">
                      {sim.besselRows.slice(0, 12).map((row) => (
                        <tr key={row.order} className={row.isSignificant ? 'bg-white' : 'bg-slate-50 text-slate-400'}>
                          <td className="px-3 py-1.5 font-semibold text-slate-900">
                            {row.order === 0 ? 'n=0 (Carrier)' : `n=${row.order}`}
                          </td>
                          <td className="px-3 py-1.5">{row.lowerFreqHz.toFixed(1)}</td>
                          <td className="px-3 py-1.5">{row.upperFreqHz.toFixed(1)}</td>
                          <td className="px-3 py-1.5">{row.besselCoeff.toFixed(4)}</td>
                          <td className="px-3 py-1.5">{row.carrierOrSidebandVoltageV.toFixed(4)} V</td>
                          <td className="px-3 py-1.5">{row.relativeAmplitudePct.toFixed(2)}%</td>
                          <td className="px-3 py-1.5">{row.isSignificant ? 'Yes' : 'No'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Channel Analysis View */}
          {(viewTab === 'channel' || viewTab === 'all') && (
            <ChannelAnalysisPanel
              title="06. Communication Channel — PM Constant-Envelope Link"
              channelMode={params.channelMode ?? 'impaired'}
              t={sim.t}
              transmitted={sim.pmSignal}
              received={sim.received}
              noise={sim.noise}
              channelFreqsHz={sim.channelFreqsHz}
              channelResponseMag={sim.channelResponseMag}
              spectrumTx={sim.spectrumPm}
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

          {/* Receiver & PLL View */}
          {(viewTab === 'rx' || viewTab === 'all') && (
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
                    line: { color: '#2563eb', width: 1.6 },
                  },
                ]}
                layout={{
                  title: {
                    text: `Channel Signal & Amplitude Limiter (${sim.metrics.envelopeBeforeLimiterVarPct.toFixed(2)}% → ${sim.metrics.envelopeAfterLimiterVarPct.toFixed(2)}% envelope var)`,
                  },
                  xaxis: { title: { text: 'Time t (ms)' }, range: [0, zoomMaxMs] },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                }}
                height={250}
              />

              <PlotlyChart
                data={rxPllPhaseData}
                layout={{
                  title: {
                    text: `PLL Phase Tracking (${sim.metrics.pllLocked ? 'LOCKED' : 'OUT OF LOCK'} · Phase Error = ${sim.metrics.phaseEstimationErrorRadRms.toFixed(4)} rad RMS)`,
                  },
                  xaxis: { title: { text: 'Time t (ms)' } },
                  yaxis: { title: { text: 'Phase Deviation (rad)' } },
                }}
                height={270}
              />

              <PlotlyChart
                data={rxRecoveryData}
                layout={{
                  title: {
                    text: `PM Message Recovery: PLL Direct Phase vs. Alt. Freq-Detector + Integrator (ρ_PLL = ${sim.metrics.correlation.toFixed(4)})`,
                  },
                  xaxis: { title: { text: 'Time t (ms)' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                }}
                height={300}
              />
            </div>
          )}

          {/* PM vs FM Comparison */}
          {viewTab === 'compare' && <PmFmComparisonPanel contextLab="pm" />}
        </div>
      </section>

      {/* Bottom Tabs */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-5 py-3">
          {(
            [
              { id: 'experiments', label: 'Guided Experiments (5 Tx + 6 Rx)', Icon: FlaskConical },
              { id: 'tests', label: 'Automated Verification (25 Tests)', Icon: ClipboardCheck },
              { id: 'theory', label: 'Theory & Chapter 3 Equations', Icon: BookOpen },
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
                  Transmitter Experiments (Tx-1 to Tx-5)
                </h3>
                {[
                  {
                    id: 'tx-kp',
                    title: 'Tx-1: Effect of Phase Sensitivity kp',
                    desc: 'Observe Δφ = kpAm growing from narrowband into wideband angle modulation while envelope Ac stays constant.',
                  },
                  {
                    id: 'tx-am',
                    title: 'Tx-2: Effect of Message Amplitude Am',
                    desc: 'Doubling Am increases both peak phase deviation Δφ and peak frequency deviation Δf proportionally.',
                  },
                  {
                    id: 'tx-fm',
                    title: 'Tx-3: Effect of Message Frequency fm',
                    desc: 'In PM, Δφ = kpAm remains invariant with fm, whereas peak frequency deviation Δf = kpAmfm grows linearly!',
                  },
                  {
                    id: 'tx-bessel',
                    title: 'Tx-4: Bessel Sidebands & J0 Carrier Null',
                    desc: 'Set βp = 2.4048 rad to extinguish the carrier line J0(βp) = 0 and inspect sideband orders Jn(βp).',
                  },
                  {
                    id: 'tx-nonsin',
                    title: 'Tx-5: Triangle & Square Wave PM',
                    desc: 'Inspect how piecewise-smooth slopes vs. smoothed square edges drive step jumps and impulses in fi(t).',
                  },
                ].map((exp) => (
                  <button
                    key={exp.id}
                    type="button"
                    onClick={() => runGuidedExperiment(exp.id)}
                    className={`w-full text-left rounded-md border p-3 transition-colors ${
                      activeExpId === exp.id
                        ? 'border-blue-600 bg-blue-50/60'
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
                    id: 'rx-ideal',
                    title: 'Rx-1: Ideal Coherent PLL PM Demodulation',
                    desc: 'Recover m(t) directly from tracked carrier phase deviation kp m(t) with correlation ρ > 0.995.',
                  },
                  {
                    id: 'rx-noise',
                    title: 'Rx-2: AWGN Noise, Attenuation & Amplitude Limiter',
                    desc: 'Observe how channel attenuation and noise corrupt envelope before the limiter strips AM noise.',
                  },
                  {
                    id: 'rx-track',
                    title: 'Rx-3: Dynamic Phase Tracking Under 35° Disturbance',
                    desc: 'Verify Type-2 PLL acquisition and steady-state phase tracking through static channel phase offsets.',
                  },
                  {
                    id: 'rx-bw',
                    title: 'Rx-4: Narrow PLL Loop Bandwidth Tradeoff',
                    desc: 'Reduce PLL bandwidth to 55 Hz and observe amplitude lag vs. out-of-band noise rejection.',
                  },
                  {
                    id: 'rx-offset',
                    title: 'Rx-5: Frequency Offset Beyond Tracking Range',
                    desc: 'Inject a 220 Hz carrier offset exceeding the 120 Hz pull-in range to trigger cycle slipping and loss of lock.',
                  },
                  {
                    id: 'rx-alt',
                    title: 'Rx-6: PLL vs. Frequency Detector + Integrator',
                    desc: 'Compare clean PLL phase recovery against the DC integration drift of frequency discrimination followed by ∫dt.',
                  },
                ].map((exp) => (
                  <button
                    key={exp.id}
                    type="button"
                    onClick={() => runGuidedExperiment(exp.id)}
                    className={`w-full text-left rounded-md border p-3 transition-colors ${
                      activeExpId === exp.id
                        ? 'border-blue-600 bg-blue-50/60'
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
              title="Phase Modulation (PM) Laboratory — 25-Case Automated Verification Suite"
              subtitle="Validates waveform equations, instantaneous phase/frequency, Δφ/Δf scaling, Bessel nulls, Carson bandwidth, PLL tracking, and audio reconstruction."
              rows={testReport}
              onExecute={() => setTestReport(runPmTestSuite())}
              onReset={() => setTestReport(createNotTestedPmReport())}
            />
          )}

          {bottomTab === 'theory' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 text-xs text-slate-700 leading-relaxed">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2">
                <h3 className="font-semibold text-slate-900">1. PM Time-Domain &amp; Spectral Equations</h3>
                <p className="font-mono text-[11px] bg-white p-2 rounded border border-slate-200">
                  s_PM(t) = Ac cos[2πfct + kp m(t)]
                  <br />
                  ψ(t) = 2πfct + kp m(t),   fi(t) = fc + (kp / 2π) · dm(t)/dt
                </p>
                <p>
                  For a single tone <span className="font-mono">m(t) = Am cos(2πfmt)</span>, peak phase
                  deviation is <span className="font-mono">βp = kp Am</span> (independent of{' '}
                  <span className="font-mono">fm</span>), while peak frequency deviation is{' '}
                  <span className="font-mono">Δf = kp Am fm</span>. By Jacobi–Anger expansion, the
                  spectrum consists of sideband pairs at <span className="font-mono">fc ± n fm</span>{' '}
                  with magnitudes <span className="font-mono">Ac |Jn(βp)|</span> and Carson bandwidth{' '}
                  <span className="font-mono">B_PM ≈ 2(Δf + W)</span>.
                </p>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2">
                <h3 className="font-semibold text-slate-900">2. Limiter &amp; Coherent PLL Receiver</h3>
                <p className="font-mono text-[11px] bg-white p-2 rounded border border-slate-200">
                  Hard Limiter → Bandpass → PLL Phase Detector → Loop Filter → VCO Tracked Phase φ̂(t)
                </p>
                <p>
                  An amplitude limiter removes envelope variations introduced by channel fading or
                  additive noise because PM information resides purely in carrier phase zero-crossings.
                  The Type-2 PLL aligns its VCO phase to the received signal; removing the carrier ramp
                  yields <span className="font-mono">kp m(t)</span> directly without the DC-offset
                  runaway caused by integrating a frequency discriminator output.
                </p>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
