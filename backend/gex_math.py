from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict, Iterable, List, Literal, Tuple


OptionType = Literal["call", "put"]

SQRT_2PI = math.sqrt(2.0 * math.pi)


def calculate_bs_gamma(
    spot: float,
    strike: float,
    time_to_expiry_years: float,
    implied_vol: float,
    risk_free_rate: float = 0.045,
) -> float:
    """
    Calculate Black-Scholes option Gamma (identical for calls and puts):
        Gamma = N'(d1) / (S * sigma * sqrt(T))
    """
    if spot <= 0 or strike <= 0 or time_to_expiry_years <= 0:
        return 0.0
    # Filter degenerate/garbage IV values sometimes emitted by delayed feeds (e.g. 0.00001).
    if implied_vol < 0.02 or implied_vol > 4.0:
        return 0.0

    sqrt_t = math.sqrt(time_to_expiry_years)
    denom = spot * implied_vol * sqrt_t
    if denom <= 0:
        return 0.0

    d1 = (
        math.log(spot / strike)
        + (risk_free_rate + 0.5 * implied_vol * implied_vol) * time_to_expiry_years
    ) / (implied_vol * sqrt_t)

    pdf_d1 = math.exp(-0.5 * d1 * d1) / SQRT_2PI
    return pdf_d1 / denom


def calculate_bs_delta(
    spot: float,
    strike: float,
    time_to_expiry_years: float,
    implied_vol: float,
    option_type: OptionType,
    risk_free_rate: float = 0.045,
) -> float:
    """
    Calculate Black-Scholes option Delta:
        Call Delta = N(d1)
        Put Delta  = N(d1) - 1
    """
    if spot <= 0 or strike <= 0 or time_to_expiry_years <= 0:
        return 0.5 if option_type == "call" else -0.5
    if implied_vol < 0.02 or implied_vol > 4.0:
        if option_type == "call":
            return 0.99 if spot > strike else 0.01
        return -0.99 if spot < strike else -0.01

    sqrt_t = math.sqrt(time_to_expiry_years)
    d1 = (
        math.log(spot / strike)
        + (risk_free_rate + 0.5 * implied_vol * implied_vol) * time_to_expiry_years
    ) / (implied_vol * sqrt_t)

    nd1 = 0.5 * (1.0 + math.erf(d1 / math.sqrt(2.0)))
    return nd1 if option_type == "call" else (nd1 - 1.0)


@dataclass(frozen=True)
class OptionContract:
    """Single option contract used for dealer gamma exposure (GEX) calculation."""

    strike: float
    gamma: float
    open_interest: int
    option_type: OptionType
    is_0dte: bool = False


@dataclass(frozen=True)
class StrikeGexPoint:
    """Aggregated Call, Put, and Net GEX at a single option strike."""

    strike: float
    net_gex: float
    call_gex: float
    put_gex: float


@dataclass(frozen=True)
class GexCalculationResult:
    """Aggregated GEX summary and key dealer hedging levels."""

    spot: float
    net_gex: float
    regime: Literal["+GEX", "-GEX"]
    cw_0dte: float
    cw_all: float
    zero_gamma: float
    pw_0dte: float
    profile_0dte: Tuple[StrikeGexPoint, ...] = ()
    profile_all: Tuple[StrikeGexPoint, ...] = ()


def calculate_contract_gex(
    gamma: float,
    open_interest: int,
    spot: float,
    option_type: OptionType,
) -> float:
    """
    Calculate dollar gamma exposure for a single option contract.

    Standard formula:
        Strike GEX = Gamma * Open Interest * 100 * (Spot^2) * 0.01
        Calls contribute positive dealer gamma; Puts contribute negative dealer gamma.
    """
    if gamma <= 0 or open_interest <= 0 or spot <= 0:
        return 0.0

    magnitude = gamma * open_interest * 100.0 * (spot ** 2) * 0.01
    return magnitude if option_type == "call" else -magnitude


def aggregate_gex_by_strike(
    contracts: Iterable[OptionContract],
    spot: float,
) -> Tuple[Dict[float, float], Dict[float, float], Dict[float, float]]:
    """
    Aggregate net, call-only, and put-only GEX by strike price.

    Returns:
        (net_by_strike, call_by_strike, put_by_strike)
    """
    net_by_strike: Dict[float, float] = {}
    call_by_strike: Dict[float, float] = {}
    put_by_strike: Dict[float, float] = {}

    for contract in contracts:
        gex = calculate_contract_gex(
            gamma=contract.gamma,
            open_interest=contract.open_interest,
            spot=spot,
            option_type=contract.option_type,
        )
        strike = round(float(contract.strike), 2)
        net_by_strike[strike] = net_by_strike.get(strike, 0.0) + gex
        if contract.option_type == "call":
            call_by_strike[strike] = call_by_strike.get(strike, 0.0) + gex
        else:
            put_by_strike[strike] = put_by_strike.get(strike, 0.0) + gex

    return net_by_strike, call_by_strike, put_by_strike


def find_call_wall(
    call_by_strike: Dict[float, float],
    net_by_strike: Dict[float, float],
    spot: float,
) -> float:
    """Return the strike with the largest positive call gamma concentration."""
    positive_net = {k: v for k, v in net_by_strike.items() if v > 0}
    if positive_net:
        return round(max(positive_net.items(), key=lambda item: item[1])[0], 2)
    if call_by_strike:
        return round(max(call_by_strike.items(), key=lambda item: item[1])[0], 2)
    return round(spot + 2.0, 2)


def find_put_wall(
    put_by_strike: Dict[float, float],
    net_by_strike: Dict[float, float],
    spot: float,
) -> float:
    """Return the strike with the largest negative put gamma concentration."""
    negative_net = {k: v for k, v in net_by_strike.items() if v < 0}
    if negative_net:
        return round(min(negative_net.items(), key=lambda item: item[1])[0], 2)
    if put_by_strike:
        return round(min(put_by_strike.items(), key=lambda item: item[1])[0], 2)
    return round(spot - 2.0, 2)


def find_zero_gamma(net_by_strike: Dict[float, float], spot: float) -> float:
    """
    Estimate the Zero Gamma (gamma flip) level via linear interpolation across
    the sign crossing closest to spot.
    """
    if not net_by_strike:
        return round(spot, 2)

    sorted_items: List[Tuple[float, float]] = sorted(net_by_strike.items())

    # Look for direct strike-level sign crossings nearest to spot.
    crossings: List[float] = []
    for idx in range(len(sorted_items) - 1):
        s1, g1 = sorted_items[idx]
        s2, g2 = sorted_items[idx + 1]
        if g1 == 0.0:
            crossings.append(s1)
        elif (g1 < 0.0 < g2) or (g1 > 0.0 > g2):
            weight = abs(g1) / (abs(g1) + abs(g2))
            crossings.append(s1 + weight * (s2 - s1))

    if crossings:
        nearest = min(crossings, key=lambda level: abs(level - spot))
        return round(nearest, 2)

    # Fallback: cumulative profile crossing if strike values didn't alternate cleanly.
    cumulative = 0.0
    prev_strike = sorted_items[0][0]
    prev_cum = sorted_items[0][1]
    cumulative = prev_cum
    for strike, gex in sorted_items[1:]:
        cumulative += gex
        if (prev_cum < 0.0 <= cumulative) or (prev_cum > 0.0 >= cumulative):
            denom = abs(prev_cum) + abs(cumulative)
            weight = abs(prev_cum) / denom if denom else 0.5
            return round(prev_strike + weight * (strike - prev_strike), 2)
        prev_strike, prev_cum = strike, cumulative

    # Final fallback: strike with net GEX closest to zero near spot.
    best_strike = min(sorted_items, key=lambda item: (abs(item[1]), abs(item[0] - spot)))[0]
    return round(best_strike, 2)


def _build_strike_profile(
    net_by_strike: Dict[float, float],
    call_by_strike: Dict[float, float],
    put_by_strike: Dict[float, float],
    spot: float,
    window_pct: float = 0.05,
) -> Tuple[StrikeGexPoint, ...]:
    """
    Build a sorted list of near-spot strike GEX points for chart profile rendering,
    filtering out near-zero far-OTM noise.
    """
    lower = spot * (1.0 - window_pct)
    upper = spot * (1.0 + window_pct)
    strikes = sorted(
        k
        for k in (set(net_by_strike) | set(call_by_strike) | set(put_by_strike))
        if lower <= k <= upper
    )
    if not strikes:
        return ()

    points: List[StrikeGexPoint] = []
    max_abs = max((abs(net_by_strike.get(k, 0.0)) for k in strikes), default=0.0)
    min_threshold = max_abs * 0.005 if max_abs > 0 else 0.0

    for strike in strikes:
        net_val = round(net_by_strike.get(strike, 0.0), 2)
        call_val = round(call_by_strike.get(strike, 0.0), 2)
        put_val = round(put_by_strike.get(strike, 0.0), 2)
        if abs(net_val) < min_threshold and abs(call_val) < min_threshold and abs(put_val) < min_threshold:
            continue
        points.append(
            StrikeGexPoint(
                strike=round(strike, 2),
                net_gex=net_val,
                call_gex=call_val,
                put_gex=put_val,
            )
        )
    return tuple(points)


def compute_gex_snapshot(
    contracts: List[OptionContract],
    spot: float,
) -> GexCalculationResult:
    """Compute Net GEX, dealer regime, Call Walls, Put Wall, Zero Gamma, and strike profiles."""
    all_net, all_calls, all_puts = aggregate_gex_by_strike(contracts, spot)
    contracts_0dte = [c for c in contracts if c.is_0dte]
    if not contracts_0dte:
        contracts_0dte = contracts

    net_0dte, calls_0dte, puts_0dte = aggregate_gex_by_strike(contracts_0dte, spot)

    net_gex = round(sum(all_net.values()), 2)
    regime: Literal["+GEX", "-GEX"] = "+GEX" if net_gex >= 0 else "-GEX"

    cw_0dte = find_call_wall(calls_0dte, net_0dte, spot)
    cw_all = find_call_wall(all_calls, all_net, spot)
    pw_0dte = find_put_wall(puts_0dte, net_0dte, spot)
    zero_gamma = find_zero_gamma(all_net, spot)

    profile_0dte = _build_strike_profile(net_0dte, calls_0dte, puts_0dte, spot)
    profile_all = _build_strike_profile(all_net, all_calls, all_puts, spot)

    return GexCalculationResult(
        spot=round(spot, 2),
        net_gex=net_gex,
        regime=regime,
        cw_0dte=cw_0dte,
        cw_all=cw_all,
        zero_gamma=zero_gamma,
        pw_0dte=pw_0dte,
        profile_0dte=profile_0dte,
        profile_all=profile_all,
    )
