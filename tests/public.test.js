import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { rentals, rentalGroups, amenities } from '../src/lib/rentals.js';

const read = (path) => readFileSync(path, 'utf8');

test('rental data supports stable links, feature filters and responsive images', () => {
  for (const key of ['id', 'slug', 'link']) {
    assert.equal(new Set(rentals.map((r) => r[key])).size, rentals.length, key);
  }
  const sql = read('supabase/optional/rental_counts.sql');
  for (const r of rentals) {
    assert.match(r.slug, /^[a-z0-9-]+$/);
    assert.match(r.id, /^[a-z0-9-]+$/);
    assert.equal(new URL(r.link).protocol, 'https:');
    assert.ok(sql.includes("'" + r.slug + "'"), r.slug);
    assert.ok(r.bedrooms > 0 && r.alt && r.pets && r.guests && r.features.length);
    assert.ok(r.tags.length && r.tags.every((tag) => tag && !tag.includes('|')));
    for (const size of [480, 1000]) {
      assert.ok(existsSync(`public/images/optimized/${r.image}-${size}.webp`), r.image);
    }
  }
});

test('map preserves every rental, including the shared Sabal Circle pin', () => {
  const groups = rentalGroups(rentals);
  assert.equal(groups.flat().length, rentals.length);
  assert.deepEqual(new Set(groups.flat()), new Set(rentals));
  assert.ok(
    groups.some((group) =>
      ['on-beach-time', 'on-beach-time-2'].every((slug) => group.some((r) => r.slug === slug)),
    ),
  );
  for (const [lat, lng] of [...rentals.map((r) => r.coordinates), ...amenities.map((a) => a.coords)]) {
    assert.ok(lat > 29.74 && lat < 29.76 && lng > -85.41 && lng < -85.39);
  }
});

const built = { skip: !existsSync('dist/sitemap.xml') && 'Run npm run build first' };
test('sitemap uses canonical URLs and links to generated public pages', built, () => {
  const urls = [...read('dist/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => new URL(m[1]));
  const paths = urls.map((url) => url.pathname);
  assert.equal(paths.length, new Set(paths).size);
  for (const url of urls) {
    assert.equal(url.origin, 'https://barrierdunes.org');
    assert.ok(!url.pathname.startsWith('/admin'));
    const page = read('dist' + url.pathname + 'index.html');
    assert.ok(page.includes('rel="canonical" href="' + url.href + '"'), url.href);
  }
  assert.ok(paths.includes('/guest-guide/'));
  for (const r of rentals) assert.ok(paths.includes('/rentals/' + r.slug + '/'));
});

test('rental detail and return links respect the deployment base and preserve booking links', built, () => {
  const directory = read('dist/rentals/index.html');
  const base = directory.includes('href="/barrier-dunes/rentals/"') ? '/barrier-dunes' : '';
  for (const r of rentals) {
    const detail = read('dist/rentals/' + r.slug + '/index.html');
    assert.ok(directory.includes('href="' + base + '/rentals/' + r.slug + '/"'));
    assert.ok(directory.includes('id="' + r.id + '"'));
    assert.ok(detail.includes('href="' + base + '/rentals/#' + r.id + '"'));
    assert.ok(detail.includes('href="' + r.link + '"'));
    assert.ok(directory.includes('href="' + r.link + '"'));
  }
});

test('public pages and interactive content avoid platform-dependent arrow glyphs', () => {
  const sources = [
    'src/components/Lightbox.astro',
    'src/components/Navigation.astro',
    'src/scripts/directory.js',
    'src/styles/public.css',
    'src/styles/stays.css',
    'src/pages/admin/login.astro',
    'src/pages/admin/index.astro',
    'src/scripts/adminDashboard.js',
    'src/scripts/fieldWorkspace.js',
  ];
  for (const page of [
    'index',
    'rentals',
    'rentals/[slug]',
    'guest-guide',
    'local-attractions',
    'barrier-dunes-resources',
    'local-resources',
    'rules-and-regulations',
  ]) {
    sources.push('src/pages/' + page + '.astro');
  }
  for (const path of sources) assert.doesNotMatch(read(path), /[\u2190-\u21ff\u2794-\u27bf]/u, path);
});

test('public structured data and breadcrumbs follow canonical paths', built, () => {
  const urls = [...read('dist/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
  const titles = new Set(), descriptions = new Set();
  for (const url of urls) {
    const html = read('dist' + new URL(url).pathname + 'index.html');
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
    const page = data['@graph'].find(node => node['@id'] === url + '#webpage');
    assert.equal(page.url, url);
    assert.ok(page.name && page.description);
    titles.add(page.name);
    descriptions.add(page.description);
    if (new URL(url).pathname !== '/') {
      const trail = page.breadcrumb.itemListElement;
      assert.equal(trail.at(-1).item, url);
      trail.forEach(({ item, position }, i) => {
        assert.equal(position, i + 1);
        assert.ok(urls.includes(item));
      });
    }
    if (page['@type'] === 'CollectionPage') {
      assert.equal(page.mainEntity.numberOfItems, rentals.length);
      assert.ok(page.mainEntity.itemListElement.every(({url}) => urls.includes(url)));
    }
  }
  assert.equal(titles.size, urls.length);
  assert.equal(descriptions.size, urls.length);
  for (const path of ['404.html', 'admin/index.html', 'portal/index.html']) {
    const html = read('dist/' + path);
    assert.match(html, /name="robots" content="noindex/);
    assert.doesNotMatch(html, /application\/ld\+json/);
  }
});

test('rental schema and image sitemap match published property photos', built, async () => {
  const { default: sharp } = await import('sharp');
  const xml = read('dist/sitemap.xml');
  for (const r of rentals) {
    const html = read('dist/rentals/' + r.slug + '/index.html');
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
    const page = data['@graph'].find(node => node['@type'] === 'WebPage');
    assert.equal(page.mainEntity.name, r.name);
    assert.equal(page.mainEntity.image.length, 1 + (r.photos?.length ?? 0));
    const entry = xml.split('<url>').find(entry => entry.includes('<loc>' + page.url + '</loc>'));
    assert.deepEqual([...entry.matchAll(/<image:loc>(.*?)<\/image:loc>/g)].map(m => m[1]), page.mainEntity.image);
    for (const image of page.mainEntity.image) {
      const path = new URL(image).pathname;
      assert.ok(existsSync('dist' + path) && html.includes(path), path);
    }
    const cover = await sharp('dist' + new URL(page.image).pathname).metadata();
    for (const key of ['width', 'height']) {
      assert.ok(html.includes(`property="og:image:${key}" content="${cover[key]}"`), r.name);
    }
  }
});
