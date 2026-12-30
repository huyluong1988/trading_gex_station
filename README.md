# Intraday GEX & Market Structure Dashboard (PoC)

A full-stack Proof of Concept intraday Dealer Gamma Exposure (GEX) and market structure terminal for **SPY** and **QQQ**.

- **Frontend (`/frontend`)**: Next.js (App Router) + TypeScript + Tailwind CSS (Dark Mode) + TradingView `lightweight-charts` v5.
- **Backend (`/backend`)**: Python FastAPI + Uvicorn + `httpx` + Pydantic.

## Features

- Full-viewport responsive dark-mode candlestick chart with TradingView `attributionLogo`, `1m` / `5m` timeframe toggle, and `SPY` / `QQQ` ticker switcher.
- Overlaid horizontal GEX price lines (`createPriceLine`):
  - **Call Walls**: `CW 0DTE` (cyan/emerald) & `CW ALL` (emerald dashed)
  - **Zero Gamma / Gamma Flip**: `γ SWITCH` (amber dashed regime boundary)
  - **Put Wall**: `PW 0DTE` (rose/red)
- Toggleable intraday market structure lines: `PMH`, `PML`, `PDH`, `PDL`, `OPEN`, `ORB5H`, `ORB5L`.
- Minimal status header displaying Spot Price, Net GEX & Regime badge (`+GEX` / `-GEX`), key GEX levels, and live data-source badge (`Delayed 15m` vs `Mock`).
- Standard GEX calculation in `backend/gex_math.py`:
  `Strike GEX = Gamma * Open Interest * 100 * (Spot^2) * 0.01` (Calls positive, Puts negative).
- Graceful fallback chain: delayed options API -> backend mock calculation -> frontend local fallback.

## Quick Start with Docker Compose

```bash
docker compose up --build
```

- Frontend: http://localhost:3000
- Backend API: http://localhost:8000/api/gex?symbol=SPY
- OpenAPI Docs: http://localhost:8000/docs

### Data Provider Fallback Chain (zero-key out of the box)
1. **Yahoo Finance (`yfinance`) + Black-Scholes Gamma** *(default, no signup or API key required)* — fetches 15m-delayed option chains, computes Black-Scholes Gamma + GEX in `backend/gex_math.py`, and extracts real `PMH`/`PML`/`PDH`/`PDL`/`OPEN`/`ORB5H`/`ORB5L` from 5m extended-hours bars (cached 60s per symbol).
2. **Tradier API** *(optional)* — if you set `TRADIER_API_TOKEN` in `.env` (see `.env.example`), the backend uses Tradier's ORATS Greeks directly.
3. **Mock Fallback** — if offline or rate-limited (or `USE_MOCK_DATA=true`), serves realistic SPY/QQQ mock levels.

## Manual Local Development

### 1. Python Backend (`/backend`)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Verify the API:

```bash
curl "http://localhost:8000/api/gex?symbol=SPY"
```

### 2. Next.js Frontend (`/frontend`)

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:3000. Optionally set `NEXT_PUBLIC_API_URL` (defaults to `http://localhost:8000`).
