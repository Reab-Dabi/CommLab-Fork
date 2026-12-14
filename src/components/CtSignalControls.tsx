import { ControlSlider } from './ControlSlider';
import { getValidatedCTExpression } from '../dsp/continuousTime';
import {
  ALL_CT_WAVEFORMS,
  formatCtMessageEquation,
  type CtMessageConfig,
} from '../dsp/ctMessageAdapter';

interface CtSignalControlsProps {
  config: CtMessageConfig;
  onChange: (next: CtMessageConfig) => void;
  freqRange?: { min: number; max: number; step: number };
  amplitudeRange?: { min: number; max: number; step: number };
  allowDcOffset?: boolean;
  label?: string;
  showSamplingControl?: boolean;
}

const EXPRESSION_PRESETS = [
  { label: 'Two-Tone', expr: 'A * sin(2 * pi * f * t) + 0.5 * cos(6 * pi * f * t)' },
  { label: 'Damped Cosine', expr: 'A * exp(-4 * abs(t)) * cos(2 * pi * f * t)' },
  { label: 'AM Envelope', expr: 'A * (0.6 + 0.4 * cos(2 * pi * 2 * t)) * sin(2 * pi * f * t)' },
  { label: 'Sinc Pulse', expr: 'A * sinc(2 * f * t)' },
];

export function CtSignalControls({
  config,
  onChange,
  freqRange = { min: 5, max: 120, step: 1 },
  amplitudeRange = { min: 0.2, max: 3.0, step: 0.1 },
  allowDcOffset = true,
  label = 'Continuous-Time Signal Generator',
  showSamplingControl = false,
}: CtSignalControlsProps) {
  const t = config.signalType;
  const showFreq =
    t === 'cosine' ||
    t === 'sine' ||
    t === 'square' ||
    t === 'triangle' ||
    t === 'sawtooth' ||
    t === 'composite' ||
    t === 'expression';
  const showPhase =
    t === 'cosine' ||
    t === 'sine' ||
    t === 'square' ||
    t === 'triangle' ||
    t === 'sawtooth' ||
    t === 'composite' ||
    t === 'expression';
  const showTimeShift =
    t === 'step' ||
    t === 'impulse' ||
    t === 'rect' ||
    t === 'ramp' ||
    t === 'exponential' ||
    t === 'expression';

  const exprValidation =
    t === 'expression' ? getValidatedCTExpression(config.expressionText) : null;

  return (
    <div className="space-y-3 border-t border-slate-100 pt-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          {label}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1 xl:grid-cols-3">
        {ALL_CT_WAVEFORMS.map((wf) => (
          <button
            key={wf.id}
            type="button"
            onClick={() => onChange({ ...config, signalType: wf.id })}
            className={`rounded px-1.5 py-1.5 text-center text-[11px] font-medium leading-tight transition-colors whitespace-normal break-words ${
              config.signalType === wf.id
                ? 'bg-white text-blue-700 font-semibold shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {wf.label}
          </button>
        ))}
      </div>

      {t === 'expression' && (
        <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-[11px] font-semibold text-slate-700">
              Custom Expression x(t)
            </span>
            <span className="font-mono text-[10px] text-slate-500">
              Vars: t, A, f, phi, pi, e
            </span>
          </div>
          <input
            type="text"
            value={config.expressionText ?? 'A * sin(2 * pi * f * t) + 0.4 * cos(6 * pi * f * t)'}
            onChange={(e) => onChange({ ...config, expressionText: e.target.value })}
            placeholder="e.g. A * sin(2*pi*f*t) + 0.5*cos(6*pi*f*t)"
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
          />
          <div className="flex flex-wrap gap-1">
            {EXPRESSION_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => onChange({ ...config, expressionText: p.expr })}
                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700"
              >
                {p.label}
              </button>
            ))}
          </div>
          {exprValidation?.error && (
            <div className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">
              {exprValidation.error}
            </div>
          )}
        </div>
      )}

      <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-slate-700 break-words">
        {formatCtMessageEquation(config)}
      </div>

      <ControlSlider
        label="Amplitude (A)"
        value={config.amplitude}
        min={amplitudeRange.min}
        max={amplitudeRange.max}
        step={amplitudeRange.step}
        unit="V"
        decimals={2}
        onChange={(v) => onChange({ ...config, amplitude: v })}
      />

      {showFreq && (
        <ControlSlider
          label="Frequency (f)"
          value={Math.min(freqRange.max, Math.max(freqRange.min, config.frequencyHz))}
          min={freqRange.min}
          max={freqRange.max}
          step={freqRange.step}
          unit="Hz"
          decimals={0}
          onChange={(v) => onChange({ ...config, frequencyHz: v })}
        />
      )}

      {showPhase && (
        <ControlSlider
          label="Phase (φ)"
          value={config.phaseDeg}
          min={-180}
          max={180}
          step={5}
          unit="°"
          decimals={0}
          onChange={(v) => onChange({ ...config, phaseDeg: v })}
        />
      )}

      {showTimeShift && (
        <ControlSlider
          label="Time Shift (t₀)"
          value={config.timeShiftSec}
          min={-0.15}
          max={0.15}
          step={0.01}
          unit="s"
          decimals={2}
          onChange={(v) => onChange({ ...config, timeShiftSec: v })}
        />
      )}

      {t === 'exponential' && (
        <div className="space-y-2.5">
          <ControlSlider
            label="Exponential Rate (a)"
            value={config.expRate}
            min={-25}
            max={10}
            step={0.5}
            unit="1/s"
            decimals={1}
            onChange={(v) => onChange({ ...config, expRate: v })}
          />
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={config.causalExponential}
              onChange={(e) =>
                onChange({ ...config, causalExponential: e.target.checked })
              }
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Causal u(t − t₀) gating</span>
          </label>
        </div>
      )}

      {t === 'rect' && (
        <ControlSlider
          label="Pulse Width (τ)"
          value={config.pulseWidthSec}
          min={0.02}
          max={0.35}
          step={0.01}
          unit="s"
          decimals={2}
          onChange={(v) => onChange({ ...config, pulseWidthSec: v })}
        />
      )}

      {t === 'impulse' && (
        <ControlSlider
          label="Impulse Width (ε)"
          value={config.impulseWidthSec}
          min={0.005}
          max={0.04}
          step={0.002}
          unit="s"
          decimals={3}
          onChange={(v) => onChange({ ...config, impulseWidthSec: v })}
        />
      )}

      {t === 'composite' && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 space-y-2.5">
          <div className="text-[11px] font-semibold text-slate-700">
            Second Composite Tone
          </div>
          <ControlSlider
            label="Tone 2 Amplitude"
            value={config.comp2Amplitude}
            min={0.1}
            max={2.5}
            step={0.1}
            unit="V"
            decimals={2}
            onChange={(v) => onChange({ ...config, comp2Amplitude: v })}
          />
          <ControlSlider
            label="Tone 2 Frequency"
            value={Math.min(freqRange.max * 1.5, Math.max(freqRange.min, config.comp2FrequencyHz))}
            min={freqRange.min}
            max={Math.round(freqRange.max * 1.5)}
            step={freqRange.step}
            unit="Hz"
            decimals={0}
            onChange={(v) => onChange({ ...config, comp2FrequencyHz: v })}
          />
        </div>
      )}

      {allowDcOffset && (
        <ControlSlider
          label="DC Offset (C)"
          value={config.dcOffset}
          min={-1.5}
          max={1.5}
          step={0.1}
          unit="V"
          decimals={2}
          onChange={(v) => onChange({ ...config, dcOffset: v })}
        />
      )}

      {showSamplingControl && (
        <ControlSlider
          label="Sampling Frequency (fs)"
          value={config.samplingRateHz ?? 2000}
          min={200}
          max={8000}
          step={100}
          unit="Hz"
          decimals={0}
          onChange={(v) => onChange({ ...config, samplingRateHz: v })}
        />
      )}
    </div>
  );
}
