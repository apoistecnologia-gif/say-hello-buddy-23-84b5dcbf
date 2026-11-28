// Implements PMTiles Source without passing any bearer to the MapLibre renderer.
// One map owns one bounded queue and its own immutable archive version.
import { HML_ORIGIN } from "./hml-mobile-transport";
import { type createHmlRegionalAssets } from "./hml-regional-assets";
type Assets = ReturnType<typeof createHmlRegionalAssets>;
type Bytes = Awaited<ReturnType<Assets["readRange"]>>;
const cancelled = () => new Error("hml_regional_cancelled");
type Job = { start: () => void; reject: () => void; signal: AbortSignal | undefined; detach: () => void };
export function createRegionalTileSource(assets: Assets) {
  const lifetime = new AbortController();
  const queue: Job[] = [];
  let inflight = 0;
  let archiveEtag: string | undefined;
  function pump() {
    while (!lifetime.signal.aborted && inflight < 2 && queue.length) {
      const job = queue.shift()!;
      job.detach();
      if (job.signal?.aborted) { job.reject(); continue; }
      inflight++;
      job.start();
    }
  }
  function getBytes(offset: number, length: number, signal?: AbortSignal, expectedEtag?: string): Promise<Bytes> {
    if (lifetime.signal.aborted || signal?.aborted) return Promise.reject(cancelled());
    if (queue.length >= 64) return Promise.reject(new Error("hml_regional_queue_full"));
    return new Promise((resolve, reject) => {
      const ctrl = new AbortController();
      const abort = () => ctrl.abort();
      const detach = () => signal?.removeEventListener("abort", onQueuedAbort);
      const onQueuedAbort = () => {
        const i = queue.indexOf(job);
        if (i >= 0) queue.splice(i, 1);
        detach();
        reject(cancelled());
      };
      const job: Job = {
        signal, detach,
        reject: () => reject(cancelled()),
        start: () => {
          lifetime.signal.addEventListener("abort", abort, { once: true });
          signal?.addEventListener("abort", abort, { once: true });
          if (lifetime.signal.aborted || signal?.aborted) abort();
          const run = async () => {
            if (ctrl.signal.aborted) throw cancelled();
            if (expectedEtag && archiveEtag && expectedEtag !== archiveEtag) throw new Error("hml_regional_version_changed");
            const bytes = await assets.readRange(offset, length, ctrl.signal, archiveEtag ?? expectedEtag);
            if (ctrl.signal.aborted) throw cancelled();
            if (archiveEtag && bytes.etag !== archiveEtag) throw new Error("hml_regional_version_changed");
            archiveEtag = bytes.etag;
            return bytes;
          };
          void run().then(resolve, reject).finally(() => {
            lifetime.signal.removeEventListener("abort", abort);
            signal?.removeEventListener("abort", abort);
            inflight--;
            pump();
          });
        },
      };
      signal?.addEventListener("abort", onQueuedAbort, { once: true });
      queue.push(job);
      pump();
    });
  }
  function dispose() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    for (const job of queue.splice(0)) { job.detach(); job.reject(); }
  }
  return { getKey: () => HML_ORIGIN + "/maps/v1/nordeste.pmtiles", getBytes, dispose };
}
