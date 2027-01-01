'use client';

import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
} from 'lightweight-charts';
import type {
  CandlestickData,
  HistogramData,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  SeriesMarker,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import { useEffect, useRef, useState } from 'react';

import { STRUCTURE_LINES } from '@/components/StructureToolbar';
import { GexProfilePrimitive } from '@/lib/gexProfilePrimitive';
import { OrbBandPrimitive } from '@/lib/orbBandPrimitive';
import type {
  CandleTickBatch,
  GexData,
  GexProfileMode,
  MarketStructureKey,
  OhlcBar,
  StrikeGexPoint,
} from '@/types/gex';
import type { ClosedPaperTrade, PaperOptionPosition } from '@/types/paper';

interface GexChartProps {
  bars: OhlcBar[];
  latestUpdate: CandleTickBatch | null;
  orb5StartTime: number | null;
  gex: GexData;
  showGexProfile: boolean;
  gexProfileMode: GexProfileMode;
  enabledStructure: Record<MarketStructureKey, boolean>;
  openPositions: PaperOptionPosition[];
  closedTrades: ClosedPaperTrade[];
  onCrosshairBar?: (bar: OhlcBar | null) => void;
}

function snapToExistingBarTime(
  targetTime: number,
  sortedTimes: number[],
): number | null {
  if (sortedTimes.length === 0) return null;
  if (targetTime <= sortedTimes[0]) return sortedTimes[0];
  if (targetTime >= sortedTimes[sortedTimes.length - 1]) {
    return sortedTimes[sortedTimes.length - 1];
  }
  let best = sortedTimes[0];
  for (const t of sortedTimes) {
    if (t <= targetTime) {
      best = t;
    } else {
      break;
    }
  }
  return best;
}

function formatCompactDollars(value: number): string {
  const abs = Math.abs(value);
  const sign = value >= 0 ? '+' : '-';
  if (abs >= 1_000_000_000) {
    return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  }
  return `${sign}$${abs.toFixed(0)}`;
}

const NY_AXIS_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

const NY_CROSSHAIR_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZoneName: 'short',
});

function formatEstTime(time: Time, includeZone = false): string {
  if (typeof time === 'number') {
    const formatter = includeZone
      ? NY_CROSSHAIR_TIME_FORMATTER
      : NY_AXIS_TIME_FORMATTER;
    return formatter.format(new Date(time * 1000));
  }
  if (typeof time === 'string') {
    return time;
  }
  return `${time.year}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}`;
}

export function GexChart({
  bars,
  latestUpdate,
  orb5StartTime,
  gex,
  showGexProfile,
  gexProfileMode,
  enabledStructure,
  openPositions,
  closedTrades,
  onCrosshairBar,
}: GexChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const orbBandRef = useRef<OrbBandPrimitive | null>(null);
  const gexProfileRef = useRef<GexProfilePrimitive | null>(null);
  const seriesMarkersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const positionLinesRef = useRef<IPriceLine[]>([]);
  const barsByTimeRef = useRef<Map<number, OhlcBar>>(new Map());
  const activeProfileRef = useRef<StrikeGexPoint[]>([]);
  const showProfileRef = useRef<boolean>(showGexProfile);
  const lastBarTimeRef = useRef<number | null>(null);
  const onCrosshairRef = useRef(onCrosshairBar);

  const [hoveredStrikePoint, setHoveredStrikePoint] =
    useState<StrikeGexPoint | null>(null);

  useEffect(() => {
    onCrosshairRef.current = onCrosshairBar;
  }, [onCrosshairBar]);

  useEffect(() => {
    showProfileRef.current = showGexProfile;
    if (!showGexProfile) {
      setHoveredStrikePoint(null);
    }
  }, [showGexProfile]);

  // 1. Create chart, series, and ORB5 shaded band primitive once on mount.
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
        tickMarkFormatter: (time: Time) => formatEstTime(time, false),
      },
      localization: {
        timeFormatter: (time: Time) => formatEstTime(time, true),
        priceFormatter: (price: number) => `$${price.toFixed(2)}`,
      },
    });

    // White bullish candles, gray bearish candles
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#f8fafc',
      downColor: '#64748b',
      borderVisible: false,
      wickUpColor: '#f8fafc',
      wickDownColor: '#64748b',
      priceFormat: {
        type: 'price',
        precision: 2,
        minMove: 0.01,
      },
    });

    const orbBand = new OrbBandPrimitive({
      visible: false,
      high: 0,
      low: 0,
      startTime: null,
    });
    candleSeries.attachPrimitive(orbBand);

    const gexProfile = new GexProfilePrimitive({
      visible: false,
      points: [],
      hoveredStrike: null,
    });
    candleSeries.attachPrimitive(gexProfile);

    const seriesMarkers = createSeriesMarkers<Time>(candleSeries, []);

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
      // Update crosshair candle bar readout
      if (onCrosshairRef.current) {
        if (!param.time || typeof param.time !== 'number') {
          onCrosshairRef.current(null);
        } else {
          const matched = barsByTimeRef.current.get(param.time) ?? null;
          onCrosshairRef.current(matched);
        }
      }

      // Highlight nearest strike in the GEX profile on vertical pointer move
      if (!showProfileRef.current || !param.point || activeProfileRef.current.length === 0) {
        gexProfileRef.current?.setHoveredStrike(null);
        setHoveredStrikePoint(null);
        return;
      }

      const pointerPrice = candleSeries.coordinateToPrice(param.point.y);
      if (pointerPrice === null) {
        gexProfileRef.current?.setHoveredStrike(null);
        setHoveredStrikePoint(null);
        return;
      }

      let nearest: StrikeGexPoint | null = null;
      let minDist = Infinity;
      for (const pt of activeProfileRef.current) {
        const dist = Math.abs(pt.strike - pointerPrice);
        if (dist < minDist) {
          minDist = dist;
          nearest = pt;
        }
      }

      // Only snap when cursor is reasonably close to a strike (within $1.25)
      if (nearest && minDist <= 1.25) {
        gexProfileRef.current?.setHoveredStrike(nearest.strike);
        setHoveredStrikePoint(nearest);
      } else {
        gexProfileRef.current?.setHoveredStrike(null);
        setHoveredStrikePoint(null);
      }
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    orbBandRef.current = orbBand;
    gexProfileRef.current = gexProfile;
    seriesMarkersRef.current = seriesMarkers;

    return () => {
      seriesMarkers.setMarkers([]);
      candleSeries.detachPrimitive(gexProfile);
      candleSeries.detachPrimitive(orbBand);
      priceLinesRef.current = [];
      positionLinesRef.current = [];
      seriesMarkersRef.current = null;
      gexProfileRef.current = null;
      orbBandRef.current = null;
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
            ? 'rgba(248, 250, 252, 0.22)'
            : 'rgba(100, 116, 139, 0.28)',
      });
    }

    barsByTimeRef.current = lookup;
    lastBarTimeRef.current = bars.length > 0 ? bars[bars.length - 1].time : null;
    candleSeries.setData(candleData);
    volumeSeries.setData(volumeData);
    chart.timeScale().fitContent();
  }, [bars]);

  // 2b. Incrementally update the active candle / append rolled-over bars without resetting viewport.
  useEffect(() => {
    if (!latestUpdate || latestUpdate.bars.length === 0) return;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!candleSeries || !volumeSeries) return;

    const sorted = [...latestUpdate.bars].sort((a, b) => a.time - b.time);
    for (const bar of sorted) {
      if (lastBarTimeRef.current !== null && bar.time < lastBarTimeRef.current) {
        continue;
      }

      const t = bar.time as UTCTimestamp;
      candleSeries.update({
        time: t,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
      });
      volumeSeries.update({
        time: t,
        value: bar.volume,
        color:
          bar.close >= bar.open
            ? 'rgba(248, 250, 252, 0.22)'
            : 'rgba(100, 116, 139, 0.28)',
      });
      barsByTimeRef.current.set(bar.time, bar);
      lastBarTimeRef.current = bar.time;
    }
  }, [latestUpdate]);

  // 3. Re-sync GEX, market structure horizontal price lines, and shaded ORB5 band.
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

    // Call Wall 0DTE (cyan solid)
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

    // Put Wall 0DTE (rose solid)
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

    // Toggleable Market Structure lines (PDH / PDL / OPEN dashed; PMH / PML / ORB5 dotted)
    for (const meta of STRUCTURE_LINES) {
      if (!enabledStructure[meta.key]) continue;
      const price = gex.market_structure[meta.key];
      const lineStyle =
        meta.key === 'pdh' || meta.key === 'pdl' || meta.key === 'open'
          ? LineStyle.Dashed
          : LineStyle.Dotted;

      nextLines.push(
        candleSeries.createPriceLine({
          price,
          color: meta.color,
          lineWidth: 1,
          lineStyle,
          axisLabelVisible: true,
          title: meta.label,
        }),
      );
    }

    priceLinesRef.current = nextLines;

    // Update shaded ORB 5m band primitive (visible when both ORB5H and ORB5L are enabled)
    orbBandRef.current?.applyOptions({
      visible: enabledStructure.orb5h && enabledStructure.orb5l,
      high: gex.market_structure.orb5h,
      low: gex.market_structure.orb5l,
      startTime: orb5StartTime,
      fillColor: 'rgba(45, 212, 191, 0.11)',
      borderColor: 'rgba(45, 212, 191, 0.45)',
      labelColor: 'rgba(94, 234, 212, 0.85)',
      label: `ORB 5m  ${gex.market_structure.orb5l.toFixed(2)} – ${gex.market_structure.orb5h.toFixed(2)}`,
    });

    // Update horizontal Net GEX-by-strike profile primitive
    const activeProfile =
      gexProfileMode === '0dte' ? gex.profile_0dte : gex.profile_all;
    activeProfileRef.current = activeProfile;
    gexProfileRef.current?.applyOptions({
      visible: showGexProfile && activeProfile.length > 0,
      points: activeProfile,
      hoveredStrike: null,
    });
    setHoveredStrikePoint(null);
  }, [gex, enabledStructure, orb5StartTime, showGexProfile, gexProfileMode]);

  // 4. Sync on-chart paper position ENTRY / TP / SL horizontal lines and execution markers.
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const markersApi = seriesMarkersRef.current;
    if (!candleSeries || !markersApi) return;

    for (const line of positionLinesRef.current) {
      candleSeries.removePriceLine(line);
    }
    positionLinesRef.current = [];

    const nextPosLines: IPriceLine[] = [];
    for (const pos of openPositions) {
      const cp = pos.optionType === 'call' ? 'C' : 'P';
      const label = `${pos.strike.toFixed(0)}${cp} ×${pos.contracts}`;
      const isCall = pos.optionType === 'call';

      nextPosLines.push(
        candleSeries.createPriceLine({
          price: pos.entrySpot,
          color: isCall ? '#38bdf8' : '#fb7185',
          lineWidth: 2,
          lineStyle: LineStyle.LargeDashed,
          axisLabelVisible: true,
          title: `ENTRY ${label}`,
        }),
      );

      if (pos.targetSpot !== null) {
        nextPosLines.push(
          candleSeries.createPriceLine({
            price: pos.targetSpot,
            color: '#10b981',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: `TP ${label}`,
          }),
        );
      }

      if (pos.stopSpot !== null) {
        nextPosLines.push(
          candleSeries.createPriceLine({
            price: pos.stopSpot,
            color: '#f43f5e',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: `SL ${label}`,
          }),
        );
      }
    }
    positionLinesRef.current = nextPosLines;

    const sortedBarTimes = Array.from(barsByTimeRef.current.keys()).sort(
      (a, b) => a - b,
    );
    if (sortedBarTimes.length === 0) {
      markersApi.setMarkers([]);
      return;
    }

    const rawMarkers: Array<{ timeNum: number; marker: SeriesMarker<Time> }> = [];

    for (const pos of openPositions) {
      const snapped = snapToExistingBarTime(pos.entryTime, sortedBarTimes);
      if (snapped === null) continue;
      const isCall = pos.optionType === 'call';
      rawMarkers.push({
        timeNum: snapped,
        marker: {
          time: snapped as UTCTimestamp,
          position: isCall ? 'belowBar' : 'aboveBar',
          shape: isCall ? 'arrowUp' : 'arrowDown',
          color: isCall ? '#22d3ee' : '#fb7185',
          text: `BUY ${pos.strike.toFixed(0)}${isCall ? 'C' : 'P'}`,
        },
      });
    }

    // Show recent closed trades on the active session chart too
    for (const trade of closedTrades.slice(0, 15)) {
      const snappedEntry = snapToExistingBarTime(trade.entryTime, sortedBarTimes);
      if (snappedEntry !== null) {
        const isCall = trade.optionType === 'call';
        rawMarkers.push({
          timeNum: snappedEntry,
          marker: {
            time: snappedEntry as UTCTimestamp,
            position: isCall ? 'belowBar' : 'aboveBar',
            shape: isCall ? 'arrowUp' : 'arrowDown',
            color: isCall ? 'rgba(34, 211, 238, 0.7)' : 'rgba(251, 113, 133, 0.7)',
            text: `${trade.strike.toFixed(0)}${isCall ? 'C' : 'P'}`,
          },
        });
      }

      const snappedExit = snapToExistingBarTime(trade.exitTime, sortedBarTimes);
      if (snappedExit !== null) {
        const isWin = trade.pnlDollars >= 0;
        const sign = trade.pnlDollars >= 0 ? '+' : '-';
        rawMarkers.push({
          timeNum: snappedExit,
          marker: {
            time: snappedExit as UTCTimestamp,
            position: 'aboveBar',
            shape: 'circle',
            color: isWin ? '#10b981' : '#f43f5e',
            text: `${trade.exitReason} ${sign}$${Math.abs(trade.pnlDollars).toFixed(0)}`,
          },
        });
      }
    }

    rawMarkers.sort((a, b) => a.timeNum - b.timeNum);
    markersApi.setMarkers(rawMarkers.map((entry) => entry.marker));
  }, [openPositions, closedTrades, bars, latestUpdate]);

  return (
    <div className="relative h-full w-full flex-1 overflow-hidden">
      <div
        ref={containerRef}
        className="h-full w-full"
        aria-label={`${gex.symbol} intraday candlestick chart with GEX levels`}
      />

      {/* Floating Strike Net GEX Readout Chip on Vertical Hover */}
      {showGexProfile && hoveredStrikePoint && (
        <div className="pointer-events-none absolute left-3 top-2.5 z-10 flex items-center gap-2 rounded border border-slate-700/80 bg-[#0d111a]/90 px-2.5 py-1 font-mono text-[11px] shadow-md backdrop-blur-sm">
          <span className="text-[10px] uppercase tracking-wider text-slate-400">
            {gexProfileMode === '0dte' ? '0DTE' : 'ALL'} Strike
          </span>
          <span className="font-bold text-slate-100">
            ${hoveredStrikePoint.strike.toFixed(2)}
          </span>
          <span className="text-slate-600">·</span>
          <span
            className={`font-semibold ${
              hoveredStrikePoint.net_gex >= 0
                ? 'text-cyan-300'
                : 'text-rose-300'
            }`}
          >
            Net {formatCompactDollars(hoveredStrikePoint.net_gex)}
          </span>
          <span className="hidden text-[10px] text-slate-400 sm:inline">
            (C {formatCompactDollars(hoveredStrikePoint.call_gex)} / P{' '}
            {formatCompactDollars(hoveredStrikePoint.put_gex)})
          </span>
        </div>
      )}
    </div>
  );
}
