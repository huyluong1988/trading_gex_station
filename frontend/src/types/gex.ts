export type SymbolTicker = 'SPY' | 'QQQ';

export type Timeframe = '1m' | '5m';

export type GexRegime = '+GEX' | '-GEX';

export type DataSource = 'delayed_api' | 'mock';

export interface GexLevels {
  cw_0dte: number;
  cw_all: number;
  zero_gamma: number;
  pw_0dte: number;
}

export interface MarketStructure {
  pmh: number;
  pml: number;
  pdh: number;
  pdl: number;
  open: number;
  orb5h: number;
  orb5l: number;
}

export type MarketStructureKey = keyof MarketStructure;

export type GexProfileMode = '0dte' | 'all';

export interface StrikeGexPoint {
  strike: number;
  net_gex: number;
  call_gex: number;
  put_gex: number;
}

export interface GexData {
  symbol: SymbolTicker;
  spot: number;
  net_gex: number;
  regime: GexRegime;
  levels: GexLevels;
  market_structure: MarketStructure;
  profile_0dte: StrikeGexPoint[];
  profile_all: StrikeGexPoint[];
  source: DataSource;
  updated_at: string;
  /** True when the Python backend was unreachable and local fallback data was used. */
  localFallback?: boolean;
}

export interface OhlcBar {
  /** Unix timestamp in seconds (UTCTimestamp). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CandlesData {
  symbol: SymbolTicker;
  timeframe: Timeframe;
  bars: OhlcBar[];
  orb5_start_time: number | null;
  source: DataSource;
  updated_at: string;
}

export interface LatestCandlesData {
  symbol: SymbolTicker;
  timeframe: Timeframe;
  bars: OhlcBar[];
  spot: number;
  source: DataSource;
  updated_at: string;
}

export interface CandleTickBatch {
  seq: number;
  bars: OhlcBar[];
}

export type NewsSourceId = 'financialjuice' | 'cnbc' | 'marketwatch' | 'yahoo';

export interface NewsItem {
  id: string;
  title: string;
  url: string;
  source: NewsSourceId;
  source_label: string;
  published_at: string;
  timestamp: number;
  is_breaking: boolean;
  tickers: string[];
}

export interface NewsFeedData {
  items: NewsItem[];
  sources_online: string[];
  updated_at: string;
}
