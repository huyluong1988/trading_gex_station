# GEX & Market Structure Backend (FastAPI)

Lightweight FastAPI service that calculates dealer Gamma Exposure (GEX) levels for `SPY` and `QQQ`.

## Local Setup & Run

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
export TRADIER_API_TOKEN="your_sandbox_token" # optional; omits to use mock fallback
uvicorn main:app --reload --port 8000
```

## Endpoints

- `GET /health` — Health check (`{"status": "ok"}`)
- `GET /api/gex?symbol=SPY` — Returns typed GEX levels and market structure for `SPY` or `QQQ`.

## Environment Variables

- `YFINANCE_MAX_EXPIRATIONS` — Number of upcoming expirations fetched via `yfinance` (zero-key default, default: `5`)
- `TRADIER_API_TOKEN` — Optional Bearer token for Tradier API (takes priority over `yfinance` when set)
- `TRADIER_BASE_URL` — Tradier API base URL (default: `https://sandbox.tradier.com/v1`; production: `https://api.tradier.com/v1`)
- `TRADIER_MAX_EXPIRATIONS` — Number of upcoming expirations to pull from Tradier (default: `5`)
- `GEX_CACHE_TTL_SECONDS` — In-memory per-symbol cache TTL in seconds (default: `60`)
- `CORS_ORIGINS` — Comma-separated allowed origins (default: `http://localhost:3000,http://127.0.0.1:3000`)
- `USE_MOCK_DATA` — Set to `true` to skip upstream fetches and always serve mock GEX calculations (default: `false`)
- `GEX_HTTP_TIMEOUT` — Timeout in seconds for upstream HTTP calls (default: `8.0`)
