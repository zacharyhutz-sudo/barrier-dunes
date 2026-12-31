import { pages, publicOrigin } from './seo';
import { rentals } from './rentals.js';
import { rentalPhotos } from './publicImages';

type Rental = (typeof rentals)[number];
const home = publicOrigin + '/';
const directory = publicOrigin + pages.rentals.path;
const website = { '@id': home + '#website' };
const publisher = { '@id': home + '#association' };

function accommodation(r: Rental) {
  return {
    '@type': 'Accommodation',
    '@id': directory + r.slug + '/#accommodation',
    url: directory + r.slug + '/',
    name: r.name,
    description: r.intro,
    image: rentalPhotos(r).map(path => home + path),
    numberOfBedrooms: r.bedrooms,
    petsAllowed: r.pets,
    address: {
      '@type': 'PostalAddress',
      streetAddress: r.address,
      addressLocality: 'Cape San Blas',
      addressRegion: 'FL',
      addressCountry: 'US',
    },
  };
}

export function structuredData(
  seo: { title: string; description: string; path: string },
  image: string, rental?: Rental,
) {
  const url = publicOrigin + seo.path;
  const crumbs = [
    ['Barrier Dunes', home],
    ...(rental ? [['Vacation rentals', directory]] : []),
    [rental?.name ?? seo.title, url],
  ];
  const breadcrumb = url === home ? undefined : {
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map(([name, item], index) => ({
      '@type': 'ListItem', position: index + 1, name, item,
    })),
  };
  // Listings are shuffled on screen. The directory has no ranking.
  const mainEntity = rental ? accommodation(rental) : url === directory ? {
    '@type': 'ItemList',
    itemListOrder: 'https://schema.org/ItemListUnordered',
    numberOfItems: rentals.length,
    itemListElement: rentals.map(r => ({
      '@type': 'Accommodation', '@id': directory + r.slug + '/#accommodation',
      name: r.name, url: directory + r.slug + '/',
    })),
  } : undefined;
  const graph = [
    { '@type': 'WebSite', ...website, url: home, name: 'Barrier Dunes', publisher },
    {
      '@type': 'Organization', ...publisher, name: 'Barrier Dunes Community Association',
      url: home, logo: home + 'gulf-breeze.svg',
    },
    {
      '@type': url === directory ? 'CollectionPage' : 'WebPage',
      '@id': url + '#webpage', url, name: seo.title, description: seo.description,
      inLanguage: 'en-US', isPartOf: website, publisher, image, breadcrumb, mainEntity,
    },
  ];
  // Escape markup in listing text before inserting JSON into an HTML script element.
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replaceAll('<', '\\u003c');
}
