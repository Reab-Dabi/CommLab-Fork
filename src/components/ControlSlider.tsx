import { useId } from 'react';

interface ControlSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  decimals?: number;
  disabled?: boolean;
  helperText?: string;
  onChange: (value: number) => void;
}

export function ControlSlider({
  label,
  value,
  min,
  max,
  step,
  unit,
  decimals = 2,
  disabled = false,
  helperText,
  onChange,
}: ControlSliderProps) {
  const inputId = useId();
  const formatted = Number.isInteger(step) && decimals === 0 ? value.toFixed(0) : value.toFixed(decimals);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <label
          htmlFor={inputId}
          className="min-w-0 flex-1 text-xs font-medium leading-snug text-slate-700 break-words"
        >
          {label}
        </label>
        <div className="flex items-center gap-1.5 shrink-0">
          <input
            type="number"
            aria-label={`${label} numeric value`}
            value={Number(formatted)}
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            onChange={(e) => {
              const parsed = parseFloat(e.target.value);
              if (!Number.isNaN(parsed)) {
                onChange(Math.min(max, Math.max(min, parsed)));
              }
            }}
            className="w-20 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-right font-mono text-xs font-medium text-slate-900 tabular-nums focus:border-blue-600 focus:bg-white focus:outline-none disabled:opacity-50"
          />
          <span className="min-w-8 shrink-0 whitespace-nowrap font-mono text-[11px] text-slate-500 text-left">
            {unit}
          </span>
        </div>
      </div>

      <input
        id={inputId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, value))}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="lab-slider w-full cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
      />

      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
        <span className="whitespace-nowrap">
          {min} {unit}
        </span>
        <span className="whitespace-nowrap">
          {max} {unit}
        </span>
      </div>

      {helperText && (
        <p className="text-[11px] leading-snug text-slate-500 break-words">{helperText}</p>
      )}
    </div>
  );
}
