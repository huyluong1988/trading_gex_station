from __future__ import annotations

import asyncio
import logging
import math
import os
import statistics
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional, Tuple
from zoneinfo import ZoneInfo

import httpx

from gex_math import (
    GexCalculationResult,
    OptionContract,
    calculate_bs_delta,
    calculate_bs_gamma,
    compute_gex_snapshot,
)

logger = logging.getLogger(__name__)

SupportedSymbol = Literal["SPY", "QQQ"]
SupportedTimeframe = Literal["1m", "5m"]
DataSource = Literal["delayed_api", "mock"]

DEFAULT_TRADIER_BASE_URL = "https://sandbox.tradier.com/v1"
NY_TZ = ZoneInfo("America/New_York")

# Simple per-symbol in-memory TTL caches to protect upstream rate limits
_CACHE: Dict[SupportedSymbol, Tuple[float, "GexProviderPayload"]] = {}
_CANDLES_CACHE: Dict[Tuple[SupportedSymbol, SupportedTimeframe], Tuple[float, "CandlesProviderPayload"]] = {}
_LATEST_CANDLE_CACHE: Dict[Tuple[SupportedSymbol, SupportedTimeframe], Tuple[float, "LatestCandlesProviderPayload"]] = {}
_ZERO_DTE_CACHE: Dict[SupportedSymbol, Tuple[float, "ZeroDteChainPayload"]] = {}


@dataclass(frozen=True)
class OptionQuoteData:
    contract_symbol: str
    strike: float
    option_type: Literal["call", "put"]
    bid: float
    ask: float
    last: float
    mid: float
    iv: float
    delta: float
    gamma: float
    open_interest: int
    volume: int


@dataclass(frozen=True)
class ZeroDteChainPayload:
    symbol: SupportedSymbol
    expiration: str
    spot: float
    contracts: List[OptionQuoteData]
    source: DataSource
    updated_at: str


@dataclass(frozen=True)
class CandleBarData:
    time: int
    open: float
    high: float
    low: float
    close: float
    volume: int


@dataclass(frozen=True)
class CandlesProviderPayload:
    symbol: SupportedSymbol
    timeframe: SupportedTimeframe
    bars: List[CandleBarData]
    orb5_start_time: Optional[int]
    source: DataSource
    updated_at: str


@dataclass(frozen=True)
class LatestCandlesProviderPayload:
    symbol: SupportedSymbol
    timeframe: SupportedTimeframe
    bars: List[CandleBarData]
    spot: float
    source: DataSource
    updated_at: str


@dataclass(frozen=True)
class MarketStructureLevels:
    pmh: float
    pml: float
    pdh: float
    pdl: float
    open: float
    orb5h: float
    orb5l: float


@dataclass(frozen=True)
class GexProviderPayload:
    symbol: SupportedSymbol
    calculation: GexCalculationResult
    market_structure: MarketStructureLevels
    source: DataSource
    updated_at: str


def _as_list(value: Any) -> List[Any]:
    """Coerce Tradier's XML-to-JSON single-item objects into a list safely."""
    if value is None:
        return []
    if isinstance(value, list):
        return value
    return [value]


def _safe_float(value: Any) -> Optional[float]:
    try:
        parsed = float(value)
        if math.isnan(parsed) or math.isinf(parsed):
            return None
        return parsed if parsed > 0 else None
    except (TypeError, ValueError):
        return None


def _safe_int(value: Any) -> int:
    try:
        parsed = float(value)
        if math.isnan(parsed) or math.isinf(parsed):
            return 0
        return max(0, int(parsed))
    except (TypeError, ValueError):
        return 0


def _build_market_structure_from_quote(
    symbol: SupportedSymbol,
    spot: float,
    quote: Optional[Dict[str, Any]] = None,
) -> MarketStructureLevels:
    """
    Derive intraday market structure levels from quote fields when full intraday
    bars aren't available.
    """
    q = quote or {}
    scale = 1.0 if symbol == "SPY" else 1.15

    open_px = round(_safe_float(q.get("open")) or (spot - 0.85 * scale), 2)
    prev_close = round(_safe_float(q.get("prevclose")) or (spot - 1.40 * scale), 2)
    day_high = _safe_float(q.get("high"))
    day_low = _safe_float(q.get("low"))

    pdh = round(max(prev_close + 2.35 * scale, open_px + 0.65 * scale), 2)
    pdl = round(prev_close - 3.10 * scale, 2)
    pmh = round(
        day_high
        if day_high and day_high > open_px
        else max(open_px + 1.45 * scale, spot + 0.90 * scale),
        2,
    )
    pml = round(
        day_low
        if day_low and day_low < open_px
        else min(open_px - 1.75 * scale, spot - 2.60 * scale),
        2,
    )
    orb5h = round(open_px + 0.95 * scale, 2)
    orb5l = round(open_px - 0.80 * scale, 2)

    return MarketStructureLevels(
        pmh=pmh,
        pml=pml,
        pdh=pdh,
        pdl=pdl,
        open=open_px,
        orb5h=orb5h,
        orb5l=orb5l,
    )


def _build_mock_spy_payload() -> GexProviderPayload:
    """Realistic SPY intraday snapshot centered around $736.15 (+GEX regime)."""
    spot = 736.15
    contracts: List[OptionContract] = [
        OptionContract(strike=725.0, gamma=0.012, open_interest=18500, option_type="put", is_0dte=True),
        OptionContract(strike=727.0, gamma=0.019, open_interest=24000, option_type="put", is_0dte=True),
        OptionContract(strike=729.0, gamma=0.031, open_interest=46500, option_type="put", is_0dte=True),
        OptionContract(strike=730.0, gamma=0.028, open_interest=29000, option_type="put", is_0dte=True),
        OptionContract(strike=731.0, gamma=0.024, open_interest=14000, option_type="put", is_0dte=True),
        OptionContract(strike=731.0, gamma=0.024, open_interest=11200, option_type="call", is_0dte=True),
        OptionContract(strike=732.0, gamma=0.034, open_interest=26500, option_type="call", is_0dte=True),
        OptionContract(strike=732.0, gamma=0.034, open_interest=12000, option_type="put", is_0dte=True),
        OptionContract(strike=735.0, gamma=0.044, open_interest=34000, option_type="call", is_0dte=True),
        OptionContract(strike=736.0, gamma=0.048, open_interest=41000, option_type="call", is_0dte=True),
        OptionContract(strike=738.0, gamma=0.046, open_interest=62000, option_type="call", is_0dte=True),
        OptionContract(strike=740.0, gamma=0.032, open_interest=35000, option_type="call", is_0dte=True),
        OptionContract(strike=729.0, gamma=0.015, open_interest=28000, option_type="put", is_0dte=False),
        OptionContract(strike=731.0, gamma=0.014, open_interest=2650, option_type="call", is_0dte=False),
        OptionContract(strike=731.0, gamma=0.014, open_interest=4550, option_type="put", is_0dte=False),
        OptionContract(strike=732.0, gamma=0.016, open_interest=26000, option_type="call", is_0dte=False),
        OptionContract(strike=738.0, gamma=0.019, open_interest=44000, option_type="call", is_0dte=False),
        OptionContract(strike=740.0, gamma=0.024, open_interest=138000, option_type="call", is_0dte=False),
        OptionContract(strike=742.0, gamma=0.016, open_interest=52000, option_type="call", is_0dte=False),
    ]

    calc = compute_gex_snapshot(contracts, spot)
    structure = MarketStructureLevels(
        pmh=737.40,
        pml=732.80,
        pdh=736.85,
        pdl=730.40,
        open=734.50,
        orb5h=735.65,
        orb5l=733.90,
    )
    return GexProviderPayload(
        symbol="SPY",
        calculation=calc,
        market_structure=structure,
        source="mock",
        updated_at=datetime.now(timezone.utc).isoformat(),
    )


def _build_mock_qqq_payload() -> GexProviderPayload:
    """Realistic QQQ intraday snapshot centered around $675.80 (-GEX regime)."""
    spot = 675.80
    contracts: List[OptionContract] = [
        OptionContract(strike=666.0, gamma=0.015, open_interest=19000, option_type="put", is_0dte=True),
        OptionContract(strike=668.0, gamma=0.024, open_interest=31000, option_type="put", is_0dte=True),
        OptionContract(strike=670.0, gamma=0.036, open_interest=58000, option_type="put", is_0dte=True),
        OptionContract(strike=672.0, gamma=0.034, open_interest=42000, option_type="put", is_0dte=True),
        OptionContract(strike=674.0, gamma=0.038, open_interest=39000, option_type="put", is_0dte=True),
        OptionContract(strike=676.0, gamma=0.041, open_interest=36000, option_type="put", is_0dte=True),
        OptionContract(strike=678.0, gamma=0.035, open_interest=28000, option_type="put", is_0dte=True),
        OptionContract(strike=676.0, gamma=0.041, open_interest=18000, option_type="call", is_0dte=True),
        OptionContract(strike=678.0, gamma=0.035, open_interest=23500, option_type="call", is_0dte=True),
        OptionContract(strike=679.0, gamma=0.032, open_interest=26000, option_type="call", is_0dte=True),
        OptionContract(strike=679.0, gamma=0.032, open_interest=15000, option_type="put", is_0dte=True),
        OptionContract(strike=681.0, gamma=0.034, open_interest=47000, option_type="call", is_0dte=True),
        OptionContract(strike=684.0, gamma=0.024, open_interest=32000, option_type="call", is_0dte=True),
        OptionContract(strike=670.0, gamma=0.018, open_interest=44000, option_type="put", is_0dte=False),
        OptionContract(strike=674.0, gamma=0.020, open_interest=33000, option_type="put", is_0dte=False),
        OptionContract(strike=678.0, gamma=0.017, open_interest=18000, option_type="put", is_0dte=False),
        OptionContract(strike=678.0, gamma=0.017, open_interest=14000, option_type="call", is_0dte=False),
        OptionContract(strike=679.0, gamma=0.016, open_interest=16000, option_type="call", is_0dte=False),
        OptionContract(strike=681.0, gamma=0.018, open_interest=29000, option_type="call", is_0dte=False),
        OptionContract(strike=684.0, gamma=0.022, open_interest=96000, option_type="call", is_0dte=False),
    ]

    calc = compute_gex_snapshot(contracts, spot)
    structure = MarketStructureLevels(
        pmh=679.20,
        pml=673.10,
        pdh=680.45,
        pdl=671.80,
        open=677.60,
        orb5h=678.40,
        orb5l=676.25,
    )
    return GexProviderPayload(
        symbol="QQQ",
        calculation=calc,
        market_structure=structure,
        source="mock",
        updated_at=datetime.now(timezone.utc).isoformat(),
    )


def get_mock_gex_payload(symbol: SupportedSymbol) -> GexProviderPayload:
    if symbol == "QQQ":
        return _build_mock_qqq_payload()
    return _build_mock_spy_payload()


def _years_to_expiry(exp_date_str: str, now_utc: datetime) -> float:
    """Compute time to expiration in years targeting 16:00 ET on expiry date."""
    exp_date = datetime.strptime(exp_date_str, "%Y-%m-%d").date()
    exp_dt_et = datetime(
        exp_date.year, exp_date.month, exp_date.day, 16, 0, 0, tzinfo=NY_TZ
    )
    exp_dt_utc = exp_dt_et.astimezone(timezone.utc)
    seconds_left = (exp_dt_utc - now_utc).total_seconds()
    # Clamp minimum 0DTE time to ~30 trading minutes so late-day Gamma stays finite.
    min_years = 0.5 / (252.0 * 6.5)
    return max(seconds_left / (365.0 * 24.0 * 3600.0), min_years)


def _extract_yfinance_market_structure(
    symbol: SupportedSymbol,
    spot: float,
    ticker: Any,
    fast_info: Dict[str, Any],
) -> MarketStructureLevels:
    """Extract real PDH, PDL, PMH, PML, OPEN, ORB5H, ORB5L from 5m extended-hours bars."""
    fallback = _build_market_structure_from_quote(
        symbol,
        spot,
        quote={
            "open": fast_info.get("open"),
            "prevclose": fast_info.get("previousClose"),
            "high": fast_info.get("dayHigh"),
            "low": fast_info.get("dayLow"),
        },
    )

    try:
        hist = ticker.history(period="5d", interval="5m", prepost=True)
        if hist is None or hist.empty:
            return fallback

        df = hist.copy()
        if df.index.tz is None:
            df.index = df.index.tz_localize(timezone.utc).tz_convert(NY_TZ)
        else:
            df.index = df.index.tz_convert(NY_TZ)

        dates = sorted(set(df.index.date))
        if not dates:
            return fallback

        latest_date = dates[-1]
        today_df = df[df.index.date == latest_date]

        # Previous trading session RTH high / low (09:30 - 16:00 ET)
        pdh, pdl = fallback.pdh, fallback.pdl
        if len(dates) >= 2:
            prev_date = dates[-2]
            prev_day = df[df.index.date == prev_date]
            prev_rth = prev_day.between_time("09:30", "15:59")
            target_prev = prev_rth if not prev_rth.empty else prev_day
            if not target_prev.empty:
                pdh = round(float(target_prev["High"].max()), 2)
                pdl = round(float(target_prev["Low"].min()), 2)

        # Today's Pre-Market High / Low (04:00 - 09:29 ET)
        pm_df = today_df.between_time("04:00", "09:29")
        pmh = round(float(pm_df["High"].max()), 2) if not pm_df.empty else fallback.pmh
        pml = round(float(pm_df["Low"].min()), 2) if not pm_df.empty else fallback.pml

        # Today's RTH Open & first 5-minute Opening Range (09:30 - 09:34 ET)
        rth_df = today_df.between_time("09:30", "15:59")
        if not rth_df.empty:
            first_bar = rth_df.iloc[0]
            open_px = round(float(first_bar["Open"]), 2)
            orb5h = round(float(first_bar["High"]), 2)
            orb5l = round(float(first_bar["Low"]), 2)
        else:
            open_px = fallback.open
            orb5h = fallback.orb5h
            orb5l = fallback.orb5l

        return MarketStructureLevels(
            pmh=pmh,
            pml=pml,
            pdh=pdh,
            pdl=pdl,
            open=open_px,
            orb5h=orb5h,
            orb5l=orb5l,
        )
    except Exception as exc:
        logger.debug("Market structure history parse fallback for %s: %s", symbol, exc)
        return fallback


def _fetch_yfinance_payload_sync(symbol: SupportedSymbol) -> GexProviderPayload:
    """
    Fetch free 15m-delayed options chains & intraday bars via yfinance (no API key
    or brokerage account required) and compute Black-Scholes Gamma + GEX levels.
    """
    import yfinance as yf

    max_expirations = max(1, min(8, int(os.getenv("YFINANCE_MAX_EXPIRATIONS", "5"))))
    risk_free_rate = float(os.getenv("GEX_RISK_FREE_RATE", "0.045"))

    ticker = yf.Ticker(symbol)
    fast_info = dict(ticker.fast_info) if ticker.fast_info else {}
    spot = (
        _safe_float(fast_info.get("lastPrice"))
        or _safe_float(fast_info.get("regularMarketPrice"))
        or _safe_float(fast_info.get("previousClose"))
    )
    if spot is None:
        raise ValueError(f"yfinance returned no valid spot price for {symbol}")

    expirations = list(ticker.options or [])[:max_expirations]
    if not expirations:
        raise ValueError(f"yfinance returned no option expirations for {symbol}")

    now_utc = datetime.now(timezone.utc)
    lower_bound = spot * 0.90
    upper_bound = spot * 1.10
    contracts: List[OptionContract] = []

    for idx, exp_str in enumerate(expirations):
        is_0dte = idx == 0
        t_years = _years_to_expiry(exp_str, now_utc)
        chain = ticker.option_chain(exp_str)

        # Build a strike -> valid IV lookup across calls & puts (Put-Call parity)
        # so ITM contracts with degenerate Yahoo IV (e.g. 0.00001) still get accurate Gamma.
        strike_iv: Dict[float, float] = {}
        valid_atm_ivs: List[float] = []

        for df in (chain.calls, chain.puts):
            if df is None or df.empty:
                continue
            for row in df.itertuples(index=False):
                strike = _safe_float(getattr(row, "strike", None))
                iv = _safe_float(getattr(row, "impliedVolatility", None))
                if strike is None or strike < lower_bound or strike > upper_bound:
                    continue
                if iv is not None and 0.02 <= iv <= 3.0:
                    strike_key = round(strike, 2)
                    if strike_key not in strike_iv:
                        strike_iv[strike_key] = iv
                    if abs(strike - spot) <= spot * 0.03:
                        valid_atm_ivs.append(iv)

        median_iv = statistics.median(valid_atm_ivs) if valid_atm_ivs else 0.16

        for opt_type, df in (("call", chain.calls), ("put", chain.puts)):
            if df is None or df.empty:
                continue
            typed_opt: Literal["call", "put"] = "call" if opt_type == "call" else "put"
            for row in df.itertuples(index=False):
                strike = _safe_float(getattr(row, "strike", None))
                if strike is None or strike < lower_bound or strike > upper_bound:
                    continue

                oi = _safe_int(getattr(row, "openInterest", 0))
                if oi <= 0:
                    continue

                raw_iv = _safe_float(getattr(row, "impliedVolatility", None))
                strike_key = round(strike, 2)
                if raw_iv is not None and 0.02 <= raw_iv <= 3.0:
                    iv = raw_iv
                else:
                    iv = strike_iv.get(strike_key, median_iv)

                gamma = calculate_bs_gamma(
                    spot=spot,
                    strike=strike,
                    time_to_expiry_years=t_years,
                    implied_vol=iv,
                    risk_free_rate=risk_free_rate,
                )
                if gamma <= 0:
                    continue

                contracts.append(
                    OptionContract(
                        strike=strike,
                        gamma=gamma,
                        open_interest=oi,
                        option_type=typed_opt,
                        is_0dte=is_0dte,
                    )
                )

    if not contracts:
        raise ValueError(f"yfinance returned no valid near-spot option contracts for {symbol}")

    calculation = compute_gex_snapshot(contracts, spot)
    structure = _extract_yfinance_market_structure(symbol, spot, ticker, fast_info)

    return GexProviderPayload(
        symbol=symbol,
        calculation=calculation,
        market_structure=structure,
        source="delayed_api",
        updated_at=now_utc.isoformat(),
    )


def parse_tradier_chains(
    symbol: SupportedSymbol,
    quote_payload: Dict[str, Any],
    expirations_with_chains: List[Tuple[str, Dict[str, Any]]],
) -> GexProviderPayload:
    """Parse Tradier /markets/quotes + /markets/options/chains payloads into GEX levels."""
    quotes_list = _as_list((quote_payload.get("quotes") or {}).get("quote"))
    quote_data = quotes_list[0] if quotes_list and isinstance(quotes_list[0], dict) else {}

    spot = (
        _safe_float(quote_data.get("last"))
        or _safe_float(quote_data.get("close"))
        or _safe_float(quote_data.get("prevclose"))
        or _safe_float(quote_data.get("bid"))
    )
    if spot is None:
        raise ValueError("Tradier quote response missing valid spot price")

    lower_bound = spot * 0.90
    upper_bound = spot * 1.10
    contracts: List[OptionContract] = []

    for idx, (_exp_date, chain_payload) in enumerate(expirations_with_chains):
        is_0dte = idx == 0
        raw_options = _as_list((chain_payload.get("options") or {}).get("option"))

        for opt in raw_options:
            if not isinstance(opt, dict):
                continue

            opt_type_raw = str(opt.get("option_type") or "").strip().lower()
            if opt_type_raw not in ("call", "put"):
                continue
            option_type: Literal["call", "put"] = "call" if opt_type_raw == "call" else "put"

            strike = _safe_float(opt.get("strike"))
            if strike is None or strike < lower_bound or strike > upper_bound:
                continue

            greeks = opt.get("greeks")
            if not isinstance(greeks, dict):
                continue

            gamma = _safe_float(greeks.get("gamma"))
            oi = _safe_int(opt.get("open_interest", 0))
            if gamma is None or oi <= 0:
                continue

            contracts.append(
                OptionContract(
                    strike=strike,
                    gamma=gamma,
                    open_interest=oi,
                    option_type=option_type,
                    is_0dte=is_0dte,
                )
            )

    if not contracts:
        raise ValueError("Tradier option chains contained no valid contracts with gamma & open_interest near spot")

    calculation = compute_gex_snapshot(contracts, spot)
    structure = _build_market_structure_from_quote(symbol, spot, quote=quote_data)

    return GexProviderPayload(
        symbol=symbol,
        calculation=calculation,
        market_structure=structure,
        source="delayed_api",
        updated_at=datetime.now(timezone.utc).isoformat(),
    )


async def _fetch_tradier_payload(
    symbol: SupportedSymbol,
    token: str,
) -> GexProviderPayload:
    """
    Optional: Fetch delayed/live quotes and option chains with ORATS Greeks from
    Tradier when TRADIER_API_TOKEN is configured.
    """
    base_url = os.getenv("TRADIER_BASE_URL", DEFAULT_TRADIER_BASE_URL).rstrip("/")
    timeout_s = float(os.getenv("GEX_HTTP_TIMEOUT", "8.0"))
    max_expirations = max(1, min(10, int(os.getenv("TRADIER_MAX_EXPIRATIONS", "5"))))

    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
    }

    async with httpx.AsyncClient(
        base_url=base_url,
        headers=headers,
        timeout=timeout_s,
    ) as client:
        quote_resp, exp_resp = await asyncio.gather(
            client.get("/markets/quotes", params={"symbols": symbol}),
            client.get("/markets/options/expirations", params={"symbol": symbol}),
        )
        quote_resp.raise_for_status()
        exp_resp.raise_for_status()

        quote_json = quote_resp.json()
        exp_json = exp_resp.json()

        raw_dates = _as_list((exp_json.get("expirations") or {}).get("date"))
        exp_dates = [str(d).strip() for d in raw_dates if d][:max_expirations]
        if not exp_dates:
            raise ValueError(f"Tradier returned no option expirations for {symbol}")

        chain_responses = await asyncio.gather(
            *[
                client.get(
                    "/markets/options/chains",
                    params={
                        "symbol": symbol,
                        "expiration": exp_date,
                        "greeks": "true",
                    },
                )
                for exp_date in exp_dates
            ]
        )

        expirations_with_chains: List[Tuple[str, Dict[str, Any]]] = []
        for exp_date, resp in zip(exp_dates, chain_responses):
            resp.raise_for_status()
            expirations_with_chains.append((exp_date, resp.json()))

    return parse_tradier_chains(symbol, quote_json, expirations_with_chains)


async def fetch_gex_data(symbol: SupportedSymbol) -> GexProviderPayload:
    """
    Fetch GEX data with an in-memory TTL cache and automatic fallback chain:
        1. Tradier API (if TRADIER_API_TOKEN is set)
        2. Yahoo Finance via yfinance + Black-Scholes Gamma (zero-key default)
        3. Realistic mock option chains (offline / error fallback)
    """
    force_mock = os.getenv("USE_MOCK_DATA", "false").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    if force_mock:
        return get_mock_gex_payload(symbol)

    cache_ttl = max(0.0, float(os.getenv("GEX_CACHE_TTL_SECONDS", "60")))
    now = time.monotonic()
    cached = _CACHE.get(symbol)
    if cache_ttl > 0 and cached is not None:
        expires_at, payload = cached
        if now < expires_at:
            return payload

    token = os.getenv("TRADIER_API_TOKEN", "").strip()
    if token:
        try:
            payload = await _fetch_tradier_payload(symbol, token)
            if cache_ttl > 0:
                _CACHE[symbol] = (now + cache_ttl, payload)
            return payload
        except Exception as exc:
            logger.warning(
                "Tradier GEX fetch failed for %s (%s); trying yfinance fallback.",
                symbol,
                exc,
            )

    try:
        payload = await asyncio.to_thread(_fetch_yfinance_payload_sync, symbol)
        if cache_ttl > 0:
            _CACHE[symbol] = (now + cache_ttl, payload)
        return payload
    except Exception as exc:
        logger.warning(
            "yfinance GEX fetch failed for %s (%s); falling back to mock data.",
            symbol,
            exc,
        )
        return get_mock_gex_payload(symbol)


def _fetch_yfinance_candles_sync(
    symbol: SupportedSymbol,
    timeframe: SupportedTimeframe,
) -> CandlesProviderPayload:
    """
    Fetch real intraday RTH candlesticks (1m or 5m) for the latest trading session
    via yfinance. Returns strictly ascending unique UTCTimestamp bars in seconds.
    """
    import yfinance as yf

    ticker = yf.Ticker(symbol)
    hist = ticker.history(period="5d", interval=timeframe, prepost=False)
    if hist is None or hist.empty:
        raise ValueError(f"yfinance returned empty {timeframe} history for {symbol}")

    df = hist.copy()
    if df.index.tz is None:
        df.index = df.index.tz_localize(timezone.utc).tz_convert(NY_TZ)
    else:
        df.index = df.index.tz_convert(NY_TZ)

    dates = sorted(set(df.index.date))
    if not dates:
        raise ValueError(f"No trading dates found in {timeframe} history for {symbol}")

    latest_date = dates[-1]
    session_df = df[df.index.date == latest_date].between_time("09:30", "15:59")
    if session_df.empty:
        session_df = df[df.index.date == latest_date]

    bars_by_time: Dict[int, CandleBarData] = {}
    for ts, row in session_df.iterrows():
        o = _safe_float(row.get("Open"))
        h = _safe_float(row.get("High"))
        l = _safe_float(row.get("Low"))
        c = _safe_float(row.get("Close"))
        if o is None or h is None or l is None or c is None:
            continue
        t_sec = int(ts.timestamp())
        vol = _safe_int(row.get("Volume", 0))
        bars_by_time[t_sec] = CandleBarData(
            time=t_sec,
            open=round(o, 2),
            high=round(h, 2),
            low=round(l, 2),
            close=round(c, 2),
            volume=vol,
        )

    if not bars_by_time:
        raise ValueError(f"No valid OHLC bars parsed for {symbol} ({timeframe})")

    sorted_bars = [bars_by_time[t] for t in sorted(bars_by_time.keys())]
    orb5_start_time = sorted_bars[0].time if sorted_bars else None

    return CandlesProviderPayload(
        symbol=symbol,
        timeframe=timeframe,
        bars=sorted_bars,
        orb5_start_time=orb5_start_time,
        source="delayed_api",
        updated_at=datetime.now(timezone.utc).isoformat(),
    )


async def fetch_candles_data(
    symbol: SupportedSymbol,
    timeframe: SupportedTimeframe,
) -> CandlesProviderPayload:
    """
    Fetch real intraday OHLCV candles from yfinance with an in-memory TTL cache.
    """
    force_mock = os.getenv("USE_MOCK_DATA", "false").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    if force_mock:
        raise RuntimeError("USE_MOCK_DATA enabled; client should use mock candles")

    cache_ttl = max(0.0, float(os.getenv("CANDLES_CACHE_TTL_SECONDS", "30")))
    cache_key = (symbol, timeframe)
    now = time.monotonic()
    cached = _CANDLES_CACHE.get(cache_key)
    if cache_ttl > 0 and cached is not None:
        expires_at, payload = cached
        if now < expires_at:
            return payload

    payload = await asyncio.to_thread(_fetch_yfinance_candles_sync, symbol, timeframe)
    if cache_ttl > 0:
        _CANDLES_CACHE[cache_key] = (now + cache_ttl, payload)
    return payload


def _fetch_yfinance_latest_sync(
    symbol: SupportedSymbol,
    timeframe: SupportedTimeframe,
) -> LatestCandlesProviderPayload:
    """
    Lightweight fetch returning the latest 2 intraday RTH bars so the frontend
    can incrementally update the active candle (and cleanly close the prior bar
    across timeframe rollovers) via lightweight-charts series.update().
    """
    import yfinance as yf

    ticker = yf.Ticker(symbol)
    hist = ticker.history(period="1d", interval=timeframe, prepost=False)
    if hist is None or hist.empty:
        # Fallback to 5d window before RTH open / weekends so latest session still resolves.
        hist = ticker.history(period="5d", interval=timeframe, prepost=False)
    if hist is None or hist.empty:
        raise ValueError(f"yfinance returned empty latest {timeframe} bars for {symbol}")

    df = hist.copy()
    if df.index.tz is None:
        df.index = df.index.tz_localize(timezone.utc).tz_convert(NY_TZ)
    else:
        df.index = df.index.tz_convert(NY_TZ)

    dates = sorted(set(df.index.date))
    if not dates:
        raise ValueError(f"No trading dates in latest {timeframe} bars for {symbol}")

    latest_date = dates[-1]
    session_df = df[df.index.date == latest_date].between_time("09:30", "15:59")
    if session_df.empty:
        session_df = df[df.index.date == latest_date]

    bars_by_time: Dict[int, CandleBarData] = {}
    for ts, row in session_df.tail(3).iterrows():
        o = _safe_float(row.get("Open"))
        h = _safe_float(row.get("High"))
        l = _safe_float(row.get("Low"))
        c = _safe_float(row.get("Close"))
        if o is None or h is None or l is None or c is None:
            continue
        t_sec = int(ts.timestamp())
        vol = _safe_int(row.get("Volume", 0))
        bars_by_time[t_sec] = CandleBarData(
            time=t_sec,
            open=round(o, 2),
            high=round(h, 2),
            low=round(l, 2),
            close=round(c, 2),
            volume=vol,
        )

    if not bars_by_time:
        raise ValueError(f"No valid latest OHLC bars parsed for {symbol} ({timeframe})")

    sorted_bars = [bars_by_time[t] for t in sorted(bars_by_time.keys())][-2:]
    spot = sorted_bars[-1].close

    return LatestCandlesProviderPayload(
        symbol=symbol,
        timeframe=timeframe,
        bars=sorted_bars,
        spot=spot,
        source="delayed_api",
        updated_at=datetime.now(timezone.utc).isoformat(),
    )


async def fetch_latest_candles(
    symbol: SupportedSymbol,
    timeframe: SupportedTimeframe,
) -> LatestCandlesProviderPayload:
    """
    Fetch the latest 1–2 intraday bars with a short 5s in-memory TTL cache
    for lightweight frontend smart polling.
    """
    force_mock = os.getenv("USE_MOCK_DATA", "false").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    if force_mock:
        raise RuntimeError("USE_MOCK_DATA enabled")

    cache_ttl = max(0.0, float(os.getenv("LATEST_CANDLE_CACHE_TTL_SECONDS", "5")))
    cache_key = (symbol, timeframe)
    now = time.monotonic()
    cached = _LATEST_CANDLE_CACHE.get(cache_key)
    if cache_ttl > 0 and cached is not None:
        expires_at, payload = cached
        if now < expires_at:
            return payload

    payload = await asyncio.to_thread(_fetch_yfinance_latest_sync, symbol, timeframe)
    if cache_ttl > 0:
        _LATEST_CANDLE_CACHE[cache_key] = (now + cache_ttl, payload)
    return payload


def _build_mock_0dte_chain(symbol: SupportedSymbol) -> ZeroDteChainPayload:
    """Realistic offline mock 0DTE option ladder centered around mock spot."""
    now_utc = datetime.now(timezone.utc)
    exp_str = now_utc.strftime("%Y-%m-%d")
    spot = 736.15 if symbol == "SPY" else 675.80
    center = round(spot)
    t_years = 3.5 / (252.0 * 6.5)
    contracts: List[OptionQuoteData] = []

    for offset in range(-8, 9):
        strike = float(center + offset)
        iv = 0.14 if symbol == "SPY" else 0.19
        for opt_type in ("call", "put"):
            typed_opt: Literal["call", "put"] = "call" if opt_type == "call" else "put"
            intrinsic = max(0.0, spot - strike) if typed_opt == "call" else max(0.0, strike - spot)
            dist = abs(spot - strike)
            extrinsic = max(0.05, 1.35 * math.exp(-0.28 * dist))
            mid = round(intrinsic + extrinsic, 2)
            spread = 0.04 if mid > 0.5 else 0.02
            bid = round(max(0.01, mid - spread / 2), 2)
            ask = round(mid + spread / 2, 2)
            gamma = round(calculate_bs_gamma(spot, strike, t_years, iv), 4)
            delta = round(calculate_bs_delta(spot, strike, t_years, iv, typed_opt), 3)
            cp = "C" if typed_opt == "call" else "P"
            occ = f"{symbol}{now_utc.strftime('%y%m%d')}{cp}{int(strike * 1000):08d}"
            contracts.append(
                OptionQuoteData(
                    contract_symbol=occ,
                    strike=strike,
                    option_type=typed_opt,
                    bid=bid,
                    ask=ask,
                    last=mid,
                    mid=mid,
                    iv=round(iv, 4),
                    delta=delta,
                    gamma=gamma,
                    open_interest=max(1000, int(18000 * math.exp(-0.18 * dist))),
                    volume=max(500, int(45000 * math.exp(-0.22 * dist))),
                )
            )

    return ZeroDteChainPayload(
        symbol=symbol,
        expiration=exp_str,
        spot=spot,
        contracts=contracts,
        source="mock",
        updated_at=now_utc.isoformat(),
    )


def _fetch_yfinance_0dte_chain_sync(symbol: SupportedSymbol) -> ZeroDteChainPayload:
    """
    Fetch near-ATM 0DTE (front expiration) calls & puts with bid/ask/mid/delta/gamma
    for paper trading execution and mark-to-market pricing.
    """
    import yfinance as yf

    ticker = yf.Ticker(symbol)
    fast_info = dict(ticker.fast_info) if ticker.fast_info else {}
    spot = (
        _safe_float(fast_info.get("lastPrice"))
        or _safe_float(fast_info.get("regularMarketPrice"))
        or _safe_float(fast_info.get("previousClose"))
    )
    if spot is None:
        raise ValueError(f"No valid spot price for {symbol}")

    expirations = list(ticker.options or [])
    if not expirations:
        raise ValueError(f"No expirations found for {symbol}")

    exp_str = expirations[0]
    now_utc = datetime.now(timezone.utc)
    t_years = _years_to_expiry(exp_str, now_utc)
    chain = ticker.option_chain(exp_str)
    risk_free_rate = float(os.getenv("GEX_RISK_FREE_RATE", "0.045"))

    # Keep ±10 strikes (~±1.5% on SPY/QQQ) around spot for a clean trading ladder
    strike_window = 10.0 if symbol == "SPY" else 12.0
    lower_bound = spot - strike_window
    upper_bound = spot + strike_window

    strike_iv: Dict[float, float] = {}
    atm_ivs: List[float] = []
    for df in (chain.calls, chain.puts):
        if df is None or df.empty:
            continue
        for row in df.itertuples(index=False):
            k = _safe_float(getattr(row, "strike", None))
            iv = _safe_float(getattr(row, "impliedVolatility", None))
            if k is None or k < lower_bound or k > upper_bound:
                continue
            if iv is not None and 0.02 <= iv <= 3.0:
                strike_iv.setdefault(round(k, 2), iv)
                if abs(k - spot) <= 4.0:
                    atm_ivs.append(iv)

    median_iv = statistics.median(atm_ivs) if atm_ivs else 0.15
    contracts: List[OptionQuoteData] = []

    for opt_type, df in (("call", chain.calls), ("put", chain.puts)):
        if df is None or df.empty:
            continue
        typed_opt: Literal["call", "put"] = "call" if opt_type == "call" else "put"
        for row in df.itertuples(index=False):
            strike = _safe_float(getattr(row, "strike", None))
            if strike is None or strike < lower_bound or strike > upper_bound:
                continue

            contract_sym = str(getattr(row, "contractSymbol", "") or "").strip()
            bid = _safe_float(getattr(row, "bid", None)) or 0.0
            ask = _safe_float(getattr(row, "ask", None)) or 0.0
            last = _safe_float(getattr(row, "lastPrice", None)) or 0.0

            # Graceful pricing fallback when quotes are zeroed after-hours
            if bid > 0 and ask >= bid:
                mid = round((bid + ask) / 2.0, 2)
            elif last > 0:
                mid = round(last, 2)
                spread = 0.04 if mid >= 0.5 else 0.02
                bid = round(max(0.01, mid - spread / 2.0), 2)
                ask = round(mid + spread / 2.0, 2)
            else:
                intrinsic = max(0.0, spot - strike) if typed_opt == "call" else max(0.0, strike - spot)
                mid = round(max(0.05, intrinsic + 0.05), 2)
                bid = round(max(0.01, mid - 0.02), 2)
                ask = round(mid + 0.02, 2)

            raw_iv = _safe_float(getattr(row, "impliedVolatility", None))
            iv = (
                raw_iv
                if (raw_iv is not None and 0.02 <= raw_iv <= 3.0)
                else strike_iv.get(round(strike, 2), median_iv)
            )
            gamma = round(
                calculate_bs_gamma(spot, strike, t_years, iv, risk_free_rate), 4
            )
            delta = round(
                calculate_bs_delta(spot, strike, t_years, iv, typed_opt, risk_free_rate),
                3,
            )

            contracts.append(
                OptionQuoteData(
                    contract_symbol=contract_sym,
                    strike=round(strike, 2),
                    option_type=typed_opt,
                    bid=round(bid, 2),
                    ask=round(ask, 2),
                    last=round(last if last > 0 else mid, 2),
                    mid=mid,
                    iv=round(iv, 4),
                    delta=delta,
                    gamma=gamma,
                    open_interest=_safe_int(getattr(row, "openInterest", 0)),
                    volume=_safe_int(getattr(row, "volume", 0)),
                )
            )

    if not contracts:
        raise ValueError(f"No near-ATM 0DTE contracts found for {symbol}")

    contracts.sort(key=lambda c: (c.option_type, c.strike))
    return ZeroDteChainPayload(
        symbol=symbol,
        expiration=exp_str,
        spot=round(spot, 2),
        contracts=contracts,
        source="delayed_api",
        updated_at=now_utc.isoformat(),
    )


async def fetch_0dte_options_chain(symbol: SupportedSymbol) -> ZeroDteChainPayload:
    """
    Fetch near-ATM 0DTE option contracts with a 15s TTL cache and mock fallback.
    """
    force_mock = os.getenv("USE_MOCK_DATA", "false").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    if force_mock:
        return _build_mock_0dte_chain(symbol)

    cache_ttl = max(0.0, float(os.getenv("OPTIONS_0DTE_CACHE_TTL_SECONDS", "15")))
    now = time.monotonic()
    cached = _ZERO_DTE_CACHE.get(symbol)
    if cache_ttl > 0 and cached is not None:
        expires_at, payload = cached
        if now < expires_at:
            return payload

    try:
        payload = await asyncio.to_thread(_fetch_yfinance_0dte_chain_sync, symbol)
        if cache_ttl > 0:
            _ZERO_DTE_CACHE[symbol] = (now + cache_ttl, payload)
        return payload
    except Exception as exc:
        logger.warning(
            "0DTE options fetch failed for %s (%s); falling back to mock chain.",
            symbol,
            exc,
        )
        return _build_mock_0dte_chain(symbol)
