'use client';
import type { ReactNode } from 'react';

export function NumField({ label, value, onChange, step = 1, suffix, title }: {
  label: string; value: number; onChange: (v: number) => void; step?: number; suffix?: string; title?: string;
}) {
  return (
    <label className="field" title={title}>
      <span>{label}</span>
      <input type="number" value={Number.isFinite(value) ? value : ''} step={step}
        onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))} />
      {suffix && <em>{suffix}</em>}
    </label>
  );
}

export function SelectField<T extends string>({ label, value, onChange, options }: {
  label: string; value: T; onChange: (v: T) => void; options: [T, string][];
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

export function CheckField({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="field check">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Filters({ children }: { children: ReactNode }) {
  return <div className="filters">{children}</div>;
}

export function TextFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="field">
      <span>Name contains</span>
      <input type="text" value={value} onChange={(e) => onChange(e.target.value)} placeholder="e.g. enchanted" />
    </label>
  );
}
