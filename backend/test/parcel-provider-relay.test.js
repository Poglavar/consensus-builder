import { afterEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { parcelSourceCatalog } from '../parcels/sources.js';
import { createProviderRelayFetch, fetchParcelProviderRelay, validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';
import { createBrowserProviderFetch } from '../parcels/browser-source-runtime.js';
import { officialArchiveFetch } from '../parcels/gml-snapshot-source.js';
import { createParcelProviderRelayRouter } from '../routes/parcel-provider-relay.js';

const dgu = parcelSourceCatalog.sources.find(source => source.id === 'hr-dgu-oss-dkp-cestice');
const originalPublicToken = process.env.OSS_PUBLIC_ACCESS_TOKEN;
const originalToken = process.env.OSS_TOKEN;
async function invokeRelayHandler(router, sourceId, body) {
    const layer = router.stack.find(entry => entry.route);
    const handler = layer.route.stack.at(-1).handle;
    const req = Object.assign(new EventEmitter(), { params: { sourceId }, body });
    const res = Object.assign(new EventEmitter(), { headers: {}, statusCode: 200, headersSent: false, writableEnded: false,
        status(code) { this.statusCode = code; return this; },
        json(value) { this.body = value; this.headersSent = true; this.writableEnded = true; return this; },
        setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
        write(value) { this.chunks ||= []; this.chunks.push(Buffer.from(value)); this.headersSent = true; return true; },
        end() { this.writableEnded = true; this.headersSent = true; },
        destroy() { this.destroyed = true; } });
    await handler(req, res);
    return res;
}
afterEach(() => {
    if (originalPublicToken === undefined) delete process.env.OSS_PUBLIC_ACCESS_TOKEN;
    else process.env.OSS_PUBLIC_ACCESS_TOKEN = originalPublicToken;
    if (originalToken === undefined) delete process.env.OSS_TOKEN;
    else process.env.OSS_TOKEN = originalToken;
});

describe('parcel provider relay validation', () => {
    it('permits the reviewed AkwaGIS anonymous token route only for its registered layer', () => {
        const descriptor = parcelSourceCatalog.sources.find(source => source.id === 'ng-akwaibom-akwagis-surveymap-parcel-drafter');
        const url = 'https://akwagis.akwaibomstate.gov.ng/api/v1/gis/public-token';
        assert.equal(validateParcelProviderRelayRequest(descriptor.id, { url }, { sources: [descriptor] }).target.href, url);
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: url.replace('public-token', 'admin') }, { sources: [descriptor] }));
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url }, { sources: [{ ...descriptor, endpoint: descriptor.endpoint + '/other' }] }));
        const other = parcelSourceCatalog.sources.find(source => source.adapter === 'arcgis' && source.id !== descriptor.id);
        assert.throws(() => validateParcelProviderRelayRequest(other.id, { url }, { sources: [other] }));
    });

    it('injects the configured DGU token server-side and rejects client credentials', () => {
        process.env.OSS_PUBLIC_ACCESS_TOKEN = 'server-secret';
        const validated = validateParcelProviderRelayRequest(dgu.id, { url: `${dgu.endpoint}?service=WFS&token=browser-relay` }, { sources: [dgu] });
        assert.equal(validated.target.searchParams.get('token'), 'server-secret');
        assert.throws(() => validateParcelProviderRelayRequest(dgu.id, { url: `${dgu.endpoint}?token=client-secret` }, { sources: [dgu] }));
        assert.throws(() => validateParcelProviderRelayRequest(dgu.id, { url: 'https://127.0.0.1/private' }, { sources: [dgu] }));
    });

    it('allows only configured Kerala paths, methods, and small form or JSON bodies', () => {
        const descriptor = { id: 'in-kl-test', adapter: 'kerala-entebhoomi', endpoint: 'https://entebhoomi.kerala.gov.in/web/ilms/map', locationCode: '123456' };
        assert.equal(validateParcelProviderRelayRequest(descriptor.id, { url: 'https://entebhoomi.kerala.gov.in/web/taluk/gid?districtId=x' }, { sources: [descriptor] }).target.pathname, '/web/taluk/gid');
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: 'https://entebhoomi.kerala.gov.in/admin' }, { sources: [descriptor] }));
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: 'https://entebhoomi.kerala.gov.in/web/ilms/map/view', method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' }, { sources: [descriptor] }));
    });

    it('allows only native BEV tile and lookup paths and OGC item paths', () => {
        const bev = parcelSourceCatalog.sources.find(source => source.id === 'at-bev-kataster-vector-tiles');
        assert.ok(validateParcelProviderRelayRequest(bev.id, { url: 'https://kataster.bev.gv.at/tiles/kataster/16/100/200.pbf' }, { sources: [bev] }));
        assert.throws(() => validateParcelProviderRelayRequest(bev.id, { url: 'https://kataster.bev.gv.at/tiles/kataster/16/65536/22000.pbf' }, { sources: [bev] }));
        assert.throws(() => validateParcelProviderRelayRequest(bev.id, { url: 'https://kataster.bev.gv.at/admin' }, { sources: [bev] }));
        const ogc = parcelSourceCatalog.sources.find(source => source.adapter === 'ogc-api');
        assert.equal(validateParcelProviderRelayRequest(ogc.id, { url: `${ogc.endpoint}/parcel-42?f=json` }, { sources: [ogc] }).target.pathname, `${new URL(ogc.endpoint).pathname}/parcel-42`);
        assert.throws(() => validateParcelProviderRelayRequest(ogc.id, { url: `${new URL(ogc.endpoint).origin}/admin/parcel-42` }, { sources: [ogc] }));
        const tkgm = parcelSourceCatalog.sources.find(source => source.adapter === 'tkgm-point');
        assert.ok(validateParcelProviderRelayRequest(tkgm.id, { url: `${tkgm.endpoint}/41.123/29.456` }, { sources: [tkgm] }));
        assert.ok(validateParcelProviderRelayRequest(tkgm.id, { url: `${tkgm.endpoint}/1e-7/1e-7` }, { sources: [tkgm] }));
        assert.ok(validateParcelProviderRelayRequest(tkgm.id, { url: `${tkgm.endpoint}/123/456/789` }, { sources: [tkgm] }));
        assert.throws(() => validateParcelProviderRelayRequest(tkgm.id, { url: `${tkgm.endpoint}/admin` }, { sources: [tkgm] }));
        assert.throws(() => validateParcelProviderRelayRequest(tkgm.id, { url: `${tkgm.endpoint}/91/181` }, { sources: [tkgm] }));
        const msda = parcelSourceCatalog.sources.find(source => source.adapter === 'msda-point');
        assert.ok(validateParcelProviderRelayRequest(msda.id, { url: `${msda.endpoint}/search-by-xy`, method: 'POST',
            headers: { 'content-type': 'application/json' }, body: '{}' }, { sources: [msda] }));
        assert.throws(() => validateParcelProviderRelayRequest(msda.id, { url: `${msda.endpoint}/admin` }, { sources: [msda] }));
    });

    it('honors a snapshot source byte cap above the relay default', () => {
        const snapshot = { id: 'test-snapshot', adapter: 'geojson-snapshot', endpoint: 'https://example.test/parcels.zip', maxSnapshotBytes: 80 * 1024 * 1024 };
        const validated = validateParcelProviderRelayRequest(snapshot.id, { url: snapshot.endpoint }, { sources: [snapshot] });
        assert.equal(validated.maxResponseBytes, 80 * 1024 * 1024);
    });

    it('accepts only the DLRS fixed referrer and injects its fixed user agent', async () => {
        const descriptor = parcelSourceCatalog.sources.find(source => source.adapter === 'dlrs-sheet');
        const validated = validateParcelProviderRelayRequest(descriptor.id, { url: descriptor.endpoint, method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', referer: 'https://settlement.gov.bd/' }, body: 'rsnum=1' }, { sources: [descriptor] });
        const providerFetch = mock.fn(async () => new Response('{}'));
        await fetchParcelProviderRelay(validated, { providerFetch });
        assert.ok((providerFetch.mock.calls[0].arguments[1].userAgent).includes('Chrome/150.0.0.0'));
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: descriptor.endpoint, headers: { referer: 'https://evil.example/' } }, { sources: [descriptor] }));
    });

    it('accepts the actual HMLR browser descriptor, archive pin headers, follow mode, and scoped metadata URLs', async () => {
        const descriptor = { ...parcelSourceCatalog.sources.find(source => source.adapter === 'hmlr-browser'),
            manifestUrl: 'https://metadata.example/hmlr/manifest.json' };
        const archiveUrl = `${descriptor.endpoint}/Oxford_City_Council.zip`;
        const browserFetchImpl = mock.fn(async (_url, options) => new Response('zip', { status: 200,
            headers: { 'content-length': '3', etag: '"pin"', 'content-type': 'application/zip' } }));
        const browserFetch = createBrowserProviderFetch(descriptor, { relayBase: 'https://backend.example', fetchImpl: browserFetchImpl });
        const response = await browserFetch(archiveUrl, { redirect: 'follow', headers: { Accept: 'application/zip', 'If-Match': '"pin"' } });
        assert.equal(response.url, archiveUrl);
        const envelope = JSON.parse(browserFetchImpl.mock.calls[0].arguments[1].body);
        const validated = validateParcelProviderRelayRequest(descriptor.id, envelope, { sources: [descriptor] });
        assert.equal(validated.hmlr, true);
        assert.equal(validated.redirect, 'follow');
        assert.equal(validated.maxResponseBytes, 128 * 1024 * 1024);
        assert.ok(validated.headers instanceof Headers);
        const archiveFetch = mock.fn(async () => new Response('zip'));
        await fetchParcelProviderRelay(validated, { archiveFetch });
        assert.equal(archiveFetch.mock.callCount(), 1);
        assert.equal(archiveFetch.mock.calls[0].arguments[0], archiveUrl);
        assert.equal(archiveFetch.mock.calls[0].arguments[1].redirect, 'follow');
        assert.ok(archiveFetch.mock.calls[0].arguments[1].headers instanceof Headers);
        assert.equal(archiveFetch.mock.calls[0].arguments[1].headers.get('if-match'), '"pin"');

        const metadataFetch = mock.fn(async url => {
            if (url === descriptor.manifestUrl) throw new TypeError('force same-origin relay path');
            return new Response('{}', { headers: { 'content-type': 'application/json', 'content-length': '2' } });
        });
        const metadataBrowserFetch = createBrowserProviderFetch(descriptor, { relayBase: 'https://backend.example', fetchImpl: metadataFetch });
        const jsonResponse = await metadataBrowserFetch(descriptor.manifestUrl, { redirect: 'follow', headers: { Accept: 'application/json' } });
        assert.equal(jsonResponse.url, descriptor.manifestUrl);
        const manifestEnvelope = JSON.parse(metadataFetch.mock.calls[1].arguments[1].body);
        const manifest = validateParcelProviderRelayRequest(descriptor.id, manifestEnvelope, { sources: [descriptor] });
        assert.equal(manifest.hmlr, false);
        assert.equal(manifest.maxResponseBytes, 16 * 1024 * 1024);
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: `${descriptor.manifestUrl}?other=1` }, { sources: [descriptor] }));
        assert.ok(validateParcelProviderRelayRequest(descriptor.id, { url: `https://metadata.example/hmlr/${'a'.repeat(64)}/ids/1234.${'b'.repeat(64)}.json` }, { sources: [descriptor] }));
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: 'https://metadata.example/hmlr/unrelated.json' }, { sources: [descriptor] }));
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: `${archiveUrl}?download=1` }, { sources: [descriptor] }));
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: `${descriptor.endpoint}?download=1` }, { sources: [descriptor] }));
    });

    it('allows only canonical scope paths in the descriptor-pinned HMLR release', () => {
        const release = 'a'.repeat(64), hash = 'b'.repeat(64);
        const descriptor = { ...parcelSourceCatalog.sources.find(source => source.adapter === 'hmlr-browser'),
            snapshotId: release, manifestUrl: `https://metadata.example/hmlr/${release}/manifest.json` };
        const scopeRoot = `https://metadata.example/hmlr/${release}/scopes/`;
        const valid = `${scopeRoot}203.${hash}.json`;
        const validated = validateParcelProviderRelayRequest(descriptor.id, { url: valid }, { sources: [descriptor] });
        assert.equal(validated.hmlr, false);
        assert.equal(validated.maxResponseBytes, 16 * 1024 * 1024);
        for (const url of [valid.replace(release, 'c'.repeat(64)), valid.replace('metadata.example', 'other.example'),
            valid.replace('/hmlr/', '/other/'), `${valid}?token=x`, `${valid}#fragment`,
            `${scopeRoot}0203.${hash}.json`, `${scopeRoot}-1.${hash}.json`, `${scopeRoot}1000.${hash}.json`,
            `${scopeRoot}203.${'B'.repeat(64)}.json`, `${scopeRoot}203.${hash.slice(1)}.json`,
            `${scopeRoot}203.not-a-hash.json`, `${scopeRoot}203.${hash}.zip`, `${scopeRoot}nested/203.${hash}.json`]) {
            assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url }, { sources: [descriptor] }), url);
        }
        for (const unpinned of [{ ...descriptor, snapshotId: undefined }, { ...descriptor, snapshotId: 'c'.repeat(64) },
            { ...descriptor, manifestUrl: 'https://metadata.example/hmlr/manifest.json' }]) {
            assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: valid }, { sources: [unpinned] }));
        }
        const limited = { ...descriptor, maxResponseBytes: 1024 };
        assert.equal(validateParcelProviderRelayRequest(descriptor.id, { url: valid }, { sources: [limited] }).maxResponseBytes, 1024);
    });

    it('forwards only pinned HMLR headers to the verified S3 archive hop', async () => {
        const originalFetch = globalThis.fetch, calls = [];
        const bytes = 'zipbytes';
        globalThis.fetch = async (url, options) => {
            calls.push([String(url), options]);
            if (String(url) === 'https://use-land-property-data.service.gov.uk/datasets/inspire/download') return new Response('catalog');
            if (String(url).endsWith('/Oxford_City_Council.zip')) return new Response(null, { status: 302,
                headers: { location: 'https://datapub-prd-s3-bucket.s3.amazonaws.com/archive.zip' } });
            return new Response(bytes, { headers: { etag: '"pin"', 'content-length': String(bytes.length) } });
        };
        try {
            const response = await officialArchiveFetch('https://use-land-property-data.service.gov.uk/datasets/inspire/download/Oxford_City_Council.zip', {
                headers: new Headers({ Accept: 'application/zip', 'If-Match': '"pin"' }), redirect: 'follow' });
            assert.equal(await response.text(), bytes);
            const [, archiveRequest] = calls.at(-1);
            assert.equal(archiveRequest.headers.Accept, 'application/zip');
            assert.equal(archiveRequest.headers['If-Match'], '"pin"');
            assert.equal(calls[1][1].headers['If-Match'], undefined);
            await assert.rejects(officialArchiveFetch('https://use-land-property-data.service.gov.uk/datasets/inspire/download/Oxford_City_Council.zip', {
                headers: { Cookie: 'secret' } }), /Unsupported HMLR archive request header/);
        } finally { globalThis.fetch = originalFetch; }
    });

    it('cancelling a response body after headers destroys the pinned upstream stream', async () => {
        const incoming = new PassThrough(); incoming.statusCode = 200; incoming.headers = { 'content-length': '5' };
        const requestImpl = mock.fn((_options, onResponse) => Object.assign(new EventEmitter(), {
            destroy: mock.fn(() => incoming.destroy()), end: () => setImmediate(() => { onResponse(incoming); incoming.write('chunk'); })
        }));
        const fetch = createProviderRelayFetch({ lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }], requestImpl });
        const response = await fetch(new URL('https://parcels.example/archive.zip'));
        const reader = response.body.getReader();
        assert.equal((await reader.read()).done, false);
        await reader.cancel();
        assert.equal(incoming.destroyed, true);
    });
});

describe('parcel provider relay route', () => {
    it('keeps an ArcGIS browser request alive past the default relay deadline', async t => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        try {
            const descriptor = { id: 'za-kzn-timeout-test', adapter: 'arcgis',
                endpoint: 'https://giswebmaps1.kzncogta.gov.za/server/rest/services/Land_tenure_component_2026/MapServer/0',
                timeoutMs: 45000 };
            const router = createParcelProviderRelayRouter({ sources: [descriptor], relayFetch: async (_request, { signal }) => {
                await new Promise(resolve => setTimeout(resolve, 16000));
                if (signal.aborted) throw new Error('Relay cut off the ArcGIS request early.');
                return new Response('live-parcels');
            } });
            const pending = invokeRelayHandler(router, descriptor.id, { url: descriptor.endpoint + '/query?f=geojson' });
            // Let the route acquire its slot and start the provider timer first.
            await Promise.resolve();
            t.mock.timers.tick(16000);
            const response = await pending;
            assert.equal(response.statusCode, 200);
            assert.equal(Buffer.concat(response.chunks || []).toString(), 'live-parcels');
        } finally { t.mock.timers.reset(); }
    });

    it('bounds ArcGIS relay deadlines to the same validated range as the adapter', () => {
        const descriptor = { id: 'arcgis-timeout-test', adapter: 'arcgis', endpoint: 'https://example.test/MapServer/0' };
        const timeout = value => validateParcelProviderRelayRequest(descriptor.id, { url: descriptor.endpoint },
            { sources: [{ ...descriptor, ...(value === undefined ? {} : { timeoutMs: value }) }] }).timeoutMs;
        assert.equal(timeout(45000), 45000);
        assert.equal(timeout(1000), 1000);
        for (const value of [undefined, 0, -1, 999, 45001, 15000.5, '45000', Infinity]) assert.equal(timeout(value), 15000);
    });

    it('streams bounded provider responses and sends no-store headers', async () => {
        process.env.OSS_PUBLIC_ACCESS_TOKEN = 'server-secret';
        const relayFetch = mock.fn(async () => new Response('parcel-data', { status: 200, headers: { 'content-type': 'text/plain',
            'set-cookie': 'private=1', 'x-parcel-upstream-cookies': '["session=private"]' } }));
        const router = createParcelProviderRelayRouter({ sources: [dgu], relayFetch });
        const response = await invokeRelayHandler(router, dgu.id, { url: `${dgu.endpoint}?service=WFS&token=browser-relay` });
        assert.equal(response.statusCode, 200);
        assert.equal(Buffer.concat(response.chunks).toString(), 'parcel-data');
        assert.equal(response.headers['cache-control'], 'no-store');
        assert.equal(response.headers['set-cookie'], undefined);
        assert.equal(response.headers['x-parcel-upstream-cookies'], '["session=private"]');
        assert.ok((response.headers['access-control-expose-headers']).includes('X-Parcel-Upstream-Cookies'));
        assert.deepEqual(JSON.parse(new Headers(response.headers).get('x-parcel-upstream-cookies')), ['session=private']);
        assert.equal(relayFetch.mock.callCount(), 1);
    });

    it('preserves and verifies HMLR archive length metadata', async () => {
        const descriptor = { id: 'gb-hmlr-browser-v1', adapter: 'gml-snapshot', endpoint: 'https://use-land-property-data.service.gov.uk/datasets/inspire/download' };
        const router = createParcelProviderRelayRouter({ sources: [descriptor], relayFetch: async () => new Response('zipbytes', { status: 200,
            headers: { 'content-type': 'application/zip', 'content-length': '8', etag: '"stable"' } }) });
        const response = await invokeRelayHandler(router, descriptor.id, { url: descriptor.endpoint });
        assert.equal(response.statusCode, 200);
        assert.equal(response.headers['content-length'], '8');
        assert.ok((response.headers['access-control-expose-headers']).includes('Content-Length'));
        assert.equal(Buffer.concat(response.chunks).toString(), 'zipbytes');
    });

    it('preserves unencoded pinned shapefile ZIP lengths above the default relay cap', async () => {
        const descriptor = { id: 'test-shapefile', adapter: 'shapefile-snapshot', endpoint: 'https://files.example/parcels.zip',
            snapshotFormat: 'shapefile-zip', maxSnapshotBytes: 80 * 1024 * 1024 };
        const router = createParcelProviderRelayRouter({ sources: [descriptor], relayFetch: async () => new Response('zipbytes', { status: 200,
            headers: { 'content-type': 'application/zip', 'content-length': '8', etag: '"stable"' } }) });
        const response = await invokeRelayHandler(router, descriptor.id, { url: descriptor.endpoint });
        assert.equal(response.statusCode, 200);
        assert.equal(response.headers['content-length'], '8');
        assert.equal(Buffer.concat(response.chunks).toString(), 'zipbytes');
    });

    it('rejects an over-limit declared snapshot length and cancels the upstream body', async () => {
        const descriptor = { id: 'test-shapefile-small-cap', adapter: 'shapefile-snapshot', endpoint: 'https://files.example/parcels.zip',
            snapshotFormat: 'shapefile-zip', maxSnapshotBytes: 8 };
        let cancelled = false;
        const router = createParcelProviderRelayRouter({ sources: [descriptor], relayFetch: async () => new Response(new ReadableStream({
            cancel() { cancelled = true; }
        }), { status: 200, headers: { 'content-length': '9' } }) });
        const response = await invokeRelayHandler(router, descriptor.id, { url: descriptor.endpoint });
        assert.equal(response.statusCode, 502);
        assert.equal(cancelled, true);
    });

    it('forwards a Location only for explicit manual redirects that pass the source allowlist', async () => {
        const descriptor = { id: 'in-kl-test', adapter: 'kerala-entebhoomi', endpoint: 'https://entebhoomi.kerala.gov.in/web/ilms/map', locationCode: '123456' };
        const redirectResponse = () => new Response(null, { status: 302, headers: { location: 'https://entebhoomi.kerala.gov.in/web/ilms/map/view' } });
        const router = createParcelProviderRelayRouter({ sources: [descriptor], relayFetch: request => fetchParcelProviderRelay(request, {
            providerFetch: async () => redirectResponse()
        }) });
        const manual = await invokeRelayHandler(router, descriptor.id, { url: descriptor.endpoint, redirect: 'manual' });
        assert.equal(manual.statusCode, 200);
        assert.equal(manual.headers.location, undefined);
        assert.equal(manual.headers['x-parcel-upstream-status'], '302');
        assert.equal(manual.headers['x-parcel-upstream-location'], 'https://entebhoomi.kerala.gov.in/web/ilms/map/view');
        const noFollow = await invokeRelayHandler(createParcelProviderRelayRouter({ sources: [descriptor], relayFetch: request => fetchParcelProviderRelay(request, {
            providerFetch: async () => redirectResponse()
        }) }), descriptor.id, { url: descriptor.endpoint });
        assert.equal(noFollow.statusCode, 302);
        assert.equal(noFollow.headers.location, undefined);
        const errorRouter = createParcelProviderRelayRouter({ sources: [descriptor], relayFetch: request => fetchParcelProviderRelay(request, {
            providerFetch: async () => redirectResponse()
        }) });
        const errorMode = await invokeRelayHandler(errorRouter, descriptor.id, { url: descriptor.endpoint, redirect: 'error' });
        assert.equal(errorMode.statusCode, 502);
        const unsafeRouter = createParcelProviderRelayRouter({ sources: [descriptor], relayFetch: request => fetchParcelProviderRelay(request, {
            providerFetch: async () => new Response(null, { status: 302, headers: { location: 'https://entebhoomi.kerala.gov.in/admin' } })
        }) });
        const unsafe = await invokeRelayHandler(unsafeRouter, descriptor.id, { url: descriptor.endpoint, redirect: 'manual' });
        assert.equal(unsafe.statusCode, 403);
        assert.equal(unsafe.headers.location, undefined);
    });

    it('follows regular provider redirects only after validating each destination against the source', async () => {
        const descriptor = { id: 'in-kl-test', adapter: 'kerala-entebhoomi', endpoint: 'https://entebhoomi.kerala.gov.in/web/ilms/map', locationCode: '123456' };
        const seen = [];
        const validated = validateParcelProviderRelayRequest(descriptor.id, { url: descriptor.endpoint, redirect: 'follow' }, { sources: [descriptor] });
        const response = await fetchParcelProviderRelay(validated, { providerFetch: async target => {
            seen.push(target.href);
            return seen.length === 1 ? new Response(null, { status: 302, headers: { location: '/web/taluk/gid?districtId=12' } })
                : new Response('ok', { status: 200 });
        } });
        assert.deepEqual(seen, [descriptor.endpoint, 'https://entebhoomi.kerala.gov.in/web/taluk/gid?districtId=12']);
        assert.equal(await response.text(), 'ok');
        const unsafe = validateParcelProviderRelayRequest(descriptor.id, { url: descriptor.endpoint, redirect: 'follow' }, { sources: [descriptor] });
        await assert.rejects(fetchParcelProviderRelay(unsafe, { providerFetch: async () => new Response(null, { status: 302,
            headers: { location: 'https://127.0.0.1/admin' } }) }), { status: 403 });
    });

    it('limits active fetches and rejects excess work with a retry hint', async () => {
        process.env.OSS_PUBLIC_ACCESS_TOKEN = 'server-secret';
        let finishFirst;
        const relayFetch = mock.fn(() => new Promise(resolve => { finishFirst = resolve; }));
        const router = createParcelProviderRelayRouter({ sources: [dgu], relayFetch, maxConcurrent: 1, maxQueued: 0, queueTimeoutMs: 100 });
        const first = invokeRelayHandler(router, dgu.id, { url: `${dgu.endpoint}?service=WFS&token=browser-relay` });
        await Promise.resolve(); await Promise.resolve();
        const second = await invokeRelayHandler(router, dgu.id, { url: `${dgu.endpoint}?service=WFS&token=browser-relay` });
        assert.equal(second.statusCode, 503);
        assert.equal(second.headers['retry-after'], '5');
        finishFirst(new Response('ok', { status: 200 }));
        assert.equal((await first).statusCode, 200);
    });

    it('rejects invalid sources before calling the transport', async () => {
        const relayFetch = mock.fn();
        const router = createParcelProviderRelayRouter({ sources: [dgu], relayFetch });
        const response = await invokeRelayHandler(router, 'not-a-source', { url: 'https://example.org/' });
        assert.equal(response.statusCode, 404);
        assert.equal(relayFetch.mock.callCount(), 0);
    });
});
