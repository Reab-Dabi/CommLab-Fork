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

export function UnifiedTransformWorkflowPanel({
  inputSource,
  sourceLabel,
  nyquistAnalysis,
  focusStage = 'fourier',
}: UnifiedTransformWorkflowPanelProps) {
  const [preset, setPreset] = useState<DftFilterPreset>('all');
  const [lowCutoffHz, setLowCutoffHz] = useState(10);
  const [highCutoffHz, setHighCutoffHz] = useState(40);
  const [topKCount, setTopKCount] = useState(6);
  const [excludedBins, setExcludedBins] = useState<number[]>([]);

  const nyquistLimit = Math.max(2, Math.floor(nyquistAnalysis.nyquistFreqHz));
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
        tContinuous: nyquistAnalysis.tContinuous,
        xContinuous: nyquistAnalysis.xContinuous,
        tSamples: nyquistAnalysis.tSamples,
        xSamples: nyquistAnalysis.xSamples,
        sampleIndices: nyquistAnalysis.sampleIndices,
        fs: nyquistAnalysis.fs,
        dftConfig,
      }),
    [nyquistAnalysis, dftConfig]
  );

  const toggleBin = (k: number) => {
    setPreset('custom');
    setExcludedBins((prev) =>
      prev.includes(k) ? prev.filter((b) => b !== k) : [...prev, k]
    );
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
        marker: { color: SIGNAL_COLORS.transmittedSignal, size: 6 },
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

  const syncedTimeRange: [number, number] = [
    nyquistAnalysis.tStartSec,
    nyquistAnalysis.tEndSec,
  ];
  const syncedFreqRange: [number, number] = [
    -pipeline.nyquistFreqHz,
    pipeline.nyquistFreqHz,
  ];

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
      {/* Unified Pipeline Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Unified Sampling → DFT/IFFT → Hilbert Pipeline ({sourceLabel})
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Identical mathematical workflow across mathematical signals, uploaded audio, and video
            signals ({focusStage === 'fourier' ? 'Fourier & IFFT bin editing active' : 'Hilbert & Analytic Signal view active'}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <span className="rounded bg-slate-100 px-2 py-1 text-slate-700">
            Source: {inputSource.toUpperCase()}
          </span>
          <span className="rounded bg-blue-50 px-2 py-1 text-blue-800">
            fs = {pipeline.fs.toFixed(1)} Hz · Ts = {(pipeline.tsSec * 1000).toFixed(2)} ms
          </span>
          <span className="rounded bg-emerald-50 px-2 py-1 text-emerald-800">
            N = {pipeline.xSampled.length} samples · N_FFT = {pipeline.dft.fftSize} · Δf ={' '}
            {pipeline.dft.dfHz.toFixed(2)} Hz
          </span>
        </div>
      </div>

      {/* Interactive DFT Frequency Bin Filtering & IFFT Reconstruction Controls */}
      <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-slate-900">
              Interactive DFT/FFT Frequency Bin &amp; Band Selection (IFFT Reconstruction)
            </div>
            <div className="text-[11px] text-slate-600">
              Modify which DFT bins are retained before applying Inverse FFT:{' '}
              <span className="font-mono">
                x_rec[n] = Re&#123;IFFT(Mask[k] · X[k])&#125;
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', 'All Bins (Exact IFFT)'],
                ['lowpass', 'Low-Pass'],
                ['highpass', 'High-Pass'],
                ['bandpass', 'Band-Pass'],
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
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {(preset === 'lowpass' || preset === 'highpass' || preset === 'bandpass') && (
            <ControlSlider
              label={preset === 'bandpass' ? 'Low Cutoff (f_low)' : 'Cutoff Frequency (f_c)'}
              value={clampedLow}
              min={0.5}
              max={nyquistLimit}
              step={Math.max(0.5, Number((nyquistLimit / 40).toFixed(1)))}
              unit="Hz"
              decimals={1}
              onChange={setLowCutoffHz}
            />
          )}
          {preset === 'bandpass' && (
            <ControlSlider
              label="High Cutoff (f_high)"
              value={clampedHigh}
              min={Math.min(nyquistLimit, clampedLow + 0.5)}
              max={Math.max(nyquistLimit, clampedLow + 1)}
              step={Math.max(0.5, Number((nyquistLimit / 40).toFixed(1)))}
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
          <div className="rounded border border-slate-200 bg-white px-3 py-2 text-xs font-mono flex flex-col justify-center">
            <div className="text-[10px] text-slate-500">DFT → IFFT Fidelity</div>
            <div className="font-semibold text-slate-900">
              Bins: {pipeline.dft.activeBinCount}/{pipeline.dft.totalPositiveBins} · RMSE ={' '}
              {pipeline.dft.rmse.toFixed(4)} · ρ = {pipeline.dft.correlation.toFixed(4)}
            </div>
          </div>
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

      {/* 10 Synchronized Visualizations */}
      <div className="space-y-4">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Synchronized 10-Plot Analysis Suite (Sampling → DFT/IFFT → Hilbert Analytic Signal)
        </div>

        {/* Row 1: Plots 1 & 2 (Original CT vs Dedicated Sampled Stem) */}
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
              title: { text: '1. Original Time-Domain Signal x(t)' },
              xaxis: { title: { text: 'Time t (s)' }, range: syncedTimeRange },
              yaxis: { title: { text: 'Amplitude' } },
            }}
            height={220}
          />
          <PlotlyChart
            data={stemData}
            layout={{
              title: { text: '2. Sampled Time-Domain Signal x[n] (Stem Plot)' },
              xaxis: { title: { text: 'Time t = n·Ts (s)' }, range: syncedTimeRange },
              yaxis: { title: { text: 'Sample Value x[n]' } },
            }}
            height={220}
          />
        </div>

        {/* Row 2: Plots 3 & 4 (Sampled Spectrum with Nyquist Markers & Fourier Magnitude orig vs filtered) */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PlotlyChart
            data={[
              {
                x: pipeline.dft.freqsSigned,
                y: pipeline.dft.magOrigSigned,
                type: 'scatter',
                mode: 'lines',
                name: 'Sampled Spectrum |X_s(f)|',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 2 },
                fill: 'tozeroy',
                fillcolor: SIGNAL_FILLS.transmittedSignal,
              },
            ]}
            layout={{
              title: {
                text: `3. Sampled Frequency Spectrum (±f_N = ±${pipeline.nyquistFreqHz.toFixed(1)} Hz)`,
              },
              xaxis: { title: { text: 'Frequency f (Hz)' }, range: syncedFreqRange },
              yaxis: { title: { text: '|X[k]|' }, rangemode: 'tozero' },
            }}
            height={220}
          />
          <PlotlyChart
            data={[
              {
                x: pipeline.dft.freqsSigned,
                y: pipeline.dft.magOrigSigned,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |X[k]|',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.5, dash: 'dot' },
              },
              {
                x: pipeline.dft.freqsSigned,
                y: pipeline.dft.magFilteredSigned,
                type: 'scatter',
                mode: 'lines',
                name: 'Retained Bins |X_filt[k]|',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.1 },
                fill: 'tozeroy',
                fillcolor: SIGNAL_FILLS.recoveredSignal,
              },
            ]}
            layout={{
              title: { text: '4. Fourier Magnitude Spectrum (Original vs Retained Bins)' },
              xaxis: { title: { text: 'Frequency f (Hz)' }, range: syncedFreqRange },
              yaxis: { title: { text: 'Magnitude' }, rangemode: 'tozero' },
            }}
            height={220}
          />
        </div>

        {/* Row 3: Plots 5 & 6 (Fourier Phase Spectrum & IFFT Reconstructed Signal) */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PlotlyChart
            data={[
              {
                x: pipeline.dft.freqsSigned,
                y: pipeline.dft.phaseOrigSignedDeg,
                type: 'scatter',
                mode: 'lines+markers',
                name: '∠X[k]',
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.5 },
                marker: { size: 4 },
              },
            ]}
            layout={{
              title: { text: '5. Fourier Phase Spectrum ∠X[k]' },
              xaxis: { title: { text: 'Frequency f (Hz)' }, range: syncedFreqRange },
              yaxis: { title: { text: 'Phase (deg)' }, range: [-190, 190] },
            }}
            height={220}
          />
          <PlotlyChart
            data={[
              {
                x: pipeline.dft.t,
                y: pipeline.dft.reconstructed,
                type: 'scatter',
                mode: 'lines',
                name: 'IFFT Reconstructed x_rec[n]',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.1 },
              },
            ]}
            layout={{
              title: { text: '6. Fourier (IFFT) Reconstructed Signal x_rec(t)' },
              xaxis: { title: { text: 'Time t (s)' }, range: syncedTimeRange },
              yaxis: { title: { text: 'Amplitude' } },
            }}
            height={220}
          />
        </div>

        {/* Row 4: Plots 7 & 8 (Hilbert-Transformed Signal & Analytic Signal Components) */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PlotlyChart
            data={[
              {
                x: pipeline.hilbert.t,
                y: pipeline.hilbert.original,
                type: 'scatter',
                mode: 'lines',
                name: 'Input x[n]',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.7 },
              },
              {
                x: pipeline.hilbert.t,
                y: pipeline.hilbert.hilbertImag,
                type: 'scatter',
                mode: 'lines',
                name: 'Hilbert Transform H{x[n]}',
                line: { color: SIGNAL_COLORS.localOscillator, width: 2.0, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '7. Hilbert-Transformed Signal H{x[n]} (−90° Quadrature)' },
              xaxis: { title: { text: 'Time t (s)' }, range: syncedTimeRange },
              yaxis: { title: { text: 'Amplitude' } },
            }}
            height={220}
          />
          <PlotlyChart
            data={[
              {
                x: pipeline.hilbert.t,
                y: pipeline.hilbert.analyticReal,
                type: 'scatter',
                mode: 'lines',
                name: 'Re{x_a[n]} = x[n] (Recovered Signal)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
              },
              {
                x: pipeline.hilbert.t,
                y: pipeline.hilbert.analyticImag,
                type: 'scatter',
                mode: 'lines',
                name: 'Im{x_a[n]} = H{x[n]} (Quadrature)',
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.8, dash: 'dot' },
              },
            ]}
            layout={{
              title: {
                text: `8. Analytic Signal x_a[n] = x[n] + jH{x[n]} (Re Recovery RMSE=${pipeline.hilbert.hilbertRecoveryRmse.toExponential(1)})`,
              },
              xaxis: { title: { text: 'Time t (s)' }, range: syncedTimeRange },
              yaxis: { title: { text: 'Amplitude' } },
            }}
            height={220}
          />
        </div>

        {/* Row 5: Plots 9 & 10 (Instantaneous Envelope/Phase/Freq & Final Reconstruction Comparison + Error) */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PlotlyChart
            data={[
              {
                x: pipeline.hilbert.t,
                y: pipeline.hilbert.instAmplitude,
                type: 'scatter',
                mode: 'lines',
                name: 'Instantaneous Envelope |x_a[n]|',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.1 },
              },
              {
                x: pipeline.hilbert.t,
                y: pipeline.hilbert.instFreqHz,
                type: 'scatter',
                mode: 'lines',
                name: 'Instantaneous Freq f_i(t) (Hz)',
                yaxis: 'y2',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.6, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '9. Instantaneous Amplitude |x_a| & Frequency f_i(t)' },
              xaxis: { title: { text: 'Time t (s)' }, range: syncedTimeRange },
              yaxis: { title: { text: 'Envelope |x_a|' } },
              yaxis2: {
                title: { text: 'Freq (Hz)' },
                overlaying: 'y',
                side: 'right',
              },
            }}
            height={230}
          />
          <PlotlyChart
            data={[
              {
                x: pipeline.dft.t,
                y: pipeline.dft.original,
                type: 'scatter',
                mode: 'lines',
                name: 'Sampled Original x[n]',
                line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
              },
              {
                x: pipeline.dft.t,
                y: pipeline.dft.reconstructed,
                type: 'scatter',
                mode: 'lines',
                name: 'IFFT Reconstructed x_rec[n]',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
              },
              {
                x: pipeline.dft.t,
                y: pipeline.dft.errorSignal,
                type: 'scatter',
                mode: 'lines',
                name: `Error e(t) [RMSE=${pipeline.dft.rmse.toFixed(4)}]`,
                line: { color: SIGNAL_COLORS.noise, width: 1.5 },
                fill: 'tozeroy',
                fillcolor: SIGNAL_FILLS.noise,
              },
            ]}
            layout={{
              title: {
                text: `10. Final Reconstruction Comparison & Error (RMSE=${pipeline.dft.rmse.toFixed(4)})`,
              },
              xaxis: { title: { text: 'Time t (s)' }, range: syncedTimeRange },
              yaxis: { title: { text: 'Amplitude' } },
            }}
            height={230}
          />
        </div>
      </div>
    </div>
  );
}
