import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  GitCompare,
  Layers,
  Lock,
  Radio,
  Unlock,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ChannelAnalysisPanel } from './ChannelAnalysisPanel';
import { ExpandableDspBlock } from './ExpandableDspBlock';
import {
  FullAudioPlayersCard,
  MultimediaPerformanceSection,
  SynchronizedVideoComparisonPlayer,
} from './MultimediaSuperhetPanel';
import { PlotlyChart } from './PlotlyChart';
import type {
  DsbChannelStageResult,
  DsbCoherentReceiverStageResult,
  DsbCostasReceiverStageResult,
  DsbEndToEndConfig,
  DsbReceiverComparisonResult,
  DsbTransmitterStageResult,
} from '../dsp/dsbEndToEnd';
import type {
  FullAudioDsbResult,
  FullVideoDsbResult,
} from '../dsp/dsbMedia';
import type {
  AudioChannelChoice,
  ExtractedVideoFrameData,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from '../dsp/mediaInputs';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';

function decimateMulti(
  t: Float64Array,
  arrays: (Float64Array | undefined)[],
  maxPts = 1200
) {
  const N = t.length;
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
    series: arrays.map((arr) => (arr ? idxs.map((i) => arr[i]) : [])),
  };
}

function sliceSpectrum(
  freqs: ArrayLike<number>,
  vals: ArrayLike<number>,
  fMaxHz: number,
  maxPts = 1000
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
// 1. DSB-SC TRANSMITTER PANEL (BALANCED PRODUCT MODULATOR)
// =========================================================================

export function DsbTransmitterStagePanel({
  config,
  tx,
  inputSource,
  audioChannel,
  extractionMode,
  videoComponent,
}: {
  config: DsbEndToEndConfig;
  tx: DsbTransmitterStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioChannel: AudioChannelChoice;
  extractionMode: VideoExtractionMode;
  videoComponent: VideoComponentChoice;
}) {
  const [showEnvelope, setShowEnvelope] = useState(true);
  const [zoomRf, setZoomRf] = useState(true);
  const [specScale, setSpecScale] = useState<'linear' | 'db'>('linear');

  const fc = config.tx.carrierFrequencyHz;
  const maxPtsFull = tx.t.length;
  const maxPtsRf =
    zoomRf && fc > 1200
      ? Math.min(maxPtsFull, Math.max(120, Math.round(tx.fs * Math.min(tx.durationSec, 8 / fc * 10))))
      : Math.min(maxPtsFull, Math.max(120, Math.round(tx.fs * Math.min(tx.durationSec, 0.04))));

  const msgView = useMemo(
    () =>
      decimateMulti(
        tx.t,
        [tx.rawMessage, tx.messageAfterInputGain, tx.modulatorMessageInput],
        1200
      ),
    [tx]
  );

  const carView = useMemo(() => {
    const tSub = tx.t.subarray(0, maxPtsRf);
    const cSub = tx.carrier.subarray(0, maxPtsRf);
    const cmSub = tx.modulatorCarrierInput.subarray(0, maxPtsRf);
    return decimateMulti(tSub, [cSub, cmSub], 900);
  }, [tx, maxPtsRf]);

  const txView = useMemo(() => {
    const winPts =
      inputSource !== 'math' && zoomRf && fc > 1500
        ? Math.min(tx.t.length, Math.round(tx.fs * 0.004))
        : tx.t.length;
    const tSub = tx.t.subarray(0, winPts);
    const sSub = tx.transmitted.subarray(0, winPts);
    const pSub = tx.productOutput.subarray(0, winPts);
    const mSub = tx.messageAfterInputGain.subarray(0, winPts);
    return decimateMulti(tSub, [sSub, pSub, mSub], 1200);
  }, [tx, inputSource, zoomRf, fc]);

  const envView = useMemo(() => {
    const winPts =
      inputSource !== 'math' && zoomRf && fc > 1500
        ? Math.min(tx.t.length, Math.round(tx.fs * 0.004))
        : tx.t.length;
    const stride = winPts > 900 ? Math.ceil(winPts / 900) : 1;
    const tMs: number[] = [];
    const up: number[] = [];
    const dn: number[] = [];
    const conv = Math.abs(tx.effectiveConversionGainV);
    for (let i = 0; i < winPts; i += stride) {
      tMs.push(tx.t[i] * 1000);
      const val = conv * Math.abs(tx.rawMessage[i]);
      up.push(val);
      dn.push(-val);
    }
    return { tMs, up, dn };
  }, [tx, inputSource, zoomRf, fc]);

  const specMaxHz = Math.min(
    tx.fs * 0.49,
    Math.max(fc + tx.messageBandwidthHz * 3, fc * 2.2, 1000)
  );

  const txSpectrumTraces = useMemo<Data[]>(() => {
    const getVals = (spec: typeof tx.spectra.transmitted) =>
      specScale === 'linear' ? spec.ampSingle : spec.dbSingle;
    const sTx = sliceSpectrum(tx.spectra.transmitted.freqsSingle, getVals(tx.spectra.transmitted), specMaxHz);
    const sProd = sliceSpectrum(tx.spectra.productOutput.freqsSingle, getVals(tx.spectra.productOutput), specMaxHz);
    const sMsg = sliceSpectrum(tx.spectra.messageAfterInputGain.freqsSingle, getVals(tx.spectra.messageAfterInputGain), specMaxHz);
    const sCar = sliceSpectrum(tx.spectra.modulatorCarrierInput.freqsSingle, getVals(tx.spectra.modulatorCarrierInput), specMaxHz);
    return [
      {
        x: sTx.f,
        y: sTx.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Final DSB-SC |S(f)| (Suppressed Carrier)',
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.2 },
        fill: specScale === 'linear' ? 'tozeroy' : undefined,
        fillcolor: SIGNAL_FILLS.transmittedSignal,
      },
      {
        x: sProd.f,
        y: sProd.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Product Out |P(f)|',
        line: { color: '#0ea5e9', width: 1.3, dash: 'dot' },
      },
      {
        x: sMsg.f,
        y: sMsg.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Message Input |M_in(f)|',
        line: { color: SIGNAL_COLORS.originalMessage, width: 1.6 },
      },
      {
        x: sCar.f,
        y: sCar.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Carrier Reference |C_mod(f)| (Before Modulation)',
        line: { color: '#94a3b8', width: 1.2, dash: 'dash' },
      },
    ];
  }, [tx, specScale, specMaxHz]);

  const txSpecLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `DSB-SC Suppressed-Carrier Spectrum — LSB & USB Sidebands Around fc=${fc} Hz (No Carrier Line in S(f))`,
      },
      xaxis: { title: { text: 'Frequency f (Hz)' }, range: [0, specMaxHz] },
      yaxis: {
        title: { text: specScale === 'linear' ? 'Magnitude (V)' : 'Magnitude (dBV)' },
        range: specScale === 'db' ? [-90, 22] : undefined,
      },
      shapes: [
        {
          type: 'line',
          x0: fc,
          x1: fc,
          y0: 0,
          y1: 1,
          yref: 'paper',
          line: { color: '#dc2626', width: 1.5, dash: 'dash' },
        },
      ],
    }),
    [fc, specMaxHz, specScale]
  );

  const txWaveTraces: Data[] = [
    {
      x: txView.tMs,
      y: txView.series[0],
      type: 'scatter',
      mode: 'lines',
      name: 'Transmitted DSB-SC s(t)',
      line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.8 },
    },
    {
      x: txView.tMs,
      y: txView.series[1],
      type: 'scatter',
      mode: 'lines',
      name: 'Product Modulator p(t)',
      line: { color: '#0ea5e9', width: 1.2, dash: 'dot' },
    },
    {
      x: txView.tMs,
      y: txView.series[2],
      type: 'scatter',
      mode: 'lines',
      name: 'Message m_in(t)',
      line: { color: SIGNAL_COLORS.originalMessage, width: 1.6 },
    },
  ];
  if (showEnvelope) {
    txWaveTraces.push(
      {
        x: envView.tMs,
        y: envView.up,
        type: 'scatter',
        mode: 'lines',
        name: '±|k·m(t)| Phase-Reversal Envelope',
        line: { color: '#dc2626', width: 1.5, dash: 'dash' },
      },
      {
        x: envView.tMs,
        y: envView.dn,
        type: 'scatter',
        mode: 'lines',
        showlegend: false,
        name: '-|k·m(t)|',
        line: { color: '#dc2626', width: 1.4, dash: 'dash' },
      }
    );
  }

  return (
    <div className="space-y-4">
      {/* Telemetry Header */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-blue-600" />
              <h2 className="text-sm font-semibold text-slate-900">
                DSB-SC Transmitter — Balanced (Product) Modulator
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] font-mono text-slate-600">{tx.equationSummary}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-800">
              Carrier Suppressed ({tx.carrierSuppressionDb.toFixed(1)} dB)
            </span>
            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700">
              {inputSource === 'audio'
                ? `Audio (${audioChannel})`
                : inputSource === 'video'
                  ? `Video (${extractionMode}/${videoComponent})`
                  : 'Math Signal'}{' '}
              · fs = {tx.fs.toLocaleString()} Hz
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 font-mono text-[11px] tabular-nums">
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-[10px] text-slate-500">Message Peak / Power</div>
            <div className="font-semibold text-slate-900">
              {tx.stats.messageAfterInputGain.peakV.toFixed(2)} V ·{' '}
              {tx.stats.messageAfterInputGain.meanPowerW.toFixed(3)} W
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-[10px] text-slate-500">Carrier Peak (Mod In)</div>
            <div className="font-semibold text-slate-900">
              {tx.stats.modulatorCarrierInput.peakV.toFixed(2)} V
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-[10px] text-slate-500">Final TX Peak / Power</div>
            <div className="font-semibold text-blue-700">
              {tx.stats.transmitted.peakV.toFixed(2)} V · {tx.stats.transmitted.meanPowerW.toFixed(3)} W
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-[10px] text-slate-500">DSB-SC Bandwidth (2W)</div>
            <div className="font-semibold text-slate-900">
              {tx.transmittedBandwidthHz.toFixed(0)} Hz (W={tx.messageBandwidthHz.toFixed(0)})
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-[10px] text-slate-500">LSB / USB / Carrier</div>
            <div className="font-semibold text-slate-900">
              {tx.measuredLsbPeakV.toFixed(2)} / {tx.measuredUsbPeakV.toFixed(2)} /{' '}
              {tx.residualCarrierV.toFixed(3)} V
            </div>
          </div>
        </div>
      </div>

      {/* Waveform Options */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-700">
        <span className="font-semibold text-slate-900">Transmitter Visualization Options</span>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showEnvelope}
              onChange={(e) => setShowEnvelope(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Phase-Reversal Envelope ±|k·m(t)|</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={zoomRf}
              onChange={(e) => setZoomRf(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Zoom Carrier Cycles</span>
          </label>
        </div>
      </div>

      {/* Block 1 & 2 Waveforms */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={270}
            data={[
              {
                x: msgView.tMs,
                y: msgView.series[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Original Message m_raw(t)',
                line: { color: '#94a3b8', width: 1.5, dash: 'dot' },
              },
              {
                x: msgView.tMs,
                y: msgView.series[1],
                type: 'scatter',
                mode: 'lines',
                name: 'After Input Gain m_in(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
              },
              {
                x: msgView.tMs,
                y: msgView.series[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Modulator Message In g_m·m_in(t)',
                line: { color: '#ec4899', width: 1.5, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '1. Message Chain: Original → Input Gain → Modulator Input' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={270}
            data={[
              {
                x: carView.tMs,
                y: carView.series[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Carrier Oscillator c(t)',
                line: { color: '#64748b', width: 1.4, dash: 'dot' },
              },
              {
                x: carView.tMs,
                y: carView.series[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Carrier Input After Gain g_c·c(t)',
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.8 },
              },
            ]}
            layout={{
              title: { text: `2. Carrier Oscillator & Gain-Adjusted Carrier Input (fc=${fc} Hz)` },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>
      </div>

      {/* Block 3 & Spectrum */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={300}
            data={txWaveTraces}
            layout={{
              title: { text: '3. Product Modulator Output p(t) & Final Transmitted DSB-SC s(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-slate-800">
              4. Suppressed-Carrier Frequency Spectrum (Red Line = Suppressed fc)
            </span>
            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setSpecScale('linear')}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  specScale === 'linear' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Linear (V)
              </button>
              <button
                type="button"
                onClick={() => setSpecScale('db')}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  specScale === 'db' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Log (dBV)
              </button>
            </div>
          </div>
          <PlotlyChart height={270} data={txSpectrumTraces} layout={txSpecLayout} />
        </div>
      </div>

      {/* Expandable Block-by-Block Signals (Time + Frequency + Amplitude Stats) */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
          <Layers className="h-3.5 w-3.5 text-blue-600" />
          <span>Expandable Block-Level Signals (Waveform, Spectrum &amp; Amplitude After Every Block)</span>
        </div>

        <ExpandableDspBlock
          stepLabel="TX-1"
          title="Message Input Gain Stage"
          subtitle="Applies user input gain g_in to the original selected message m_raw(t)"
          equation={`m_in(t) = ${config.tx.inputGain.toFixed(2)} · m_raw(t)`}
          parameterChips={[{ label: 'g_in', value: `${config.tx.inputGain.toFixed(2)}×` }]}
          tSec={tx.t}
          inputWave={tx.rawMessage}
          outputWave={tx.messageAfterInputGain}
          inputLabel="Original m_raw(t)"
          outputLabel="Input Gain Out m_in(t)"
          inputSpectrum={tx.spectra.rawMessage}
          outputSpectrum={tx.spectra.messageAfterInputGain}
          spectrumMaxHz={specMaxHz}
          inputStats={tx.stats.rawMessage}
          outputStats={tx.stats.messageAfterInputGain}
          inputColor="#64748b"
          outputColor={SIGNAL_COLORS.originalMessage}
        />

        <ExpandableDspBlock
          stepLabel="TX-2"
          title="Modulator Input Gain Stages (Message & Carrier Legs)"
          subtitle="Independent balanced-modulator drive gains on message leg (g_m) and carrier leg (g_c)"
          equation={`m_mod = ${config.tx.messageInputGain.toFixed(2)}·m_in | c_mod = ${config.tx.carrierInputGain.toFixed(2)}·c`}
          parameterChips={[
            { label: 'g_m', value: `${config.tx.messageInputGain.toFixed(2)}×` },
            { label: 'g_c', value: `${config.tx.carrierInputGain.toFixed(2)}×` },
          ]}
          tSec={tx.t}
          inputWave={tx.carrier}
          outputWave={tx.modulatorCarrierInput}
          inputLabel="Raw Carrier c(t)"
          outputLabel="Gain-Adj Carrier c_mod(t)"
          inputSpectrum={tx.spectra.carrier}
          outputSpectrum={tx.spectra.modulatorCarrierInput}
          spectrumMaxHz={specMaxHz}
          inputStats={tx.stats.carrier}
          outputStats={tx.stats.modulatorCarrierInput}
          inputColor="#94a3b8"
          outputColor={SIGNAL_COLORS.localOscillator}
        />

        <ExpandableDspBlock
          stepLabel="TX-3"
          title="Balanced Product Multiplier Core"
          subtitle="Pure multiplication translates baseband ±f_m to suppressed-carrier sidebands fc ± f_m"
          equation={`p(t) = ${config.tx.productModulatorGain.toFixed(2)} · m_mod(t) · c_mod(t)`}
          parameterChips={[{ label: 'g_prod', value: `${config.tx.productModulatorGain.toFixed(2)} 1/V` }]}
          tSec={tx.t}
          inputWave={tx.modulatorMessageInput}
          outputWave={tx.productOutput}
          inputLabel="Modulator Msg In m_mod(t)"
          outputLabel="Product Out p(t)"
          inputSpectrum={tx.spectra.modulatorMessageInput}
          outputSpectrum={tx.spectra.productOutput}
          spectrumMaxHz={specMaxHz}
          inputStats={tx.stats.modulatorMessageInput}
          outputStats={tx.stats.productOutput}
          inputColor={SIGNAL_COLORS.originalMessage}
          outputColor="#0ea5e9"
        />

        <ExpandableDspBlock
          stepLabel="TX-4"
          title="Modulator Scaling & Final Transmitted DSB-SC Output"
          subtitle="Final transmitted RF waveform s(t) automatically feeding the Communication Channel"
          equation={`s(t) = ${config.tx.modulatorScalingFactor.toFixed(2)} · p(t) | Carrier Suppression = ${tx.carrierSuppressionDb.toFixed(1)} dB`}
          parameterChips={[
            { label: 'k_scale', value: `${config.tx.modulatorScalingFactor.toFixed(2)}×` },
            { label: 'fc Supp.', value: `${tx.carrierSuppressionDb.toFixed(1)} dB` },
          ]}
          tSec={tx.t}
          inputWave={tx.productOutput}
          outputWave={tx.transmitted}
          inputLabel="Product Out p(t)"
          outputLabel="Final DSB-SC s(t)"
          inputSpectrum={tx.spectra.productOutput}
          outputSpectrum={tx.spectra.transmitted}
          spectrumMaxHz={specMaxHz}
          inputStats={tx.stats.productOutput}
          outputStats={tx.stats.transmitted}
          inputColor="#0ea5e9"
          outputColor={SIGNAL_COLORS.transmittedSignal}
          defaultExpanded
        />
      </div>
    </div>
  );
}

// =========================================================================
// 2. DSB-SC COMMUNICATION CHANNEL PANEL
// =========================================================================

export function DsbChannelStagePanel({
  config,
  channel,
  inputSource,
}: {
  config: DsbEndToEndConfig;
  channel: DsbChannelStageResult;
  inputSource: 'math' | 'audio' | 'video';
}) {
  const ch = channel.rawChannel;
  const fc = config.tx.carrierFrequencyHz;
  const specMax = Math.min(
    channel.fs * 0.49,
    Math.max(fc * 2.2, config.channel.narrowbandFreqHz + 400, 1200)
  );

  return (
    <div className="space-y-4">
      <ChannelAnalysisPanel
        title="DSB-SC Communication Channel (TX Output s(t) → Parallel Split to Both Receivers r(t))"
        channelMode={channel.mode}
        t={channel.t}
        transmitted={channel.inputSignal}
        received={ch.received}
        noise={ch.noise}
        thermalNoise={ch.thermalNoise}
        awgnNoise={ch.awgnNoise}
        impulseNoise={ch.impulseNoise}
        narrowbandNoise={ch.narrowbandInterference}
        channelFreqsHz={ch.responseFreqsHz}
        channelResponseMag={ch.responseMag}
        spectrumTx={channel.spectra.input}
        spectrumRx={channel.spectra.finalOutput}
        minSpectrumFreqHz={Math.max(0, fc - (inputSource === 'audio' ? 5000 : 400))}
        maxSpectrumFreqHz={Math.min(channel.fs * 0.49, fc + (inputSource === 'audio' ? 5000 : 400))}
        txPowerW={ch.transmittedPowerW}
        rxPowerW={channel.stats.finalOutput.meanPowerW}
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
        freqOffsetHz={channel.channelFreqOffsetHz}
        hasFreqSelective={channel.mode === 'impaired' && Boolean(config.channel.freqSelectiveEnabled)}
      />

      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
          <Layers className="h-3.5 w-3.5 text-blue-600" />
          <span>Sequential Channel Signal Stages (Time &amp; Spectrum After Every Impairment)</span>
        </div>

        <ExpandableDspBlock
          stepLabel="CH-A"
          title="Stage A: Channel Gain / Attenuation"
          subtitle="Scales TX signal s(t) by configured propagation gain / dB attenuation"
          equation={`y_gain(t) = ${ch.effectiveGain.toFixed(3)} · s(t) (${(20 * Math.log10(Math.max(1e-6, ch.effectiveGain))).toFixed(1)} dB)`}
          parameterChips={[
            { label: 'Gain', value: `${ch.effectiveGain.toFixed(3)}×` },
            { label: 'dB', value: `${(20 * Math.log10(Math.max(1e-6, ch.effectiveGain))).toFixed(1)} dB` },
          ]}
          tSec={channel.t}
          inputWave={channel.inputSignal}
          outputWave={ch.afterGainSignal}
          inputLabel="Channel Input s(t)"
          outputLabel="After Gain"
          inputSpectrum={channel.spectra.input}
          outputSpectrum={channel.spectra.afterGain}
          spectrumMaxHz={specMax}
          inputStats={channel.stats.input}
          outputStats={channel.stats.afterGain}
          defaultExpanded
        />

        <ExpandableDspBlock
          stepLabel="CH-B"
          title="Stage B: Bandwidth Limitation"
          subtitle="Passband channel filter centered at fc (bypasses cleanly when disabled)"
          equation={
            Number.isFinite(ch.effectiveBandwidthHz)
              ? `B_ch = ${ch.effectiveBandwidthHz.toFixed(0)} Hz around fc=${fc} Hz`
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
          tSec={channel.t}
          inputWave={ch.afterGainSignal}
          outputWave={ch.afterBandwidthSignal}
          inputLabel="After Gain"
          outputLabel="After BW Filter"
          inputSpectrum={channel.spectra.afterGain}
          outputSpectrum={channel.spectra.afterBandwidth}
          spectrumMaxHz={specMax}
          inputStats={channel.stats.afterGain}
          outputStats={channel.stats.afterBandwidth}
        />

        <ExpandableDspBlock
          stepLabel="CH-C"
          title="Stage C: Phase Distortion, Carrier Drift & Multipath Fading"
          subtitle="Applies carrier phase rotation Δθ_ch, frequency drift Δf_ch, and passband tilt/notch"
          equation={`Δθ_ch = ${ch.phaseDistortionDeg.toFixed(1)}°, Δf_ch = ${channel.channelFreqOffsetHz.toFixed(1)} Hz`}
          parameterChips={[
            { label: 'Phase', value: `${ch.phaseDistortionDeg.toFixed(0)}°` },
            { label: 'Drift', value: `${channel.channelFreqOffsetHz.toFixed(1)} Hz` },
          ]}
          tSec={channel.t}
          inputWave={ch.afterBandwidthSignal}
          outputWave={ch.afterPhaseSignal}
          inputLabel="After BW Filter"
          outputLabel="After Phase/Drift"
          inputSpectrum={channel.spectra.afterBandwidth}
          outputSpectrum={channel.spectra.afterPhase}
          spectrumMaxHz={specMax}
          inputStats={channel.stats.afterBandwidth}
          outputStats={channel.stats.afterPhase}
        />

        <ExpandableDspBlock
          stepLabel="CH-D"
          title="Stage D: Additive White Gaussian Noise (AWGN)"
          subtitle="Broadband Gaussian channel noise calibrated by target SNR (dB) or noise power (W)"
          equation={`P_awgn = ${ch.awgnPowerW.toExponential(3)} W`}
          parameterChips={[{ label: 'AWGN', value: `${ch.awgnPowerW.toFixed(4)} W` }]}
          tSec={channel.t}
          inputWave={ch.afterPhaseSignal}
          outputWave={ch.afterAwgnSignal}
          inputLabel="Clean Impaired"
          outputLabel="+ AWGN"
          inputSpectrum={channel.spectra.afterPhase}
          outputSpectrum={channel.spectra.afterAwgn}
          spectrumMaxHz={specMax}
          inputStats={channel.stats.afterPhase}
          outputStats={channel.stats.afterAwgn}
        />

        <ExpandableDspBlock
          stepLabel="CH-E"
          title="Stage E: Thermal Noise (N = k·T·B)"
          subtitle="Johnson-Nyquist thermal noise parameterized by temperature T, noise BW, and preamp gain"
          equation={`kTB = ${ch.thermalTheoreticalPowerW.toExponential(2)} W | Active = ${ch.thermalNoisePowerW.toFixed(4)} W`}
          parameterChips={[{ label: 'Thermal', value: `${ch.thermalNoisePowerW.toFixed(4)} W` }]}
          tSec={channel.t}
          inputWave={ch.afterAwgnSignal}
          outputWave={ch.afterThermalSignal}
          inputLabel="+ AWGN"
          outputLabel="+ Thermal"
          inputSpectrum={channel.spectra.afterAwgn}
          outputSpectrum={channel.spectra.afterThermal}
          spectrumMaxHz={specMax}
          inputStats={channel.stats.afterAwgn}
          outputStats={channel.stats.afterThermal}
        />

        <ExpandableDspBlock
          stepLabel="CH-F"
          title="Stage F: Impulse Noise Bursts"
          subtitle="Switching/burst interference pulses with adjustable peak, rate (pulses/s), and duration"
          equation={`P_impulse = ${ch.impulsePowerW.toFixed(4)} W`}
          parameterChips={[{ label: 'Impulse', value: `${ch.impulsePowerW.toFixed(4)} W` }]}
          tSec={channel.t}
          inputWave={ch.afterThermalSignal}
          outputWave={ch.afterImpulseSignal}
          inputLabel="+ Thermal"
          outputLabel="+ Impulse"
          inputSpectrum={channel.spectra.afterThermal}
          outputSpectrum={channel.spectra.afterImpulse}
          spectrumMaxHz={specMax}
          inputStats={channel.stats.afterThermal}
          outputStats={channel.stats.afterImpulse}
        />

        <ExpandableDspBlock
          stepLabel="CH-G"
          title="Stage G: Narrowband Interference (Final Channel Output r(t))"
          subtitle="Adds narrowband sinusoid A_int·cos(2π f_int t + φ_int) and outputs r(t) to both receivers"
          equation={`P_nb = ${ch.interferencePowerW.toFixed(4)} W | f_int = ${config.channel.narrowbandFreqHz} Hz`}
          parameterChips={[
            { label: 'NB Power', value: `${ch.interferencePowerW.toFixed(4)} W` },
            { label: 'SNR_out', value: Number.isFinite(ch.outputSnrDb) ? `${ch.outputSnrDb.toFixed(2)} dB` : '∞' },
          ]}
          tSec={channel.t}
          inputWave={ch.afterImpulseSignal}
          outputWave={ch.received}
          inputLabel="+ Impulse"
          outputLabel="Final Channel Out r(t)"
          inputSpectrum={channel.spectra.afterImpulse}
          outputSpectrum={channel.spectra.finalOutput}
          spectrumMaxHz={specMax}
          inputStats={channel.stats.afterImpulse}
          outputStats={channel.stats.finalOutput}
        />
      </div>
    </div>
  );
}

// =========================================================================
// 3A. RECEIVER 1: COHERENT DETECTOR PANEL
// =========================================================================

export function DsbCoherentReceiverPanel({
  tx,
  coherent,
  config,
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
  tx: DsbTransmitterStageResult;
  coherent: DsbCoherentReceiverStageResult;
  config: DsbEndToEndConfig;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recAudioUrl: string | null;
  fullAudioResult: FullAudioDsbResult | null;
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
  fullVideoResult: FullVideoDsbResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  videoRecAudioUrl: string | null;
}) {
  const isQuadNull = Math.abs(coherent.theoreticalPhaseScale) < 0.08;
  const hasFreqErr = Math.abs(coherent.effectiveLoFreqHz - config.tx.carrierFrequencyHz) > 0.25;

  const waveView = useMemo(
    () =>
      decimateMulti(
        coherent.t,
        [
          coherent.receivedInput,
          coherent.localOscillator,
          coherent.multiplierOutput,
          coherent.lpfOutput,
          coherent.recoveredMessage,
          tx.messageAfterInputGain,
        ],
        1200
      ),
    [coherent, tx.messageAfterInputGain]
  );

  const loZoomPts = Math.min(
    coherent.t.length,
    Math.max(80, Math.round(coherent.fs * Math.min(tx.durationSec, 8 / Math.max(50, coherent.effectiveLoFreqHz))))
  );
  const loZoom = useMemo(
    () => decimateMulti(coherent.t.subarray(0, loZoomPts), [coherent.localOscillator.subarray(0, loZoomPts)], 600),
    [coherent, loZoomPts]
  );

  const specMaxRf = Math.min(coherent.fs * 0.49, Math.max(config.tx.carrierFrequencyHz * 2.5, 1400));
  const specMaxBb = Math.min(coherent.fs * 0.49, Math.max(coherent.lpfCutoffHz * 3.5, 300));

  const sRx = sliceSpectrum(coherent.spectra.receivedInput.freqsSingle, coherent.spectra.receivedInput.ampSingle, specMaxRf);
  const sLo = sliceSpectrum(coherent.spectra.localOscillator.freqsSingle, coherent.spectra.localOscillator.ampSingle, specMaxRf);
  const sMult = sliceSpectrum(coherent.spectra.multiplierOutput.freqsSingle, coherent.spectra.multiplierOutput.ampSingle, specMaxRf);
  const sLpf = sliceSpectrum(coherent.spectra.lpfOutput.freqsSingle, coherent.spectra.lpfOutput.ampSingle, specMaxBb);
  const sRec = sliceSpectrum(coherent.spectra.recoveredMessage.freqsSingle, coherent.spectra.recoveredMessage.ampSingle, specMaxBb);
  const sOrig = sliceSpectrum(tx.spectra.messageAfterInputGain.freqsSingle, tx.spectra.messageAfterInputGain.ampSingle, specMaxBb);

  return (
    <div className="space-y-4">
      {inputSource === 'audio' && (
        <FullAudioPlayersCard
          audioData={audioData}
          origUrl={origAudioUrl}
          recUrl={recAudioUrl}
          fullResult={fullAudioResult?.coherentSuperhetCompat ?? null}
          progress={fullAudioProgress}
          error={fullAudioError}
        />
      )}

      {inputSource === 'video' && videoFrames.length > 0 && (
        <SynchronizedVideoComparisonPlayer
          frames={videoFrames}
          fullResult={fullVideoResult?.coherentVideoCompat ?? null}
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

      {(fullAudioResult || fullVideoResult) && (
        <MultimediaPerformanceSection
          fullAudioResult={fullAudioResult?.coherentSuperhetCompat ?? null}
          fullVideoResult={fullVideoResult?.coherentVideoCompat ?? null}
          selectedFrameIdx={selectedFrameIdx}
        />
      )}

      {/* Telemetry Banner */}
      <div
        className={`rounded-lg border p-4 space-y-2.5 ${
          isQuadNull
            ? 'border-rose-200 bg-rose-50 text-rose-950'
            : hasFreqErr
              ? 'border-amber-200 bg-amber-50 text-amber-950'
              : 'border-emerald-200 bg-emerald-50 text-emerald-950'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4" />
            <h2 className="text-sm font-semibold">
              Receiver 1: Coherent (Synchronous) Detector — r(t)·A_LO·cos(2π f_LO t + φ_LO) → LPF
            </h2>
          </div>
          <span className="rounded bg-white/85 px-2.5 py-0.5 font-mono text-[11px] font-bold">
            f_LO = {coherent.effectiveLoFreqHz.toFixed(1)} Hz · φ_err = {config.coherent.phaseErrorDeg.toFixed(0)}° (cos φ ={' '}
            {coherent.theoreticalPhaseScale.toFixed(3)})
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 font-mono text-[11px] tabular-nums">
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">MSE / RMSE</div>
            <div className="font-bold">
              {coherent.metrics.mse.toExponential(2)} / {coherent.metrics.rmse.toFixed(4)} V
            </div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Correlation (ρ)</div>
            <div className="font-bold">{coherent.metrics.correlation.toFixed(4)}</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Output SNR</div>
            <div className="font-bold">{coherent.metrics.outputSnrDb.toFixed(2)} dB</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">LPF Cutoff / Order</div>
            <div className="font-bold">
              {coherent.lpfCutoffHz.toFixed(0)} Hz ({coherent.lpfOrder}-pole)
            </div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Recovery Delay</div>
            <div className="font-bold">{coherent.metrics.recoveryDelayMs.toFixed(2)} ms</div>
          </div>
        </div>

        <p className="text-xs leading-relaxed">
          {isQuadNull
            ? 'Quadrature Null Effect: φ_err ≈ ±90° causes cos(φ) ≈ 0, suppressing recovered message amplitude to zero.'
            : hasFreqErr
              ? `Frequency Mismatch Beating (Δf = ${(coherent.effectiveLoFreqHz - config.tx.carrierFrequencyHz).toFixed(1)} Hz): output beats with cos(2π·Δf·t + φ).`
              : 'Synchronous lock active: LO frequency and phase track the transmitter carrier cleanly with high baseband fidelity.'}
        </p>
      </div>

      {/* Stage Plots: Received + LO */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={250}
            data={[
              {
                x: waveView.tMs,
                y: waveView.series[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Received DSB-SC r(t)',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.6 },
              },
            ]}
            layout={{
              title: { text: '1a. Received DSB-SC Signal r(t) (Channel Output)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={250}
            data={[
              {
                x: sRx.f,
                y: sRx.y,
                type: 'scatter',
                mode: 'lines',
                name: '|R(f)| Received',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.8 },
              },
              {
                x: sLo.f,
                y: sLo.y,
                type: 'scatter',
                mode: 'lines',
                name: '|C_LO(f)| Local Osc',
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.6, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '1b. Received Signal & Local Oscillator Spectra' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxRf] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      </div>

      {/* Local Oscillator + Multiplier */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={250}
            data={[
              {
                x: loZoom.tMs,
                y: loZoom.series[0],
                type: 'scatter',
                mode: 'lines',
                name: `LO c_LO(t) (f=${coherent.effectiveLoFreqHz.toFixed(1)} Hz)`,
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.7 },
              },
            ]}
            layout={{
              title: { text: '2. Local Oscillator Signal c_LO(t) (Zoomed Cycles)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={250}
            data={[
              {
                x: waveView.tMs,
                y: waveView.series[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Multiplier Output y_mult(t)',
                line: { color: '#0ea5e9', width: 1.5 },
              },
              {
                x: waveView.tMs,
                y: waveView.series[3],
                type: 'scatter',
                mode: 'lines',
                name: 'LPF Output y_lpf(t)',
                line: { color: '#059669', width: 2.0 },
              },
            ]}
            layout={{
              title: { text: '3. Multiplier Output vs. Low-Pass Filter Output (Time Domain)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>
      </div>

      {/* Multiplier & LPF Spectra */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={255}
            data={[
              {
                x: sMult.f,
                y: sMult.y,
                type: 'scatter',
                mode: 'lines',
                name: '|Y_mult(f)| (Baseband + 2fc)',
                line: { color: '#0ea5e9', width: 1.6 },
              },
              {
                x: sLpf.f,
                y: sLpf.y,
                type: 'scatter',
                mode: 'lines',
                name: '|Y_lpf(f)| (Filtered Baseband)',
                line: { color: '#059669', width: 2.0 },
              },
            ]}
            layout={{
              title: { text: '4. Multiplier & Low-Pass Filter Magnitude Spectra' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxRf] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={255}
            data={[
              {
                x: sOrig.f,
                y: sOrig.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Original Message |M(f)|',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: sRec.f,
                y: sRec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Coherent Recovered |M̂_coh(f)|',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '5. Original vs. Coherent Recovered Baseband Spectrum' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxBb] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      </div>

      {/* Final Recovered Waveform vs Original */}
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <PlotlyChart
          height={275}
          data={[
            {
              x: waveView.tMs,
              y: waveView.series[5],
              type: 'scatter',
              mode: 'lines',
              name: 'Original Message m(t)',
              line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
            },
            {
              x: waveView.tMs,
              y: waveView.series[4],
              type: 'scatter',
              mode: 'lines',
              name: 'Coherent Recovered m̂_coh(t)',
              line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
            },
          ]}
          layout={{
            title: { text: `6. Final Coherent Recovered Output vs. Original Message (ρ = ${coherent.metrics.correlation.toFixed(4)})` },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
      </div>

      {/* Expandable Blocks */}
      <div className="space-y-2.5">
        <ExpandableDspBlock
          stepLabel="COH-1"
          title="Coherent Product Multiplier"
          subtitle="Multiplies received r(t) by locally generated carrier c_LO(t) to downconvert to baseband + 2fc"
          equation={`y_mult(t) = ${config.coherent.multiplierGain.toFixed(2)} · r(t) · c_LO(t)`}
          parameterChips={[
            { label: 'A_LO', value: `${config.coherent.loAmplitude.toFixed(2)} V` },
            { label: 'G_mult', value: `${config.coherent.multiplierGain.toFixed(2)}×` },
          ]}
          tSec={coherent.t}
          inputWave={coherent.receivedInput}
          outputWave={coherent.multiplierOutput}
          inputLabel="Received r(t)"
          outputLabel="Multiplier Out"
          inputSpectrum={coherent.spectra.receivedInput}
          outputSpectrum={coherent.spectra.multiplierOutput}
          spectrumMaxHz={specMaxRf}
          inputStats={coherent.stats.receivedInput}
          outputStats={coherent.stats.multiplierOutput}
        />

        <ExpandableDspBlock
          stepLabel="COH-2"
          title="Baseband Low-Pass Filter & Output Scaling"
          subtitle="Suppresses 2fc sum terms and noise outside baseband cutoff, then scales output"
          equation={`LPF (${coherent.lpfType}, order ${coherent.lpfOrder}) @ ${coherent.lpfCutoffHz.toFixed(0)} Hz · G_out=${config.coherent.outputGain.toFixed(2)}`}
          parameterChips={[
            { label: 'Cutoff', value: `${coherent.lpfCutoffHz.toFixed(0)} Hz` },
            { label: 'G_out', value: `${config.coherent.outputGain.toFixed(2)}×` },
          ]}
          tSec={coherent.t}
          inputWave={coherent.lpfOutput}
          outputWave={coherent.recoveredMessage}
          inputLabel="Raw LPF Output"
          outputLabel="Recovered m̂_coh(t)"
          inputSpectrum={coherent.spectra.lpfOutput}
          outputSpectrum={coherent.spectra.recoveredMessage}
          spectrumMaxHz={specMaxBb}
          inputStats={coherent.stats.lpfOutput}
          outputStats={coherent.stats.recoveredMessage}
        />
      </div>
    </div>
  );
}

// =========================================================================
// 3B. RECEIVER 2: FUNCTIONAL COSTAS LOOP PANEL
// =========================================================================

export function DsbCostasReceiverPanel({
  tx,
  costas,
  config,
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
  tx: DsbTransmitterStageResult;
  costas: DsbCostasReceiverStageResult;
  config: DsbEndToEndConfig;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recAudioUrl: string | null;
  fullAudioResult: FullAudioDsbResult | null;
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
  fullVideoResult: FullVideoDsbResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  videoRecAudioUrl: string | null;
}) {
  const tel = costas.telemetry;
  const waveFull = useMemo(
    () =>
      decimateMulti(
        costas.t,
        [
          costas.receivedInput, // 0
          costas.iMultiplierOutput, // 1
          costas.qMultiplierOutput, // 2
          costas.iFilteredOutput, // 3
          costas.qFilteredOutput, // 4
          costas.phaseErrorSignal, // 5
          costas.loopFilterOutput, // 6
          costas.ncoFreqHzTrace, // 7
          costas.phaseErrorDegTrace, // 8
          costas.recoveredMessage, // 9
          tx.messageAfterInputGain, // 10
        ],
        1200
      ),
    [costas, tx.messageAfterInputGain]
  );

  const rfWinPts = Math.min(
    costas.t.length,
    Math.max(80, Math.round(costas.fs * Math.min(tx.durationSec, 8 / Math.max(50, tel.targetRxFreqHz))))
  );
  const rfZoom = useMemo(
    () =>
      decimateMulti(
        costas.t.subarray(0, rfWinPts),
        [
          costas.inPhaseCarrier.subarray(0, rfWinPts),
          costas.quadratureCarrier.subarray(0, rfWinPts),
          costas.recoveredCarrier.subarray(0, rfWinPts),
        ],
        700
      ),
    [costas, rfWinPts]
  );

  const specMaxRf = Math.min(costas.fs * 0.49, Math.max(tel.targetRxFreqHz * 2.5, 1400));
  const specMaxBb = Math.min(costas.fs * 0.49, Math.max(config.costas.outputFilterCutoffHz * 3.5, 300));

  const sRx = sliceSpectrum(costas.spectra.receivedInput.freqsSingle, costas.spectra.receivedInput.ampSingle, specMaxRf);
  const sMixI = sliceSpectrum(costas.spectra.iMultiplierOutput.freqsSingle, costas.spectra.iMultiplierOutput.ampSingle, specMaxRf);
  const sMixQ = sliceSpectrum(costas.spectra.qMultiplierOutput.freqsSingle, costas.spectra.qMultiplierOutput.ampSingle, specMaxRf);
  const sIFilt = sliceSpectrum(costas.spectra.iFilteredOutput.freqsSingle, costas.spectra.iFilteredOutput.ampSingle, specMaxBb);
  const sQFilt = sliceSpectrum(costas.spectra.qFilteredOutput.freqsSingle, costas.spectra.qFilteredOutput.ampSingle, specMaxBb);
  const sRecCar = sliceSpectrum(costas.spectra.recoveredCarrier.freqsSingle, costas.spectra.recoveredCarrier.ampSingle, specMaxRf);
  const sOrig = sliceSpectrum(tx.spectra.messageAfterInputGain.freqsSingle, tx.spectra.messageAfterInputGain.ampSingle, specMaxBb);
  const sRecMsg = sliceSpectrum(costas.spectra.recoveredMessage.freqsSingle, costas.spectra.recoveredMessage.ampSingle, specMaxBb);

  const lockBannerTone = tel.locked
    ? tel.phaseAmbiguity180
      ? 'border-amber-300 bg-amber-50 text-amber-950'
      : 'border-emerald-200 bg-emerald-50 text-emerald-950'
    : 'border-rose-200 bg-rose-50 text-rose-950';

  return (
    <div className="space-y-4">
      {inputSource === 'audio' && (
        <FullAudioPlayersCard
          audioData={audioData}
          origUrl={origAudioUrl}
          recUrl={recAudioUrl}
          fullResult={fullAudioResult?.costasSuperhetCompat ?? null}
          progress={fullAudioProgress}
          error={fullAudioError}
        />
      )}

      {inputSource === 'video' && videoFrames.length > 0 && (
        <SynchronizedVideoComparisonPlayer
          frames={videoFrames}
          fullResult={fullVideoResult?.costasVideoCompat ?? null}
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

      {(fullAudioResult || fullVideoResult) && (
        <MultimediaPerformanceSection
          fullAudioResult={fullAudioResult?.costasSuperhetCompat ?? null}
          fullVideoResult={fullVideoResult?.costasVideoCompat ?? null}
          selectedFrameIdx={selectedFrameIdx}
        />
      )}

      {/* Closed-Loop Lock-Status Telemetry */}
      <div className={`rounded-lg border p-4 space-y-3 ${lockBannerTone}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {tel.locked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
            <h2 className="text-sm font-semibold">
              Receiver 2: Closed-Loop Costas Carrier Recovery — Lock Status: {tel.lockStatusLabel}
            </h2>
          </div>
          <span className="rounded bg-white/85 px-2.5 py-0.5 font-mono text-[11px] font-bold">
            Est. Carrier f̂_c = {tel.estimatedCarrierFreqHz.toFixed(2)} Hz (Target {tel.targetRxFreqHz.toFixed(1)} Hz)
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 font-mono text-[11px] tabular-nums">
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Residual Freq Error</div>
            <div className="font-bold">{tel.residualFreqErrorHz.toFixed(2)} Hz</div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Est. Phase / Steady Error</div>
            <div className="font-bold">
              {tel.estimatedPhaseDeg.toFixed(1)}° ({tel.steadyStatePhaseErrorDeg.toFixed(1)}° mod 180°)
            </div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Acquisition Delay</div>
            <div className="font-bold">
              {tel.acquisitionDelayMs !== null ? `${tel.acquisitionDelayMs.toFixed(1)} ms` : 'Unlocked'}
            </div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Loop Filter (Kp / Ki)</div>
            <div className="font-bold">
              {tel.kpUsed.toFixed(1)} / {tel.kiUsed.toFixed(0)}
            </div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">Steady ρ / Output SNR</div>
            <div className="font-bold">
              {costas.metrics.steadyCorrelation.toFixed(4)} · {costas.metrics.steadyOutputSnrDb.toFixed(1)} dB
            </div>
          </div>
          <div className="rounded bg-white/85 p-2">
            <div className="text-[10px] opacity-75">NCO Range Clamp</div>
            <div className="font-bold">
              ±{tel.ncoRangeHz.toFixed(0)} Hz ({(tel.saturationFraction * 100).toFixed(0)}% sat)
            </div>
          </div>
        </div>

        {!tel.locked && (
          <p className="text-xs leading-relaxed font-medium">
            Loop did not achieve lock within the simulation window. Initial frequency offset ({config.costas.freqOffsetHz} Hz) or phase perturbation may exceed NCO adjustment range (±{tel.ncoRangeHz} Hz) or loop bandwidth ({tel.loopBandwidthHz.toFixed(1)} Hz).
          </p>
        )}
        {tel.locked && tel.phaseAmbiguity180 && (
          <p className="text-xs leading-relaxed font-medium">
            180° DSB-SC Costas Phase Ambiguity: Closed loop converged cleanly to the inverted ±180° equilibrium, flipping the sign of I(t) and m̂_costas(t) relative to m(t).
          </p>
        )}
      </div>

      {/* 1. Received DSB-SC Input & NCO I/Q Local Carriers */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={240}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.series[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Received DSB-SC r(t)',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.6 },
              },
            ]}
            layout={{
              title: { text: '1. Received DSB-SC Signal r(t) Entering Costas Loop' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={240}
            data={[
              {
                x: rfZoom.tMs,
                y: rfZoom.series[0],
                type: 'scatter',
                mode: 'lines',
                name: 'In-Phase NCO cos(θ_nco)',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.7 },
              },
              {
                x: rfZoom.tMs,
                y: rfZoom.series[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Quadrature NCO -sin(θ_nco)',
                line: { color: '#ec4899', width: 1.6, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '2. In-Phase & Quadrature NCO Local Carriers (Zoomed Cycles)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude' } },
            }}
          />
        </div>
      </div>

      {/* 2. I & Q Multiplier Outputs (Time + Spectra) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={240}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.series[1],
                type: 'scatter',
                mode: 'lines',
                name: 'I-Channel Multiplier Output',
                line: { color: '#2563eb', width: 1.4 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.series[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Q-Channel Multiplier Output',
                line: { color: '#ec4899', width: 1.3 },
              },
            ]}
            layout={{
              title: { text: '3. I-Channel & Q-Channel Multiplier Outputs (Time Domain)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={240}
            data={[
              {
                x: sMixI.f,
                y: sMixI.y,
                type: 'scatter',
                mode: 'lines',
                name: '|Mix_I(f)| (Baseband + 2fc)',
                line: { color: '#2563eb', width: 1.6 },
              },
              {
                x: sMixQ.f,
                y: sMixQ.y,
                type: 'scatter',
                mode: 'lines',
                name: '|Mix_Q(f)|',
                line: { color: '#ec4899', width: 1.4, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '4. I & Q Multiplier Output Spectra (Before Arm LPFs)' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxRf] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      </div>

      {/* 3. Filtered I & Q Channel Outputs (Time + Spectra) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={245}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.series[3],
                type: 'scatter',
                mode: 'lines',
                name: `Filtered I-Arm I(t) (Cutoff ${config.costas.iLpfCutoffHz} Hz)`,
                line: { color: '#2563eb', width: 1.9 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.series[4],
                type: 'scatter',
                mode: 'lines',
                name: `Filtered Q-Arm Q(t) → 0 at Lock (Cutoff ${config.costas.qLpfCutoffHz} Hz)`,
                line: { color: '#d97706', width: 1.7 },
              },
            ]}
            layout={{
              title: { text: '5. Filtered I(t) & Quadrature Null Q(t) Arm Outputs' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={245}
            data={[
              {
                x: sIFilt.f,
                y: sIFilt.y,
                type: 'scatter',
                mode: 'lines',
                name: '|I_filt(f)|',
                line: { color: '#2563eb', width: 1.8 },
              },
              {
                x: sQFilt.f,
                y: sQFilt.y,
                type: 'scatter',
                mode: 'lines',
                name: '|Q_filt(f)|',
                line: { color: '#d97706', width: 1.6, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '6. Filtered I-Channel & Q-Channel Baseband Spectra' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxBb] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      </div>

      {/* 4. Phase-Error Detector e(t)=I*Q & Loop-Filter / NCO Frequency Tracking */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={250}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.series[5],
                type: 'scatter',
                mode: 'lines',
                name: 'Phase Detector e(t) = I(t)·Q(t)',
                line: { color: '#dc2626', width: 1.6 },
              },
            ]}
            layout={{
              title: { text: '7a. Phase-Error Detector Output e(t) = I(t)·Q(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Error Signal (V²)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={250}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.series[8],
                type: 'scatter',
                mode: 'lines',
                name: 'Instantaneous Phase Error θ_e(t) [deg]',
                line: { color: '#7c3aed', width: 1.8 },
              },
            ]}
            layout={{
              title: { text: '7b. Carrier Phase-Error Convergence θ_nco(t) − θ_rx(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Phase Error (deg)' }, range: [-190, 190] },
            }}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={250}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.series[6],
                type: 'scatter',
                mode: 'lines',
                name: 'Loop-Filter Control Δf_ctrl(t)',
                line: { color: '#0d9488', width: 1.8 },
              },
            ]}
            layout={{
              title: { text: '8. PI Loop-Filter Output Voltage / Frequency Drive (Hz)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Control Shift Δf (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={250}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.series[7],
                type: 'scatter',
                mode: 'lines',
                name: 'Instantaneous NCO Freq f_NCO(t)',
                line: { color: '#059669', width: 2.0 },
              },
            ]}
            layout={{
              title: {
                text: `9. NCO Frequency Acquisition vs. Target Carrier (${tel.targetRxFreqHz.toFixed(1)} Hz)`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'NCO Frequency (Hz)' } },
              shapes: [
                {
                  type: 'line',
                  x0: waveFull.tMs[0] ?? 0,
                  x1: waveFull.tMs[waveFull.tMs.length - 1] ?? 1,
                  y0: tel.targetRxFreqHz,
                  y1: tel.targetRxFreqHz,
                  line: { color: '#dc2626', width: 1.5, dash: 'dash' },
                },
              ],
            }}
          />
        </div>
      </div>

      {/* 5. Recovered Carrier Spectrum & Final Recovered Message */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={255}
            data={[
              {
                x: sRx.f,
                y: sRx.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Suppressed-Carrier Input |R(f)|',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.5 },
              },
              {
                x: sRecCar.f,
                y: sRecCar.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Recovered NCO Carrier |C_rec(f)|',
                line: { color: SIGNAL_COLORS.localOscillator, width: 2.0 },
              },
            ]}
            layout={{
              title: { text: '10. Recovered Local Carrier Spectrum vs. Suppressed-Carrier Input' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxRf] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={255}
            data={[
              {
                x: sOrig.f,
                y: sOrig.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Original Message |M(f)|',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: sRecMsg.f,
                y: sRecMsg.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Costas Recovered |M̂_costas(f)|',
                line: { color: '#059669', width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '11. Original vs. Costas Recovered Baseband Magnitude Spectrum' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxBb] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <PlotlyChart
          height={275}
          data={[
            {
              x: waveFull.tMs,
              y: waveFull.series[10],
              type: 'scatter',
              mode: 'lines',
              name: 'Original Message m(t)',
              line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
            },
            {
              x: waveFull.tMs,
              y: waveFull.series[9],
              type: 'scatter',
              mode: 'lines',
              name: 'Costas Recovered Output m̂_costas(t)',
              line: { color: '#059669', width: 1.8, dash: 'dash' },
            },
          ]}
          layout={{
            title: {
              text: `12. Final Costas Recovered Message vs. Original (Steady ρ = ${costas.metrics.steadyCorrelation.toFixed(4)})`,
            },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
      </div>
    </div>
  );
}

// =========================================================================
// 3C. PARALLEL RECEIVER COMPARISON PANEL
// =========================================================================

export function DsbReceiverComparisonPanel({
  tx,
  comparison,
  inputSource,
  audioData,
  origAudioUrl,
  recCoherentAudioUrl,
  recCostasAudioUrl,
  fullAudioResult,
  fullAudioProgress,
  fullAudioError,
  fullVideoResult,
  fullVideoProgress,
  fullVideoError,
  selectedFrameIdx,
}: {
  tx: DsbTransmitterStageResult;
  comparison: DsbReceiverComparisonResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recCoherentAudioUrl: string | null;
  recCostasAudioUrl: string | null;
  fullAudioResult: FullAudioDsbResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  fullVideoResult: FullVideoDsbResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  selectedFrameIdx: number;
}) {
  const { coherent, costas, coherentMetrics: cm, costasMetrics: km } = comparison;

  const waveView = useMemo(
    () =>
      decimateMulti(
        tx.t,
        [
          tx.messageAfterInputGain,
          coherent.recoveredMessage,
          costas.recoveredMessage,
          coherent.errorWaveform,
          costas.errorWaveform,
        ],
        1200
      ),
    [tx, coherent, costas]
  );

  const specMaxBb = Math.min(
    tx.fs * 0.49,
    Math.max(coherent.lpfCutoffHz * 3, costas.spectra.recoveredMessage.fs * 0.08, 300)
  );
  const sOrig = sliceSpectrum(tx.spectra.messageAfterInputGain.freqsSingle, tx.spectra.messageAfterInputGain.ampSingle, specMaxBb);
  const sCoh = sliceSpectrum(coherent.spectra.recoveredMessage.freqsSingle, coherent.spectra.recoveredMessage.ampSingle, specMaxBb);
  const sCostas = sliceSpectrum(costas.spectra.recoveredMessage.freqsSingle, costas.spectra.recoveredMessage.ampSingle, specMaxBb);

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitCompare className="h-4 w-4 text-blue-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Parallel Receiver Comparison — Coherent Detector vs. Closed-Loop Costas Loop
            </h2>
          </div>
          <span className="rounded border border-blue-200 bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold text-blue-800">
            Shared Input r(t) · Costas {km.locked ? 'Locked' : 'Unlocked'}
          </span>
        </div>
        <p className="text-xs text-slate-700">
          Both receivers process the exact same Communication Channel output r(t) in parallel: Coherent Detector uses an explicit local oscillator (f_LO, φ_LO), while Costas Loop autonomously tracks carrier frequency &amp; phase via closed-loop feedback.
        </p>
      </div>

      {/* Metrics Comparison Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-xs">
          <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-600">
            <tr>
              <th className="px-4 py-2.5">Performance Metric</th>
              <th className="px-4 py-2.5 text-blue-700">Receiver 1: Coherent Detector</th>
              <th className="px-4 py-2.5 text-emerald-700">Receiver 2: Costas Loop (Full Window)</th>
              <th className="px-4 py-2.5 text-teal-700">Costas Loop (Post-Lock Steady State)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700">Mean Squared Error (MSE)</td>
              <td className="px-4 py-2 text-slate-900">{cm.mse.toExponential(3)} V²</td>
              <td className="px-4 py-2 text-slate-900">{km.mse.toExponential(3)} V²</td>
              <td className="px-4 py-2 text-slate-900">{km.steadyMse.toExponential(3)} V²</td>
            </tr>
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700">Root Mean Squared Error (RMSE)</td>
              <td className="px-4 py-2 text-slate-900">{cm.rmse.toFixed(4)} V</td>
              <td className="px-4 py-2 text-slate-900">{km.rmse.toFixed(4)} V</td>
              <td className="px-4 py-2 text-slate-900">{km.steadyRmse.toFixed(4)} V</td>
            </tr>
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700">Correlation Coefficient (ρ)</td>
              <td className="px-4 py-2 font-semibold text-blue-700">{cm.correlation.toFixed(4)}</td>
              <td className="px-4 py-2 font-semibold text-emerald-700">{km.correlation.toFixed(4)}</td>
              <td className="px-4 py-2 font-semibold text-teal-700">{km.steadyCorrelation.toFixed(4)}</td>
            </tr>
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700">Output SNR</td>
              <td className="px-4 py-2 text-slate-900">{cm.outputSnrDb.toFixed(2)} dB</td>
              <td className="px-4 py-2 text-slate-900">{km.outputSnrDb.toFixed(2)} dB</td>
              <td className="px-4 py-2 text-slate-900">{km.steadyOutputSnrDb.toFixed(2)} dB</td>
            </tr>
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700">Recovery / Acquisition Delay</td>
              <td className="px-4 py-2 text-slate-900">{cm.recoveryDelayMs.toFixed(2)} ms (Sync Ref)</td>
              <td className="px-4 py-2 text-slate-900">
                {km.recoveryDelayMs !== null ? `${km.recoveryDelayMs.toFixed(1)} ms` : 'Not Locked'}
              </td>
              <td className="px-4 py-2 text-slate-900">
                {km.locked ? (km.phaseAmbiguity180 ? 'Locked (180° Flipped)' : 'Locked (0° In-Phase)') : 'Unlocked'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Audio Comparison Players when Audio is Active */}
      {inputSource === 'audio' && (
        <div className="space-y-3">
          {fullAudioProgress && (
            <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
              {fullAudioProgress.detail} ({fullAudioProgress.pct}%)
            </div>
          )}
          {fullAudioError && (
            <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {fullAudioError}
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <FullAudioPlayersCard
              audioData={audioData}
              origUrl={origAudioUrl}
              recUrl={recCoherentAudioUrl}
              fullResult={fullAudioResult?.coherentSuperhetCompat ?? null}
              progress={null}
              error={null}
            />
            <FullAudioPlayersCard
              audioData={audioData}
              origUrl={origAudioUrl}
              recUrl={recCostasAudioUrl}
              fullResult={fullAudioResult?.costasSuperhetCompat ?? null}
              progress={null}
              error={null}
            />
          </div>
        </div>
      )}

      {/* Video Comparison Report when Video is Active */}
      {inputSource === 'video' && fullVideoResult && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Full Video Sequence Quality: Coherent Detector vs. Costas Loop ({fullVideoResult.metrics.processedFrames} Frames)
            </h3>
            {fullVideoProgress && (
              <span className="font-mono text-xs text-blue-700">{fullVideoProgress.pct}%</span>
            )}
          </div>
          {fullVideoError && (
            <div className="rounded border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-800">
              {fullVideoError}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono text-xs tabular-nums">
            <div className="rounded bg-blue-50 p-2.5 border border-blue-100">
              <div className="text-[10px] text-blue-700">Coherent Avg PSNR</div>
              <div className="font-bold text-slate-900">
                {fullVideoResult.metrics.coherentAvgPsnrDb.toFixed(2)} dB (SSIM {fullVideoResult.metrics.coherentAvgSsim.toFixed(3)})
              </div>
            </div>
            <div className="rounded bg-emerald-50 p-2.5 border border-emerald-100">
              <div className="text-[10px] text-emerald-700">Costas Avg PSNR</div>
              <div className="font-bold text-slate-900">
                {fullVideoResult.metrics.costasAvgPsnrDb.toFixed(2)} dB (SSIM {fullVideoResult.metrics.costasAvgSsim.toFixed(3)})
              </div>
            </div>
            <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
              <div className="text-[10px] text-slate-500">Coherent Frame #{selectedFrameIdx + 1}</div>
              <div className="font-bold text-slate-900">
                {fullVideoResult.coherentVideoCompat.frames[selectedFrameIdx]?.psnrDb.toFixed(2) ?? '—'} dB
              </div>
            </div>
            <div className="rounded bg-slate-50 p-2.5 border border-slate-200">
              <div className="text-[10px] text-slate-500">Costas Locked Frames</div>
              <div className="font-bold text-slate-900">
                {fullVideoResult.metrics.costasLockedFrames}/{fullVideoResult.metrics.processedFrames}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Waveform Overlay */}
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <PlotlyChart
          height={310}
          data={[
            {
              x: waveView.tMs,
              y: waveView.series[0],
              type: 'scatter',
              mode: 'lines',
              name: 'Original Message m(t)',
              line: { color: SIGNAL_COLORS.originalMessage, width: 2.2 },
            },
            {
              x: waveView.tMs,
              y: waveView.series[1],
              type: 'scatter',
              mode: 'lines',
              name: `Coherent Detector m̂_coh(t) (ρ=${cm.correlation.toFixed(3)})`,
              line: { color: '#2563eb', width: 1.8, dash: 'dash' },
            },
            {
              x: waveView.tMs,
              y: waveView.series[2],
              type: 'scatter',
              mode: 'lines',
              name: `Costas Loop m̂_costas(t) (ρ_ss=${km.steadyCorrelation.toFixed(3)})`,
              line: { color: '#059669', width: 1.8, dash: 'dot' },
            },
          ]}
          layout={{
            title: { text: 'Original Message vs. Coherent Detector vs. Costas Loop Recovered Waveforms' },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
      </div>

      {/* Spectra & Error Comparison */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={270}
            data={[
              {
                x: sOrig.f,
                y: sOrig.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |M(f)|',
                line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
              },
              {
                x: sCoh.f,
                y: sCoh.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Coherent |M̂_coh(f)|',
                line: { color: '#2563eb', width: 1.7, dash: 'dash' },
              },
              {
                x: sCostas.f,
                y: sCostas.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Costas |M̂_costas(f)|',
                line: { color: '#059669', width: 1.7, dash: 'dot' },
              },
            ]}
            layout={{
              title: { text: 'Recovered Baseband Magnitude Spectra Overlay' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxBb] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={270}
            data={[
              {
                x: waveView.tMs,
                y: waveView.series[3],
                type: 'scatter',
                mode: 'lines',
                name: `Coherent Error (RMSE=${cm.rmse.toFixed(4)} V)`,
                line: { color: '#2563eb', width: 1.5 },
              },
              {
                x: waveView.tMs,
                y: waveView.series[4],
                type: 'scatter',
                mode: 'lines',
                name: `Costas Error (RMSE=${km.rmse.toFixed(4)} V)`,
                line: { color: '#dc2626', width: 1.5, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Instantaneous Recovery Error e(t) = m̂(t) − m(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Error (V)' } },
            }}
          />
        </div>
      </div>
    </div>
  );
}
