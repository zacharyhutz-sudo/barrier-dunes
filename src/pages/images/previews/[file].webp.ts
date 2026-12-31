import sharp from 'sharp';
import type { APIRoute } from 'astro';

// Smaller copies for grid cells, without cropping or changing the lightbox originals.
export function getStaticPaths() {
  const variants = [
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
