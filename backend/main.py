from __future__ import annotations

import os
from typing import Dict, List, Literal, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from data_provider import (
    SupportedSymbol,
    SupportedTimeframe,
    fetch_0dte_options_chain,
    fetch_candles_data,
    fetch_gex_data,
    fetch_latest_candles,
)
from news_provider import NewsSourceId, fetch_live_news, normalize_tickers

SUPPORTED_SYMBOLS = {"SPY", "QQQ"}
SUPPORTED_TIMEFRAMES = {"1m", "5m"}


class GexLevels(BaseModel):
    cw_0dte: float = Field(..., description="0DTE Call Wall strike")
    cw_all: float = Field(..., description="All-expirations Call Wall strike")
    zero_gamma: float = Field(..., description="Gamma flip / Zero Gamma boundary")
    pw_0dte: float = Field(..., description="0DTE Put Wall strike")


class MarketStructure(BaseModel):
    pmh: float = Field(..., description="Pre-Market High")
    pml: float = Field(..., description="Pre-Market Low")
    pdh: float = Field(..., description="Previous Day High")
    pdl: float = Field(..., description="Previous Day Low")
    open: float = Field(..., description="Regular Trading Hours Open")
    orb5h: float = Field(..., description="5-Minute Opening Range High")
    orb5l: float = Field(..., description="5-Minute Opening Range Low")


class StrikeGexItem(BaseModel):
    strike: float
    net_gex: float
    call_gex: float
    put_gex: float


class GexResponse(BaseModel):
    symbol: SupportedSymbol
    spot: float
    net_gex: float
    regime: Literal["+GEX", "-GEX"]
    levels: GexLevels
    market_structure: MarketStructure
    profile_0dte: List[StrikeGexItem] = Field(default_factory=list)
    profile_all: List[StrikeGexItem] = Field(default_factory=list)
    source: Literal["delayed_api", "mock"]
    updated_at: str


class CandleBar(BaseModel):
    time: int = Field(..., description="Unix timestamp in seconds (UTCTimestamp)")
    open: float
    high: float
    low: float
    close: float
    volume: int


class CandlesResponse(BaseModel):
    symbol: SupportedSymbol
    timeframe: SupportedTimeframe
    bars: List[CandleBar]
    orb5_start_time: Optional[int] = Field(
        default=None,
        description="Unix timestamp (seconds) of the 09:30 ET opening bar for ORB5 shading",
    )
    source: Literal["delayed_api", "mock"]
    updated_at: str


class LatestCandlesResponse(BaseModel):
    symbol: SupportedSymbol
    timeframe: SupportedTimeframe
    bars: List[CandleBar]
    spot: float
    source: Literal["delayed_api", "mock"]
    updated_at: str


class NewsItem(BaseModel):
    id: str
    title: str
    url: str
    source: NewsSourceId
    source_label: str
    published_at: str
    timestamp: int
    is_breaking: bool
    tickers: List[str] = Field(default_factory=list)


class NewsResponse(BaseModel):
    items: List[NewsItem]
    sources_online: List[str]
    updated_at: str


class OptionQuote(BaseModel):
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


class ZeroDteChainResponse(BaseModel):
    symbol: SupportedSymbol
    expiration: str
    spot: float
    contracts: List[OptionQuote]
    source: Literal["delayed_api", "mock"]
    updated_at: str


app = FastAPI(
    title="Intraday GEX & Market Structure API",
    version="0.1.0",
    description="FastAPI PoC service computing dealer Gamma Exposure (GEX) levels for SPY and QQQ.",
)

cors_origins_env = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
allowed_origins = [origin.strip() for origin in cors_origins_env.split(",") if origin.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> Dict[str, str]:
    return {"status": "ok"}


@app.get("/api/gex", response_model=GexResponse)
async def get_gex(
    symbol: str = Query(default="SPY", description="Underlying ETF symbol (SPY or QQQ)"),
) -> GexResponse:
    normalized = symbol.strip().upper()
    if normalized not in SUPPORTED_SYMBOLS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported symbol '{symbol}'. Supported symbols: SPY, QQQ.",
        )

    typed_symbol: SupportedSymbol = "SPY" if normalized == "SPY" else "QQQ"
    payload = await fetch_gex_data(typed_symbol)

    return GexResponse(
        symbol=payload.symbol,
        spot=payload.calculation.spot,
        net_gex=payload.calculation.net_gex,
        regime=payload.calculation.regime,
        levels=GexLevels(
            cw_0dte=payload.calculation.cw_0dte,
            cw_all=payload.calculation.cw_all,
            zero_gamma=payload.calculation.zero_gamma,
            pw_0dte=payload.calculation.pw_0dte,
        ),
        market_structure=MarketStructure(
            pmh=payload.market_structure.pmh,
            pml=payload.market_structure.pml,
            pdh=payload.market_structure.pdh,
            pdl=payload.market_structure.pdl,
            open=payload.market_structure.open,
            orb5h=payload.market_structure.orb5h,
            orb5l=payload.market_structure.orb5l,
        ),
        profile_0dte=[
            StrikeGexItem(
                strike=p.strike,
                net_gex=p.net_gex,
                call_gex=p.call_gex,
                put_gex=p.put_gex,
            )
            for p in payload.calculation.profile_0dte
        ],
        profile_all=[
            StrikeGexItem(
                strike=p.strike,
                net_gex=p.net_gex,
                call_gex=p.call_gex,
                put_gex=p.put_gex,
            )
            for p in payload.calculation.profile_all
        ],
        source=payload.source,
        updated_at=payload.updated_at,
    )


@app.get("/api/candles", response_model=CandlesResponse)
async def get_candles(
    symbol: str = Query(default="SPY", description="Underlying ETF symbol (SPY or QQQ)"),
    timeframe: str = Query(default="5m", description="Candle interval (1m or 5m)"),
) -> CandlesResponse:
    normalized_symbol = symbol.strip().upper()
    if normalized_symbol not in SUPPORTED_SYMBOLS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported symbol '{symbol}'. Supported symbols: SPY, QQQ.",
        )

    normalized_tf = timeframe.strip().lower()
    if normalized_tf not in SUPPORTED_TIMEFRAMES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported timeframe '{timeframe}'. Supported timeframes: 1m, 5m.",
        )

    typed_symbol: SupportedSymbol = "SPY" if normalized_symbol == "SPY" else "QQQ"
    typed_tf: SupportedTimeframe = "1m" if normalized_tf == "1m" else "5m"

    try:
        payload = await fetch_candles_data(typed_symbol, typed_tf)
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Unable to fetch real candles for {typed_symbol} ({typed_tf}): {exc}",
        ) from exc

    return CandlesResponse(
        symbol=payload.symbol,
        timeframe=payload.timeframe,
        bars=[
            CandleBar(
                time=bar.time,
                open=bar.open,
                high=bar.high,
                low=bar.low,
                close=bar.close,
                volume=bar.volume,
            )
            for bar in payload.bars
        ],
        orb5_start_time=payload.orb5_start_time,
        source=payload.source,
        updated_at=payload.updated_at,
    )


@app.get("/api/candles/latest", response_model=LatestCandlesResponse)
async def get_latest_candles(
    symbol: str = Query(default="SPY", description="Underlying ETF symbol (SPY or QQQ)"),
    timeframe: str = Query(default="5m", description="Candle interval (1m or 5m)"),
) -> LatestCandlesResponse:
    normalized_symbol = symbol.strip().upper()
    if normalized_symbol not in SUPPORTED_SYMBOLS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported symbol '{symbol}'. Supported symbols: SPY, QQQ.",
        )

    normalized_tf = timeframe.strip().lower()
    if normalized_tf not in SUPPORTED_TIMEFRAMES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported timeframe '{timeframe}'. Supported timeframes: 1m, 5m.",
        )

    typed_symbol: SupportedSymbol = "SPY" if normalized_symbol == "SPY" else "QQQ"
    typed_tf: SupportedTimeframe = "1m" if normalized_tf == "1m" else "5m"

    try:
        payload = await fetch_latest_candles(typed_symbol, typed_tf)
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Unable to fetch latest candles for {typed_symbol} ({typed_tf}): {exc}",
        ) from exc

    return LatestCandlesResponse(
        symbol=payload.symbol,
        timeframe=payload.timeframe,
        bars=[
            CandleBar(
                time=bar.time,
                open=bar.open,
                high=bar.high,
                low=bar.low,
                close=bar.close,
                volume=bar.volume,
            )
            for bar in payload.bars
        ],
        spot=payload.spot,
        source=payload.source,
        updated_at=payload.updated_at,
    )


@app.get("/api/news", response_model=NewsResponse)
async def get_news(
    limit: int = Query(default=60, ge=5, le=120, description="Max headlines to return"),
    tickers: Optional[str] = Query(
        default=None,
        description="Optional comma/space-separated watchlist tickers (e.g. SPY,QQQ,NVDA,TSLA)",
    ),
) -> NewsResponse:
    watched = normalize_tickers(tickers)
    payload = await fetch_live_news(limit=limit, tickers=watched)
    return NewsResponse(
        items=[
            NewsItem(
                id=item.id,
                title=item.title,
                url=item.url,
                source=item.source,
                source_label=item.source_label,
                published_at=item.published_at,
                timestamp=item.timestamp,
                is_breaking=item.is_breaking,
                tickers=list(item.tickers),
            )
            for item in payload.items
        ],
        sources_online=payload.sources_online,
        updated_at=payload.updated_at,
    )


@app.get("/api/options/0dte", response_model=ZeroDteChainResponse)
async def get_zero_dte_options(
    symbol: str = Query(default="SPY", description="Underlying ETF symbol (SPY or QQQ)"),
) -> ZeroDteChainResponse:
    normalized = symbol.strip().upper()
    if normalized not in SUPPORTED_SYMBOLS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported symbol '{symbol}'. Supported symbols: SPY, QQQ.",
        )

    typed_symbol: SupportedSymbol = "SPY" if normalized == "SPY" else "QQQ"
    payload = await fetch_0dte_options_chain(typed_symbol)

    return ZeroDteChainResponse(
        symbol=payload.symbol,
        expiration=payload.expiration,
        spot=payload.spot,
        contracts=[
            OptionQuote(
                contract_symbol=c.contract_symbol,
                strike=c.strike,
                option_type=c.option_type,
                bid=c.bid,
                ask=c.ask,
                last=c.last,
                mid=c.mid,
                iv=c.iv,
                delta=c.delta,
                gamma=c.gamma,
                open_interest=c.open_interest,
                volume=c.volume,
            )
            for c in payload.contracts
        ],
        source=payload.source,
        updated_at=payload.updated_at,
    )
