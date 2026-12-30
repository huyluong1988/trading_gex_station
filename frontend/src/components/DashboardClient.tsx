'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { StatusHeader } from '@/components/StatusHeader';
import { StructureToolbar } from '@/components/StructureToolbar';
import { fetchGexData, getLocalFallbackGex } from '@/lib/api';
import { getMockCandles } from '@/lib/mockCandles';
import type {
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
  pdh: false,
  pdl: false,
  open: true,
  orb5h: true,
  orb5l: true,
};

export function DashboardClient() {
  const [symbol, setSymbol] = useState<SymbolTicker>('SPY');
  const [timeframe, setTimeframe] = useState<Timeframe>('5m');
  const [gex, setGex] = useState<GexData>(() => getLocalFallbackGex('SPY'));
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [enabledStructure, setEnabledStructure] = useState<
    Record<MarketStructureKey, boolean>
  >(DEFAULT_STRUCTURE_VISIBILITY);
  const [hoveredBar, setHoveredBar] = useState<OhlcBar | null>(null);

  const loadGex = useCallback(
    async (targetSymbol: SymbolTicker, signal?: AbortSignal) => {
      setIsLoading(true);
      try {
        const result = await fetchGexData(targetSymbol, signal);
        if (!signal?.aborted) {
          setGex(result);
        }
      } catch {
        // Ignore aborts; non-abort errors already fall back inside fetchGexData.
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
    // Immediately reflect local fallback on symbol switch so candles never lag.
    setGex(getLocalFallbackGex(symbol));
    setHoveredBar(null);
    void loadGex(symbol, controller.signal);

    return () => {
      controller.abort();
    };
  }, [symbol, loadGex]);

  const bars = useMemo(
    () => getMockCandles(symbol, timeframe, gex.spot),
    [symbol, timeframe, gex.spot],
  );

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

  return (
    <main className="flex h-screen w-screen flex-col overflow-hidden bg-[#090c12]">
      <StatusHeader
        symbol={symbol}
        timeframe={timeframe}
        gex={gex}
        isLoading={isLoading}
        onSymbolChange={setSymbol}
        onTimeframeChange={setTimeframe}
        onRefresh={() => void loadGex(symbol)}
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
          gex={gex}
          enabledStructure={enabledStructure}
          onCrosshairBar={setHoveredBar}
        />
      </section>
    </main>
  );
}
