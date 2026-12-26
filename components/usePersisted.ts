'use client';
import { useEffect, useState } from 'react';

/** useState that remembers its value in localStorage (per-browser convenience only). */
export function usePersisted<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    try {
      const raw = localStorage.getItem('bz:' + key);
      if (raw != null) setV(JSON.parse(raw));
    } catch {}
  }, [key]);
  const set = (nv: T) => {
    setV(nv);
    try {
      localStorage.setItem('bz:' + key, JSON.stringify(nv));
    } catch {}
  };
  return [v, set];
}
