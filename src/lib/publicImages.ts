import sharp from 'sharp';
import { assetUrl } from './routes.js';
import type { rentals } from './rentals.js';

type Rental = (typeof rentals)[number];

// Each preview appears on many detail pages. Read it just once per production build.
const dimensions = new Map<string, Promise<{ width: number; height: number }>>();
export function imageDimensions(path: string) {
  const cached = dimensions.get(path);
  if (cached) return cached;
  const size = sharp('public/' + path).metadata().then(({ width, height }) => {
    if (!width || !height) throw new Error('Missing image dimensions for ' + path);
    return { width, height };
  });
  if (import.meta.env.PROD) dimensions.set(path, size);
  return size;
}

export function rentalPhotos(rental: Rental) {
  const prefix = 'images/optimized/' + rental.image + '-';
  return [
    prefix + '1000.webp',
    ...(rental.photos ?? []).map(({ file }) => prefix + file + '.webp'),
  ];
}

export function coverSources(rental: Rental) {
  const name = rental.image;
  return [
    assetUrl(`images/optimized/${name}-480.webp`) + ' 480w',
    assetUrl(`images/previews/rental-${name}-800.webp`) + ' 800w',
    assetUrl(`images/optimized/${name}-1000.webp`) + ' 1000w',
  ].join(', ');
}
