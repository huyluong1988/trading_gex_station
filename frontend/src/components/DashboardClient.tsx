'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';

import { NewsDock } from '@/components/NewsDock';
import { StatusHeader } from '@/components/StatusHeader';
import { StructureToolbar } from '@/components/StructureToolbar';
import {
  fetchCandlesData,
  fetchGexData,
  fetchLatestCandles,
  fetchLiveNews,
  getLocalFallbackCandles,
  getLocalFallbackGex,
} from '@/lib/api';
import type {
  CandleTickBatch,
  CandlesData,
  GexData,
  GexProfileMode,
  MarketStructureKey,
  NewsFeedData,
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

const CANDLE_POLL_MS = 5_000;
const NEWS_POLL_MS = 45_000;
const GEX_POLL_MS = 60_000;

const WATCHLIST_STORAGE_KEY = 'gex_news_watchlist_v1';
const DEFAULT_NEWS_WATCHLIST: string[] = [
  'SPY',
  'QQQ',
  'NVDA',
  'TSLA',
  'AMD',
  'AAPL',
  'MSFT',
  'META',
  'GOOGL',
  'AMZN',
  'INTC',
  'MU',
  'SMH',
  'BTC',
];

function parseTickersInput(raw: string): string[] {
  const tokens = raw
    .toUpperCase()
    .split(/[\s,;]+/)
    .map((t) => t.replace(/^\$/, '').trim())
    .filter((t) => /^[A-Z0-9.\-]{1,8}$/.test(t));
  return Array.from(new Set(tokens));
}

export function DashboardClient() {
  const [symbol, setSymbol] = useState<SymbolTicker>('SPY');
  const [timeframe, setTimeframe] = useState<Timeframe>('5m');
  const [gex, setGex] = useState<GexData>(() => getLocalFallbackGex('SPY'));
  const [candles, setCandles] = useState<CandlesData>(() =>
    getLocalFallbackCandles('SPY', '5m'),
  );
  const [newsWatchlist, setNewsWatchlist] = useState<string[]>(
    DEFAULT_NEWS_WATCHLIST,
  );
  const [news, setNews] = useState<NewsFeedData | null>(null);
  const [isNewsLoading, setIsNewsLoading] = useState<boolean>(true);
  const [latestUpdate, setLatestUpdate] = useState<CandleTickBatch | null>(null);
  const [latestBar, setLatestBar] = useState<OhlcBar | null>(null);
  const [lastTickAt, setLastTickAt] = useState<string | null>(null);
  const [livePolling, setLivePolling] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [enabledStructure, setEnabledStructure] = useState<
    Record<MarketStructureKey, boolean>
  >(DEFAULT_STRUCTURE_VISIBILITY);
  const [showGexProfile, setShowGexProfile] = useState<boolean>(true);
  const [gexProfileMode, setGexProfileMode] = useState<GexProfileMode>('all');
  const [hoveredBar, setHoveredBar] = useState<OhlcBar | null>(null);

  const tickSeqRef = useRef<number>(0);
  const candlePollInFlightRef = useRef<boolean>(false);
  const gexPollInFlightRef = useRef<boolean>(false);
  const newsPollInFlightRef = useRef<boolean>(false);

  // Hydrate saved news watchlist from localStorage on client mount
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const valid = parsed.filter(
            (item): item is string =>
              typeof item === 'string' && /^[A-Z0-9.\-]{1,8}$/.test(item),
          );
          if (valid.length > 0) {
            setNewsWatchlist(valid);
          }
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const loadNews = useCallback(
    async (tickers: string[], signal?: AbortSignal) => {
      if (newsPollInFlightRef.current) return;
      newsPollInFlightRef.current = true;
      try {
        const result = await fetchLiveNews(70, tickers, signal);
        if (!signal?.aborted && result) {
          setNews(result);
        }
      } finally {
        newsPollInFlightRef.current = false;
        if (!signal?.aborted) {
          setIsNewsLoading(false);
        }
      }
    },
    [],
  );

  const handleAddNewsTickers = useCallback((rawInput: string) => {
    const incoming = parseTickersInput(rawInput);
    if (incoming.length === 0) return;
    setNewsWatchlist((prev) => {
      const merged = Array.from(new Set([...incoming, ...prev])).slice(0, 20);
      try {
        window.localStorage.setItem(
          WATCHLIST_STORAGE_KEY,
          JSON.stringify(merged),
        );
      } catch {
        // Ignore storage errors
      }
      return merged;
    });
  }, []);

  const handleRemoveNewsTicker = useCallback((ticker: string) => {
    setNewsWatchlist((prev) => {
      const next = prev.filter((item) => item !== ticker);
      try {
        window.localStorage.setItem(
          WATCHLIST_STORAGE_KEY,
          JSON.stringify(next),
        );
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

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
          setLatestUpdate(null);

          const resolvedCandles =
            candlesResult.source === 'mock'
              ? getLocalFallbackCandles(
                  targetSymbol,
                  targetTimeframe,
                  gexResult.spot,
                )
              : candlesResult;

          setCandles(resolvedCandles);
          setLatestBar(
            resolvedCandles.bars[resolvedCandles.bars.length - 1] ?? null,
          );
          setLastTickAt(resolvedCandles.updated_at);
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

  // Full initial load / symbol or timeframe switch
  useEffect(() => {
    const controller = new AbortController();
    setHoveredBar(null);
    void loadMarketData(symbol, timeframe, controller.signal);

    return () => {
      controller.abort();
    };
  }, [symbol, timeframe, loadMarketData]);

  // Fetch live news on mount and whenever watchlist tickers change
  useEffect(() => {
    const controller = new AbortController();
    void loadNews(newsWatchlist, controller.signal);
    return () => {
      controller.abort();
    };
  }, [newsWatchlist, loadNews]);

  // Smart polling: 5s incremental candle ticks (series.update) + 60s GEX refresh.
  // Automatically pauses when the browser tab is hidden and catches up on return.
  useEffect(() => {
    if (!livePolling) return;

    let cancelled = false;
    const controller = new AbortController();

    const pollLatestCandles = async () => {
      if (
        cancelled ||
        candlePollInFlightRef.current ||
        (typeof document !== 'undefined' && document.visibilityState === 'hidden')
      ) {
        return;
      }

      candlePollInFlightRef.current = true;
      try {
        const tick = await fetchLatestCandles(
          symbol,
          timeframe,
          controller.signal,
        );
        if (cancelled || !tick || tick.bars.length === 0) return;

        tickSeqRef.current += 1;
        setLatestUpdate({ seq: tickSeqRef.current, bars: tick.bars });
        const newest = tick.bars[tick.bars.length - 1];
        setLatestBar(newest);
        setLastTickAt(tick.updated_at);
        setGex((prev) =>
          prev.symbol === symbol && Math.abs(prev.spot - tick.spot) >= 0.005
            ? { ...prev, spot: tick.spot }
            : prev,
        );
      } finally {
        candlePollInFlightRef.current = false;
      }
    };

    const pollGex = async () => {
      if (
        cancelled ||
        gexPollInFlightRef.current ||
        (typeof document !== 'undefined' && document.visibilityState === 'hidden')
      ) {
        return;
      }

      gexPollInFlightRef.current = true;
      try {
        const freshGex = await fetchGexData(symbol, controller.signal);
        if (!cancelled && !freshGex.localFallback) {
          setGex(freshGex);
        }
      } catch {
        // Ignore transient poll errors; keep last known levels.
      } finally {
        gexPollInFlightRef.current = false;
      }
    };

    const candleTimer = setInterval(() => {
      void pollLatestCandles();
    }, CANDLE_POLL_MS);

    const newsTimer = setInterval(() => {
      if (
        !cancelled &&
        (typeof document === 'undefined' || document.visibilityState !== 'hidden')
      ) {
        void loadNews(newsWatchlist, controller.signal);
      }
    }, NEWS_POLL_MS);

    const gexTimer = setInterval(() => {
      void pollGex();
    }, GEX_POLL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void pollLatestCandles();
        void loadNews(newsWatchlist, controller.signal);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(candleTimer);
      clearInterval(newsTimer);
      clearInterval(gexTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [symbol, timeframe, livePolling, newsWatchlist, loadNews]);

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
        livePolling={livePolling}
        lastTickAt={lastTickAt}
        onSymbolChange={setSymbol}
        onTimeframeChange={setTimeframe}
        onToggleLivePolling={() => setLivePolling((prev) => !prev)}
        onRefresh={() => {
          void loadMarketData(symbol, timeframe);
          void loadNews(newsWatchlist);
        }}
      />

      <StructureToolbar
        structure={gex.market_structure}
        enabledLines={enabledStructure}
        showGexProfile={showGexProfile}
        gexProfileMode={gexProfileMode}
        hoveredBar={hoveredBar ?? latestBar ?? bars[bars.length - 1] ?? null}
        onToggleLine={handleToggleLine}
        onSetAll={handleSetAllStructure}
        onToggleGexProfile={() => setShowGexProfile((prev) => !prev)}
        onGexProfileModeChange={setGexProfileMode}
      />

      <section className="relative flex min-h-0 flex-1 flex-col">
        <GexChart
          bars={bars}
          latestUpdate={latestUpdate}
          orb5StartTime={candles.orb5_start_time}
          gex={gex}
          showGexProfile={showGexProfile}
          gexProfileMode={gexProfileMode}
          enabledStructure={enabledStructure}
          onCrosshairBar={setHoveredBar}
        />
      </section>

      <NewsDock
        news={news}
        watchlist={newsWatchlist}
        isLoading={isNewsLoading}
        livePolling={livePolling}
        onAddTickers={handleAddNewsTickers}
        onRemoveTicker={handleRemoveNewsTicker}
      />
    </main>
  );
}
