import type { OhlcBar, SymbolTicker, Timeframe } from '@/types/gex';

interface MockProfile {
  baseSpot: number;
  baseOpen: number;
  seed: number;
  volatility: number;
  /** Key intraday inflection offsets from baseOpen (index: minute since 09:30 ET). */
  waypoints: Array<[number, number]>;
}

const PROFILES: Record<SymbolTicker, MockProfile> = {
  SPY: {
    baseSpot: 736.15,
    baseOpen: 734.5,
    seed: 73601,
    volatility: 0.24,
    waypoints: [
      [0, 0.0], // 09:30 open ($734.50)
      [5, 1.05], // ORB5 push toward $735.55
      [25, -0.75], // early dip testing below ORB5L
      [55, -2.35], // flush toward PML ($732.80) / above Zero Gamma ($731.12)
      [90, -0.4], // dealer long-gamma dip buy reclaim
      [135, 1.65], // mid-morning grind above open
      [180, 2.75], // test toward PMH ($737.40) & Call Wall ($738.00)
      [225, 1.1], // midday consolidation
      [270, 2.35], // afternoon push
      [310, 1.65], // settle near $736.15 spot
    ],
  },
  QQQ: {
    baseSpot: 675.8,
    baseOpen: 677.6,
    seed: 67609,
    volatility: 0.42,
    waypoints: [
      [0, 0.0], // 09:30 open ($677.60)
      [5, 0.65], // quick ORB5 spike toward Zero Gamma (~$678.28)
      [25, -1.6], // rejection under Zero Gamma (-GEX acceleration)
      [60, -4.2], // sharp drop testing PML ($673.10)
      [105, -2.1], // volatile short-covering bounce
      [150, -5.1], // secondary sell wave toward PDL ($671.80)
      [195, -2.8], // afternoon bounce
      [245, -0.45], // retest of open ($677.60)
      [285, -2.65], // choppy -GEX fade
      [310, -1.8], // settle near $675.80 spot
    ],
  },
};

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function interpolateWaypoints(
  minute: number,
  waypoints: Array<[number, number]>,
): number {
  if (minute <= waypoints[0][0]) return waypoints[0][1];
  for (let i = 1; i < waypoints.length; i += 1) {
    const [m1, v1] = waypoints[i - 1];
    const [m2, v2] = waypoints[i];
    if (minute <= m2) {
      const t = (minute - m1) / (m2 - m1);
      // Smoothstep easing for natural intraday drift
      const eased = t * t * (3 - 2 * t);
      return v1 + (v2 - v1) * eased;
    }
  }
  return waypoints[waypoints.length - 1][1];
}

function getSessionStartUtcSeconds(): number {
  // Anchor session at 09:30 ET (14:30 UTC in EST) on a fixed recent weekday
  // so SSR/CSR hydration and deterministic mock timestamps stay strictly ascending.
  return Math.floor(Date.UTC(2026, 11, 30, 14, 30, 0) / 1000);
}

function roundPrice(value: number): number {
  return Math.round(value * 100) / 100;
}

function generateOneMinuteBars(
  symbol: SymbolTicker,
  targetSpot?: number,
): OhlcBar[] {
  const profile = PROFILES[symbol];
  const rand = createPrng(profile.seed);
  const startSec = getSessionStartUtcSeconds();
  const totalMinutes = 311; // 09:30 ET through 14:40 ET
  const bars: OhlcBar[] = [];

  let prevClose = profile.baseOpen;
  for (let m = 0; m < totalMinutes; m += 1) {
    const target = profile.baseOpen + interpolateWaypoints(m, profile.waypoints);
    const noise = (rand() - 0.5) * profile.volatility * 1.4;
    const open = prevClose;
    // Mean-revert gently toward the intraday path while preserving candle texture
    let close = open + (target - open) * 0.38 + noise;
    if (m === totalMinutes - 1) {
      close = profile.baseSpot;
    }

    const bodyHigh = Math.max(open, close);
    const bodyLow = Math.min(open, close);
    const upperWick = rand() * profile.volatility * 0.85;
    const lowerWick = rand() * profile.volatility * 0.85;

    const high = bodyHigh + upperWick;
    const low = bodyLow - lowerWick;

    // U-shaped intraday volume profile (higher at open & late session)
    const sessionProgress = m / totalMinutes;
    const uShape = 1.6 - 1.1 * Math.sin(Math.PI * sessionProgress);
    const volBase = symbol === 'SPY' ? 280_000 : 195_000;
    const volume = Math.round(volBase * uShape * (0.65 + rand() * 0.9));

    bars.push({
      time: startSec + m * 60,
      open: roundPrice(open),
      high: roundPrice(high),
      low: roundPrice(low),
      close: roundPrice(close),
      volume,
    });

    prevClose = close;
  }

  // If live delayed API returned a different spot price than our mock center,
  // shift the entire series smoothly so candles align with live GEX levels.
  const shift =
    typeof targetSpot === 'number' && Number.isFinite(targetSpot) && targetSpot > 0
      ? targetSpot - profile.baseSpot
      : 0;

  if (Math.abs(shift) > 0.005) {
    return bars.map((bar) => ({
      ...bar,
      open: roundPrice(bar.open + shift),
      high: roundPrice(bar.high + shift),
      low: roundPrice(bar.low + shift),
      close: roundPrice(bar.close + shift),
    }));
  }

  return bars;
}

function aggregateToFiveMinute(oneMinBars: OhlcBar[]): OhlcBar[] {
  const result: OhlcBar[] = [];
  for (let i = 0; i < oneMinBars.length; i += 5) {
    const chunk = oneMinBars.slice(i, i + 5);
    if (chunk.length === 0) continue;

    let high = chunk[0].high;
    let low = chunk[0].low;
    let volume = 0;

    for (const bar of chunk) {
      if (bar.high > high) high = bar.high;
      if (bar.low < low) low = bar.low;
      volume += bar.volume;
    }

    result.push({
      time: chunk[0].time,
      open: chunk[0].open,
      high: roundPrice(high),
      low: roundPrice(low),
      close: chunk[chunk.length - 1].close,
      volume,
    });
  }
  return result;
}

export function getMockCandles(
  symbol: SymbolTicker,
  timeframe: Timeframe,
  targetSpot?: number,
): OhlcBar[] {
  const oneMin = generateOneMinuteBars(symbol, targetSpot);
  if (timeframe === '1m') {
    return oneMin;
  }
  return aggregateToFiveMinute(oneMin);
}
