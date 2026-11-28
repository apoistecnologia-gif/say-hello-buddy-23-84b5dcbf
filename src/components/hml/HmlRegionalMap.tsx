import { useEffect, useRef, useState } from "react";
import type { Map as LibreMap, Marker as LibreMarker, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { supabase } from "@/integrations/supabase/client";
import { HML_ORIGIN, uuid } from "@/lib/hml-mobile-transport";
import { createHmlRegionalAssets } from "@/lib/hml-regional-assets";
import { createRegionalTileSource } from "@/lib/hml-regional-tile-source";

type Point = { lat: number; lng: number };
const WEST = -46.8, SOUTH = -18.6, EAST = -34.5, NORTH = -1;
const PROTOCOL = "apoisregional";
const DEFAULT_CENTER: [number, number] = [-40.504, -9.41];
const valid = (p?: Point | null): p is Point => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.lat >= SOUTH && p.lat <= NORTH && p.lng >= WEST && p.lng <= EAST;
let activeOwner: symbol | undefined;

const style: StyleSpecification = {
  version: 8,
  name: "APOIS Nordeste — homologação",
  sources: {
    regional: {
      type: "vector",
      tiles: ["apoisregional://archive/{z}/{x}/{y}"],
      bounds: [WEST, SOUTH, EAST, NORTH],
      minzoom: 6, maxzoom: 15,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',
    },
  },
  layers: [
    { id: "background", type: "background", paint: { "background-color": "#F4F2ED" } },
    { id: "green", type: "fill", source: "regional", "source-layer": "green", paint: { "fill-color": "#DDE9D8" } },
    { id: "water", type: "fill", source: "regional", "source-layer": "water", paint: { "fill-color": "#B2D8E5" } },
    { id: "waterway", type: "line", source: "regional", "source-layer": "waterway", paint: { "line-color": "#A5CDD9", "line-width": 1.4 } },
    { id: "buildings", type: "fill", source: "regional", "source-layer": "buildings", minzoom: 14, paint: { "fill-color": "#E5E1DB", "fill-opacity": 0.85 } },
    { id: "roads-outline", type: "line", source: "regional", "source-layer": "roads", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#C2BDB6", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.4, 12, 3, 15, 8, 18, 20] } },
    { id: "roads", type: "line", source: "regional", "source-layer": "roads", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["match", ["get", "class"], ["motorway", "trunk", "primary"], "#F8D8AA", "#FFFFFF"], "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.8, 12, 2, 15, 6, 18, 17] } },
    // Labels use local font rasterization only. No external glyphs URL.
    { id: "place-label", type: "symbol", source: "regional", "source-layer": "places", minzoom: 9, filter: ["has", "name"], layout: { "text-field": ["get", "name"], "text-font": ["sans-serif"], "text-size": 12, "text-max-width": 8 }, paint: { "text-color": "#34383C", "text-halo-color": "#F4F2ED", "text-halo-width": 1.4 } },
    { id: "road-label", type: "symbol", source: "regional", "source-layer": "roads", minzoom: 13, filter: ["has", "name"], layout: { "symbol-placement": "line", "text-field": ["get", "name"], "text-font": ["sans-serif"], "text-size": 11, "text-keep-upright": true, "symbol-spacing": 250 }, paint: { "text-color": "#53575A", "text-halo-color": "#FFFFFF", "text-halo-width": 1.3 } },
  ],
};

/** Read-only regional map. No Google fallback, no quotes, no request creation.
 * The map is deliberately destroyed with the authenticated account lifecycle. */
export function HmlRegionalMap({ account, position, focus, recenterKey = 0 }: { account: string; position?: Point | null; focus?: Point | null; recenterKey?: number }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LibreMap | null>(null);
  const markerRef = useRef<LibreMarker | null>(null);
  const selectionRef = useRef<LibreMarker | null>(null);
  const centeredRef = useRef(false);
  const recenterRef = useRef(recenterKey);
  const posRef = useRef(position);
  const focusRef = useRef(focus);
  posRef.current = position;
  focusRef.current = focus;
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    if (!uuid(account) || !container.current) { setStatus("error"); return; }
    const host = container.current;
    const owner = Symbol("regional-map");
    let stopped = false;
    let disposeProtocol: (() => void) | undefined;
    let map: LibreMap | undefined;
    const assets = createHmlRegionalAssets({
      origin: HML_ORIGIN, account,
      session: async () => {
        const { data, error } = await supabase.auth.getSession();
        return error ? null : data.session;
      },
    });
    const source = createRegionalTileSource(assets);
    const teardown = () => {
      source.dispose();
      markerRef.current?.remove(); markerRef.current = null;
      selectionRef.current?.remove(); selectionRef.current = null;
      map?.remove(); map = undefined;
      mapRef.current = null;
      disposeProtocol?.(); disposeProtocol = undefined;
    };
    centeredRef.current = false;
    setStatus("loading");
    void (async () => {
      const [{ default: ml }, { PMTiles }] = await Promise.all([import("maplibre-gl"), import("pmtiles")]);
      if (stopped) return;
      if (activeOwner) throw new Error("hml_map_already_mounted");
      const archive = new PMTiles(source);
      const header = await archive.getHeader();
      if (stopped) return;
      if (header.tileType !== 1 || header.minZoom !== 6 || header.maxZoom !== 15) throw new Error("hml_regional_archive_contract");
      if (activeOwner) throw new Error("hml_map_already_mounted");
      activeOwner = owner;
      disposeProtocol = () => {
        if (activeOwner === owner) { ml.removeProtocol(PROTOCOL); activeOwner = undefined; }
      };
      ml.addProtocol(PROTOCOL, async (params, abort) => {
        const match = /^apoisregional:\/\/archive\/(\d{1,2})\/(\d{1,5})\/(\d{1,5})$/.exec(params.url);
        if (stopped || activeOwner !== owner || !match) throw new Error("hml_regional_tile_denied");
        const z = Number(match[1]), x = Number(match[2]), y = Number(match[3]);
        if (!Number.isInteger(z) || z < 6 || z > 15 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) throw new Error("hml_regional_tile_denied");
        const tile = await archive.getZxy(z, x, y, abort.signal);
        if (stopped || activeOwner !== owner || abort.signal.aborted) throw new Error("hml_regional_cancelled");
        return { data: tile?.data ?? new ArrayBuffer(0) };
      });
      const initial = valid(focusRef.current) ? focusRef.current : valid(posRef.current) ? posRef.current : null;
      map = new ml.Map({
        container: host, style, center: initial ? [initial.lng, initial.lat] : DEFAULT_CENTER,
        zoom: initial ? 14 : 12, minZoom: 6, maxZoom: 17,
        maxBounds: [[WEST, SOUTH], [EAST, NORTH]],
        attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false,
        renderWorldCopies: false, maxTileCacheSize: 48,
        transformRequest: (url) => {
          // This style owns every resource; only the internal protocol is allowed.
          if (!url.startsWith(PROTOCOL + "://archive/")) throw new Error("hml_regional_external_resource_denied");
          return { url };
        },
      });
      mapRef.current = map;
      map.addControl(new ml.NavigationControl({ showCompass: false }), "bottom-right");
      map.once("load", () => { if (!stopped) setStatus("ready"); });
      map.on("error", () => {
        if (!stopped) setStatus("error");
      });
      const makeMarker = (color: string) => new ml.Marker({ color });
      markerRef.current = makeMarker("#E51B23");
      selectionRef.current = makeMarker("#26364A");
    })().catch(() => { if (!stopped) { teardown(); setStatus("error"); } });
    return () => { stopped = true; teardown(); host.replaceChildren(); };
  }, [account, attempt]);

  useEffect(() => {
    const map = mapRef.current, marker = markerRef.current;
    if (!map || !marker || status !== "ready") return;
    if (!valid(position)) { marker.remove(); return; }
    marker.setLngLat([position.lng, position.lat]).addTo(map);
    if ((!centeredRef.current && !valid(focusRef.current)) || recenterRef.current !== recenterKey) {
      map.jumpTo({ center: [position.lng, position.lat], zoom: 15 });
      centeredRef.current = true;
      recenterRef.current = recenterKey;
    }
  }, [position?.lat, position?.lng, status, recenterKey]);

  useEffect(() => {
    const map = mapRef.current, marker = selectionRef.current;
    if (!map || !marker || status !== "ready") return;
    if (!valid(focus)) { marker.remove(); return; }
    marker.setLngLat([focus.lng, focus.lat]).addTo(map);
    map.jumpTo({ center: [focus.lng, focus.lat], zoom: 15 });
  }, [focus?.lat, focus?.lng, status]);

  return (
    <div className="relative h-full min-h-[220px] w-full overflow-hidden bg-[#F4F2ED] text-[#111111]">
      <div ref={container} className="absolute inset-0" aria-label="Mapa regional APOIS" />
      {status !== "ready" && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#F7F7F8] p-5 text-center" role={status === "error" ? "alert" : "status"}>
          <p className="text-sm font-semibold">{status === "loading" ? "Carregando mapa próprio APOIS…" : "Mapa indisponível. Nenhuma corrida será criada por esta tela."}</p>
          {status === "error" && <button type="button" className="rounded-xl bg-[#E51B23] px-4 py-3 text-sm font-bold text-white" onClick={() => setAttempt(n => n + 1)}>Tentar novamente</button>}
        </div>
      )}
      {status === "ready" && <span className="pointer-events-none absolute left-2 top-2 z-10 rounded bg-white/95 px-2 py-1 text-[11px] font-bold shadow">Mapa próprio • HML</span>}
    </div>
  );
}
