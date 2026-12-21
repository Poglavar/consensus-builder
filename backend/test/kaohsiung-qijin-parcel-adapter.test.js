// Preserve receipt-bound section/parcel identities through backend and browser factories.
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    adapter: 'arcgis', id: 'TW-KAOHSIUNG-QIJIN-ARC-SAMPLE',
    endpoint: 'https://example.test/FeatureServer/0',
    idPrefix: 'TW-KAOHSIUNG-QIJIN-ARC-SAMPLE/', objectIdField: 'FID',
    idFields: ['sec_id', 'p_num_pa'], idFieldTypes: { sec_id: 'string', p_num_pa: 'string' },
    compositeIdSeparator: '/', outFields: ['FID', 'sec_id', 'p_num_pa'], pageSize: 100
};
const geometry = { type: 'Polygon', coordinates: [[[120.298, 22.575], [120.2981, 22.575],
    [120.2981, 22.5751], [120.298, 22.5751], [120.298, 22.575]]] };
const row = (fid = 1, parcel = '1108-5') => ({ type: 'Feature', geometry,
    properties: { FID: fid, sec_id: 'EA1115', p_num_pa: parcel } });
const response = features => ({ ok: true, status: 200, json: async () => ({
    type: 'FeatureCollection', features, exceededTransferLimit: false
}) });

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    describe(`Qijin native composite IDs through ${name}`, () => {
        it('preserves native strings and complete geometry independently of transport OIDs', async () => {
            const replies = [response([row()]), response([row(99)])];
            const fetchImpl = mock.fn(async () => replies.shift());
            const source = await factory(descriptor, { fetchImpl });
            const bounds = await source.queryBounds([120.2979, 22.5749, 120.2982, 22.5752]);
            const id = `${descriptor.idPrefix}EA1115/1108-5`;
            assert.equal(bounds.features[0].id, id);
            assert.deepEqual(bounds.features[0].geometry, geometry);
            const exact = await source.queryIds([id]);
            assert.equal(exact.features[0].id, id);
            assert.deepEqual(exact.features[0].geometry, geometry);
            assert.deepEqual(exact.absentIds, []);
            const query = new URL(fetchImpl.mock.calls[1].arguments[0]).searchParams;
            assert.equal(query.get('where'), "(sec_id = 'EA1115' AND p_num_pa = '1108-5')");
            assert.equal(query.get('outFields'), 'FID,sec_id,p_num_pa');
            assert.equal(query.get('outSR'), '4326');
        });

        it('preserves leading zeroes and reports verified absence', async () => {
            const fetchImpl = mock.fn(async () => response([]));
            const source = await factory(descriptor, { fetchImpl });
            const id = `${descriptor.idPrefix}EA1115/001108-5`;
            const result = await source.queryIds([id]);
            assert.equal(result.complete, true);
            assert.deepEqual(result.absentIds, [id]);
            assert.equal(new URL(fetchImpl.mock.calls[0].arguments[0]).searchParams.get('where'),
                "(sec_id = 'EA1115' AND p_num_pa = '001108-5')");
        });

        it('rejects unsafe or ambiguous native components before fetching', async () => {
            const fetchImpl = mock.fn();
            const source = await factory(descriptor, { fetchImpl });
            for (const tail of ['EA1115/1108/5', 'EA1115/%31', 'EA1115/', "EA1115/11'08", 'EA1115/11 08']) {
                await assert.rejects(source.queryIds([descriptor.idPrefix + tail]), /ID/i);
            }
            assert.equal(fetchImpl.mock.callCount(), 0);
        });

        it('fails closed on duplicate cadastral keys or unsafe provider values', async () => {
            for (const rows of [[row(1), row(2)], [row(1, '1108/5')]]) {
                const source = await factory(descriptor, { fetchImpl: mock.fn(async () => response(rows)) });
                await assert.rejects(source.queryBounds([120.2979, 22.5749, 120.2982, 22.5752]));
            }
        });
    });
}

it('rejects unsupported separators and separator configuration on scalar identities', () => {
    assert.throws(() => browserParcelFactories.arcgis({ ...descriptor, compositeIdSeparator: '|' }), /descriptor/);
    const { idFields, idFieldTypes, ...scalar } = descriptor;
    assert.throws(() => browserParcelFactories.arcgis({ ...scalar, idField: 'sec_id', idType: 'string' }), /descriptor/);
});
