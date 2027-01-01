import { getMockCandles } from '@/lib/mockCandles';
import type {
  CandlesData,
  GexData,
  LatestCandlesData,
  NewsFeedData,
  SymbolTicker,
  Timeframe,
} from '@/types/gex';
import type { ZeroDteChainData } from '@/types/paper';

const DEFAULT_API_URL = 'http://localhost:8000';

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  const base = configured && configured.length > 0 ? configured : DEFAULT_API_URL;
  return base.replace(/\/+$/, '');
}

const LOCAL_MOCK_SNAPSHOTS: Record<SymbolTicker, Omit<GexData, 'updated_at'>> = {
  SPY: {
    symbol: 'SPY',
    spot: 736.15,
    net_gex: 5_353_975_631.25,
    regime: '+GEX',
    levels: {
      cw_0dte: 738.0,
      cw_all: 740.0,
      zero_gamma: 731.09,
      pw_0dte: 729.0,
    },
    market_structure: {
      pmh: 737.4,
      pml: 732.8,
      pdh: 736.85,
      pdl: 730.4,
      open: 734.5,
      orb5h: 735.65,
      orb5l: 733.9,
    },
    profile_0dte: [
      { strike: 727, net_gex: -247_000_000, call_gex: 0, put_gex: -247_000_000 },
      { strike: 729, net_gex: -781_000_000, call_gex: 0, put_gex: -781_000_000 },
      { strike: 730, net_gex: -440_000_000, call_gex: 0, put_gex: -440_000_000 },
      { strike: 731, net_gex: -36_000_000, call_gex: 145_000_000, put_gex: -181_000_000 },
      { strike: 732, net_gex: 267_000_000, call_gex: 488_000_000, put_gex: -221_000_000 },
      { strike: 735, net_gex: 810_000_000, call_gex: 810_000_000, put_gex: 0 },
      { strike: 736, net_gex: 1_066_000_000, call_gex: 1_066_000_000, put_gex: 0 },
      { strike: 738, net_gex: 1_545_000_000, call_gex: 1_545_000_000, put_gex: 0 },
      { strike: 740, net_gex: 607_000_000, call_gex: 607_000_000, put_gex: 0 },
    ],
    profile_all: [
      { strike: 727, net_gex: -247_000_000, call_gex: 0, put_gex: -247_000_000 },
      { strike: 729, net_gex: -1_008_000_000, call_gex: 0, put_gex: -1_008_000_000 },
      { strike: 730, net_gex: -440_000_000, call_gex: 0, put_gex: -440_000_000 },
      { strike: 731, net_gex: -50_000_000, call_gex: 165_000_000, put_gex: -215_000_000 },
      { strike: 732, net_gex: 492_000_000, call_gex: 713_000_000, put_gex: -221_000_000 },
      { strike: 735, net_gex: 810_000_000, call_gex: 810_000_000, put_gex: 0 },
      { strike: 736, net_gex: 1_066_000_000, call_gex: 1_066_000_000, put_gex: 0 },
      { strike: 738, net_gex: 1_998_000_000, call_gex: 1_998_000_000, put_gex: 0 },
      { strike: 740, net_gex: 2_401_000_000, call_gex: 2_401_000_000, put_gex: 0 },
    ],
    source: 'mock',
    localFallback: true,
  },
  QQQ: {
    symbol: 'QQQ',
    spot: 675.8,
    net_gex: -1_294_532_136.58,
    regime: '-GEX',
    levels: {
      cw_0dte: 681.0,
      cw_all: 684.0,
      zero_gamma: 678.27,
      pw_0dte: 670.0,
    },
    market_structure: {
      pmh: 679.2,
      pml: 673.1,
      pdh: 680.45,
      pdl: 671.8,
      open: 677.6,
      orb5h: 678.4,
      orb5l: 676.25,
    },
    profile_0dte: [
      { strike: 668, net_gex: -340_000_000, call_gex: 0, put_gex: -340_000_000 },
      { strike: 670, net_gex: -953_000_000, call_gex: 0, put_gex: -953_000_000 },
      { strike: 672, net_gex: -652_000_000, call_gex: 0, put_gex: -652_000_000 },
      { strike: 674, net_gex: -677_000_000, call_gex: 0, put_gex: -677_000_000 },
      { strike: 676, net_gex: -337_000_000, call_gex: 337_000_000, put_gex: -674_000_000 },
      { strike: 678, net_gex: -72_000_000, call_gex: 375_000_000, put_gex: -447_000_000 },
      { strike: 679, net_gex: 161_000_000, call_gex: 380_000_000, put_gex: -219_000_000 },
      { strike: 681, net_gex: 730_000_000, call_gex: 730_000_000, put_gex: 0 },
      { strike: 684, net_gex: 351_000_000, call_gex: 351_000_000, put_gex: 0 },
    ],
    profile_all: [
      { strike: 668, net_gex: -340_000_000, call_gex: 0, put_gex: -340_000_000 },
      { strike: 670, net_gex: -1_315_000_000, call_gex: 0, put_gex: -1_315_000_000 },
      { strike: 672, net_gex: -652_000_000, call_gex: 0, put_gex: -652_000_000 },
      { strike: 674, net_gex: -978_000_000, call_gex: 0, put_gex: -978_000_000 },
      { strike: 676, net_gex: -337_000_000, call_gex: 337_000_000, put_gex: -674_000_000 },
      { strike: 678, net_gex: -103_000_000, call_gex: 484_000_000, put_gex: -587_000_000 },
      { strike: 679, net_gex: 278_000_000, call_gex: 497_000_000, put_gex: -219_000_000 },
      { strike: 681, net_gex: 968_000_000, call_gex: 968_000_000, put_gex: 0 },
      { strike: 684, net_gex: 1_315_000_000, call_gex: 1_315_000_000, put_gex: 0 },
    ],
    source: 'mock',
    localFallback: true,
  },
};

export function getLocalFallbackGex(symbol: SymbolTicker): GexData {
  return {
    ...LOCAL_MOCK_SNAPSHOTS[symbol],
    updated_at: new Date().toISOString(),
    localFallback: true,
  };
}

export async function fetchGexData(
  symbol: SymbolTicker,
  externalSignal?: AbortSignal,
): Promise<GexData> {
  const url = `${getApiBaseUrl()}/api/gex?symbol=${encodeURIComponent(symbol)}`;
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), 12000);

  const onExternalAbort = () => timeoutController.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: timeoutController.signal,
    });

    if (!response.ok) {
      throw new Error(`Backend responded with HTTP ${response.status}`);
    }

    const data = (await response.json()) as GexData;
    if (
      !data ||
      typeof data.spot !== 'number' ||
      !data.levels ||
      !data.market_structure
    ) {
      throw new Error('Malformed GEX payload from backend');
    }

    return {
      ...data,
      profile_0dte: Array.isArray(data.profile_0dte) ? data.profile_0dte : [],
      profile_all: Array.isArray(data.profile_all) ? data.profile_all : [],
      localFallback: false,
    };
  } catch (err) {
    if (externalSignal?.aborted) {
      throw err;
    }
    return getLocalFallbackGex(symbol);
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export function getLocalFallbackCandles(
  symbol: SymbolTicker,
  timeframe: Timeframe,
  targetSpot?: number,
): CandlesData {
  const bars = getMockCandles(symbol, timeframe, targetSpot);
  return {
    symbol,
    timeframe,
    bars,
    orb5_start_time: bars.length > 0 ? bars[0].time : null,
    source: 'mock',
    updated_at: new Date().toISOString(),
  };
}

export async function fetchCandlesData(
  symbol: SymbolTicker,
  timeframe: Timeframe,
  fallbackSpot?: number,
  externalSignal?: AbortSignal,
): Promise<CandlesData> {
  const url = `${getApiBaseUrl()}/api/candles?symbol=${encodeURIComponent(
    symbol,
  )}&timeframe=${encodeURIComponent(timeframe)}`;
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), 12000);

  const onExternalAbort = () => timeoutController.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: timeoutController.signal,
    });

    if (!response.ok) {
      throw new Error(`Candles endpoint responded with HTTP ${response.status}`);
    }

    const data = (await response.json()) as CandlesData;
    if (!data || !Array.isArray(data.bars) || data.bars.length === 0) {
      throw new Error('Malformed or empty candles payload from backend');
    }

    return data;
  } catch (err) {
    if (externalSignal?.aborted) {
      throw err;
    }
    return getLocalFallbackCandles(symbol, timeframe, fallbackSpot);
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function fetchLatestCandles(
  symbol: SymbolTicker,
  timeframe: Timeframe,
  externalSignal?: AbortSignal,
): Promise<LatestCandlesData | null> {
  const url = `${getApiBaseUrl()}/api/candles/latest?symbol=${encodeURIComponent(
    symbol,
  )}&timeframe=${encodeURIComponent(timeframe)}`;
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), 6000);

  const onExternalAbort = () => timeoutController.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: timeoutController.signal,
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as LatestCandlesData;
    if (!data || !Array.isArray(data.bars) || data.bars.length === 0) {
      return null;
    }

    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function fetchLiveNews(
  limit = 60,
  tickers: string[] = [],
  externalSignal?: AbortSignal,
): Promise<NewsFeedData | null> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (tickers.length > 0) {
    params.set('tickers', tickers.join(','));
  }
  const url = `${getApiBaseUrl()}/api/news?${params.toString()}`;
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), 8000);

  const onExternalAbort = () => timeoutController.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: timeoutController.signal,
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as NewsFeedData;
    if (!data || !Array.isArray(data.items)) {
      return null;
    }

    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function fetchZeroDteChain(
  symbol: SymbolTicker,
  externalSignal?: AbortSignal,
): Promise<ZeroDteChainData | null> {
  const url = `${getApiBaseUrl()}/api/options/0dte?symbol=${encodeURIComponent(
    symbol,
  )}`;
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), 12000);

  const onExternalAbort = () => timeoutController.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: timeoutController.signal,
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as ZeroDteChainData;
    if (!data || !Array.isArray(data.contracts) || data.contracts.length === 0) {
      return null;
    }

    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}
