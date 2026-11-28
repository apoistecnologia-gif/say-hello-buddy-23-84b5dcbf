// Regional HML read-only transport. No public asset fallback, no disk cache or ride eligibility.
import { HML_ORIGIN, record, uuid } from "./hml-mobile-transport";
export const REGIONAL_EXTRACT_SHA256 = "edd896e13cbafb17b11c589e8d72249e66e7ea6618db4cd54d1a655629decfcf";
export const MAX_REGIONAL_RANGE = 2 * 1024 * 1024;
const RANGE_PATH = "/maps/v1/nordeste.pmtiles";
const SEARCH_PATH = "/maps/v1/search";
type Session = { access_token: string; user: { id: string } };
export type RegionalPlace = {
  osm_node_id: string; kind: string; label: string; city: string | null;
  neighborhood: string | null; lat: number; lng: number; eligible_for_ride: false;
};
const failure = (code = "hml_regional_assets_unavailable") => new Error(code);
const isToken = (v: unknown): v is string => typeof v === "string" && v.length <= 8192 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
const isEtag = (v: unknown): v is string => typeof v === "string" && /^"[a-f0-9]{64}"$/.test(v);
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !/[\x00-\x1f\x7f]/.test(v);
const nullableText = (v: unknown, max: number): v is string | null => v === null || text(v, max);

async function readBounded(response: Response, limit: number, ensure: () => void): Promise<Uint8Array> {
  if (!response.body) throw failure();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read(); ensure();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw failure("hml_regional_oversized");
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let cursor = 0;
  for (const part of chunks) { bytes.set(part, cursor); cursor += part.byteLength; }
  return bytes;
}

export function createHmlRegionalAssets({ origin, account, session, send = fetch, timeoutMs = 10000 }: {
  origin: string; account: string; session: () => Promise<Session | null>; send?: typeof fetch; timeoutMs?: number;
}) {
  if (origin !== HML_ORIGIN || !uuid(account) || !Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 20000) throw failure("invalid_hml_regional_configuration");
  let pending = 0;
  async function scoped<T>(path: string, headers: Record<string, string>, external: AbortSignal | undefined, consume: (response: Response, ensure: () => void) => Promise<T>): Promise<T> {
    if (pending >= 4) throw failure("hml_regional_busy");
    if (external?.aborted) throw failure("hml_regional_cancelled");
    pending++;
    const ctrl = new AbortController();
    const abort = () => ctrl.abort();
    external?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    const ensure = () => { if (ctrl.signal.aborted) throw failure("hml_regional_cancelled"); };
    let rejectAbort: (() => void) | undefined;
    try {
      const stopped = new Promise<never>((_, reject) => {
        rejectAbort = () => reject(failure("hml_regional_cancelled"));
        ctrl.signal.addEventListener("abort", rejectAbort, { once: true });
      });
      const work = async () => {
        ensure();
        const before = await session(); ensure();
        if (!before || before.user?.id !== account || !isToken(before.access_token)) throw failure("hml_session_required");
        let response: Response;
        try {
          response = await send(HML_ORIGIN + path, {
            method: "GET", headers: { ...headers, Authorization: "Bearer " + before.access_token },
            credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", signal: ctrl.signal,
          });
        } catch { throw failure(); }
        ensure();
        if (response.redirected || (response.url && response.url !== HML_ORIGIN + path)) {
          void response.body?.cancel().catch(() => {}); throw failure("hml_regional_redirect");
        }
        if (response.status === 401 || response.status === 403) {
          void response.body?.cancel().catch(() => {}); throw failure("hml_session_required");
        }
        try {
          const result = await consume(response, ensure);
          const after = await session(); ensure();
          if (!after || after.user?.id !== account || after.access_token !== before.access_token) throw failure("hml_session_changed");
          return result;
        } finally {
          if (!response.bodyUsed) void response.body?.cancel().catch(() => {});
        }
      };
      return await Promise.race([work(), stopped]);
    } finally {
      clearTimeout(timer);
      external?.removeEventListener("abort", abort);
      if (rejectAbort) ctrl.signal.removeEventListener("abort", rejectAbort);
      pending--;
    }
  }
  return {
    async readRange(offset: number, length: number, signal?: AbortSignal, expectedEtag?: string) {
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > MAX_REGIONAL_RANGE || offset + length - 1 > 999999999999 || (expectedEtag !== undefined && !isEtag(expectedEtag))) throw failure("invalid_hml_range");
      const end = offset + length - 1;
      return scoped(RANGE_PATH, { Range: "bytes=" + offset + "-" + end, ...(expectedEtag ? { "If-Match": expectedEtag } : {}) }, signal, async (r, ensure) => {
        if (r.status === 412) throw failure("hml_regional_version_changed");
        const etag = r.headers.get("etag");
        const span = /^bytes ([0-9]+)-([0-9]+)\/([0-9]+)$/.exec(r.headers.get("content-range") || "");
        if (r.status !== 206 || !isEtag(etag) || (expectedEtag && etag !== expectedEtag) || !span || Number(span[1]) !== offset || Number(span[2]) !== end || !Number.isSafeInteger(Number(span[3])) || Number(span[3]) <= end || r.headers.get("content-length") !== String(length) || !/^application\/octet-stream(?:;|$)/i.test(r.headers.get("content-type") || "")) throw failure("hml_regional_invalid_range_response");
        const bytes = await readBounded(r, length, ensure);
        if (bytes.byteLength !== length) throw failure("hml_regional_truncated");
        return { data: bytes.buffer as ArrayBuffer, etag };
      });
    },
    async search(query: string, limit = 10, signal?: AbortSignal): Promise<RegionalPlace[]> {
      if (typeof query !== "string") throw failure("invalid_hml_search");
      const q = query.trim();
      if (!text(q, 120) || q.length < 2 || !Number.isSafeInteger(limit) || limit < 1 || limit > 20) throw failure("invalid_hml_search");
      const path = SEARCH_PATH + "?" + new URLSearchParams({ q, limit: String(limit) }).toString();
      return scoped(path, {}, signal, async (r, ensure) => {
        if (r.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(r.headers.get("content-type") || "")) throw failure();
        const bytes = await readBounded(r, 65536, ensure);
        let data: unknown;
        try { data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { throw failure("invalid_hml_search_response"); }
        if (!record(data) || data['source'] !== "OSM_PBF" || data['extract_sha256'] !== REGIONAL_EXTRACT_SHA256 || data['candidate'] !== true || !Array.isArray(data['rows']) || data['rows'].length > limit) throw failure("invalid_hml_search_response");
        return data['rows'].map((v: unknown): RegionalPlace => {
          if (!record(v) || !text(v['osm_node_id'], 24) || !/^[0-9]+$/.test(v['osm_node_id']) || !text(v['kind'], 40) || !text(v['label'], 300) || !nullableText(v['city'], 200) || !nullableText(v['neighborhood'], 200) || typeof v['lat'] !== "number" || !Number.isFinite(v['lat']) || Math.abs(v['lat']) > 90 || typeof v['lng'] !== "number" || !Number.isFinite(v['lng']) || Math.abs(v['lng']) > 180 || v['eligible_for_ride'] !== false) throw failure("invalid_hml_search_result");
          return { osm_node_id: v['osm_node_id'], kind: v['kind'], label: v['label'], city: v['city'], neighborhood: v['neighborhood'], lat: v['lat'], lng: v['lng'], eligible_for_ride: false };
        });
      });
    },
  };
}
