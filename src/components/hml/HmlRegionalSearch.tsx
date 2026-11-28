import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Search, MapPin } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { HML_ORIGIN } from "@/lib/hml-mobile-transport";
import { createHmlRegionalAssets, type RegionalPlace } from "@/lib/hml-regional-assets";

/** A read-only OSM place lookup; selecting a row changes only the map camera. */
export function HmlRegionalSearch({ account, onFocus }: { account: string; onFocus: (place: RegionalPlace | null) => void }) {
  const assets = useMemo(() => createHmlRegionalAssets({
    origin: HML_ORIGIN, account,
    session: async () => {
      const { data, error } = await supabase.auth.getSession();
      return error ? null : data.session;
    },
  }), [account]);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<RegionalPlace[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "results" | "error">("idle");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), [assets]);

  function clear() {
    controller.current?.abort();
    controller.current = null;
    setRows([]);
    setStatus("idle");
    onFocus(null);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = query.trim();
    if (q.length < 2) return;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setRows([]);
    onFocus(null);
    setStatus("loading");
    try {
      const results = await assets.search(q, 10, current.signal);
      if (current.signal.aborted || controller.current !== current) return;
      // Collapse only the same named point at the same coordinates; distinct homonyms
      // remain selectable. Never guess a municipality from a matching name.
      const seen = new Set<string>();
      setRows(results.filter(row => {
        const key = [row.kind, row.label.toLocaleLowerCase("pt-BR"), row.city ?? "", row.neighborhood ?? "", row.lat.toFixed(6), row.lng.toFixed(6)].join("|");
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }));
      setStatus("results");
    } catch {
      if (current.signal.aborted || controller.current !== current) return;
      setStatus("error");
    }
  }
  return (
    <section className="space-y-2" aria-label="Busca regional de endereços">
      <form onSubmit={submit} className="flex items-center gap-2">
        <label className="sr-only" htmlFor="hml-regional-query">Endereço ou cidade</label>
        <input id="hml-regional-query" className="min-w-0 flex-1 rounded-xl border border-[#D9DDE2] bg-white px-3 py-3 text-sm text-[#111111]" value={query} maxLength={120} placeholder="Rua, bairro ou cidade" onChange={e => { setQuery(e.target.value); clear(); }} autoComplete="off" />
        <button type="submit" disabled={status === "loading" || query.trim().length < 2} className="flex min-h-12 shrink-0 items-center gap-1 rounded-xl bg-[#E51B23] px-3 text-sm font-bold text-white disabled:opacity-50"><Search size={17} /> Buscar</button>
      </form>
      <p className="text-xs text-[#666B73]">Consulta cartográfica de teste; não solicita corrida.</p>
      {status === "loading" && <p role="status" className="text-sm">Buscando na base regional…</p>}
      {status === "error" && <p role="alert" className="text-sm text-[#A30D14]">Não foi possível consultar os endereços. Tente novamente.</p>}
      {status === "results" && rows.length === 0 && <p role="status" className="text-sm">Nenhum resultado encontrado na base de teste.</p>}
      {rows.length > 0 && <ul className="divide-y divide-[#E2E4E8] overflow-y-auto rounded-xl border border-[#E2E4E8]">
        {rows.map(row => <li key={row.osm_node_id}>
          <button type="button" onClick={() => onFocus(row)} className="flex w-full items-start gap-2 px-3 py-3 text-left hover:bg-[#F7F7F8]">
            <MapPin size={17} className="mt-0.5 shrink-0 text-[#E51B23]" />
            <span className="min-w-0"><span className="block break-words text-sm font-semibold">{row.label}</span><span className="block text-xs text-[#666B73]">{[row.kind === "address" ? "Endereço" : "Localidade", row.neighborhood, row.city].filter(Boolean).join(" · ")}{!row.city && <span className="block">Município não identificado · {row.lat.toFixed(4)}, {row.lng.toFixed(4)}</span>}</span></span>
          </button>
        </li>)}
      </ul>}
    </section>
  );
}
