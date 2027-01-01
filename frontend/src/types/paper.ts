import type { DataSource, GexRegime, SymbolTicker } from '@/types/gex';

export type OptionType = 'call' | 'put';

export type TradeExitReason = 'MANUAL' | 'TP' | 'SL';

export interface OptionQuote {
  contract_symbol: string;
  strike: number;
  option_type: OptionType;
  bid: number;
  ask: number;
  last: number;
  mid: number;
  iv: number;
  delta: number;
  gamma: number;
  open_interest: number;
  volume: number;
}

export interface ZeroDteChainData {
  symbol: SymbolTicker;
  expiration: string;
  spot: number;
  contracts: OptionQuote[];
  source: DataSource;
  updated_at: string;
}

export interface PaperOptionPosition {
  id: string;
  symbol: SymbolTicker;
  contractSymbol: string;
  expiration: string;
  optionType: OptionType;
  strike: number;
  contracts: number;
  /** Entry premium per share (multiply by 100 * contracts for total cost). */
  entryOptionPrice: number;
  /** Current mark / bid premium per share. */
  currentOptionPrice: number;
  /** Latest delta/gamma cached for smooth live mark interpolation between option polls. */
  delta: number;
  gamma: number;
  /** Underlying spot price at the moment of entry (plotted on chart). */
  entrySpot: number;
  /** Last underlying spot used to mark currentOptionPrice. */
  lastMarkedSpot: number;
  /** Candle UTCTimestamp (seconds) at entry for on-chart execution markers. */
  entryTime: number;
  entryRegime: GexRegime;
  /** Optional underlying spot price triggers. */
  stopSpot: number | null;
  targetSpot: number | null;
  openedAt: string;
}

export interface ClosedPaperTrade {
  id: string;
  symbol: SymbolTicker;
  contractSymbol: string;
  expiration: string;
  optionType: OptionType;
  strike: number;
  contracts: number;
  entryOptionPrice: number;
  exitOptionPrice: number;
  entrySpot: number;
  exitSpot: number;
  entryTime: number;
  exitTime: number;
  pnlDollars: number;
  pnlPct: number;
  entryRegime: GexRegime;
  exitReason: TradeExitReason;
  openedAt: string;
  closedAt: string;
}

export interface PaperAccountState {
  startingCash: number;
  cash: number;
  positions: PaperOptionPosition[];
  closedTrades: ClosedPaperTrade[];
}
