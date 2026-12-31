'use client';

import { useMemo, useState } from 'react';

import type { NewsFeedData, NewsSourceId } from '@/types/gex';

interface NewsDockProps {
  news: NewsFeedData | null;
  watchlist: string[];
  isLoading: boolean;
  livePolling: boolean;
  onAddTickers: (rawInput: string) => void;
  onRemoveTicker: (ticker: string) => void;
}

const SOURCE_OPTIONS: Array<{
  id: NewsSourceId;
  short: string;
  activeClass: string;
}> = [
  {
    id: 'financialjuice',
    short: 'FJ',
    activeClass: 'border-amber-500/50 bg-amber-500/15 text-amber-300',
  },
  {
    id: 'cnbc',
    short: 'CNBC',
    activeClass: 'border-sky-500/50 bg-sky-500/15 text-sky-300',
  },
  {
    id: 'marketwatch',
    short: 'MW',
    activeClass: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300',
  },
  {
    id: 'yahoo',
    short: 'YF',
    activeClass: 'border-violet-500/50 bg-violet-500/15 text-violet-300',
  },
];

const SOURCE_BADGE_STYLES: Record<NewsSourceId, string> = {
  financialjuice: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  cnbc: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
  marketwatch: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  yahoo: 'border-violet-500/40 bg-violet-500/10 text-violet-300',
};

const EST_ROW_TIME_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

const EST_HEADER_TIME_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZoneName: 'short',
});

function formatEstStamp(timestampSec: number): string {
  return EST_ROW_TIME_FMT.format(new Date(timestampSec * 1000));
}

function formatRelativeAge(timestampSec: number): string {
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - timestampSec);
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return `${Math.floor(diffHr / 24)}d`;
}

export function NewsDock({
  news,
  watchlist,
  isLoading,
  livePolling,
  onAddTickers,
  onRemoveTicker,
}: NewsDockProps) {
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [tall, setTall] = useState<boolean>(false);
  const [tickerInput, setTickerInput] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedTickers, setSelectedTickers] = useState<string[]>([]);
  const [noTickerOnly, setNoTickerOnly] = useState<boolean>(false);
  const [macroOnly, setMacroOnly] = useState<boolean>(false);
  const [enabledSources, setEnabledSources] = useState<
    Record<NewsSourceId, boolean>
  >({
    financialjuice: true,
    cnbc: true,
    marketwatch: true,
    yahoo: true,
  });

  const items = news?.items ?? [];

  const tickerCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of items) {
      if (!enabledSources[item.source]) continue;
      for (const sym of item.tickers) {
        counts[sym] = (counts[sym] ?? 0) + 1;
      }
    }
    return counts;
  }, [items, enabledSources]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (!enabledSources[item.source]) return false;
      if (macroOnly && !item.is_breaking) return false;

      if (noTickerOnly) {
        if (item.tickers.length > 0) return false;
      } else if (selectedTickers.length > 0) {
        const matchesTicker = item.tickers.some((sym) =>
          selectedTickers.includes(sym),
        );
        if (!matchesTicker) return false;
      }

      if (q) {
        const hay = `${item.title} ${item.tickers.join(' ')} ${item.source_label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, enabledSources, macroOnly, noTickerOnly, selectedTickers, searchQuery]);

  const hasActiveFilter =
    selectedTickers.length > 0 ||
    noTickerOnly ||
    macroOnly ||
    searchQuery.trim().length > 0;

  const latestHeadline = filteredItems[0] ?? items[0] ?? null;

  const handleToggleTicker = (ticker: string) => {
    setNoTickerOnly(false);
    setSelectedTickers((prev) =>
      prev.includes(ticker)
        ? prev.filter((t) => t !== ticker)
        : [...prev, ticker],
    );
  };

  const handleToggleSource = (id: NewsSourceId) => {
    setEnabledSources((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      // Keep at least one source active
      if (!Object.values(next).some(Boolean)) {
        return prev;
      }
      return next;
    });
  };

  const handleShowAll = () => {
    setSelectedTickers([]);
    setNoTickerOnly(false);
    setMacroOnly(false);
    setSearchQuery('');
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tickerInput.trim()) return;
    onAddTickers(tickerInput);
    setTickerInput('');
  };

  const heightClass = collapsed ? 'h-8' : tall ? 'h-[340px]' : 'h-[225px]';

  return (
    <aside
      aria-label="Live market news feed"
      className={`flex shrink-0 flex-col border-t border-slate-800/90 bg-[#0b0f17] transition-[height] duration-150 ${heightClass}`}
    >
      {/* Row 1: Top Control Bar */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-slate-800/70 bg-[#0d111a] px-3 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] font-semibold tracking-wide text-slate-200 hover:text-white"
            title={collapsed ? 'Expand Live Wire' : 'Collapse Live Wire'}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                livePolling && items.length > 0
                  ? 'animate-pulse bg-emerald-400'
                  : 'bg-slate-500'
              }`}
            />
            <span>LIVE WIRE</span>
          </button>

          {collapsed ? (
            latestHeadline ? (
              <a
                href={latestHeadline.url || '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 items-center gap-2 truncate text-slate-300 hover:text-white"
              >
                {latestHeadline.tickers.length > 0 && (
                  <span className="shrink-0 font-mono text-[10px] font-bold text-sky-300">
                    {latestHeadline.tickers.slice(0, 2).join(' ')}
                  </span>
                )}
                <span
                  className={`shrink-0 rounded border px-1 py-0 font-mono text-[9px] font-semibold ${SOURCE_BADGE_STYLES[latestHeadline.source]}`}
                >
                  {latestHeadline.source_label}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-slate-500">
                  {formatRelativeAge(latestHeadline.timestamp)}
                </span>
                <span className="truncate text-xs">{latestHeadline.title}</span>
              </a>
            ) : (
              <span className="font-mono text-[10px] text-slate-500">
                Waiting for market headlines...
              </span>
            )
          ) : (
            <>
              {/* Add Tickers Input */}
              <form onSubmit={handleAddSubmit} className="flex items-center">
                <input
                  type="text"
                  value={tickerInput}
                  onChange={(e) => setTickerInput(e.target.value)}
                  placeholder="Add tickers: NVDA TSLA AMD"
                  aria-label="Add news watchlist tickers"
                  className="h-6 w-40 rounded border border-slate-800 bg-[#090c12] px-2 font-mono text-[10px] text-slate-200 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none sm:w-44"
                />
              </form>

              {/* Source Toggles */}
              <div className="hidden items-center gap-1 md:flex">
                <span className="mr-0.5 font-mono text-[10px] text-slate-500">
                  Sources
                </span>
                {SOURCE_OPTIONS.map((src) => {
                  const active = enabledSources[src.id];
                  return (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => handleToggleSource(src.id)}
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium transition-colors ${
                        active
                          ? src.activeClass
                          : 'border-slate-800 bg-transparent text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      {src.short}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setMacroOnly((prev) => !prev)}
                  title="Filter to macro, Fed, index, and catalyst headlines"
                  className={`ml-1 rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                    macroOnly
                      ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                      : 'border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  Macro
                </button>
              </div>
            </>
          )}
        </div>

        {/* Right: Search + Status + Size / Collapse Controls */}
        <div className="flex shrink-0 items-center gap-2 font-mono text-[10px] text-slate-500">
          {!collapsed && (
            <>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search headlines"
                aria-label="Search market headlines"
                className="hidden h-6 w-36 rounded border border-slate-800 bg-[#090c12] px-2 font-mono text-[10px] text-slate-200 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none sm:block lg:w-44"
              />
              <span className="hidden xl:inline">
                {filteredItems.length} stories
                {news?.updated_at
                  ? ` · ${EST_HEADER_TIME_FMT.format(new Date(news.updated_at))}`
                  : ''}
              </span>
              <button
                type="button"
                onClick={() => setTall((prev) => !prev)}
                title={tall ? 'Use compact height' : 'Expand dock taller'}
                className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-slate-600 hover:text-white"
              >
                {tall ? 'Compact' : 'Tall'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300 transition-colors hover:border-slate-600 hover:text-white"
          >
            {collapsed ? '▲ Expand' : '▼ Hide'}
          </button>
        </div>
      </div>

      {/* Row 2: Ticker Watchlist Filter Pills */}
      {!collapsed && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-800/60 bg-[#0a0e16] px-3 py-1">
          {watchlist.map((ticker) => {
            const active = selectedTickers.includes(ticker);
            const count = tickerCounts[ticker] ?? 0;
            return (
              <span
                key={ticker}
                className={`group inline-flex shrink-0 items-center rounded border font-mono text-[10px] font-medium transition-colors ${
                  active
                    ? 'border-sky-400/70 bg-sky-500/25 text-sky-100'
                    : 'border-sky-500/25 bg-sky-500/10 text-sky-300/90 hover:border-sky-400/50 hover:bg-sky-500/20'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleToggleTicker(ticker)}
                  className="px-1.5 py-0.5"
                >
                  {ticker}
                  {count > 0 && (
                    <span className="ml-1 text-[9px] text-sky-300/70">
                      {count}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTickers((prev) =>
                      prev.filter((t) => t !== ticker),
                    );
                    onRemoveTicker(ticker);
                  }}
                  title={`Remove ${ticker} from watchlist`}
                  aria-label={`Remove ${ticker}`}
                  className="pr-1 text-[10px] text-sky-300/40 hover:text-rose-300"
                >
                  ×
                </button>
              </span>
            );
          })}

          <button
            type="button"
            onClick={() => {
              setSelectedTickers([]);
              setNoTickerOnly((prev) => !prev);
            }}
            className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
              noTickerOnly
                ? 'border-slate-500 bg-slate-700/70 text-white'
                : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            No ticker
          </button>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={handleShowAll}
              className="ml-1 shrink-0 font-mono text-[10px] text-slate-400 underline decoration-slate-600 underline-offset-2 hover:text-white"
            >
              Show all news
            </button>
          )}
        </div>
      )}

      {/* Row 3: Scrollable Live News List */}
      {!collapsed && (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {filteredItems.length === 0 ? (
            <div className="flex h-full items-center justify-center gap-2 font-mono text-xs text-slate-500">
              <span>
                {isLoading
                  ? 'Loading live market headlines...'
                  : 'No headlines match the active ticker or filter.'}
              </span>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={handleShowAll}
                  className="text-sky-400 underline hover:text-sky-300"
                >
                  Show all news
                </button>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-slate-800/40">
              {filteredItems.map((item) => (
                <li key={item.id}>
                  <div className="group flex items-start gap-2 rounded px-1.5 py-1.5 transition-colors hover:bg-slate-800/45">
                    {/* EST Timestamp */}
                    <span className="w-16 shrink-0 pt-0.5 font-mono text-[10px] text-slate-500">
                      {formatEstStamp(item.timestamp)}
                    </span>

                    {/* Matched Ticker Tags Column */}
                    <div className="flex w-24 shrink-0 flex-wrap gap-1 pt-0.5">
                      {item.tickers.length > 0 ? (
                        item.tickers.slice(0, 3).map((sym) => (
                          <button
                            key={sym}
                            type="button"
                            onClick={() => handleToggleTicker(sym)}
                            title={`Filter headlines for ${sym}`}
                            className={`font-mono text-[10px] font-bold tracking-wide transition-colors ${
                              selectedTickers.includes(sym)
                                ? 'text-sky-300'
                                : 'text-slate-200 hover:text-sky-300'
                            }`}
                          >
                            {sym}
                          </button>
                        ))
                      ) : (
                        <span className="font-mono text-[10px] text-slate-600">
                          MACRO
                        </span>
                      )}
                    </div>

                    {/* Catalyst Marker + Headline + Source Subtitle */}
                    <a
                      href={item.url || '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 flex-1"
                    >
                      <div
                        className={`text-xs leading-snug ${
                          item.is_breaking
                            ? 'font-medium text-slate-100 group-hover:text-white'
                            : 'text-slate-300 group-hover:text-slate-100'
                        }`}
                      >
                        {item.is_breaking && (
                          <span
                            className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-400 align-middle"
                            aria-hidden="true"
                          />
                        )}
                        {item.title}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-slate-500">
                        <span
                          className={`rounded border px-1 py-0 text-[9px] font-semibold ${SOURCE_BADGE_STYLES[item.source]}`}
                        >
                          {item.source_label}
                        </span>
                        <span>· {formatRelativeAge(item.timestamp)} ago</span>
                      </div>
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </aside>
  );
}
