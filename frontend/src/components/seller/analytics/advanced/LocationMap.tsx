import L from 'leaflet';
import 'leaflet.markercluster';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import { useEffect, useRef } from 'react';
import type { LocationPoint } from '../../../../types/analytics.ts';
import { formatCount } from '../../../../utils/dashboard.ts';
import { formatPrice } from '../../../../utils/format.js';

// The map of Order Locations (docs/SELLER_ANALYTICS.md). Each marker is a district, at its headquarters town: addresses
// have no coordinates, and a customer's own place is never shown. Markers near each other cluster; zoom to split them.
// Tiles: OpenStreetMap by default, or VITE_MAP_TILE_URL / VITE_MAP_ATTRIBUTION for another provider.

const TILES = import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = import.meta.env.VITE_MAP_ATTRIBUTION || '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const BANGLADESH: L.LatLngExpression = [23.7, 90.35];

// Leaflet cancels a tile it no longer needs by pointing it at a data: GIF, which the shop's CSP blocks on purpose
// (img-src has no data:, frontend/security-headers.mjs). Removing the src cancels the download just the same.
type Tile = { el: HTMLImageElement; coords: L.Coords };
type Grid = { _tiles: Record<string, Tile>; _tileZoom: number; fire: (name: string, data: object) => void };
const cancel = (img: HTMLImageElement) => {
  img.onload = null;
  img.onerror = null;
  img.removeAttribute('src');
};
const ShopTileLayer = L.TileLayer.extend({
  _abortLoading(this: Grid) {
    for (const key of Object.keys(this._tiles)) {
      const tile = this._tiles[key];
      if (tile.coords.z === this._tileZoom || tile.el.complete) continue;
      cancel(tile.el);
      tile.el.remove();
      delete this._tiles[key];
      this.fire('tileabort', { tile: tile.el, coords: tile.coords });
    }
  },
  _removeTile(this: Grid, key: string) {
    const tile = this._tiles[key];
    if (!tile) return;
    cancel(tile.el);
    return (L.GridLayer.prototype as unknown as { _removeTile: (key: string) => void })._removeTile.call(this, key);
  },
  _tileReady(this: Grid & { _map?: L.Map }, coords: L.Coords, err: Error | undefined, tile: HTMLImageElement) {
    if (!this._map || (tile && !tile.getAttribute('src'))) return;
    return (L.GridLayer.prototype as unknown as { _tileReady: (...a: unknown[]) => void })._tileReady.call(this, coords, err, tile);
  },
}) as unknown as new (url: string, options: L.TileLayerOptions) => L.TileLayer;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) => {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

export default function LocationMap({ points, selected, onSelect }: { points: LocationPoint[]; selected: string | null; onSelect: (district: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.MarkerClusterGroup | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;

  useEffect(() => {
    if (!box.current) return;
    const m = L.map(box.current, { center: BANGLADESH, zoom: 7, minZoom: 5, maxZoom: 13, scrollWheelZoom: false, attributionControl: true });
    new ShopTileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 19 }).addTo(m);
    // Wheel zoom only once the map has been clicked: scrolling the page doesn't get stuck on it.
    m.on('focus click', () => m.scrollWheelZoom.enable());
    m.on('blur mouseout', () => m.scrollWheelZoom.disable());
    layer.current = L.markerClusterGroup({
      showCoverageOnHover: false,
      maxClusterRadius: 45,
      iconCreateFunction: (cluster) => {
        const orders = cluster.getAllChildMarkers().reduce((n, mk) => n + ((mk.options as { orders?: number }).orders ?? 0), 0);
        return L.divIcon({ html: `<span>${formatCount(orders)}</span>`, className: 'aa-pin aa-pin--cluster', iconSize: L.point(44, 44) });
      },
    }).addTo(m);
    map.current = m;
    const resize = new ResizeObserver(() => m.invalidateSize());
    resize.observe(box.current);
    return () => {
      resize.disconnect();
      m.remove();
      map.current = null;
      layer.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    const group = layer.current;
    if (!m || !group) return;
    group.clearLayers();
    const max = Math.max(...points.map((p) => p.orders), 1);
    for (const p of points) {
      const size = Math.round(28 + (p.orders / max) * 20);
      const marker = L.marker([p.lat, p.lng], {
        orders: p.orders,
        title: `${p.district}: ${p.orders} orders`,
        alt: `${p.district}: ${p.orders} orders`,
        keyboard: true,
        icon: L.divIcon({ html: `<span>${formatCount(p.orders)}</span>`, className: `aa-pin ${selected === p.district ? 'is-selected' : ''}`, iconSize: L.point(size, size) }),
      } as L.MarkerOptions & { orders: number });
      const pop = el('div', 'aa-pop');
      pop.append(el('strong', '', p.district), el('small', '', `${p.division} Division`));
      for (const [k, v] of [
        ['Orders', formatCount(p.orders)],
        ['Sales', formatPrice(p.revenue)],
        ['Customers', formatCount(p.customers)],
      ]) {
        const row = el('span', 'aa-pop__row');
        row.append(el('span', '', k), el('b', '', v));
        pop.append(row);
      }
      const btn = el('button', 'btn btn--primary btn--sm', selected === p.district ? 'Showing this district' : 'Show only this district') as HTMLButtonElement;
      btn.type = 'button';
      btn.disabled = selected === p.district;
      btn.addEventListener('click', () => select.current(p.district));
      pop.append(btn);
      marker.bindPopup(pop);
      group.addLayer(marker);
    }
    if (points.length === 1) m.setView([points[0].lat, points[0].lng], 9);
    else if (points.length) m.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as L.LatLngTuple)), { padding: [36, 36], maxZoom: 9 });
    else m.setView(BANGLADESH, 7);
  }, [points, selected]);

  return <div ref={box} className="aa-map" role="region" aria-label="Map of orders by district. Use the table below for the same numbers." />;
}
