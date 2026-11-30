(function (global) {
    'use strict';

    const parcelOwnerErrorCache = new Map(); // Cache for failed requests to avoid repeated warnings
    // Ownership responses are metadata, not parcel features. Keeping them in a dedicated cache
    // prevents UI enrichment from becoming a second mutable copy of parcel geometry.
    const parcelOwnershipMetadata = new Map();
    // Short names for the publishers behind the ownership adapters.
    const publicOwnerLabels = new Map([
        ['oss-wfs', 'DGU · OSS Uređena zemlja'],
        ['parcel-ba', 'Gobierno de la Ciudad de Buenos Aires · Catastro'],
        ['parcel-bg', 'Republički geodetski zavod (RGZ)'],
        ['parcel-lj', 'Geodetska uprava Republike Slovenije (GURS)'],
        ['parcel-nyc', 'New York State Tax Parcels · NYC Department of Finance']
    ]);
    const pendingOwnershipRecords = new Map();

    // Strings go through the page's i18n (global.tParcel when a host defines one, else i18n.t);
    // the English text is only the fallback when a key is missing.
    const tParcel = (key, params = {}, fallback = '') => {
        if (typeof global.tParcel === 'function') {
            return global.tParcel(key, params, fallback);
        }
        const api = global?.i18n;
        if (api && typeof api.t === 'function') {
            const translated = api.t(key, params);
            if (translated && translated !== key) {
                return translated;
            }
        }
        return fallback || key || '';
    };

    function ownershipMetadata(parcelId, createIfMissing = false) {
        const normalizedId = parcelId && parcelId.toString ? parcelId.toString().trim() : '';
        if (!normalizedId) return null;
        if (parcelOwnershipMetadata.has(normalizedId)) return parcelOwnershipMetadata.get(normalizedId);
        const source = global.LiveParcelFabric?.get?.(normalizedId)
            || global.CadastralParcelRepository?.get?.(normalizedId)
            || null;
        const props = source?.properties || {};
        const metadata = {
            ownershipDetails: props.ownershipDetails ? { ...props.ownershipDetails } : {},
            ownershipList: Array.isArray(props.ownershipList) ? props.ownershipList.slice() : null,
            ownershipType: props.ownershipType || null
        };
        if (Array.isArray(props.owners) && !metadata.ownershipList?.length && !metadata.ownershipDetails.owners?.length) {
            metadata.ownershipDetails.owners = normalizeOwnersForStore(props.owners);
        }
        const hasSource = source && (metadata.ownershipList || metadata.ownershipType
            || Object.keys(metadata.ownershipDetails).length);
        if (!createIfMissing && !hasSource) return null;
        parcelOwnershipMetadata.set(normalizedId, metadata);
        return metadata;
    }

    function deriveOwnersFromOwnershipList(list = []) {
        if (!Array.isArray(list) || list.length === 0) return null;
        return list.map((entry, index) => {
            const label = entry?.ownerLabel || entry?.name || entry?.possessorName || `Owner ${index + 1}`;
            const pct = Number.isFinite(entry?.percentageShare) ? entry.percentageShare : entry?.percentage;
            const shareText = Number.isFinite(pct) ? formatPercentValue(pct) : (entry?.actualShareText || entry?.ownership || entry?.shareText || entry?.share || '');
            return {
                ...entry,
                name: label,
                ownerLabel: label,
                ownership: entry?.ownership || '',
                actualShareText: shareText,
                percentageShare: Number.isFinite(pct) ? pct : undefined,
                shareDetail: entry?.shareDetail || entry?.detail || ''
            };
        });
    }

    function normalizeOwnersForStore(owners = []) {
        if (!Array.isArray(owners)) return [];
        return owners.map((owner, index) => {
            const baseName = owner?.name || owner?.ownerLabel || owner?.possessorName || `Owner ${index + 1}`;
            const pct = Number.isFinite(owner?.percentageShare)
                ? owner.percentageShare
                : (Number.isFinite(owner?.percentage) ? owner.percentage : null);
            const shareText = owner?.actualShareText
                || owner?.ownership
                || owner?.shareText
                || owner?.share
                || (Number.isFinite(pct) ? formatPercentValue(pct) : '');

            return Object.assign({}, owner, {
                name: baseName,
                ownerLabel: owner?.ownerLabel || baseName,
                actualShareText: shareText,
                percentageShare: Number.isFinite(pct) ? pct : owner?.percentageShare,
                shareDetail: owner?.shareDetail || owner?.detail || ''
            });
        });
    }

    function buildOwnershipSummaryFromOwners(owners = []) {
        if (!Array.isArray(owners) || owners.length === 0) return null;
        const ownershipList = owners.map(owner => {
            const label = owner?.ownerLabel || owner?.name || owner?.possessorName || '';
            const pct = Number.isFinite(owner?.percentageShare)
                ? owner.percentageShare
                : (() => {
                    const share = owner?.actualShareText || owner?.ownership || '';
                    if (typeof share !== 'string') return null;
                    const num = Number(share.replace('%', '').trim());
                    return Number.isFinite(num) ? num : null;
                })();
            return {
                ownerLabel: label || '',
                percentage: pct
            };
        });

        const ownerTypes = ownershipList
            .map(entry => entry.ownerLabel)
            .filter(Boolean)
            .map(label => getOwnershipType({ name: label }))
            .filter(Boolean);
        const uniqueTypes = Array.from(new Set(ownerTypes));
        const ownershipType = uniqueTypes.length === 1
            ? uniqueTypes[0]
            : uniqueTypes.length > 1
                ? 'mixed'
                : undefined;

        return {
            ownershipList,
            ownershipType
        };
    }

    function getStoredParcelOwners(parcelId) {
        const metadata = ownershipMetadata(parcelId);
        if (!metadata) return null;

        const details = metadata.ownershipDetails || {};
        if (Array.isArray(details.owners) && details.owners.length > 0) {
            return details.owners;
        }

        const ownershipList = Array.isArray(metadata.ownershipList)
            ? metadata.ownershipList
            : null;
        if (ownershipList && ownershipList.length > 0) {
            const derived = deriveOwnersFromOwnershipList(ownershipList) || [];
            if (derived.length) {
                metadata.ownershipDetails = Object.assign({}, details, { owners: derived });
                return derived;
            }
        }

        return null;
    }

    function setStoredParcelOwners(parcelId, owners = [], extras = {}) {
        const metadata = ownershipMetadata(parcelId, true);
        if (!metadata) return;
        const details = metadata.ownershipDetails || {};
        if (Array.isArray(owners)) {
            details.owners = normalizeOwnersForStore(owners);
        }
        if (extras.possessionSheets) {
            details.possessionSheets = extras.possessionSheets;
        }
        metadata.ownershipDetails = details;

        if (!metadata.ownershipList && Array.isArray(extras.ownershipList)) {
            metadata.ownershipList = extras.ownershipList.slice();
        }
        if (!metadata.ownershipType && extras.ownershipType) {
            metadata.ownershipType = extras.ownershipType;
        }
        parcelOwnershipMetadata.set(parcelId.toString(), metadata);
    }

    function clearStoredParcelOwners(parcelId) {
        parcelOwnershipMetadata.delete(String(parcelId || ''));
    }

    function clearAllStoredParcelOwners() {
        parcelOwnershipMetadata.clear();
    }

    const parcelOwnerDataCache = {
        get(key) {
            return getStoredParcelOwners(key);
        },
        has(key) {
            const owners = getStoredParcelOwners(key);
            return Array.isArray(owners) && owners.length > 0;
        },
        set(key, value) {
            setStoredParcelOwners(key, Array.isArray(value) ? value.slice() : []);
            return this;
        },
        delete(key) {
            clearStoredParcelOwners(key);
            return true;
        },
        clear() {
            clearAllStoredParcelOwners();
            return this;
        }
    };

    function isGameModeActive() {
        return typeof global.gameState !== 'undefined' && global.gameState && !!global.gameState.isRunning;
    }

    function supportsParcelOwnership() {
        if (isGameModeActive()) return true;
        const config = global.CityConfigManager?.getCurrentCityConfig?.();
        return config?.parcels?.ownership !== false;
    }

    function shouldUseRealParcelOwners() {
        if (!supportsParcelOwnership() || isGameModeActive()) {
            return false;
        }
        if (typeof global.getCurrentDataSource !== 'function') {
            return false;
        }
        const source = global.getCurrentDataSource();
        return source === 'oss.uredjenazemlja.hr'
            || source === 'localhost'
            || source === 'api.urbangametheory.xyz';
    }

    // The formatters live in frontend/js/parcels/share-format.js (loaded first) so the panel and
    // this file cannot drift. Bind to the shared globals; delegation reads them at IIFE-run time,
    // after that script has run.
    const formatPercentValue = global.formatPercentValue;
    const formatSharePercent = global.formatSharePercent;

    function normalizeOwnerTypeString(raw = '') {
        const value = raw.toString().trim();
        if (!value) return '';

        const normalizeCanonical = typeof global.normalizeCanonicalOwnerType === 'function'
            ? global.normalizeCanonicalOwnerType
            : null;
        const canonical = normalizeCanonical ? normalizeCanonical(value) : null;
        if (canonical) return canonical;

        const classifier = typeof global.classifyOwnershipLabel === 'function'
            ? global.classifyOwnershipLabel
            : null;
        if (classifier) {
            return classifier(value);
        }

        const normalized = value.toLowerCase();
        if (['gov', 'government', 'state', 'city', 'municipal', 'municipality', 'republic'].some(k => normalized.includes(k))) {
            return 'government';
        }
        if (['institution', 'university', 'school', 'hospital', 'church', 'faculty', 'institute'].some(k => normalized.includes(k))) {
            return 'institution';
        }
        if (['company', 'business', 'corp', 'corporation', 'firm', 'enterprise', 'd.o.o', 'd.o.o.', 'd.d', 'd.d.', 'llc', 'inc', 'gmbh', 'sa', 'spa'].some(k => normalized.includes(k))) {
            return 'company';
        }
        return 'private individual';
    }

    function getOwnershipType(owner) {
        if (!owner) {
            return 'private individual';
        }
        const explicitType = normalizeOwnerTypeString(owner.type || owner.ownerType || owner.ownershipType || owner.category || '');
        if (explicitType) {
            return explicitType;
        }
        const name = (typeof owner === 'string'
            ? owner
            : (owner.name || owner.ownerLabel || owner.label || owner.possessorName || '')
        ).toString();
        if (name) {
            const nameType = normalizeOwnerTypeString(name);
            if (nameType) {
                return nameType;
            }
        }
        return 'private individual';
    }

    function extractOwnersFromOwnershipPayload(payload) {
        const sheets = Array.isArray(payload?.possessionSheets) ? payload.possessionSheets : [];
        const result = [];
        const parseFraction = typeof global.parseFraction === 'function' ? global.parseFraction : null;
        const computePortion = typeof global.computeCondominiumSharePortion === 'function'
            ? global.computeCondominiumSharePortion
            : null;

        sheets.forEach(sheet => {
            const possessors = Array.isArray(sheet?.possessors) ? sheet.possessors : [];
            possessors.forEach((possessor, index) => {
                const rawName = (possessor?.name || possessor?.possessorName || '').trim();
                if (!rawName) {
                    return;
                }
                const ownershipRaw = (possessor?.actualShareText
                    || possessor?.ownership
                    || possessor?.condominiumShareOwnership
                    || possessor?.condominiumShareNumber
                    || '').toString().trim();
                const condoShareRaw = (possessor?.condominiumShareOwnership
                    || possessor?.condominiumShareNumber
                    || '').toString().trim();
                const ownershipFraction = parseFraction ? parseFraction(ownershipRaw) : null;
                const condoFraction = parseFraction ? parseFraction(condoShareRaw) : null;

                let actualShareText = ownershipRaw || condoShareRaw || '';
                let shareDetail = '';

                if (computePortion && (ownershipFraction || condoFraction)) {
                    const portion = computePortion(ownershipFraction, condoFraction);
                    if (portion) {
                        if (portion.display) {
                            actualShareText = portion.display;
                        }
                        if (portion.detail) {
                            shareDetail = portion.detail;
                        }
                    }
                } else if (ownershipRaw && condoShareRaw && ownershipRaw !== condoShareRaw) {
                    shareDetail = `${ownershipRaw} of ${condoShareRaw}`;
                }

                const displayShare = formatSharePercent(actualShareText) || actualShareText || ownershipRaw || condoShareRaw || '';

                result.push({
                    name: rawName,
                    ownership: ownershipRaw || condoShareRaw || '',
                    actualShareText: displayShare,
                    shareDetail,
                    condoShareNumber: (possessor?.condominiumShareNumber || '').toString().trim(),
                    address: (possessor?.address || possessor?.place || '').trim(),
                    index
                });
            });
        });

        if (!result.length && Array.isArray(payload?.owners)) {
            return payload.owners.map((owner, idx) => ({
                name: (owner?.name || '').trim() || `Owner ${idx + 1}`,
                ownership: (owner?.ownership || owner?.actualShareText || '').toString().trim(),
                actualShareText: (owner?.actualShareText || owner?.ownership || '').toString().trim(),
                shareDetail: (owner?.shareDetail || '').toString().trim(),
                condoShareNumber: (owner?.condoShareNumber || '').toString().trim(),
                address: (owner?.address || '').toString().trim(),
                index: idx
            }));
        }

        return result;
    }

    function mapOwnerRecordsToSlots(parcelId, owners = []) {
        const normalizedId = parcelId && parcelId.toString ? parcelId.toString().trim() : '';
        if (!normalizedId || !supportsParcelOwnership()) {
            return [];
        }
        const list = Array.isArray(owners) ? owners : [];
        const seen = new Set();

        if (!list.length) {
            const fallback = tParcel('panel.parcel.owner.single', {}, 'Single owner');
            return [{
                key: `parcel:${normalizedId}:owner`,
                displayName: fallback,
                shareText: '100%',
                shareDetail: '',
                type: 'unknown',
                agentId: null,
                placeholder: true
            }];
        }

        return list.map((owner, idx) => {
            const displayName = (owner && owner.name) ? owner.name : `Owner ${idx + 1}`;
            const keyBase = (owner?.address || displayName || `owner-${idx + 1}`)
                .toString()
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '');
            let key = `parcel:${normalizedId}:owner:${keyBase || idx + 1}`;
            let suffix = 2;
            while (seen.has(key)) {
                key = `parcel:${normalizedId}:owner:${keyBase || idx + 1}-${suffix++}`;
            }
            seen.add(key);

            const displayShare = formatSharePercent(owner?.actualShareText || owner?.ownership || '');

            return {
                key,
                displayName,
                shareText: displayShare || (owner?.actualShareText || owner?.ownership || '').toString(),
                shareDetail: (owner?.shareDetail || '').toString(),
                type: 'human',
                agentId: owner?.address || null,
                placeholder: false
            };
        });
    }

    function getParcelOwnerSlots(parcelId, options = {}) {
        const normalizedId = parcelId && parcelId.toString ? parcelId.toString().trim() : '';
        if (!normalizedId) {
            return [];
        }
        if (options.forceSimulated) {
            return mapOwnerRecordsToSlots(normalizedId, []);
        }
        const storedOwners = getStoredParcelOwners(normalizedId);
        if (Array.isArray(storedOwners) && storedOwners.length > 0) {
            return mapOwnerRecordsToSlots(normalizedId, storedOwners);
        }
        return mapOwnerRecordsToSlots(normalizedId, []);
    }

    async function fetchWithRetry(url, options = {}, retries = 3, delay = 1000) {
        let lastError;
        for (let i = 0; i < retries; i++) {
            try {
                const response = await fetch(url, options);
                if (response.ok) {
                    return response;
                }
                if (response.status >= 400 && response.status < 500) {
                    lastError = new Error(`Failed to fetch parcel data with client error: ${response.status}`);
                    break;
                }
                lastError = new Error(`Server error: ${response.status}`);
            } catch (error) {
                lastError = error;
            }
            if (i < retries - 1) {
                await new Promise(resolve => setTimeout(resolve, delay));
            }
        }
        throw lastError;
    }

    function publicOwnershipSource(parcelId, city) {
        const manager = global.CityConfigManager;
        const parcels = (city ? manager?.getCityConfig?.(city) : manager?.getCurrentCityConfig?.())?.parcels;
        if (parcels?.ownership === false) return null;
        const id = global.__parcelOwnershipRequest?.parcelSourceIdFor(parcels, parcelId);
        if (!id) return null;
        return { id, label: publicOwnerLabels.get(id) || tParcel('panel.parcel.owner.publicSource', {}, 'Public parcel data') };
    }

    async function readOwnershipRecord(parcelId, sourceId) {
        if (typeof global.getBackendBase !== 'function') {
            throw new Error('Backend base helper unavailable for ownership lookup');
        }
        const backendBase = global.getBackendBase();
        if (!backendBase) {
            throw new Error('Backend base is not configured');
        }

        // One route for every city: the parcel's source decides which ownership adapter answers.
        const path = global.__parcelOwnershipRequest.ownershipRequestPath(sourceId, parcelId);
        const url = `${backendBase.replace(/\/$/, '')}${path}`;
        const response = await fetch(url, {
            signal: global.AbortSignal?.timeout(25000),
            headers: {
                'Accept': 'application/json'
            }
        });

        if (!response.ok) {
            const error = new Error(`Backend ownership lookup failed (${response.status})`);
            error.statusCode = response.status;
            throw error;
        }

        const record = await response.json();
        if (record?.contract !== 'parcel-ownership/1' || !Array.isArray(record.owners)) {
            throw new Error('Ownership response is not a parcel-ownership/1 record');
        }
        return record;
    }

    function ownershipRecord(parcelId, sourceId) {
        const key = JSON.stringify([sourceId, parcelId]);
        if (!pendingOwnershipRecords.has(key)) {
            pendingOwnershipRecords.set(key, readOwnershipRecord(parcelId, sourceId).finally(() => pendingOwnershipRecords.delete(key)));
        }
        return pendingOwnershipRecords.get(key);
    }

    async function fetchOwnersFromBackend(parcelId) {
        const source = publicOwnershipSource(parcelId);
        if (!source) return [];
        const record = await ownershipRecord(parcelId, source.id);
        return global.__parcelOwnershipRequest.ownersFromOwnershipRecord(record);
    }

    function buildOssOwnershipRequestUrls(parcelId, endpoint = 'https://oss.uredjenazemlja.hr/oss/public/cad/parcel-info') {
        const normalizedParcelId = (parcelId || '').toString().trim();
        if (!normalizedParcelId) {
            return [];
        }

        const base = new URL(global.OSS_OWNERSHIP_ENDPOINT || endpoint);
        base.searchParams.set('parcelId', normalizedParcelId);
        if (global.OSS_PUBLIC_ACCESS_TOKEN) {
            base.searchParams.set('token', global.OSS_PUBLIC_ACCESS_TOKEN);
        }
        const fullUrl = base.toString();
        const targets = Array.isArray(global.OSS_OWNERSHIP_PROXY_TARGETS) ? global.OSS_OWNERSHIP_PROXY_TARGETS : ['direct'];

        return targets.map(target => {
            if (target === 'direct') {
                return fullUrl;
            }
            if (target.endsWith('fetch/')) {
                return `${target}${fullUrl}`;
            }
            return `${target}${encodeURIComponent(fullUrl)}`;
        });
    }

    async function fetchOwnersFromOss(parcelId) {
        const source = global.OssOwnershipSource;
        return source.registry.open(source.sourceId, {
            buildRequestUrls: buildOssOwnershipRequestUrls,
            fetchWithRetry,
            extractOwners(payload) {
                const fn = global.Parcels?.ownership?.extractOwnersFromOwnershipPayload;
                return typeof fn === 'function' ? fn(payload) : [];
            }
        }).lookup(parcelId);
    }

    async function getRealParcelOwners(parcelId) {
        const cacheKey = parcelId ? parcelId.toString() : '';
        if (!cacheKey || !supportsParcelOwnership()) {
            return [];
        }

        const storedOwners = getStoredParcelOwners(cacheKey);
        if (Array.isArray(storedOwners) && storedOwners.length > 0) {
            return storedOwners;
        }

        // The live fabric carries explicit cadastral provenance. If this live parcel is a formed
        // piece, resolve owners through those cadastral ids instead of guessing from its id format
        // or sending a generated id to the cadastral backend.
        const liveFeature = global.LiveParcelFabric?.get?.(cacheKey) || null;
        const cadastreIds = liveFeature && typeof global.LiveParcelFabric?.explicitCadastreIds === 'function'
            ? global.LiveParcelFabric.explicitCadastreIds(liveFeature)
            : [];
        const isFormedLiveParcel = cadastreIds.length > 0
            && !(cadastreIds.length === 1 && cadastreIds[0] === cacheKey);
        if (isFormedLiveParcel) {
            const inherited = [];
            for (const cadastreId of cadastreIds) {
                inherited.push(...await getRealParcelOwners(cadastreId));
            }
            const seen = new Set();
            const owners = inherited.filter(owner => {
                const key = JSON.stringify(owner || {});
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            });
            setStoredParcelOwners(cacheKey, owners);
            return owners;
        }

        // Check if we've already failed for this parcel (suppress repeated warnings)
        if (parcelOwnerErrorCache.has(cacheKey)) {
            const errorInfo = parcelOwnerErrorCache.get(cacheKey);
            // For 400 errors, return empty array without logging
            if (errorInfo.statusCode === 400) {
                return [];
            }
        }

        if (!shouldUseRealParcelOwners()) {
            setStoredParcelOwners(cacheKey, []);
            return getStoredParcelOwners(cacheKey) || [];
        }

        let owners;
        try {
            owners = await fetchOwnersFromBackend(cacheKey);
        } catch (backendError) {
            const statusCode = backendError && backendError.statusCode;

            // Cache 400 errors to suppress repeated warnings
            if (statusCode === 400) {
                parcelOwnerErrorCache.set(cacheKey, { statusCode: 400, timestamp: Date.now() });
                owners = [];
                // Don't log 400 errors - they're expected for some parcels
            } else if (statusCode === 404) {
                console.info('Ownership data not found for parcel', cacheKey);
                parcelOwnerErrorCache.set(cacheKey, { statusCode: 404, timestamp: Date.now() });
                owners = [];
            } else if (global.supportsOssOwnership && global.supportsOssOwnership()) {
                // Only log OSS fallback attempt once per parcel
                if (!parcelOwnerErrorCache.has(cacheKey)) {
                    console.warn('Backend ownership lookup failed, attempting OSS fallback', backendError);
                }
                parcelOwnerErrorCache.set(cacheKey, { statusCode: statusCode || 'unknown', timestamp: Date.now() });
                try {
                    owners = await fetchOwnersFromOss(cacheKey);
                    // Clear error cache on success
                    parcelOwnerErrorCache.delete(cacheKey);
                } catch (ossError) {
                    owners = [];
                }
            } else {
                // Only log other errors once per parcel
                if (!parcelOwnerErrorCache.has(cacheKey)) {
                    console.warn('Backend ownership lookup failed and no fallback is available in this city', backendError);
                }
                parcelOwnerErrorCache.set(cacheKey, { statusCode: statusCode || 'unknown', timestamp: Date.now() });
                owners = [];
            }
        }

        // Clear error cache on successful fetch
        if (owners && Array.isArray(owners) && owners.length > 0) {
            parcelOwnerErrorCache.delete(cacheKey);
        }

        let ownersList = Array.isArray(owners) ? owners.slice() : [];

        if (ownersList.length > 1) {
            ownersList = ownersList.map((record, index) => ({
                ...record,
                name: record && record.name ? record.name : `Owner ${index + 1}`,
                address: ''
            }));
        } else {
            // A parcel's chain anchor names no owner (docs/vocabulary.md, Parcel anchor), so the
            // owner comes from the source alone.
            const existing = ownersList[0] || {};
            const tParcelOwner = (typeof global !== 'undefined' && global.i18n && typeof global.i18n.t === 'function')
                ? (fallback => global.i18n.t('panel.parcel.owner.single', fallback))
                : (fallback => fallback);
            const singleOwnerLabel = tParcelOwner('Single owner');
            if (ownersList.length === 1) {
                ownersList = [{
                    ...existing,
                    name: singleOwnerLabel,
                    ownership: existing.ownership || existing.actualShareText || '1/1',
                    actualShareText: formatSharePercent(existing.actualShareText || existing.ownership || '') || existing.actualShareText || existing.ownership || '100%',
                    address: existing.address || ''
                }];
            } else {
                // The source answered with no owners: that is missing data, not a single owner.
                ownersList = [];
            }
        }

        const summary = buildOwnershipSummaryFromOwners(ownersList) || {};
        setStoredParcelOwners(cacheKey, ownersList, summary);
        return getStoredParcelOwners(cacheKey) || ownersList;
    }

    async function fetchOwnerDataForParcel(parcelId, options = {}) {
        const normalizedId = parcelId && parcelId.toString ? parcelId.toString().trim() : '';
        if (!normalizedId) {
            return { owners: [], slots: [] };
        }
        if (!supportsParcelOwnership()) {
            return { owners: [], slots: [] };
        }

        if (options.forceRefresh) {
            clearStoredParcelOwners(normalizedId);
        }

        const existingOwners = getStoredParcelOwners(normalizedId) || [];

        if (!shouldUseRealParcelOwners()) {
            if (existingOwners.length > 0) {
                const slots = mapOwnerRecordsToSlots(normalizedId, existingOwners);
                return { owners: existingOwners, slots };
            }
            const fallbackSlots = getParcelOwnerSlots(normalizedId, { forceSimulated: true });
            return { owners: [], slots: fallbackSlots };
        }

        try {
            const owners = await getRealParcelOwners(normalizedId);
            const slots = mapOwnerRecordsToSlots(normalizedId, owners);
            return { owners, slots };
        } catch (error) {
            console.warn('fetchOwnerDataForParcel: owner lookup failed', error);
            if (existingOwners.length > 0) {
                const slots = mapOwnerRecordsToSlots(normalizedId, existingOwners);
                return { owners: existingOwners, slots };
            }
            const fallbackSlots = getParcelOwnerSlots(normalizedId, { forceSimulated: true });
            return { owners: [], slots: fallbackSlots };
        }
    }

    async function ensureParcelOwnerSlots(parcelId, options = {}) {
        const normalizedId = parcelId && parcelId.toString ? parcelId.toString().trim() : '';
        if (!normalizedId || !supportsParcelOwnership()) {
            return [];
        }

        const forceRefresh = options.forceRefresh === true;
        if (forceRefresh) {
            clearStoredParcelOwners(normalizedId);
        }

        const cachedSlots = getParcelOwnerSlots(normalizedId);
        if (Array.isArray(cachedSlots) && cachedSlots.length && !forceRefresh) {
            return cachedSlots;
        }

        try {
            const { slots } = await fetchOwnerDataForParcel(normalizedId, { forceRefresh });
            if (Array.isArray(slots) && slots.length) {
                return slots;
            }
        } catch (error) {
            console.warn('ensureParcelOwnerSlots: failed to ensure owners for parcel', normalizedId, error);
        }

        return getParcelOwnerSlots(normalizedId, { forceSimulated: true });
    }

    async function mountPublicOwners(host, parcelId, sourceId) {
        const escapeHtml = global.escapeHtml;
        const ownersLabel = tParcel('panel.parcel.metrics.owners', {}, 'Owners');
        const shareLabel = tParcel('panel.parcel.metrics.share', {}, 'Share');
        const shareUnavailable = tParcel('panel.parcel.owner.shareUnavailable', {}, 'Share unavailable');
        let record;
        let message = tParcel('panel.parcel.owner.noData', {}, 'No owner data');
        host.innerHTML = `<p class="sheet-note" role="status">${escapeHtml(tParcel('common.busy.loading', {}, 'Loading…'))}</p>`;
        try {
            record = await ownershipRecord(parcelId, sourceId);
        } catch (error) {
            if (error.statusCode !== 404) message = tParcel('panel.parcel.owner.error', {}, 'Unable to load public ownership data.');
        }
        const owners = record?.owners.filter(owner => {
            if (Number.isFinite(owner.sharePercent)) return owner.sharePercent !== 0;
            return !/^\s*0(?:[.,]0+)?\s*(?:%|\/\s*[1-9]\d*)?\s*$/.test(owner.shareText || '');
        }) || [];
        const types = new Set(owners.map(getOwnershipType));
        const type = types.size > 1 ? 'mixed' : [...types][0];
        const typeKey = type === 'private individual' ? 'individual' : type;
        const typeLabel = typeKey ? tParcel(`panel.parcel.ownershipType.${typeKey}`, {}, typeKey[0].toUpperCase() + typeKey.slice(1)) : '';
        const publisher = sourceId === 'oss-wfs' ? 'Državna geodetska uprava' : publicOwnerLabels.get(sourceId);
        const attribution = record && (publisher || record.attribution);
        const date = record?.observedAt || record?.retrievedAt;
        // Keep a year or month supplied by the source at the same precision.
        const formattedDate = date && (/^\d{4}(?:-\d{2})?$/.test(date) ? date : global.CbFormat.formatDate(date, { timeZone: 'UTC' }));
        const dateLabel = record?.observedAt
            ? tParcel('lensActivity.sourceObservedAt', {}, 'Source observed')
            : tParcel('panel.parcel.owner.retrievedAt', {}, 'Retrieved');
        const ownerRows = owners.map(owner => {
            const share = owner.shareText || (Number.isFinite(owner.sharePercent) ? `${owner.sharePercent}%` : shareUnavailable);
            return `<div class="owner-row"><span>${escapeHtml(owner.name)}</span><span class="parcel-owner-share">${escapeHtml(share)}</span></div>`;
        });
        host.innerHTML = `
            ${attribution || formattedDate ? `<p class="property-offer-panel__hint parcel-owner-provenance">
                ${attribution ? `<span class="parcel-owner-source">${escapeHtml(attribution)}</span>` : ''}
                ${formattedDate ? `<span>${escapeHtml(dateLabel)} · ${escapeHtml(formattedDate)}</span>` : ''}
            </p>` : ''}
            <div class="parcel-owner-header">
                <h4 class="parcel-owner-header-label"><span data-i18n-key="panel.parcel.metrics.owners">${escapeHtml(ownersLabel)}</span>${owners.length ? ` (${owners.length})` : ''}</h4>
                ${typeLabel ? `<span class="cb-badge parcel-ownership-type-label ownership-type-${escapeHtml(typeKey)}">${escapeHtml(typeLabel)}</span>` : ''}
                ${owners.length ? `<span class="parcel-owner-header-label parcel-owner-header-share">${escapeHtml(shareLabel)}</span>` : ''}
            </div>
            ${owners.length ? `<div class="parcel-owners-container">${ownerRows.join('')}</div>` : `<p class="sheet-note" role="status">${escapeHtml(message)}</p>`}
        `;
    }

    global.fetchOwnerDataForParcel = fetchOwnerDataForParcel;
    global.ensureParcelOwnerSlots = ensureParcelOwnerSlots;
    global.getParcelOwnerSlots = getParcelOwnerSlots;
    global.mapOwnerRecordsToSlots = mapOwnerRecordsToSlots;
    global.extractOwnersFromOwnershipPayload = extractOwnersFromOwnershipPayload;
    // formatSharePercent / formatPercentValue are owned by share-format.js (loaded first).
    global.getOwnershipType = getOwnershipType;
    global.shouldUseRealParcelOwners = shouldUseRealParcelOwners;

    global.ParcelsOwnershipUi = {
        publicOwnershipSource,
        mountPublicOwners,
        fetchOwnerDataForParcel,
        ensureParcelOwnerSlots,
        getRealParcelOwners,
        fetchOwnersFromBackend,
        fetchOwnersFromOss,
        buildOssOwnershipRequestUrls,
        getParcelOwnerSlots,
        mapOwnerRecordsToSlots,
        extractOwnersFromOwnershipPayload,
        formatSharePercent,
        formatPercentValue,
        getOwnershipType,
        shouldUseRealParcelOwners,
        parcelOwnerDataCache
    };
})(typeof window !== 'undefined' ? window : globalThis);
