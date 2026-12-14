import { Page } from '@playwright/test';
import { sampleParcels } from './parcel-data';
import { sampleProposalsList } from './proposal-data';
import { ensurePageIndex } from './shared-server';
import { mockOvertureTiles } from './overture-tiles';

export const isApiDataRequest = (pageUrl: string, resourceType: string, endpoint: string): boolean => {
  if (resourceType !== 'fetch' && resourceType !== 'xhr') {
    return false;
  }

  const pathname = new URL(pageUrl).pathname;
  if (pathname.startsWith('/js/') || pathname.startsWith('/css/') || pathname.startsWith('/i18n/')) {
    return false;
  }

  return pathname === `/${endpoint}`
    || pathname.endsWith(`/${endpoint}`)
    || pathname.includes(`/${endpoint}/`);
};

const sampleAreaMonitorDetail = {
  monitor: {
    id: 1,
    name: 'Zapadni Jarunski Most',
    cityId: 'zagreb',
    eojnUrl: 'https://example.com/eojn/jarun',
    skyscraperCityUrl: 'https://example.com/forum/jarun',
    createdAt: '2026-03-27T00:10:40.993Z',
    updatedAt: '2026-03-27T00:10:40.993Z',
  },
  parcels: [
    { parcelId: 'HR-339318-7396', ownershipType: 'government' },
    { parcelId: 'HR-339318-7398', ownershipType: null },
    { parcelId: 'HR-339318-7400', ownershipType: 'private individual' },
  ],
  summary: {
    total: 3,
    governmentOwned: 1,
    remaining: 2,
  },
  acquisition: {
    area: { totalM2: 6000, cityOwnedM2: 2000 },
    cost: {
      currency: 'EUR', totalEur: 1234567, landEur: 234567, buildingsEur: 1000000, parcelsToBuy: 2, buildingsValued: 1, buildingsBorrowedPrice: 1,
      buildingsAtLandValue: 0, parcelsWithoutPrice: 0, parcelsOwnershipUnknown: 0,
      landPriceYears: [2026, 2026], apartmentPriceYears: [2025, 2025],
    },
  },
};

const sampleAreaMonitorsList = {
  monitors: [
    {
      id: 1,
      name: 'Zapadni Jarunski Most',
      parcelCount: 3,
      createdAt: '2026-03-27T00:10:40.993Z',
      updatedAt: '2026-03-27T00:10:40.993Z',
    },
    {
      id: 2,
      name: 'Vukovarska Corridor',
      parcelCount: 5,
      createdAt: '2026-03-28T08:15:00.000Z',
      updatedAt: '2026-03-28T09:45:00.000Z',
    },
  ],
};

// One stalled raster tile can hold window.load open after the app has booted.
// Specs with their own tile scenario can override this default with a later page.route.
const basemapPages = new WeakSet<Page>();
export async function stubBasemapTiles(page: Page): Promise<void> {
  if (basemapPages.has(page)) return;
  await page.route(/^https:\/\/(?:[abc]\.)?tile\.openstreetmap\.org\//, route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#eee"/></svg>',
  }));
  basemapPages.add(page);
}

/**
 * Install mock route handlers for all backend API endpoints.
 * Call this before navigating to the page.
 */
export async function mockAllApiRoutes(page: Page): Promise<void> {
  await stubBasemapTiles(page);
  await mockHealthRoute(page);
  await mockAreaMonitorsRoute(page);
  await mockParcelsRoute(page);
  // New York, the fixture's default city, reads its own parcel register: answer it with no parcels, so no
  // test depends on whatever listens on the API port (an unanswered request opened the parcel recovery dialog).
  await page.route('**/parcel-nyc?**', route => {
    if (!isApiDataRequest(route.request().url(), route.request().resourceType(), 'parcel-nyc')) return route.continue();
    return route.fulfill({ json: { type: 'FeatureCollection', features: [] } });
  });
  await mockProposalsRoute(page);
  // POST /pins and the design and agreement index, in memory per page (shared-server.ts).
  await ensurePageIndex(page);
  await mockPlanningRoutes(page);
  await mockBuildingsRoute(page);
  await mockPlannedRoadsRoute(page);
  await mockStreetsRoute(page);
  await page.route('**/road-parcels**', route => {
    if (!isApiDataRequest(route.request().url(), route.request().resourceType(), 'road-parcels')) return route.continue();
    return route.fulfill({ json: { ids: [], truncated: false } });
  });
  await mockBlockRoadsRoute(page);
  // Our server's OpenStreetMap parks and squares (present-state.js asks it before public Overpass).
  await page.route('**/osm-public-spaces**', route => {
    if (!isApiDataRequest(route.request().url(), route.request().resourceType(), 'osm-public-spaces')) return route.continue();
    return route.fulfill({ json: { type: 'FeatureCollection', features: [], source: 'overpass' } });
  });
  // Public Overpass, which the browser asks for parks and squares (present-state.js) and for the
  // model view's streets when our server cannot answer: no OpenStreetMap features, never the network.
  await page.route(/^https:\/\/(overpass-api\.de|overpass\.kumi\.systems|overpass\.private\.coffee)\/api\/interpreter/, route =>
    route.fulfill({ json: { version: 0.6, elements: [] } }));
  // Last, so it answers before '**/buildings**' (newest route first): the archive URL ends in
  // buildings.pmtiles. Cities on Overture's tiles read an empty archive instead of the real CDN.
  await mockOvertureTiles(page);
}

// Detect block and the urban-blocks layer read OSM enclosures from GET /blocks/roads?bbox=
// (frontend/js/parcels/block-detection.js). By default one complete road ring runs just inside the
// requested bbox, so every fixture parcel near the seed lies in one enclosure. Specs that need
// particular blocks register their own route afterwards, which Playwright consults first.
export async function mockBlockRoadsRoute(page: Page): Promise<void> {
  await page.route('**/blocks/roads?**', route => {
    const bbox = new URL(route.request().url()).searchParams.get('bbox')?.split(',').map(Number) ?? [];
    if (bbox.length !== 4 || !bbox.every(Number.isFinite)) return route.fulfill({ status: 400, json: { error: 'bbox required' } });
    const inset = 0.0001;
    const [w, s, e, n] = [bbox[0] + inset, bbox[1] + inset, bbox[2] - inset, bbox[3] - inset];
    return route.fulfill({ json: { type: 'FeatureCollection', complete: true, features: [{ type: 'Feature',
      properties: { highway: 'residential' },
      geometry: { type: 'LineString', coordinates: [[w, s], [e, s], [e, n], [w, n], [w, s]] } }] } });
  });
}

export async function mockHealthRoute(page: Page): Promise<void> {
  await page.route('**/health', (route) => {
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'ok' }),
    });
  });
}

export async function mockAreaMonitorsRoute(page: Page): Promise<void> {
  await page.route('**/area-monitors**', (route) => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());

    if (!isApiDataRequest(request.url(), request.resourceType(), 'area-monitors')) {
      route.continue();
      return;
    }

    if (method === 'GET' && /\/area-monitors\/\d+\/?$/.test(url.pathname)) {
      const id = Number(url.pathname.match(/area-monitors\/(\d+)/)?.[1]);
      const detail = id === 1 ? sampleAreaMonitorDetail : id === 2 ? {
        ...sampleAreaMonitorDetail,
        monitor: { ...sampleAreaMonitorDetail.monitor, id: 2, name: 'Vukovarska Corridor' },
      } : null;
      if (!detail) {
        route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'Area monitor not found' }) });
        return;
      }
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(detail),
      });
      return;
    }

    // The detail loader paints this independent GeoJSON read after the metadata request.
    if (method === 'GET' && /\/area-monitors\/\d+\/overlay\/?$/.test(url.pathname)) {
      route.fulfill({
        status: 200,
        contentType: 'application/geo+json',
        body: JSON.stringify({ type: 'FeatureCollection', features: [] }),
      });
      return;
    }

    if (method === 'GET' && /\/area-monitors$/.test(url.pathname)) {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sampleAreaMonitorsList),
      });
      return;
    }

    if (method === 'HEAD' && /\/area-monitors\/\d+\/?$/.test(url.pathname)) {
      route.fulfill({ status: url.pathname.match(/area-monitors\/(\d+)/)?.[1] === '1' || url.pathname.match(/area-monitors\/(\d+)/)?.[1] === '2' ? 200 : 404, body: '' });
      return;
    }

    route.continue();
  });
}

export async function mockParcelsRoute(page: Page): Promise<void> {
  await page.route('**/parcels**', (route) => {
    const request = route.request();
    if (!isApiDataRequest(request.url(), request.resourceType(), 'parcels')) {
      route.continue();
      return;
    }

    // Return parcel data for any parcel request
    if (request.method() === 'GET' || (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/parcels/under'))) {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sampleParcels),
      });
    } else {
      route.continue();
    }
  });
}

// The chain readers' GET /proposals… routes are what is left of the proposal API (M2 removed its
// write routes); any other method is a removed route and is refused here, never sent on.
export async function mockProposalsRoute(page: Page): Promise<void> {
  await page.route('**/proposals**', (route) => {
    const request = route.request();
    if (!isApiDataRequest(request.url(), request.resourceType(), 'proposals')) {
      route.continue();
      return;
    }

    if (request.method() === 'GET') {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sampleProposalsList),
      });
    } else {
      route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: `The e2e API has no ${request.method()} ${new URL(request.url()).pathname}: the proposal write routes were removed.`, code: 'not-mocked' }),
      });
    }
  });
}

// NYC/other deterministic API fixtures do not include a planning feed. Keep the shared
// Built/Permitted/Proposed view explicit: an empty provider catalogue and unavailable parcel
// evidence use the same response shapes/statuses as backend/routes/planning.js.
export async function mockPlanningRoutes(page: Page): Promise<void> {
  await page.route('**/planning/sources**', route => {
    const request = route.request();
    if (!isApiDataRequest(request.url(), request.resourceType(), 'planning/sources') || request.method() !== 'GET') {
      return route.continue();
    }
    const city = new URL(request.url()).searchParams.get('city');
    return route.fulfill({ status: 200, headers: { 'Cache-Control': 'no-store' }, json: { city, sources: [] } });
  });
  await page.route('**/planning/parcel**', route => {
    const request = route.request();
    if (!isApiDataRequest(request.url(), request.resourceType(), 'planning/parcel') || request.method() !== 'GET') {
      return route.continue();
    }
    return route.fulfill({ status: 503, headers: { 'Cache-Control': 'no-store' }, json: { error: 'Planning source is unavailable.' } });
  });
}

// Covers both surveys: ?source=gdi (the working set, object_id) and ?source=dgu (the cadastre
// reference layer). `truncated: false` says the bbox is fully covered.
export async function mockBuildingsRoute(page: Page): Promise<void> {
  await page.route('**/buildings**', (route) => {
    const request = route.request();
    if (!isApiDataRequest(request.url(), request.resourceType(), 'buildings')) {
      route.continue();
      return;
    }

    const source = new URL(request.url()).searchParams.get('source') || 'gdi';
    // A building cell (building-cells.js): empty and complete, so a scene with no fixture is ready.
    if (new URL(request.url()).pathname.endsWith('/buildings/cell')) {
      const body = request.postDataJSON() || {};
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        supported: true, kind: body.kind, bbox: body.bbox, source: body.source || null, items: [], complete: true,
      }) });
      return;
    }
    if (new URL(request.url()).pathname.endsWith('/buildings/under')) {
      const regions = request.postDataJSON()?.regions || [];
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        supported: true, source, truncated: false,
        regions: Object.fromEntries(regions.map((region: any) => [region.key, []])),
      }) });
      return;
    }

    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ type: 'FeatureCollection', features: [], source, truncated: false }),
    });
  });
}

export async function mockPlannedRoadsRoute(page: Page): Promise<void> {
  await page.route('**/planned-road**', (route) => {
    const request = route.request();
    if (!isApiDataRequest(request.url(), request.resourceType(), 'planned-road')) {
      route.continue();
      return;
    }

    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ type: 'FeatureCollection', features: [] }),
    });
  });
}

export async function mockStreetsRoute(page: Page): Promise<void> {
  await page.route('**/streets**', (route) => {
    const request = route.request();
    if (!isApiDataRequest(request.url(), request.resourceType(), 'streets')) {
      route.continue();
      return;
    }

    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ type: 'FeatureCollection', features: [] }),
    });
  });
}
