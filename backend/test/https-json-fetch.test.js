// Verifies source-scoped certificate trust, request failures and bounded JSON streaming.
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { rootCertificates } from 'node:tls';
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { createHttpsJsonFetch } from '../parcels/https-json-fetch.js';

// The city verifier uses node:test; the backend suite uses Vitest. Share assertions
// and fixtures while registering each test with the runner that actually launched it.
const { describe, it } = await import(process.env.NODE_TEST_CONTEXT ? 'node:test' : 'vitest');

const extraCa = readFileSync(new URL('../parcels/certificates/geotrust-ev-rsa-ca-g2.pem', import.meta.url), 'utf8');

function readableResponse(chunks, statusCode = 200) {
    const response = Readable.from(chunks.map(chunk => Buffer.from(chunk)));
    response.statusCode = statusCode;
    return response;
}

function respondingGet(response, onCall = () => {}) {
    return mock.fn((url, options, callback) => {
        onCall(url, options);
        const request = new EventEmitter();
        queueMicrotask(() => callback(response));
        return request;
    });
}

describe('createHttpsJsonFetch', () => {
    it('adds the source certificate to normal roots, forwards request options, and parses streamed JSON', async () => {
        const response = readableResponse(['{"type":"Feature', 'Collection","features":[]}']);
        let requestOptions;
        let requestUrl;
        const getImpl = respondingGet(response, (url, options) => {
            requestUrl = url;
            requestOptions = options;
        });
        const fetchJson = createHttpsJsonFetch(extraCa, { getImpl });
        const controller = new AbortController();

        const result = await fetchJson('https://sig.car.gov.co/arcgis/query?f=geojson', {
            headers: { Accept: 'application/geo+json' }, signal: controller.signal
        });

        assert.equal(requestUrl, 'https://sig.car.gov.co/arcgis/query?f=geojson');
        assert.deepEqual(requestOptions.headers, { Accept: 'application/geo+json' });
        assert.equal(requestOptions.signal, controller.signal);
        assert.equal(requestOptions.agent.options.rejectUnauthorized, true);
        assert.equal(requestOptions.agent.options.keepAlive, true);
        assert.equal(requestOptions.agent.options.maxSockets, 6);
        assert.deepEqual(requestOptions.agent.options.ca, [...rootCertificates, extraCa]);
        assert.equal(result.ok, true);
        assert.equal(result.status, 200);
        assert.deepEqual(await result.json(), { type: 'FeatureCollection', features: [] });
        requestOptions.agent.destroy();
    });

    it('propagates request errors', async () => {
        const failure = new Error('socket failed');
        let request;
        const getImpl = mock.fn(() => {
            request = new EventEmitter();
            queueMicrotask(() => request.emit('error', failure));
            return request;
        });
        const fetchJson = createHttpsJsonFetch(extraCa, { getImpl });

        await assert.rejects(fetchJson('https://sig.car.gov.co/arcgis/query'), error => error === failure);
        getImpl.mock.calls[0].arguments[1].agent.destroy();
    });

    it('sends long ArcGIS queries as POST bodies and exposes provider retry headers', async () => {
        const response = readableResponse(['{"features":[]}']);
        response.headers = { 'retry-after': '60' };
        let request;
        const requestImpl = respondingGet(response);
        requestImpl.mock.mockImplementation((url, options, callback) => {
            request = new EventEmitter();
            request.end = mock.fn(() => queueMicrotask(() => callback(response)));
            return request;
        });
        const getImpl = mock.fn();
        const fetchJson = createHttpsJsonFetch(extraCa, { getImpl, requestImpl });
        const body = 'where=' + 'x'.repeat(2000);
        const result = await fetchJson('https://gis.cmpdd.org/arcgis/query', {
            method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
        });
        assert.equal(getImpl.mock.callCount(), 0);
        assert.equal(requestImpl.mock.calls[0].arguments[1].method, 'POST');
        assert.deepEqual(request.end.mock.calls[0].arguments, [body]);
        assert.equal(result.headers.get('retry-after'), '60');
        assert.deepEqual(await result.json(), { features: [] });
        requestImpl.mock.calls[0].arguments[1].agent.destroy();
    });

    it('rejects a streamed response that exceeds the byte limit', async () => {
        const response = readableResponse(['123', '456']);
        const fetchJson = createHttpsJsonFetch(extraCa, {
            getImpl: respondingGet(response), maxBytes: 5
        });
        const result = await fetchJson('https://sig.car.gov.co/arcgis/query');

        await assert.rejects(result.json(), /Parcel provider response exceeds the byte limit\./);
    });

    it('drains non-success responses and reports their status', async () => {
        const response = readableResponse(['error body'], 503);
        const resume = mock.method(response, 'resume');
        const fetchJson = createHttpsJsonFetch(extraCa, { getImpl: respondingGet(response) });

        const result = await fetchJson('https://sig.car.gov.co/arcgis/query');

        assert.equal(result.ok, false);
        assert.equal(result.status, 503);
        assert.equal(resume.mock.callCount(), 1);
        resume.mock.restore();
    });

    it('exposes the same bounded bytes through a standard response body', async () => {
        const response = readableResponse(['{"features":', '[]}']);
        const fetchJson = createHttpsJsonFetch(extraCa, { getImpl: respondingGet(response) });
        const result = await fetchJson('https://map.gov4c.kz/geoserver/wfs');
        const reader = result.body.getReader();
        const chunks = [];
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(Buffer.from(value));
        }
        assert.equal(Buffer.concat(chunks).toString('utf8'), '{"features":[]}');
        assert.equal(result.bodyUsed, true);
    });

    it('enforces the shared byte limit when an adapter consumes the body directly', async () => {
        const response = readableResponse(['123', '456']);
        const fetchJson = createHttpsJsonFetch(extraCa, { getImpl: respondingGet(response), maxBytes: 5 });
        const result = await fetchJson('https://map.gov4c.kz/geoserver/wfs');
        const reader = result.body.getReader();
        await assert.rejects((async () => {
            while (!(await reader.read()).done) { /* Drain until the transport rejects. */ }
        })(), /Parcel provider response exceeds the byte limit\./);
        assert.equal(response.destroyed, true);
    });
});
