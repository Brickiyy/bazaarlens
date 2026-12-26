'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { Arb } from '@/lib/arb';
import { coins, itemHref, units } from '@/lib/format';
import { useTax } from './settings';
import { usePersisted } from './usePersisted';

const POLL_MS = 15_000;

/** Two short beeps via WebAudio: no sound file needed. */
export function beep(ctx: AudioContext) {
  for (const at of [0, 0.22]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
    g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.16);
    o.connect(g).connect(ctx.destination);
    o.start(ctx.currentTime + at);
    o.stop(ctx.currentTime + at + 0.18);
  }
}

/**
 * Watches for crossed books (instant arbitrage) and alerts. Alert only: it never acts on anything.
 * Renders the toggles inline plus a full-width highlighted strip when something is crossed.
 */
export function ArbWatch() {
  const [tax] = useTax();
  const [sound, setSound] = usePersisted('arb.sound', true);
  const [notify, setNotify] = usePersisted('arb.notify', false);
  const [arbs, setArbs] = useState<Arb[]>([]);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const seen = useRef<Set<string>>(new Set());
  const audio = useRef<AudioContext | null>(null);

  useEffect(() => {
    let stop = false;
    const run = async () => {
      try {
        const res = await fetch(`/api/arbs?tax=${tax}`, { cache: 'no-store' });
        const data = (await res.json()) as { arbs: Arb[] };
        if (stop) return;
        const fresh = data.arbs.filter((a) => !seen.current.has(a.id));
        seen.current = new Set(data.arbs.map((a) => a.id)); // re-alert if an item comes back later
        setArbs(data.arbs);
        setCheckedAt(Date.now());
        if (fresh.length) {
          if (sound && audio.current) beep(audio.current);
          if (notify && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            const top = fresh[0];
            new Notification(`Bazaar: ${fresh.length} crossed book${fresh.length > 1 ? 's' : ''}`, {
              body: `${top.name}: ${units(top.units)} units, ~${coins(top.profit)} profit after tax`,
              tag: 'bazaar-arb',
            });
          }
        }
      } catch {
        /* dashboard server restarting: try again next tick */
      }
    };
    run();
    const t = setInterval(run, POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [tax, sound, notify]);

  const toggleSound = (on: boolean) => {
    // Browsers only allow audio after a click, so the context is created here.
    if (on && !audio.current) audio.current = new AudioContext();
    if (on) audio.current?.resume();
    setSound(on);
  };
  // Re-create the audio context after a reload on the first click anywhere (autoplay rules).
  useEffect(() => {
    if (!sound || audio.current) return;
    const unlock = () => {
      audio.current ??= new AudioContext();
      audio.current.resume();
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, [sound]);

  const toggleNotify = async (on: boolean) => {
    if (on && typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
      const p = await Notification.requestPermission();
      if (p !== 'granted') return setNotify(false);
    }
    setNotify(on);
  };

  return (
    <>
      <div className="arbctl" title="Checks every 15 s for items whose highest buy order × (1 − tax) beats the lowest sell offer. Alert only.">
        <span className={arbs.length ? 'bad' : 'muted'}>Arb watch: {arbs.length ? `${arbs.length} crossed!` : checkedAt ? 'nothing crossed' : '…'}</span>
        <label><input type="checkbox" checked={sound} onChange={(e) => toggleSound(e.target.checked)} /> sound</label>
        <label><input type="checkbox" checked={notify} onChange={(e) => toggleNotify(e.target.checked)} /> notifications</label>
      </div>
      {arbs.length > 0 && (
        <div className="arbstrip">
          <b>Crossed books (buy order × {(1 - tax / 100).toFixed(4)} &gt; sell offer):</b>
          {arbs.slice(0, 8).map((a) => (
            <span key={a.id} className="arbitem">
              <Link href={itemHref(a.id)}>{a.name}</Link>: buy @ {coins(a.buyAt)} → order @ {coins(a.sellAt)} · {units(a.units)} units ·{' '}
              <span className="pos">+{coins(a.profit)}</span> <small>(needs {coins(a.cost)})</small>
            </span>
          ))}
          <small className="muted">These usually close within seconds, often before you can act.</small>
        </div>
      )}
    </>
  );
}
