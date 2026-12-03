import { createMapPreviewService } from '../thumbnails/map-preview.js';
import { UPLOAD_ROOT } from '../utils/image-store.js';
import { publicFileUrl } from '../utils/public-base-url.js';
import { createUploadRateLimiter, uploadDiskHasHeadroom } from '../utils/upload-guards.js';

// Previews are stored under the uploads root. Below its free-disk floor a preview is still served,
// rendered for the request and not stored (thumbnails/map-preview.js prepare `store: false`).
export function setupMapPreviewsRoute(app, { pool, mapPreviewService, previewRateLimiter, hasDiskHeadroom } = {}) {
    const service = mapPreviewService || createMapPreviewService({ pool });
    const limiter = previewRateLimiter || createUploadRateLimiter();
    const canStore = hasDiskHeadroom || (() => uploadDiskHasHeadroom(UPLOAD_ROOT));
    // The lazy image route of a preview set, for a preview not stored.
    const lazyUrl = cids => publicFileUrl(`/map-previews/${cids.join(',')}/image.png`);
    const noStore = (_req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    };
    const fail = (res, error) => {
        const status = error.status || 503;
        res.set('Cache-Control', 'no-store');
        if (status === 503) res.set('Retry-After', '15');
        if (!error.status) console.error('[map-preview] Rendering failed:', error.message);
        return res.status(status).json({ error: error.status ? error.message : 'The map preview could not be rendered. Please retry.' });
    };
    app.post('/map-previews', noStore, limiter, async (req, res) => {
        try {
            const record = await service.prepare(req.body?.cids, { store: canStore() });
            const imageUrl = record.buffer ? lazyUrl(record.cids) : publicFileUrl(record.imagePath);
            return res.json({ imageUrl, width: record.width, height: record.height });
        } catch (error) { return fail(res, error); }
    });
    // This lazy path repairs a missing asset even if no browser warmed it, or the API restarted
    // during preparation. Never cache an error or a generic replacement as the plan's image.
    app.get('/map-previews/:cids/image.png', noStore, limiter, async (req, res) => {
        try {
            const record = await service.prepare(req.params.cids.split(','), { store: canStore() });
            res.set('Cache-Control', 'public, max-age=3600');
            if (record.buffer) return res.type('png').send(record.buffer);
            return res.redirect(302, publicFileUrl(record.imagePath));
        } catch (error) { return fail(res, error); }
    });
}
