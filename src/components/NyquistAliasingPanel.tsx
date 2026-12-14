import { useMemo, useState } from 'react';
import type { Data, Layout } from 'plotly.js';
import { AlertTriangle, CheckCircle2, Info, Sparkles } from 'lucide-react';
import {
  analyzeNyquistSampling,
  type NyquistAliasingResult,
  type ReconstructionMethod,
} from '../dsp/nyquistSampling';
import type { CTSignalParams } from '../dsp/continuousTime';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';
import type { LabInputSource } from './MediaInputPanel';
import { PlotlyChart } from './PlotlyChart';

interface NyquistAliasingPanelProps {
  inputSource: LabInputSource;
  params: CTSignalParams;
  signalData: { t: number[]; x: number[] };
  fs: number;
  plotFreqSpanHz: number;
  onApplyPreset: (patch: Partial<CTSignalParams>, fsNew: number) => void;
  onAnalysisUpdate?: (result: NyquistAliasingResult) => void;
}

export function NyquistAliasingPanel({
  inputSource,
  params,
  signalData,
  fs,
  plotFreqSpanHz,
  onApplyPreset,
}: NyquistAliasingPanelProps) {
  const analysis = useMemo(
    () =>
      analyzeNyquistSampling({
        inputSource,
        params,
        signalData,
        fs,
        reconstructionMethod: 'sinc',
        plotFreqSpanHz,
      }),
    [inputSource, params, signalData, fs, plotFreqSpanHz]
  );

  // Build dedicated discrete-time vertical stem trace: (t_n, 0) -> (t_n, m[n]) separated by nulls
  const { stemLineX, stemLineY } = useMemo(() => {
    const sx: (number | null)[] = [];
    const sy: (number | null)[] = [];
    for (let i = 0; i < analysis.tSamples.length; i++) {
      sx.push(analysis.tSamples[i], analysis.tSamples[i], null);
      sy.push(0, analysis.xSamples[i], null);
    }
    return { stemLineX: sx, stemLineY: sy };
  }, [analysis.tSamples, analysis.xSamples]);

  const showStemIndexLabels = analysis.sampleCount > 0 && analysis.sampleCount <= 36;

  // Plot 1: Smooth Original Continuous-Time Signal
  const originalPlotData = useMemo<Data[]>(
    () => [
      {
        x: analysis.tContinuous,
        y: analysis.xContinuous,
        type: 'scatter',
        mode: 'lines',
        name: 'Original CT Signal m(t)',
        line: { color: SIGNAL_COLORS.originalMessage, width: 2.3 },
        hovertemplate: 't = %{x:.4f} s<br>m(t) = %{y:.4f}<extra></extra>',
      },
    ],
    [analysis.tContinuous, analysis.xContinuous]
  );

  // Plot 2: Dedicated Sampled Time-Domain Signal Stem Plot
  const sampledStemData = useMemo<Data[]>(
    () => [
      {
        x: stemLineX as number[],
        y: stemLineY as number[],
        type: 'scatter',
        mode: 'lines',
        name: 'Sample Stems',
        line: {
          color:
            analysis.status === 'undersampling'
              ? SIGNAL_COLORS.noise
              : SIGNAL_COLORS.sampledSignal,
          width: 1.7,
        },
        hoverinfo: 'skip',
        showlegend: false,
      },
      {
        x: analysis.tSamples,
        y: analysis.xSamples,
        customdata: analysis.sampleIndices,
        type: 'scatter',
        mode: showStemIndexLabels ? 'text+markers' : 'markers',
        name: `m[n] = m(n·Ts)  [fs=${analysis.fs.toFixed(1)} Hz]`,
        marker: {
          color:
            analysis.status === 'undersampling'
              ? SIGNAL_COLORS.noise
              : SIGNAL_COLORS.sampledSignal,
          size: analysis.sampleCount > 120 ? 5 : 8,
          line: { color: '#ffffff', width: 1 },
        },
        text: showStemIndexLabels
          ? analysis.sampleIndices.map((n) => `${n}`)
          : undefined,
        textposition: 'top center',
        textfont: { size: 9, color: '#334155', family: 'IBM Plex Mono, monospace' },
        hovertemplate:
          'n = %{customdata}<br>t = %{x:.4f} s<br>m[n] = %{y:.4f}<extra></extra>',
      },
    ],
    [
      stemLineX,
      stemLineY,
      analysis.tSamples,
      analysis.xSamples,
      analysis.sampleIndices,
      analysis.fs,
      analysis.status,
      analysis.sampleCount,
      showStemIndexLabels,
    ]
  );

  const syncedTimeRange: [number, number] = [analysis.tStartSec, analysis.tEndSec];

  const syncedTimeLayoutBase: Partial<Layout> = {
    xaxis: {
      title: { text: 'Time t (s)' },
      range: syncedTimeRange,
    },
    yaxis: { title: { text: 'Amplitude (V)' } },
  };

  const statusClasses =
    analysis.statusColor === 'green'
      ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
      : analysis.statusColor === 'yellow'
        ? 'border-amber-300 bg-amber-50 text-amber-950'
        : 'border-rose-300 bg-rose-50 text-rose-950';

  const statusBadgeClasses =
    analysis.statusColor === 'green'
      ? 'bg-emerald-600 text-white'
      : analysis.statusColor === 'yellow'
        ? 'bg-amber-500 text-slate-950'
        : 'bg-rose-600 text-white';

  const presets = [
    {
      id: 'proper',
      label: 'Proper Sampling (fs = 5×fmax)',
      apply: () =>
        onApplyPreset(
          {
            signalType: 'cosine',
            amplitude: 2.0,
            frequencyHz: 6.0,
            phaseDeg: 0,
            dcOffset: 0,
            durationSec: 1.0,
            maxFreqHz: 20,
          },
          60
        ),
    },
    {
      id: 'critical',
      label: 'Critical Nyquist (fs = 2·fmax)',
      apply: () =>
        onApplyPreset(
          {
            signalType: 'cosine',
            amplitude: 2.0,
            frequencyHz: 10.0,
            phaseDeg: 0,
            dcOffset: 0,
            durationSec: 1.0,
            maxFreqHz: 25,
          },
          20
        ),
    },
    {
      id: 'undersampling',
      label: 'Undersampling (Aliasing)',
      apply: () =>
        onApplyPreset(
          {
            signalType: 'cosine',
            amplitude: 2.0,
            frequencyHz: 14.0,
            phaseDeg: 0,
            dcOffset: 0,
            durationSec: 1.0,
            maxFreqHz: 30,
          },
          18
        ),
    },
    {
      id: 'severe',
      label: 'Severe Aliasing',
      apply: () =>
        onApplyPreset(
          {
            signalType: 'cosine',
            amplitude: 2.0,
            frequencyHz: 18.0,
            phaseDeg: 0,
            dcOffset: 0,
            durationSec: 1.0,
            maxFreqHz: 30,
          },
          12
        ),
    },
  ];

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
      {/* Header & Experiment Presets */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Aliasing &amp; Nyquist Sampling Analyzer
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Inspect discrete-time sampling <span className="font-mono">m[n] = m(n·Ts)</span>, Nyquist
            condition <span className="font-mono">fs ≥ 2·fmax</span>, bandlimited reconstruction, and
            spectral replica overlap.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={p.apply}
              className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-800 transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Automatic Nyquist Status Banner & Live Metrics */}
      <div className={`rounded-md border p-3.5 space-y-3 ${statusClasses}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {analysis.statusColor === 'green' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
            ) : analysis.statusColor === 'yellow' ? (
              <Info className="h-4 w-4 text-amber-700 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-700 shrink-0" />
            )}
            <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${statusBadgeClasses}`}>
              {analysis.statusColor === 'green'
                ? 'ADEQUATE SAMPLING'
                : analysis.statusColor === 'yellow'
                  ? 'CRITICAL SAMPLING'
                  : 'ALIASING DETECTED'}
            </span>
            <span className="text-xs font-semibold">{analysis.statusLabel}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
          <div className="rounded bg-white/80 p-2 border border-black/5">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Max Signal Freq (fmax)
            </div>
            <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
              {analysis.fmaxHz.toFixed(2)} Hz
            </div>
          </div>
          <div className="rounded bg-white/80 p-2 border border-black/5">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Sampling Freq (fs)
            </div>
            <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
              {analysis.fs.toFixed(1)} Hz
            </div>
          </div>
          <div className="rounded bg-white/80 p-2 border border-black/5">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Sampling Period (Ts)
            </div>
            <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
              {(analysis.tsSec * 1000).toFixed(2)} ms
            </div>
          </div>
          <div className="rounded bg-white/80 p-2 border border-black/5">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Nyquist Freq (fN = fs/2)
            </div>
            <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
              {analysis.nyquistFreqHz.toFixed(2)} Hz
            </div>
          </div>
          <div className="rounded bg-white/80 p-2 border border-black/5">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Nyquist Rate (2·fmax)
            </div>
            <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
              {analysis.nyquistRateHz.toFixed(2)} Hz
            </div>
          </div>
          <div className="rounded bg-white/80 p-2 border border-black/5">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Ratio fs / (2·fmax)
            </div>
            <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
              {analysis.samplingRatio.toFixed(2)}×
            </div>
          </div>
        </div>

        {/* Dynamic Educational Explanation & Apparent Aliasing Breakdown */}
        <div className="rounded bg-white/85 px-3 py-2 text-xs leading-relaxed text-slate-800 border border-black/5 space-y-1">
          <div className="flex items-start gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-blue-600 shrink-0 mt-0.5" />
            <p>{analysis.educationalExplanation}</p>
          </div>
          {analysis.aliasComponents.some((c) => c.isAliased) && (
            <div className="flex flex-wrap gap-3 pt-1 font-mono text-[11px] text-rose-800">
              {analysis.aliasComponents
                .filter((c) => c.isAliased)
                .map((c, idx) => (
                  <span key={`${c.originalFreqHz}-${idx}`}>
                    f = {c.originalFreqHz.toFixed(1)} Hz → f_alias = |{c.originalFreqHz.toFixed(1)}{' '}
                    − {c.foldingOrderK}·{analysis.fs.toFixed(1)}| ={' '}
                    <strong>{c.apparentAliasFreqHz.toFixed(2)} Hz</strong>
                  </span>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* Synchronized Time-Domain Visualizations: Original CT vs Dedicated Sampled Stems */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* 1. Original Continuous-Time Signal */}
        <div className="rounded-md border border-slate-200 p-2">
          <PlotlyChart
            data={originalPlotData}
            layout={{
              ...syncedTimeLayoutBase,
              title: {
                text: `1. Original Continuous-Time Signal m(t) (fmax = ${analysis.fmaxHz.toFixed(1)} Hz)`,
              },
            }}
            height={275}
          />
        </div>

        {/* 2. Dedicated Sampled Time-Domain Signal Stem Plot */}
        <div className="rounded-md border border-pink-200 bg-pink-50/20 p-2 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 pt-1 text-[11px] font-mono leading-snug text-slate-700">
            <span className="font-semibold text-pink-900 break-words">
              2. Sampled Time-Domain Signal m[n] = m(n·Ts)
            </span>
            <span className="break-words">
              N = {analysis.sampleCount} samples · n ∈ [
              {analysis.sampleIndices[0] ?? 0}..
              {analysis.sampleIndices[analysis.sampleIndices.length - 1] ?? 0}] · Ts ={' '}
              {(analysis.tsSec * 1000).toFixed(2)} ms · fs = {analysis.fs.toFixed(1)} Hz
            </span>
          </div>
          <PlotlyChart
            data={sampledStemData}
            layout={{
              ...syncedTimeLayoutBase,
              xaxis: {
                title: {
                  text: `Time t = n·Ts (s)  [Sample Index n shown above stems when N ≤ 36]`,
                },
                range: syncedTimeRange,
              },
              yaxis: { title: { text: 'Sample Value m[n]' } },
            }}
            height={250}
          />
        </div>
      </div>
    </div>
  );
}
