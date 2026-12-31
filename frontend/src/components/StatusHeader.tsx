'use client';

import type { GexData, SymbolTicker, Timeframe } from '@/types/gex';

interface StatusHeaderProps {
  symbol: SymbolTicker;
  timeframe: Timeframe;
  gex: GexData;
  isLoading: boolean;
  livePolling: boolean;
  lastTickAt: string | null;
  onSymbolChange: (symbol: SymbolTicker) => void;
  onTimeframeChange: (timeframe: Timeframe) => void;
  onToggleLivePolling: () => void;
  onRefresh: () => void;
}

const EST_CLOCK_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
  timeZoneName: 'short',
});

function formatEstClock(iso: string): string {
  return EST_CLOCK_FMT.format(new Date(iso));
}

function formatPrice(value: number): string {
  return `$${value.toFixed(2)}`;
}

function formatNetGex(value: number): string {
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

export function StatusHeader({
  symbol,
  timeframe,
  gex,
  isLoading,
  livePolling,
  lastTickAt,
  onSymbolChange,
  onTimeframeChange,
  onToggleLivePolling,
  onRefresh,
}: StatusHeaderProps) {
  const isPositiveGex = gex.regime === '+GEX';
  const isDelayed = gex.source === 'delayed_api';

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-slate-800/80 bg-[#0d111a] px-3 py-2 text-xs">
      {/* Left: Ticker, Timeframe, Spot & Regime */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Symbol Switcher */}
        <div
          className="inline-flex rounded-md border border-slate-800 bg-[#090c12] p-0.5"
          role="group"
          aria-label="Symbol selector"
        >
          {(['SPY', 'QQQ'] as const).map((ticker) => {
            const active = symbol === ticker;
            return (
              <button
                key={ticker}
                type="button"
                onClick={() => onSymbolChange(ticker)}
                className={`rounded px-2.5 py-1 font-mono text-xs font-semibold tracking-wide transition-colors ${
                  active
                    ? 'bg-slate-800 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {ticker}
              </button>
            );
          })}
        </div>

        {/* Timeframe Switcher */}
        <div
          className="inline-flex rounded-md border border-slate-800 bg-[#090c12] p-0.5"
          role="group"
          aria-label="Timeframe selector"
        >
          {(['1m', '5m'] as const).map((tf) => {
            const active = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => onTimeframeChange(tf)}
                className={`rounded px-2 py-1 font-mono text-xs font-medium transition-colors ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>

        <div className="hidden h-4 w-px bg-slate-800 sm:block" />

        {/* Spot Price */}
        <div className="flex items-baseline gap-2">
          <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
            Spot
          </span>
          <span className="font-mono text-sm font-bold text-slate-100">
            {formatPrice(gex.spot)}
          </span>
        </div>

        {/* Net GEX Regime Badge */}
        <div className="flex items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-bold tracking-wide ${
              isPositiveGex
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isPositiveGex ? 'bg-emerald-400' : 'bg-rose-400'
              }`}
            />
            {gex.regime}
          </span>
          <span
            className={`font-mono text-[11px] font-medium ${
              isPositiveGex ? 'text-emerald-400/90' : 'text-rose-400/90'
            }`}
          >
            {formatNetGex(gex.net_gex)}
          </span>
        </div>
      </div>

      {/* Center: Key GEX Levels */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px]">
        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-cyan-400" />
          <span className="text-slate-400">CW 0DTE</span>
          <span className="font-semibold text-cyan-300">
            {formatPrice(gex.levels.cw_0dte)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          <span className="text-slate-400">CW ALL</span>
          <span className="font-semibold text-emerald-300">
            {formatPrice(gex.levels.cw_all)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-amber-400" />
          <span className="text-slate-400">γ SWITCH</span>
          <span className="font-semibold text-amber-300">
            {formatPrice(gex.levels.zero_gamma)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-rose-400" />
          <span className="text-slate-400">PW 0DTE</span>
          <span className="font-semibold text-rose-300">
            {formatPrice(gex.levels.pw_0dte)}
          </span>
        </div>
      </div>

      {/* Right: Live Poll Toggle, Data Source Badge & Refresh */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleLivePolling}
          title={
            livePolling
              ? lastTickAt
                ? `Smart polling active (5s candles / 60s GEX) · Last tick ${formatEstClock(lastTickAt)}`
                : 'Smart polling active (5s candles / 60s GEX · auto-pauses when tab is hidden)'
              : 'Smart polling paused — click to resume'
          }
          className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
            livePolling
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
              : 'border-slate-700/80 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-slate-200'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              livePolling ? 'animate-pulse bg-emerald-400' : 'bg-slate-500'
            }`}
          />
          {livePolling ? 'Live 5s' : 'Paused'}
        </button>

        <span
          title={
            gex.localFallback
              ? 'Backend unreachable — using local fallback mock levels'
              : `Updated ${formatEstClock(gex.updated_at)}`
          }
          className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
            isDelayed
              ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
              : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isDelayed ? 'bg-sky-400' : 'bg-amber-400'
            }`}
          />
          {isDelayed ? 'Delayed 15m' : 'Mock'}
        </span>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          title="Refresh GEX levels from backend"
          className="inline-flex items-center gap-1 rounded border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300 transition-colors hover:border-slate-600 hover:bg-slate-800 hover:text-white disabled:opacity-50"
        >
          <svg
            className={`h-3 w-3 ${isLoading ? 'animate-spin' : ''}`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <polyline points="21 3 21 9 15 9" />
          </svg>
          <span className="hidden sm:inline">Sync</span>
        </button>
      </div>
    </header>
  );
}
