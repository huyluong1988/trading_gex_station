'use client';

import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
} from 'lightweight-charts';
import type {
  CandlestickData,
  HistogramData,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import { useEffect, useRef } from 'react';

import { STRUCTURE_LINES } from '@/components/StructureToolbar';
import type { GexData, MarketStructureKey, OhlcBar } from '@/types/gex';

interface GexChartProps {
  bars: OhlcBar[];
  gex: GexData;
  enabledStructure: Record<MarketStructureKey, boolean>;
  onCrosshairBar?: (bar: OhlcBar | null) => void;
}

const NY_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatEtTime(time: Time): string {
  if (typeof time === 'number') {
    return NY_TIME_FORMATTER.format(new Date(time * 1000));
  }
  if (typeof time === 'string') {
    return time;
  }
  return `${time.year}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}`;
}

export function GexChart({
  bars,
  gex,
  enabledStructure,
  onCrosshairBar,
}: GexChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const barsByTimeRef = useRef<Map<number, OhlcBar>>(new Map());
  const onCrosshairRef = useRef(onCrosshairBar);

  useEffect(() => {
    onCrosshairRef.current = onCrosshairBar;
  }, [onCrosshairBar]);

  // 1. Create chart & series once on mount, clean up on unmount.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#090c12' },
        textColor: '#94a3b8',
        fontFamily:
          'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 11,
        attributionLogo: true,
      },
      grid: {
        vertLines: { color: '#131926' },
        horzLines: { color: '#131926' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: '#334155',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1e293b',
        },
        horzLine: {
          color: '#334155',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1e293b',
        },
      },
      rightPriceScale: {
        borderColor: '#1e293b',
        scaleMargins: {
          top: 0.08,
          bottom: 0.16,
        },
      },
      timeScale: {
        borderColor: '#1e293b',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 9,
        tickMarkFormatter: (time: Time) => formatEtTime(time),
      },
      localization: {
        timeFormatter: (time: Time) => `${formatEtTime(time)} ET`,
        priceFormatter: (price: number) => `$${price.toFixed(2)}`,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#f43f5e',
      priceFormat: {
        type: 'price',
        precision: 2,
        minMove: 0.01,
      },
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      lastValueVisible: false,
      priceLineVisible: false,
    });

    volumeSeries.priceScale().applyOptions({
      scaleMargins: {
        top: 0.86,
        bottom: 0,
      },
    });

    chart.subscribeCrosshairMove((param) => {
      if (!onCrosshairRef.current) return;
      if (!param.time || typeof param.time !== 'number') {
        onCrosshairRef.current(null);
        return;
      }
      const matched = barsByTimeRef.current.get(param.time) ?? null;
      onCrosshairRef.current(matched);
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    return () => {
      priceLinesRef.current = [];
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      chartRef.current = null;
      chart.remove();
    };
  }, []);

  // 2. Update candlestick & volume data when symbol/timeframe/bars change.
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const chart = chartRef.current;
    if (!candleSeries || !volumeSeries || !chart) return;

    const lookup = new Map<number, OhlcBar>();
    const candleData: CandlestickData<Time>[] = [];
    const volumeData: HistogramData<Time>[] = [];

    for (const bar of bars) {
      lookup.set(bar.time, bar);
      const t = bar.time as UTCTimestamp;
      candleData.push({
        time: t,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
      });
      volumeData.push({
        time: t,
        value: bar.volume,
        color:
          bar.close >= bar.open
            ? 'rgba(16, 185, 129, 0.22)'
            : 'rgba(244, 63, 94, 0.22)',
      });
    }

    barsByTimeRef.current = lookup;
    candleSeries.setData(candleData);
    volumeSeries.setData(volumeData);
    chart.timeScale().fitContent();
  }, [bars]);

  // 3. Re-sync GEX & toggleable market structure horizontal price lines.
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    // Clear existing lines before re-adding to avoid stale duplicates.
    for (const line of priceLinesRef.current) {
      candleSeries.removePriceLine(line);
    }
    priceLinesRef.current = [];

    const nextLines: IPriceLine[] = [];
    const { cw_0dte, cw_all, zero_gamma, pw_0dte } = gex.levels;

    const sameCallWall = Math.abs(cw_0dte - cw_all) < 0.01;

    // Call Wall 0DTE (cyan/emerald solid)
    nextLines.push(
      candleSeries.createPriceLine({
        price: cw_0dte,
        color: '#22d3ee',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: sameCallWall ? 'CW 0DTE / ALL' : 'CW 0DTE',
      }),
    );

    // Call Wall ALL (emerald dashed when distinct from 0DTE)
    if (!sameCallWall) {
      nextLines.push(
        candleSeries.createPriceLine({
          price: cw_all,
          color: '#34d399',
          lineWidth: 1,
          lineStyle: LineStyle.LargeDashed,
          axisLabelVisible: true,
          title: 'CW ALL',
        }),
      );
    }

    // Zero Gamma / Gamma Flip (amber dashed regime boundary)
    nextLines.push(
      candleSeries.createPriceLine({
        price: zero_gamma,
        color: '#f59e0b',
        lineWidth: 2,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'γ SWITCH',
      }),
    );

    // Put Wall 0DTE (rose/red solid)
    nextLines.push(
      candleSeries.createPriceLine({
        price: pw_0dte,
        color: '#fb7185',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: 'PW 0DTE',
      }),
    );

    // Toggleable Market Structure lines
    for (const meta of STRUCTURE_LINES) {
      if (!enabledStructure[meta.key]) continue;
      const price = gex.market_structure[meta.key];
      nextLines.push(
        candleSeries.createPriceLine({
          price,
          color: meta.color,
          lineWidth: 1,
          lineStyle: meta.key === 'open' ? LineStyle.Dashed : LineStyle.Dotted,
          axisLabelVisible: true,
          title: meta.label,
        }),
      );
    }

    priceLinesRef.current = nextLines;
  }, [gex, enabledStructure]);

  return (
    <div className="relative h-full w-full flex-1 overflow-hidden">
      <div
        ref={containerRef}
        className="h-full w-full"
        aria-label={`${gex.symbol} intraday candlestick chart with GEX levels`}
      />
    </div>
  );
}
