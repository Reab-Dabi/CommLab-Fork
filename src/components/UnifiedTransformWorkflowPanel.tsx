import { useMemo, useState } from 'react';
import type { Data } from 'plotly.js';
import { ControlSlider } from './ControlSlider';
import type { LabInputSource } from './MediaInputPanel';
import { PlotlyChart } from './PlotlyChart';
import {
  buildUnifiedSignalPipeline,
  type DftFilterPreset,
  type InteractiveDftConfig,
  type NyquistAliasingResult,
} from '../dsp/nyquistSampling';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';

interface UnifiedTransformWorkflowPanelProps {
  inputSource: LabInputSource;
  sourceLabel: string;
  nyquistAnalysis: NyquistAliasingResult;
  onChangeFs?: (fsNew: number) => void;
  focusStage?: 'fourier' | 'hilbert';
}

type ErrorZoomMode = 'auto-signal' | '10x' | '100x' | 'fit-error';

export function UnifiedTransformWorkflowPanel({
  inputSource,
  sourceLabel,
  nyquistAnalysis,
}: UnifiedTransformWorkflowPanelProps) {
  const [preset, setPreset] = useState<DftFilterPreset>('all');
  const [lowCutoffHz, setLowCutoffHz] = useState(10);
  const [highCutoffHz, setHighCutoffHz] = useState(40);
  const [topKCount, setTopKCount] = useState(6);
  const [excludedBins, setExcludedBins] = useState<number[]>([]);
  const [errorZoomMode, setErrorZoomMode] = useState<ErrorZoomMode>('auto-signal');
  const [multiToneDemoActive, setMultiToneDemoActive] = useState(false);

  // Authentic multi-tone signal m(t) = sin(2π×50t) + 0.7sin(2π×150t) + 0.5sin(2π×300t)
  // sampled at fs = 1000 Hz (fN = 500 Hz) over 0.2 s for instant filtering verification
  const effectiveSignal = useMemo(() => {
    if (!multiToneDemoActive) {
      return {
        tContinuous: nyquistAnalysis.tContinuous,
        xContinuous: nyquistAnalysis.xContinuous,
        tSamples: nyquistAnalysis.tSamples,
        xSamples: nyquistAnalysis.xSamples,
        sampleIndices: nyquistAnalysis.sampleIndices,
        fs: nyquistAnalysis.fs,
        nyquistFreqHz: nyquistAnalysis.nyquistFreqHz,
        tStartSec: nyquistAnalysis.tStartSec,
        tEndSec: nyquistAnalysis.tEndSec,
        label: sourceLabel,
      };
    }

    const fsDemo = 1000;
    const durDemo = 0.2;
    const nCt = 801;
    const tCont = new Array<number>(nCt);
    const xCont = new Array<number>(nCt);
    const evalMulti = (t: number) =>
      Math.sin(2 * Math.PI * 50 * t) +
      0.7 * Math.sin(2 * Math.PI * 150 * t) +
      0.5 * Math.sin(2 * Math.PI * 300 * t);

    for (let i = 0; i < nCt; i++) {
      const ti = (i * durDemo) / (nCt - 1);
      tCont[i] = ti;
      xCont[i] = evalMulti(ti);
    }

    const nSamp = Math.round(durDemo * fsDemo) + 1;
    const tSamp = new Array<number>(nSamp);
    const xSamp = new Array<number>(nSamp);
    const sIdx = new Array<number>(nSamp);
    for (let n = 0; n < nSamp; n++) {
      const tn = n / fsDemo;
      sIdx[n] = n;
      tSamp[n] = tn;
      xSamp[n] = evalMulti(tn);
    }

    return {
      tContinuous: tCont,
      xContinuous: xCont,
      tSamples: tSamp,
      xSamples: xSamp,
      sampleIndices: sIdx,
      fs: fsDemo,
      nyquistFreqHz: fsDemo / 2,
      tStartSec: 0,
      tEndSec: durDemo,
      label: 'sin(2π·50t) + 0.7sin(2π·150t) + 0.5sin(2π·300t)',
    };
  }, [multiToneDemoActive, nyquistAnalysis, sourceLabel]);

  const nyquistLimit = Math.max(2, Math.floor(effectiveSignal.nyquistFreqHz));
  const clampedLow = Math.min(nyquistLimit, Math.max(0.5, lowCutoffHz));
  const clampedHigh = Math.min(nyquistLimit, Math.max(clampedLow + 0.5, highCutoffHz));

  const dftConfig: InteractiveDftConfig = useMemo(
    () => ({
      preset,
      lowCutoffHz: clampedLow,
      highCutoffHz: clampedHigh,
      topKCount,
      excludedPositiveBins: excludedBins,
    }),
    [preset, clampedLow, clampedHigh, topKCount, excludedBins]
  );

  const pipeline = useMemo(
    () =>
      buildUnifiedSignalPipeline({
        tContinuous: effectiveSignal.tContinuous,
        xContinuous: effectiveSignal.xContinuous,
        tSamples: effectiveSignal.tSamples,
        xSamples: effectiveSignal.xSamples,
        sampleIndices: effectiveSignal.sampleIndices,
        fs: effectiveSignal.fs,
        dftConfig,
      }),
    [effectiveSignal, dftConfig]
  );

  const toggleBin = (k: number) => {
    setPreset('custom');
    setExcludedBins((prev) =>
      prev.includes(k) ? prev.filter((b) => b !== k) : [...prev, k]
    );
  };

  const toggleMultiToneDemo = () => {
    if (!multiToneDemoActive) {
      setMultiToneDemoActive(true);
      setPreset('lowpass');
      setLowCutoffHz(220);
      setHighCutoffHz(350);
      setExcludedBins([]);
    } else {
      setMultiToneDemoActive(false);
      setPreset('all');
      setLowCutoffHz(10);
      setHighCutoffHz(40);
      setExcludedBins([]);
    }
  };

  // Dedicated stem geometry for sampled time-domain signal (Plot 2)
  const stemData = useMemo<Data[]>(() => {
    const sx: (number | null)[] = [];
    const sy: (number | null)[] = [];
    for (let i = 0; i < pipeline.tSampled.length; i++) {
      sx.push(pipeline.tSampled[i], pipeline.tSampled[i], null);
      sy.push(0, pipeline.xSampled[i], null);
    }
    return [
      {
        x: sx as number[],
        y: sy as number[],
        type: 'scatter',
        mode: 'lines',
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.4 },
        hoverinfo: 'skip',
        showlegend: false,
      },
      {
        x: pipeline.tSampled,
        y: pipeline.xSampled,
        customdata: pipeline.sampleIndices,
        type: 'scatter',
        mode: 'markers',
        name: `Sampled x[n] (fs=${pipeline.fs.toFixed(0)} Hz)`,
        marker: { color: SIGNAL_COLORS.transmittedSignal, size: 5.5 },
        hovertemplate: 'n=%{customdata} · t=%{x:.4f}s · x[n]=%{y:.4f}<extra></extra>',
      },
    ];
  }, [pipeline]);

  // Top bins sorted by magnitude for interactive bin inspection/toggling
  const prominentBins = useMemo(() => {
    return [...pipeline.dft.bins]
      .sort((a, b) => b.magnitude - a.magnitude)
      .slice(0, 16)
      .sort((a, b) => a.k - b.k);
  }, [pipeline.dft.bins]);

  // Synchronized time, amplitude, and frequency scales across related plots
  const syncedTimeRange: [number, number] = [
    effectiveSignal.tStartSec,
    effectiveSignal.tEndSec,
  ];
  const syncedFreqRange: [number, number] = [
    -pipeline.nyquistFreqHz,
    pipeline.nyquistFreqHz,
  ];

  const { syncedAmpRange, signalPeak, syncedSpecMax } = useMemo(() => {
    let minV = Infinity;
    let maxV = -Infinity;
    let peakAbs = 0;
    for (const v of pipeline.xOriginal) {
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
      if (Math.abs(v) > peakAbs) peakAbs = Math.abs(v);
    }
    for (const v of pipeline.dft.reconstructed) {
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
      if (Math.abs(v) > peakAbs) peakAbs = Math.abs(v);
    }
    if (!Number.isFinite(minV) || !Number.isFinite(maxV)) {
      minV = -1;
      maxV = 1;
      peakAbs = 1;
    }
    const span = Math.max(0.2, maxV - minV);
    const pad = span * 0.12;

    let specMax = 0;
    for (const m of pipeline.dft.magOrigSigned) {
      if (m > specMax) specMax = m;
    }
    return {
      syncedAmpRange: [minV - pad, maxV + pad] as [number, number],
      signalPeak: Math.max(1e-6, peakAbs),
      syncedSpecMax: Math.max(0.1, specMax * 1.12),
    };
  }, [pipeline.xOriginal, pipeline.dft.reconstructed, pipeline.dft.magOrigSigned]);

  const isNegligibleError =
    pipeline.dft.rmse <= Math.max(1e-7, signalPeak * 1e-6) &&
    pipeline.dft.maxAbsError <= Math.max(1e-6, signalPeak * 1e-5);

  const errorYRange = useMemo<[number, number] | undefined>(() => {
    const baseSpan = Math.max(0.1, signalPeak);
    if (errorZoomMode === 'fit-error') {
      const bound = Math.max(pipeline.dft.maxAbsError * 1.2, 1e-12);
      return [-bound, bound];
    }
    if (errorZoomMode === '10x') {
      const bound = baseSpan / 10;
      return [-bound, bound];
    }
    if (errorZoomMode === '100x') {
      const bound = baseSpan / 100;
      return [-bound, bound];
    }
    // 'auto-signal': Do NOT magnify tiny floating-point roundoff errors
    if (pipeline.dft.maxAbsError < Math.max(1e-4, signalPeak * 1e-3)) {
      const bound = Math.max(0.1, signalPeak * 0.5);
      return [-bound, bound];
    }
    const bound = Math.max(pipeline.dft.maxAbsError * 1.15, signalPeak * 0.25);
    return [-bound, bound];
  }, [errorZoomMode, pipeline.dft.maxAbsError, signalPeak]);

  const activeCutoffSummary = useMemo(() => {
    const fLo = Math.min(clampedLow, clampedHigh);
    const fHi = Math.max(clampedLow, clampedHigh);
    if (preset === 'all') return 'All frequency bins retained (no filtering)';
    if (preset === 'lowpass') return `Low-Pass: pass |f| ≤ ${clampedLow.toFixed(1)} Hz`;
    if (preset === 'highpass') return `High-Pass: pass |f| ≥ ${clampedLow.toFixed(1)} Hz`;
    if (preset === 'bandpass')
      return `Band-Pass: pass ${fLo.toFixed(1)} ≤ |f| ≤ ${fHi.toFixed(1)} Hz`;
    if (preset === 'bandstop')
      return `Band-Stop: reject ${fLo.toFixed(1)} ≤ |f| ≤ ${fHi.toFixed(1)} Hz`;
    if (preset === 'top-k') return `Top-${topKCount} strongest positive/negative bin pairs`;
    return `Manual bin mask (${excludedBins.length} excluded)`;
  }, [preset, clampedLow, clampedHigh, topKCount, excludedBins.length]);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
      {/* Unified Pipeline Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Fourier Transform, Frequency-Domain Filtering &amp; IFFT Reconstruction ({effectiveSignal.label})
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Exact complex FFT decomposition, symmetric positive/negative frequency filtering, Inverse FFT
            reconstruction, and quantitative filtering error analysis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <span className="rounded bg-slate-100 px-2 py-1 text-slate-700">
            Source: {multiToneDemoActive ? 'MULTI-TONE DEMO' : inputSource.toUpperCase()}
          </span>
          <span className="rounded bg-blue-50 px-2 py-1 text-blue-800">
            fs = {pipeline.fs.toFixed(1)} Hz · Ts = {(pipeline.tsSec * 1000).toFixed(2)} ms
          </span>
          <span className="rounded bg-emerald-50 px-2 py-1 text-emerald-800">
            N = {pipeline.xSampled.length} · N_FFT = {pipeline.dft.fftSize} · Δf ={' '}
            {pipeline.dft.dfHz.toFixed(2)} Hz
          </span>
        </div>
      </div>

      {/* Interactive DFT Frequency Bin Filtering & IFFT Reconstruction Controls */}
      <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-slate-900">
              Frequency-Domain Filter &amp; IFFT Reconstruction Controls
            </div>
            <div className="text-[11px] text-slate-600">
              Operates on exact complex FFT coefficients (preserving ±f Hermitian symmetry):{' '}
              <span className="font-mono">
                x_rec[n] = Re&#123;IFFT(Mask[k] · X[k])&#125;
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleMultiToneDemo}
            className={`rounded border px-3 py-1.5 text-[11px] font-semibold transition-colors ${
              multiToneDemoActive
                ? 'border-purple-700 bg-purple-700 text-white'
                : 'border-purple-300 bg-purple-50 text-purple-900 hover:bg-purple-100'
            }`}
          >
            {multiToneDemoActive
              ? 'Exit Multi-Tone Demo (50/150/300 Hz)'
              : 'Load Multi-Tone Filter Demo (50 + 150 + 300 Hz)'}
          </button>
        </div>

        {/* Filter Preset Buttons */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', 'All Bins (No Filter)'],
              ['lowpass', 'Low-Pass'],
              ['highpass', 'High-Pass'],
              ['bandpass', 'Band-Pass'],
              ['bandstop', 'Band-Stop'],
              ['top-k', 'Top-K Bins'],
              ['custom', 'Manual Bins'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setPreset(id);
                if (id === 'all') setExcludedBins([]);
              }}
              className={`rounded border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                preset === id
                  ? 'border-cyan-700 bg-cyan-700 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Cutoff Sliders + Fidelity Metrics */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {(preset === 'lowpass' ||
            preset === 'highpass' ||
            preset === 'bandpass' ||
            preset === 'bandstop') && (
            <ControlSlider
              label={
                preset === 'bandpass' || preset === 'bandstop'
                  ? 'Low Cutoff (f_low)'
                  : 'Cutoff Frequency (f_c)'
              }
              value={clampedLow}
              min={0.5}
              max={nyquistLimit}
              step={Math.max(0.5, Number((nyquistLimit / 50).toFixed(1)))}
              unit="Hz"
              decimals={1}
              onChange={setLowCutoffHz}
            />
          )}
          {(preset === 'bandpass' || preset === 'bandstop') && (
            <ControlSlider
              label="High Cutoff (f_high)"
              value={clampedHigh}
              min={Math.min(nyquistLimit, clampedLow + 0.5)}
              max={Math.max(nyquistLimit, clampedLow + 1)}
              step={Math.max(0.5, Number((nyquistLimit / 50).toFixed(1)))}
              unit="Hz"
              decimals={1}
              onChange={setHighCutoffHz}
            />
          )}
          {preset === 'top-k' && (
            <ControlSlider
              label="Retained Largest Bins (K)"
              value={topKCount}
              min={1}
              max={Math.min(48, pipeline.dft.totalPositiveBins)}
              step={1}
              unit="bins"
              decimals={0}
              onChange={(v) => setTopKCount(Math.round(v))}
            />
          )}

          <div className="rounded border border-slate-200 bg-white px-3 py-2 text-xs font-mono flex flex-col justify-center space-y-1 md:col-span-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-wider text-slate-500">
                Retained Bins
              </span>
              <span className="font-semibold text-slate-900">
                {pipeline.dft.activeBinCount}/{pipeline.dft.totalPositiveBins}
              </span>
            </div>
            <div className="text-[11px] text-slate-600 font-sans">{activeCutoffSummary}</div>
          </div>
        </div>

        {/* Quantitative Error Summary Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-200 bg-white px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-4 font-mono text-xs tabular-nums">
            <span>
              <span className="text-slate-500">RMSE: </span>
              <strong className="text-slate-900">
                {pipeline.dft.rmse < 1e-4
                  ? pipeline.dft.rmse.toExponential(2)
                  : pipeline.dft.rmse.toFixed(5)}
              </strong>
            </span>
            <span>
              <span className="text-slate-500">MSE: </span>
              <strong className="text-slate-900">
                {pipeline.dft.mse < 1e-4
                  ? pipeline.dft.mse.toExponential(2)
                  : pipeline.dft.mse.toFixed(6)}
              </strong>
            </span>
            <span>
              <span className="text-slate-500">Max |e[n]|: </span>
              <strong className="text-slate-900">
                {pipeline.dft.maxAbsError < 1e-4
                  ? pipeline.dft.maxAbsError.toExponential(2)
                  : pipeline.dft.maxAbsError.toFixed(5)}
              </strong>
            </span>
            <span>
              <span className="text-slate-500">ρ: </span>
              <strong className="text-slate-900">{pipeline.dft.correlation.toFixed(5)}</strong>
            </span>
          </div>

          {isNegligibleError ? (
            <span className="rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
              Reconstruction is virtually perfect
            </span>
          ) : (
            <span className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
              Spectral components attenuated · Measurable filtering error
            </span>
          )}
        </div>

        {/* Toggleable Prominent Frequency Bins */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-slate-600">
            Prominent Frequency Bins (click any bin k to toggle inclusion in IFFT reconstruction):
          </div>
          <div className="flex flex-wrap gap-1.5">
            {prominentBins.map((b) => (
              <button
                key={b.k}
                type="button"
                onClick={() => toggleBin(b.k)}
                className={`rounded border px-2 py-1 font-mono text-[10px] transition-colors ${
                  b.included
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                    : 'border-rose-200 bg-rose-50 text-rose-700 line-through hover:bg-rose-100'
                }`}
              >
                k={b.k} ({b.freqHz.toFixed(1)} Hz · |X|={b.magnitude.toFixed(2)})
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Synchronized Fourier & IFFT Filtering Suite */}
      <div className="space-y-4">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Synchronized Fourier Analysis, Filtering &amp; IFFT Error Suite
        </div>

        {/* Row 1: 1. Original Message Signal & Sampled Stem Signal (identical time & amplitude scales) */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PlotlyChart
            data={[
              {
                x: pipeline.tOriginal,
                y: pipeline.xOriginal,
                type: 'scatter',
                mode: 'lines',
                name: 'Original Signal x(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 2.1 },
              },
            ]}
            layout={{
              title: { text: '1. Original Message Signal x(t)' },
              xaxis: { title: { text: 'Time t (s)' }, range: syncedTimeRange },
              yaxis: { title: { text: 'Amplitude' }, range: syncedAmpRange },
            }}
            height={235}
          />
          <PlotlyChart
            data={stemData}
            layout={{
              title: { text: '2. Sampled Signal x[n] (Discrete Stem Sequence)' },
              xaxis: { title: { text: 'Time t = n·Ts (s)' }, range: syncedTimeRange },
              yaxis: { title: { text: 'Amplitude' }, range: syncedAmpRange },
            }}
            height={235}
          />
        </div>

        {/* Row 2: 2. Original FFT Spectrum & 3. Filtered FFT Spectrum (identical freq & mag scales) */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PlotlyChart
            data={[
              {
                x: pipeline.dft.freqsSigned,
                y: pipeline.dft.magOrigSigned,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |X(f)|',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
                fill: 'tozeroy',
                fillcolor: SIGNAL_FILLS.transmittedSignal,
              },
            ]}
            layout={{
              title: {
                text: `3. Original FFT Spectrum |X(f)| (±f_N = ±${pipeline.nyquistFreqHz.toFixed(1)} Hz)`,
              },
              xaxis: { title: { text: 'Frequency f (Hz)' }, range: syncedFreqRange },
              yaxis: { title: { text: 'Magnitude |X(f)|' }, range: [0, syncedSpecMax] },
            }}
            height={235}
          />
          <PlotlyChart
            data={[
              {
                x: pipeline.dft.freqsSigned,
                y: pipeline.dft.magOrigSigned,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |X(f)| (Ref)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.4, dash: 'dot' },
                opacity: 0.65,
              },
              {
                x: pipeline.dft.freqsSigned,
                y: pipeline.dft.magFilteredSigned,
                type: 'scatter',
                mode: 'lines',
                name: 'Filtered |X_filt(f)|',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.1 },
                fill: 'tozeroy',
                fillcolor: SIGNAL_FILLS.recoveredSignal,
              },
            ]}
            layout={{
              title: {
                text: `4. Filtered FFT Spectrum |X_filt(f)| (Retained: ${pipeline.dft.activeBinCount}/${pipeline.dft.totalPositiveBins} bins)`,
              },
              xaxis: { title: { text: 'Frequency f (Hz)' }, range: syncedFreqRange },
              yaxis: { title: { text: 'Magnitude' }, range: [0, syncedSpecMax] },
            }}
            height={235}
          />
        </div>

        {/* Row 3: 4. Original vs. IFFT Reconstructed Signal & 5. IFFT Filtering Error */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PlotlyChart
            data={[
              {
                x: pipeline.dft.t,
                y: pipeline.dft.original,
                type: 'scatter',
                mode: 'lines',
                name: 'Original x[n]',
                line: { color: SIGNAL_COLORS.originalMessage, width: 2.1 },
              },
              {
                x: pipeline.dft.t,
                y: pipeline.dft.reconstructed,
                type: 'scatter',
                mode: 'lines',
                name: 'IFFT Reconstructed x_rec[n]',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9, dash: 'dash' },
              },
            ]}
            layout={{
              title: {
                text: `5. Original vs. IFFT Reconstructed Signal (ρ = ${pipeline.dft.correlation.toFixed(4)})`,
              },
              xaxis: { title: { text: 'Time t (s)' }, range: syncedTimeRange },
              yaxis: { title: { text: 'Amplitude' }, range: syncedAmpRange },
            }}
            height={255}
          />

          <div className="space-y-2 rounded-md border border-slate-200 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="text-[11px] font-semibold text-slate-700">
                Error Scale / Manual Zoom:
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ['auto-signal', 'Auto (Signal Scale)'],
                    ['10x', '10× Zoom'],
                    ['100x', '100× Zoom'],
                    ['fit-error', 'Fit Error'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setErrorZoomMode(mode)}
                    className={`rounded border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                      errorZoomMode === mode
                        ? 'border-rose-700 bg-rose-700 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <PlotlyChart
              data={[
                {
                  x: pipeline.dft.t,
                  y: pipeline.dft.errorSignal,
                  type: 'scatter',
                  mode: 'lines',
                  name: `e[n] = x_rec[n] − x[n]`,
                  line: { color: SIGNAL_COLORS.noise, width: 1.7 },
                  fill: 'tozeroy',
                  fillcolor: SIGNAL_FILLS.noise,
                },
              ]}
              layout={{
                title: {
                  text: `6. IFFT Filtering Error e[n] = x_rec[n] − x[n] (RMSE = ${
                    pipeline.dft.rmse < 1e-4
                      ? pipeline.dft.rmse.toExponential(2)
                      : pipeline.dft.rmse.toFixed(4)
                  })`,
                },
                xaxis: { title: { text: 'Time t (s)' }, range: syncedTimeRange },
                yaxis: {
                  title: { text: 'Error Amplitude' },
                  range: errorYRange,
                },
              }}
              height={225}
            />
          </div>
        </div>

        {/* Row 4: Full-Width Phase Spectrum */}
        <PlotlyChart
          data={[
            {
              x: pipeline.dft.freqsSigned,
              y: pipeline.dft.phaseOrigSignedDeg,
              type: 'scatter',
              mode: 'lines+markers',
              name: '∠X[k] (deg)',
              line: { color: SIGNAL_COLORS.localOscillator, width: 1.5 },
              marker: { size: 4 },
            },
          ]}
          layout={{
            title: { text: '7. Fourier Phase Spectrum ∠X[k]' },
            xaxis: { title: { text: 'Frequency f (Hz)' }, range: syncedFreqRange },
            yaxis: { title: { text: 'Phase (deg)' }, range: [-190, 190] },
          }}
          height={210}
        />
      </div>
    </div>
  );
}
