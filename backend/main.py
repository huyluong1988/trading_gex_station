from __future__ import annotations

import os
from typing import Dict, Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from data_provider import SupportedSymbol, fetch_gex_data

SUPPORTED_SYMBOLS = {"SPY", "QQQ"}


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


class GexResponse(BaseModel):
    symbol: SupportedSymbol
    spot: float
    net_gex: float
    regime: Literal["+GEX", "-GEX"]
    levels: GexLevels
    market_structure: MarketStructure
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
        source=payload.source,
        updated_at=payload.updated_at,
    )
