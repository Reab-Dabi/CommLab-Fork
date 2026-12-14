import { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Film,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import { ControlSlider } from './ControlSlider';
import {
  drawVideoFrameWithOverlay,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
  type MultiChannelAudioData,
  type VideoComponentChoice,
  type VideoExtractionMode,
} from '../dsp/mediaInputs';

export type LabInputSource = 'math' | 'audio' | 'video';

interface InputSourceSelectorProps {
  value: LabInputSource;
  onChange: (next: LabInputSource) => void;
  compact?: boolean;
}

export function InputSourceSelector({ value, onChange, compact = false }: InputSourceSelectorProps) {
  const options: { id: LabInputSource; label: string; Icon: typeof SlidersHorizontal }[] = [
    { id: 'math', label: 'Built-in Signal Generator', Icon: SlidersHorizontal },
    { id: 'audio', label: 'Audio Input', Icon: AudioLines },
    { id: 'video', label: 'Video Input', Icon: Film },
  ];

  return (
    <div
      className={
        compact
          ? 'flex flex-wrap gap-1 rounded-md bg-slate-100 p-1'
          : 'grid grid-cols-1 gap-1 rounded-md bg-slate-100 p-1 sm:grid-cols-3'
      }
      role="tablist"
      aria-label="Message Input Source"
    >
      {options.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          onClick={() => onChange(id)}
          className={`flex min-w-0 items-center justify-center gap-1.5 rounded px-2.5 py-1.5 text-center text-xs font-semibold leading-tight transition-colors whitespace-normal ${
            compact
              ? id === 'math'
                ? 'flex-[1_1_175px]'
                : 'flex-[1_1_110px]'
              : ''
          } ${
            value === id
              ? 'bg-white text-blue-700 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Icon className="h-3.5 w-3.5 shrink-0" />
          <span className="break-words">{label}</span>
        </button>
      ))}
    </div>
  );
}

interface AudioSourceControlsProps {
  audioData: MultiChannelAudioData;
  audioChannel: AudioChannelChoice;
  onChannelChange: (ch: AudioChannelChoice) => void;
  audioStartSec: number;
  onStartSecChange: (v: number) => void;
  audioIntervalSec: number;
  onIntervalSecChange: (v: number) => void;
  maxIntervalSec?: number;
  onUploadFile: (file: File) => void;
  onLoadSample: () => void;
  audioError: string | null;
  origPlayUrl?: string | null;
  preserveStereo?: boolean;
  onPreserveStereoChange?: (v: boolean) => void;
  intervalHelperLabel?: string;
  messageBandwidthHz?: number;
  onMessageBandwidthChange?: (v: number) => void;
  bandwidthMin?: number;
  bandwidthMax?: number;
}

export function AudioSourceControls({
  audioData,
  audioChannel,
  onChannelChange,
  audioStartSec,
  onStartSecChange,
  audioIntervalSec,
  onIntervalSecChange,
  maxIntervalSec = 0.15,
  onUploadFile,
  onLoadSample,
  audioError,
  origPlayUrl,
  preserveStereo,
  onPreserveStereoChange,
  intervalHelperLabel,
  messageBandwidthHz,
  onMessageBandwidthChange,
  bandwidthMin = 300,
  bandwidthMax = 5000,
}: AudioSourceControlsProps) {
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    setIsPlaying(false);
  }, [origPlayUrl]);

  const togglePlay = () => {
    const el = audioElRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => undefined);
    } else {
      el.pause();
    }
  };

  return (
    <div className="space-y-3 border-t border-slate-100 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Audio Input (Web Audio API)
        </span>
        <button
          type="button"
          onClick={onLoadSample}
          className="text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
        >
          Load Stereo Sample
        </button>
      </div>

      <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-center text-xs font-medium text-slate-700 hover:border-blue-400 hover:bg-blue-50/40">
        <Upload className="h-3.5 w-3.5 shrink-0 text-slate-500" />
        <span className="leading-snug">Upload Audio (WAV, MP3, OGG, FLAC, M4A)</span>
        <input
          type="file"
          accept="audio/*"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadFile(file);
            e.target.value = '';
          }}
          className="hidden"
        />
      </label>

      {audioError && (
        <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800 break-words">
          {audioError}
        </div>
      )}

      <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-600 space-y-1">
        <div className="font-semibold text-slate-900 break-all">{audioData.fileName}</div>
        <div className="font-mono tabular-nums break-words">
          fs = {audioData.sampleRate.toLocaleString()} Hz · {audioData.channels} ch ·{' '}
          {audioData.durationSec.toFixed(2)} s · {audioData.left.length.toLocaleString()} samples
          {audioData.mimeType ? ` · ${audioData.mimeType}` : ''}
        </div>
      </div>

      <div>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-600">
          <span>Inspection Channel</span>
          {onPreserveStereoChange && audioData.channels >= 2 && (
            <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(preserveStereo)}
                onChange={(e) => onPreserveStereoChange(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Preserve Stereo L+R Recovery</span>
            </label>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1">
          {(['mono', 'left', 'right'] as AudioChannelChoice[]).map((ch) => (
            <button
              key={ch}
              type="button"
              disabled={ch === 'right' && audioData.channels < 2}
              onClick={() => onChannelChange(ch)}
              className={`rounded px-2 py-1 text-xs font-semibold capitalize disabled:opacity-40 ${
                audioChannel === ch
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {ch}
            </button>
          ))}
        </div>
      </div>

      {origPlayUrl && (
        <div className="rounded-md border border-slate-200 bg-white p-2.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-800">
              Original Channel Playback
            </span>
            <button
              type="button"
              onClick={togglePlay}
              className="flex shrink-0 items-center gap-1 rounded bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-slate-800"
            >
              {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
          </div>
          <audio
            ref={audioElRef}
            src={origPlayUrl}
            controls
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            className="w-full h-8"
          />
        </div>
      )}

      <ControlSlider
        label="Interval Start (t_start)"
        value={audioStartSec}
        min={0}
        max={Math.max(0.02, Number((audioData.durationSec - 0.02).toFixed(2)))}
        step={0.01}
        unit="s"
        decimals={2}
        onChange={onStartSecChange}
      />

      <ControlSlider
        label={intervalHelperLabel ?? 'Analysis Window Length (ΔT)'}
        value={audioIntervalSec}
        min={0.01}
        max={Math.min(maxIntervalSec, Math.max(0.02, audioData.durationSec))}
        step={0.005}
        unit="s"
        decimals={3}
        onChange={onIntervalSecChange}
      />

      {messageBandwidthHz !== undefined && onMessageBandwidthChange && (
        <ControlSlider
          label="Message Bandwidth LPF (W)"
          value={messageBandwidthHz}
          min={bandwidthMin}
          max={bandwidthMax}
          step={100}
          unit="Hz"
          decimals={0}
          onChange={onMessageBandwidthChange}
        />
      )}
    </div>
  );
}

interface VideoSourceControlsProps {
  videoMeta: ExtractedVideoMetadata;
  frames: ExtractedVideoFrameData[];
  selectedFrameIdx: number;
  onFrameIdxChange: (idx: number) => void;
  extractionMode: VideoExtractionMode;
  onExtractionModeChange: (mode: VideoExtractionMode) => void;
  scanPosition: number;
  onScanPositionChange: (pos: number) => void;
  roiX: number;
  onRoiXChange: (x: number) => void;
  roiY: number;
  onRoiYChange: (y: number) => void;
  roiRadius: number;
  onRoiRadiusChange: (r: number) => void;
  videoComponent: VideoComponentChoice;
  onVideoComponentChange: (c: VideoComponentChoice) => void;
  onUploadFile: (file: File) => void;
  onLoadSample: () => void;
  videoProgress: number | null;
  videoError: string | null;
  targetVideoFps?: number;
  onTargetVideoFpsChange?: (fps: number) => void;
  messageBandwidthHz?: number;
  onMessageBandwidthChange?: (v: number) => void;
}

export function VideoSourceControls({
  videoMeta,
  frames,
  selectedFrameIdx,
  onFrameIdxChange,
  extractionMode,
  onExtractionModeChange,
  scanPosition,
  onScanPositionChange,
  roiX,
  onRoiXChange,
  roiY,
  onRoiYChange,
  roiRadius,
  onRoiRadiusChange,
  videoComponent,
  onVideoComponentChange,
  onUploadFile,
  onLoadSample,
  videoProgress,
  videoError,
  targetVideoFps,
  onTargetVideoFpsChange,
  messageBandwidthHz,
  onMessageBandwidthChange,
}: VideoSourceControlsProps) {
  const activeFrame = frames[Math.min(selectedFrameIdx, Math.max(0, frames.length - 1))];
  const maxW = activeFrame ? Math.max(1, activeFrame.width - 1) : 159;
  const maxH = activeFrame ? Math.max(1, activeFrame.height - 1) : 119;
  const maxScan = extractionMode === 'vertical' ? maxW : maxH;

  return (
    <div className="space-y-3 border-t border-slate-100 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Video Input (HTML5 + Canvas)
        </span>
        <button
          type="button"
          onClick={onLoadSample}
          className="text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
        >
          Load Test Video
        </button>
      </div>

      <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-center text-xs font-medium text-slate-700 hover:border-blue-400 hover:bg-blue-50/40">
        <Upload className="h-3.5 w-3.5 shrink-0 text-slate-500" />
        <span className="leading-snug">Upload Video (MP4 / WebM)</span>
        <input
          type="file"
          accept="video/*"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadFile(file);
            e.target.value = '';
          }}
          className="hidden"
        />
      </label>

      {videoProgress !== null && (
        <div className="rounded bg-blue-50 px-2.5 py-1.5 text-[11px] font-medium text-blue-800">
          Extracting frames via HTML5 Canvas… {videoProgress}%
        </div>
      )}

      {videoError && (
        <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800 break-words">
          {videoError}
        </div>
      )}

      <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-600 space-y-1">
        <div className="font-semibold text-slate-900 break-all">{videoMeta.fileName}</div>
        <div className="font-mono tabular-nums break-words">
          {videoMeta.extractWidth}×{videoMeta.extractHeight} px (native {videoMeta.nativeWidth}×
          {videoMeta.nativeHeight}) · {frames.length} frames ·{' '}
          {(videoMeta.targetFps ?? frames.length / Math.max(0.01, videoMeta.durationSec)).toFixed(1)}{' '}
          fps · {videoMeta.durationSec.toFixed(2)} s
          {videoMeta.hasAudioTrack ? ' · Embedded Audio' : ''}
        </div>
      </div>

      {targetVideoFps !== undefined && onTargetVideoFpsChange && (
        <ControlSlider
          label="Upload Frame Extraction Rate"
          value={targetVideoFps}
          min={4}
          max={24}
          step={1}
          unit="fps"
          decimals={0}
          helperText="Full video frames extracted across entire duration on next upload"
          onChange={(v) => onTargetVideoFpsChange(Math.round(v))}
        />
      )}

      <ControlSlider
        label="Frame Index"
        value={selectedFrameIdx + 1}
        min={1}
        max={Math.max(1, frames.length)}
        step={1}
        unit={`/${frames.length}`}
        decimals={0}
        helperText={activeFrame ? `t = ${activeFrame.timestampSec.toFixed(2)} s` : undefined}
        onChange={(v) => onFrameIdxChange(Math.max(0, Math.min(frames.length - 1, Math.round(v) - 1)))}
      />

      <div>
        <div className="mb-1 text-[11px] font-medium text-slate-600">Signal Extraction Mode</div>
        <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1">
          {(
            [
              { id: 'horizontal', label: 'Row Scan' },
              { id: 'vertical', label: 'Col Scan' },
              { id: 'temporal-roi', label: 'Temporal ROI' },
            ] as { id: VideoExtractionMode; label: string }[]
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onExtractionModeChange(m.id)}
              className={`rounded px-1.5 py-1.5 text-center text-[11px] font-semibold leading-tight transition-colors whitespace-normal ${
                extractionMode === m.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {extractionMode === 'temporal-roi' ? (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 space-y-2.5">
          <div className="text-[11px] font-semibold text-slate-700">
            Track Pixel / Region Across Frames (1..{frames.length})
          </div>
          <ControlSlider
            label="ROI Center X"
            value={Math.min(maxW, roiX)}
            min={0}
            max={maxW}
            step={1}
            unit="px"
            decimals={0}
            onChange={(v) => onRoiXChange(Math.round(v))}
          />
          <ControlSlider
            label="ROI Center Y"
            value={Math.min(maxH, roiY)}
            min={0}
            max={maxH}
            step={1}
            unit="px"
            decimals={0}
            onChange={(v) => onRoiYChange(Math.round(v))}
          />
          <ControlSlider
            label="ROI Radius"
            value={roiRadius}
            min={0}
            max={12}
            step={1}
            unit="px"
            decimals={0}
            helperText={`${2 * roiRadius + 1}×${2 * roiRadius + 1} px box`}
            onChange={(v) => onRoiRadiusChange(Math.round(v))}
          />
        </div>
      ) : (
        <ControlSlider
          label={extractionMode === 'horizontal' ? 'Scanline Row (y)' : 'Scanline Column (x)'}
          value={Math.min(maxScan, scanPosition)}
          min={0}
          max={maxScan}
          step={1}
          unit="px"
          decimals={0}
          onChange={(v) => onScanPositionChange(Math.round(v))}
        />
      )}

      <div>
        <div className="mb-1 text-[11px] font-medium text-slate-600">Component Signal</div>
        <div className="grid grid-cols-5 gap-1 rounded-md bg-slate-100 p-1">
          {(
            [
              ['luminance', 'Y'],
              ['red', 'R'],
              ['green', 'G'],
              ['blue', 'B'],
              ['rgb', 'RGB'],
            ] as const
          ).map(([comp, label]) => (
            <button
              key={comp}
              type="button"
              onClick={() => onVideoComponentChange(comp)}
              className={`rounded px-1.5 py-1 text-[11px] font-semibold ${
                videoComponent === comp
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {messageBandwidthHz !== undefined && onMessageBandwidthChange && (
        <ControlSlider
          label="Message Bandwidth LPF (W)"
          value={messageBandwidthHz}
          min={20}
          max={350}
          step={5}
          unit="Hz"
          decimals={0}
          onChange={onMessageBandwidthChange}
        />
      )}
    </div>
  );
}

interface AudioPlaybackComparisonCardProps {
  title: string;
  subtitle: string;
  channelLabel: string;
  recoveredLabel: string;
  origUrl: string | null;
  recUrl: string | null;
  correlation: number;
  outputSnrDb: number;
  rmse: number;
}

export function AudioPlaybackComparisonCard({
  title,
  subtitle,
  channelLabel,
  recoveredLabel,
  origUrl,
  recUrl,
  correlation,
  outputSnrDb,
  rmse,
}: AudioPlaybackComparisonCardProps) {
  const origRef = useRef<HTMLAudioElement | null>(null);
  const recRef = useRef<HTMLAudioElement | null>(null);
  const [playingOrig, setPlayingOrig] = useState(false);
  const [playingRec, setPlayingRec] = useState(false);

  const togglePlay = (which: 'orig' | 'rec') => {
    const target = which === 'orig' ? origRef.current : recRef.current;
    const other = which === 'orig' ? recRef.current : origRef.current;
    if (!target) return;
    if (target.paused) {
      if (other && !other.paused) other.pause();
      void target.play().catch(() => undefined);
    } else {
      target.pause();
    }
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        <p className="text-[11px] text-slate-500">{subtitle}</p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 break-words">
              Original Audio ({channelLabel})
            </span>
            <button
              type="button"
              onClick={() => togglePlay('orig')}
              className="flex shrink-0 items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              {playingOrig ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {playingOrig ? 'Pause' : 'Play'}
            </button>
          </div>
          {origUrl && (
            <audio
              ref={origRef}
              controls
              src={origUrl}
              onPlay={() => setPlayingOrig(true)}
              onPause={() => setPlayingOrig(false)}
              onEnded={() => setPlayingOrig(false)}
              className="h-8 w-full"
            />
          )}
        </div>

        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 break-words">{recoveredLabel}</span>
            <button
              type="button"
              onClick={() => togglePlay('rec')}
              className="flex shrink-0 items-center gap-1 rounded border border-blue-600 bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
            >
              {playingRec ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {playingRec ? 'Pause' : 'Play'}
            </button>
          </div>
          {recUrl && (
            <audio
              ref={recRef}
              controls
              src={recUrl}
              onPlay={() => setPlayingRec(true)}
              onPause={() => setPlayingRec(false)}
              onEnded={() => setPlayingRec(false)}
              className="h-8 w-full"
            />
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-slate-600 tabular-nums">
        <span>Audio Correlation ρ = {correlation.toFixed(4)}</span>
        <span>Output SNR = {outputSnrDb.toFixed(1)} dB</span>
        <span>Clip RMSE = {rmse.toFixed(4)}</span>
      </div>
    </div>
  );
}

interface VideoTransmissionStageCardProps {
  title: string;
  subtitle: string;
  videoObjectUrl: string | null;
  activeFrame: ExtractedVideoFrameData;
  framesLength: number;
  selectedFrameIdx: number;
  onFrameIdxChange: (idx: number) => void;
  isSteppingFrames: boolean;
  onToggleStepping: () => void;
  extractionMode: VideoExtractionMode;
  scanPosition: number;
  roiX: number;
  roiY: number;
  roiRadius: number;
  videoComponent: VideoComponentChoice;
  reconstructedRgba?: Uint8ClampedArray | null;
  reconstructedLabel?: string;
  frameMse?: number;
  framePsnrDb?: number;
  frameCorrelation?: number;
}

export function VideoTransmissionStageCard({
  title,
  subtitle,
  videoObjectUrl,
  activeFrame,
  framesLength,
  selectedFrameIdx,
  onFrameIdxChange,
  isSteppingFrames,
  onToggleStepping,
  extractionMode,
  scanPosition,
  roiX,
  roiY,
  roiRadius,
  videoComponent,
  reconstructedRgba,
  reconstructedLabel,
  frameMse,
  framePsnrDb,
  frameCorrelation,
}: VideoTransmissionStageCardProps) {
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const overlay =
      extractionMode === 'temporal-roi'
        ? { mode: 'temporal-roi' as const, centerX: roiX, centerY: roiY, roiRadius }
        : { mode: extractionMode, posIndex: scanPosition };

    drawVideoFrameWithOverlay(
      origCanvasRef.current,
      activeFrame.width,
      activeFrame.height,
      activeFrame.rgba,
      overlay
    );

    if (reconstructedRgba) {
      drawVideoFrameWithOverlay(
        recCanvasRef.current,
        activeFrame.width,
        activeFrame.height,
        reconstructedRgba,
        overlay
      );
    }
  }, [activeFrame, reconstructedRgba, extractionMode, scanPosition, roiX, roiY, roiRadius]);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          <p className="text-[11px] text-slate-500">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onFrameIdxChange(
                selectedFrameIdx > 0 ? selectedFrameIdx - 1 : Math.max(0, framesLength - 1)
              )
            }
            className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
            title="Previous Frame"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleStepping}
            className="flex items-center gap-1 rounded border border-blue-600 bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
          >
            {isSteppingFrames ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isSteppingFrames ? 'Pause Frames' : 'Process Successive Frames'}
          </button>
          <button
            type="button"
            onClick={() => onFrameIdxChange((selectedFrameIdx + 1) % Math.max(1, framesLength))}
            className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
            title="Next Frame"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {videoObjectUrl && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800">
              Uploaded HTML5 Video Player (Play / Pause / Seek)
            </span>
            <button
              type="button"
              onClick={() => {
                if (videoRef.current) {
                  videoRef.current.currentTime = activeFrame.timestampSec;
                }
              }}
              className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              Seek Video to Frame #{selectedFrameIdx + 1} ({activeFrame.timestampSec.toFixed(2)} s)
            </button>
          </div>
          <video
            ref={videoRef}
            src={videoObjectUrl}
            controls
            playsInline
            className="w-full max-h-52 rounded border border-slate-200 bg-black"
          />
        </div>
      )}

      <div
        className={`grid grid-cols-1 gap-4 ${reconstructedRgba ? 'sm:grid-cols-2' : 'sm:grid-cols-1'}`}
      >
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800">
              Original Frame #{selectedFrameIdx + 1} ({activeFrame.timestampSec.toFixed(2)} s)
            </span>
            <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap">
              {extractionMode === 'temporal-roi'
                ? `ROI (${roiX},${roiY}) r=${roiRadius}`
                : extractionMode === 'horizontal'
                  ? `Row y=${scanPosition}`
                  : `Col x=${scanPosition}`}
            </span>
          </div>
          <canvas
            ref={origCanvasRef}
            className="w-full max-h-56 rounded border border-slate-200 bg-slate-900 object-contain"
            style={{ imageRendering: 'pixelated' }}
          />
        </div>

        {reconstructedRgba && (
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 break-words">
                {reconstructedLabel ??
                  `Reconstructed Frame (${videoComponent === 'rgb' ? 'RGB' : 'Luminance'})`}
              </span>
              {framePsnrDb !== undefined && (
                <span className="font-mono text-[11px] text-emerald-700 tabular-nums whitespace-nowrap">
                  PSNR {framePsnrDb.toFixed(1)} dB
                </span>
              )}
            </div>
            <canvas
              ref={recCanvasRef}
              className="w-full max-h-56 rounded border border-slate-200 bg-slate-900 object-contain"
              style={{ imageRendering: 'pixelated' }}
            />
          </div>
        )}
      </div>

      {frameMse !== undefined && framePsnrDb !== undefined && frameCorrelation !== undefined && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600 tabular-nums">
          <span>Frame MSE = {frameMse.toFixed(5)}</span>
          <span>Frame PSNR = {framePsnrDb.toFixed(2)} dB</span>
          <span>Frame Correlation ρ = {frameCorrelation.toFixed(4)}</span>
        </div>
      )}
    </div>
  );
}
