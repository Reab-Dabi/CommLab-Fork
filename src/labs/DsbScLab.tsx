import { useEffect, useMemo, useRef, useState } from 'react';
import { GitCompare, Lock, Radio, RotateCcw, Unlock } from 'lucide-react';
import { ChannelControlsCard } from '../components/ChannelControlsCard';
import { ControlSlider } from '../components/ControlSlider';
import { CtSignalControls } from '../components/CtSignalControls';
import {
  DsbChannelStagePanel,
  DsbCoherentReceiverPanel,
  DsbCostasReceiverPanel,
  DsbReceiverComparisonPanel,
  DsbTransmitterStagePanel,
} from '../components/DsbPipelineStagePanels';
import { LabEducationalPanel } from '../components/LabEducationalPanel';
import {
  AudioSourceControls,
  InputSourceSelector,
  VideoSourceControls,
  type LabInputSource,
} from '../components/MediaInputPanel';
import { TestReportPanel } from '../components/TestReportPanel';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
  type CtMessageConfig,
} from '../dsp/ctMessageAdapter';
import {
  createDefaultDsbEndToEndConfig,
  deriveCostasBwFromPiGains,
  deriveCostasPiGainsFromBw,
  simulateDsbEndToEnd,
  type DsbEndToEndConfig,
  type DsbEndToEndFilterType,
  type DsbEndToEndWaveform,
  type DsbReceiverMode,
} from '../dsp/dsbEndToEnd';
import {
  processFullAudioDsb,
  processFullVideoDsb,
  type FullAudioDsbResult,
  type FullVideoDsbResult,
} from '../dsp/dsbMedia';
import {
  createNotTestedDsbReport,
  runDsbFullTestSuite,
  runDsbScTestSuite,
  type LabTestReportRow,
} from '../dsp/dsbScTests';
import {
  decodeMultiChannelAudioFile,
  extractAudioInterval,
  extractAudioTrackFromVideoFile,
  extractFrameScanline,
  extractTemporalVideoSignal,
  extractVideoFramesFromFile,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
  type MultiChannelAudioData,
  type VideoComponentChoice,
  type VideoExtractionMode,
} from '../dsp/mediaInputs';
import { createWavBlobFromMono, createWavBlobFromStereo } from '../dsp/webAudio';

type DsbPipelineTab = 'tx' | 'channel' | 'receiver' | 'tests';

export function DsbScLab() {
  const [inputSource, setInputSource] = useState<LabInputSource>('math');
  const [mathMode, setMathMode] = useState<'classic' | 'ct'>('classic');
  const [ctConfig, setCtConfig] = useState<CtMessageConfig>(() => ({
    ...DEFAULT_CT_MESSAGE_CONFIG,
    signalType: 'sawtooth',
    amplitude: 1.5,
    frequencyHz: 25,
  }));

  const [config, setConfig] = useState<DsbEndToEndConfig>(() =>
    createDefaultDsbEndToEndConfig('math')
  );
  const [activeTab, setActiveTab] = useState<DsbPipelineTab>('tx');
  const [receiverMode, setReceiverMode] = useState<DsbReceiverMode>('coherent');

  // Audio Input State (full-duration end-to-end processing)
  const [audioData, setAudioData] = useState<MultiChannelAudioData>(() =>
    generateSyntheticStereoTestAudio(44100, 1.5)
  );
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [preserveStereo, setPreserveStereo] = useState(true);
  const [audioStartSec, setAudioStartSec] = useState(0.05);
  const [audioIntervalDurSec, setAudioIntervalDurSec] = useState(0.04);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [origAudioUrl, setOrigAudioUrl] = useState<string | null>(null);
  const [recCoherentAudioUrl, setRecCoherentAudioUrl] = useState<string | null>(null);
  const [recCostasAudioUrl, setRecCostasAudioUrl] = useState<string | null>(null);
  const [fullAudioResult, setFullAudioResult] = useState<FullAudioDsbResult | null>(null);
  const [fullAudioProgress, setFullAudioProgress] = useState<{
    pct: number;
    detail: string;
  } | null>(null);
  const audioRunIdRef = useRef(0);

  // Video Input State (full-frame-sequence processing)
  const [videoFrames, setVideoFrames] = useState<ExtractedVideoFrameData[]>(
    () => generateSyntheticVideoFrames(160, 120, 12, 2.0).frames
  );
  const [videoMeta, setVideoMeta] = useState<ExtractedVideoMetadata>(
    () => generateSyntheticVideoFrames(160, 120, 12, 2.0).metadata
  );
  const [videoAudioTrack, setVideoAudioTrack] = useState<MultiChannelAudioData | null>(null);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [extractionMode, setExtractionMode] = useState<VideoExtractionMode>('horizontal');
  const [scanPosIndex, setScanPosIndex] = useState(84);
  const [roiX, setRoiX] = useState(80);
  const [roiY, setRoiY] = useState(86);
  const [roiRadius, setRoiRadius] = useState(3);
  const [videoComponent, setVideoComponent] = useState<VideoComponentChoice>('luminance');
  const [videoExtractProgress, setVideoExtractProgress] = useState<number | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [fullVideoResult, setFullVideoResult] = useState<FullVideoDsbResult | null>(null);
  const [fullVideoProgress, setFullVideoProgress] = useState<{
    pct: number;
    detail: string;
  } | null>(null);
  const [videoRecAudioUrl, setVideoRecAudioUrl] = useState<string | null>(null);
  const videoRunIdRef = useRef(0);

  // Verification Suite State
  const [testRows, setTestRows] = useState<LabTestReportRow[]>(() =>
    createNotTestedDsbReport()
  );

  // Switch input source cleanly with domain-calibrated frequencies & LPF cutoffs
  const handleSelectInputSource = (nextSource: LabInputSource) => {
    setInputSource(nextSource);
    const defaults = createDefaultDsbEndToEndConfig(nextSource);
    setConfig((prev) => ({
      ...defaults,
      channel: {
        ...defaults.channel,
        mode: prev.channel.mode,
      },
    }));
  };

  // Preview audio window for waveform/spectrum stage plots
  const audioInterval = useMemo(() => {
    if (inputSource !== 'audio') return null;
    return extractAudioInterval(
      audioData,
      audioChannel,
      audioStartSec,
      audioIntervalDurSec,
      4096
    );
  }, [inputSource, audioData, audioChannel, audioStartSec, audioIntervalDurSec]);

  const activeFrame =
    videoFrames[Math.min(selectedFrameIdx, Math.max(0, videoFrames.length - 1))];
  const maxScanPos = activeFrame
    ? extractionMode === 'vertical'
      ? activeFrame.width - 1
      : activeFrame.height - 1
    : 0;
  const clampedScanPos = Math.max(0, Math.min(maxScanPos, scanPosIndex));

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
    const scan = extractFrameScanline(
      activeFrame,
      extractionMode,
      clampedScanPos,
      videoComponent,
      true
    );
    return { kind: 'scan' as const, samples: scan.signal };
  }, [
    inputSource,
    activeFrame,
    extractionMode,
    videoFrames,
    roiX,
    roiY,
    roiRadius,
    clampedScanPos,
    videoComponent,
  ]);

  // Resolve active message samples & synced TX config
  const { effectiveConfig, externalSamples } = useMemo(() => {
    if (inputSource === 'audio' && audioInterval) {
      const dur = Math.max(
        0.008,
        audioInterval.actualEndSec - audioInterval.actualStartSec
      );
      return {
        effectiveConfig: {
          ...config,
          tx: { ...config.tx, durationSec: dur },
        },
        externalSamples: audioInterval.rawSamples,
      };
    }

    if (inputSource === 'video' && videoExtracted) {
      return {
        effectiveConfig: config,
        externalSamples: Float64Array.from(videoExtracted.samples),
      };
    }

    if (inputSource === 'math' && mathMode === 'ct') {
      const ctFs = Math.max(6000, ctConfig.samplingRateHz ?? 10000);
      const ctGen = generateCtMessageSamples(
        ctConfig,
        ctFs,
        config.tx.durationSec
      );
      return {
        effectiveConfig: {
          ...config,
          tx: {
            ...config.tx,
            messageAmplitude: ctConfig.amplitude,
            messageFrequencyHz: ctConfig.frequencyHz,
            messageBandwidthHz: ctGen.bandwidthHz,
          },
        },
        externalSamples: ctGen.samples,
      };
    }

    const wEst =
      config.tx.messageWaveform === 'composite'
        ? Math.max(config.tx.messageFrequencyHz, config.tx.comp2FrequencyHz)
        : config.tx.messageWaveform === 'square' || config.tx.messageWaveform === 'triangle'
          ? config.tx.messageFrequencyHz * 3
          : config.tx.messageFrequencyHz;

    return {
      effectiveConfig: {
        ...config,
        tx: {
          ...config.tx,
          messageBandwidthHz: wEst,
        },
      },
      externalSamples: null,
    };
  }, [inputSource, mathMode, ctConfig, config, audioInterval, videoExtracted]);

  // Real End-to-End DSB-SC DSP Simulation:
  // Input m(t) -> TX Balanced Product Modulator -> Communication Channel -> Parallel Split (Coherent + Costas)
  const sim = useMemo(
    () =>
      simulateDsbEndToEnd(effectiveConfig, {
        rawMessageSamples: externalSamples,
        isAudioSource: inputSource === 'audio',
      }),
    [effectiveConfig, externalSamples, inputSource]
  );

  // Full-duration Original Audio Playback URL
  useEffect(() => {
    if (inputSource !== 'audio') {
      setOrigAudioUrl(null);
      return;
    }
    const blob =
      preserveStereo && audioData.channels >= 2
        ? createWavBlobFromStereo(audioData.left, audioData.right, audioData.sampleRate)
        : createWavBlobFromMono(
            audioChannel === 'left'
              ? audioData.left
              : audioChannel === 'right'
                ? audioData.right
                : audioData.mono,
            audioData.sampleRate
          );
    const url = URL.createObjectURL(blob);
    setOrigAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [inputSource, audioData, audioChannel, preserveStereo]);

  // Full-duration End-to-End Audio Pipeline (Coherent + Costas in parallel, full audio length)
  useEffect(() => {
    if (inputSource !== 'audio') {
      setFullAudioResult(null);
      setFullAudioProgress(null);
      return;
    }
    const runId = ++audioRunIdRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        setFullAudioProgress({
          pct: 2,
          detail: 'Initializing full-duration DSB-SC audio link…',
        });
        const res = await processFullAudioDsb(
          audioData,
          audioChannel,
          preserveStereo,
          {
            tx: effectiveConfig.tx,
            channel: effectiveConfig.channel,
            coherent: effectiveConfig.coherent,
            costas: effectiveConfig.costas,
          },
          {
            yieldToUi: true,
            abortSignal: controller.signal,
            onProgress: (pct, detail) => {
              if (audioRunIdRef.current === runId) {
                setFullAudioProgress({ pct, detail });
              }
            },
          }
        );
        if (audioRunIdRef.current !== runId || controller.signal.aborted) return;
        setFullAudioResult(res);
        setFullAudioProgress(null);
        setAudioError(null);
      } catch (err) {
        if (controller.signal.aborted || audioRunIdRef.current !== runId) return;
        setFullAudioProgress(null);
        setAudioError(
          err instanceof Error ? err.message : 'Full audio DSB-SC simulation failed.'
        );
      }
    }, 160);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [inputSource, audioData, audioChannel, preserveStereo, effectiveConfig]);

  useEffect(() => {
    if (!fullAudioResult) {
      setRecCoherentAudioUrl(null);
      setRecCostasAudioUrl(null);
      return;
    }
    const cohUrl = URL.createObjectURL(fullAudioResult.coherentWavBlob);
    const costasUrl = URL.createObjectURL(fullAudioResult.costasWavBlob);
    setRecCoherentAudioUrl(cohUrl);
    setRecCostasAudioUrl(costasUrl);
    return () => {
      URL.revokeObjectURL(cohUrl);
      URL.revokeObjectURL(costasUrl);
    };
  }, [fullAudioResult]);

  // Full-sequence End-to-End Video Pipeline (Coherent + Costas in parallel)
  useEffect(() => {
    if (inputSource !== 'video' || videoFrames.length === 0) {
      setFullVideoResult(null);
      setFullVideoProgress(null);
      return;
    }
    const runId = ++videoRunIdRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        setFullVideoProgress({
          pct: 2,
          detail: `Processing ${videoFrames.length} frames through DSB-SC link…`,
        });
        const res = await processFullVideoDsb(
          videoFrames,
          videoMeta,
          {
            tx: effectiveConfig.tx,
            channel: effectiveConfig.channel,
            coherent: effectiveConfig.coherent,
            costas: effectiveConfig.costas,
          },
          {
            scanMode: extractionMode,
            component: videoComponent,
            scanPosition: clampedScanPos,
            videoAudio: videoAudioTrack,
            yieldToUi: true,
            abortSignal: controller.signal,
            onProgress: (pct, detail) => {
              if (videoRunIdRef.current === runId) {
                setFullVideoProgress({ pct, detail });
              }
            },
          }
        );
        if (videoRunIdRef.current !== runId || controller.signal.aborted) return;
        setFullVideoResult(res);
        setFullVideoProgress(null);
        setVideoError(null);
      } catch (err) {
        if (controller.signal.aborted || videoRunIdRef.current !== runId) return;
        setFullVideoProgress(null);
        setVideoError(
          err instanceof Error ? err.message : 'Full video DSB-SC reconstruction failed.'
        );
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    inputSource,
    videoFrames,
    videoMeta,
    videoAudioTrack,
    effectiveConfig,
    extractionMode,
    videoComponent,
    clampedScanPos,
  ]);

  useEffect(() => {
    const audioCompat =
      receiverMode === 'costas'
        ? fullVideoResult?.costasVideoCompat.audioResult
        : fullVideoResult?.coherentVideoCompat.audioResult;
    if (!audioCompat) {
      setVideoRecAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(audioCompat.recoveredWavBlob);
    setVideoRecAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [fullVideoResult, receiverMode]);

  // File Upload / Sample Handlers
  const handleAudioUpload = async (file: File) => {
    setAudioError(null);
    try {
      const decoded = await decodeMultiChannelAudioFile(file);
      setAudioData(decoded);
      setAudioStartSec(0);
      setAudioIntervalDurSec(Math.min(0.04, Math.max(0.015, decoded.durationSec)));
      if (decoded.channels < 2 && audioChannel === 'right') {
        setAudioChannel('mono');
      }
      handleSelectInputSource('audio');
    } catch (err) {
      setAudioError(
        err instanceof Error ? err.message : 'Failed to decode uploaded audio.'
      );
    }
  };

  const handleLoadSampleAudio = () => {
    setAudioData(generateSyntheticStereoTestAudio(44100, 1.5));
    setAudioStartSec(0.05);
    setAudioIntervalDurSec(0.04);
    setAudioError(null);
    handleSelectInputSource('audio');
  };

  const handleVideoUpload = async (file: File) => {
    setVideoError(null);
    setVideoExtractProgress(0);
    const url = URL.createObjectURL(file);
    try {
      const [extracted, embeddedAudio] = await Promise.all([
        extractVideoFramesFromFile(url, file.name, 160, 72, (pct) =>
          setVideoExtractProgress(pct)
        ),
        extractAudioTrackFromVideoFile(file),
      ]);
      setVideoMeta({
        ...extracted.metadata,
        hasAudioTrack: Boolean(embeddedAudio),
      });
      setVideoFrames(extracted.frames);
      setVideoAudioTrack(embeddedAudio);
      setSelectedFrameIdx(0);
      setScanPosIndex(Math.floor(extracted.metadata.extractHeight / 2));
      setRoiX(Math.floor(extracted.metadata.extractWidth / 2));
      setRoiY(Math.floor(extracted.metadata.extractHeight / 2));
      handleSelectInputSource('video');
    } catch (err) {
      setVideoError(
        err instanceof Error ? err.message : 'Failed to extract video frames.'
      );
    } finally {
      URL.revokeObjectURL(url);
      setVideoExtractProgress(null);
    }
  };

  const handleLoadSampleVideo = () => {
    const syn = generateSyntheticVideoFrames(160, 120, 12, 2.0);
    setVideoMeta(syn.metadata);
    setVideoFrames(syn.frames);
    setVideoAudioTrack(null);
    setSelectedFrameIdx(0);
    setScanPosIndex(84);
    setRoiX(80);
    setRoiY(86);
    setVideoError(null);
    handleSelectInputSource('video');
  };

  // Config Patchers
  const patchTx = (partial: Partial<DsbEndToEndConfig['tx']>) => {
    setConfig((prev) => {
      const nextTx = { ...prev.tx, ...partial };
      const fcVal = nextTx.carrierFrequencyHz;
      return {
        ...prev,
        tx: nextTx,
        coherent: prev.coherent.linkLoToCarrierFreq
          ? { ...prev.coherent, loFrequencyHz: fcVal }
          : prev.coherent,
        costas: prev.costas.linkNcoToCarrierFreq
          ? { ...prev.costas, initialNcoFreqHz: fcVal }
          : prev.costas,
      };
    });
  };

  const patchChannel = (partial: Partial<DsbEndToEndConfig['channel']>) => {
    setConfig((prev) => ({ ...prev, channel: { ...prev.channel, ...partial } }));
  };

  const patchCoherent = (partial: Partial<DsbEndToEndConfig['coherent']>) => {
    setConfig((prev) => {
      const next = { ...prev.coherent, ...partial };
      if (next.linkLoToCarrierFreq) {
        next.loFrequencyHz = prev.tx.carrierFrequencyHz;
      }
      return { ...prev, coherent: next };
    });
  };

  const patchCostas = (partial: Partial<DsbEndToEndConfig['costas']>) => {
    setConfig((prev) => {
      const next = { ...prev.costas, ...partial };
      if (next.linkNcoToCarrierFreq) {
        next.initialNcoFreqHz = prev.tx.carrierFrequencyHz;
      }

      const bwChanged =
        partial.loopBandwidthHz !== undefined || partial.dampingFactor !== undefined;
      const gainsChanged =
        partial.proportionalGainKp !== undefined || partial.integralGainKi !== undefined;

      if (bwChanged && !gainsChanged) {
        const { kp, ki } = deriveCostasPiGainsFromBw(
          next.loopBandwidthHz,
          next.dampingFactor
        );
        next.proportionalGainKp = Number(kp.toFixed(2));
        next.integralGainKi = Number(ki.toFixed(1));
      } else if (gainsChanged && !bwChanged) {
        const { loopBandwidthHz, dampingFactor } = deriveCostasBwFromPiGains(
          next.proportionalGainKp,
          next.integralGainKi
        );
        next.loopBandwidthHz = Number(loopBandwidthHz.toFixed(1));
        next.dampingFactor = Number(dampingFactor.toFixed(2));
      }

      return { ...prev, costas: next };
    });
  };

  const isAudio = inputSource === 'audio';
  const isVideo = inputSource === 'video';
  const fc = config.tx.carrierFrequencyHz;
  const suppDb = sim.tx.carrierSuppressionDb;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div className="max-w-3xl">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700">
            <Radio className="h-3.5 w-3.5" />
            <span>End-to-End DSB-SC Transmitter, Channel &amp; Parallel Receivers</span>
          </div>
          <h1 className="mt-0.5 text-xl font-bold text-slate-900">
            Double Sideband Suppressed Carrier (DSB-SC) Simulation Lab
          </h1>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
            Message m(t) → 1. Balanced Product Modulator s(t) = A_c·m(t)·cos(2πf_ct + φ_c) →
            2. Communication Channel r(t) → Parallel Split to 3A. Coherent Detector &amp; 3B. Costas Loop.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-900 tabular-nums">
            Carrier Suppressed: {Number.isFinite(suppDb) ? `${suppDb.toFixed(1)} dB` : '∞'}
          </div>
          <div
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium tabular-nums ${
              sim.costas.telemetry.locked
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            {sim.costas.telemetry.locked ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Unlock className="h-3.5 w-3.5" />
            )}
            <span>Costas: {sim.costas.telemetry.lockStatusLabel}</span>
          </div>

          <button
            type="button"
            onClick={() => {
              setInputSource('math');
              setMathMode('classic');
              setConfig(createDefaultDsbEndToEndConfig('math'));
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

      {/* Stage Navigation (3 Main Pipeline Sections + Verification Suite) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3">
        <div className="text-xs font-medium text-slate-600">
          {activeTab === 'tx' && 'Stage 1: Input Message m(t) & Balanced Product Modulator s(t)'}
          {activeTab === 'channel' && 'Stage 2: Communication Channel (Fed by DSB-SC Transmitter Output s(t))'}
          {activeTab === 'receiver' && 'Stage 3: Parallel DSB-SC Receivers (Both Fed by Channel Output r(t))'}
          {activeTab === 'tests' && 'Automated DSB-SC DSP Verification Suite (DSB-01 to DSB-30)'}
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1">
          {(
            [
              { id: 'tx', label: '1. DSB-SC Transmitter' },
              { id: 'channel', label: '2. Communication Channel' },
              { id: 'receiver', label: '3. DSB-SC Receiver' },
              { id: 'tests', label: `Test Suite (${testRows.length})` },
            ] as { id: DsbPipelineTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Split Console */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Control Deck — Strictly Stage-Scoped */}
        <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          {/* STAGE 1 ONLY: Input Message Selection & Controls */}
          {activeTab === 'tx' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Input Message m(t)
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-600">
                  Single TX Source
                </span>
              </div>

              <InputSourceSelector
                value={inputSource}
                onChange={handleSelectInputSource}
                compact
              />

              {inputSource === 'math' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700">Waveform Mode</span>
                    <div className="flex items-center gap-1 rounded bg-slate-100 p-0.5">
                      <button
                        type="button"
                        onClick={() => setMathMode('classic')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          mathMode === 'classic'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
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
                            : 'text-slate-600'
                        }`}
                      >
                        All CT &amp; Expr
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
                          ] as { id: DsbEndToEndWaveform; label: string }[]
                        ).map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => patchTx({ messageWaveform: w.id })}
                            className={`rounded py-1 text-xs font-medium transition-colors ${
                              config.tx.messageWaveform === w.id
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
                        value={config.tx.messageAmplitude}
                        min={0.2}
                        max={4.0}
                        step={0.1}
                        unit="V"
                        decimals={2}
                        onChange={(v) => patchTx({ messageAmplitude: v })}
                      />
                      <ControlSlider
                        label="Message Frequency (fm)"
                        value={config.tx.messageFrequencyHz}
                        min={5}
                        max={150}
                        step={1}
                        unit="Hz"
                        decimals={0}
                        onChange={(v) => patchTx({ messageFrequencyHz: v })}
                      />
                      <ControlSlider
                        label="Message Phase (φm)"
                        value={config.tx.messagePhaseDeg}
                        min={-180}
                        max={180}
                        step={5}
                        unit="deg"
                        decimals={0}
                        onChange={(v) => patchTx({ messagePhaseDeg: v })}
                      />

                      {config.tx.messageWaveform === 'composite' && (
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                          <div className="text-[11px] font-semibold text-slate-700">
                            2nd Composite Tone
                          </div>
                          <ControlSlider
                            label="Tone 2 Amplitude"
                            value={config.tx.comp2Amplitude}
                            min={0.1}
                            max={3.0}
                            step={0.05}
                            unit="V"
                            decimals={2}
                            onChange={(v) => patchTx({ comp2Amplitude: v })}
                          />
                          <ControlSlider
                            label="Tone 2 Frequency"
                            value={config.tx.comp2FrequencyHz}
                            min={10}
                            max={200}
                            step={5}
                            unit="Hz"
                            decimals={0}
                            onChange={(v) => patchTx({ comp2FrequencyHz: v })}
                          />
                          <ControlSlider
                            label="Tone 2 Phase"
                            value={config.tx.comp2PhaseDeg}
                            min={-180}
                            max={180}
                            step={15}
                            unit="deg"
                            decimals={0}
                            onChange={(v) => patchTx({ comp2PhaseDeg: v })}
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <CtSignalControls
                      config={ctConfig}
                      onChange={(next) => {
                        setCtConfig(next);
                        patchTx({
                          messageAmplitude: next.amplitude,
                          messageFrequencyHz: next.frequencyHz,
                        });
                      }}
                      freqRange={{ min: 5, max: 150, step: 1 }}
                      amplitudeRange={{ min: 0.2, max: 4.0, step: 0.1 }}
                      label="Continuous-Time / Expression m(t)"
                    />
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
                    audioIntervalSec={audioIntervalDurSec}
                    onIntervalSecChange={setAudioIntervalDurSec}
                    maxIntervalSec={0.12}
                    onUploadFile={handleAudioUpload}
                    onLoadSample={handleLoadSampleAudio}
                    audioError={audioError}
                    origPlayUrl={origAudioUrl}
                    preserveStereo={preserveStereo}
                    onPreserveStereoChange={setPreserveStereo}
                    messageBandwidthHz={config.tx.messageBandwidthHz}
                    onMessageBandwidthChange={(v) => patchTx({ messageBandwidthHz: v })}
                  />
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
                  scanPosition={clampedScanPos}
                  onScanPositionChange={setScanPosIndex}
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
                  videoProgress={videoExtractProgress}
                  videoError={videoError}
                  messageBandwidthHz={config.tx.messageBandwidthHz}
                  onMessageBandwidthChange={(v) => patchTx({ messageBandwidthHz: v })}
                />
              )}

              <ControlSlider
                label="Message Input Gain"
                value={config.tx.inputGain}
                min={0.1}
                max={3.0}
                step={0.05}
                unit="V/V"
                decimals={2}
                helperText="Scales raw message m_raw(t) → m(t) before modulator"
                onChange={(v) => patchTx({ inputGain: v })}
              />
            </div>
          )}

          {/* STAGE 1 ONLY: Carrier & Balanced Product Modulator Parameters */}
          {activeTab === 'tx' && (
            <div className="space-y-4 border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  1. DSB-SC Transmitter
                </span>
                <span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700">
                  Balanced Modulator
                </span>
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-800">
                  Carrier Oscillator c(t) = A_c·cos(2πf_ct + φ_c)
                </div>
                <ControlSlider
                  label="Carrier Amplitude (Ac)"
                  value={config.tx.carrierAmplitude}
                  min={0.2}
                  max={5.0}
                  step={0.1}
                  unit="V"
                  decimals={2}
                  onChange={(v) => patchTx({ carrierAmplitude: v })}
                />
                <ControlSlider
                  label="Carrier Frequency (fc)"
                  value={config.tx.carrierFrequencyHz}
                  min={isAudio ? 4000 : isVideo ? 250 : 120}
                  max={isAudio ? 20000 : isVideo ? 2000 : 1500}
                  step={isAudio ? 250 : 10}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) => patchTx({ carrierFrequencyHz: v })}
                />
                <ControlSlider
                  label="Carrier Phase (φc)"
                  value={config.tx.carrierPhaseDeg}
                  min={-180}
                  max={180}
                  step={5}
                  unit="deg"
                  decimals={0}
                  onChange={(v) => patchTx({ carrierPhaseDeg: v })}
                />
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-800">
                  Balanced (Product) Modulator Gains
                </div>
                <ControlSlider
                  label="Message Port Gain (g_m)"
                  value={config.tx.messageInputGain}
                  min={0.1}
                  max={3.0}
                  step={0.05}
                  unit="×"
                  decimals={2}
                  onChange={(v) => patchTx({ messageInputGain: v })}
                />
                <ControlSlider
                  label="Carrier Port Gain (g_c)"
                  value={config.tx.carrierInputGain}
                  min={0.1}
                  max={3.0}
                  step={0.05}
                  unit="×"
                  decimals={2}
                  onChange={(v) => patchTx({ carrierInputGain: v })}
                />
                <ControlSlider
                  label="Product Modulator Gain (g_prod)"
                  value={config.tx.productModulatorGain}
                  min={0.1}
                  max={3.0}
                  step={0.05}
                  unit="1/V"
                  decimals={2}
                  onChange={(v) => patchTx({ productModulatorGain: v })}
                />
                <ControlSlider
                  label="Modulator Scaling Factor (k_scale)"
                  value={config.tx.modulatorScalingFactor}
                  min={0.1}
                  max={3.0}
                  step={0.05}
                  unit="×"
                  decimals={2}
                  helperText={`Effective gain = ${sim.tx.effectiveConversionGainV.toFixed(2)} V/V`}
                  onChange={(v) => patchTx({ modulatorScalingFactor: v })}
                />
              </div>

              {!isAudio && (
                <ControlSlider
                  label="Simulation Duration (T)"
                  value={config.tx.durationSec}
                  min={0.08}
                  max={0.6}
                  step={0.02}
                  unit="s"
                  decimals={2}
                  onChange={(v) => patchTx({ durationSec: v })}
                />
              )}
            </div>
          )}

          {/* STAGE 2: COMMUNICATION CHANNEL SIDEBAR (NO DUPLICATE MESSAGE CONTROLS) */}
          {activeTab === 'channel' && (
            <div className="space-y-4">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                <div className="font-semibold text-slate-900">
                  Connected Input: DSB-SC Transmitter Output s(t)
                </div>
                <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                  Source: {inputSource.toUpperCase()} · fc={fc} Hz · P_tx=
                  {sim.tx.stats.transmitted.meanPowerW.toFixed(4)} W · Peak=
                  {sim.tx.stats.transmitted.peakV.toFixed(2)} V
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  2. Communication Channel
                </span>
                <span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700">
                  Stage 2
                </span>
              </div>

              <ChannelControlsCard
                showGainDbControl
                showMultiNoise
                showFreqOffset
                channelMode={config.channel.mode}
                onChannelModeChange={(mode) => patchChannel({ mode })}
                channelGain={config.channel.gain}
                onChannelGainChange={(gain) => patchChannel({ gain })}
                noiseEnabled={config.channel.noiseEnabled}
                onNoiseEnabledChange={(noiseEnabled) => patchChannel({ noiseEnabled })}
                awgnMode={config.channel.awgnMode ?? 'snr'}
                onAwgnModeChange={(awgnMode) => patchChannel({ awgnMode })}
                channelSnrDb={config.channel.snrDb}
                onChannelSnrDbChange={(snrDb) => patchChannel({ snrDb })}
                awgnPowerW={config.channel.awgnPowerW ?? 0.005}
                onAwgnPowerWChange={(awgnPowerW) => patchChannel({ awgnPowerW })}
                thermalNoiseEnabled={Boolean(config.channel.thermalNoiseEnabled)}
                onThermalNoiseEnabledChange={(thermalNoiseEnabled) =>
                  patchChannel({ thermalNoiseEnabled })
                }
                temperatureK={config.channel.temperatureK ?? 290}
                onTemperatureKChange={(temperatureK) => patchChannel({ temperatureK })}
                noiseBandwidthHz={config.channel.noiseBandwidthHz ?? 250}
                onNoiseBandwidthHzChange={(noiseBandwidthHz) =>
                  patchChannel({ noiseBandwidthHz })
                }
                thermalPreampGainDb={config.channel.thermalPreampGainDb ?? 110}
                onThermalPreampGainDbChange={(thermalPreampGainDb) =>
                  patchChannel({ thermalPreampGainDb })
                }
                impulseNoiseEnabled={Boolean(config.channel.impulseNoiseEnabled)}
                onImpulseNoiseEnabledChange={(impulseNoiseEnabled) =>
                  patchChannel({ impulseNoiseEnabled })
                }
                impulseAmplitude={config.channel.impulseAmplitude ?? 1.0}
                onImpulseAmplitudeChange={(impulseAmplitude) =>
                  patchChannel({ impulseAmplitude })
                }
                impulseRatePerSec={config.channel.impulseRatePerSec ?? 15}
                onImpulseRatePerSecChange={(impulseRatePerSec) =>
                  patchChannel({ impulseRatePerSec })
                }
                impulseDurationMs={config.channel.impulseDurationMs ?? 1.5}
                onImpulseDurationMsChange={(impulseDurationMs) =>
                  patchChannel({ impulseDurationMs })
                }
                narrowbandInterfererEnabled={Boolean(
                  config.channel.narrowbandInterfererEnabled
                )}
                onNarrowbandInterfererEnabledChange={(narrowbandInterfererEnabled) =>
                  patchChannel({ narrowbandInterfererEnabled })
                }
                narrowbandFreqHz={config.channel.narrowbandFreqHz ?? fc + 40}
                onNarrowbandFreqHzChange={(narrowbandFreqHz) =>
                  patchChannel({ narrowbandFreqHz })
                }
                narrowbandFreqMaxHz={Math.round(sim.tx.fs * 0.45)}
                narrowbandAmplitude={config.channel.narrowbandAmplitude ?? 0.35}
                onNarrowbandAmplitudeChange={(narrowbandAmplitude) =>
                  patchChannel({ narrowbandAmplitude })
                }
                narrowbandPhaseDeg={config.channel.narrowbandPhaseDeg ?? 0}
                onNarrowbandPhaseDegChange={(narrowbandPhaseDeg) =>
                  patchChannel({ narrowbandPhaseDeg })
                }
                bandwidthLimitEnabled={Boolean(config.channel.bandwidthLimitEnabled)}
                onBandwidthLimitEnabledChange={(bandwidthLimitEnabled) =>
                  patchChannel({ bandwidthLimitEnabled })
                }
                channelBandwidthHz={config.channel.bandwidthHz ?? 200}
                onChannelBandwidthHzChange={(bandwidthHz) => patchChannel({ bandwidthHz })}
                bwMinHz={isAudio ? 500 : 20}
                bwMaxHz={isAudio ? 12000 : 1200}
                bwStepHz={isAudio ? 100 : 10}
                phaseDistortionDeg={config.channel.phaseDistortionDeg ?? 0}
                onPhaseDistortionDegChange={(phaseDistortionDeg) =>
                  patchChannel({ phaseDistortionDeg })
                }
                freqOffsetHz={config.channel.freqOffsetHz ?? 0}
                onFreqOffsetHzChange={(freqOffsetHz) => patchChannel({ freqOffsetHz })}
                freqOffsetMaxHz={Math.max(40, Math.min(200, Math.round(fc * 0.2)))}
                freqSelectiveEnabled={Boolean(config.channel.freqSelectiveEnabled)}
                onFreqSelectiveEnabledChange={(freqSelectiveEnabled) =>
                  patchChannel({ freqSelectiveEnabled })
                }
                freqSelectiveTiltDb={config.channel.freqSelectiveTiltDb ?? 0}
                onFreqSelectiveTiltDbChange={(freqSelectiveTiltDb) =>
                  patchChannel({ freqSelectiveTiltDb })
                }
                freqSelectiveNotchDepthDb={config.channel.freqSelectiveNotchDepthDb ?? 0}
                onFreqSelectiveNotchDepthDbChange={(freqSelectiveNotchDepthDb) =>
                  patchChannel({ freqSelectiveNotchDepthDb })
                }
              />
            </div>
          )}

          {/* STAGE 3: PARALLEL DSB-SC RECEIVERS SIDEBAR (NO DUPLICATE MESSAGE CONTROLS) */}
          {activeTab === 'receiver' && (
            <div className="space-y-4">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                <div className="font-semibold text-slate-900">
                  Connected Input: Communication Channel Output r(t)
                </div>
                <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                  Parallel Split → Coherent &amp; Costas · P_rx=
                  {sim.channel.stats.finalOutput.meanPowerW.toFixed(4)} W · g=
                  {sim.channel.rawChannel.effectiveGain.toFixed(2)}×
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    3. Receiver Option
                  </span>
                  <span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700">
                    Parallel RX
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1">
                  {(
                    [
                      { id: 'coherent', label: 'Coherent' },
                      { id: 'costas', label: 'Costas Loop' },
                      { id: 'comparison', label: 'Compare Both' },
                    ] as { id: DsbReceiverMode; label: string }[]
                  ).map((rm) => (
                    <button
                      key={rm.id}
                      type="button"
                      onClick={() => setReceiverMode(rm.id)}
                      className={`rounded px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        receiverMode === rm.id
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {rm.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* COHERENT DETECTOR CONTROLS */}
              {receiverMode === 'coherent' && (
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-800">
                        Local Oscillator c_LO(t)
                      </span>
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.coherent.linkLoToCarrierFreq}
                          onChange={(e) =>
                            patchCoherent({ linkLoToCarrierFreq: e.target.checked })
                          }
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>Lock f_LO to f_c</span>
                      </label>
                    </div>

                    {!config.coherent.linkLoToCarrierFreq && (
                      <ControlSlider
                        label="Local Oscillator Freq (f_LO)"
                        value={config.coherent.loFrequencyHz}
                        min={Math.max(40, Math.round(fc * 0.7))}
                        max={Math.round(fc * 1.3)}
                        step={isAudio ? 50 : 1}
                        unit="Hz"
                        decimals={0}
                        onChange={(v) => patchCoherent({ loFrequencyHz: v })}
                      />
                    )}

                    <ControlSlider
                      label="LO Amplitude (A_LO)"
                      value={config.coherent.loAmplitude}
                      min={0.2}
                      max={3.0}
                      step={0.05}
                      unit="V"
                      decimals={2}
                      onChange={(v) => patchCoherent({ loAmplitude: v })}
                    />
                    <ControlSlider
                      label="LO Reference Phase (φ_LO)"
                      value={config.coherent.loPhaseDeg}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => patchCoherent({ loPhaseDeg: v })}
                    />
                    <ControlSlider
                      label="Frequency Error (Δf)"
                      value={config.coherent.freqErrorHz}
                      min={-50}
                      max={50}
                      step={0.5}
                      unit="Hz"
                      decimals={1}
                      onChange={(v) => patchCoherent({ freqErrorHz: v })}
                    />
                    <ControlSlider
                      label="Phase Error (φ)"
                      value={config.coherent.phaseErrorDeg}
                      min={-180}
                      max={180}
                      step={1}
                      unit="deg"
                      decimals={0}
                      helperText={`cos(φ) = ${Math.cos((config.coherent.phaseErrorDeg * Math.PI) / 180).toFixed(3)}`}
                      onChange={(v) => patchCoherent({ phaseErrorDeg: v })}
                    />
                    <div className="grid grid-cols-5 gap-1">
                      {[0, 20, 45, 90, 180].map((deg) => (
                        <button
                          key={deg}
                          type="button"
                          onClick={() => patchCoherent({ phaseErrorDeg: deg })}
                          className={`rounded border py-1 text-[10px] font-medium ${
                            config.coherent.phaseErrorDeg === deg
                              ? 'border-blue-600 bg-white text-blue-700'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {deg}°
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800">
                      Product Mixer, LPF &amp; Output Scaling
                    </div>
                    <ControlSlider
                      label="Multiplier Gain (G_mult)"
                      value={config.coherent.multiplierGain}
                      min={0.2}
                      max={3.0}
                      step={0.05}
                      unit="1/V"
                      decimals={2}
                      onChange={(v) => patchCoherent({ multiplierGain: v })}
                    />

                    <div>
                      <div className="mb-1 text-[11px] font-medium text-slate-700">
                        Low-Pass Filter Type
                      </div>
                      <div className="grid grid-cols-2 gap-1 rounded bg-slate-200/70 p-0.5">
                        {(
                          [
                            { id: 'butterworth', label: 'Butterworth' },
                            { id: 'fir-blackman', label: 'Blackman FIR' },
                          ] as { id: DsbEndToEndFilterType; label: string }[]
                        ).map((ft) => (
                          <button
                            key={ft.id}
                            type="button"
                            onClick={() => patchCoherent({ lpfType: ft.id })}
                            className={`rounded px-2 py-1 text-[11px] font-medium ${
                              config.coherent.lpfType === ft.id
                                ? 'bg-white text-blue-700 shadow-xs'
                                : 'text-slate-600'
                            }`}
                          >
                            {ft.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <ControlSlider
                      label="LPF Cutoff Frequency"
                      value={config.coherent.lpfCutoffHz}
                      min={isAudio ? 400 : 25}
                      max={isAudio ? 6000 : Math.max(300, Math.round(fc * 0.8))}
                      step={isAudio ? 100 : 5}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => patchCoherent({ lpfCutoffHz: v })}
                    />
                    <ControlSlider
                      label="LPF Filter Order"
                      value={config.coherent.lpfOrder}
                      min={2}
                      max={8}
                      step={2}
                      unit="pole"
                      decimals={0}
                      onChange={(v) => patchCoherent({ lpfOrder: v })}
                    />
                    <ControlSlider
                      label="Output Scaling Gain (G_out)"
                      value={config.coherent.outputGain}
                      min={0.1}
                      max={3.0}
                      step={0.05}
                      unit="×"
                      decimals={2}
                      onChange={(v) => patchCoherent({ outputGain: v })}
                    />
                    <label className="flex cursor-pointer items-center justify-between gap-2 rounded border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
                      <span>Receiver AGC Normalization</span>
                      <input
                        type="checkbox"
                        checked={config.coherent.agcEnabled}
                        onChange={(e) => patchCoherent({ agcEnabled: e.target.checked })}
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* COSTAS LOOP CONTROLS */}
              {receiverMode === 'costas' && (
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800">
                      PI Loop Filter &amp; Bandwidth (2nd-Order PLL)
                    </div>
                    <ControlSlider
                      label="Loop Bandwidth (B_n)"
                      value={config.costas.loopBandwidthHz}
                      min={2}
                      max={isAudio ? 120 : 60}
                      step={1}
                      unit="Hz"
                      decimals={1}
                      onChange={(v) => patchCostas({ loopBandwidthHz: v })}
                    />
                    <ControlSlider
                      label="Damping Factor (ζ)"
                      value={config.costas.dampingFactor}
                      min={0.3}
                      max={2.0}
                      step={0.05}
                      unit="—"
                      decimals={2}
                      onChange={(v) => patchCostas({ dampingFactor: v })}
                    />
                    <ControlSlider
                      label="Proportional Gain (Kp)"
                      value={config.costas.proportionalGainKp}
                      min={1}
                      max={250}
                      step={1}
                      unit="Hz/rad"
                      decimals={2}
                      onChange={(v) => patchCostas({ proportionalGainKp: v })}
                    />
                    <ControlSlider
                      label="Integral Gain (Ki)"
                      value={config.costas.integralGainKi}
                      min={10}
                      max={15000}
                      step={25}
                      unit="Hz/rad·s"
                      decimals={1}
                      onChange={(v) => patchCostas({ integralGainKi: v })}
                    />
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-800">
                        VCO / NCO Initial State &amp; Lock Range
                      </span>
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.costas.linkNcoToCarrierFreq}
                          onChange={(e) =>
                            patchCostas({ linkNcoToCarrierFreq: e.target.checked })
                          }
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>Base f_NCO = f_c</span>
                      </label>
                    </div>

                    {!config.costas.linkNcoToCarrierFreq && (
                      <ControlSlider
                        label="Initial NCO Frequency"
                        value={config.costas.initialNcoFreqHz}
                        min={Math.max(40, Math.round(fc * 0.7))}
                        max={Math.round(fc * 1.3)}
                        step={isAudio ? 50 : 1}
                        unit="Hz"
                        decimals={0}
                        onChange={(v) => patchCostas({ initialNcoFreqHz: v })}
                      />
                    )}

                    <ControlSlider
                      label="NCO Tracking Range (±Δf_max)"
                      value={config.costas.ncoRangeHz}
                      min={5}
                      max={160}
                      step={5}
                      unit="Hz"
                      decimals={0}
                      helperText="Offsets beyond ±range cause genuine loss of lock"
                      onChange={(v) => patchCostas({ ncoRangeHz: v })}
                    />
                    <ControlSlider
                      label="Initial Frequency Offset (Δf_init)"
                      value={config.costas.freqOffsetHz}
                      min={-120}
                      max={120}
                      step={1}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => patchCostas({ freqOffsetHz: v })}
                    />
                    <ControlSlider
                      label="Initial Phase Offset (Δφ_init)"
                      value={config.costas.phaseOffsetDeg}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => patchCostas({ phaseOffsetDeg: v })}
                    />
                    <ControlSlider
                      label="Initial NCO Phase (φ_NCO,0)"
                      value={config.costas.initialNcoPhaseDeg}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => patchCostas({ initialNcoPhaseDeg: v })}
                    />
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800">
                      I/Q Arm Filters &amp; Output Stage
                    </div>
                    <ControlSlider
                      label="In-Phase Arm LPF Cutoff"
                      value={config.costas.iLpfCutoffHz}
                      min={isAudio ? 400 : 25}
                      max={isAudio ? 6000 : Math.max(300, Math.round(fc * 0.8))}
                      step={isAudio ? 100 : 5}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => patchCostas({ iLpfCutoffHz: v })}
                    />
                    <ControlSlider
                      label="Quadrature Arm LPF Cutoff"
                      value={config.costas.qLpfCutoffHz}
                      min={isAudio ? 400 : 25}
                      max={isAudio ? 6000 : Math.max(300, Math.round(fc * 0.8))}
                      step={isAudio ? 100 : 5}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => patchCostas({ qLpfCutoffHz: v })}
                    />
                    <ControlSlider
                      label="Final Output LPF Cutoff"
                      value={config.costas.outputFilterCutoffHz}
                      min={isAudio ? 400 : 25}
                      max={isAudio ? 6000 : Math.max(300, Math.round(fc * 0.8))}
                      step={isAudio ? 100 : 5}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => patchCostas({ outputFilterCutoffHz: v })}
                    />
                    <ControlSlider
                      label="Output Scaling Gain"
                      value={config.costas.outputGain}
                      min={0.1}
                      max={3.0}
                      step={0.05}
                      unit="×"
                      decimals={2}
                      onChange={(v) => patchCostas({ outputGain: v })}
                    />
                    {!isAudio && (
                      <ControlSlider
                        label="Simulation Duration (T)"
                        value={config.tx.durationSec}
                        min={0.08}
                        max={0.6}
                        step={0.02}
                        unit="s"
                        decimals={2}
                        helperText="Extend duration to observe full Costas acquisition & steady lock"
                        onChange={(v) => patchTx({ durationSec: v })}
                      />
                    )}
                    <label className="flex cursor-pointer items-center justify-between gap-2 rounded border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
                      <span>Costas AGC Normalization</span>
                      <input
                        type="checkbox"
                        checked={config.costas.agcEnabled}
                        onChange={(e) => patchCostas({ agcEnabled: e.target.checked })}
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* COMPARISON MODE CONTROLS */}
              {receiverMode === 'comparison' && (
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  <div className="flex items-start gap-2 rounded-md border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900">
                    <GitCompare className="h-4 w-4 shrink-0 mt-0.5 text-blue-700" />
                    <div>
                      Both receivers are running simultaneously on the exact same channel output{' '}
                      <span className="font-mono">r(t)</span>. Adjust mismatches below to watch
                      Coherent vs. Costas Loop diverge or lock side-by-side.
                    </div>
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800">
                      Coherent Detector Perturbation
                    </div>
                    <ControlSlider
                      label="Coherent Freq Error (Δf)"
                      value={config.coherent.freqErrorHz}
                      min={-50}
                      max={50}
                      step={0.5}
                      unit="Hz"
                      decimals={1}
                      onChange={(v) => patchCoherent({ freqErrorHz: v })}
                    />
                    <ControlSlider
                      label="Coherent Phase Error (φ)"
                      value={config.coherent.phaseErrorDeg}
                      min={-180}
                      max={180}
                      step={1}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => patchCoherent({ phaseErrorDeg: v })}
                    />
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800">
                      Costas Loop Tracking Parameters
                    </div>
                    <ControlSlider
                      label="Costas Initial Freq Offset"
                      value={config.costas.freqOffsetHz}
                      min={-120}
                      max={120}
                      step={1}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => patchCostas({ freqOffsetHz: v })}
                    />
                    <ControlSlider
                      label="Costas Initial Phase Offset"
                      value={config.costas.phaseOffsetDeg}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => patchCostas({ phaseOffsetDeg: v })}
                    />
                    <ControlSlider
                      label="Loop Bandwidth (B_n)"
                      value={config.costas.loopBandwidthHz}
                      min={2}
                      max={isAudio ? 120 : 60}
                      step={1}
                      unit="Hz"
                      decimals={1}
                      onChange={(v) => patchCostas({ loopBandwidthHz: v })}
                    />
                    <ControlSlider
                      label="NCO Tracking Range (±Δf_max)"
                      value={config.costas.ncoRangeHz}
                      min={5}
                      max={160}
                      step={5}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => patchCostas({ ncoRangeHz: v })}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Active End-to-End Flow Summary */}
          <div
            className={`space-y-1.5 text-[11px] text-slate-600 ${
              activeTab === 'tests' ? '' : 'border-t border-slate-100 pt-3'
            }`}
          >
            <div className="font-semibold uppercase tracking-wider text-slate-500">
              Live Signal Chain Summary
            </div>
            <div className="font-mono space-y-1">
              <div>
                1. TX Balanced Mod: fc={fc} Hz · W={sim.tx.messageBandwidthHz.toFixed(0)} Hz · B=2W=
                {sim.tx.transmittedBandwidthHz.toFixed(0)} Hz
              </div>
              <div>
                2. Channel (← TX): {config.channel.mode.toUpperCase()} · g=
                {sim.channel.rawChannel.effectiveGain.toFixed(2)}× · SNR_ch=
                {Number.isFinite(sim.channel.rawChannel.measuredSnrDb)
                  ? `${sim.channel.rawChannel.measuredSnrDb.toFixed(1)} dB`
                  : '∞'}
              </div>
              <div>
                ├─ 3A. Coherent RX (← Ch): ρ={sim.coherent.metrics.correlation.toFixed(3)} · SNR=
                {Number.isFinite(sim.coherent.metrics.outputSnrDb)
                  ? `${sim.coherent.metrics.outputSnrDb.toFixed(1)} dB`
                  : '∞'}
              </div>
              <div>
                └─ 3B. Costas Loop (← Ch): {sim.costas.telemetry.lockStatusLabel} · ρ_ss=
                {sim.costas.metrics.steadyCorrelation.toFixed(3)}
              </div>
            </div>
          </div>
        </aside>

        {/* Right Workspace */}
        <div className="space-y-5 lg:col-span-8">
          {activeTab === 'tx' && (
            <DsbTransmitterStagePanel
              config={effectiveConfig}
              tx={sim.tx}
              inputSource={inputSource}
              audioChannel={audioChannel}
              extractionMode={extractionMode}
              videoComponent={videoComponent}
            />
          )}

          {activeTab === 'channel' && (
            <DsbChannelStagePanel
              config={effectiveConfig}
              channel={sim.channel}
              inputSource={inputSource}
            />
          )}

          {activeTab === 'receiver' && (
            <div className="space-y-5">
              {receiverMode === 'coherent' && (
                <DsbCoherentReceiverPanel
                  tx={sim.tx}
                  coherent={sim.coherent}
                  config={effectiveConfig}
                  inputSource={inputSource}
                  audioData={audioData}
                  origAudioUrl={origAudioUrl}
                  recAudioUrl={recCoherentAudioUrl}
                  fullAudioResult={fullAudioResult}
                  fullAudioProgress={fullAudioProgress}
                  fullAudioError={audioError}
                  videoFrames={videoFrames}
                  selectedFrameIdx={selectedFrameIdx}
                  onFrameIdxChange={setSelectedFrameIdx}
                  extractionMode={extractionMode}
                  scanPosition={clampedScanPos}
                  roiX={roiX}
                  roiY={roiY}
                  roiRadius={roiRadius}
                  videoComponent={videoComponent}
                  fullVideoResult={fullVideoResult}
                  fullVideoProgress={fullVideoProgress}
                  fullVideoError={videoError}
                  videoRecAudioUrl={videoRecAudioUrl}
                />
              )}

              {receiverMode === 'costas' && (
                <DsbCostasReceiverPanel
                  tx={sim.tx}
                  costas={sim.costas}
                  config={effectiveConfig}
                  inputSource={inputSource}
                  audioData={audioData}
                  origAudioUrl={origAudioUrl}
                  recAudioUrl={recCostasAudioUrl}
                  fullAudioResult={fullAudioResult}
                  fullAudioProgress={fullAudioProgress}
                  fullAudioError={audioError}
                  videoFrames={videoFrames}
                  selectedFrameIdx={selectedFrameIdx}
                  onFrameIdxChange={setSelectedFrameIdx}
                  extractionMode={extractionMode}
                  scanPosition={clampedScanPos}
                  roiX={roiX}
                  roiY={roiY}
                  roiRadius={roiRadius}
                  videoComponent={videoComponent}
                  fullVideoResult={fullVideoResult}
                  fullVideoProgress={fullVideoProgress}
                  fullVideoError={videoError}
                  videoRecAudioUrl={videoRecAudioUrl}
                />
              )}

              {receiverMode === 'comparison' && (
                <DsbReceiverComparisonPanel
                  tx={sim.tx}
                  comparison={sim.comparison}
                  inputSource={inputSource}
                  audioData={audioData}
                  origAudioUrl={origAudioUrl}
                  recCoherentAudioUrl={recCoherentAudioUrl}
                  recCostasAudioUrl={recCostasAudioUrl}
                  fullAudioResult={fullAudioResult}
                  fullAudioProgress={fullAudioProgress}
                  fullAudioError={audioError}
                  fullVideoResult={fullVideoResult}
                  fullVideoProgress={fullVideoProgress}
                  fullVideoError={videoError}
                  selectedFrameIdx={selectedFrameIdx}
                />
              )}
            </div>
          )}

          {activeTab === 'tests' && (
            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <TestReportPanel
                title="DSB-SC End-to-End DSP &amp; Media Verification Suite"
                subtitle="Verifies balanced product modulation, suppressed carrier spectrum, multi-impairment channel blocks, coherent phase/frequency offsets, closed-loop Costas acquisition & out-of-range unlock, parallel receiver comparison, and full-duration audio/video reconstruction."
                rows={testRows}
                onExecute={() => {
                  const syncRows = runDsbScTestSuite();
                  setTestRows([
                    ...syncRows,
                    ...createNotTestedDsbReport().slice(syncRows.length),
                  ]);
                  void runDsbFullTestSuite().then((fullRows) => {
                    setTestRows(fullRows);
                  });
                }}
                onReset={() => setTestRows(createNotTestedDsbReport())}
              />
            </div>
          )}
        </div>
      </div>

      {/* Educational Theory & Guided Pipeline Experiments */}
      <LabEducationalPanel
        title="Connected DSB-SC Transmitter, Channel & Parallel Receiver Architecture"
        summary="Stage 1 generates a Double Sideband Suppressed Carrier signal s(t) = A_c·m(t)·cos(2πf_ct + φ_c) with zero transmitted carrier line. Stage 2 injects configurable linear gain/attenuation, bandwidth limitation, phase/frequency drift, AWGN, thermal noise, impulse bursts, and narrowband interference. The channel output r(t) feeds both the Coherent Detector and the closed-loop Costas Loop in parallel."
        equations={[
          {
            label: 'Balanced (Product) Modulator',
            formula:
              's(t) = k_scale · g_prod · [g_m·g_in·m(t)] · [g_c·A_c cos(2πf_ct + φ_c)]   |   B_DSB = 2W',
            description:
              'Frequency translation places symmetric USB [fc, fc+W] and LSB [fc−W, fc] sidebands around fc while suppressing the carrier.',
          },
          {
            label: 'Coherent Detector Sensitivity',
            formula:
              'y(t) = LPF{ r(t)·A_LO cos(2π(f_c+Δf)t + φ_c+φ) } ∝ m(t)·cos(2πΔft + φ)',
            description:
              'Requires exact frequency and phase match; φ = 90° causes complete quadrature null, and Δf ≠ 0 produces periodic envelope beating.',
          },
          {
            label: 'Costas Loop Carrier Synchronization',
            formula:
              'I = LPF{r·cos(θ̂)}, Q = LPF{−r·sin(θ̂)},  e = I·Q ∝ m²(t)·sin(2φ_e) → PI Filter → Δf_NCO',
            description:
              'Closed-loop phase-error correction cancels Δf and locks θ̂ onto fc (subject to 0°/180° phase ambiguity inherent to suppressed-carrier squaring/Costas detectors).',
          },
        ]}
        parameterNotes={[
          {
            name: 'Product Modulator Gains',
            unit: '× / 1/V',
            role: 'Controls signal levels across m(t)→gain, c(t)→gain, product mixer, and output scaling without creating a conventional AM carrier.',
          },
          {
            name: 'Coherent Phase & Freq Errors (φ, Δf)',
            unit: 'deg / Hz',
            role: 'Demonstrates cos(φ) attenuation, 90° quadrature null, and slow beat-frequency distortion when un-synchronized.',
          },
          {
            name: 'Costas Loop (Kp, Ki, Bn, Range)',
            unit: 'Hz / rad',
            role: 'Sets closed-loop capture speed, damping, and maximum frequency offset ±Δf_max the NCO can acquire.',
          },
        ]}
        experiments={[
          {
            title: '1. Balanced Modulator & Suppressed Carrier',
            goal: 'Verify symmetric LSB/USB sidebands with >45 dB carrier suppression at fc.',
            expectedObservation:
              'S(f) shows sidebands at fc ± fm with negligible residual carrier peak at fc = 500 Hz.',
            onApply: () => {
              setInputSource('math');
              setMathMode('classic');
              setConfig(createDefaultDsbEndToEndConfig('math'));
              setActiveTab('tx');
            },
          },
          {
            title: '2. Coherent Quadrature Null (φ = 90°)',
            goal: 'Observe complete message collapse in Receiver 1 when LO is 90° out of phase.',
            expectedObservation:
              'Coherent LPF output drops near 0 V because cos(90°) = 0 while Costas Loop still locks in Compare Mode.',
            onApply: () => {
              setInputSource('math');
              const base = createDefaultDsbEndToEndConfig('math');
              base.coherent.phaseErrorDeg = 90;
              setConfig(base);
              setActiveTab('receiver');
              setReceiverMode('comparison');
            },
          },
          {
            title: '3. Costas Loop Frequency Acquisition (Δf = 15 Hz)',
            goal: 'Watch the closed-loop NCO acquire a 15 Hz carrier frequency offset while Coherent RX suffers beating.',
            expectedObservation:
              'Costas NCO trace ramps from 515 Hz down to 500 Hz, Q-arm settles toward 0, and Compare Mode contrasts clean Costas lock vs. Coherent beating.',
            onApply: () => {
              setInputSource('math');
              const base = createDefaultDsbEndToEndConfig('math');
              base.tx.durationSec = 0.4;
              base.coherent.freqErrorHz = 15;
              base.costas.freqOffsetHz = 15;
              base.costas.phaseOffsetDeg = 40;
              base.costas.ncoRangeHz = 60;
              base.costas.loopBandwidthHz = 28;
              const { kp, ki } = deriveCostasPiGainsFromBw(28, base.costas.dampingFactor);
              base.costas.proportionalGainKp = Number(kp.toFixed(2));
              base.costas.integralGainKi = Number(ki.toFixed(1));
              setConfig(base);
              setActiveTab('receiver');
              setReceiverMode('comparison');
            },
          },
          {
            title: '4. Costas Out-of-Range Unlock (Δf > ±Range)',
            goal: 'Set frequency offset beyond NCO tracking bounds to verify genuine closed-loop failure.',
            expectedObservation:
              'NCO saturates at ±15 Hz clamp, phase error cycles continuously, and Costas telemetry reports Unlocked.',
            onApply: () => {
              setInputSource('math');
              const base = createDefaultDsbEndToEndConfig('math');
              base.tx.durationSec = 0.35;
              base.costas.freqOffsetHz = 45;
              base.costas.ncoRangeHz = 15;
              setConfig(base);
              setActiveTab('receiver');
              setReceiverMode('costas');
            },
          },
          {
            title: '5. Channel AWGN & Narrowband Interference',
            goal: 'Enable AWGN + in-band interference in Stage 2 Channel and inspect intermediate stage outputs.',
            expectedObservation:
              'Channel displays clean breakdown after gain, AWGN, and interferer, degrading both receivers consistently.',
            onApply: () => {
              setInputSource('math');
              const base = createDefaultDsbEndToEndConfig('math');
              base.channel.mode = 'impaired';
              base.channel.gain = 0.7;
              base.channel.noiseEnabled = true;
              base.channel.snrDb = 12;
              base.channel.narrowbandInterfererEnabled = true;
              base.channel.narrowbandFreqHz = 535;
              base.channel.narrowbandAmplitude = 0.45;
              setConfig(base);
              setActiveTab('channel');
            },
          },
        ]}
        helpSteps={[
          'Select Input Message (Math, Audio, or Video) and adjust carrier & balanced modulator gains strictly in Stage 1 Transmitter.',
          'Open Stage 2 Communication Channel to enable/tune individual channel gain (dB), AWGN, thermal noise, impulse bursts, interference, bandwidth, and phase distortion.',
          'Open Stage 3 Receiver to compare Coherent Detector vs. closed-loop Costas Loop on the exact same channel output r(t).',
        ]}
      />
    </div>
  );
}
