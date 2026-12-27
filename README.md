# Barrier Dunes

Modern, beachy, simple, and classy website for the Barrier Dunes community at Cape San Blas.

## Tech Stack
- **Astro**
- **Tailwind CSS**
- **Lucide Astro** (Icons)

## Branding
- **Serif Font:** Playfair Display
- **Sans-Serif Font:** Montserrat
- **Colors:**
  - Sky Blue: `#D8EBF5`
  - Seafoam: `#9AD9D9`
  - Sandy Beige: `#D6C7A1`
  - Slate Gray: `#455A64`

## Project Structure
- `src/layouts/Layout.astro` - Global layout and Google Fonts
- `src/components/Navigation.astro` - Header and desktop/mobile nav
- `src/components/Footer.astro` - Footer with contact info and links
- `src/pages/index.astro` - Home page with hero and highlights
- `src/pages/rules-and-regulations.astro` - Detailed community guidelines
- `src/pages/local-attractions.astro` - Explore Gulf County
- `src/pages/local-resources.astro` - Safety and directories
- `src/pages/guest-guide.astro` - Printable arrival and stay information
- `src/pages/barrier-dunes-resources.astro` - Lost and found, renter info and clubhouse rental

## Getting Started
```bash
npm install
npm run dev
```

## Building
```bash
npm run build
```

## Rental directory

Edit `src/lib/rentals.js` to update the cards, comparison, detail pages, map and sitemap together. Keep existing IDs and slugs stable for bookmarked URLs. Place the two 4:3 WebP sizes in `public/images/optimized/` using the existing naming pattern. Use the same coordinates for rentals that should share a marker. Guests save a shortlist locally in their browser. The external owner or manager handles dates, rates and reservations.

Run `npm run build && node --test` for the root build. Repeat with `GITHUB_ACTIONS=true npm run build && node --test` for GitHub Pages. The generated-page checks use the most recent build.

### Optional aggregate counts

By default the directory sends no counts to Supabase. To opt in, run `supabase/optional/rental_counts.sql` in the Supabase SQL Editor and rebuild with `PUBLIC_RENTAL_COUNTS=true`, `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY` in the build environment. Use only a public key. The GitHub Pages workflow currently passes only the last two variables. Keep the SQL slug list in sync with new rentals. Remove the flag and rebuild to stop counting.

The browser skips counts when Do Not Track or Global Privacy Control is set. A card impression requires at least 25% visibility and fires once per page load. Other events count detail page loads, rental map shortcuts and outgoing availability clicks. The table stores only the Eastern calendar day, slug, action and total. Like other public endpoints, the counter can receive automated or repeated requests. Treat totals as estimates. They cannot establish bookings or unique visitors.

For monthly totals, use the SQL Editor with an administrative account.

```sql
select date_trunc('month', day)::date as month, slug,
  sum(hits) filter (where action = 'impression') as impressions,
  sum(hits) filter (where action = 'details') as detail_views,
  sum(hits) filter (where action = 'map') as map_shortcuts,
  sum(hits) filter (where action = 'availability') as booking_clicks
from public.rental_counts
group by 1, 2 order by 1 desc, 2;
```
