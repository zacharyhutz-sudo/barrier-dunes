const key = 'bd-saved-rentals';
let saved = new Set();
function read() {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(data)) saved = new Set(data.filter((s) => typeof s === 'string'));
  } catch {
    /* Keep a session shortlist if storage is unavailable. */
  }
}
function render() {
  for (const button of document.querySelectorAll('[data-save]')) {
    const active = saved.has(button.dataset.save);
    button.hidden = false;
    button.setAttribute('aria-pressed', String(active));
    button.querySelector('span').textContent = active ? 'Saved' : 'Save';
  }
  document.dispatchEvent(new Event('bd-shortlist'));
}
document.querySelectorAll('[data-save]').forEach((button) => {
  button.onclick = () => {
    const slug = button.dataset.save;
    if (saved.has(slug)) saved.delete(slug);
    else saved.add(slug);
    try {
      localStorage.setItem(key, JSON.stringify([...saved]));
    } catch {}
    render();
  };
});
read();
render();
window.addEventListener('pageshow', () => {
  read();
  render();
});
window.addEventListener('storage', (ev) => {
  if (ev.key === key || ev.key === null) {
    saved.clear();
    read();
    render();
  }
});
const share = document.querySelector('[data-share]');
if (share && (navigator.share || navigator.clipboard)) {
  share.hidden = false;
  share.onclick = async () => {
    try {
      const url = location.href.split(/[?#]/)[0];
      if (navigator.share) await navigator.share({ title: document.title, url });
      else {
        await navigator.clipboard.writeText(url);
        share.textContent = 'Link copied';
      }
    } catch (error) {
      if (error.name !== 'AbortError') share.textContent = 'Copy the address above';
    }
  };
}

// No contact data, search strings or visitor identifiers in these events.
export function rentalEvent(slug, action) {
  if (navigator.globalPrivacyControl || navigator.doNotTrack === '1') return;
  const detail = { slug, action };
  document.dispatchEvent(new CustomEvent('bd-rental', { detail }));
  const url = import.meta.env.PUBLIC_SUPABASE_URL;
  const apiKey = import.meta.env.PUBLIC_SUPABASE_ANON_KEY;
  if (import.meta.env.PUBLIC_RENTAL_COUNTS !== 'true' || !url || !apiKey) return;
  fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/count_rental_event', {
    method: 'POST',
    keepalive: true,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { apikey: apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ listing: slug, event_kind: action }),
  }).catch(() => {});
}
const detail = document.querySelector('[data-detail]');
if (detail) rentalEvent(detail.dataset.detail, 'details');
document
  .querySelectorAll('[data-availability]')
  .forEach((link) =>
    link.addEventListener('click', () => rentalEvent(link.dataset.availability, 'availability')),
  );
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(
    (items) => {
      for (const { target, intersectionRatio } of items)
        if (intersectionRatio >= 0.25) {
          observer.unobserve(target);
          rentalEvent(target.dataset.listing, 'impression');
        }
    },
    { threshold: 0.25 },
  );
  document.querySelectorAll('[data-listing]').forEach((card) => observer.observe(card));
}
