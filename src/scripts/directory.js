import { rentals as inventory, amenities, rentalGroups } from '../lib/rentals.js';
import { rentalEvent } from './stays.js';
const q = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];
// Fisher–Yates once per page load. Keep the shared catalog unchanged.
const rentals = inventory.slice();
for (let i = rentals.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [rentals[i], rentals[j]] = [rentals[j], rentals[i]];
}

function matchOrder(nodes, key) {
  const bySlug = new Map(nodes.map(node => [node.dataset[key], node]));
  return rentals.map(({ slug }) => bySlug.get(slug));
}
const cards = matchOrder(all('[data-listing]'), 'listing');
q('.stay-list').append(...cards);
const jumps = matchOrder(all('[data-locate]'), 'locate');
jumps.forEach((link, i) => link.querySelector('span').textContent = i + 1);
q('.map-controls h3').after(...jumps);
for (const row of all('.compare tr')) {
  row.append(...matchOrder([...row.querySelectorAll('[data-col]')], 'col'));
}

const smallScreen = matchMedia('(max-width: 759px)');
const key = q('.map-key');
key.open = !smallScreen.matches;
smallScreen.addEventListener('change', () => { key.open = !smallScreen.matches; });
const saved = q('[data-saved-only]');
const feature = q('[data-feature]');
const compare = q('[data-compare]');
const dialog = q('dialog.compare');
q('.filters').hidden = false;
function filter() {
  const only = saved.getAttribute('aria-pressed') === 'true';
  let count = 0,
    total = 0;
  for (const card of cards) {
    const picked = card.querySelector('[data-save]').getAttribute('aria-pressed') === 'true';
    if (picked) total++;
    card.hidden =
      (only && !picked) || Boolean(feature.value && !card.dataset.tags.split('|').includes(feature.value));
    if (!card.hidden) count++;
  }
  saved.textContent = total ? 'Saved (' + total + ')' : 'Saved';
  q('[data-count]').textContent = count + ' of ' + cards.length + ' rentals';
  q('[data-no-stays]').hidden = count !== 0;
  compare.disabled = count < 2;
  compare.setAttribute('aria-label', 'Compare ' + count + ' rentals');
}
function reset() {
  feature.value = '';
  saved.setAttribute('aria-pressed', 'false');
  filter();
}
saved.onclick = () => {
  saved.setAttribute('aria-pressed', String(saved.getAttribute('aria-pressed') !== 'true'));
  filter();
};
feature.onchange = filter;
document.addEventListener('bd-shortlist', filter);
q('[data-clear]').onclick = () => {
  reset();
  feature.focus();
};
const viewport = q('.compare-scroll');
const paging = q('.compare-paging');
const [back, forward] = paging.querySelectorAll('button');
function updatePaging() {
  const end = viewport.scrollWidth - viewport.clientWidth;
  paging.hidden = end <= 1;
  back.disabled = viewport.scrollLeft <= 1;
  forward.disabled = viewport.scrollLeft >= end - 1;
}
function pageBy(direction) {
  const column = viewport.querySelector('th[data-col]:not([hidden])');
  viewport.scrollBy(direction * column.offsetWidth, 0);
}
back.onclick = () => pageBy(-1);
forward.onclick = () => pageBy(1);
viewport.onscroll = updatePaging;
window.addEventListener('resize', () => {
  if (dialog.open) updatePaging();
});
compare.onclick = () => {
  const shown = new Set(cards.filter((card) => !card.hidden).map((card) => card.dataset.listing));
  all('[data-col]').forEach((cell) => (cell.hidden = !shown.has(cell.dataset.col)));
  dialog.showModal();
  viewport.scrollTo(0, 0);
  updatePaging();
};
dialog.querySelector('button').onclick = () => dialog.close();
filter();
function revealAnchor() {
  const card = cards.find((item) => '#' + item.id === location.hash);
  if (card?.hidden) {
    reset();
    card.scrollIntoView();
  }
}
window.addEventListener('hashchange', revealAnchor);
revealAnchor();

let pending;
const status = q('[data-map-status]');
const mapElement = q('#condo-map');
const resetMap = q('.map-reset');
async function initialize() {
  const [L] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]);
  const map = L.map(mapElement, { scrollWheelZoom: false, dragging: !smallScreen.matches, maxZoom: 19, zoomSnap: 0.25 });
  // Keep Leaflet's live layer credits outside the interactive map.
  map.attributionControl.setPrefix(false);
  q('.map-credits').append(map.attributionControl.getContainer());
  const allPoints = [...amenities.map((a) => a.coords), ...rentals.map((r) => r.coordinates)];
  function fit() {
    map.closePopup();
    map.setMinZoom(0);
    map.fitBounds(allPoints, { padding: [30, 30], maxZoom: 18, animate: false });
    map.setMinZoom(map.getZoom());
    highlight();
  }
  function highlight(keys = []) {
    all('[data-locate],[data-amenity]').forEach((control) => {
      control.classList.toggle('chosen', keys.includes(control.dataset.locate ?? control.dataset.amenity));
    });
  }
  fit();
  smallScreen.addEventListener('change', () => {
    if (smallScreen.matches) map.dragging.disable();
    else map.dragging.enable();
    map.invalidateSize();
    fit();
  });
  const tiles = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    {
      attribution:
        'Tiles © Esri — Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community',
      maxZoom: 19,
    },
  );
  let hasTile = false;
  tiles.on('loading', () => {
    hasTile = false;
  });
  tiles.on('tileload', () => {
    hasTile = true;
    status.hidden = true;
  });
  tiles.on('load', () => {
    if (!hasTile) {
      status.textContent = 'Satellite images unavailable. Pins still show relative locations.';
      status.hidden = false;
    }
  });
  tiles.addTo(map);
  resetMap.hidden = false;
  resetMap.onclick = fit;
  const markers = new Map();
  const pins = [];
  // Recompute from geographic points at each zoom, keeping every label selectable.
  function layoutPins() {
    const used = amenities.map(a => ({ point: map.latLngToLayerPoint(a.coords), width: 24 }));
    const bounds = map.getPixelBounds();
    const origin = map.getPixelOrigin();
    for (const { marker, width, label } of pins) {
      const point = map.latLngToLayerPoint(marker.getLatLng());
      let offset = L.point(0, 0);
      search: for (let radius = 0; radius <= 120; radius += 5) {
        for (let i = 0; i < 16; i++) {
          const angle = i * Math.PI / 8;
          const delta = L.point(radius * Math.cos(angle), radius * Math.sin(angle)).round();
          const pos = point.add(delta);
          const pixel = pos.add(origin);
          if (bounds.contains(point.add(origin)) &&
              (!bounds.contains(pixel.subtract([width / 2, 16])) ||
               !bounds.contains(pixel.add([width / 2, 16])))) continue;
          if (used.some(p => Math.abs(p.point.x - pos.x) < (width + p.width) / 2 + 2 &&
                             Math.abs(p.point.y - pos.y) < 33)) continue;
          offset = delta;
          break search;
        }
      }
      used.push({ point: point.add(offset), width });
      marker.setIcon(L.divIcon({
        className: 'rental-pin', html: label, iconSize: [width, 31],
        iconAnchor: [width / 2 - offset.x, 15 - offset.y],
        popupAnchor: [offset.x, offset.y - 12],
      }));
    }
  }
  for (const group of rentalGroups(rentals)) {
    const title = group.map((r) => r.name).join(' and ');
    const label = group.map((r) => rentals.indexOf(r) + 1).join('·');
    const width = group.length > 1 ? 51 : 31;
    const icon = L.divIcon({ className: 'rental-pin', html: label });
    const popup = document.createElement('div');
    for (const rental of group) {
      const card = cards.find((c) => c.dataset.listing === rental.slug);
      const link = document.createElement('a');
      link.className = 'popup-stay';
      link.href = card.querySelector('h2 a').href;
      const thumb = document.createElement('img');
      thumb.alt = '';
      thumb.src = card.querySelector('img').src.replace('-1000.webp', '-480.webp');
      link.append(thumb, rental.name);
      popup.append(link);
    }
    const marker = L.marker(group[0].coordinates, { icon, title, zIndexOffset: 500 })
      .addTo(map)
      .bindPopup(popup, { minWidth: 180, maxWidth: 230 });
    pins.push({ marker, width, label });
    marker.on('popupopen', () => highlight(group.map((item) => item.slug)));
    for (const rental of group) markers.set(rental.slug, marker);
  }
  layoutPins();
  map.on('zoomend resize', layoutPins);
  map.on('popupclose', () => highlight());
  for (const [index, a] of amenities.entries()) {
    const icon = L.divIcon({ className: 'amenity-pin', html: '<span></span>', iconSize: [24, 24] });
    const marker = L.marker(a.coords, { icon, title: a.name }).addTo(map).bindPopup(a.name);
    marker.on('popupopen', () => highlight([String(index)]));
    markers.set(String(index), marker);
  }
  function focus(key) {
    const marker = markers.get(key);
    if (!marker) return;
    map.invalidateSize();
    map.setView(marker.getLatLng(), 19, { animate: false });
    marker.openPopup();
    if (smallScreen.matches) mapElement.scrollIntoView({ block: 'center' });
    if (rentals.some((r) => r.slug === key)) rentalEvent(key, 'map');
  }
  all('[data-locate],[data-amenity]').forEach((el) => {
    el.disabled = false;
    el.onclick = (ev) => {
      ev.preventDefault();
      focus(el.dataset.locate ?? el.dataset.amenity);
    };
  });
  return focus;
}
function loadMap() {
  return (pending ??= initialize().catch(() => {
    status.hidden = false;
    status.textContent = 'Map unavailable. Use the rental links to return to the listings.';
    return () => {};
  }));
}
all('[data-pin]').forEach((a) =>
  a.addEventListener('click', async () => {
    (await loadMap())(a.dataset.pin);
  }),
);
const pin = new URLSearchParams(location.search).get('pin');
if (pin) loadMap().then((focus) => focus(pin));
else if ('IntersectionObserver' in window) {
  const near = new IntersectionObserver(
    ([entry]) => {
      if (entry.isIntersecting) {
        near.disconnect();
        loadMap();
      }
    },
    { rootMargin: '500px' },
  );
  near.observe(mapElement);
} else loadMap();
