import { useEffect, useRef, useState } from "react";
import { HmlRegionalMap } from "@/components/hml/HmlRegionalMap";
import { HmlRegionalSearch } from "@/components/hml/HmlRegionalSearch";
import type { RegionalPlace } from "@/lib/hml-regional-assets";
import brandLogo from "@/assets/apoisOfficialLogoData";
import { Geolocation } from "@capacitor/geolocation";
import { ArrowLeft, AlertCircle, ChevronRight, Navigation, MapPin, UserRound, CarFront } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { HML_ORIGIN, uuid } from "@/lib/hml-mobile-transport";
import { createHmlPassengerInvoke } from "@/lib/hml-passenger-invoke";
import { mountDurablePassengerHost } from "@/lib/hml-navigation/durable-passenger-view.mjs";

/** Read-only regional map and recovery HML entry point; no ride creation. */
export function HmlPassengerRecoveryScreen() {
  const { user, signOut } = useAuth();
  const account = user?.id;
  const root = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<RegionalPlace | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"loading" | "mounted" | "error">("loading");
  const [tracking, setTracking] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [recenterKey, setRecenterKey] = useState(0);
  const gpsEpoch = useRef(0);
  const gpsBusy = useRef(false);
  useEffect(() => {
    gpsEpoch.current++;
    gpsBusy.current = false;
    setPosition(null); setGpsError(null); setLocating(false);
    setSearchOpen(false); setAccountOpen(false);
    return () => { gpsEpoch.current++; gpsBusy.current = false; };
  }, [account]);

  async function locate() {
    if (!uuid(account) || gpsBusy.current) return;
    const epoch = gpsEpoch.current;
    gpsBusy.current = true;
    setLocating(true); setGpsError(null); setPosition(null);
    try {
      let permission = await Geolocation.checkPermissions();
      if (permission.location !== "granted" && permission.location !== "denied") {
        permission = await Geolocation.requestPermissions({ permissions: ["location"] });
      }
      if (gpsEpoch.current !== epoch) return;
      if (permission.location !== "granted") throw new Error("permission");
      const fix = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
      const { latitude: lat, longitude: lng, accuracy } = fix.coords;
      if (gpsEpoch.current !== epoch) return;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 200 || !Number.isFinite(fix.timestamp) || Date.now() - fix.timestamp > 30000 || fix.timestamp > Date.now()+5000) throw new Error("invalid_fix");
      if (lat < -18.6 || lat > -1 || lng < -46.8 || lng > -34.5) throw new Error("outside_regional");
      setPosition({ lat, lng }); setFocus(null); setRecenterKey(n => n + 1);
    } catch (e) {
      if (gpsEpoch.current === epoch) setGpsError(e instanceof Error && e.message === "outside_regional" ? "Sua localização está fora da área cartográfica de teste." : "Não foi possível obter uma localização precisa. Confira a permissão e o GPS.");
    } finally {
      if (gpsEpoch.current === epoch) { gpsBusy.current = false; setLocating(false); }
    }
  }
  useEffect(() => {
    const node = root.current;
    if (!node || !uuid(account)) { setState("error"); return; }
    const controller = new AbortController();
    let dispose: (() => void) | undefined;
    setFocus(null);
    setState("loading");
    setTracking(false);
    const invoke = createHmlPassengerInvoke({
      origin: HML_ORIGIN, account,
      session: async () => {
        const { data, error } = await supabase.auth.getSession();
        return error ? null : data.session;
      },
    });
    // Deny create even if a view regression attempts to submit it.
    const recoveryInvoke: typeof invoke = (target, options) => {
      if (target !== "apois-navigation-control") return Promise.reject(new Error("New requests disabled"));
      return invoke(target, options);
    };
    void mountDurablePassengerHost(node, {
      enabled: true, account, auth: supabase.auth, invoke: recoveryInvoke,
      allowSelection: false, allowCreate: false, allowReturn: false,
      onReturn: () => {},
      onTrack: () => { if (!controller.signal.aborted) setTracking(true); },
      signal: controller.signal,
    }).then(host => {
      if (controller.signal.aborted) { host?.dispose(); return; }
      if (!host) { setState("error"); return; }
      dispose = host.dispose;
      setState("mounted");
    }).catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => { controller.abort(); dispose?.(); node.replaceChildren(); };
  }, [account, attempt]);
  // Port of the official reference home: map first, slim brand header, compact white bottom panel.
  // Only the approved HML operations are bound; no legacy providers or fictitious quotes.
  return (
    <main data-apois-reference-home-v2 data-apois-hml-official-brand="v1" className="apois-kit-home relative mx-auto flex h-[100dvh] min-h-0 w-full max-w-[560px] flex-col overflow-hidden bg-white text-[#111111]">
      <div className="relative min-h-0 flex-1 overflow-hidden bg-[#F4F2ED]">
        {uuid(account) && state === "mounted" && <HmlRegionalMap key={account} account={account} position={position} focus={focus} recenterKey={recenterKey} />}
        {state !== "mounted" && <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm" role="status">{state === "loading" ? "Verificando sessão e corrida ativa…" : "Não foi possível verificar sua sessão."}</div>}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-32 bg-gradient-to-b from-white/95 via-white/70 to-transparent" />
        <header className="absolute inset-x-0 top-0 z-20 flex items-center justify-between px-3 pt-[max(env(safe-area-inset-top),10px)]">
          <div className="flex items-center gap-2.5">
            <img src={brandLogo} alt="APOIS" className="h-10 w-10 rounded-full object-contain shadow-sm" />
            <div className="leading-none">
              <div className="text-[21px] font-black tracking-[-0.05em] text-[#111111]">AP<span className="text-[#E51B23]">O</span>IS</div>
              <div className="mt-0.5 text-[8px] font-black tracking-[0.25em] text-[#666B73]">CORRIDAS · HML</div>
            </div>
          </div>
          <button type="button" onClick={() => setAccountOpen(v => !v)} className="grid h-10 w-10 place-items-center rounded-full border-2 border-white bg-[#F1F2F4] text-[#E51B23] shadow-[0_8px_22px_rgba(17,17,17,.12)]" aria-label="Abrir opções da conta" aria-expanded={accountOpen}><UserRound size={21} /></button>
        </header>
        {accountOpen && <div className="absolute right-3 top-[max(66px,calc(env(safe-area-inset-top)+52px))] z-30 w-52 space-y-2 rounded-2xl border border-[#E2E4E8] bg-white p-3 shadow-lg"><button type="button" onClick={() => { setAttempt(n => n + 1); setAccountOpen(false); }} className="min-h-11 w-full rounded-xl border border-[#E2E4E8] px-3 text-sm font-semibold">Atualizar recuperação</button><button type="button" onClick={() => void signOut()} className="min-h-11 w-full rounded-xl bg-[#E51B23] px-3 text-sm font-bold text-white">Sair da conta</button></div>}
        <button type="button" onClick={() => void locate()} disabled={locating || state !== "mounted"} className="absolute right-4 top-[42%] z-20 grid h-10 w-10 place-items-center rounded-full border border-[#E2E4E8] bg-white/95 text-[#111111] shadow-[0_10px_26px_rgba(17,17,17,.15)] disabled:opacity-50" aria-label="Centralizar minha localização"><Navigation className={locating ? "h-5 w-5 animate-pulse" : "h-5 w-5"} /></button>
      </div>

      <section className="apois-kit-home-panel relative z-30 max-h-[46dvh] overflow-y-auto overscroll-contain rounded-t-[28px] border-t border-[#E2E4E8] bg-white px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2 shadow-[0_-16px_44px_rgba(17,17,17,.14)]">
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-[#C9CDD3]" />
        {gpsError && <div role="alert" className="mb-2 flex items-start gap-2 rounded-[14px] border border-[#F3C5C7] bg-[#FFF1F2] px-3 py-2 text-xs font-semibold text-[#991B1B]"><AlertCircle size={17} className="shrink-0" />{gpsError}</div>}
        <div className="rounded-[20px] border border-[#E2E4E8] bg-white px-3">
          <button type="button" onClick={() => void locate()} disabled={locating || state !== "mounted"} className="flex min-h-[54px] w-full items-center gap-3 border-b border-[#ECEEF1] text-left disabled:opacity-50">
            <span className="grid h-8 w-8 place-items-center"><span className="h-3.5 w-3.5 rounded-full border-[4px] border-[#2563EB] bg-white" /></span>
            <span className="min-w-0 flex-1"><span className="block text-xs font-semibold text-[#7A8088]">Local de partida</span><span className="block truncate text-[15px] font-extrabold text-[#111111]">{locating ? "Buscando localização…" : position ? "Sua localização atual" : "Ative a localização"}</span></span>
            <ChevronRight size={20} className="text-[#777D85]" />
          </button>
          <button type="button" onClick={() => setSearchOpen(true)} disabled={state !== "mounted"} className="flex min-h-[54px] w-full items-center gap-3 text-left disabled:opacity-50">
            <span className="grid h-8 w-8 place-items-center text-[#E51B23]"><MapPin size={24} /></span>
            <span className="min-w-0 flex-1"><span className="block text-xs font-semibold text-[#7A8088]">Destino</span><span className="block truncate text-[15px] font-extrabold text-[#111111]">{focus?.label || "Digite seu destino"}</span></span>
            <ChevronRight size={20} className="text-[#777D85]" />
          </button>
        </div>
        <div className="mt-2 flex items-center gap-2 rounded-xl border border-[#E2E4E8] px-3 py-2 text-sm"><CarFront className="text-[#E51B23]" size={21} /><span className="font-bold">Carro</span><span className="ml-auto text-xs text-[#666B73]">Piloto · consulta</span></div>
        <button type="button" disabled className="mt-2 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[18px] bg-[#E6E8EB] text-[16px] font-black text-[#7A8088]" aria-describedby="hml-ride-gate">Solicitar corrida <ChevronRight size={23} strokeWidth={3} /></button>
        <p id="hml-ride-gate" className="mt-1 text-center text-xs text-[#666B73]">Homologação: novas corridas desativadas.</p>
        <details open={tracking || state === "error" ? true : undefined} className="mt-2 rounded-xl border border-[#E2E4E8] px-3 py-2 text-xs">
          <summary className="font-semibold">Corrida ativa e recuperação</summary>
          <div ref={root} className="mt-2 [&_section]:space-y-2 [&_h2]:text-sm [&_h2]:font-bold [&_p]:text-xs [&_button]:my-1 [&_button]:min-h-10 [&_button]:w-full [&_button]:rounded-xl [&_button]:border [&_button]:border-[#E2E4E8] [&_button]:px-3 [&_button]:font-semibold [&_button:disabled]:opacity-50" />
          {tracking && <p role="status">Corrida existente confirmada. Acompanhamento ao vivo ainda não habilitado.</p>}
          {state === "error" && <button onClick={() => setAttempt(n => n+1)} className="mt-2 w-full rounded-lg border p-2">Tentar novamente</button>}
        </details>
      </section>
      {searchOpen && uuid(account) && <div className="apois-kit-search-screen absolute inset-0 z-40 flex min-h-0 flex-col overflow-hidden bg-[#F7F7F8] px-4 pt-[max(12px,env(safe-area-inset-top))] pb-[max(12px,env(safe-area-inset-bottom))]">
        <header className="mb-4 flex items-center gap-3"><button type="button" aria-label="Voltar para mapa" className="grid h-11 w-11 place-items-center rounded-xl bg-white" onClick={() => setSearchOpen(false)}><ArrowLeft size={22} /></button><h1 className="text-lg font-black">Para onde vamos?</h1></header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain"><HmlRegionalSearch account={account} onFocus={place => { setFocus(place); if (place) setSearchOpen(false); }} /></div>
      </div>}
    </main>
  );
}
