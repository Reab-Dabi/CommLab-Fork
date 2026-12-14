/**
 * Canonical Signal Visualization Color Palette (Part 7)
 * Applied consistently across time-domain, frequency-domain, receiver-stage,
 * comparison charts, legends, and tooltips.
 */
export const SIGNAL_COLORS = {
  originalMessage: '#7c3aed', // Vivid Purple (Original baseband signal)
  transmittedSignal: '#2563eb', // Royal Blue (Transmitted RF / modulated signal)
  sampledSignal: '#db2777', // Crimson Magenta (Discrete sampled sequence & spectrum)
  channelOutput: '#ea580c', // Vivid Orange (Channel output signal)
  noise: '#dc2626', // Crimson Red (Noise, error & aliasing distortion)
  recoveredSignal: '#059669', // Emerald Green (Recovered / reconstructed signal)
  localOscillator: '#0891b2', // Bright Cyan (Local oscillator & Hilbert quadrature)
  ifSignal: '#d97706', // Warm Amber (IF stage & instantaneous frequency)
  // Supporting neutral / analytical tones
  secondaryAccent: '#6366f1',
  filterResponse: '#64748b',
} as const;

export const SIGNAL_FILLS = {
  originalMessage: 'rgba(124, 58, 237, 0.11)',
  transmittedSignal: 'rgba(37, 99, 235, 0.11)',
  sampledSignal: 'rgba(219, 39, 119, 0.11)',
  channelOutput: 'rgba(234, 88, 12, 0.11)',
  noise: 'rgba(220, 38, 38, 0.09)',
  recoveredSignal: 'rgba(5, 150, 105, 0.11)',
  localOscillator: 'rgba(8, 145, 178, 0.11)',
  ifSignal: 'rgba(217, 119, 6, 0.12)',
} as const;
