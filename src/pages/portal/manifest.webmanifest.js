import { assetUrl, routes } from '../../lib/routes.js';

export function GET() {
  return new Response(JSON.stringify({
    id: routes.portal,
    name: 'Barrier Dunes HOA Portal',
    short_name: 'Barrier Dunes',
    start_url: routes.portal,
    scope: routes.portal,
    display: 'standalone',
    theme_color: '#f5f7f5',
    background_color: '#f5f7f5',
    icons: [
      ...[192,512].map(size=>({src:assetUrl('portal-icon-'+size+'.png'),sizes:size+'x'+size,type:'image/png',purpose:'any maskable'})),
      {src: assetUrl('favicon.svg'), sizes: 'any', type: 'image/svg+xml'},
      {src: assetUrl('apple-touch-icon.png'), sizes: '180x180', type: 'image/png'}
    ]
  }), {headers: {'Content-Type': 'application/manifest+json'}});
}
