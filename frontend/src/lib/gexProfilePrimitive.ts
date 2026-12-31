import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';

import type { StrikeGexPoint } from '@/types/gex';

export interface GexProfileOptions {
  visible: boolean;
  points: StrikeGexPoint[];
  hoveredStrike: number | null;
}

interface ComputedBar {
  strike: number;
  y: number;
  netGex: number;
  widthRatio: number; // 0..1
  isPositive: boolean;
  isHovered: boolean;
  showLabel: boolean;
}

interface ComputedProfile {
  bars: ComputedBar[];
  barHeightCss: number;
}

function formatCompactGex(value: number): string {
  const abs = Math.abs(value);
  const sign = value >= 0 ? '+' : '-';
  if (abs >= 1_000_000_000) {
    return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(0)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  }
  return `${sign}$${abs.toFixed(0)}`;
}

class GexProfilePaneRenderer implements IPrimitivePaneRenderer {
  private readonly _profile: ComputedProfile | null;

  constructor(profile: ComputedProfile | null) {
    this._profile = profile;
  }

  draw(target: CanvasRenderingTarget2D): void {
    const profile = this._profile;
    if (!profile || profile.bars.length === 0) return;

    // 1. Crisp HiDPI horizontal bars anchored to the right edge of the chart pane
    target.useBitmapCoordinateSpace(
      ({
        context,
        bitmapSize,
        mediaSize,
        horizontalPixelRatio,
        verticalPixelRatio,
      }) => {
        const maxBarCss = Math.min(180, Math.max(72, Math.round(mediaSize.width * 0.18)));
        const maxBarBmp = Math.round(maxBarCss * horizontalPixelRatio);
        const minBarBmp = Math.max(3, Math.round(3 * horizontalPixelRatio));
        const halfH = Math.max(
          2,
          Math.round((profile.barHeightCss * verticalPixelRatio) / 2),
        );
        const barH = Math.max(4, halfH * 2);
        const edgeCapW = Math.max(2, Math.round(2 * horizontalPixelRatio));
        const rightX = bitmapSize.width;

        context.save();
        for (const bar of profile.bars) {
          const yCenter = Math.round(bar.y * verticalPixelRatio);
          if (yCenter + halfH < 0 || yCenter - halfH > bitmapSize.height) {
            continue;
          }

          const widthBmp = Math.max(
            minBarBmp,
            Math.round(bar.widthRatio * maxBarBmp),
          );
          const xLeft = rightX - widthBmp;
          const yTop = yCenter - halfH;

          // Bar fill
          if (bar.isPositive) {
            context.fillStyle = bar.isHovered
              ? 'rgba(34, 211, 238, 0.48)'
              : 'rgba(34, 211, 238, 0.25)';
          } else {
            context.fillStyle = bar.isHovered
              ? 'rgba(251, 113, 133, 0.50)'
              : 'rgba(251, 113, 133, 0.26)';
          }
          context.fillRect(xLeft, yTop, widthBmp, barH);

          // Crisp accent tip on the left edge of each bar
          if (bar.isPositive) {
            context.fillStyle = bar.isHovered
              ? 'rgba(103, 232, 249, 0.95)'
              : 'rgba(34, 211, 238, 0.78)';
          } else {
            context.fillStyle = bar.isHovered
              ? 'rgba(253, 164, 175, 0.95)'
              : 'rgba(251, 113, 133, 0.80)';
          }
          context.fillRect(xLeft, yTop, Math.min(edgeCapW, widthBmp), barH);
        }
        context.restore();
      },
    );

    // 2. Compact dollar labels beside the top 4 largest bars (and hovered bar) in CSS pixels
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const maxBarCss = Math.min(180, Math.max(72, Math.round(mediaSize.width * 0.18)));
      const labelYs: number[] = [];

      context.save();
      context.font =
        '600 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      context.textAlign = 'right';
      context.textBaseline = 'middle';

      // Draw hovered strike label first, then biggest walls, skipping overlapping labels
      const candidates = profile.bars
        .filter((b) => b.showLabel || b.isHovered)
        .sort((a, b) => {
          if (a.isHovered !== b.isHovered) return a.isHovered ? -1 : 1;
          return Math.abs(b.netGex) - Math.abs(a.netGex);
        });

      for (const bar of candidates) {
        if (bar.y < 12 || bar.y > mediaSize.height - 12) continue;
        if (labelYs.some((usedY) => Math.abs(usedY - bar.y) < 14)) continue;
        labelYs.push(bar.y);

        const barWidthCss = Math.max(3, Math.round(bar.widthRatio * maxBarCss));
        const labelX = mediaSize.width - barWidthCss - 6;
        if (labelX < 48) continue;

        context.fillStyle = bar.isPositive
          ? bar.isHovered
            ? '#a5f3fc'
            : 'rgba(103, 232, 249, 0.85)'
          : bar.isHovered
            ? '#fecdd3'
            : 'rgba(253, 164, 175, 0.85)';

        context.fillText(formatCompactGex(bar.netGex), labelX, bar.y);
      }

      context.restore();
    });
  }
}

class GexProfilePaneView implements IPrimitivePaneView {
  private readonly _source: GexProfilePrimitive;
  private _profile: ComputedProfile | null = null;

  constructor(source: GexProfilePrimitive) {
    this._source = source;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  update(): void {
    this._profile = this._source.computeProfile();
  }

  renderer(): IPrimitivePaneRenderer | null {
    if (!this._profile) return null;
    return new GexProfilePaneRenderer(this._profile);
  }
}

/**
 * Lightweight Charts v5 series primitive rendering a horizontal Net GEX-by-strike
 * profile anchored along the right edge of the candlestick pane.
 */
export class GexProfilePrimitive implements ISeriesPrimitive<Time> {
  private _series: ISeriesApi<SeriesType, Time> | null = null;
  private _requestUpdate: (() => void) | null = null;
  private _options: GexProfileOptions;
  private readonly _paneViews: GexProfilePaneView[];

  constructor(options: GexProfileOptions) {
    this._options = options;
    this._paneViews = [new GexProfilePaneView(this)];
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this._series = param.series;
    this._requestUpdate = param.requestUpdate;
    this.updateAllViews();
  }

  detached(): void {
    this._series = null;
    this._requestUpdate = null;
  }

  applyOptions(options: GexProfileOptions): void {
    this._options = options;
    this.updateAllViews();
    this._requestUpdate?.();
  }

  setHoveredStrike(strike: number | null): void {
    if (this._options.hoveredStrike === strike) return;
    this._options = { ...this._options, hoveredStrike: strike };
    this.updateAllViews();
    this._requestUpdate?.();
  }

  updateAllViews(): void {
    for (const view of this._paneViews) {
      view.update();
    }
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this._paneViews;
  }

  computeProfile(): ComputedProfile | null {
    if (
      !this._options.visible ||
      !this._series ||
      this._options.points.length === 0
    ) {
      return null;
    }

    const located: Array<{ point: StrikeGexPoint; y: number }> = [];
    for (const point of this._options.points) {
      if (Math.abs(point.net_gex) <= 0) continue;
      const y = this._series.priceToCoordinate(point.strike);
      if (y === null) continue;
      located.push({ point, y });
    }

    if (located.length === 0) return null;

    // Max absolute GEX across located strikes normalizes bar widths cleanly
    let maxAbs = 0;
    for (const item of located) {
      const abs = Math.abs(item.point.net_gex);
      if (abs > maxAbs) maxAbs = abs;
    }
    if (maxAbs <= 0) return null;

    // Estimate pixel gap between adjacent strikes to auto-size bar thickness cleanly
    const sortedYs = located.map((item) => item.y).sort((a, b) => a - b);
    const gaps: number[] = [];
    for (let i = 1; i < sortedYs.length; i += 1) {
      const gap = sortedYs[i] - sortedYs[i - 1];
      if (gap > 0.5) gaps.push(gap);
    }
    gaps.sort((a, b) => a - b);
    const medianGap = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : 16;
    const barHeightCss = Math.min(13, Math.max(4, Math.round(medianGap * 0.58)));

    // Identify top 4 largest absolute strikes for compact inline labels
    const topLabelStrikes = new Set(
      [...located]
        .sort((a, b) => Math.abs(b.point.net_gex) - Math.abs(a.point.net_gex))
        .slice(0, 4)
        .map((item) => item.point.strike),
    );

    const bars: ComputedBar[] = located.map(({ point, y }) => ({
      strike: point.strike,
      y,
      netGex: point.net_gex,
      widthRatio: Math.abs(point.net_gex) / maxAbs,
      isPositive: point.net_gex >= 0,
      isHovered:
        this._options.hoveredStrike !== null &&
        Math.abs(this._options.hoveredStrike - point.strike) < 0.005,
      showLabel: topLabelStrikes.has(point.strike),
    }));

    return { bars, barHeightCss };
  }
}
