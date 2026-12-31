import { getMockCandles } from '@/lib/mockCandles';
import type {
  CandlesData,
  GexData,
  LatestCandlesData,
  NewsFeedData,
  SymbolTicker,
  Timeframe,
} from '@/types/gex';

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
