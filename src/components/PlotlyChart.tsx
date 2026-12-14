import { useEffect, useRef } from 'react';
import Plotly from 'plotly.js-dist-min';
import type { Config, Data, Layout } from 'plotly.js';

interface PlotlyChartProps {
  data: Data[];
  layout: Partial<Layout>;
  className?: string;
  height?: number;
}

function wrapChartTitle(rawTitle: string, maxChars = 58): { text: string; lines: number } {
  if (!rawTitle || rawTitle.includes('<br>')) {
    const lines = rawTitle ? rawTitle.split('<br>').length : 0;
    return { text: rawTitle, lines };
  }
  if (rawTitle.length <= maxChars) {
    return { text: rawTitle, lines: 1 };
  }
  const words = rawTitle.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return { text: lines.join('<br>'), lines: lines.length };
}

export function PlotlyChart({
  data,
  layout,
  className = '',
  height = 340,
}: PlotlyChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const titleObj =
      typeof layout.title === 'object' && layout.title !== null
        ? layout.title
        : typeof layout.title === 'string'
          ? { text: layout.title }
          : {};

    const rawTitleText = typeof titleObj.text === 'string' ? titleObj.text : '';
    const wrappedTitle = wrapChartTitle(rawTitleText, 58);
    const hasTitle = Boolean(rawTitleText);
    const hasLegend =
      (layout as Record<string, any>).showlegend !== false &&
      ((layout as Record<string, any>).showlegend === true || data.some((tr) => (tr as any).showlegend !== false && Boolean(tr.name)));
    const hasSecondaryY = Boolean(layout.yaxis2);

    const computedTopMargin = hasTitle
      ? hasLegend
        ? wrappedTitle.lines > 1
          ? 96
          : 78
        : wrappedTitle.lines > 1
          ? 64
          : 48
      : hasLegend
        ? 46
        : 24;

    const customMargin = layout.margin ?? {};

    const mergedLayout: Partial<Layout> = {
      autosize: true,
      height,
      paper_bgcolor: '#ffffff',
      plot_bgcolor: '#f8fafc',
      font: {
        family: 'DM Sans, ui-sans-serif, system-ui, sans-serif',
        size: 12,
        color: '#334155',
      },
      hovermode: 'closest',
      ...layout,
      margin: {
        l: 62,
        r: hasSecondaryY ? 68 : 22,
        t: computedTopMargin,
        b: 52,
        ...customMargin,
      },
      title: hasTitle
        ? {
            font: {
              family: 'Plus Jakarta Sans, ui-sans-serif, system-ui, sans-serif',
              size: 13.5,
              color: '#0f172a',
            },
            x: 0.01,
            xanchor: 'left',
            y: 0.97,
            yref: 'container',
            yanchor: 'top',
            ...titleObj,
            text: wrappedTitle.text,
          }
        : undefined,
      xaxis: {
        gridcolor: '#e2e8f0',
        zerolinecolor: '#cbd5e1',
        linecolor: '#cbd5e1',
        mirror: true,
        automargin: true,
        tickfont: { family: 'IBM Plex Mono, monospace', size: 11, color: '#475569' },
        title: layout.xaxis?.title,
        ...layout.xaxis,
      },
      yaxis: {
        gridcolor: '#e2e8f0',
        zerolinecolor: '#cbd5e1',
        linecolor: '#cbd5e1',
        mirror: true,
        automargin: true,
        tickfont: { family: 'IBM Plex Mono, monospace', size: 11, color: '#475569' },
        title: layout.yaxis?.title,
        ...layout.yaxis,
      },
      ...(hasSecondaryY
        ? {
            yaxis2: {
              automargin: true,
              tickfont: { family: 'IBM Plex Mono, monospace', size: 10.5, color: '#475569' },
              ...layout.yaxis2,
            },
          }
        : {}),
      legend: {
        orientation: 'h',
        yanchor: 'bottom',
        y: 1.02,
        xanchor: 'left',
        x: 0,
        bgcolor: 'rgba(255,255,255,0.9)',
        font: { size: 11, color: '#334155' },
        ...layout.legend,
      },
    };

    const config: Partial<Config> = {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: ['select2d', 'lasso2d', 'autoScale2d'],
      scrollZoom: false,
    };

    void Plotly.react(el, data, mergedLayout, config);

    const observer = new ResizeObserver(() => {
      if (el) {
        Plotly.Plots.resize(el);
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [data, layout, height]);

  useEffect(() => {
    const el = containerRef.current;
    return () => {
      if (el) {
        Plotly.purge(el);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`w-full overflow-hidden rounded-lg border border-slate-200 bg-white ${className}`}
      style={{ minHeight: height }}
    />
  );
}
