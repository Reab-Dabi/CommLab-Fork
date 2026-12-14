/**
 * Canonical Signal Visualization Color Palette (Part 7)
 * Applied consistently across time-domain, frequency-domain, receiver-stage,
 * comparison charts, legends, and tooltips.
 */
export const SIGNAL_COLORS = {
  originalMessage: '#7c3aed', // Purple
  transmittedSignal: '#2563eb', // Blue
  channelOutput: '#ea580c', // Orange
  noise: '#dc2626', // Red
  recoveredSignal: '#059669', // Green
  localOscillator: '#0d9488', // Teal
  ifSignal: '#0e7490', // Dark cyan
  // Supporting neutral / analytical tones
  secondaryAccent: '#4f46e5',
  filterResponse: '#475569',
} as const;

export const SIGNAL_FILLS = {
  originalMessage: 'rgba(124, 58, 237, 0.10)',
  transmittedSignal: 'rgba(37, 99, 235, 0.10)',
  channelOutput: 'rgba(234, 88, 12, 0.10)',
  noise: 'rgba(220, 38, 38, 0.08)',
  recoveredSignal: 'rgba(5, 150, 105, 0.10)',
  localOscillator: 'rgba(13, 148, 136, 0.10)',
  ifSignal: 'rgba(14, 116, 144, 0.12)',
} as const;
