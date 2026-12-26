import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
import zlib from 'node:zlib';

/*
 * Antivirus HTTPS scanning (Avast, AVG, ...) re-signs traffic with its own root certificate. Node only trusts
 * it via NODE_EXTRA_CA_CERTS, which is read at process start and often missing (e.g. terminals started by
 * other apps). So we look for the certificate ourselves and add it on top of Node's normal trusted roots.
 */
const EXTRA_CA_CANDIDATES = [
  process.env.BAZAAR_EXTRA_CA,
  process.env.NODE_EXTRA_CA_CERTS,
  'C:\\ProgramData\\Avast Software\\Avast\\wscert.pem',
  'C:\\ProgramData\\AVG\\Antivirus\\wscert.pem',
].filter((p): p is string => !!p);
export const extraCaFiles = [...new Set(EXTRA_CA_CANDIDATES.map((p) => path.normalize(p).toLowerCase()))].filter((p) => fs.existsSync(p));

const agent = new https.Agent({
  keepAlive: true,
  maxSockets: 8,
  ca: [...tls.rootCertificates, ...extraCaFiles.map((p) => fs.readFileSync(p, 'utf8'))],
});

export class HttpError extends Error {
  constructor(public status: number, public retryAfterMs: number | null) {
    super(`HTTP ${status}`);
  }
}

export const TLS_ERRORS = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'DEPTH_ZERO_SELF_SIGNED_CERT']);

/** GET a URL into a Buffer (gzip-decoded). Rejects with HttpError on non-200. */
export function fetchBuffer(url: string, timeoutMs = 30_000, headers: Record<string, string> = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      agent,
      timeout: timeoutMs,
      headers: { 'User-Agent': 'bazaar-analyzer (local, read-only)', 'Accept-Encoding': 'gzip', ...headers },
    }, (res) => {
      if (res.statusCode === 301 || res.statusCode === 302) {
        res.resume();
        const loc = res.headers.location;
        if (!loc) return reject(new HttpError(res.statusCode, null));
        return fetchBuffer(new URL(loc, url).toString(), timeoutMs, headers).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        const ra = Number(res.headers['retry-after']);
        return reject(new HttpError(res.statusCode ?? 0, Number.isFinite(ra) && ra > 0 ? ra * 1000 : null));
      }
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        try {
          const raw = Buffer.concat(chunks);
          resolve(res.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(raw) : raw);
        } catch (e) {
          reject(e);
        }
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', (e) => reject(Object.assign(new Error('fetch failed'), { cause: e })));
  });
}

export async function fetchJson<T>(url: string, timeoutMs?: number, headers?: Record<string, string>): Promise<T> {
  return JSON.parse((await fetchBuffer(url, timeoutMs, headers)).toString('utf8')) as T;
}

/** "fetch failed (UNABLE_TO_VERIFY_LEAF_SIGNATURE)" etc. */
export function describeError(e: unknown): { message: string; code?: string } {
  const err = e as Error & { cause?: { code?: string; message?: string } };
  const code = err.cause?.code;
  return { message: err.message + (err.cause ? ` (${code ?? err.cause.message})` : ''), code };
}

/** Exponential backoff: network errors start at 15 s, HTTP errors at 60 s; honours Retry-After; max 15 min. */
export function backoffMs(e: unknown, failures: number): number {
  const base = e instanceof HttpError ? 60_000 : 15_000;
  const b = Math.min(base * 2 ** (failures - 1), 15 * 60_000);
  return e instanceof HttpError && e.retryAfterMs ? Math.max(e.retryAfterMs, b) : b;
}
