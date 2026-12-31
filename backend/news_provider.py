from __future__ import annotations

import asyncio
import hashlib
import html
import logging
import os
import re
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Dict, Iterable, List, Literal, Optional, Sequence, Set, Tuple

import httpx

logger = logging.getLogger(__name__)

NewsSourceId = Literal["financialjuice", "cnbc", "marketwatch", "yahoo"]

BASE_FEEDS: List[Tuple[NewsSourceId, str, str]] = [
    (
        "financialjuice",
        "FinancialJuice",
        "https://www.financialjuice.com/feed.ashx?xy=rss",
    ),
    (
        "cnbc",
        "CNBC",
        "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114",
    ),
    (
        "marketwatch",
        "MarketWatch",
        "https://feeds.content.dowjones.io/public/rss/mw_topstories",
    ),
]

YAHOO_TICKER_RSS_URL = (
    "https://feeds.finance.yahoo.com/rss/2.0/headline?s={symbols}&region=US&lang=en-US"
)

TAG_STRIP_RE = re.compile(r"<[^>]+>")
WHITESPACE_RE = re.compile(r"\s+")
FJ_PREFIX_RE = re.compile(r"^\s*FinancialJuice:\s*", re.IGNORECASE)
TICKER_CLEAN_RE = re.compile(r"^[A-Z0-9.\-]{1,8}$")

CATALYST_RE = re.compile(
    r"\b("
    r"FED|FOMC|POWELL|CPI|PPI|PCE|NFP|PAYROLLS?|GDP|PMI|ISM|JOBLESS|UNEMPLOYMENT|"
    r"TARIFFS?|RATE CUT|RATE HIKE|TREASURY|YIELDS?|S&P|SPY|QQQ|NASDAQ|DOW|"
    r"FUTURES|STOCKS|NVDA|AAPL|MSFT|TSLA|EARNINGS|GUIDANCE|BREAKING|ALERT|"
    r"OIL|CRUDE|OPEC|GOLD|INFLATION|RECESSION|SEC|WHITE HOUSE|TRUMP"
    r")\b",
    re.IGNORECASE,
)

# Common market tickers + unambiguous company/index aliases for headline entity tagging
COMPANY_ALIASES: Dict[str, Tuple[str, ...]] = {
    "SPY": ("S&P 500", "S&P500", "SPX"),
    "QQQ": ("Nasdaq", "NDX"),
    "NVDA": ("Nvidia", "Jensen Huang"),
    "TSLA": ("Tesla",),
    "AMD": ("Advanced Micro Devices", "Lisa Su"),
    "AAPL": ("Apple", "iPhone", "Tim Cook"),
    "MSFT": ("Microsoft", "Satya Nadella"),
    "META": ("Meta", "Meta Platforms", "Facebook", "Instagram", "Zuckerberg"),
    "GOOGL": ("Google", "Alphabet", "Gemini"),
    "AMZN": ("Amazon", "AWS"),
    "INTC": ("Intel",),
    "MU": ("Micron",),
    "AVGO": ("Broadcom",),
    "SMH": ("Semiconductor", "Chipmakers", "Chip Stocks"),
    "BTC": ("Bitcoin",),
    "SPCX": ("SpaceX", "Starlink"),
    "SNDK": ("SanDisk", "Sandisk"),
    "NFLX": ("Netflix",),
    "PLTR": ("Palantir",),
    "CRWD": ("CrowdStrike",),
    "ORCL": ("Oracle",),
    "COIN": ("Coinbase",),
    "MSTR": ("MicroStrategy",),
    "JPM": ("JPMorgan", "JP Morgan"),
    "GS": ("Goldman Sachs",),
    "XOM": ("Exxon", "ExxonMobil"),
    "TSM": ("TSMC", "Taiwan Semiconductor"),
    "ARM": ("Arm Holdings",),
}

# Precompile alias regexes once at module import
_ALIAS_PATTERNS: List[Tuple[str, re.Pattern[str]]] = [
    (
        ticker,
        re.compile(
            r"\b(?:" + "|".join(re.escape(alias) for alias in aliases) + r")\b",
            re.IGNORECASE,
        ),
    )
    for ticker, aliases in COMPANY_ALIASES.items()
]

# Short uppercase words that should never match as bare tickers without $ or ()
_AMBIGUOUS_SHORT_WORDS = {
    "A", "I", "AM", "AN", "AS", "AT", "BE", "BY", "DO", "GO", "HE", "IF",
    "IN", "IS", "IT", "ME", "MY", "NO", "OF", "ON", "OR", "SO", "TO", "UP",
    "US", "WE", "ALL", "ARE", "BIG", "CAN", "CEO", "CFO", "CPI", "DOW",
    "ETF", "FED", "FOR", "GDP", "HAS", "HIS", "HOW", "IPO", "ITS", "LOW",
    "MAY", "NEW", "NOT", "NOW", "OFF", "OIL", "OLD", "ONE", "OUR", "OUT",
    "PCE", "PMI", "PPI", "SEC", "SEE", "THE", "TOP", "TWO", "USA", "USD",
    "WAR", "WAS", "WHO", "WHY", "WIN", "YOU", "AI", "EV", "UK", "EU", "UN",
}

_BASE_CACHE: Optional[Tuple[float, List["NewsItemData"], List[str]]] = None
_LAST_SOURCE_ITEMS: Dict[str, List["NewsItemData"]] = {}
_YAHOO_CACHE: Dict[str, Tuple[float, List["NewsItemData"]]] = {}


@dataclass(frozen=True)
class NewsItemData:
    id: str
    title: str
    url: str
    source: NewsSourceId
    source_label: str
    published_at: str
    timestamp: int
    is_breaking: bool
    tickers: Tuple[str, ...] = ()


@dataclass(frozen=True)
class NewsFeedPayload:
    items: List[NewsItemData]
    sources_online: List[str]
    updated_at: str


def normalize_tickers(raw_tickers: Optional[str]) -> List[str]:
    if not raw_tickers:
        return []
    seen: Set[str] = set()
    result: List[str] = []
    for token in re.split(r"[\s,;]+", raw_tickers.upper()):
        cleaned = token.strip().lstrip("$")
        if not cleaned or not TICKER_CLEAN_RE.match(cleaned):
            continue
        if cleaned not in seen:
            seen.add(cleaned)
            result.append(cleaned)
        if len(result) >= 20:
            break
    return result


def extract_tickers(
    title: str,
    watched_tickers: Sequence[str] = (),
    hint_tickers: Sequence[str] = (),
) -> Tuple[str, ...]:
    """
    Detect stock/ETF/crypto tickers mentioned in a headline using:
    1. Known company/index aliases (Nvidia -> NVDA, Tesla -> TSLA, S&P 500 -> SPY, etc.)
    2. Explicit $TICKER or (TICKER) mentions
    3. Case-sensitive uppercase symbol matches for watched/known tickers
    """
    found: List[str] = []
    seen: Set[str] = set()

    def _add(sym: str) -> None:
        if sym not in seen:
            seen.add(sym)
            found.append(sym)

    # 1. Company / index aliases
    for sym, pattern in _ALIAS_PATTERNS:
        if pattern.search(title):
            _add(sym)

    # 2. Explicit $TICKER or (TICKER) mentions
    for match in re.finditer(r"(?:\$|\()([A-Z]{1,5})(?:\)|\b)", title):
        cand = match.group(1)
        if cand not in _AMBIGUOUS_SHORT_WORDS or cand in watched_tickers or cand in COMPANY_ALIASES:
            _add(cand)

    # 3. Direct uppercase token matches for watched tickers & known tickers
    candidates = set(COMPANY_ALIASES.keys()) | set(watched_tickers)
    for token in re.findall(r"\b[A-Z]{2,5}\b", title):
        if token in candidates and token not in _AMBIGUOUS_SHORT_WORDS:
            _add(token)

    # 4. If pulled from a single-ticker Yahoo RSS query and title didn't name it directly, attach hint
    if not found and len(hint_tickers) == 1:
        _add(hint_tickers[0])

    return tuple(found[:5])


def _clean_text(raw: Optional[str]) -> str:
    if not raw:
        return ""
    unescaped = html.unescape(raw)
    no_tags = TAG_STRIP_RE.sub(" ", unescaped)
    return WHITESPACE_RE.sub(" ", no_tags).strip()


def _parse_pub_date(raw: Optional[str], fallback_dt: datetime) -> datetime:
    if not raw:
        return fallback_dt
    try:
        dt = parsedate_to_datetime(raw.strip())
        if dt.tzinfo is None:
            return dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return fallback_dt


def _parse_rss_xml(
    raw_xml: bytes,
    source_id: NewsSourceId,
    source_label: str,
    now_utc: datetime,
    watched_tickers: Sequence[str] = (),
    hint_tickers: Sequence[str] = (),
) -> List[NewsItemData]:
    root = ET.fromstring(raw_xml)
    parsed: List[NewsItemData] = []

    for elem in root.findall(".//item"):
        title = _clean_text(elem.findtext("title"))
        if source_id == "financialjuice":
            title = FJ_PREFIX_RE.sub("", title).strip()
        if not title:
            continue

        link = _clean_text(elem.findtext("link"))
        if not link:
            link = _clean_text(elem.findtext("guid"))

        pub_dt = _parse_pub_date(elem.findtext("pubDate"), now_utc)
        ts = int(pub_dt.timestamp())
        item_hash = hashlib.sha1(
            f"{source_id}:{title}:{link}".encode("utf-8")
        ).hexdigest()[:12]

        tickers = extract_tickers(title, watched_tickers=watched_tickers, hint_tickers=hint_tickers)
        is_breaking = bool(CATALYST_RE.search(title))
        parsed.append(
            NewsItemData(
                id=f"{source_id}-{item_hash}",
                title=title,
                url=link,
                source=source_id,
                source_label=source_label,
                published_at=pub_dt.isoformat(),
                timestamp=ts,
                is_breaking=is_breaking,
                tickers=tickers,
            )
        )

    return parsed


async def _fetch_single_feed(
    client: httpx.AsyncClient,
    source_id: NewsSourceId,
    source_label: str,
    url: str,
    now_utc: datetime,
    watched_tickers: Sequence[str] = (),
    hint_tickers: Sequence[str] = (),
) -> Tuple[NewsSourceId, List[NewsItemData], bool]:
    try:
        resp = await client.get(url)
        resp.raise_for_status()
        items = _parse_rss_xml(
            resp.content,
            source_id,
            source_label,
            now_utc,
            watched_tickers=watched_tickers,
            hint_tickers=hint_tickers,
        )
        return source_id, items, True
    except Exception as exc:
        logger.warning("News RSS fetch failed for %s (%s)", source_id, exc)
        return source_id, [], False


def _chunk_tickers(tickers: Sequence[str], size: int = 4) -> List[List[str]]:
    return [list(tickers[i : i + size]) for i in range(0, len(tickers), size)]


def _retag_items_for_watchlist(
    items: Iterable[NewsItemData],
    watched_tickers: Sequence[str],
) -> List[NewsItemData]:
    """Re-run ticker detection so custom user-added tickers match cached base headlines too."""
    if not watched_tickers:
        return list(items)
    updated: List[NewsItemData] = []
    for item in items:
        detected = extract_tickers(item.title, watched_tickers=watched_tickers)
        merged_tickers = tuple(dict.fromkeys([*item.tickers, *detected]))[:5]
        if merged_tickers == item.tickers:
            updated.append(item)
        else:
            updated.append(
                NewsItemData(
                    id=item.id,
                    title=item.title,
                    url=item.url,
                    source=item.source,
                    source_label=item.source_label,
                    published_at=item.published_at,
                    timestamp=item.timestamp,
                    is_breaking=item.is_breaking,
                    tickers=merged_tickers,
                )
            )
    return updated


async def fetch_live_news(
    limit: int = 60,
    tickers: Optional[Sequence[str]] = None,
) -> NewsFeedPayload:
    """
    Concurrently fetch and merge free live market RSS feeds (FinancialJuice, CNBC,
    MarketWatch) plus Yahoo Finance ticker-specific RSS for watched tickers.
    """
    global _BASE_CACHE

    watched = list(tickers or [])
    cache_ttl = max(0.0, float(os.getenv("NEWS_CACHE_TTL_SECONDS", "45")))
    now_mono = time.monotonic()
    now_utc = datetime.now(timezone.utc)
    timeout_s = float(os.getenv("NEWS_HTTP_TIMEOUT", "6.0"))

    headers = {
        "User-Agent": "Mozilla/5.0 IntradayGexDashboard/1.0",
        "Accept": "application/rss+xml, application/xml, text/xml, */*",
    }

    base_items: List[NewsItemData] = []
    sources_online: List[str] = []

    need_base_fetch = True
    if cache_ttl > 0 and _BASE_CACHE is not None:
        expires_at, cached_items, cached_sources = _BASE_CACHE
        if now_mono < expires_at:
            base_items = cached_items
            sources_online = list(cached_sources)
            need_base_fetch = False

    # Yahoo ticker RSS key (cached per sorted watchlist tuple)
    yahoo_items: List[NewsItemData] = []
    yahoo_key = ",".join(sorted(watched)) if watched else ""
    need_yahoo_fetch = bool(yahoo_key)
    if need_yahoo_fetch and cache_ttl > 0 and yahoo_key in _YAHOO_CACHE:
        y_exp, y_cached = _YAHOO_CACHE[yahoo_key]
        if now_mono < y_exp:
            yahoo_items = y_cached
            if yahoo_items and "yahoo" not in sources_online:
                sources_online.append("yahoo")
            need_yahoo_fetch = False

    if need_base_fetch or need_yahoo_fetch:
        async with httpx.AsyncClient(
            timeout=timeout_s,
            follow_redirects=True,
            headers=headers,
        ) as client:
            tasks = []
            task_kinds: List[str] = []

            if need_base_fetch:
                for src_id, label, url in BASE_FEEDS:
                    tasks.append(
                        _fetch_single_feed(
                            client,
                            src_id,
                            label,
                            url,
                            now_utc,
                            watched_tickers=watched,
                        )
                    )
                    task_kinds.append("base")

            if need_yahoo_fetch:
                # Batch watched tickers in small groups (max 4 parallel calls) for rich coverage
                for chunk in _chunk_tickers(watched, size=4)[:4]:
                    sym_param = ",".join(chunk)
                    url = YAHOO_TICKER_RSS_URL.format(symbols=sym_param)
                    tasks.append(
                        _fetch_single_feed(
                            client,
                            "yahoo",
                            "Yahoo",
                            url,
                            now_utc,
                            watched_tickers=watched,
                            hint_tickers=chunk if len(chunk) == 1 else (),
                        )
                    )
                    task_kinds.append("yahoo")

            results = await asyncio.gather(*tasks)

        if need_base_fetch:
            fresh_base: List[NewsItemData] = []
            fresh_sources: List[str] = []
            for kind, (src_id, items, ok) in zip(task_kinds, results):
                if kind != "base":
                    continue
                if ok and items:
                    _LAST_SOURCE_ITEMS[src_id] = items
                    fresh_sources.append(src_id)
                    fresh_base.extend(items)
                elif src_id in _LAST_SOURCE_ITEMS:
                    fresh_sources.append(src_id)
                    fresh_base.extend(_LAST_SOURCE_ITEMS[src_id])

            base_items = fresh_base
            sources_online = fresh_sources
            if cache_ttl > 0 and base_items:
                _BASE_CACHE = (now_mono + cache_ttl, base_items, list(sources_online))

        if need_yahoo_fetch:
            fresh_yahoo: List[NewsItemData] = []
            yahoo_ok = False
            for kind, (_src_id, items, ok) in zip(task_kinds, results):
                if kind != "yahoo":
                    continue
                if ok and items:
                    yahoo_ok = True
                    fresh_yahoo.extend(items)

            if yahoo_ok and fresh_yahoo:
                _LAST_SOURCE_ITEMS[f"yahoo:{yahoo_key}"] = fresh_yahoo
                yahoo_items = fresh_yahoo
                if "yahoo" not in sources_online:
                    sources_online.append("yahoo")
                if cache_ttl > 0:
                    _YAHOO_CACHE[yahoo_key] = (now_mono + cache_ttl, yahoo_items)
            elif f"yahoo:{yahoo_key}" in _LAST_SOURCE_ITEMS:
                yahoo_items = _LAST_SOURCE_ITEMS[f"yahoo:{yahoo_key}"]
                if "yahoo" not in sources_online:
                    sources_online.append("yahoo")

    merged = _retag_items_for_watchlist(base_items, watched) + yahoo_items
    merged.sort(key=lambda item: item.timestamp, reverse=True)

    deduped: List[NewsItemData] = []
    seen_titles: Dict[str, bool] = {}
    for item in merged:
        key = item.title.lower()
        if key in seen_titles:
            continue
        seen_titles[key] = True
        deduped.append(item)
        if len(deduped) >= limit:
            break

    return NewsFeedPayload(
        items=deduped,
        sources_online=sources_online,
        updated_at=now_utc.isoformat(),
    )
