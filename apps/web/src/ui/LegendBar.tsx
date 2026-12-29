import type { Legend } from '@snapaero/viz';

export function LegendBar({ legend }: { legend: Legend }) {
  return (
    <div className="pointer-events-none absolute right-4 bottom-3 left-4 text-sm drop-shadow-[0_1px_3px_#000]">
      <div className="h-2 rounded-full" style={{ background: legend.css }} />
      <div className="mt-1 flex justify-between tabular-nums">
        <span>
          {legend.range[0]} {legend.unit}
        </span>
        <span>{legend.label}</span>
        <span>
          {legend.range[1]} {legend.unit}
        </span>
      </div>
    </div>
  );
}
