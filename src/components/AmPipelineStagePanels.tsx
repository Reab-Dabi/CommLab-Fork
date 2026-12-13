import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Info, Layers, Radio } from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ChannelAnalysisPanel } from './ChannelAnalysisPanel';
import { ExpandableDspBlock } from './ExpandableDspBlock';
import {
  FullAudioPlayersCard,
  MultimediaPerformanceSection,
  SynchronizedVideoComparisonPlayer,
} from './MultimediaSuperhetPanel';
import { PlotlyChart } from './PlotlyChart';
import {
  computeSignalStats,
  type AmChannelStageResult,
  type AmEndToEndConfig,
  type AmEndToEndResult,
  type AmEnvelopeReceiverStageResult,
  type AmSamplingStageResult,
  type AmTransmitterStageResult,
} from '../dsp/amEndToEnd';
import type {
  AudioChannelChoice,
  ExtractedVideoFrameData,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from '../dsp/mediaInputs';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';
import type {
  FullAudioSuperhetResult,
  FullVideoSuperhetResult,
} from '../dsp/superhetMedia';

function decimateTwoArrays(
  t: Float64Array,
  y1: Float64Array,
  y2?: Float64Array,
  y3?: Float64Array,
  maxPts = 1300
) {
  const N = Math.min(t.length, y1.length);
  const idxs: number[] = [];
  if (N <= maxPts) {
    for (let i = 0; i < N; i++) idxs.push(i);
  } else {
    const step = (N - 1) / (maxPts - 1);
    for (let i = 0; i < maxPts; i++) idxs.push(Math.round(i * step));
  }
  return {
    tMs: idxs.map((i) => t[i] * 1000),
    tSec: idxs.map((i) => t[i]),
    a1: idxs.map((i) => y1[i]),
    a2: y2 ? idxs.map((i) => y2[i]) : [],
    a3: y3 ? idxs.map((i) => y3[i]) : [],
  };
}

function sliceSpectrumRange(
  freqs: ArrayLike<number>,
  vals: ArrayLike<number>,
  fMaxHz: number,
  maxPts = 1100
) {
  const f: number[] = [];
  const y: number[] = [];
  const N = Math.min(freqs.length, vals.length);
  const stride = N > maxPts ? Math.ceil(N / maxPts) : 1;
  for (let i = 0; i < N; i += stride) {
    if (freqs[i] <= fMaxHz) {
      f.push(freqs[i]);
      y.push(vals[i]);
    }
  }
  return { f, y };
}

// =========================================================================
// STAGE 1 PANEL: AM TRANSMITTER (Square-Law | Switching) — ZERO CHANNEL
// =========================================================================

export function AmTransmitterStagePanel({
  config,
  stage1,
  inputSource,
  audioChannel,
  extractionMode,
  videoComponent,
  roiX,
  roiY,
}: {
  config: AmEndToEndConfig;
  stage1: AmTransmitterStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioChannel: AudioChannelChoice;
  extractionMode: VideoExtractionMode;
  videoComponent: VideoComponentChoice;
  roiX: number;
  roiY: number;
}) {
  const [showCarrier, setShowCarrier] = useState(false);
  const [showEnvelope, setShowEnvelope] = useState(true);
  const [zoomRf, setZoomRf] = useState(true);
  const [specScale, setSpecScale] = useState<'linear' | 'db'>('linear');

  const maxPts =
    inputSource !== 'math' && zoomRf && config.tx.carrierFrequencyHz > 1500
      ? Math.min(stage1.tInternal.length, Math.round(stage1.fsInternal * 0.004))
      : stage1.tInternal.length;

  const waveView = useMemo(() => {
    const subT = stage1.tInternal.subarray(0, maxPts);
    const subM = stage1.message.subarray(0, maxPts);
    const subTx = stage1.transmitted.subarray(0, maxPts);
    const subC = stage1.carrier.subarray(0, maxPts);
    return decimateTwoArrays(subT, subTx, subM, subC, 1200);
  }, [stage1.tInternal, stage1.message, stage1.transmitted, stage1.carrier, maxPts]);

  const modInternalView = useMemo(() => {
    const subT = stage1.tInternal.subarray(0, maxPts);
    const subIn = stage1.modulatorInput.subarray(0, maxPts);
    const subPre = stage1.preFilterOutput.subarray(0, maxPts);
    const subSw = stage1.switchingWave.subarray(0, maxPts);
    return decimateTwoArrays(subT, subIn, subPre, subSw, 1200);
  }, [
    stage1.tInternal,
    stage1.modulatorInput,
    stage1.preFilterOutput,
    stage1.switchingWave,
    maxPts,
  ]);

  const rawView = useMemo(() => {
    const subT = stage1.tInternal.subarray(0, maxPts);
    const subRaw = stage1.rawMessage.subarray(0, maxPts);
    return decimateTwoArrays(subT, subRaw, undefined, undefined, 1200);
  }, [stage1.tInternal, stage1.rawMessage, maxPts]);

  const txTraces = useMemo<Data[]>(() => {
    const traces: Data[] = [
      {
        x: waveView.tMs,
        y: waveView.a1,
        type: 'scatter',
        mode: 'lines',
        name: 'Final Transmitted AM s_tx(t) [Post-BPF]',
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.7 },
      },
      {
        x: waveView.tMs,
        y: waveView.a2,
        type: 'scatter',
        mode: 'lines',
        name: 'Message m(t)',
        line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
      },
    ];

    if (showCarrier) {
      traces.push({
        x: waveView.tMs,
        y: waveView.a3,
        type: 'scatter',
        mode: 'lines',
        name: 'Carrier c(t)',
        line: { color: '#94a3b8', width: 1, dash: 'dot' },
      });
    }

    if (showEnvelope) {
      const N = Math.min(maxPts, stage1.tInternal.length);
      const idxs: number[] = [];
      const stride = N > 1200 ? Math.ceil(N / 1200) : 1;
      for (let i = 0; i < N; i += stride) idxs.push(i);
      const envT = idxs.map((i) => stage1.tInternal[i] * 1000);
      const envUp = idxs.map((i) =>
        Math.abs(
          stage1.effectiveCarrierAmpV *
            (1 + stage1.effectiveModIndex * stage1.messageNorm[i])
        )
      );
      const envDn = envUp.map((v) => -v);
      traces.push(
        {
          x: envT,
          y: envUp,
          type: 'scatter',
          mode: 'lines',
          name: 'Theoretical Envelope',
          line: { color: '#dc2626', width: 1.8, dash: 'dash' },
        },
        {
          x: envT,
          y: envDn,
          type: 'scatter',
          mode: 'lines',
          name: 'Lower Envelope',
          showlegend: false,
          line: { color: '#dc2626', width: 1.5, dash: 'dash' },
        }
      );
    }

    return traces;
  }, [waveView, showCarrier, showEnvelope, stage1, maxPts]);

  const specMaxHz = Math.min(
    stage1.fsInternal * 0.49,
    Math.max(config.tx.carrierFrequencyHz * 3.4, 1400)
  );

  const txSpectrumData = useMemo<Data[]>(() => {
    const preVals =
      specScale === 'linear'
        ? stage1.spectra.preFilterOutput.ampSingle
        : stage1.spectra.preFilterOutput.dbSingle;
    const txVals =
      specScale === 'linear'
        ? stage1.spectra.transmitted.ampSingle
        : stage1.spectra.transmitted.dbSingle;
    const msgVals =
      specScale === 'linear'
        ? stage1.spectra.message.ampSingle
        : stage1.spectra.message.dbSingle;

    const sPre = sliceSpectrumRange(
      stage1.spectra.preFilterOutput.freqsSingle,
      preVals,
      specMaxHz
    );
    const sTx = sliceSpectrumRange(
      stage1.spectra.transmitted.freqsSingle,
      txVals,
      specMaxHz
    );
    const sMsg = sliceSpectrumRange(
      stage1.spectra.message.freqsSingle,
      msgVals,
      specMaxHz
    );

    return [
      {
        x: sPre.f,
        y: sPre.y,
        type: 'scatter',
        mode: 'lines',
        name:
          stage1.method === 'square-law'
            ? 'Pre-BPF Nonlinear Out (Baseband + fc + 2fc)'
            : 'Pre-BPF Switched Out (Harmonics fc, 2fc, 3fc…)',
        line: { color: '#94a3b8', width: 1.3, dash: 'dot' },
      },
      {
        x: sTx.f,
        y: sTx.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Post-BPF Transmitted AM |S_tx(f)|',
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.1 },
        fill: specScale === 'linear' ? 'tozeroy' : undefined,
        fillcolor: SIGNAL_FILLS.transmittedSignal,
      },
      {
        x: sMsg.f,
        y: sMsg.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Baseband Message |M(f)|',
        line: { color: SIGNAL_COLORS.originalMessage, width: 1.6 },
      },
    ];
  }, [stage1.spectra, stage1.method, specScale, specMaxHz]);

  const txSpectrumLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `Stage 1 RF Spectrum — Pre-BPF Nonlinear/Switching Products vs. Post-BPF AM (fc=${config.tx.carrierFrequencyHz} Hz)`,
      },
      xaxis: { title: { text: 'Frequency f (Hz)' }, range: [0, specMaxHz] },
      yaxis: {
        title: { text: specScale === 'linear' ? 'Amplitude (V)' : 'Magnitude (dBV)' },
        range: specScale === 'db' ? [-90, 22] : undefined,
      },
      shapes: [
        {
          type: 'rect',
          x0: stage1.rfBpfLowHz,
          x1: stage1.rfBpfHighHz,
          y0: 0,
          y1: 1,
          yref: 'paper',
          fillcolor: 'rgba(16, 185, 129, 0.08)',
          line: { width: 1, color: '#059669', dash: 'dot' },
        },
      ],
    }),
    [config.tx.carrierFrequencyHz, specMaxHz, specScale, stage1.rfBpfLowHz, stage1.rfBpfHighHz]
  );

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-blue-600" />
              <h2 className="text-sm font-semibold text-slate-900">
                Stage 1 — AM Transmitter ({stage1.method === 'square-law' ? 'Square-Law Modulator' : 'Switching Modulator'})
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] font-mono text-slate-600">
              {stage1.equationSummary}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700">
              CT Grid fs_int = {stage1.fsInternal.toLocaleString()} Hz
            </span>
            <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-semibold text-blue-800">
              RF BPF: [{stage1.rfBpfLowHz.toFixed(0)}, {stage1.rfBpfHighHz.toFixed(0)}] Hz
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 font-mono text-[11px] tabular-nums">
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Message Power P_m</div>
            <div className="font-semibold text-slate-900">
              {stage1.stats.message.meanPowerW.toFixed(4)} W
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Pre-BPF Peak / Power</div>
            <div className="font-semibold text-slate-900">
              {stage1.stats.preFilter.peakV.toFixed(2)} V · {stage1.stats.preFilter.meanPowerW.toFixed(3)} W
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Final TX Power P_tx</div>
            <div className="font-semibold text-blue-700">
              {stage1.stats.transmitted.meanPowerW.toFixed(4)} W
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Effective Ac_tx / μ_eff</div>
            <div className="font-semibold text-slate-900">
              {stage1.effectiveCarrierAmpV.toFixed(2)} V · μ={stage1.effectiveModIndex.toFixed(3)}
            </div>
          </div>
        </div>
      </div>

      {inputSource !== 'math' && (
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={220}
            data={[
              {
                x: rawView.tMs,
                y: rawView.a1,
                type: 'scatter',
                mode: 'lines',
                name:
                  inputSource === 'audio'
                    ? `Raw Audio (${audioChannel})`
                    : extractionMode === 'temporal-roi'
                      ? `Video ROI (${roiX},${roiY})`
                      : `Video Scanline (${videoComponent})`,
                line: { color: '#64748b', width: 1.4 },
              },
              {
                x: waveView.tMs,
                y: waveView.a2,
                type: 'scatter',
                mode: 'lines',
                name: 'Conditioned Message m(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
              },
            ]}
            layout={{
              title: { text: 'Baseband Source Signal m(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-700">
        <span className="font-semibold text-slate-900">Waveform Overlays</span>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showEnvelope}
              onChange={(e) => setShowEnvelope(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>AM Envelope</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showCarrier}
              onChange={(e) => setShowCarrier(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Carrier c(t)</span>
          </label>
          {inputSource !== 'math' && config.tx.carrierFrequencyHz > 1500 && (
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={zoomRf}
                onChange={(e) => setZoomRf(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Zoom 4 ms RF Window</span>
            </label>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={310}
            data={txTraces}
            layout={{
              title: { text: 'Final Transmitted AM Waveform s_tx(t) vs. Message m(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={310}
            data={
              stage1.method === 'square-law'
                ? [
                    {
                      x: modInternalView.tMs,
                      y: modInternalView.a1,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Modulator Sum v_in = c(t) + m(t)',
                      line: { color: '#64748b', width: 1.4, dash: 'dot' },
                    },
                    {
                      x: modInternalView.tMs,
                      y: modInternalView.a2,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Square-Law Output a1·v_in + a2·v_in² (Pre-BPF)',
                      line: { color: '#7c3aed', width: 1.7 },
                    },
                  ]
                : [
                    {
                      x: modInternalView.tMs,
                      y: modInternalView.a3,
                      type: 'scatter',
                      mode: 'lines',
                      name: `Switching Wave s_sw(t) (D=${(config.tx.switchingDutyCycle * 100).toFixed(0)}%)`,
                      line: { color: '#ea580c', width: 1.3, shape: 'hv' },
                    },
                    {
                      x: modInternalView.tMs,
                      y: modInternalView.a2,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Switched Product [c(t)+m(t)]·s_sw(t) (Pre-BPF)',
                      line: { color: '#7c3aed', width: 1.6 },
                    },
                  ]
            }
            layout={{
              title: {
                text:
                  stage1.method === 'square-law'
                    ? 'Square-Law Nonlinear Node (Before RF Bandpass Filter)'
                    : 'Switching Wave s_sw(t) & Switched Product (Before RF BPF)',
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <span className="text-xs font-semibold text-slate-800">
            Transmitter Spectrum (Shaded Green = RF BPF Passband)
          </span>
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => setSpecScale('linear')}
              className={`rounded px-2.5 py-0.5 text-xs font-medium ${
                specScale === 'linear' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Linear (V)
            </button>
            <button
              type="button"
              onClick={() => setSpecScale('db')}
              className={`rounded px-2.5 py-0.5 text-xs font-medium ${
                specScale === 'db' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Log (dBV)
            </button>
          </div>
        </div>
        <PlotlyChart height={310} data={txSpectrumData} layout={txSpectrumLayout} />
      </div>

      {/* Expandable Block-Level Inspection for Stage 1 */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
          <Layers className="h-3.5 w-3.5 text-blue-600" />
          <span>Expandable Stage 1 Block-Level Inspection (Click to Expand In/Out Waveforms &amp; Spectra)</span>
        </div>

        <ExpandableDspBlock
          stepLabel="TX-1"
          title="Carrier Summing Node"
          subtitle="Combines baseband message with high-frequency cosine carrier c(t) = Ac·cos(2πfc·t)"
          equation="v_in(t) = Ac·cos(2πfc·t) + m_drive(t)"
          parameterChips={[
            { label: 'Ac', value: `${config.tx.carrierAmplitude.toFixed(2)} V` },
            { label: 'fc', value: `${config.tx.carrierFrequencyHz} Hz` },
          ]}
          tSec={stage1.tInternal}
          inputWave={stage1.message}
          outputWave={stage1.modulatorInput}
          inputLabel="Message m(t)"
          outputLabel="Sum Node v_in(t)"
          inputSpectrum={stage1.spectra.message}
          outputSpectrum={stage1.spectra.modulatorInput}
          spectrumMaxHz={specMaxHz}
          inputStats={stage1.stats.message}
          outputStats={stage1.stats.modulatorInput}
          inputColor={SIGNAL_COLORS.originalMessage}
          outputColor={SIGNAL_COLORS.secondaryAccent}
        />

        <ExpandableDspBlock
          stepLabel="TX-2"
          title={
            stage1.method === 'square-law'
              ? 'Square-Law Nonlinearity'
              : 'Periodic Electronic Switch'
          }
          subtitle={
            stage1.method === 'square-law'
              ? 'Generates AM cross-term 2·a2·Ac·m(t)cos(2πfc·t) plus baseband and 2fc distortion'
              : 'Chops input sum with unipolar switching train s_sw(t) at frequency f_sw and duty D'
          }
          equation={
            stage1.method === 'square-law'
              ? `v_nl = ${config.tx.squareLawA1.toFixed(2)}·v_in + ${config.tx.squareLawA2.toFixed(2)}·v_in²`
              : `v_sw = v_in · s_sw(t), D=${(config.tx.switchingDutyCycle * 100).toFixed(0)}%`
          }
          parameterChips={
            stage1.method === 'square-law'
              ? [
                  { label: 'a1', value: config.tx.squareLawA1.toFixed(2) },
                  { label: 'a2', value: config.tx.squareLawA2.toFixed(2) },
                ]
              : [
                  { label: 'f_sw', value: `${config.tx.switchingFreqHz} Hz` },
                  { label: 'Duty D', value: `${(config.tx.switchingDutyCycle * 100).toFixed(0)}%` },
                ]
          }
          tSec={stage1.tInternal}
          inputWave={stage1.modulatorInput}
          outputWave={stage1.preFilterOutput}
          inputLabel="Sum Node v_in(t)"
          outputLabel="Pre-BPF Output"
          inputSpectrum={stage1.spectra.modulatorInput}
          outputSpectrum={stage1.spectra.preFilterOutput}
          spectrumMaxHz={specMaxHz}
          inputStats={stage1.stats.modulatorInput}
          outputStats={stage1.stats.preFilter}
          inputColor={SIGNAL_COLORS.secondaryAccent}
          outputColor="#7c3aed"
        />

        <ExpandableDspBlock
          stepLabel="TX-3"
          title="RF Bandpass Filter (Final Transmitter Output)"
          subtitle="Extracts AM carrier & sidebands [fc ± W] while rejecting DC, baseband m(t), and 2fc/3fc harmonics"
          equation={`BPF @ fc=${config.tx.carrierFrequencyHz} Hz, Passband [${stage1.rfBpfLowHz.toFixed(0)}, ${stage1.rfBpfHighHz.toFixed(0)}] Hz`}
          parameterChips={[
            { label: 'RF BW', value: `${(stage1.rfBpfHighHz - stage1.rfBpfLowHz).toFixed(0)} Hz` },
            { label: 'μ_eff', value: stage1.effectiveModIndex.toFixed(3) },
          ]}
          tSec={stage1.tInternal}
          inputWave={stage1.preFilterOutput}
          outputWave={stage1.transmitted}
          inputLabel="Pre-BPF Output"
          outputLabel="Final AM s_tx(t)"
          inputSpectrum={stage1.spectra.preFilterOutput}
          outputSpectrum={stage1.spectra.transmitted}
          spectrumMaxHz={specMaxHz}
          inputStats={stage1.stats.preFilter}
          outputStats={stage1.stats.transmitted}
          inputColor="#7c3aed"
          outputColor={SIGNAL_COLORS.transmittedSignal}
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 2 PANEL: PARALLEL SAMPLING & ALIASING (Independent Branch from TX)
// =========================================================================

export function AmSamplingStagePanel({
  config,
  stage1,
  stage2,
  onToggleEnabled,
}: {
  config: AmEndToEndConfig;
  stage1: AmTransmitterStageResult;
  stage2: AmSamplingStageResult;
  onToggleEnabled?: () => void;
}) {
  const contView = useMemo(
    () =>
      decimateTwoArrays(
        stage1.tInternal,
        stage1.transmitted,
        stage2.reconstructedPreview,
        stage2.reconstructionError,
        1400
      ),
    [stage1.tInternal, stage1.transmitted, stage2.reconstructedPreview, stage2.reconstructionError]
  );

  // Build stem lines + markers for discrete samples s[n]
  const stemData = useMemo<Data[]>(() => {
    const N = stage2.tSamples.length;
    const stride = N > 380 ? Math.ceil(N / 380) : 1;
    const stemX: (number | null)[] = [];
    const stemY: (number | null)[] = [];
    const ptX: number[] = [];
    const ptY: number[] = [];
    const customText: string[] = [];

    for (let i = 0; i < N; i += stride) {
      const tMs = stage2.tSamples[i] * 1000;
      const y = stage2.sampledValues[i];
      const nIdx = stage2.sampleIndices[i];
      stemX.push(tMs, tMs, null);
      stemY.push(0, y, null);
      ptX.push(tMs);
      ptY.push(y);
      customText.push(
        `n = ${nIdx}<br>t = ${tMs.toFixed(3)} ms<br>s[n] = ${y.toFixed(4)} V<br>Ts = ${(stage2.tsSec * 1000).toFixed(3)} ms · fs = ${stage2.fsUserHz.toFixed(0)} Hz`
      );
    }

    return [
      {
        x: stemX,
        y: stemY,
        type: 'scatter',
        mode: 'lines',
        name: 'Sample Stems',
        line: { color: '#7c3aed', width: 1.2 },
        hoverinfo: 'skip',
      },
      {
        x: ptX,
        y: ptY,
        type: 'scatter',
        mode: 'markers',
        name: `Discrete s[n] (${stage2.sampledValues.length} samples)`,
        marker: { color: '#7c3aed', size: 6 },
        text: customText,
        hoverinfo: 'text',
      },
    ];
  }, [stage2]);

  const specMaxHz = Math.min(
    stage1.fsInternal * 0.49,
    Math.max(stage2.fMaxSignalHz * 2.2, stage2.fsUserHz * 1.35, 1000)
  );

  const specData = useMemo<Data[]>(() => {
    const sIn = sliceSpectrumRange(
      stage2.spectra.inputTx.freqsSingle,
      stage2.spectra.inputTx.ampSingle,
      specMaxHz
    );
    const sRec = sliceSpectrumRange(
      stage2.spectra.reconstructed.freqsSingle,
      stage2.spectra.reconstructed.ampSingle,
      specMaxHz
    );
    const sSamp = sliceSpectrumRange(
      stage2.spectra.sampledDiscrete.freqsSingle,
      stage2.spectra.sampledDiscrete.ampSingle,
      specMaxHz
    );

    return [
      {
        x: sIn.f,
        y: sIn.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Stage 1 TX Spectrum |S_tx(f)|',
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.7 },
      },
      {
        x: sSamp.f,
        y: sSamp.y,
        type: 'scatter',
        mode: 'lines',
        name: `Sampled Spectrum [0..fs/2=${stage2.nyquistFreqHz.toFixed(0)} Hz]`,
        line: { color: '#dc2626', width: 1.9 },
      },
      {
        x: sRec.f,
        y: sRec.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Reconstructed Branch Spectrum (Analysis Only)',
        line: { color: '#059669', width: 1.5, dash: 'dash' },
      },
    ];
  }, [stage2, specMaxHz]);

  const statusTone =
    stage2.status === 'stopped'
      ? 'border-slate-300 bg-slate-100 text-slate-900'
      : stage2.status === 'adequate'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
        : stage2.status === 'critical'
          ? 'border-amber-200 bg-amber-50 text-amber-950'
          : 'border-rose-200 bg-rose-50 text-rose-950';

  return (
    <div className="space-y-4">
      <div className={`rounded-lg border p-4 space-y-3 ${statusTone}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {stage2.status === 'stopped' ? (
              <Info className="h-4 w-4 text-slate-600" />
            ) : stage2.status === 'adequate' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700" />
            ) : stage2.status === 'critical' ? (
              <Info className="h-4 w-4 text-amber-700" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-700" />
            )}
            <h2 className="text-sm font-semibold">
              Parallel Sampling Branch —{' '}
              {stage2.status === 'stopped'
                ? 'Stopped (Main Link Continues Uninterrupted)'
                : stage2.status === 'adequate'
                  ? 'Adequate Oversampling (fs > 2·fmax)'
                  : stage2.status === 'critical'
                    ? 'Critical Nyquist Boundary (fs ≈ 2·fmax)'
                    : 'Aliasing Detected (fs < 2·fmax)'}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-white/80 px-2.5 py-0.5 font-mono text-[11px] font-semibold">
              {stage2.enabled
                ? `${stage2.samplingMode === 'sample-and-hold' ? 'Sample & Hold' : 'Instantaneous'} · ${stage2.reconstructionMethod.toUpperCase()} Preview`
                : 'Parallel Analysis Paused'}
            </span>
            {onToggleEnabled && (
              <button
                type="button"
                onClick={onToggleEnabled}
                className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                  stage2.enabled
                    ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                {stage2.enabled ? 'Stop Sampling' : 'Start Sampling'}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7 font-mono text-[11px] tabular-nums">
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">fmax = fc + W</div>
            <div className="font-bold">{stage2.fMaxSignalHz.toFixed(0)} Hz</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Nyquist Rate 2·fmax</div>
            <div className="font-bold">{stage2.nyquistRateHz.toFixed(0)} Hz</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">User Sampling fs</div>
            <div className="font-bold">{stage2.fsUserHz.toFixed(0)} Hz</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Period Ts = 1/fs</div>
            <div className="font-bold">{(stage2.tsSec * 1000).toFixed(3)} ms</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Nyquist Freq fN</div>
            <div className="font-bold">{stage2.nyquistFreqHz.toFixed(0)} Hz</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Sampling Ratio</div>
            <div className="font-bold">{stage2.samplingRatio.toFixed(2)}×</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Folded Carrier / RMSE</div>
            <div className="font-bold">
              {stage2.enabled
                ? `${stage2.aliasCarrierHz.toFixed(0)} Hz · ${stage2.reconstructionRmseV.toFixed(3)} V`
                : 'Stopped'}
            </div>
          </div>
        </div>

        <p className="text-xs leading-relaxed opacity-90">{stage2.explanation}</p>
      </div>

      {/* 4 Synchronized Visualizations */}
      {!stage2.enabled ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center space-y-3">
          <div className="text-sm font-semibold text-slate-800">
            Sampling Experiment Stopped
          </div>
          <p className="mx-auto max-w-lg text-xs text-slate-600 leading-relaxed">
            Sampling is paused on this parallel experimental branch. The Communication Channel and Receiver continue running directly on the Stage 1 AM Transmitter output s_tx(t) without interruption.
          </p>
          {onToggleEnabled && (
            <button
              type="button"
              onClick={onToggleEnabled}
              className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Resume Sampling Experiment
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <PlotlyChart
              height={265}
              data={[
                {
                  x: contView.tMs,
                  y: contView.a1,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Stage 1 Transmitted AM s_tx(t)',
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.7 },
                },
              ]}
              layout={{
                title: { text: '1. Transmitted AM Input s_tx(t) (Continuous-Time)' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Amplitude (V)' } },
              }}
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <PlotlyChart
              height={265}
              data={stemData}
              layout={{
                title: {
                  text: `2. Sampled AM Sequence s[n] (fs=${stage2.fsUserHz.toFixed(0)} Hz, Ts=${(stage2.tsSec * 1000).toFixed(2)} ms, φ=${config.sampling.samplingPhaseDeg}°)`,
                },
                xaxis: { title: { text: 'Time t = n·Ts + Δt (ms)' } },
                yaxis: { title: { text: 'Sample Amplitude s[n] (V)' } },
              }}
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <PlotlyChart
              height={265}
              data={[
                {
                  x: contView.tMs,
                  y: contView.a2,
                  type: 'scatter',
                  mode: 'lines',
                  name: `Reconstructed (${stage2.reconstructionMethod.toUpperCase()}) Preview`,
                  line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8 },
                },
                {
                  x: contView.tMs,
                  y: contView.a1,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Original TX Reference s_tx(t)',
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.2, dash: 'dot' },
                },
                {
                  x: contView.tMs,
                  y: contView.a3,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Sampling Error e(t)',
                  line: { color: SIGNAL_COLORS.noise, width: 1.1 },
                },
              ]}
              layout={{
                title: {
                  text: `3. Parallel Sampling Reconstruction Preview (ρ=${stage2.reconstructionCorrelation.toFixed(4)})`,
                },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Amplitude (V)' } },
              }}
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <PlotlyChart
              height={265}
              data={specData}
              layout={{
                title: {
                  text: `4. Spectral Folding & Nyquist Check (fN = fs/2 = ${stage2.nyquistFreqHz.toFixed(0)} Hz)`,
                },
                xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxHz] },
                yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
                shapes: [
                  {
                    type: 'line',
                    x0: stage2.nyquistFreqHz,
                    x1: stage2.nyquistFreqHz,
                    y0: 0,
                    y1: 1,
                    yref: 'paper',
                    line: { color: '#dc2626', width: 2, dash: 'dash' },
                  },
                  {
                    type: 'line',
                    x0: stage2.fsUserHz,
                    x1: stage2.fsUserHz,
                    y0: 0,
                    y1: 1,
                    yref: 'paper',
                    line: { color: '#7c3aed', width: 1.5, dash: 'dot' },
                  },
                ],
              }}
            />
          </div>
        </div>
      )}

      {/* Expandable Blocks */}
      {stage2.enabled && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
            <Layers className="h-3.5 w-3.5 text-blue-600" />
            <span>Expandable Parallel Sampling Block Inspection</span>
          </div>
          <ExpandableDspBlock
            stepLabel="SAMP-1"
            title="Uniform Periodic Sampler"
            subtitle="Extracts discrete samples s[n] = s_tx(n·Ts + t_φ) from Stage 1 TX AM output"
            equation={`s[n] = s_tx(n/${stage2.fsUserHz.toFixed(0)} + ${(stage2.samplingPhaseDeg / 360).toFixed(2)}·Ts)`}
            parameterChips={[
              { label: 'fs', value: `${stage2.fsUserHz.toFixed(0)} Hz` },
              { label: 'Mode', value: stage2.samplingMode },
              { label: 'Samples', value: `${stage2.sampledValues.length}` },
            ]}
            tSec={stage1.tInternal}
            inputWave={stage1.transmitted}
            outputWave={stage2.sampleAndHoldWave}
            inputLabel="TX Continuous s_tx(t)"
            outputLabel="Held Samples s[n]"
            inputSpectrum={stage2.spectra.inputTx}
            outputSpectrum={stage2.spectra.sampledDiscrete}
            spectrumMaxHz={specMaxHz}
            inputStats={stage2.stats.input}
            outputStats={stage2.stats.sampled}
          />
          <ExpandableDspBlock
            stepLabel="SAMP-2"
            title="Signal Reconstruction Preview (Analysis Branch Only)"
            subtitle="Reconstructs sampled AM waveform for Nyquist/aliasing study without modifying the Channel input"
            equation={`Method = ${stage2.reconstructionMethod.toUpperCase()} | RMSE = ${stage2.reconstructionRmseV.toFixed(4)} V`}
            parameterChips={[
              { label: 'Method', value: stage2.reconstructionMethod.toUpperCase() },
              { label: 'ρ', value: stage2.reconstructionCorrelation.toFixed(4) },
            ]}
            tSec={stage1.tInternal}
            inputWave={stage2.sampleAndHoldWave}
            outputWave={stage2.reconstructedPreview}
            inputLabel="Sampled Train"
            outputLabel="Reconstructed Preview"
            inputSpectrum={stage2.spectra.sampledDiscrete}
            outputSpectrum={stage2.spectra.reconstructed}
            spectrumMaxHz={specMaxHz}
            inputStats={stage2.stats.sampled}
            outputStats={stage2.stats.reconstructed}
          />
        </div>
      )}
    </div>
  );
}

// =========================================================================
// STAGE 3 PANEL: COMMUNICATION CHANNEL (Direct TX Output -> Channel Steps)
// =========================================================================

export function AmChannelStagePanel({
  config,
  stage3,
  inputSource,
}: {
  config: AmEndToEndConfig;
  stage3: AmChannelStageResult;
  inputSource: 'math' | 'audio' | 'video';
}) {
  const ch = stage3.rawChannel;
  const fc = config.tx.carrierFrequencyHz;
  const specSpanMax = Math.min(
    stage3.fsInternal * 0.49,
    Math.max(fc * 2.2, config.channel.narrowbandFreqHz + 400, 1200)
  );

  return (
    <div className="space-y-4">
      <ChannelAnalysisPanel
        title="Communication Channel (Direct Stage 1 TX Input s_tx(t) → Stage 4 Receiver)"
        channelMode={stage3.mode}
        t={stage3.tInternal}
        transmitted={stage3.inputSignal}
        received={ch.received}
        noise={ch.noise}
        thermalNoise={ch.thermalNoise}
        awgnNoise={ch.awgnNoise}
        impulseNoise={ch.impulseNoise}
        narrowbandNoise={ch.narrowbandInterference}
        channelFreqsHz={ch.responseFreqsHz}
        channelResponseMag={ch.responseMag}
        spectrumTx={stage3.spectra.input}
        spectrumRx={stage3.spectra.finalOutput}
        minSpectrumFreqHz={Math.max(0, fc - (inputSource === 'audio' ? 5000 : 400))}
        maxSpectrumFreqHz={Math.min(
          stage3.fsInternal * 0.49,
          fc + (inputSource === 'audio' ? 5000 : 400)
        )}
        txPowerW={ch.transmittedPowerW}
        rxPowerW={stage3.stats.finalOutput.meanPowerW}
        noisePowerW={ch.noisePowerW}
        measuredSnrDb={ch.measuredSnrDb}
        inputSnrDb={ch.inputSnrDb}
        outputSnrDb={ch.outputSnrDb}
        thermalTheoreticalPowerW={ch.thermalTheoreticalPowerW}
        thermalNoisePowerDbm={ch.thermalNoisePowerDbm}
        thermalNoisePowerW={ch.thermalNoisePowerW}
        awgnPowerW={ch.awgnPowerW}
        impulsePowerW={ch.impulsePowerW}
        interferencePowerW={ch.interferencePowerW}
        effectiveBandwidthHz={ch.effectiveBandwidthHz}
        effectiveGain={ch.effectiveGain}
        phaseDistortionDeg={ch.phaseDistortionDeg}
        hasFreqSelective={
          stage3.mode === 'impaired' && Boolean(config.channel.freqSelectiveEnabled)
        }
      />

      {/* Cumulative Sequential Impairment Breakdown */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
          <Layers className="h-3.5 w-3.5 text-blue-600" />
          <span>Sequential Channel Step Breakdown (Waveform &amp; Spectrum After Each Active Step)</span>
        </div>

        <ExpandableDspBlock
          stepLabel="CH-A"
          title="Step A: Path Gain / Attenuation"
          subtitle="Applies multiplicative channel propagation gain g directly to Stage 1 TX output s_tx(t)"
          equation={`y_gain(t) = ${ch.effectiveGain.toFixed(2)} · s_tx(t)`}
          parameterChips={[{ label: 'g', value: `${ch.effectiveGain.toFixed(2)}×` }]}
          tSec={stage3.tInternal}
          inputWave={stage3.inputSignal}
          outputWave={ch.afterGainSignal}
          inputLabel="Channel Input"
          outputLabel="After Gain"
          inputSpectrum={stage3.spectra.input}
          outputSpectrum={stage3.spectra.afterGain}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.input}
          outputStats={stage3.stats.afterGain}
          defaultExpanded
        />

        <ExpandableDspBlock
          stepLabel="CH-B"
          title="Step B: Channel Bandwidth Limit"
          subtitle="Passband spectral shaping centered at fc (bypasses cleanly in Ideal mode)"
          equation={
            Number.isFinite(ch.effectiveBandwidthHz)
              ? `Passband |f - fc| ≤ ${(ch.effectiveBandwidthHz * 0.5).toFixed(0)} Hz`
              : 'Unlimited Bandwidth (Bypassed)'
          }
          parameterChips={[
            {
              label: 'BW',
              value: Number.isFinite(ch.effectiveBandwidthHz)
                ? `${ch.effectiveBandwidthHz.toFixed(0)} Hz`
                : 'Unlimited',
            },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterGainSignal}
          outputWave={ch.afterBandwidthSignal}
          inputLabel="After Gain"
          outputLabel="After BW Filter"
          inputSpectrum={stage3.spectra.afterGain}
          outputSpectrum={stage3.spectra.afterBandwidth}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterGain}
          outputStats={stage3.stats.afterBandwidth}
        />

        <ExpandableDspBlock
          stepLabel="CH-C"
          title="Step C: Phase Distortion & Frequency-Selective Response"
          subtitle="Applies carrier phase rotation φ_ch plus optional multipath spectral tilt and notch"
          equation={`Δφ_ch = ${ch.phaseDistortionDeg.toFixed(1)}°`}
          parameterChips={[
            { label: 'Phase', value: `${ch.phaseDistortionDeg.toFixed(0)}°` },
            {
              label: 'Freq-Sel',
              value: config.channel.freqSelectiveEnabled ? 'Active' : 'Off',
            },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterBandwidthSignal}
          outputWave={ch.afterPhaseSignal}
          inputLabel="After BW"
          outputLabel="After Phase/Fading"
          inputSpectrum={stage3.spectra.afterBandwidth}
          outputSpectrum={stage3.spectra.afterPhase}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterBandwidth}
          outputStats={stage3.stats.afterPhase}
        />

        <ExpandableDspBlock
          stepLabel="CH-D"
          title="Step D: Additive White Gaussian Noise (AWGN)"
          subtitle="Adds calibrated broadband Gaussian noise per SNR(dB) or explicit noise power P_awgn"
          equation={`P_awgn = ${ch.awgnPowerW.toExponential(3)} W`}
          parameterChips={[
            { label: 'AWGN', value: `${ch.awgnPowerW.toFixed(4)} W` },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterPhaseSignal}
          outputWave={ch.afterAwgnSignal}
          inputLabel="Clean Impaired"
          outputLabel="+ AWGN"
          inputSpectrum={stage3.spectra.afterPhase}
          outputSpectrum={stage3.spectra.afterAwgn}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterPhase}
          outputStats={stage3.stats.afterAwgn}
        />

        <ExpandableDspBlock
          stepLabel="CH-E"
          title="Step E: Physical Thermal Noise (N = k·T·B)"
          subtitle="Boltzmann thermal noise scaled by temperature T (K), noise bandwidth B (Hz), and preamp gain"
          equation={`N_theo = kTB = ${ch.thermalTheoreticalPowerW.toExponential(2)} W | Scaled = ${ch.thermalNoisePowerW.toFixed(4)} W`}
          parameterChips={[
            { label: 'T', value: `${config.channel.temperatureK ?? 290} K` },
            { label: 'kTB Power', value: `${ch.thermalNoisePowerW.toFixed(4)} W` },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterAwgnSignal}
          outputWave={ch.afterThermalSignal}
          inputLabel="+ AWGN"
          outputLabel="+ Thermal"
          inputSpectrum={stage3.spectra.afterAwgn}
          outputSpectrum={stage3.spectra.afterThermal}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterAwgn}
          outputStats={stage3.stats.afterThermal}
        />

        <ExpandableDspBlock
          stepLabel="CH-F"
          title="Step F: Impulse Noise Bursts"
          subtitle="Poisson random switching spikes with configurable amplitude, arrival rate, and burst width"
          equation={`P_impulse = ${ch.impulsePowerW.toFixed(4)} W`}
          parameterChips={[
            { label: 'Imp Power', value: `${ch.impulsePowerW.toFixed(4)} W` },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterThermalSignal}
          outputWave={ch.afterImpulseSignal}
          inputLabel="+ Thermal"
          outputLabel="+ Impulse"
          inputSpectrum={stage3.spectra.afterThermal}
          outputSpectrum={stage3.spectra.afterImpulse}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterThermal}
          outputStats={stage3.stats.afterImpulse}
        />

        <ExpandableDspBlock
          stepLabel="CH-G"
          title="Step G: Narrowband Sinusoidal Interference (Final Channel Output)"
          subtitle="Adds co-channel or adjacent sinusoidal tone A_int·cos(2π f_int t + φ_int) exiting to Receiver"
          equation={`P_nb = ${ch.interferencePowerW.toFixed(4)} W | f_int=${config.channel.narrowbandFreqHz ?? fc} Hz, φ=${config.channel.narrowbandPhaseDeg ?? 0}°`}
          parameterChips={[
            { label: 'NB Power', value: `${ch.interferencePowerW.toFixed(4)} W` },
            { label: 'Output SNR', value: Number.isFinite(ch.outputSnrDb) ? `${ch.outputSnrDb.toFixed(2)} dB` : '∞' },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterImpulseSignal}
          outputWave={ch.received}
          inputLabel="+ Impulse"
          outputLabel="Final RX Input"
          inputSpectrum={stage3.spectra.afterImpulse}
          outputSpectrum={stage3.spectra.finalOutput}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterImpulse}
          outputStats={stage3.stats.finalOutput}
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 4A PANEL: PHYSICAL ENVELOPE DETECTOR (R, C, V_gamma)
// =========================================================================

export function AmEnvelopeReceiverPanel({
  stage1,
  envResult,
  inputSource,
  audioData,
  origAudioUrl,
  recAudioUrl,
  fullAudioResult,
  fullAudioProgress,
  fullAudioError,
  videoFrames,
  selectedFrameIdx,
  onFrameIdxChange,
  extractionMode,
  scanPosition,
  roiX,
  roiY,
  roiRadius,
  videoComponent,
  fullVideoResult,
  fullVideoProgress,
  fullVideoError,
  videoRecAudioUrl,
}: {
  stage1: AmTransmitterStageResult;
  envResult: AmEnvelopeReceiverStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recAudioUrl: string | null;
  fullAudioResult: FullAudioSuperhetResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  videoFrames: ExtractedVideoFrameData[];
  selectedFrameIdx: number;
  onFrameIdxChange: (idx: number) => void;
  extractionMode: VideoExtractionMode;
  scanPosition: number;
  roiX: number;
  roiY: number;
  roiRadius: number;
  videoComponent: VideoComponentChoice;
  fullVideoResult: FullVideoSuperhetResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  videoRecAudioUrl: string | null;
}) {
  const waveA = useMemo(
    () =>
      decimateTwoArrays(
        envResult.tInternal,
        envResult.conditionedInput,
        envResult.rectified,
        envResult.envelopeCapOut,
        1300
      ),
    [envResult]
  );

  const waveB = useMemo(
    () =>
      decimateTwoArrays(
        envResult.tInternal,
        stage1.message,
        envResult.recoveredMessage,
        undefined,
        1300
      ),
    [envResult.tInternal, envResult.recoveredMessage, stage1.message]
  );

  const specMaxRf = Math.min(envResult.fsInternal * 0.48, Math.max(stage1.rfBpfHighHz * 1.8, 1200));
  const specMaxBb = Math.min(envResult.fsInternal * 0.48, Math.max(envResult.lpfCutoffHz * 3.5, 250));

  const condTone =
    envResult.rcCondition === 'optimal'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
      : envResult.rcCondition === 'carrier-ripple'
        ? 'border-amber-200 bg-amber-50 text-amber-950'
        : 'border-rose-200 bg-rose-50 text-rose-950';

  return (
    <div className="space-y-4">
      {inputSource === 'audio' && (
        <FullAudioPlayersCard
          audioData={audioData}
          origUrl={origAudioUrl}
          recUrl={recAudioUrl}
          fullResult={fullAudioResult}
          progress={fullAudioProgress}
          error={fullAudioError}
        />
      )}

      {inputSource === 'video' && videoFrames.length > 0 && (
        <SynchronizedVideoComparisonPlayer
          frames={videoFrames}
          fullResult={fullVideoResult}
          progress={fullVideoProgress}
          error={fullVideoError}
          selectedFrameIdx={selectedFrameIdx}
          onFrameIdxChange={onFrameIdxChange}
          extractionMode={extractionMode}
          scanPosition={scanPosition}
          roiX={roiX}
          roiY={roiY}
          roiRadius={roiRadius}
          videoComponent={videoComponent}
          recAudioUrl={videoRecAudioUrl}
        />
      )}

      <div className={`rounded-lg border p-4 space-y-2.5 ${condTone}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4" />
            <h2 className="text-sm font-semibold">
              Stage 4 — Physical Diode-RC Envelope Detector (Half-Wave Rectifier + R·C + LPF)
            </h2>
          </div>
          <span className="rounded bg-white/85 px-2.5 py-0.5 font-mono text-[11px] font-bold">
            τ = R·C = {envResult.tauMs.toFixed(2)} ms · Vγ = {envResult.diodeThresholdV.toFixed(2)} V
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 font-mono text-[11px] tabular-nums">
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Resistance R</div>
            <div className="font-bold">{envResult.rOhms.toLocaleString()} Ω</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Capacitance C</div>
            <div className="font-bold">{envResult.cMicroFarads.toFixed(3)} µF</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Time Constant τ = R·C</div>
            <div className="font-bold">{envResult.tauMs.toFixed(3)} ms</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Diode Threshold Vγ</div>
            <div className="font-bold">{envResult.diodeThresholdV.toFixed(2)} V</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Ideal τ Window</div>
            <div className="font-bold">
              {envResult.idealTauRangeMs[0].toFixed(2)}–{envResult.idealTauRangeMs[1].toFixed(2)} ms
            </div>
          </div>
        </div>

        <p className="text-xs leading-relaxed opacity-90">{envResult.rcDiagnosticText}</p>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={275}
            data={[
              {
                x: waveA.tMs,
                y: waveA.a1,
                type: 'scatter',
                mode: 'lines',
                name: 'Received AM Input (AGC Conditioned)',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.2 },
              },
              {
                x: waveA.tMs,
                y: waveA.a2,
                type: 'scatter',
                mode: 'lines',
                name: `Rectified max(0, v - ${envResult.diodeThresholdV.toFixed(2)}V)`,
                line: { color: '#7c3aed', width: 1.4 },
              },
              {
                x: waveA.tMs,
                y: waveA.a3,
                type: 'scatter',
                mode: 'lines',
                name: `RC Envelope (τ=${envResult.tauMs.toFixed(2)} ms)`,
                line: { color: '#dc2626', width: 2 },
              },
            ]}
            layout={{
              title: { text: 'Rectification & Capacitor Discharge Tracking' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
              shapes: [
                {
                  type: 'line',
                  x0: waveA.tMs[0] ?? 0,
                  x1: waveA.tMs[waveA.tMs.length - 1] ?? 1,
                  y0: envResult.diodeThresholdV,
                  y1: envResult.diodeThresholdV,
                  line: { color: '#ea580c', width: 1.2, dash: 'dot' },
                },
              ],
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={275}
            data={[
              {
                x: waveB.tMs,
                y: waveB.a1,
                type: 'scatter',
                mode: 'lines',
                name: 'Original Message m(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 2 },
              },
              {
                x: waveB.tMs,
                y: waveB.a2,
                type: 'scatter',
                mode: 'lines',
                name: `Filtered Recovered m̂(t) (LPF ${envResult.lpfCutoffHz} Hz)`,
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Original Message vs. Envelope Detector Final Output' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
      </div>

      {/* Expandable Envelope Detector Blocks */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
          <Layers className="h-3.5 w-3.5 text-blue-600" />
          <span>Expandable Envelope Detector Block-Level Inspection</span>
        </div>

        <ExpandableDspBlock
          stepLabel="ENV-1"
          title="Diode Half-Wave Rectifier"
          subtitle="Conducts only when carrier input exceeds diode forward voltage drop Vγ"
          equation={`v_rect(t) = max(0, v_in(t) − ${envResult.diodeThresholdV.toFixed(2)} V)`}
          parameterChips={[{ label: 'Vγ', value: `${envResult.diodeThresholdV.toFixed(2)} V` }]}
          tSec={envResult.tInternal}
          inputWave={envResult.conditionedInput}
          outputWave={envResult.rectified}
          inputLabel="RX RF Input"
          outputLabel="Rectified v_rect(t)"
          inputSpectrum={envResult.spectra.input}
          outputSpectrum={envResult.spectra.rectified}
          spectrumMaxHz={specMaxRf}
          inputStats={envResult.stats.input}
          outputStats={envResult.stats.rectified}
        />

        <ExpandableDspBlock
          stepLabel="ENV-2"
          title="RC Capacitor Envelope Filter"
          subtitle="Tracks positive peaks with exponential decay τ = R·C between RF carrier cycles"
          equation={`τ = ${envResult.rOhms} Ω × ${envResult.cMicroFarads} µF = ${envResult.tauMs.toFixed(3)} ms`}
          parameterChips={[
            { label: 'R', value: `${envResult.rOhms} Ω` },
            { label: 'C', value: `${envResult.cMicroFarads} µF` },
            { label: 'τ', value: `${envResult.tauMs.toFixed(2)} ms` },
          ]}
          tSec={envResult.tInternal}
          inputWave={envResult.rectified}
          outputWave={envResult.envelopeCapOut}
          inputLabel="Rectified"
          outputLabel="RC Envelope"
          inputSpectrum={envResult.spectra.rectified}
          outputSpectrum={envResult.spectra.envelopeCap}
          spectrumMaxHz={specMaxRf}
          inputStats={envResult.stats.rectified}
          outputStats={envResult.stats.envelopeCap}
        />

        <ExpandableDspBlock
          stepLabel="ENV-3"
          title="Baseband LPF & DC Restoration"
          subtitle="Strips carrier ripple and DC offset to recover zero-centered baseband message"
          equation={`Butterworth Order ${envResult.lpfOrder}, fc = ${envResult.lpfCutoffHz} Hz`}
          parameterChips={[
            { label: 'Cutoff', value: `${envResult.lpfCutoffHz} Hz` },
            { label: 'Order', value: `${envResult.lpfOrder}-pole` },
          ]}
          tSec={envResult.tInternal}
          inputWave={envResult.envelopeCapOut}
          outputWave={envResult.recoveredMessage}
          inputLabel="RC Envelope"
          outputLabel="Recovered m̂(t)"
          inputSpectrum={envResult.spectra.envelopeCap}
          outputSpectrum={envResult.spectra.recovered}
          spectrumMaxHz={specMaxBb}
          inputStats={envResult.stats.envelopeCap}
          outputStats={envResult.stats.recovered}
        />
      </div>
    </div>
  );
}

// =========================================================================
// END-TO-END AM SIGNAL FLOW OVERVIEW & MULTIMEDIA OUTPUTS
// =========================================================================

export function AmEndToEndComparisonPanel({
  e2e,
  inputSource,
  fullAudioResult,
  fullVideoResult,
  selectedFrameIdx,
}: {
  config: AmEndToEndConfig;
  e2e: AmEndToEndResult;
  inputSource: 'math' | 'audio' | 'video';
  fullAudioResult: FullAudioSuperhetResult | null;
  fullVideoResult: FullVideoSuperhetResult | null;
  selectedFrameIdx: number;
}) {
  const m = e2e.metrics;
  const t = e2e.stage1Tx.tInternal;
  const view = useMemo(
    () =>
      decimateTwoArrays(
        t,
        e2e.stage1Tx.message,
        e2e.recoveredMessage,
        e2e.errorWaveform,
        1300
      ),
    [t, e2e.stage1Tx.message, e2e.recoveredMessage, e2e.errorWaveform]
  );

  const stageOverlay = useMemo(
    () =>
      decimateTwoArrays(
        t,
        e2e.stage1Tx.transmitted,
        e2e.stage3Channel.rawChannel.received,
        undefined,
        1200
      ),
    [t, e2e.stage1Tx.transmitted, e2e.stage3Channel.rawChannel.received]
  );

  return (
    <div className="space-y-5">
      {/* End-to-End Link Summary */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              End-to-End AM Signal Flow ({m.txMethodLabel} → Channel → {m.rxMethodLabel})
            </h2>
            <p className="text-xs text-slate-500">
              Main link: Input m(t) → AM Transmitter s_tx(t) → Communication Channel r(t) → Receiver m̂(t). Parallel Sampling branch ({e2e.stage2Sampling.enabled ? `fs=${e2e.stage2Sampling.fsUserHz} Hz` : 'STOPPED'}) runs independently.
            </p>
          </div>
          <span className="rounded border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-xs text-slate-700 tabular-nums">
            Compute: {m.processingDurationMs.toFixed(1)} ms
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 font-mono text-[11px] tabular-nums">
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Original Message Power</div>
            <div className="text-sm font-bold text-slate-900">
              {m.originalMessagePowerW.toFixed(4)} W
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Transmitted AM Power</div>
            <div className="text-sm font-bold text-blue-700">
              {m.transmittedSignalPowerW.toFixed(4)} W
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Channel RX Power</div>
            <div className="text-sm font-bold text-slate-900">
              {m.receivedChannelPowerW.toFixed(4)} W
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Recovered Message Power</div>
            <div className="text-sm font-bold text-emerald-700">
              {m.recoveredMessagePowerW.toFixed(4)} W
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Link Attenuation</div>
            <div className="text-sm font-bold text-slate-900">
              {m.linkAttenuationDb.toFixed(2)} dB
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Channel In / Out SNR</div>
            <div className="text-xs font-bold text-slate-900">
              {Number.isFinite(m.channelInputSnrDb) ? `${m.channelInputSnrDb.toFixed(1)} dB` : '∞'} /{' '}
              {Number.isFinite(m.channelOutputSnrDb) ? `${m.channelOutputSnrDb.toFixed(1)} dB` : '∞'}
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Recovered SNR</div>
            <div className="text-sm font-bold text-emerald-700">
              {Number.isFinite(m.outputSnrDb) ? `${m.outputSnrDb.toFixed(2)} dB` : '∞'}
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">RMSE</div>
            <div className="text-xs font-bold text-slate-900">
              {m.rmseV.toFixed(4)} V
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Correlation (ρ)</div>
            <div className="text-sm font-bold text-emerald-700">
              {m.correlation.toFixed(4)}
            </div>
          </div>
          <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
            <div className="text-[10px] text-slate-500">Sampling Branch Status</div>
            <div className="text-xs font-bold text-slate-900 uppercase">
              {e2e.stage2Sampling.enabled
                ? `${e2e.stage2Sampling.status} (${e2e.stage2Sampling.samplingRatio.toFixed(2)}×)`
                : 'STOPPED'}
            </div>
          </div>
        </div>
      </div>

      {/* Main Link Signal Progression Overlay */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={280}
            data={[
              {
                x: stageOverlay.tMs,
                y: stageOverlay.a1,
                type: 'scatter',
                mode: 'lines',
                name: '1. AM Transmitter Output s_tx(t)',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.6 },
              },
              {
                x: stageOverlay.tMs,
                y: stageOverlay.a2,
                type: 'scatter',
                mode: 'lines',
                name: '3. Channel Output r(t)',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.4, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'RF Path: Transmitter Output s_tx(t) → Channel Output r(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={280}
            data={[
              {
                x: view.tMs,
                y: view.a1,
                type: 'scatter',
                mode: 'lines',
                name: 'Input Message m(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 2 },
              },
              {
                x: view.tMs,
                y: view.a2,
                type: 'scatter',
                mode: 'lines',
                name: '4. Receiver Output m̂(t)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: `Baseband Recovery: Input m(t) vs. Receiver Output m̂(t) (ρ=${m.correlation.toFixed(4)})` },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
      </div>

      {(inputSource === 'audio' || inputSource === 'video') && (
        <MultimediaPerformanceSection
          fullAudioResult={inputSource === 'audio' ? fullAudioResult : null}
          fullVideoResult={inputSource === 'video' ? fullVideoResult : null}
          selectedFrameIdx={selectedFrameIdx}
        />
      )}
    </div>
  );
}
