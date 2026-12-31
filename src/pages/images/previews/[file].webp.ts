import sharp from 'sharp';
import { rentals } from '../../../lib/rentals.js';
import type { APIRoute } from 'astro';

// Smaller copies for grid cells, without cropping or changing the lightbox originals.
export function getStaticPaths() {
  const variants = [
    ...rentals.flatMap(({ image }) => [260, 800].map(width => ({
      source: `optimized/${image}-1000.webp`, name: `rental-${image}-${width}`, width,
    }))),
    ...['entrance', 'sunset', 'shoreline', 'gulf-blue'].map(name => ({
      source: 'gallery/home/' + name + '.webp', name, width: 360,
    })),
    ...['state-park', 'salinas-park', 'cape-palms', 'loggerhead-trail'].map(name => ({
      source: 'attractions/' + name + '.jpg', name, width: 720,
    })),
  ];
  return variants.map(({ name, source, width }) => ({
    params: { file: name }, props: { source, width },
  }));
}

export const GET: APIRoute = async ({ props }) => {
  const bytes = await sharp('public/images/' + props.source)
    .rotate().resize({ width: props.width, withoutEnlargement: true })
    .webp({ quality: 85 }).toBuffer();
  return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'image/webp' } });
};
