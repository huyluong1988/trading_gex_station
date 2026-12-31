import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';

export interface OrbBandOptions {
  visible: boolean;
  high: number;
  low: number;
  /** Unix timestamp (seconds) of the 09:30 ET opening bar where the ORB5 band begins. */
  startTime: number | null;
  fillColor?: string;
  borderColor?: string;
  labelColor?: string;
  label?: string;
}

interface ComputedBand {
  topY: number;
  bottomY: number;
  startX: number;
  fillColor: string;
  borderColor: string;
  labelColor: string;
  label: string;
}

class OrbBandPaneRenderer implements IPrimitivePaneRenderer {
  private readonly _band: ComputedBand | null;

  constructor(band: ComputedBand | null) {
    this._band = band;
  }

  draw(target: CanvasRenderingTarget2D): void {
    const band = this._band;
    if (!band) return;

    // 1. Crisp HiDPI shaded rectangle + 1px borders in bitmap coordinate space
    target.useBitmapCoordinateSpace(
      ({ context, bitmapSize, horizontalPixelRatio, verticalPixelRatio }) => {
        const x1 = Math.max(0, Math.round(band.startX * horizontalPixelRatio));
        const x2 = bitmapSize.width;
        if (x2 <= x1) return;

        const yTop = Math.round(
          Math.min(band.topY, band.bottomY) * verticalPixelRatio,
        );
        const yBottom = Math.round(
          Math.max(band.topY, band.bottomY) * verticalPixelRatio,
        );
        const height = Math.max(1, yBottom - yTop);

        context.save();
        context.fillStyle = band.fillColor;
        context.fillRect(x1, yTop, x2 - x1, height);

        const borderThickness = Math.max(1, Math.round(verticalPixelRatio));
        context.fillStyle = band.borderColor;
        context.fillRect(x1, yTop, x2 - x1, borderThickness);
        context.fillRect(
          x1,
          Math.max(yTop, yBottom - borderThickness),
          x2 - x1,
          borderThickness,
        );
        context.restore();
      },
    );

    // 2. Subtle CSS-pixel label tucked inside the band
    if (band.label) {
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        const x = Math.max(8, band.startX + 8);
        if (x >= mediaSize.width - 60) return;

        const yTop = Math.min(band.topY, band.bottomY);
        const yBottom = Math.max(band.topY, band.bottomY);
        if (yBottom - yTop < 14) return;

        context.save();
        context.font =
          '600 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
        context.fillStyle = band.labelColor;
        context.textBaseline = 'top';
        context.fillText(band.label, x, yTop + 4);
        context.restore();
      });
    }
  }
}

class OrbBandPaneView implements IPrimitivePaneView {
  private readonly _source: OrbBandPrimitive;
  private _band: ComputedBand | null = null;

  constructor(source: OrbBandPrimitive) {
    this._source = source;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  update(): void {
    this._band = this._source.computeBand();
  }

  renderer(): IPrimitivePaneRenderer | null {
    if (!this._band) return null;
    return new OrbBandPaneRenderer(this._band);
  }
}

/**
 * Lightweight Charts v5 series primitive that renders a translucent shaded band
 * spanning between ORB5H and ORB5L from the 09:30 ET opening candle to the right edge.
 */
export class OrbBandPrimitive implements ISeriesPrimitive<Time> {
  private _chart: IChartApi | null = null;
  private _series: ISeriesApi<SeriesType, Time> | null = null;
  private _requestUpdate: (() => void) | null = null;
  private _options: OrbBandOptions;
  private readonly _paneViews: OrbBandPaneView[];

  constructor(options: OrbBandOptions) {
    this._options = options;
    this._paneViews = [new OrbBandPaneView(this)];
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this._chart = param.chart;
    this._series = param.series;
    this._requestUpdate = param.requestUpdate;
    this.updateAllViews();
  }

  detached(): void {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
  }

  applyOptions(options: OrbBandOptions): void {
    this._options = options;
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

  computeBand(): ComputedBand | null {
    if (!this._options.visible || !this._series || !this._chart) {
      return null;
    }

    const { high, low, startTime } = this._options;
    if (!Number.isFinite(high) || !Number.isFinite(low) || high <= 0 || low <= 0) {
      return null;
    }

    const topY = this._series.priceToCoordinate(Math.max(high, low));
    const bottomY = this._series.priceToCoordinate(Math.min(high, low));
    if (topY === null || bottomY === null) {
      return null;
    }

    let startX = 0;
    if (startTime !== null) {
      const timeScale = this._chart.timeScale();
      const coord = timeScale.timeToCoordinate(startTime as UTCTimestamp);
      if (coord !== null) {
        startX = Math.max(0, coord);
      } else {
        // Check whether startTime is scrolled off to the right vs left of visible range
        const visibleRange = timeScale.getVisibleRange();
        if (
          visibleRange &&
          typeof visibleRange.to === 'number' &&
          startTime > visibleRange.to
        ) {
          return null;
        }
        startX = 0;
      }
    }

    return {
      topY,
      bottomY,
      startX,
      fillColor: this._options.fillColor ?? 'rgba(45, 212, 191, 0.11)',
      borderColor: this._options.borderColor ?? 'rgba(45, 212, 191, 0.42)',
      labelColor: this._options.labelColor ?? 'rgba(94, 234, 212, 0.78)',
      label: this._options.label ?? 'ORB 5m',
    };
  }
}
