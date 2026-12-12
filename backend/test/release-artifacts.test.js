import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8');

describe('frontend release identity', () => {
    it('ships a valid deployment-stamped manifest template', () => {
        const manifest = JSON.parse(read('../../frontend/release.json'));
        expect(manifest).toMatchObject({
            version: 1,
            component: 'urbangametheory-frontend',
            commit: '__RELEASE_COMMIT__',
            buildId: '__BUILD_ID__'
        });
    });

    it('stamps commit and build identity into the public release file', () => {
        const deploy = read('../../frontend/deploy-frontend.sh');
        expect(deploy).toContain('frontend/release.json');
        expect(deploy).toContain("'__RELEASE_COMMIT__': sys.argv[7]");
        // Frontend deploy exports the exact fetched production-branch commit without moving the
        // backend checkout; release.json must carry that same identity.
        expect(deploy).toContain('COMMIT=$(git -C "$REMOTE_REPO" rev-parse "origin/$BRANCH")');
        expect(deploy).toContain('if [ "$COMMIT" != "$EXPECTED_SHA" ]; then');
        expect(deploy).toContain('archive "$COMMIT" frontend backend/package-lock.json');
        expect(deploy).toContain('"$SOURCE_DIR/frontend/release.json" "$BUILD_ID" "$counter" "$TS" "$COMMIT"');
    });
});
