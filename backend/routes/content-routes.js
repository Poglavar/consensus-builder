// Registers the publish routes of plan-design-agreement.md M2: the pin courier (POST /pins, which no
// server-only publication calls; it is kept for objects a chain record will reference), the design
// index (/designs) and the agreement index with its owner-decision relay (/agreements). index.js calls
// it once with the database pool, as it does setupProposalsRoute; everything else has a default that
// a test may replace.
import { setupPinsRoute } from './pins.js';
import { setupDesignsRoute } from './designs.js';
import { setupAgreementsRoute } from './agreements.js';
import { setupPropertyOffersRoute } from './property-offers.js';
import { setupHoldingRequestsRoute } from './holding-requests.js';
import { setupMapPreviewsRoute } from './map-previews.js';
import { setupPlansRoute } from './plans.js';
import { setupSearchRoute } from './search.js';
import { defaultThumbnailQueue } from '../thumbnails/thumbnail-queue.js';
import { pinBytes } from '../storage/pinning.js';

/**
 * @param app express app
 * @param pool pg pool
 * @param overrides optional { thumbnailQueue, pinBytes, baseUrl, decisionStore, now, uploadRateLimiter, agreementChain,
 *   evmAgreementChain }:
 *   the thumbnail queue (thumbnails/thumbnail-queue.js), the pinning call (storage/pinning.js), the
 *   origin stored thumbnail URLs get (PUBLIC_API_BASE_URL by default), the decision store
 *   (agreements/decisions.js), the clock, the per-client limiter of the two pinning routes
 *   (one fresh utils/upload-guards.js limiter per route by default), and the chain reader of
 *   POST /agreements/:cid/onchain (cluster → agreements/onchain.js createAgreementChain; EVM chain id →
 *   agreements/onchain-evm.js createEvmAgreementChain)
 */
export function registerContentRoutes(app, pool, overrides = {}) {
    const deps = { pool, thumbnailQueue: defaultThumbnailQueue(), pinBytes, ...overrides };
    setupPinsRoute(app, deps);
    setupDesignsRoute(app, deps);
    setupAgreementsRoute(app, deps);
    setupPropertyOffersRoute(app, deps);
    setupHoldingRequestsRoute(app, deps);
    setupMapPreviewsRoute(app, deps);
    setupPlansRoute(app, deps);
    setupSearchRoute(app, deps);
}
