import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Data } from 'plotly.js';
import { PlotlyChart } from './PlotlyChart';
import { SIGNAL_COLORS } from '../dsp/signalColors';
import type { SignalSummaryStats } from '../dsp/amEndToEnd';
import type { SpectrumResult } from '../dsp/types';

function decimateWaveform(
  t: Float64Array,
  y1: Float64Array,
  y2: Float64Array,
  maxPts = 1100
): { tMs: number[]; inArr: number[]; outArr: number[] } {
  const N = Math.min(t.length, y1.length, y2.length);
  if (N === 0) return { tMs: [], inArr: [], outArr: [] };
  if (N <= maxPts) {
    const tMs = new Array<number>(N);
    const inArr = new Array<number>(N);
    const outArr = new Array<number>(N);
    for (let i = 0; i < N; i++) {
      tMs[i] = t[i] * 1000;
      inArr[i] = y1[i];
      outArr[i] = y2[i];
    }
    return { tMs, inArr, outArr };
  }
  const tMs = new Array<number>(maxPts);
  const inArr = new Array<number>(maxPts);
  const outArr = new Array<number>(maxPts);
  const step = (N - 1) / (maxPts - 1);
  for (let i = 0; i < maxPts; i++) {
    const idx = Math.round(i * step);
    tMs[i] = t[idx] * 1000;
    inArr[i] = y1[idx];
    outArr[i] = y2[idx];
  }
  return { tMs, inArr, outArr };
}

function sliceSpec(
  spec: SpectrumResult | undefined,
  fMaxHz: number,
  maxPts = 900
): { f: number[]; a: number[] } {
  if (!spec) return { f: [], a: [] };
  const f: number[] = [];
  const a: number[] = [];
  const N = Math.min(spec.freqsSingle.length, spec.ampSingle.length);
  const stride = N > maxPts ? Math.ceil(N / maxPts) : 1;
  for (let i = 0; i < N; i += stride) {
    const fv = spec.freqsSingle[i];
    if (fv <= fMaxHz) {
      f.push(fv);
      a.push(spec.ampSingle[i]);
    }
  }
  return { f, a };
}

export interface ExpandableDspBlockProps {
  stepLabel: string;
  title: string;
  subtitle: string;
  equation?: string;
  parameterChips?: { label: string; value: string }[];
  tSec: Float64Array;
  inputWave: Float64Array;
  outputWave: Float64Array;
  inputLabel: string;
  outputLabel: string;
  inputSpectrum?: SpectrumResult;
  outputSpectrum?: SpectrumResult;
  spectrumMaxHz: number;
  inputStats: SignalSummaryStats;
  outputStats: SignalSummaryStats;
  inputColor?: string;
  outputColor?: string;
  defaultExpanded?: boolean;
}

export function ExpandableDspBlock({
  stepLabel,
  title,
  subtitle,
  equation,
  parameterChips = [],
  tSec,
  inputWave,
  outputWave,
  inputLabel,
  outputLabel,
  inputSpectrum,
  outputSpectrum,
  spectrumMaxHz,
  inputStats,
  outputStats,
  inputColor = SIGNAL_COLORS.originalMessage,
  outputColor = SIGNAL_COLORS.recoveredSignal,
  defaultExpanded = false,
}: ExpandableDspBlockProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const waveData = useMemo<Data[]>(() => {
    if (!expanded) return [];
    const { tMs, inArr, outArr } = decimateWaveform(tSec, inputWave, outputWave);
    return [
      {
        x: tMs,
        y: inArr,
        type: 'scatter',
        mode: 'lines',
        name: `In: ${inputLabel}`,
        line: { color: inputColor, width: 1.5, dash: 'dot' },
      },
      {
        x: tMs,
        y: outArr,
        type: 'scatter',
        mode: 'lines',
        name: `Out: ${outputLabel}`,
        line: { color: outputColor, width: 1.8 },
      },
    ];
  }, [expanded, tSec, inputWave, outputWave, inputLabel, outputLabel, inputColor, outputColor]);

  const specData = useMemo<Data[]>(() => {
    if (!expanded) return [];
    const sIn = sliceSpec(inputSpectrum, spectrumMaxHz);
    const sOut = sliceSpec(outputSpectrum, spectrumMaxHz);
    const traces: Data[] = [];
    if (sIn.f.length > 0) {
      traces.push({
        x: sIn.f,
        y: sIn.a,
        type: 'scatter',
        mode: 'lines',
        name: `In Spec: ${inputLabel}`,
        line: { color: inputColor, width: 1.5, dash: 'dot' },
      });
    }
    if (sOut.f.length > 0) {
      traces.push({
        x: sOut.f,
        y: sOut.a,
        type: 'scatter',
        mode: 'lines',
        name: `Out Spec: ${outputLabel}`,
        line: { color: outputColor, width: 1.9 },
      });
    }
    return traces;
  }, [
    expanded,
    inputSpectrum,
    outputSpectrum,
    spectrumMaxHz,
    inputLabel,
    outputLabel,
    inputColor,
    outputColor,
  ]);

  const gainDb =
    inputStats.meanPowerW > 1e-15 && outputStats.meanPowerW > 1e-15
      ? 10 * Math.log10(outputStats.meanPowerW / inputStats.meanPowerW)
      : 0;

  return (
    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="w-full flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50 transition-colors"
      >
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <span className="mt-0.5 shrink-0 text-slate-500">
            {expanded ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="shrink-0 rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-800">
                {stepLabel}
              </span>
              <span className="text-xs font-semibold leading-snug text-slate-900 break-words">
                {title}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-500 break-words">
              {subtitle}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums">
          <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700 whitespace-nowrap">
            Peak {inputStats.peakV.toFixed(2)}→{outputStats.peakV.toFixed(2)} V
          </span>
          <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700 whitespace-nowrap">
            P {inputStats.meanPowerW.toFixed(3)}→{outputStats.meanPowerW.toFixed(3)} W
          </span>
          <span
            className={`rounded px-2 py-0.5 font-semibold whitespace-nowrap ${
              gainDb >= 0
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-amber-50 text-amber-800'
            }`}
          >
            {gainDb >= 0 ? '+' : ''}
            {gainDb.toFixed(1)} dB
          </span>
        </div>
      </button>

      {expanded && (
        <div className="border-t border-slate-100 bg-slate-50/60 p-4 space-y-3">
          {(equation || parameterChips.length > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {parameterChips.map((chip) => (
                  <span
                    key={chip.label}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700"
                  >
                    <strong className="text-slate-900">{chip.label}:</strong> {chip.value}
                  </span>
                ))}
              </div>
              {equation && (
                <span className="max-w-full rounded border border-slate-200 bg-white px-2.5 py-0.5 font-mono text-[11px] leading-snug text-slate-700 break-words">
                  {equation}
                </span>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <div className="rounded border border-slate-200 bg-white p-2">
              <PlotlyChart
                height={255}
                data={waveData}
                layout={{
                  title: { text: `${title} — Time-Domain (In vs Out)` },
                  xaxis: { title: { text: 'Time (ms)' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                }}
              />
            </div>

            <div className="rounded border border-slate-200 bg-white p-2">
              <PlotlyChart
                height={255}
                data={specData}
                layout={{
                  title: { text: `${title} — Magnitude Spectrum (In vs Out)` },
                  xaxis: {
                    title: { text: 'Frequency (Hz)' },
                    range: [0, Math.max(50, spectrumMaxHz)],
                  },
                  yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 font-mono text-[11px] tabular-nums">
            <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Input Peak / RMS</div>
              <div className="font-semibold text-slate-900">
                {inputStats.peakV.toFixed(3)} / {inputStats.rmsV.toFixed(3)} V
              </div>
            </div>
            <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Output Peak / RMS</div>
              <div className="font-semibold text-slate-900">
                {outputStats.peakV.toFixed(3)} / {outputStats.rmsV.toFixed(3)} V
              </div>
            </div>
            <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Input Mean Power</div>
              <div className="font-semibold text-slate-900">
                {inputStats.meanPowerW.toFixed(4)} W
              </div>
            </div>
            <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Output Mean Power</div>
              <div className="font-semibold text-emerald-700">
                {outputStats.meanPowerW.toFixed(4)} W
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
