'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';

import { StatusHeader } from '@/components/StatusHeader';
import { StructureToolbar } from '@/components/StructureToolbar';
import {
  fetchCandlesData,
  fetchGexData,
  getLocalFallbackCandles,
  getLocalFallbackGex,
} from '@/lib/api';
import type {
  CandlesData,
  GexData,
  MarketStructureKey,
  OhlcBar,
  SymbolTicker,
  Timeframe,
} from '@/types/gex';

const GexChart = dynamic(
  () => import('@/components/GexChart').then((mod) => mod.GexChart),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full flex-1 items-center justify-center bg-[#090c12] font-mono text-xs text-slate-500">
        Initializing chart engine...
      </div>
    ),
  },
);

const DEFAULT_STRUCTURE_VISIBILITY: Record<MarketStructureKey, boolean> = {
  pmh: true,
  pml: true,
  pdh: true,
  pdl: true,
  open: true,
  orb5h: true,
  orb5l: true,
};

export function DashboardClient() {
  const [symbol, setSymbol] = useState<SymbolTicker>('SPY');
  const [timeframe, setTimeframe] = useState<Timeframe>('5m');
  const [gex, setGex] = useState<GexData>(() => getLocalFallbackGex('SPY'));
  const [candles, setCandles] = useState<CandlesData>(() =>
    getLocalFallbackCandles('SPY', '5m'),
  );
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [enabledStructure, setEnabledStructure] = useState<
    Record<MarketStructureKey, boolean>
  >(DEFAULT_STRUCTURE_VISIBILITY);
  const [hoveredBar, setHoveredBar] = useState<OhlcBar | null>(null);

  const loadMarketData = useCallback(
    async (
      targetSymbol: SymbolTicker,
      targetTimeframe: Timeframe,
      signal?: AbortSignal,
    ) => {
      setIsLoading(true);
      try {
        const [gexResult, candlesResult] = await Promise.all([
          fetchGexData(targetSymbol, signal),
          fetchCandlesData(targetSymbol, targetTimeframe, undefined, signal),
        ]);

        if (!signal?.aborted) {
          setGex(gexResult);
          // If backend candles failed and fell back to local mock, align mock spot cleanly
          if (candlesResult.source === 'mock') {
            setCandles(
              getLocalFallbackCandles(
                targetSymbol,
                targetTimeframe,
                gexResult.spot,
              ),
            );
          } else {
            setCandles(candlesResult);
          }
        }
      } catch {
        // Ignore aborts; non-abort errors already fall back inside api.ts.
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    setHoveredBar(null);
    void loadMarketData(symbol, timeframe, controller.signal);

    return () => {
      controller.abort();
    };
  }, [symbol, timeframe, loadMarketData]);

  const handleToggleLine = useCallback((key: MarketStructureKey) => {
    setEnabledStructure((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }, []);

  const handleSetAllStructure = useCallback((enabled: boolean) => {
    setEnabledStructure({
      pmh: enabled,
      pml: enabled,
      pdh: enabled,
      pdl: enabled,
      open: enabled,
      orb5h: enabled,
      orb5l: enabled,
    });
  }, []);

  const bars = candles.bars;

  return (
    <main className="flex h-screen w-screen flex-col overflow-hidden bg-[#090c12]">
      <StatusHeader
        symbol={symbol}
        timeframe={timeframe}
        gex={gex}
        isLoading={isLoading}
        onSymbolChange={setSymbol}
        onTimeframeChange={setTimeframe}
        onRefresh={() => void loadMarketData(symbol, timeframe)}
      />

      <StructureToolbar
        structure={gex.market_structure}
        enabledLines={enabledStructure}
        hoveredBar={hoveredBar ?? bars[bars.length - 1] ?? null}
        onToggleLine={handleToggleLine}
        onSetAll={handleSetAllStructure}
      />

      <section className="relative flex min-h-0 flex-1 flex-col">
        <GexChart
          bars={bars}
          orb5StartTime={candles.orb5_start_time}
          gex={gex}
          enabledStructure={enabledStructure}
          onCrosshairBar={setHoveredBar}
        />
      </section>
    </main>
  );
}
