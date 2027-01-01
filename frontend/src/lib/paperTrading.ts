import type { GexRegime, SymbolTicker } from '@/types/gex';
import type {
  ClosedPaperTrade,
  OptionQuote,
  PaperAccountState,
  PaperOptionPosition,
  TradeExitReason,
} from '@/types/paper';

export const PAPER_ACCOUNT_STORAGE_KEY = 'gex_paper_account_v1';
export const DEFAULT_STARTING_CASH = 25_000;

export function createInitialPaperAccount(
  startingCash = DEFAULT_STARTING_CASH,
): PaperAccountState {
  return {
    startingCash,
    cash: startingCash,
    positions: [],
    closedTrades: [],
  };
}

export function loadPaperAccount(): PaperAccountState {
  if (typeof window === 'undefined') {
    return createInitialPaperAccount();
  }
  try {
    const raw = window.localStorage.getItem(PAPER_ACCOUNT_STORAGE_KEY);
    if (!raw) return createInitialPaperAccount();
    const parsed = JSON.parse(raw) as Partial<PaperAccountState>;
    if (
      typeof parsed.cash !== 'number' ||
      typeof parsed.startingCash !== 'number' ||
      !Array.isArray(parsed.positions) ||
      !Array.isArray(parsed.closedTrades)
    ) {
      return createInitialPaperAccount();
    }
    return {
      startingCash: parsed.startingCash,
      cash: parsed.cash,
      positions: parsed.positions,
      closedTrades: parsed.closedTrades,
    };
  } catch {
    return createInitialPaperAccount();
  }
}

export function savePaperAccount(state: PaperAccountState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PAPER_ACCOUNT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

function roundMoney(v: number): number {
  return Math.round(v * 100) / 100;
}

export function formatContractShort(
  pos: Pick<PaperOptionPosition, 'symbol' | 'strike' | 'optionType'>,
): string {
  const cp = pos.optionType === 'call' ? 'C' : 'P';
  const strikeStr = Number.isInteger(pos.strike)
    ? String(pos.strike)
    : pos.strike.toFixed(1);
  return `${pos.symbol} $${strikeStr}${cp}`;
}

export function computePositionPnl(pos: PaperOptionPosition): {
  costBasis: number;
  marketValue: number;
  pnlDollars: number;
  pnlPct: number;
} {
  const multiplier = 100 * pos.contracts;
  const costBasis = roundMoney(pos.entryOptionPrice * multiplier);
  const marketValue = roundMoney(pos.currentOptionPrice * multiplier);
  const pnlDollars = roundMoney(marketValue - costBasis);
  const pnlPct = costBasis > 0 ? (pnlDollars / costBasis) * 100 : 0;
  return { costBasis, marketValue, pnlDollars, pnlPct };
}

export function computeAccountSummary(state: PaperAccountState): {
  equity: number;
  cash: number;
  openValue: number;
  unrealizedPnl: number;
  realizedPnl: number;
  totalPnl: number;
  winRate: number | null;
} {
  let openValue = 0;
  let unrealizedPnl = 0;
  for (const pos of state.positions) {
    const { marketValue, pnlDollars } = computePositionPnl(pos);
    openValue += marketValue;
    unrealizedPnl += pnlDollars;
  }

  let realizedPnl = 0;
  let wins = 0;
  for (const trade of state.closedTrades) {
    realizedPnl += trade.pnlDollars;
    if (trade.pnlDollars > 0) wins += 1;
  }

  const equity = roundMoney(state.cash + openValue);
  const totalPnl = roundMoney(equity - state.startingCash);
  const winRate =
    state.closedTrades.length > 0
      ? (wins / state.closedTrades.length) * 100
      : null;

  return {
    equity,
    cash: roundMoney(state.cash),
    openValue: roundMoney(openValue),
    unrealizedPnl: roundMoney(unrealizedPnl),
    realizedPnl: roundMoney(realizedPnl),
    totalPnl,
    winRate,
  };
}

export function openPaperOptionOrder(
  state: PaperAccountState,
  params: {
    symbol: SymbolTicker;
    expiration: string;
    quote: OptionQuote;
    contracts: number;
    spot: number;
    candleTime: number;
    regime: GexRegime;
    stopSpot: number | null;
    targetSpot: number | null;
  },
): { nextState: PaperAccountState; error?: string } {
  const qty = Math.max(1, Math.floor(params.contracts));
  const fillPrice = roundMoney(
    params.quote.mid > 0
      ? params.quote.mid
      : params.quote.ask > 0
        ? params.quote.ask
        : params.quote.last,
  );
  if (fillPrice <= 0) {
    return { nextState: state, error: 'Selected contract has no valid mid price.' };
  }

  const totalCost = roundMoney(fillPrice * 100 * qty);
  if (totalCost > state.cash) {
    return {
      nextState: state,
      error: `Insufficient cash ($${state.cash.toFixed(0)} available, need $${totalCost.toFixed(0)}).`,
    };
  }

  // Default to mid-price entry and mark so trades start cleanly at $0.00 P&L
  const markPrice = fillPrice;
  const nowIso = new Date().toISOString();
  const newPosition: PaperOptionPosition = {
    id: `pos-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    symbol: params.symbol,
    contractSymbol: params.quote.contract_symbol,
    expiration: params.expiration,
    optionType: params.quote.option_type,
    strike: params.quote.strike,
    contracts: qty,
    entryOptionPrice: fillPrice,
    currentOptionPrice: markPrice,
    delta: params.quote.delta,
    gamma: params.quote.gamma,
    entrySpot: roundMoney(params.spot),
    lastMarkedSpot: roundMoney(params.spot),
    entryTime: params.candleTime,
    entryRegime: params.regime,
    stopSpot: params.stopSpot,
    targetSpot: params.targetSpot,
    openedAt: nowIso,
  };

  return {
    nextState: {
      ...state,
      cash: roundMoney(state.cash - totalCost),
      positions: [newPosition, ...state.positions],
    },
  };
}

export function closePaperOptionPosition(
  state: PaperAccountState,
  positionId: string,
  params: {
    exitOptionPrice?: number;
    exitSpot: number;
    exitTime: number;
    reason?: TradeExitReason;
  },
): PaperAccountState {
  const target = state.positions.find((p) => p.id === positionId);
  if (!target) return state;

  const exitPrice = roundMoney(
    Math.max(0.01, params.exitOptionPrice ?? target.currentOptionPrice),
  );
  const multiplier = 100 * target.contracts;
  const costBasis = roundMoney(target.entryOptionPrice * multiplier);
  const proceeds = roundMoney(exitPrice * multiplier);
  const pnlDollars = roundMoney(proceeds - costBasis);
  const pnlPct = costBasis > 0 ? (pnlDollars / costBasis) * 100 : 0;

  const closedTrade: ClosedPaperTrade = {
    id: `trd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    symbol: target.symbol,
    contractSymbol: target.contractSymbol,
    expiration: target.expiration,
    optionType: target.optionType,
    strike: target.strike,
    contracts: target.contracts,
    entryOptionPrice: target.entryOptionPrice,
    exitOptionPrice: exitPrice,
    entrySpot: target.entrySpot,
    exitSpot: roundMoney(params.exitSpot),
    entryTime: target.entryTime,
    exitTime: params.exitTime,
    pnlDollars,
    pnlPct: roundMoney(pnlPct),
    entryRegime: target.entryRegime,
    exitReason: params.reason ?? 'MANUAL',
    openedAt: target.openedAt,
    closedAt: new Date().toISOString(),
  };

  return {
    ...state,
    cash: roundMoney(state.cash + proceeds),
    positions: state.positions.filter((p) => p.id !== positionId),
    closedTrades: [closedTrade, ...state.closedTrades].slice(0, 100),
  };
}

/**
 * Mark open positions for `symbol` strictly from real option quotes matched by
 * contractSymbol + expiration (using Mid price, with zero cumulative delta-gamma
 * drift), mark expired contracts at intrinsic value, and evaluate underlying
 * TP/SL spot triggers.
 */
export function markAndEvaluatePositions(
  state: PaperAccountState,
  params: {
    symbol: SymbolTicker;
    spot: number;
    candleTime: number;
    chainExpiration?: string;
    quotes?: OptionQuote[];
  },
): PaperAccountState {
  if (state.positions.length === 0) return state;

  const quoteBySymbol = new Map<string, OptionQuote>();
  const quoteByStrike = new Map<string, OptionQuote>();
  if (params.quotes) {
    for (const q of params.quotes) {
      if (q.contract_symbol) {
        quoteBySymbol.set(q.contract_symbol, q);
      }
      quoteByStrike.set(`${q.option_type}:${q.strike.toFixed(2)}`, q);
    }
  }

  let nextState = state;
  const toAutoClose: Array<{
    id: string;
    exitPrice: number;
    reason: TradeExitReason;
  }> = [];

  let anyChanged = false;
  const updatedPositions = state.positions.map((pos) => {
    if (pos.symbol !== params.symbol) return pos;

    let nextMark = pos.currentOptionPrice;
    let nextDelta = pos.delta;
    let nextGamma = pos.gamma;
    const isExpired = Boolean(
      params.chainExpiration && pos.expiration < params.chainExpiration,
    );

    if (params.quotes) {
      // Strictly match same contract/expiration so a newer expiry never overwrites an older position
      const exactQuote =
        (pos.contractSymbol ? quoteBySymbol.get(pos.contractSymbol) : undefined) ??
        (!params.chainExpiration || pos.expiration === params.chainExpiration
          ? quoteByStrike.get(`${pos.optionType}:${pos.strike.toFixed(2)}`)
          : undefined);

      if (exactQuote) {
        const mid =
          exactQuote.mid > 0
            ? exactQuote.mid
            : exactQuote.bid > 0 && exactQuote.ask > 0
              ? (exactQuote.bid + exactQuote.ask) / 2
              : exactQuote.last;
        if (mid > 0) {
          nextMark = roundMoney(mid);
        }
        nextDelta = exactQuote.delta;
        nextGamma = exactQuote.gamma;
      } else if (isExpired) {
        // Expired prior-day contract settles at intrinsic value (min $0.01)
        const intrinsic =
          pos.optionType === 'call'
            ? Math.max(0, params.spot - pos.strike)
            : Math.max(0, pos.strike - params.spot);
        nextMark = roundMoney(Math.max(0.01, intrinsic));
      }
    }

    // Check underlying Spot TP / SL triggers on every tick
    const isCall = pos.optionType === 'call';
    if (pos.targetSpot !== null) {
      const hitTp = isCall
        ? params.spot >= pos.targetSpot
        : params.spot <= pos.targetSpot;
      if (hitTp) {
        toAutoClose.push({ id: pos.id, exitPrice: nextMark, reason: 'TP' });
      }
    }
    if (
      pos.stopSpot !== null &&
      !toAutoClose.some((item) => item.id === pos.id)
    ) {
      const hitSl = isCall
        ? params.spot <= pos.stopSpot
        : params.spot >= pos.stopSpot;
      if (hitSl) {
        toAutoClose.push({ id: pos.id, exitPrice: nextMark, reason: 'SL' });
      }
    }

    if (
      nextMark !== pos.currentOptionPrice ||
      nextDelta !== pos.delta ||
      nextGamma !== pos.gamma ||
      Math.abs(params.spot - pos.lastMarkedSpot) >= 0.01
    ) {
      anyChanged = true;
      return {
        ...pos,
        currentOptionPrice: nextMark,
        delta: nextDelta,
        gamma: nextGamma,
        lastMarkedSpot: roundMoney(params.spot),
      };
    }
    return pos;
  });

  if (anyChanged) {
    nextState = { ...nextState, positions: updatedPositions };
  }

  for (const trigger of toAutoClose) {
    nextState = closePaperOptionPosition(nextState, trigger.id, {
      exitOptionPrice: trigger.exitPrice,
      exitSpot: params.spot,
      exitTime: params.candleTime,
      reason: trigger.reason,
    });
  }

  return nextState;
}
