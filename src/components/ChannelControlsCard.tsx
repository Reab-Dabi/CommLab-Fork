import { BOLTZMANN_K, type ChannelMode } from '../dsp/channel';
import { ControlSlider } from './ControlSlider';

export interface ChannelControlsCardProps {
  channelMode: ChannelMode;
  onChannelModeChange: (mode: ChannelMode) => void;
  channelGain: number;
  onChannelGainChange: (gain: number) => void;
  showGainDbControl?: boolean;
  noiseEnabled: boolean;
  onNoiseEnabledChange: (enabled: boolean) => void;
  channelSnrDb: number;
  onChannelSnrDbChange: (snrDb: number) => void;
  bandwidthLimitEnabled: boolean;
  onBandwidthLimitEnabledChange: (enabled: boolean) => void;
  channelBandwidthHz: number;
  onChannelBandwidthHzChange: (bwHz: number) => void;
  bwMinHz?: number;
  bwMaxHz?: number;
  bwStepHz?: number;
  phaseDistortionDeg: number;
  onPhaseDistortionDegChange: (deg: number) => void;
  showFreqOffset?: boolean;
  freqOffsetHz?: number;
  onFreqOffsetHzChange?: (hz: number) => void;
  freqOffsetMaxHz?: number;
  freqSelectiveEnabled: boolean;
  onFreqSelectiveEnabledChange: (enabled: boolean) => void;
  freqSelectiveTiltDb: number;
  onFreqSelectiveTiltDbChange: (db: number) => void;
  freqSelectiveNotchDepthDb?: number;
  onFreqSelectiveNotchDepthDbChange?: (db: number) => void;
  // Extended multi-noise controls (optional for full backward compatibility)
  showMultiNoise?: boolean;
  awgnMode?: 'snr' | 'power';
  onAwgnModeChange?: (mode: 'snr' | 'power') => void;
  awgnPowerW?: number;
  onAwgnPowerWChange?: (powerW: number) => void;
  thermalNoiseEnabled?: boolean;
  onThermalNoiseEnabledChange?: (enabled: boolean) => void;
  temperatureK?: number;
  onTemperatureKChange?: (tempK: number) => void;
  noiseBandwidthHz?: number;
  onNoiseBandwidthHzChange?: (bwHz: number) => void;
  thermalPreampGainDb?: number;
  onThermalPreampGainDbChange?: (gainDb: number) => void;
  impulseNoiseEnabled?: boolean;
  onImpulseNoiseEnabledChange?: (enabled: boolean) => void;
  impulseAmplitude?: number;
  onImpulseAmplitudeChange?: (amp: number) => void;
  impulseRatePerSec?: number;
  onImpulseRatePerSecChange?: (rate: number) => void;
  impulseDurationMs?: number;
  onImpulseDurationMsChange?: (durMs: number) => void;
  narrowbandInterfererEnabled?: boolean;
  onNarrowbandInterfererEnabledChange?: (enabled: boolean) => void;
  narrowbandFreqHz?: number;
  onNarrowbandFreqHzChange?: (freqHz: number) => void;
  narrowbandFreqMaxHz?: number;
  narrowbandAmplitude?: number;
  onNarrowbandAmplitudeChange?: (amp: number) => void;
  narrowbandPhaseDeg?: number;
  onNarrowbandPhaseDegChange?: (deg: number) => void;
}

export function ChannelControlsCard({
  channelMode,
  onChannelModeChange,
  channelGain,
  onChannelGainChange,
  showGainDbControl = false,
  noiseEnabled,
  onNoiseEnabledChange,
  channelSnrDb,
  onChannelSnrDbChange,
  bandwidthLimitEnabled,
  onBandwidthLimitEnabledChange,
  channelBandwidthHz,
  onChannelBandwidthHzChange,
  bwMinHz = 5,
  bwMaxHz = 4000,
  bwStepHz = 5,
  phaseDistortionDeg,
  onPhaseDistortionDegChange,
  showFreqOffset = false,
  freqOffsetHz = 0,
  onFreqOffsetHzChange,
  freqOffsetMaxHz = 100,
  freqSelectiveEnabled,
  onFreqSelectiveEnabledChange,
  freqSelectiveTiltDb,
  onFreqSelectiveTiltDbChange,
  freqSelectiveNotchDepthDb = 0,
  onFreqSelectiveNotchDepthDbChange,
  showMultiNoise = false,
  awgnMode = 'snr',
  onAwgnModeChange,
  awgnPowerW = 0.01,
  onAwgnPowerWChange,
  thermalNoiseEnabled = false,
  onThermalNoiseEnabledChange,
  temperatureK = 290,
  onTemperatureKChange,
  noiseBandwidthHz = 500,
  onNoiseBandwidthHzChange,
  thermalPreampGainDb = 110,
  onThermalPreampGainDbChange,
  impulseNoiseEnabled = false,
  onImpulseNoiseEnabledChange,
  impulseAmplitude = 1.2,
  onImpulseAmplitudeChange,
  impulseRatePerSec = 15,
  onImpulseRatePerSecChange,
  impulseDurationMs = 1.5,
  onImpulseDurationMsChange,
  narrowbandInterfererEnabled = false,
  onNarrowbandInterfererEnabledChange,
  narrowbandFreqHz = 430,
  onNarrowbandFreqHzChange,
  narrowbandFreqMaxHz = 4000,
  narrowbandAmplitude = 0.35,
  onNarrowbandAmplitudeChange,
  narrowbandPhaseDeg = 0,
  onNarrowbandPhaseDegChange,
}: ChannelControlsCardProps) {
  const isIdeal = channelMode === 'ideal';
  const thermalPowerW = BOLTZMANN_K * Math.max(1, temperatureK) * Math.max(1, noiseBandwidthHz);
  const thermalDbm = 10 * Math.log10(Math.max(1e-30, thermalPowerW)) + 30;

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
          Channel Model
        </span>
        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
          <button
            type="button"
            onClick={() => onChannelModeChange('ideal')}
            className={`whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-medium transition ${
              isIdeal
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Ideal Channel
          </button>
          <button
            type="button"
            onClick={() => onChannelModeChange('impaired')}
            className={`whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-medium transition ${
              !isIdeal
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Impaired Channel
          </button>
        </div>
      </div>

      {isIdeal ? (
        <p className="text-xs leading-relaxed text-slate-600">
          Ideal lossless channel active: unity gain (<span className="font-mono">g = 1.0</span>), zero
          additive noise, flat phase response, and unlimited passband bandwidth.
        </p>
      ) : (
        <div className="space-y-3">
          {showGainDbControl ? (
            <ControlSlider
              label="Channel Gain / Attenuation (dB)"
              value={Number((20 * Math.log10(Math.max(0.05, channelGain))).toFixed(1))}
              min={-26}
              max={6}
              step={0.5}
              unit="dB"
              decimals={1}
              helperText={`Linear g = ${channelGain.toFixed(3)} V/V (${channelGain < 0.99 ? 'Attenuation' : channelGain > 1.01 ? 'Amplification' : 'Unity'})`}
              onChange={(db) => onChannelGainChange(Number(Math.pow(10, db / 20).toFixed(4)))}
            />
          ) : (
            <ControlSlider
              label="Channel Gain / Attenuation (g)"
              value={channelGain}
              min={0.05}
              max={2.0}
              step={0.05}
              unit="V/V"
              decimals={2}
              helperText={channelGain < 1 ? 'Attenuation' : channelGain > 1 ? 'Amplification' : 'Unity'}
              onChange={onChannelGainChange}
            />
          )}

          {/* AWGN */}
          <div className="space-y-2 border-t border-slate-200 pt-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700">
              <span>AWGN Noise n_awgn(t)</span>
              <input
                type="checkbox"
                checked={noiseEnabled}
                onChange={(e) => onNoiseEnabledChange(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
            </label>
            {noiseEnabled && (
              <div className="space-y-2">
                {showMultiNoise && onAwgnModeChange && (
                  <div className="grid grid-cols-2 gap-1 rounded border border-slate-200 bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => onAwgnModeChange('snr')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        awgnMode === 'snr'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Target SNR (dB)
                    </button>
                    <button
                      type="button"
                      onClick={() => onAwgnModeChange('power')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        awgnMode === 'power'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Noise Power (W)
                    </button>
                  </div>
                )}

                {(!showMultiNoise || awgnMode === 'snr') && (
                  <ControlSlider
                    label="Channel SNR"
                    value={channelSnrDb}
                    min={-5}
                    max={45}
                    step={0.5}
                    unit="dB"
                    decimals={1}
                    onChange={onChannelSnrDbChange}
                  />
                )}

                {showMultiNoise && awgnMode === 'power' && onAwgnPowerWChange && (
                  <ControlSlider
                    label="AWGN Variance (σ²)"
                    value={awgnPowerW}
                    min={0.0005}
                    max={0.5}
                    step={0.0005}
                    unit="W"
                    decimals={4}
                    onChange={onAwgnPowerWChange}
                  />
                )}
              </div>
            )}
          </div>

          {/* Thermal Noise (N = k * T * B) */}
          {showMultiNoise && onThermalNoiseEnabledChange && (
            <div className="space-y-2 border-t border-slate-200 pt-2.5">
              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700">
                <span>Thermal Noise (N = k·T·B)</span>
                <input
                  type="checkbox"
                  checked={thermalNoiseEnabled}
                  onChange={(e) => onThermalNoiseEnabledChange(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
              </label>
              <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[10px] text-slate-600 tabular-nums">
                N = kTB = {thermalPowerW.toExponential(3)} W ({thermalDbm.toFixed(1)} dBm)
              </div>
              {thermalNoiseEnabled && (
                <div className="space-y-2">
                  {onTemperatureKChange && (
                    <ControlSlider
                      label="Noise Temperature (T)"
                      value={temperatureK}
                      min={10}
                      max={2000}
                      step={10}
                      unit="K"
                      decimals={0}
                      onChange={onTemperatureKChange}
                    />
                  )}
                  {onNoiseBandwidthHzChange && (
                    <ControlSlider
                      label="Noise Bandwidth (B)"
                      value={noiseBandwidthHz}
                      min={10}
                      max={Math.max(5000, bwMaxHz)}
                      step={10}
                      unit="Hz"
                      decimals={0}
                      onChange={onNoiseBandwidthHzChange}
                    />
                  )}
                  {onThermalPreampGainDbChange && (
                    <ControlSlider
                      label="Thermal Floor Preamp Gain"
                      value={thermalPreampGainDb}
                      min={0}
                      max={170}
                      step={2}
                      unit="dB"
                      decimals={0}
                      helperText="Scales kTB to V"
                      onChange={onThermalPreampGainDbChange}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Impulse Noise */}
          {showMultiNoise && onImpulseNoiseEnabledChange && (
            <div className="space-y-2 border-t border-slate-200 pt-2.5">
              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700">
                <span>Impulse Noise Bursts</span>
                <input
                  type="checkbox"
                  checked={impulseNoiseEnabled}
                  onChange={(e) => onImpulseNoiseEnabledChange(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
              </label>
              {impulseNoiseEnabled && (
                <div className="space-y-2">
                  {onImpulseAmplitudeChange && (
                    <ControlSlider
                      label="Impulse Peak Amplitude"
                      value={impulseAmplitude}
                      min={0.1}
                      max={5.0}
                      step={0.1}
                      unit="V"
                      decimals={1}
                      onChange={onImpulseAmplitudeChange}
                    />
                  )}
                  {onImpulseRatePerSecChange && (
                    <ControlSlider
                      label="Impulse Rate"
                      value={impulseRatePerSec}
                      min={1}
                      max={100}
                      step={1}
                      unit="pulses/s"
                      decimals={0}
                      onChange={onImpulseRatePerSecChange}
                    />
                  )}
                  {onImpulseDurationMsChange && (
                    <ControlSlider
                      label="Impulse Duration"
                      value={impulseDurationMs}
                      min={0.2}
                      max={10.0}
                      step={0.2}
                      unit="ms"
                      decimals={1}
                      onChange={onImpulseDurationMsChange}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Narrowband Interference */}
          {showMultiNoise && onNarrowbandInterfererEnabledChange && (
            <div className="space-y-2 border-t border-slate-200 pt-2.5">
              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700">
                <span>Narrowband Interference</span>
                <input
                  type="checkbox"
                  checked={narrowbandInterfererEnabled}
                  onChange={(e) => onNarrowbandInterfererEnabledChange(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
              </label>
              {narrowbandInterfererEnabled && (
                <div className="space-y-2">
                  {onNarrowbandFreqHzChange && (
                    <ControlSlider
                      label="Interferer Frequency (f_int)"
                      value={Math.min(narrowbandFreqMaxHz, Math.max(10, narrowbandFreqHz))}
                      min={10}
                      max={narrowbandFreqMaxHz}
                      step={5}
                      unit="Hz"
                      decimals={0}
                      onChange={onNarrowbandFreqHzChange}
                    />
                  )}
                  {onNarrowbandAmplitudeChange && (
                    <ControlSlider
                      label="Interferer Amplitude (A_int)"
                      value={narrowbandAmplitude}
                      min={0.05}
                      max={3.0}
                      step={0.05}
                      unit="V"
                      decimals={2}
                      onChange={onNarrowbandAmplitudeChange}
                    />
                  )}
                  {onNarrowbandPhaseDegChange && (
                    <ControlSlider
                      label="Interferer Phase (φ_int)"
                      value={narrowbandPhaseDeg}
                      min={-180}
                      max={180}
                      step={15}
                      unit="deg"
                      decimals={0}
                      onChange={onNarrowbandPhaseDegChange}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Bandwidth Limitation */}
          <div className="space-y-2 border-t border-slate-200 pt-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700">
              <span>Bandwidth Limitation B_ch</span>
              <input
                type="checkbox"
                checked={bandwidthLimitEnabled}
                onChange={(e) => onBandwidthLimitEnabledChange(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
            </label>
            {bandwidthLimitEnabled && (
              <ControlSlider
                label="Channel Bandwidth (B_ch)"
                value={Math.min(bwMaxHz, Math.max(bwMinHz, channelBandwidthHz))}
                min={bwMinHz}
                max={bwMaxHz}
                step={bwStepHz}
                unit="Hz"
                decimals={bwStepHz < 1 ? 1 : 0}
                onChange={onChannelBandwidthHzChange}
              />
            )}
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-2.5">
            <ControlSlider
              label="Phase Distortion (Δθ_ch)"
              value={phaseDistortionDeg}
              min={-180}
              max={180}
              step={1}
              unit="deg"
              decimals={0}
              onChange={onPhaseDistortionDegChange}
            />

            {showFreqOffset && onFreqOffsetHzChange && (
              <ControlSlider
                label="Carrier Frequency Drift (Δf_ch)"
                value={freqOffsetHz}
                min={-freqOffsetMaxHz}
                max={freqOffsetMaxHz}
                step={1}
                unit="Hz"
                decimals={0}
                onChange={onFreqOffsetHzChange}
              />
            )}
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700">
              <span>Frequency-Selective Fading / Tilt</span>
              <input
                type="checkbox"
                checked={freqSelectiveEnabled}
                onChange={(e) => onFreqSelectiveEnabledChange(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
            </label>
            {freqSelectiveEnabled && (
              <>
                <ControlSlider
                  label="Passband Spectral Tilt"
                  value={freqSelectiveTiltDb}
                  min={-12}
                  max={12}
                  step={0.5}
                  unit="dB"
                  decimals={1}
                  onChange={onFreqSelectiveTiltDbChange}
                />
                {onFreqSelectiveNotchDepthDbChange && (
                  <ControlSlider
                    label="Multipath Notch Depth"
                    value={freqSelectiveNotchDepthDb}
                    min={0}
                    max={24}
                    step={0.5}
                    unit="dB"
                    decimals={1}
                    onChange={onFreqSelectiveNotchDepthDbChange}
                  />
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
