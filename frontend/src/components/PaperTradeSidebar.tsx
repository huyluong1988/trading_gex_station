'use client';

import { useEffect, useMemo, useState } from 'react';

import {
  computeAccountSummary,
  computePositionPnl,
  formatContractShort,
} from '@/lib/paperTrading';
import type { GexData, SymbolTicker } from '@/types/gex';
import type {
  OptionQuote,
  OptionType,
  PaperAccountState,
  ZeroDteChainData,
} from '@/types/paper';

interface PaperTradeSidebarProps {
  symbol: SymbolTicker;
  gex: GexData;
  chain: ZeroDteChainData | null;
  isChainLoading: boolean;
  account: PaperAccountState;
  onBuyOption: (params: {
    quote: OptionQuote;
    contracts: number;
    stopSpot: number | null;
    targetSpot: number | null;
  }) => string | null;
  onClosePosition: (positionId: string) => void;
  onFlattenSymbol: () => void;
  onResetAccount: () => void;
}

const EST_TRADE_TIME_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

function formatDollars(v: number, showSign = false): string {
  const abs = Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (showSign) {
    return `${v >= 0 ? '+' : '-'}$${abs}`;
  }
  return `${v < 0 ? '-' : ''}$${abs}`;
}

export function PaperTradeSidebar({
  symbol,
  gex,
  chain,
  isChainLoading,
  account,
  onBuyOption,
  onClosePosition,
  onFlattenSymbol,
  onResetAccount,
}: PaperTradeSidebarProps) {
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'trade' | 'journal'>('trade');
  const [optionType, setOptionType] = useState<OptionType>('call');
  const [selectedStrike, setSelectedStrike] = useState<number | null>(null);
  const [qty, setQty] = useState<number>(1);
  const [targetInput, setTargetInput] = useState<string>('');
  const [stopInput, setStopInput] = useState<string>('');
  const [orderError, setOrderError] = useState<string | null>(null);

  const summary = useMemo(() => computeAccountSummary(account), [account]);

  const sideContracts = useMemo(() => {
    if (!chain) return [];
    return chain.contracts
      .filter((c) => c.option_type === optionType)
      .sort((a, b) => a.strike - b.strike);
  }, [chain, optionType]);

  // Auto-select nearest ATM strike when switching symbol, optionType, or loading chain
  useEffect(() => {
    if (sideContracts.length === 0) {
      setSelectedStrike(null);
      return;
    }
    const exists = sideContracts.some((c) => c.strike === selectedStrike);
    if (!exists) {
      let nearest = sideContracts[0];
      let minDist = Math.abs(nearest.strike - gex.spot);
      for (const c of sideContracts) {
        const d = Math.abs(c.strike - gex.spot);
        if (d < minDist) {
          minDist = d;
          nearest = c;
        }
      }
      setSelectedStrike(nearest.strike);
    }
  }, [sideContracts, selectedStrike, gex.spot]);

  // Clear TP/SL inputs when switching symbols so stale SPY levels aren't applied to QQQ
  useEffect(() => {
    setTargetInput('');
    setStopInput('');
    setOrderError(null);
    setSelectedStrike(null);
  }, [symbol]);

  const selectedQuote = useMemo(() => {
    if (selectedStrike === null) return sideContracts[0] ?? null;
    return (
      sideContracts.find((c) => c.strike === selectedStrike) ??
      sideContracts[0] ??
      null
    );
  }, [sideContracts, selectedStrike]);

  const estFillPrice = selectedQuote
    ? selectedQuote.mid > 0
      ? selectedQuote.mid
      : selectedQuote.ask > 0
        ? selectedQuote.ask
        : selectedQuote.last
    : 0;
  const estCost = estFillPrice * 100 * Math.max(1, qty);

  const symbolPositions = useMemo(
    () => account.positions.filter((p) => p.symbol === symbol),
    [account.positions, symbol],
  );

  const handleSubmitOrder = (e: React.FormEvent) => {
    e.preventDefault();
    setOrderError(null);
    if (!selectedQuote) {
      setOrderError('Waiting for 0DTE option chain...');
      return;
    }

    const parsedTarget =
      targetInput.trim() !== '' ? Number(targetInput.trim()) : null;
    const parsedStop =
      stopInput.trim() !== '' ? Number(stopInput.trim()) : null;

    if (
      parsedTarget !== null &&
      (!Number.isFinite(parsedTarget) || parsedTarget <= 0)
    ) {
      setOrderError('Enter a valid Take Profit underlying price.');
      return;
    }
    if (
      parsedStop !== null &&
      (!Number.isFinite(parsedStop) || parsedStop <= 0)
    ) {
      setOrderError('Enter a valid Stop Loss underlying price.');
      return;
    }

    const err = onBuyOption({
      quote: selectedQuote,
      contracts: qty,
      stopSpot: parsedStop,
      targetSpot: parsedTarget,
    });
    if (err) {
      setOrderError(err);
    } else {
      setOrderError(null);
    }
  };

  if (collapsed) {
    return (
      <aside
        aria-label="Paper trading sidebar collapsed"
        className="flex w-9 shrink-0 flex-col items-center border-l border-slate-800/90 bg-[#0d111a] py-2"
      >
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="Open 0DTE Paper Trading Ticket"
          className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-1 font-mono text-[10px] text-slate-300 hover:border-cyan-500/50 hover:text-white"
        >
          ◀
        </button>
        <div
          className="mt-4 font-mono text-[10px] font-semibold tracking-widest text-slate-400"
          style={{ writingMode: 'vertical-rl' }}
        >
          PAPER 0DTE
        </div>
        {account.positions.length > 0 && (
          <span className="mt-3 rounded-full bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
            {account.positions.length}
          </span>
        )}
      </aside>
    );
  }

  return (
    <aside
      aria-label="0DTE Options Paper Trading"
      className="flex w-[276px] shrink-0 flex-col border-l border-slate-800/90 bg-[#0b0f17] text-xs"
    >
      {/* Top Bar */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-slate-800/80 bg-[#0d111a] px-2.5">
        <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold tracking-wide text-slate-100">
          <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
          <span>PAPER 0DTE</span>
          {chain?.expiration && (
            <span className="rounded bg-slate-800 px-1 py-0 text-[9px] font-normal text-slate-400">
              {chain.expiration.slice(5)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onResetAccount}
            title="Reset paper account back to $25,000"
            className="rounded border border-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 hover:border-slate-600 hover:text-slate-200"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title="Collapse Paper Trading panel"
            className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 hover:border-slate-600 hover:text-white"
          >
            ▶
          </button>
        </div>
      </div>

      {/* Account Balance & P&L Card */}
      <div className="grid grid-cols-2 gap-x-2 gap-y-1 border-b border-slate-800/70 bg-[#0a0e16] px-2.5 py-2 font-mono text-[10px]">
        <div>
          <div className="text-[9px] uppercase text-slate-500">Equity</div>
          <div className="text-xs font-bold text-slate-100">
            {formatDollars(summary.equity)}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[9px] uppercase text-slate-500">Open P&amp;L</div>
          <div
            className={`text-xs font-bold ${
              summary.unrealizedPnl > 0
                ? 'text-emerald-400'
                : summary.unrealizedPnl < 0
                  ? 'text-rose-400'
                  : 'text-slate-300'
            }`}
          >
            {formatDollars(summary.unrealizedPnl, true)}
          </div>
        </div>
        <div className="text-slate-400">
          Cash <span className="text-slate-200">{formatDollars(summary.cash)}</span>
        </div>
        <div className="text-right text-slate-400">
          Realized{' '}
          <span
            className={
              summary.realizedPnl > 0
                ? 'text-emerald-400'
                : summary.realizedPnl < 0
                  ? 'text-rose-400'
                  : 'text-slate-200'
            }
          >
            {formatDollars(summary.realizedPnl, true)}
          </span>
        </div>
      </div>

      {/* Sub-tabs: Trade vs Journal */}
      <div className="grid shrink-0 grid-cols-2 border-b border-slate-800/80 bg-[#0d111a] font-mono text-[10px]">
        <button
          type="button"
          onClick={() => setActiveTab('trade')}
          className={`border-b-2 py-1.5 font-semibold transition-colors ${
            activeTab === 'trade'
              ? 'border-cyan-400 text-white'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Trade ({account.positions.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('journal')}
          className={`border-b-2 py-1.5 font-semibold transition-colors ${
            activeTab === 'journal'
              ? 'border-cyan-400 text-white'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Journal ({account.closedTrades.length})
        </button>
      </div>

      {/* Main Scrollable Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {activeTab === 'trade' ? (
          <div className="flex flex-col gap-3">
            {/* Order Ticket Form */}
            <form onSubmit={handleSubmitOrder} className="flex flex-col gap-2">
              {/* Call / Put Switcher */}
              <div className="grid grid-cols-2 gap-1 rounded border border-slate-800 bg-[#090c12] p-0.5 font-mono text-[11px]">
                <button
                  type="button"
                  onClick={() => setOptionType('call')}
                  className={`rounded py-1 font-bold transition-colors ${
                    optionType === 'call'
                      ? 'bg-cyan-500/20 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {symbol} CALL
                </button>
                <button
                  type="button"
                  onClick={() => setOptionType('put')}
                  className={`rounded py-1 font-bold transition-colors ${
                    optionType === 'put'
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {symbol} PUT
                </button>
              </div>

              {/* Strike Selector */}
              <div>
                <div className="mb-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                  <span>0DTE Strike</span>
                  {selectedQuote && (
                    <span>
                      {selectedQuote.bid.toFixed(2)}/{selectedQuote.ask.toFixed(2)} · Mid{' '}
                      <strong className="text-slate-200">
                        ${estFillPrice.toFixed(2)}
                      </strong>
                    </span>
                  )}
                </div>
                <select
                  value={selectedQuote?.strike ?? ''}
                  onChange={(e) => setSelectedStrike(Number(e.target.value))}
                  disabled={sideContracts.length === 0}
                  aria-label="Select 0DTE option strike"
                  className="w-full rounded border border-slate-700/80 bg-[#090c12] px-2 py-1.5 font-mono text-[11px] text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                >
                  {sideContracts.length === 0 ? (
                    <option value="">
                      {isChainLoading ? 'Loading 0DTE chain...' : 'No contracts'}
                    </option>
                  ) : (
                    sideContracts.map((c) => {
                      const isAtm = Math.abs(c.strike - gex.spot) <= 0.6;
                      return (
                        <option key={c.contract_symbol || c.strike} value={c.strike}>
                          ${c.strike.toFixed(0)}
                          {c.option_type === 'call' ? 'C' : 'P'}
                          {isAtm ? ' ATM' : ''} · Mid ${c.mid.toFixed(2)} · Δ{' '}
                          {c.delta.toFixed(2)}
                        </option>
                      );
                    })
                  )}
                </select>
              </div>

              {/* Contracts Quantity */}
              <div>
                <div className="mb-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                  <span>Contracts</span>
                  <span>
                    Est. Cost{' '}
                    <strong className="text-slate-200">
                      {formatDollars(estCost)}
                    </strong>
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={qty}
                    onChange={(e) =>
                      setQty(Math.max(1, Math.min(500, Number(e.target.value) || 1)))
                    }
                    className="w-16 rounded border border-slate-700/80 bg-[#090c12] px-2 py-1 font-mono text-[11px] text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                  />
                  {[1, 2, 5, 10].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setQty(preset)}
                      className={`flex-1 rounded border py-1 font-mono text-[10px] transition-colors ${
                        qty === preset
                          ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                          : 'border-slate-800 bg-[#090c12] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Underlying TP / SL Brackets with 1-Click GEX Presets */}
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="mb-0.5 block font-mono text-[9px] uppercase text-emerald-400/90">
                    TP ({symbol} $)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={targetInput}
                    onChange={(e) => setTargetInput(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded border border-slate-800 bg-[#090c12] px-2 py-1 font-mono text-[11px] text-slate-100 placeholder:text-slate-600 focus:border-emerald-500/50 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block font-mono text-[9px] uppercase text-rose-400/90">
                    SL ({symbol} $)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={stopInput}
                    onChange={(e) => setStopInput(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded border border-slate-800 bg-[#090c12] px-2 py-1 font-mono text-[11px] text-slate-100 placeholder:text-slate-600 focus:border-rose-500/50 focus:outline-none"
                  />
                </div>
              </div>

              {/* 1-Click GEX / ORB Bracket Presets */}
              <div className="flex flex-wrap gap-1 font-mono text-[9px]">
                {optionType === 'call' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setTargetInput(gex.levels.cw_0dte.toFixed(2))}
                      className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300 hover:bg-emerald-500/20"
                    >
                      TP CW
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTargetInput(gex.market_structure.orb5h.toFixed(2))
                      }
                      className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300 hover:bg-emerald-500/20"
                    >
                      TP ORB5H
                    </button>
                    <button
                      type="button"
                      onClick={() => setStopInput(gex.levels.zero_gamma.toFixed(2))}
                      className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-rose-300 hover:bg-rose-500/20"
                    >
                      SL γ
                    </button>
                    <button
                      type="button"
                      onClick={() => setStopInput(gex.levels.pw_0dte.toFixed(2))}
                      className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-rose-300 hover:bg-rose-500/20"
                    >
                      SL PW
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setTargetInput(gex.levels.pw_0dte.toFixed(2))}
                      className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300 hover:bg-emerald-500/20"
                    >
                      TP PW
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTargetInput(gex.market_structure.orb5l.toFixed(2))
                      }
                      className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300 hover:bg-emerald-500/20"
                    >
                      TP ORB5L
                    </button>
                    <button
                      type="button"
                      onClick={() => setStopInput(gex.levels.zero_gamma.toFixed(2))}
                      className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-rose-300 hover:bg-rose-500/20"
                    >
                      SL γ
                    </button>
                    <button
                      type="button"
                      onClick={() => setStopInput(gex.levels.cw_0dte.toFixed(2))}
                      className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-rose-300 hover:bg-rose-500/20"
                    >
                      SL CW
                    </button>
                  </>
                )}
              </div>

              {orderError && (
                <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 font-mono text-[10px] text-rose-300">
                  {orderError}
                </div>
              )}

              <button
                type="submit"
                disabled={!selectedQuote}
                className={`mt-0.5 w-full rounded py-1.5 font-mono text-xs font-bold tracking-wide transition-colors disabled:opacity-40 ${
                  optionType === 'call'
                    ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                    : 'bg-rose-500 text-white hover:bg-rose-400'
                }`}
              >
                {selectedQuote
                  ? `Buy ${qty}× ${symbol} $${selectedQuote.strike.toFixed(0)}${
                      optionType === 'call' ? 'C' : 'P'
                    } @ $${estFillPrice.toFixed(2)} Mid`
                  : 'Loading 0DTE Chain...'}
              </button>
            </form>

            {/* Open Positions List */}
            <div className="border-t border-slate-800/80 pt-2.5">
              <div className="mb-1.5 flex items-center justify-between font-mono text-[10px]">
                <span className="font-semibold uppercase tracking-wider text-slate-400">
                  Open Positions ({account.positions.length})
                </span>
                {symbolPositions.length > 0 && (
                  <button
                    type="button"
                    onClick={onFlattenSymbol}
                    className="text-rose-400 hover:text-rose-300"
                  >
                    Flatten {symbol}
                  </button>
                )}
              </div>

              {account.positions.length === 0 ? (
                <div className="rounded border border-dashed border-slate-800 px-2.5 py-3 text-center font-mono text-[10px] text-slate-500">
                  No open 0DTE positions. Place a paper trade above to plot Entry,
                  TP, and SL on the chart.
                </div>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {account.positions.map((pos) => {
                    const { pnlDollars, pnlPct } = computePositionPnl(pos);
                    const isGreen = pnlDollars >= 0;
                    const isExpired = Boolean(
                      chain?.expiration &&
                        pos.symbol === symbol &&
                        pos.expiration < chain.expiration,
                    );
                    return (
                      <li
                        key={pos.id}
                        className="rounded border border-slate-800/90 bg-[#0d111a] p-2 font-mono text-[10px]"
                      >
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1 font-bold text-slate-100">
                            <span>{formatContractShort(pos)}</span>
                            <span className="text-slate-400">×{pos.contracts}</span>
                            {isExpired && (
                              <span className="rounded bg-amber-500/20 px-1 py-0 text-[8px] font-semibold text-amber-300">
                                EXP
                              </span>
                            )}
                          </span>
                          <span
                            className={`font-bold ${
                              isGreen ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {formatDollars(pnlDollars, true)} (
                            {pnlPct >= 0 ? '+' : ''}
                            {pnlPct.toFixed(1)}%)
                          </span>
                        </div>

                        <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                          <span>
                            ${pos.entryOptionPrice.toFixed(2)} →{' '}
                            <strong className="text-slate-200">
                              ${pos.currentOptionPrice.toFixed(2)}
                            </strong>
                          </span>
                          <span>
                            Spot @ ${pos.entrySpot.toFixed(2)} ({pos.entryRegime})
                          </span>
                        </div>

                        <div className="mt-1.5 flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-[9px]">
                            {pos.targetSpot !== null && (
                              <span className="rounded bg-emerald-500/15 px-1 py-0.5 text-emerald-300">
                                TP ${pos.targetSpot.toFixed(2)}
                              </span>
                            )}
                            {pos.stopSpot !== null && (
                              <span className="rounded bg-rose-500/15 px-1 py-0.5 text-rose-300">
                                SL ${pos.stopSpot.toFixed(2)}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => onClosePosition(pos.id)}
                            className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-200 hover:border-rose-500/50 hover:bg-rose-500/20 hover:text-rose-200"
                          >
                            Close
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        ) : (
          /* Journal Tab */
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between rounded border border-slate-800/80 bg-[#0d111a] px-2 py-1.5 font-mono text-[10px]">
              <span className="text-slate-400">
                Win Rate:{' '}
                <strong className="text-slate-100">
                  {summary.winRate !== null
                    ? `${summary.winRate.toFixed(0)}%`
                    : '—'}
                </strong>
              </span>
              <span className="text-slate-400">
                Total:{' '}
                <strong
                  className={
                    summary.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }
                >
                  {formatDollars(summary.totalPnl, true)}
                </strong>
              </span>
            </div>

            {account.closedTrades.length === 0 ? (
              <div className="rounded border border-dashed border-slate-800 px-2.5 py-4 text-center font-mono text-[10px] text-slate-500">
                No closed paper trades yet.
              </div>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {account.closedTrades.map((trade) => {
                  const isWin = trade.pnlDollars >= 0;
                  return (
                    <li
                      key={trade.id}
                      className="rounded border border-slate-800/80 bg-[#0d111a] p-2 font-mono text-[10px]"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-200">
                          {formatContractShort(trade)}{' '}
                          <span className="text-slate-500">×{trade.contracts}</span>
                        </span>
                        <span
                          className={`font-bold ${
                            isWin ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {formatDollars(trade.pnlDollars, true)} (
                          {trade.pnlPct >= 0 ? '+' : ''}
                          {trade.pnlPct.toFixed(1)}%)
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[9px] text-slate-400">
                        <span>
                          ${trade.entryOptionPrice.toFixed(2)} → $
                          {trade.exitOptionPrice.toFixed(2)}
                        </span>
                        <span className="flex items-center gap-1">
                          <span
                            className={`rounded px-1 py-0 ${
                              trade.entryRegime === '+GEX'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {trade.entryRegime}
                          </span>
                          <span className="rounded bg-slate-800 px-1 py-0 text-slate-300">
                            {trade.exitReason}
                          </span>
                          <span>
                            {EST_TRADE_TIME_FMT.format(new Date(trade.closedAt))}
                          </span>
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
