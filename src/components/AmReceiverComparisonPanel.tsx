import { useMemo } from 'react';
import type { Data } from 'plotly.js';
import { GitCompare, Sliders } from 'lucide-react';
import { PlotlyChart } from './PlotlyChart';
import { SIGNAL_COLORS } from '../dsp/signalColors';
import type { AmComparisonReceiverStageResult } from '../dsp/amEndToEnd';

export interface AmReceiverComparisonPanelProps {
  result: AmComparisonReceiverStageResult;
}

export function AmReceiverComparisonPanel({ result }: AmReceiverComparisonPanelProps) {
  const env = result.envelope;
  const sh = result.superhet.superhet;
  const envPerf = result.envelopePerf;
  const shPerf = result.superhetPerf;

  const tGrid = env.tInternal;
  const N = tGrid.length;

  const timeData = useMemo<Data[]>(() => {
    const maxPts = 1200;
    const step = N > maxPts ? Math.ceil(N / maxPts) : 1;
    const tMs: number[] = [];
    const orig: number[] = [];
    const envOut: number[] = [];
    const shOut: number[] = [];

    for (let i = 0; i < N; i += step) {
      tMs.push(tGrid[i] * 1000);
      orig.push(env.receivedInput[i] ? env.receivedInput[i] * 0 : 0); // placeholder or ref
    }

    // Use original message from superhet or env if available
    const msg = sh.originalMessage.length === N ? sh.originalMessage : env.conditionedInput;
    const envWave = env.recoveredMessage;
    const shWave = sh.recoveredOutput;

    const tArr: number[] = [];
    const mArr: number[] = [];
    const eArr: number[] = [];
    const sArr: number[] = [];

    for (let i = 0; i < N; i += step) {
      tArr.push(tGrid[i] * 1000);
      mArr.push(msg[i]);
      eArr.push(envWave[i]);
      sArr.push(shWave[i]);
    }

    return [
      {
        x: tArr,
        y: mArr,
        type: 'scatter',
        mode: 'lines',
        name: 'Original Message m(t)',
        line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
      },
      {
        x: tArr,
        y: eArr,
        type: 'scatter',
        mode: 'lines',
        name: `Envelope Recovered m̂_env(t) [ρ=${envPerf.correlation.toFixed(3)}]`,
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.8, dash: 'dot' },
      },
      {
        x: tArr,
        y: sArr,
        type: 'scatter',
        mode: 'lines',
        name: `Superhet Recovered m̂_sh(t) [ρ=${shPerf.correlation.toFixed(3)}]`,
        line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0 },
      },
    ];
  }, [tGrid, N, env, sh, envPerf, shPerf]);

  const errorData = useMemo<Data[]>(() => {
    const maxPts = 1200;
    const step = N > maxPts ? Math.ceil(N / maxPts) : 1;
    const msg = sh.originalMessage.length === N ? sh.originalMessage : env.conditionedInput;
    const envWave = env.recoveredMessage;
    const shWave = sh.recoveredOutput;

    const tArr: number[] = [];
    const errEnv: number[] = [];
    const errSh: number[] = [];

    for (let i = 0; i < N; i += step) {
      tArr.push(tGrid[i] * 1000);
      errEnv.push(envWave[i] - msg[i]);
      errSh.push(shWave[i] - msg[i]);
    }

    return [
      {
        x: tArr,
        y: errEnv,
        type: 'scatter',
        mode: 'lines',
        name: `Envelope Error [RMSE=${envPerf.rmse.toFixed(3)}V]`,
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.5, dash: 'dot' },
      },
      {
        x: tArr,
        y: errSh,
        type: 'scatter',
        mode: 'lines',
        name: `Superhet Error [RMSE=${shPerf.rmse.toFixed(3)}V]`,
        line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.6 },
      },
    ];
  }, [tGrid, N, env, sh, envPerf, shPerf]);

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <GitCompare className="h-4 w-4 text-blue-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Parallel AM Receiver Architecture Comparison
              </h2>
              <p className="text-[11px] text-slate-500">
                Simultaneous side-by-side processing of the same channel output under identical link impairments.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800">
              Envelope ρ = {envPerf.correlation.toFixed(3)}
            </span>
            <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">
              Superhet ρ = {shPerf.correlation.toFixed(3)}
            </span>
          </div>
        </div>

        {/* Quantitative Metrics Comparison Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                <th className="p-2.5 font-semibold">Performance Metric</th>
                <th className="p-2.5 font-semibold text-blue-800">Envelope Detector (R·C / Diode)</th>
                <th className="p-2.5 font-semibold text-emerald-800">9-Stage Superheterodyne</th>
                <th className="p-2.5 font-semibold text-slate-700">Improvement / Delta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800 tabular-nums">
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700">Root Mean Square Error (RMSE)</td>
                <td className="p-2.5 text-blue-900">{envPerf.rmse.toFixed(4)} V</td>
                <td className="p-2.5 font-semibold text-emerald-900">{shPerf.rmse.toFixed(4)} V</td>
                <td className="p-2.5 text-emerald-700">
                  {((1 - shPerf.rmse / Math.max(1e-6, envPerf.rmse)) * 100).toFixed(1)}% lower error
                </td>
              </tr>
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700">Signal Correlation (ρ)</td>
                <td className="p-2.5 text-blue-900">{envPerf.correlation.toFixed(4)}</td>
                <td className="p-2.5 font-semibold text-emerald-900">{shPerf.correlation.toFixed(4)}</td>
                <td className="p-2.5 text-emerald-700">
                  +{(shPerf.correlation - envPerf.correlation).toFixed(4)} higher fidelity
                </td>
              </tr>
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700">Output SNR (dB)</td>
                <td className="p-2.5 text-blue-900">{envPerf.outputSnrDb.toFixed(2)} dB</td>
                <td className="p-2.5 font-semibold text-emerald-900">{shPerf.outputSnrDb.toFixed(2)} dB</td>
                <td className="p-2.5 text-emerald-700">
                  +{(shPerf.outputSnrDb - envPerf.outputSnrDb).toFixed(1)} dB SNR gain
                </td>
              </tr>
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700">Peak Absolute Error</td>
                <td className="p-2.5 text-blue-900">{envPerf.peakError.toFixed(4)} V</td>
                <td className="p-2.5 font-semibold text-emerald-900">{shPerf.peakError.toFixed(4)} V</td>
                <td className="p-2.5 text-emerald-700">
                  {((1 - shPerf.peakError / Math.max(1e-6, envPerf.peakError)) * 100).toFixed(1)}% smaller peak
                </td>
              </tr>
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700">Processing Latency</td>
                <td className="p-2.5 text-blue-900">{envPerf.processingDurationMs.toFixed(1)} ms</td>
                <td className="p-2.5 text-emerald-900">{shPerf.processingDurationMs.toFixed(1)} ms</td>
                <td className="p-2.5 text-slate-500">Cascaded RF/IF filters</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Comparison Plots */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="rounded-md border border-slate-200 bg-white p-2.5">
            <PlotlyChart
              height={280}
              data={timeData}
              layout={{
                title: { text: 'Time-Domain Comparison: Original vs. Recovered Outputs' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Amplitude (V)' } },
              }}
            />
          </div>
          <div className="rounded-md border border-slate-200 bg-white p-2.5">
            <PlotlyChart
              height={280}
              data={errorData}
              layout={{
                title: { text: 'Demodulation Error Waveforms e(t) = m̂(t) − m(t)' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Error Amplitude (V)' } },
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
