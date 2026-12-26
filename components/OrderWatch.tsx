'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { MyOrders, OrderStatus } from '@/lib/myorders';
import { beep } from './ArbWatch';
import { usePersisted } from './usePersisted';

const POLL_MS = 3_000;

/** Exact price as you'd type it in the bazaar sign: 224,574.6 */
export const exact = (n: number | null) => (n == null ? '—' : n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

const HIDDEN_KEY = 'bz:orders.hidden';
const HIDDEN_EVENT = 'bz-orders-hidden';

function readHidden(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * Hide an order the log can't close: the game sometimes removes filled orders (e.g. sold while you were
 * offline) without any chat line, so the tracker would show them forever. Keys include the setup time,
 * so a re-listed order shows up again.
 */
export function hideOrder(key: string) {
  try {
    const keep = readHidden().slice(-200);
    if (!keep.includes(key)) keep.push(key);
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(keep));
  } catch {}
  window.dispatchEvent(new Event(HIDDEN_EVENT));
}

/** Polls /api/myorders (your orders from the chat log vs the live book), minus orders you hid. */
export function useMyOrders() {
  const [raw, setData] = useState<(MyOrders & { error?: string }) | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    const sync = () => setHidden(readHidden());
    sync();
    window.addEventListener(HIDDEN_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(HIDDEN_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  const data = raw?.orders ? { ...raw, orders: raw.orders.filter((o) => !hidden.includes(o.key)) } : raw;
  useEffect(() => {
    let stop = false;
    const run = async () => {
      try {
        const res = await fetch('/api/myorders', { cache: 'no-store' });
        const j = await res.json();
        if (!stop) setData(j);
      } catch {
        /* dashboard server restarting: try again next tick */
      }
    };
    // Chrome throttles timers in background tabs to once a minute; timers in a worker are not throttled,
    // so the worker just ticks and the page does the fetch.
    let worker: Worker | null = null;
    let t: ReturnType<typeof setInterval> | null = null;
    try {
      const src = `postMessage(0); setInterval(() => postMessage(0), ${POLL_MS});`;
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      worker.onmessage = run;
    } catch {
      run();
      t = setInterval(run, POLL_MS);
    }
    return () => {
      stop = true;
      worker?.terminate();
      if (t) clearInterval(t);
    };
  }, []);
  return data;
}

function message(o: OrderStatus) {
  const what = o.side === 'buy' ? 'outbid' : 'undercut';
  return `${o.item}: ${what} by ${exact(o.by)} · ${o.ahead.toLocaleString('en-US')} units ahead · re-list at ${exact(o.suggest)}`;
}

/**
 * Alerts when one of your bazaar orders gets outbid / undercut. Alert only: it reads your chat log and the
 * public API and never touches the game. Re-alerts each time the competing price changes.
 */
export function OrderWatch() {
  const data = useMyOrders();
  const [sound, setSound] = usePersisted('orders.sound', true);
  const [notify, setNotify] = usePersisted('orders.notify', false);
  const alerted = useRef(new Map<string, number>()); // order key -> competing top price we alerted for
  const audio = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!data?.orders) return;
    const fresh: OrderStatus[] = [];
    for (const o of data.orders) {
      if (o.state !== 'outbid') {
        alerted.current.delete(o.key);
        continue;
      }
      if (alerted.current.get(o.key) === o.top) continue;
      alerted.current.set(o.key, o.top ?? 0);
      fresh.push(o);
    }
    if (!fresh.length) return;
    if (sound && audio.current) beep(audio.current);
    if (notify && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      for (const o of fresh.slice(0, 3)) {
        new Notification(o.side === 'buy' ? 'Bazaar: buy order outbid' : 'Bazaar: sell offer undercut', {
          body: message(o),
          tag: 'bazaar-order-' + o.key,
          // Without renotify a second alert for the same order silently replaces the first one (no popup).
          renotify: true,
        } as NotificationOptions);
      }
    }
  }, [data, sound, notify]);

  const toggleSound = (on: boolean) => {
    if (on && !audio.current) audio.current = new AudioContext();
    if (on) audio.current?.resume();
    setSound(on);
  };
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

  const orders = data?.orders ?? [];
  const outbid = orders.filter((o) => o.state === 'outbid').length;
  return (
    <div className="arbctl" style={{ marginLeft: 0 }} title="Reads your open orders from the game's chat log and checks every 3 s whether someone beat your price. Alert only.">
      <Link href="/orders" className={outbid ? 'bad' : 'muted'}>
        My orders: {!data ? '…' : !data.logDir ? 'no game log found' : orders.length === 0 ? 'none open' : outbid ? `${outbid} of ${orders.length} outbid!` : `${orders.length} open, all first`}
      </Link>
      <label><input type="checkbox" checked={sound} onChange={(e) => toggleSound(e.target.checked)} /> sound</label>
      <label><input type="checkbox" checked={notify} onChange={(e) => toggleNotify(e.target.checked)} /> notifications</label>
    </div>
  );
}
