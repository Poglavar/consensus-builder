import path from 'node:path';

// Only explicitly public upload subdirectories may pass through static /uploads serving;
// private drafts, local reviews, demo archives, and root-level files must never be exposed.
export const PUBLIC_UPLOAD_DIRS = Object.freeze(['images', 'models', 'metadata']);
const PUBLIC_UPLOAD_DIR_SET = new Set(PUBLIC_UPLOAD_DIRS);

export function privateUploadGuard(req, res, next) {
    let pathname;
    try { pathname = path.posix.normalize(decodeURIComponent(req.path)); }
    catch { return res.sendStatus(400); }
    const segments = pathname.split('/').filter(Boolean);
    if (segments.length < 2 || !PUBLIC_UPLOAD_DIR_SET.has(segments[0])) return res.sendStatus(404);
    next();
}
