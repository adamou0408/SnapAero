import type { ReactNode } from 'react';

export function Segmented<T extends string>(p: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="m-0 flex border-0 p-0">
      <legend className="sr-only">{p.label}</legend>
      <div className="flex w-full rounded-xl bg-ground p-1">
        {p.options.map(([v, text]) => (
          <button
            key={v}
            type="button"
            aria-pressed={p.value === v}
            onClick={() => p.onChange(v)}
            className="min-h-11 flex-1 whitespace-nowrap rounded-lg px-3 text-[15px] text-dim aria-pressed:bg-line aria-pressed:font-semibold aria-pressed:text-ink"
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function Slider(p: {
  id: string;
  label: string;
  value: number;
  text: string;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <label htmlFor={p.id} className="flex items-baseline justify-between text-[15px] text-dim">
        {p.label}
        <output className="font-semibold text-ink text-lg tabular-nums">{p.text}</output>
      </label>
      <input
        id={p.id}
        type="range"
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        onChange={(e) => p.onChange(Number(e.target.value))}
      />
    </div>
  );
}

export function Toggle(p: { id: string; label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label htmlFor={p.id} className="flex min-h-11 cursor-pointer items-center justify-between text-base">
      {p.label}
      <input
        id={p.id}
        type="checkbox"
        role="switch"
        aria-checked={p.on}
        checked={p.on}
        onChange={(e) => p.onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span className="h-7 w-12 rounded-full bg-line p-0.5 transition-colors after:block after:size-6 after:rounded-full after:bg-ink after:transition-transform peer-checked:bg-key peer-checked:after:translate-x-5 peer-checked:after:bg-ground peer-focus-visible:outline-3 peer-focus-visible:outline-key" />
    </label>
  );
}

export function PrimaryButton(p: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={p.onClick}
      className="min-h-13 w-full rounded-xl bg-key px-5 font-bold text-ground text-lg active:brightness-90"
    >
      {p.children}
    </button>
  );
}

export function Figure(p: { name: string; value: string }) {
  return (
    <div>
      <dt className="text-dim text-sm">{p.name}</dt>
      <dd className="m-0 font-semibold text-xl tabular-nums">{p.value}</dd>
    </div>
  );
}

export function Field(p: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span aria-hidden="true" className="text-[15px] text-dim">
        {p.label}
      </span>
      {p.children}
    </div>
  );
}
