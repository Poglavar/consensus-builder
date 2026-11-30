(function (global) {
    'use strict';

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

    const uiProposals = global?.Parcels?.uiProposals || {};

    const applyParcelTranslations = (root) => {
        const i18nApply = global?.i18n?.applyTranslations;
        const ownerApply = global?.Parcels?.ownership?.applyParcelTranslations;
        const legacyApply = global.applyParcelTranslations;
        const fn = typeof i18nApply === 'function' ? i18nApply
            : (typeof ownerApply === 'function' ? ownerApply
                : (typeof legacyApply === 'function' ? legacyApply : null));
        if (typeof fn === 'function') {
            return fn(root);
        }
        return root;
    };

    const resolveParcelId = (feature) => {
        const props = feature?.properties || {};
        const id = typeof global.getParcelId === 'function'
            ? global.getParcelId(feature)
            : (props.parcelId ?? props.parcel_id ?? props.id);
        return id !== undefined && id !== null ? id.toString() : null;
    };

    function createParcelIdCopyButton(parcelId, label = String(parcelId)) {
        const doc = global.document;
        const id = String(parcelId);
        const copyHint = tParcel('common.copyToClipboard', {}, 'Copy to clipboard');
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'cb-link parcel-info-id';
        button.textContent = label;
        button.value = id;
        button.title = copyHint;
        button.setAttribute('aria-label', `${copyHint}: ${label}`);
        button.addEventListener('click', async () => {
            const focused = doc.activeElement === button;
            if (!(await global.copyTextWithFeedback(id))) {
                global.showEphemeralMessage(tParcel('chat.copyFailed', {}, 'Could not copy the text.'), 3000, 'error');
            }
            if (focused && doc.activeElement === doc.body) button.focus({ preventScroll: true });
        });
        return button;
    }

    const findParcelTabButton = (tabId) => global.document
        .querySelector(`#parcel-info-panel .parcel-tab-btn[data-parcel-tab-id="${tabId}"]`);

    function bindParcelPanelControls() {
        const panel = global.document && global.document.getElementById('parcel-info-panel');
        if (!panel) return;

        const closeButton = panel.querySelector('.close-button');
        if (closeButton && closeButton.dataset.parcelPanelBound !== 'true') {
            closeButton.removeAttribute('onclick');
            closeButton.onclick = null;
            closeButton.addEventListener('click', function (event) {
                event.preventDefault();
                hideParcelInfoPanel();
            });
            closeButton.dataset.parcelPanelBound = 'true';
            // index.html ships an English aria-label; hand it to the i18n attribute pass so every
            // later language change re-translates it too.
            closeButton.setAttribute('data-i18n-key', 'panel.parcel.closeAria');
            closeButton.setAttribute('data-i18n-attr', 'aria-label,title');
            if (global.i18n && typeof global.i18n.applyTranslations === 'function') {
                global.i18n.applyTranslations(closeButton);
            }
        }

        const minimizeButton = panel.querySelector('#parcel-info-minimize');
        if (minimizeButton && minimizeButton.dataset.parcelPanelBound !== 'true') {
            minimizeButton.addEventListener('click', function (event) {
                event.preventDefault();
                setParcelInfoPanelMinimized(panel, !panel.classList.contains('is-minimized'));
            });
            minimizeButton.dataset.parcelPanelBound = 'true';
        }

        panel.querySelectorAll('.parcel-tab-btn[data-parcel-tab-id]').forEach(button => {
            const tabId = button.dataset.parcelTabId;
            if (button.dataset.parcelTabBound === 'true') {
                return;
            }
            button.removeAttribute('onclick');
            button.onclick = null;
            button.addEventListener('click', function (event) {
                event.preventDefault();
                if (typeof global.switchParcelTab === 'function') {
                    global.switchParcelTab(button, tabId);
                }
            });
            button.dataset.parcelTabBound = 'true';
        });
    }

    // Collapse the panel to its header: the tabs and the body fold away, the title stays. Used when
    // the panel is the SECONDARY surface — selecting a road opens the road's own parcel beneath the
    // proposal card without the parcel detail competing for the screen. Mirrors the proposal
    // details panel's own minimize (setProposalDetailsPanelMinimized).
    function setParcelInfoPanelMinimized(panel, minimized) {
        if (!panel) return;
        panel.classList.toggle('is-minimized', minimized);

        const body = panel.querySelector('.panel-body');
        if (body) body.hidden = minimized;
        const tabs = panel.querySelector('.parcel-tabs');
        if (tabs) tabs.hidden = minimized;

        const toggleButton = panel.querySelector('#parcel-info-minimize');
        if (toggleButton) {
            const label = minimized
                ? tParcel('sidebar.areaMonitor.expand', {}, 'Expand')
                : tParcel('sidebar.areaMonitor.minimize', {}, 'Minimize');
            toggleButton.setAttribute('aria-label', label);
            toggleButton.setAttribute('title', label);
            toggleButton.setAttribute('aria-expanded', minimized ? 'false' : 'true');
            toggleButton.innerHTML = minimized ? '+' : '&#8722;';
        }
    }

    // The Info tab's collapsed History section (proposals/parcel-history-card.js renderSection) for
    // the cadastral parcels this live parcel stands on, by the parcel menu's rule; none for open
    // ground or when the panel shows no single parcel (feature null).
    function renderParcelHistory(feature, host = global.document.getElementById('parcel-history-section')) {
        if (!host) return;
        let historyIds = [];
        if (feature) {
            const fabric = global.LiveParcelFabric;
            const parcelId = resolveParcelId(feature);
            const live = fabric && typeof fabric.get === 'function' ? (fabric.get(parcelId) || feature) : feature;
            historyIds = global.ParcelMenuModel.parcelHistoryIds({
                parcelId,
                cadastreIds: fabric && typeof fabric.explicitCadastreIds === 'function' ? fabric.explicitCadastreIds(live) : [],
                groundIds: fabric && typeof fabric.explicitGroundIds === 'function' ? fabric.explicitGroundIds(live) : []
            }).historyIds;
        }
        global.ProposalParcelHistoryCard.renderSection(host, { parcelIds: historyIds });
    }

    // The Proposals tab's count badge: the proposals listed there, hidden at zero.
    function setProposalsTabCount(count) {
        const badge = global.document.querySelector('#parcel-info-panel [data-parcel-tab-id="proposals-tab"] .parcel-tab-count');
        if (!badge) return;
        badge.textContent = count > 0 ? String(count) : '';
        badge.hidden = !(count > 0);
    }

    // Only a multi-parcel selection has a Parcels page. The count lets the promoted mobile tab
    // describe what it contains without repeating the rows in Info.
    function setSelectedParcelsTabCount(count) {
        const tab = findParcelTabButton('selected-parcels-tab');
        const badge = tab?.querySelector('.selected-parcels-tab-count');
        const shown = Number.isFinite(count) && count > 1;
        if (tab) tab.hidden = !shown;
        if (badge) {
            badge.textContent = shown ? String(count) : '';
            badge.hidden = !shown;
        }
        if (!shown && tab?.getAttribute('aria-selected') === 'true' && typeof global.switchParcelTab === 'function') {
            global.switchParcelTab(findParcelTabButton('propose-tab'), 'propose-tab');
        }
    }

    function parcelIdOf(feature) {
        const normalizedParcelId = resolveParcelId(feature);
        const brojCestice = feature.properties.BROJ_CESTICE ?? feature.properties.broj_cestice;
        const maticniBrojKo = feature.properties.MATICNI_BROJ_KO ?? feature.properties.maticni_broj_ko ?? (feature.properties.cadastralMunicipality && feature.properties.cadastralMunicipality.id);
        let parcelId = normalizedParcelId;

        // The normalised id is the parcel's identity everywhere else (proposals, storage, fabric).
        // The cadastral number and KO only stand in for a feature that carries no id of its own.
        if (!parcelId && brojCestice !== undefined && brojCestice !== null && maticniBrojKo !== undefined && maticniBrojKo !== null) {
            const numberStr = String(brojCestice).trim();
            const municipalityStr = String(maticniBrojKo).trim();
            if (numberStr && municipalityStr) {
                parcelId = `HR-${municipalityStr}-${numberStr}`;
            }
        }
        return parcelId;
    }

    function parcelIdentity(feature, parcelId) {
        const parcelKey = parcelId ? parcelId.toString() : '';
        const identityFeature = global.LiveParcelFabric?.peek?.(parcelKey) || feature;
        const identityProps = identityFeature.properties || {};
        const identityModel = global.ParcelMenuModel;
        const identityKind = identityModel.parcelIdentityKind(identityProps, parcelKey);
        const identityTitle = identityModel.parcelIdentityTitle(identityKind);
        const displayId = identityModel.displayParcelId(identityProps, parcelId);
        let identityNoteKey = '';
        let identityNoteFallback = '';
        if (identityKind === 'plotPiece') {
            identityNoteKey = 'panel.parcel.identity.plotNote';
            identityNoteFallback = 'Ground derived from one authored parcel-layout plot. Several live pieces can refer to the same plot.';
        } else if (identityKind === 'remainder') {
            identityNoteKey = 'panel.parcel.identity.remainderNote';
            identityNoteFallback = 'Ground left outside the authored plots by this parcel layout. It is kept separately from the plot outputs.';
        } else if (identityKind === 'formed') {
            identityNoteKey = 'panel.parcel.identity.formedNote';
            identityNoteFallback = 'Ground formed by the applied design.';
        } else if (identityKind === 'sourcePart') {
            identityNoteKey = 'panel.parcel.identity.sourcePartNote';
            identityNoteFallback = 'One connected part of a source parcel. This reference identifies the displayed part; the source parcel can contain other parts.';
        } else if (identityProps.parcelIdentityKind === 'geometry-sha256-v1' && identityProps.geometryDisplayId) {
            identityNoteKey = 'panel.parcel.geometryReferenceNote';
            identityNoteFallback = 'Application reference derived from geometry. Source registry number unavailable; boundary changes create a new reference.';
        }
        const identityNoteHtml = identityNoteKey
            ? `<div class="parcel-identity-note" role="note" data-i18n-key="${identityNoteKey}">${tParcel(identityNoteKey, {}, identityNoteFallback)}</div>`
            : '';
        const sourceReplaced = !global.LiveParcelFabric?.get?.(parcelKey)
            && (global.LiveParcelFabric?.entriesForCadastre?.([parcelKey]) || []).length > 0;
        const sourceNoteKey = 'panel.parcel.identity.originalBoundary';
        const sourceNoteHtml = sourceReplaced
            ? `<div class="parcel-identity-note" role="note" data-original-parcel-boundary data-i18n-key="${sourceNoteKey}">${tParcel(sourceNoteKey, {}, 'This is the original cadastral parcel. Applied designs have replaced it in the working map. Its original boundary is highlighted.')}</div>`
            : '';

        return { parcelKey, identityFeature, identityKind, identityTitle, displayId, identityNoteHtml, sourceNoteHtml };
    }

    function renderParcelMeasurements(container, feature, parcelId = parcelIdOf(feature), { model = false, historyHost } = {}) {
        if (!container || !feature) return;
        const { parcelKey, displayId, identityNoteHtml, sourceNoteHtml } = parcelIdentity(feature, parcelId);
        const priceSourceId = model ? 'model-parcel-price-source' : 'parcel-price-source';
        const props = feature?.properties || {};
        // The record's area, else its geometry's (a provider with no area field, such as HMLR).
        const area = global.ParcelMenuModel.featureArea(feature, global.turf);
        const formattedArea = CbFormat.formatArea(area, { missing: tParcel('panel.parcel.measurements.unavailable', {}, 'Unavailable') });

        const estimate = global.ParcelPriceModel
            ? global.ParcelPriceModel.buildEstimate(props, area,
                global.CityMoney.currentLandPriceOptions('land', global.EconomicSources.locationOf(feature)))
            : { amount: null, currency: null, basis: 'unavailable' };
        const formattedPrice = estimate.amount === null
            ? 'N/A'
            : CbFormat.formatMoney(estimate.amount, estimate.currency, { maxFractionDigits: 0 });

        const blockLabel = tParcel('panel.parcel.metrics.block', {}, 'Block');
        const notPartOfBlockLabel = tParcel('panel.parcel.block.notPart', {}, 'Not part of a block');
        const areaLabel = tParcel('panel.parcel.metrics.area', {}, 'Area');
        const marketPriceLabel = estimate.basis === 'area-model'
            ? tParcel('economicSources.modeled', { rate: CbFormat.formatMoney(estimate.rate, estimate.currency, { maxFractionDigits: 2 }) },
                `Modeled area estimate (${CbFormat.formatMoney(estimate.rate, estimate.currency, { maxFractionDigits: 2 })}/m²)`)
            : tParcel('panel.parcel.metrics.marketPrice', {}, 'Est. price');
        const economicEvidence = global.EconomicSourceSettings?.describe(estimate.economicSource, global) || '';

        const blockName = typeof global.parcelBlockNameForId === 'function'
            ? global.parcelBlockNameForId(parcelId)
            : null;
        const cityId = typeof global.getCurrentCityId === 'function' ? global.getCurrentCityId() : 'zagreb';
        const isBuenosAires = cityId === 'buenos_aires';

        // The block's name is a script link that shows the block on the map.
        let blockHtml;
        if (blockName) {
            const blockAction = isBuenosAires
                ? `selectBuenosAiresBlock(${inlineJsArg(parcelId)})`
                : `highlightAndCenterBlock(${inlineJsArg(blockName)})`;
            blockHtml = `<button type="button" class="cb-link block-tag" onclick="${blockAction}">${blockName}</button>`;
        } else {
            // The detect ACTION lives in the "Select multiple parcels" group at the top of the
            // tab (Detect block button); this row only reports block membership.
            blockHtml = `<span class="parcel-block-none" data-i18n-key="panel.parcel.block.notPart">${notPartOfBlockLabel}</span>`;
        }

        const content = `
        ${identityNoteHtml}
        <div class="parcel-metric-row">
            <dl class="metric-group">
                <dt class="metric-label" data-i18n-key="panel.parcel.metrics.area">${areaLabel}</dt>
                <dd class="metric-value">${formattedArea}</dd>
            </dl>
            <dl class="metric-group">
                <dt class="metric-label">${marketPriceLabel}</dt>
                <dd class="metric-value" title="${escapeHtml(economicEvidence)}" ${estimate.economicSource ? `aria-describedby="${priceSourceId}"` : ''}>${formattedPrice}</dd>
            </dl>
        </div>
        ${estimate.economicSource ? `<p id="${priceSourceId}" class="economic-source-note parcel-price-source"></p>` : ''}
        <div class="parcel-measurement-comparison" data-parcel-measurement-comparison></div>
        <div class="parcel-metric-row">
            <dl class="metric-group">
                <dt class="metric-label" data-i18n-key="panel.parcel.metrics.block">${blockLabel}</dt>
                <dd class="metric-value">${blockHtml}</dd>
            </dl>
        </div>
        ${sourceNoteHtml}
        ${(typeof ensNameLineHtml === 'function' && parcelId) ? ensNameLineHtml(parcelEnsName(parcelId)) : ''}
        ${model ? '' : '<div id="roadMeasurements" hidden></div>'}
    `;

        const previousCopy = container.querySelector('.parcel-info-id');
        const focusedId = global.document.activeElement === previousCopy ? previousCopy?.value : null;
        container.innerHTML = content;
        if (parcelKey) {
            const copyButton = createParcelIdCopyButton(parcelKey, displayId || parcelKey);
            container.prepend(copyButton);
            if (focusedId === parcelKey) copyButton.focus({ preventScroll: true });
        }
        const priceSource = container.querySelector('.parcel-price-source') || global.document.getElementById(priceSourceId);
        if (priceSource) global.EconomicSourceSettings?.renderSource(priceSource, estimate.economicSource, global);
        global.ParcelMeasurements?.prepare(container.querySelector('[data-parcel-measurement-comparison]'), feature, parcelKey,
            model ? 'parcel-panel-' : 'map-parcel-panel-');
        global.PlanningViews?.showParcelEvidence(container, parcelId);
        if (historyHost) renderParcelHistory(feature, historyHost);
    }

    function showParcelInfoPanel(feature) {
        const panel = global.document.getElementById('parcel-info-panel');
        const refreshingHostedParcel = panel?.classList.contains('visible')
            && !!panel.closest?.('#click-stack')
            && resolveParcelId(feature) !== null
            && String(global.selectedParcelId ?? '') === resolveParcelId(feature);
        if (!global.ClickStack.isDriving() && !refreshingHostedParcel) {
            return global.ClickStack.showParcel(feature);
        }
        global.PlanningViews?.select(null);
        bindParcelPanelControls();
        renderParcelHistory(feature);
        const parcelId = parcelIdOf(feature);
        const { parcelKey, identityFeature, identityKind, identityTitle, displayId } = parcelIdentity(feature, parcelId);

        const storage = (typeof global.Proposals !== 'undefined' && global.Proposals.storage) ? global.Proposals.storage : global.proposalStorage;
        const allParcelProposals = storage && typeof storage.getProposalsForParcel === 'function'
            ? storage.getProposalsForParcel(parcelKey)
            : [];
        const parcelProposals = allParcelProposals.slice();
        // Design membership comes from the live fabric. Decision rules and allocations are
        // inspected on the agreements that reference each design's plan.

        let proposalsHtml = tParcel('panel.parcel.proposalsSection.empty', {}, 'No designs');
        const proposalFallbackTitle = tParcel('panel.parcel.proposalsSection.fallbackTitle', {}, 'Design');
        const proposalRoadSuffix = tParcel('panel.parcel.proposalsSection.roadSuffix', {}, ' (Road)');
        const proposalAuthorLabel = tParcel('panel.parcel.proposalsSection.details.author', {}, 'Author:');
        const proposalUnknownAuthor = tParcel('panel.parcel.proposalsSection.details.unknownAuthor', {}, 'Unknown');

        const proposalRecordId = proposal => global.DesignSync?.publishedCid?.(proposal) || proposal.published?.cid || proposal.proposalId || '';
        const proposalRecordBadgeHtml = (id, peers = []) => {
            const value = String(id || '');
            if (!value) return '';
            return `<code class="record-id" title="${escapeHtml(value)}">${escapeHtml(global.RecordLabel.shortId(value, peers))}</code>`;
        };

        if (parcelProposals.length > 0) {
            const recordIds = parcelProposals.map(proposalRecordId).filter(Boolean);
            const proposalItems = parcelProposals.map(proposal => {
                const goalKey = (typeof window.normalizeProposalGoalKey === 'function') ? window.normalizeProposalGoalKey(proposal.goal) : (proposal.goal || '').toLowerCase();
                const isRoadProposal = goalKey === 'road-track' || (!!proposal.roadProposal && goalKey === '');
                const isBuildingProposal = (!isRoadProposal) && (['buildings', 'building(s)', 'single-building', 'parcelBased'].includes(goalKey) || !!proposal.buildingProposal);
                const isStructureProposal = (!isRoadProposal && !isBuildingProposal) && (['park', 'square', 'lake'].includes(goalKey) || !!proposal.structureProposal);
                const mapApplied = (typeof global.isProposalApplied === 'function') ? global.isProposalApplied(proposal) : false;

                // One-hop output provenance: which proposal produced this disposable live piece.
                // It is presentation metadata, not a proposal dependency or ancestry edge.
                const isParcelProducer = parcelProposals.length > 1 && (
                    String(feature?.properties?.producedByProposalId || '') === String(proposal.proposalId)
                );
                const producerPill = isParcelProducer
                    ? `<span class="cb-badge proposal-item-producer-pill" data-i18n-key="panel.parcel.proposalsSection.producerPill">${tParcel('panel.parcel.proposalsSection.producerPill', {}, 'Parcel source')}</span>`
                    : '';

                const proposalTypeKey = (typeof global.getProposalDisplayType === 'function') ? global.getProposalDisplayType(proposal) : (goalKey || 'other');
                const proposalTypeLabel = tParcel(
                    `modal.roadWidth.proposalList.typeLabels.${proposalTypeKey}`,
                    {},
                    typeof global.formatProposalTypeLabel === 'function' ? global.formatProposalTypeLabel(proposalTypeKey) : (proposalTypeKey || proposalFallbackTitle)
                );
                const proposalNameCandidates = [
                    proposal.title,
                    proposal.name,
                    proposal.proposalName,
                    proposal.structureProposal && proposal.structureProposal.name,
                    proposal.buildingProposal && proposal.buildingProposal.name,
                    proposal.roadProposal && proposal.roadProposal.name,
                    proposal.description
                ].map(v => (typeof v === 'string' ? v.trim() : '')).filter(Boolean);
                const proposalTitle = proposalNameCandidates[0] || proposalTypeLabel || proposalFallbackTitle;
                const roadSuffix = isRoadProposal ? proposalRoadSuffix : '';
                const recordId = proposalRecordId(proposal);
                const recordLabel = global.RecordLabel.label(`${proposalTitle}${roadSuffix}`, recordId, recordIds);
                const authorValue = proposal.author || proposal.username || proposalUnknownAuthor;

                const thumbHtml = (typeof global.buildProposalThumbHtml === 'function')
                    ? global.buildProposalThumbHtml(proposal)
                    : '';
                const proposalBody = `
                    <div class="proposal-item-body">
                        <div class="proposal-item-header">
                            <h3 class="proposal-item-title">${global.ParcelSetProposals.pickButtonHtml(escapeHtml(`${proposalTitle}${roadSuffix}`), recordLabel)}${proposalRecordBadgeHtml(recordId, recordIds)}</h3>
                            <div class="proposal-item-badges">
                                <span class="cb-badge">${escapeHtml(proposalTypeLabel)}</span>
                                ${producerPill}
                                ${global.proposalLadderBadgesHtml(proposal, { applied: mapApplied })}
                            </div>
                            ${global.ParcelSetProposals.openButtonHtml(recordLabel)}
                        </div>
                        <div class="proposal-item-details">
                            <span class="proposal-item-label" data-i18n-key="panel.parcel.proposalsSection.details.author">${proposalAuthorLabel}</span> <span class="proposal-author-value">${escapeHtml(authorValue)}</span>
                        </div>
                    </div>
                `;
                return `
                    <article class="proposal-item" data-proposal-id="${escapeHtml(String(proposal.proposalId))}" data-parcel-id="${escapeHtml(String(parcelId))}">
                        ${thumbHtml ? `<div class="proposal-item-row">${thumbHtml}${proposalBody}</div>` : proposalBody}
                    </article>
                `;
            }).join('');

            proposalsHtml = `
            <div class="parcel-proposals-list">
                ${proposalItems}
            </div>
        `;
        }

        const resolveAdLink = () => {
            const api = global?.Parcels?.adParcels || global?.ParcelsAdParcels || {};
            if (typeof api.getAdLink === 'function') {
                const link = api.getAdLink(parcelId);
                if (!link) return null;
                try {
                    const url = new URL(link, window.location.href);
                    return url.toString();
                } catch (_) {
                    return null;
                }
            }
            return null;
        };
        const adLink = resolveAdLink();
        const adButtonHtml = adLink ? `
            <button type="button" class="btn btn-success btn-sm parcel-ad-link-btn"
                onclick="(window.toggleAdActionsDialog || function(){}) (${inlineJsArg(adLink)}); return false;"
                data-i18n-key="panel.parcel.forSale">
                ${tParcel('panel.parcel.forSale', {}, 'For sale')}
            </button>
        ` : '';

        const proposeContent = `
        <div id="parcel-proposal-actions" class="parcel-proposal-actions">
            <div id="parcel-proposal-primary-actions"></div>
        </div>
    `;
        // With nothing here yet, the empty list points to the Propose tab instead of a blank page.
        const proposalsEmptyHtml = `
        <div class="parcel-proposals-empty">
            <p data-i18n-key="panel.parcel.proposalsSection.empty">${tParcel('panel.parcel.proposalsSection.empty', {}, 'No designs on this parcel yet.')}</p>
            <button type="button" class="btn btn-primary btn-sm parcel-proposals-empty-btn" data-i18n-key="parcelMenu.actions.propose"
                onclick="(window.switchParcelTab || function(){})(null, 'propose-tab')">${tParcel('parcelMenu.actions.propose', {}, 'Propose here')}</button>
        </div>
    `;
        // The published proposals this browser holds no copy of are asked from the server and added
        // under the list (ParcelSetProposals.renderPublishedOnly), with the tab's count; once there are
        // enough, the toolbar above both lists searches, filters by type and orders them.
        const proposalsContent = `
        <div class="parcel-set-proposals-toolbar" role="search" hidden></div>
        ${parcelProposals.length > 0 ? proposalsHtml : proposalsEmptyHtml}
        <div class="parcel-published-proposals"></div>
    `;

        const titleElement = global.document.getElementById('parcel-info-title');
        if (titleElement) {
            const broj = feature.properties?.BROJ_CESTICE ?? feature.properties?.broj_cestice;
            const displayParcelId = parcelId;
            const brojValue = broj ? broj.toString() : '';
            const fallbackTitle = tParcel('panel.parcel.title', {}, 'Parcel Info');

            titleElement.removeAttribute('data-i18n-key');
            titleElement.removeAttribute('data-i18n-params');

            const resolvedId = displayId || displayParcelId || brojValue;
            titleElement.textContent = '';
            // A piece on open ground (PARCEL-OPTIONAL.md phase 3) is no cadastral parcel: its id is a
            // proposal-local name, so the title uses its explicit plot role or says "Open ground".
            let groundPiece = false;
            try {
                groundPiece = !!(global.__openGround && global.__openGround.isGroundPiece(identityFeature));
            } catch (_) { groundPiece = false; }
            if (groundPiece && identityKind !== 'plotPiece') {
                titleElement.textContent = tParcel('parcelMenu.groundTitle', {}, 'Open ground');
            } else if (resolvedId) {
                const numberMarker = '__PARCEL_NUMBER__';
                const headerTemplate = tParcel(
                    identityTitle.key,
                    { number: numberMarker },
                    identityTitle.fallback
                ).replace('{{number}}', numberMarker);
                const markerIndex = headerTemplate.indexOf(numberMarker);
                const prefix = markerIndex >= 0 ? headerTemplate.slice(0, markerIndex) : `${headerTemplate} `;
                const suffix = markerIndex >= 0 ? headerTemplate.slice(markerIndex + numberMarker.length) : '';
                const copyHintKey = 'common.copyToClipboard';
                const copyHint = tParcel(copyHintKey, {}, 'Copy to clipboard');

                titleElement.appendChild(global.document.createTextNode(prefix));
                const copyTarget = global.document.createElement('span');
                copyTarget.className = 'parcel-title-id';
                copyTarget.tabIndex = 0;
                copyTarget.setAttribute('role', 'button');
                copyTarget.setAttribute('aria-label', `${copyHint}: ${resolvedId}`);
                copyTarget.title = copyHint;

                const valueElement = global.document.createElement('span');
                valueElement.className = 'parcel-title-id-value';
                valueElement.textContent = resolvedId;
                copyTarget.appendChild(valueElement);

                const copyParcelId = () => {
                    if (typeof global.copyTextWithFeedback === 'function') {
                        global.copyTextWithFeedback(resolvedId);
                    }
                };
                copyTarget.addEventListener('click', copyParcelId);
                copyTarget.addEventListener('keydown', event => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    copyParcelId();
                });
                titleElement.appendChild(copyTarget);
                if (suffix) titleElement.appendChild(global.document.createTextNode(suffix));
            } else {
                titleElement.textContent = fallbackTitle;
            }
        }

        renderParcelMeasurements(global.document.getElementById('info-content'), feature, parcelId);
        global.document.getElementById('selected-parcels-content').innerHTML = '';
        setSelectedParcelsTabCount(0);

        const adContent = global.document.getElementById('parcel-ad-content');
        if (adContent) {
            const parcelAds = global.Parcels?.adParcels || global.ParcelsAdParcels;
            const listing = parcelAds?.getAdLink?.(parcelId);
            let adLink = null;
            if (listing) {
                try { adLink = new URL(listing, global.location.href).toString(); } catch (_) { /* invalid listing */ }
            }
            adContent.hidden = !adLink;
            adContent.innerHTML = adLink ? `
            <button type="button" class="btn btn-success btn-sm parcel-ad-link-btn"
                onclick="(window.toggleAdActionsDialog || function(){}) (${inlineJsArg(adLink)}); return false;"
                data-i18n-key="panel.parcel.forSale">${tParcel('panel.parcel.forSale', {}, 'For sale')}</button>
            <div class="parcel-ad-dialog" id="parcel-ad-dialog" data-ad-link="${escapeHtml(adLink)}" hidden>
                <button type="button" class="btn btn-sm"
                    onclick="window.open(${inlineJsArg(adLink)}, '_blank', 'noopener,noreferrer'); return false;">
                    <i class="fas fa-cart-shopping" aria-hidden="true"></i>
                    <span data-i18n-key="panel.parcel.marketplace">${tParcel('panel.parcel.marketplace', {}, 'Marketplace')}</span>
                </button>
            </div>
            ` : '';
        }
        void global.ParcelOwnershipTab?.show(feature);
        global.document.getElementById('propose-content').innerHTML = proposeContent;
        global.document.getElementById('proposals-content').innerHTML = proposalsContent;
        // Its rows (and the published ones added under them) outline their design on hover and
        // click; each row's arrow opens it (docs/design-language.md, "Object lists").
        global.ParcelSetProposals.bindRows(global.document.getElementById('proposals-content'));
        // Tick boxes + Compare on the listed proposals (proposals/parcel-compare-ui.js).
        if (global.ParcelCompare) global.ParcelCompare.decoratePanelList(global.document.getElementById('proposals-content'), parcelId);
        // The tab count updates ONLY after the list content is in the DOM — updating it earlier
        // let a mid-render exception show "Proposals (1)" over a stale/empty list.
        setProposalsTabCount(parcelProposals.length);
        global.ParcelSetProposals.renderPublishedOnly(
            global.document.querySelector('#proposals-content .parcel-published-proposals'), parcelKey, {
                emptyNote: global.document.querySelector('#proposals-content .parcel-proposals-empty'),
                toolbar: global.document.querySelector('#proposals-content .parcel-set-proposals-toolbar'),
                heldList: global.document.getElementById('proposals-content'),
                onCount: total => setProposalsTabCount(total)
            });
        const renderParcelProposalActions = uiProposals.renderParcelProposalActions || global.renderParcelProposalActions;
        if (typeof renderParcelProposalActions === 'function') {
            renderParcelProposalActions(parcelId);
        }

        applyParcelTranslations(global.document.getElementById('parcel-info-panel'));

        const panelEl = global.document.getElementById('parcel-info-panel');
        setParcelInfoPanelMinimized(panelEl, false);
        panelEl.classList.add('visible');

        global.requestAnimationFrame(() => {
            if (typeof global.CityConfigManager !== 'undefined' &&
                typeof global.CityConfigManager.applyFeatureVisibility === 'function') {
                global.CityConfigManager.applyFeatureVisibility();
            }
        });

        if (typeof global.resetParcelMintStatusState === 'function') {
            global.resetParcelMintStatusState();
        }
        const toolsTabContent = global.document.getElementById('tools-tab');
        if (toolsTabContent && !toolsTabContent.hidden && typeof global.triggerParcelToolsTabActivated === 'function') {
            global.triggerParcelToolsTabActivated();
        }

        if (typeof global.multiParcelSelection !== 'undefined' && global.multiParcelSelection.isActive) {
            const activeTab = panelEl.querySelector('.parcel-tab-btn[aria-selected="true"]')?.dataset.parcelTabId || 'propose-tab';
            global.switchParcelTab(findParcelTabButton(activeTab), activeTab);
        }

        resetMeasureAsRoadButton();
    }

    function resetMeasureAsRoadButton() {
        const button = global.document.getElementById('measureAsRoadButton');
        const measurementsDiv = global.document.getElementById('roadMeasurements');

        if (button) {
            // The Tools tab's icon + label (index.html); measuring writes its progress over them.
            button.innerHTML = `<i class="fas fa-ruler" aria-hidden="true"></i><span data-i18n-key="panel.parcel.actions.measureAsRoad">${tParcel('panel.parcel.actions.measureAsRoad', {}, 'Measure as road')}</span>`;
            button.disabled = false;
        }

        if (measurementsDiv) {
            measurementsDiv.innerHTML = '';
            measurementsDiv.hidden = true;
        }
    }

    function hideParcelInfoPanel({ preserveProposalSelection = false } = {}) {
        global.multiParcelSelection?.clearInfoListHighlight?.();
        const parcelInfoPanel = global.document.getElementById('parcel-info-panel');
        if (parcelInfoPanel) parcelInfoPanel.classList.remove('visible');
        renderParcelHistory(null);
        void global.ParcelOwnershipTab?.show(null);
        if (typeof global.clearRoadVisualization === 'function') {
            global.clearRoadVisualization();
        }

        if (typeof global.resetParcelMintStatusState === 'function') {
            global.resetParcelMintStatusState();
        }

        const previouslySelectedId = global.selectedParcelId ? global.selectedParcelId.toString() : null;
        global.selectedParcelId = null;
        global.window.selectedParcelId = null;
        global.currentParcel = null;
        global.window.currentParcel = null;
        global.currentParcelCoordinates = null;

        if (typeof global.refreshParcelStylesForAppliedProposals === 'function') {
            global.refreshParcelStylesForAppliedProposals();
        } else if (previouslySelectedId && global.LiveParcelFabric?.get?.(previouslySelectedId)) {
            const previousLayer = global.ParcelPresenter?.getLayer?.(previouslySelectedId) || null;
            if (previousLayer) {
                const isRoad = (typeof global.isRoadParcel === 'function') ? global.isRoadParcel(previouslySelectedId) : false;
                previousLayer.setStyle(global.getParcelBaseStyle(previouslySelectedId, { isRoad }));
            }
        }

        try { if (typeof global.clearProposalInfoHoverOverlay === 'function') global.clearProposalInfoHoverOverlay(); } catch (_) { }
        try { if (!preserveProposalSelection && typeof global.clearProposalHighlights === 'function') global.clearProposalHighlights(); } catch (_) { }


        if (typeof global.neighborHighlightActive !== 'undefined' && global.neighborHighlightActive) {
            global.neighborHighlightActive = false;
            const neighborBtn = global.document.getElementById('neighboursButton');
            if (neighborBtn) neighborBtn.setAttribute('aria-pressed', 'false');
            if (typeof global.clearHighlightedNeighbors === 'function') {
                global.clearHighlightedNeighbors();
            }
        }
        if (typeof global.verticesDisplayActive !== 'undefined' && global.verticesDisplayActive) {
            global.verticesDisplayActive = false;
            const verticesBtn = global.document.getElementById('verticesButton');
            if (verticesBtn) verticesBtn.setAttribute('aria-pressed', 'false');
            if (typeof global.clearVertexMarkers === 'function') {
                global.clearVertexMarkers();
            }
        }
    }

    function toggleAdActionsDialog(link) {
        const dialog = document.getElementById('parcel-ad-dialog');
        if (!dialog) return;
        const isVisible = !dialog.hidden;
        if (!isVisible) {
            if (link) {
                dialog.setAttribute('data-ad-link', link);
                const btn = dialog.querySelector('[data-i18n-key="panel.parcel.marketplace"]')?.closest('button');
                if (btn) {
                    btn.onclick = () => {
                        global.open(link, '_blank', 'noopener,noreferrer');
                        return false;
                    };
                }
            }
            dialog.hidden = false;
        } else {
            dialog.hidden = true;
        }
    }

    global.ParcelsUIParcelPanel = {
        showParcelInfoPanel,
        createParcelIdCopyButton,
        renderParcelHistory,
        renderParcelMeasurements,
        setProposalsTabCount,
        setSelectedParcelsTabCount,
        resetMeasureAsRoadButton,
        hideParcelInfoPanel,
        setParcelInfoPanelMinimized
    };

    if (!global.showParcelInfoPanel) global.showParcelInfoPanel = showParcelInfoPanel;
    if (!global.resetMeasureAsRoadButton) global.resetMeasureAsRoadButton = resetMeasureAsRoadButton;
    if (!global.hideParcelInfoPanel) global.hideParcelInfoPanel = hideParcelInfoPanel;
    if (!global.toggleAdActionsDialog) global.toggleAdActionsDialog = toggleAdActionsDialog;
    bindParcelPanelControls();
})(typeof window !== 'undefined' ? window : globalThis);
