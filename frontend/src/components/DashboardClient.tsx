'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { NewsDock } from '@/components/NewsDock';
import { PaperTradeSidebar } from '@/components/PaperTradeSidebar';
import { StatusHeader } from '@/components/StatusHeader';
import { StructureToolbar } from '@/components/StructureToolbar';
import {
  fetchCandlesData,
  fetchGexData,
  fetchLatestCandles,
  fetchLiveNews,
  fetchZeroDteChain,
  getLocalFallbackCandles,
  getLocalFallbackGex,
} from '@/lib/api';
import {
  closePaperOptionPosition,
  createInitialPaperAccount,
  loadPaperAccount,
  markAndEvaluatePositions,
  openPaperOptionOrder,
  savePaperAccount,
} from '@/lib/paperTrading';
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
import type {
  OptionQuote,
  PaperAccountState,
  ZeroDteChainData,
} from '@/types/paper';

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
const OPTIONS_POLL_MS = 15_000;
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
  const [zeroDteChain, setZeroDteChain] = useState<ZeroDteChainData | null>(null);
  const [isChainLoading, setIsChainLoading] = useState<boolean>(true);
  const [paperAccount, setPaperAccount] = useState<PaperAccountState>(() =>
    createInitialPaperAccount(),
  );
  const [paperHydrated, setPaperHydrated] = useState<boolean>(false);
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
  const optionsPollInFlightRef = useRef<boolean>(false);
  const gexPollInFlightRef = useRef<boolean>(false);
  const newsPollInFlightRef = useRef<boolean>(false);
  const latestBarRef = useRef<OhlcBar | null>(null);

  useEffect(() => {
    latestBarRef.current = latestBar;
  }, [latestBar]);

  // Hydrate saved news watchlist & paper account from localStorage on client mount
  useEffect(() => {
    setPaperAccount(loadPaperAccount());
    setPaperHydrated(true);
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

  // Persist paper trading account whenever it changes
  useEffect(() => {
    if (!paperHydrated) return;
    savePaperAccount(paperAccount);
  }, [paperAccount, paperHydrated]);

  const loadZeroDteChain = useCallback(
    async (targetSymbol: SymbolTicker, signal?: AbortSignal) => {
      if (optionsPollInFlightRef.current) return;
      optionsPollInFlightRef.current = true;
      try {
        const result = await fetchZeroDteChain(targetSymbol, signal);
        if (!signal?.aborted && result) {
          setZeroDteChain(result);
          const barTime =
            latestBarRef.current?.time ?? Math.floor(Date.now() / 1000);
          setPaperAccount((prev) =>
            markAndEvaluatePositions(prev, {
              symbol: targetSymbol,
              spot: result.spot,
              candleTime: barTime,
              chainExpiration: result.expiration,
              quotes: result.contracts,
            }),
          );
        }
      } finally {
        optionsPollInFlightRef.current = false;
        if (!signal?.aborted) {
          setIsChainLoading(false);
        }
      }
    },
    [],
  );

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

  // Fetch 0DTE option chain whenever symbol changes
  useEffect(() => {
    const controller = new AbortController();
    setIsChainLoading(true);
    setZeroDteChain(null);
    void loadZeroDteChain(symbol, controller.signal);

    return () => {
      controller.abort();
    };
  }, [symbol, loadZeroDteChain]);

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
        // Mark open paper positions & check underlying TP/SL triggers on every 5s tick
        setPaperAccount((prev) =>
          markAndEvaluatePositions(prev, {
            symbol,
            spot: tick.spot,
            candleTime: newest.time,
          }),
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

    const optionsTimer = setInterval(() => {
      if (
        !cancelled &&
        (typeof document === 'undefined' || document.visibilityState !== 'hidden')
      ) {
        void loadZeroDteChain(symbol, controller.signal);
      }
    }, OPTIONS_POLL_MS);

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
        void loadZeroDteChain(symbol, controller.signal);
        void loadNews(newsWatchlist, controller.signal);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(candleTimer);
      clearInterval(optionsTimer);
      clearInterval(newsTimer);
      clearInterval(gexTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [symbol, timeframe, livePolling, newsWatchlist, loadNews, loadZeroDteChain]);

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

  const handleBuyOption = useCallback(
    (params: {
      quote: OptionQuote;
      contracts: number;
      stopSpot: number | null;
      targetSpot: number | null;
    }): string | null => {
      const barTime =
        latestBarRef.current?.time ??
        candles.bars[candles.bars.length - 1]?.time ??
        Math.floor(Date.now() / 1000);
      const expiration =
        zeroDteChain?.expiration ?? new Date().toISOString().slice(0, 10);

      const result = openPaperOptionOrder(paperAccount, {
        symbol,
        expiration,
        quote: params.quote,
        contracts: params.contracts,
        spot: gex.spot,
        candleTime: barTime,
        regime: gex.regime,
        stopSpot: params.stopSpot,
        targetSpot: params.targetSpot,
      });
      if (result.error) {
        return result.error;
      }
      setPaperAccount(result.nextState);
      return null;
    },
    [paperAccount, symbol, gex.spot, gex.regime, zeroDteChain, candles.bars],
  );

  const handleClosePosition = useCallback(
    (positionId: string) => {
      const barTime =
        latestBarRef.current?.time ??
        candles.bars[candles.bars.length - 1]?.time ??
        Math.floor(Date.now() / 1000);
      setPaperAccount((prev) => {
        const target = prev.positions.find((p) => p.id === positionId);
        const exitSpot =
          target && target.symbol === symbol
            ? gex.spot
            : (target?.lastMarkedSpot ?? gex.spot);
        return closePaperOptionPosition(prev, positionId, {
          exitSpot,
          exitTime: barTime,
          reason: 'MANUAL',
        });
      });
    },
    [symbol, gex.spot, candles.bars],
  );

  const handleFlattenSymbol = useCallback(() => {
    const barTime =
      latestBarRef.current?.time ??
      candles.bars[candles.bars.length - 1]?.time ??
      Math.floor(Date.now() / 1000);
    setPaperAccount((prev) => {
      let next = prev;
      for (const pos of prev.positions) {
        if (pos.symbol === symbol) {
          next = closePaperOptionPosition(next, pos.id, {
            exitSpot: gex.spot,
            exitTime: barTime,
            reason: 'MANUAL',
          });
        }
      }
      return next;
    });
  }, [symbol, gex.spot, candles.bars]);

  const handleResetPaperAccount = useCallback(() => {
    setPaperAccount(createInitialPaperAccount());
  }, []);

  const bars = candles.bars;

  const activeOpenPositions = useMemo(
    () => paperAccount.positions.filter((p) => p.symbol === symbol),
    [paperAccount.positions, symbol],
  );

  const activeClosedTrades = useMemo(
    () => paperAccount.closedTrades.filter((t) => t.symbol === symbol),
    [paperAccount.closedTrades, symbol],
  );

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
          void loadZeroDteChain(symbol);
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

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <section className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <GexChart
            bars={bars}
            latestUpdate={latestUpdate}
            orb5StartTime={candles.orb5_start_time}
            gex={gex}
            showGexProfile={showGexProfile}
            gexProfileMode={gexProfileMode}
            enabledStructure={enabledStructure}
            openPositions={activeOpenPositions}
            closedTrades={activeClosedTrades}
            onCrosshairBar={setHoveredBar}
          />
        </section>

        <PaperTradeSidebar
          symbol={symbol}
          gex={gex}
          chain={zeroDteChain}
          isChainLoading={isChainLoading}
          account={paperAccount}
          onBuyOption={handleBuyOption}
          onClosePosition={handleClosePosition}
          onFlattenSymbol={handleFlattenSymbol}
          onResetAccount={handleResetPaperAccount}
        />
      </div>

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
