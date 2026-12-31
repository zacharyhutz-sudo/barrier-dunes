import { rentals } from '../lib/rentals';
import { pages, publicOrigin } from '../lib/seo';
import { rentalPhotos } from '../lib/publicImages';

function entry(path: string, images: string[] = []) {
  const loc = (url: string) => encodeURI(publicOrigin + url).replaceAll('&', '&amp;');
  return [
    '  <url>',
    `    <loc>${loc(path)}</loc>`,
    ...images.map(file => `    <image:image><image:loc>${loc('/' + file)}</image:loc></image:image>`),
    '  </url>',
  ].join('\n');
}

export function GET() {
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
    ...Object.values(pages).map(({ path }) => entry(path)),
    ...rentals.map(r => entry(pages.rentals.path + r.slug + '/', rentalPhotos(r))),
    '</urlset>',
  ].join('\n');
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
