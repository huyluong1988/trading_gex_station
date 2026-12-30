'use client';

import type { MarketStructure, MarketStructureKey, OhlcBar } from '@/types/gex';

export interface StructureLineMeta {
  key: MarketStructureKey;
  label: string;
  color: string;
  description: string;
}

export const STRUCTURE_LINES: StructureLineMeta[] = [
  { key: 'pmh', label: 'PMH', color: '#38bdf8', description: 'Pre-Market High' },
  { key: 'pml', label: 'PML', color: '#818cf8', description: 'Pre-Market Low' },
  { key: 'pdh', label: 'PDH', color: '#c084fc', description: 'Previous Day High' },
  { key: 'pdl', label: 'PDL', color: '#f472b6', description: 'Previous Day Low' },
  { key: 'open', label: 'OPEN', color: '#e2e8f0', description: 'RTH Session Open' },
  { key: 'orb5h', label: 'ORB5H', color: '#2dd4bf', description: '5m Opening Range High' },
  { key: 'orb5l', label: 'ORB5L', color: '#fb923c', description: '5m Opening Range Low' },
];

interface StructureToolbarProps {
  structure: MarketStructure;
  enabledLines: Record<MarketStructureKey, boolean>;
  hoveredBar: OhlcBar | null;
  onToggleLine: (key: MarketStructureKey) => void;
  onSetAll: (enabled: boolean) => void;
}

export function StructureToolbar({
  structure,
  enabledLines,
  hoveredBar,
  onToggleLine,
  onSetAll,
}: StructureToolbarProps) {
  const allEnabled = STRUCTURE_LINES.every((line) => enabledLines[line.key]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 bg-[#0b0f17] px-3 py-1.5 text-[11px]">
      {/* Left: Market Structure Toggles */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          Structure
        </span>
        <button
          type="button"
          onClick={() => onSetAll(!allEnabled)}
          className="rounded border border-slate-700/80 bg-slate-900/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 transition-colors hover:border-slate-500 hover:text-white"
        >
          {allEnabled ? 'Hide All' : 'Show All'}
        </button>

        {STRUCTURE_LINES.map((line) => {
          const active = enabledLines[line.key];
          const price = structure[line.key];
          return (
            <button
              key={line.key}
              type="button"
              title={`${line.description}: $${price.toFixed(2)}`}
              onClick={() => onToggleLine(line.key)}
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[10px] transition-all ${
                active
                  ? 'border-slate-700 bg-slate-800/90 text-slate-100'
                  : 'border-slate-800/80 bg-transparent text-slate-500 hover:border-slate-700 hover:text-slate-300'
              }`}
            >
              <span
                className="h-1.5 w-1.5 rounded-full transition-opacity"
                style={{
                  backgroundColor: line.color,
                  opacity: active ? 1 : 0.3,
                }}
              />
              <span>{line.label}</span>
              <span className="hidden text-slate-400 md:inline">
                {price.toFixed(2)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Right: Crosshair OHLC Readout */}
      {hoveredBar && (
        <div className="hidden items-center gap-2.5 font-mono text-[11px] text-slate-400 lg:flex">
          <span>
            O <strong className="text-slate-200">{hoveredBar.open.toFixed(2)}</strong>
          </span>
          <span>
            H <strong className="text-emerald-400">{hoveredBar.high.toFixed(2)}</strong>
          </span>
          <span>
            L <strong className="text-rose-400">{hoveredBar.low.toFixed(2)}</strong>
          </span>
          <span>
            C{' '}
            <strong
              className={
                hoveredBar.close >= hoveredBar.open
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }
            >
              {hoveredBar.close.toFixed(2)}
            </strong>
          </span>
        </div>
      )}
    </div>
  );
}
