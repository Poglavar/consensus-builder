// Shared labeled relationship links and instance choices inside 2D and 3D stack sections.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ClickStackRelations = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    let selectorId = 0;
    const objectList = () => (typeof window !== 'undefined' && window.ObjectList) || require('../ui/object-list.js');
    const recordLabels = win => win?.RecordLabel || require('../ui/record-label.js');
    const namedKinds = new Set(['designs', 'plans', 'agreements']);
    function recordId(instance, kind, win) {
        if (!instance || instance.membershipPlaceholder || !namedKinds.has(kind)) return '';
        return (kind === 'designs' ? win?.DesignSync?.publishedCid?.(instance.proposal || instance) : null)
            || instance.agreement?.published?.cid || instance.published?.cid
            || instance.cid || instance.serverId || instance.id || '';
    }
    function displayName(instance, kind, win) {
        const label = instance?.label || instance?.id || '';
        if (kind !== 'formed' || !instance.feature?.geometry) return label;
        const props = instance.feature.properties || {};
        const role = props.isCorridor ? win.i18n.t(props.isTrack ? 'parcelCompare.corridor.track' : 'parcelCompare.corridor.road') : '';
        const area = Number.isFinite(props.calculatedArea) ? props.calculatedArea : win.turf.area(instance.feature);
        return [label, role, win.CbFormat.formatArea(area)].filter(Boolean).join(' · ');
    }
    function instanceLabel(instance, kind, win, peers = []) {
        return recordLabels(win).label(displayName(instance, kind, win), recordId(instance, kind, win), peers);
    }
    const percent = (share, win) => win.CbFormat.formatPercent(share);
    // A zoning area's name with its share of the selected parcel, and the share without any zone.
    function zoneLabel(instance, win, { rest = true } = {}) {
        const { share, unzoned } = instance?.coverage || {};
        if (instance?.noZone) return win.i18n.t('clickStack.noZone');
        if (!Number.isFinite(share)) return instance?.label || '';
        return [`${instance.label} ${percent(share, win)}`,
            rest && unzoned > 0 && win.i18n.t('clickStack.unzonedShare', { share: percent(unzoned, win) })].filter(Boolean).join(' · ');
    }
    // The same in full sentences, above the zone's own pages.
    function renderCoverage(instance, doc, win) {
        const { share, unzoned, parcel } = instance?.coverage || {};
        if (!Number.isFinite(share)) return null;
        const line = doc.createElement('p');
        line.className = 'click-stack__facts';
        line.setAttribute('data-stack-persistent', '');
        line.textContent = [win.i18n.t('clickStack.zoneCoverage', { zone: instance.label, share: percent(share, win), parcel }),
            unzoned > 0 && win.i18n.t('clickStack.unzonedCoverage', { share: percent(unzoned, win) })].filter(Boolean).join(' ');
        return line;
    }
    function recordTime(instance, kind, win) {
        if (!instance || instance.membershipPlaceholder || !namedKinds.has(kind)) return null;
        const proposal = instance.proposal;
        const candidates = [proposal?.authoredAt, proposal?.createdAt, instance.agreement?.createdAt,
            instance.content?.createdAt, instance.createdAt, instance.publishedAt];
        for (const candidate of candidates) {
            const at = Date.parse(candidate);
            if (!Number.isFinite(at)) continue;
            const date = new Date(at);
            return { dateTime: date.toISOString(), label: date.toLocaleString(win?.i18n?.getLocale?.(), { dateStyle: 'short', timeStyle: 'medium' }) };
        }
        return null;
    }
    // A design is on the map when its own record's root flag says so (proposals/status.js isApplied).
    // A design this browser holds no record of is not applied; nothing else is consulted.
    function designApplied(instance, win) {
        // This browser's own copy says whether it is on the map; a record read from elsewhere
        // (a plan's published member) carries no such state.
        const record = (instance?.id != null ? win?.proposalStorage?.getProposal?.(instance.id) : null) || instance?.proposal;
        return record?.applied === true;
    }
    function appliedLabel(win) {
        const key = 'common.lifecycle.applied';
        const text = win?.i18n?.t?.(key);
        return text && text !== key ? text : 'Applied';
    }
    // The lifecycle badge the design lists already use (proposals/list-ui.js proposalLadderBadgesHtml).
    function appliedBadge(doc, win) {
        const badge = doc.createElement('span');
        badge.className = 'cb-badge cb-badge--applied';
        const icon = doc.createElement('i');
        icon.className = 'fas fa-check';
        icon.setAttribute('aria-hidden', 'true');
        badge.append(icon, ` ${appliedLabel(win)}`);
        return badge;
    }
    function selectedLabel(value, instance, kind, win, peers) {
        const doc = value.ownerDocument;
        const name = doc.createElement('span');
        name.className = 'click-stack__selector-name';
        const title = doc.createElement('span');
        title.className = 'click-stack__selector-title';
        title.textContent = instance?.label || instance?.id || '';
        name.appendChild(title);
        const stamp = recordTime(instance, kind, win);
        if (stamp) {
            const time = doc.createElement('time');
            time.className = 'click-stack__selector-time';
            time.dateTime = stamp.dateTime;
            time.textContent = stamp.label;
            name.appendChild(time);
        }
        const id = recordId(instance, kind, win);
        value.replaceChildren(name, ...(id ? [recordLabels(win).badge(doc, id, peers)] : []),
            ...(kind === 'designs' && designApplied(instance, win) ? [appliedBadge(doc, win)] : []));
    }
    const keys = Object.freeze({
        memberPlans: 'memberPlans', includedDesigns: 'includedDesigns',
        createdBy: 'createdBy', formedFrom: 'formedFrom', formedParcels: 'formedParcels',
        affectsParcels: 'affectsParcels', designsOnParcel: 'designsOnParcel', affectedBy: 'affectedBy',
        designParcels: 'designParcels'
    });

    function translate(key, win) {
        return win?.i18n?.t?.(`clickStackRelations.${key}`) || key;
    }

    // Presentation follows the authored goal, never a title or the selected physical object.
    function designType(instance, win) {
        const proposal = instance?.proposal || instance;
        const goal = win?.resolveProposalGoalKey?.(proposal) || proposal?.goal;
        const tones = { 'as-is': 'neutral', park: 'success', square: 'warning', lake: 'info', station: 'info',
            single: 'primary', buildings: 'primary', row: 'primary', parcelBased: 'primary',
            'urban-rule': 'primary', 'road-track': 'warning', 'parcel-layout': 'info',
            'ownership-transfer': 'warning' };
        if (!Object.hasOwn(tones, goal)) return null;
        const label = win?.getProposalDisplayTypeLabel?.(proposal) || win?.ProposalDesignGoals?.get(goal)?.label;
        if (!label) return null;
        const badge = win?.getProposalGoalBadge?.(['row', 'parcelBased'].includes(goal) ? 'single' : goal);
        const icon = goal === 'road-track' ? (win?.isTrackProposal?.(proposal) ? '🛤️' : '🛣️') : badge?.text;
        return { goal, label, icon: icon || '📐', tone: tones[goal] };
    }

    function renderDesignType(instance, doc, win) {
        const type = designType(instance, win);
        if (!type || !doc) return null;
        const pill = doc.createElement('span');
        pill.className = `cb-badge cb-badge--${type.tone} proposal-type-badge`;
        pill.dataset.designGoal = type.goal;
        const icon = doc.createElement('span');
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = type.icon;
        const label = doc.createElement('span');
        label.textContent = type.label;
        pill.append(icon, label);
        return pill;
    }

    // A group with tabs (a design's formed and input parcels): one tab per group, each showing its
    // own strip. The tabs switch here, so both stacks (2D and 3D) get them without wiring.
    function renderTabs(group, doc, win) {
        const choices = doc.createElement('div');
        choices.className = 'click-stack__choices click-stack__choices--tabs';
        choices.dataset.kind = group.kind || '';
        choices.setAttribute('role', 'group');
        choices.setAttribute('aria-label', translate(keys[group.relation] || group.relation, win));
        const tablist = doc.createElement('div');
        tablist.className = 'cb-tabs cb-tabs--fill';
        tablist.setAttribute('role', 'tablist');
        const panels = group.tabs.map((tab, index) => {
            const id = `click-stack-relation-${++selectorId}`;
            const button = doc.createElement('button');
            button.type = 'button';
            button.className = 'cb-tab';
            button.id = `${id}-tab`;
            button.setAttribute('role', 'tab');
            button.setAttribute('aria-controls', id);
            button.setAttribute('aria-selected', index === 0 ? 'true' : 'false');
            button.textContent = `${translate(`${keys[tab.relation] || tab.relation}Tab`, win)} (${tab.count})`;
            tablist.appendChild(button);
            const panel = renderGroup({ ...tab, tabs: null }, doc, win);
            panel.id = id;
            panel.setAttribute('role', 'tabpanel');
            panel.setAttribute('aria-labelledby', button.id);
            panel.hidden = index !== 0;
            panel.querySelector('.click-stack__relation-label')?.remove();
            button.addEventListener('click', () => {
                [...tablist.children].forEach(other => other.setAttribute('aria-selected', other === button ? 'true' : 'false'));
                panels.forEach(other => { other.hidden = other !== panel; });
                win.CbTabs?.sync(tablist);
            });
            return panel;
        });
        win.CbTabs?.bind(tablist);
        choices.append(tablist, ...panels);
        return choices;
    }

    function renderGroup(group, doc, win) {
        if (!group || !doc) return null;
        if (Array.isArray(group.tabs) && group.tabs.length) return renderTabs(group, doc, win);
        const choices = doc.createElement('div');
        choices.className = 'click-stack__choices';
        choices.dataset.kind = group.kind || '';
        choices.setAttribute('role', 'group');
        const label = doc.createElement('span');
        choices.dataset.itemCount = String((group.instances || []).filter(instance => !instance.membershipPlaceholder).length);
        label.className = 'click-stack__relation-label';
        label.textContent = group.label || translate(keys[group.relation] || group.relation, win);
        choices.setAttribute('aria-label', label.textContent);
        const strip = doc.createElement('div');
        strip.className = 'click-stack__strip';
        // An item highlights its object (hover, focus, click) and never navigates; its own open
        // button takes the stack to the object (docs/click-stack.md, "Object lists").
        const peers = (group.instances || []).map(instance => recordId(instance, group.kind, win));
        for (const instance of group.instances || []) {
            const name = displayName(instance, group.kind, win);
            const item = doc.createElement('span');
            item.className = 'click-stack__link';
            const chip = doc.createElement('button');
            chip.type = 'button';
            chip.className = 'btn click-stack__chip';
            const chipLabel = doc.createElement('span');
            chipLabel.className = 'click-stack__chip-label';
            chipLabel.textContent = name;
            chip.appendChild(chipLabel);
            const id = recordId(instance, group.kind, win);
            if (id) chip.appendChild(recordLabels(win).badge(doc, id, peers));
            // An applied design says so in the chip and in its accessible names.
            const applied = group.kind === 'designs' && designApplied(instance, win) ? appliedLabel(win) : '';
            if (applied) chip.appendChild(appliedBadge(doc, win));
            chip.title = [name, applied, id].filter(Boolean).join(' · ');
            const itemLabel = [instanceLabel(instance, group.kind, win, peers), applied].filter(Boolean).join(' · ');
            chip.setAttribute('aria-label', itemLabel);
            chip.dataset.action = 'preview';
            chip.dataset.kind = group.kind || '';
            chip.dataset.id = instance.id ?? '';
            chip.setAttribute('aria-pressed', 'false');
            const open = objectList().openButton(doc, itemLabel, win, { className: 'click-stack__open' });
            open.dataset.action = 'related';
            open.dataset.kind = group.kind || '';
            open.dataset.id = instance.id ?? '';
            item.append(chip, open);
            strip.appendChild(item);
        }
        choices.append(label, strip);
        return choices;
    }

    // The object a related item names: a peer in its own section, else a member of the selected
    // object (a plan's designs, which are read without being imported).
    function relatedInstance(stack, kind, id, selectedOf) {
        const section = stack?.sections?.find(entry => entry.kind === kind);
        return section?.instances.find(instance => String(instance.id) === String(id))
            || selectedOf(stack, stack?.selectedKind)?.members?.find(member => String(member.id) === String(id))
            || null;
    }

    // Hover and keyboard focus show an item's object; a click keeps it shown (pressed) until it is
    // clicked again or the stack highlights a section anew (ObjectList). `show(kind, id, { pinned })`
    // draws one object; `restore()` draws the section's own highlight again.
    function bindPreview(container, { show, restore }) {
        const chipOf = item => item.querySelector('[data-action="preview"]');
        return objectList().bind(container, {
            item: '.click-stack__link',
            keyOf: item => { const chip = chipOf(item); return chip ? `${chip.dataset.kind}\n${chip.dataset.id}` : null; },
            pressed: chipOf,
            show: (key, { pinned }) => { const [kind, id] = key.split('\n'); show(kind, id, { pinned }); },
            restore
        });
    }

    function designOptionLabel(instance, win, plans = [], peers = []) {
        const name = instance.label || instance.id || '';
        const type = designType(instance, win);
        const proposal = instance.proposal || instance;
        const cid = instance.cid || win?.DesignSync?.publishedCid?.(proposal);
        const current = win?.NamedPlans?.current;
        const memberships = plans.filter(plan => !plan.membershipPlaceholder && cid
            && (plan.membershipDesignCid === cid || (plan.designCids || plan.content?.designCids || []).includes(cid)));
        if (cid && current?.content?.designCids.includes(cid)) memberships.push({ label: current.content.title, cid: current.cid });
        const planIds = memberships.map(plan => plan.cid || plan.id);
        const names = [...new Set(memberships.map(plan => recordLabels(win).label(plan.label || plan.title, plan.cid || plan.id, planIds)).filter(Boolean))];
        return [type && type.label !== name ? type.label : '', instanceLabel(instance, 'designs', win, peers),
            recordTime(instance, 'designs', win)?.label,
            designApplied(instance, win) ? appliedLabel(win) : '',
            names.length ? `${translate('memberPlans', win)} ${names.join(', ')}` : ''].filter(Boolean).join(' · ');
    }

    function permittedOptionKind(item) {
        if (item?.assessment?.meaning === 'zoning-area' || item?.areas?.length) return item.landBasis === 'zone' ? 'planningViews.governmentPlanPlot' : 'planningViews.zoningArea';
        return item?.volumes?.length ? 'planningViews.sourceProposal' : null;
    }

    function updateSelector(section, container, win, plans = []) {
        let select = container.querySelector('.click-stack__selector');
        if (!section.multi) { select?.closest('.click-stack__selector-wrap')?.remove(); return; }
        if (!select) {
            const wrapper = renderSelector(section, container.ownerDocument, win, plans);
            if (wrapper) container.insertBefore(wrapper, container.firstChild);
            return;
        }
        if (select.dataset.kind !== section.kind) return;
        const ids = section.instances.map(instance => String(instance.id));
        const peers = section.instances.map(instance => recordId(instance, section.kind, win));
        if (select.children.length !== ids.length || [...select.children].some((option, index) => option.value !== ids[index])) {
            select.replaceChildren(...ids.map(id => { const option = container.ownerDocument.createElement('option'); option.value = id; return option; }));
        }
        [...select.children].forEach((option, index) => {
            const instance = section.instances[index];
            const kindKey = ['permittedArea', 'permitted'].includes(section.kind) && permittedOptionKind(instance.item);
            option.textContent = section.kind === 'designs' ? designOptionLabel(instance, win, plans, peers)
                : [kindKey && win?.i18n?.t?.(kindKey), instance.coverage ? zoneLabel(instance, win, { rest: false }) : instanceLabel(instance, section.kind, win, peers),
                    recordTime(instance, section.kind, win)?.label].filter(Boolean).join(' · ');
            option.title = recordId(instance, section.kind, win);
        });
        select.selectedIndex = Number.isInteger(section.selectedIndex) ? section.selectedIndex : 0;
        const value = container.querySelector('.click-stack__selector-value');
        const instance = section.instances[select.selectedIndex];
        if (value) selectedLabel(value, instance, section.kind, win, peers);
    }

    function renderSelector(section, doc, win, plans = []) {
        if (!section?.multi || !doc) return null;
        const id = `click-stack-selector-${++selectorId}`;
        const wrap = doc.createElement('label');
        wrap.className = 'click-stack__selector-wrap';
        wrap.htmlFor = id;
        const caption = doc.createElement('span');
        caption.id = `${id}-label`;
        caption.className = 'click-stack__selector-label';
        const captions = { designs: 'chooseDesign', built: 'chooseBuilding', parcels: 'inspectionParcels', formed: 'chooseParcel',
            plans: 'choosePlan', agreements: 'chooseAgreement', permittedArea: 'chooseInstance', permitted: 'choosePermitted' };
        caption.textContent = translate(captions[section.kind] || 'chooseInstance', win);
        const select = doc.createElement('select');
        select.id = id;
        select.className = 'click-stack__selector';
        select.setAttribute('aria-labelledby', caption.id);
        select.dataset.action = 'instance';
        select.dataset.kind = section.kind || '';
        (section.instances || []).forEach(instance => {
            const option = doc.createElement('option');
            option.value = String(instance.id ?? '');
            select.appendChild(option);
        });
        wrap.appendChild(caption);
        if (namedKinds.has(section.kind)) {
            const field = doc.createElement('span');
            field.className = 'click-stack__selector-field';
            const value = doc.createElement('span');
            value.className = 'click-stack__selector-value';
            value.setAttribute('aria-hidden', 'true');
            const arrow = doc.createElement('i');
            arrow.className = 'click-stack__selector-arrow fas fa-chevron-down';
            arrow.setAttribute('aria-hidden', 'true');
            field.append(select, value, arrow);
            wrap.appendChild(field);
            select.addEventListener('change', () => {
                const selected = section.instances.find(instance => String(instance.id) === select.value);
                selectedLabel(value, selected, section.kind, win, section.instances.map(instance => recordId(instance, section.kind, win)));
            });
        } else wrap.appendChild(select);
        updateSelector(section, wrap, win, plans);
        return wrap;
    }

    // Share publishes a design this browser holds (sharing-routes.js shareSingleProposal) and opens
    // its link; a published one held elsewhere only has its link shared. One not published yet reads
    // Publish… until it is. A design that cannot be published yet keeps it disabled, with the reason
    // as its title.
    function renderDesignShare(instance, doc, win) {
        const share = doc.createElement('button');
        share.type = 'button';
        share.className = 'btn btn-share-proposal';
        share.dataset.designAction = 'share';
        const shareIcon = doc.createElement('i');
        shareIcon.setAttribute('aria-hidden', 'true');
        const shareLabel = doc.createElement('span');
        const held = win.proposalStorage?.getProposal?.(instance.id) || null;
        const label = published => {
            shareIcon.className = published ? 'fas fa-share-alt' : 'fas fa-upload';
            shareLabel.textContent = published ? (win?.i18n?.t?.('panel.proposal.actions.share') || 'Share')
                : (win?.i18n?.t?.('panel.proposal.actions.publish') || 'Publish…');
        };
        label(!held || !!win.DesignSync.publishedCid(held));
        share.append(shareIcon, shareLabel);
        const refusal = held && !win.DesignSync.publishedCid(held) ? win.ProposalPublishTerms.publishRefusal(held) : null;
        if (refusal) {
            share.disabled = true;
            share.title = refusal.message;
        }
        share.addEventListener('click', () => win.BusyControl.track(share, async () => {
            if (held) {
                const shared = await win.shareSingleProposal(held);
                if (shared) label(true);
                return shared;
            }
            if (!instance.serverId) return null;
            const link = win.DesignSync.designLink([instance.serverId], { city: instance.proposal?.city || null });
            return win.ShareDialog.open({ kind: 'design', title: instance.proposal?.title || instance.label || '', link, published: false });
        }).catch(error => win.showStyledAlert(error.message)));
        return share;
    }

    // The design card's actions, above its panel: Add to plan (PlanDialog.addDesign) and Download, and
    // Share where the panel under it has none (`share`: the 3D views; the map's design panel carries
    // its own). A published design this browser holds no copy of is imported first, as opening it does.
    function renderDesignActions(instance, doc, win, { share: withShare = false } = {}) {
        if (!instance || !doc) return null;
        const actions = doc.createElement('div');
        actions.className = 'cb-actions click-stack__actions click-stack__actions--design';
        if (withShare) actions.appendChild(renderDesignShare(instance, doc, win));
        const add = doc.createElement('button');
        add.type = 'button';
        add.className = 'btn btn-add-to-plan';
        add.dataset.designAction = 'add-to-plan';
        const icon = doc.createElement('i');
        icon.className = 'fas fa-list';
        icon.setAttribute('aria-hidden', 'true');
        const label = doc.createElement('span');
        label.textContent = win?.i18n?.t?.('planDialog.addToPlan') || 'Add to plan';
        add.append(icon, label);
        add.addEventListener('click', () => win.BusyControl.track(add, async () => {
            let key = instance.id;
            if (!win.proposalStorage.getProposal(key) && instance.serverId) {
                const proposal = await win.DesignSync.importDesign(await win.DesignSync.fetchDesign(instance.serverId));
                key = win.getProposalKey(proposal) || proposal.proposalId;
            }
            return win.PlanDialog.addDesign(key);
        }));
        actions.appendChild(add);
        // Download: the design as a file; one this browser holds no copy of is fetched, not stored.
        const download = doc.createElement('button');
        download.type = 'button';
        download.className = 'btn';
        download.dataset.designAction = 'download';
        const downloadIcon = doc.createElement('i');
        downloadIcon.className = 'fas fa-download';
        downloadIcon.setAttribute('aria-hidden', 'true');
        const downloadLabel = doc.createElement('span');
        downloadLabel.textContent = win?.i18n?.t?.('common.download') || 'Download';
        download.append(downloadIcon, downloadLabel);
        download.addEventListener('click', () => win.BusyControl.track(download, async () => {
            const record = win.proposalStorage.getProposal(instance.id) || (instance.serverId
                ? { ...win.DesignSync.localDesignFromRow(await win.DesignSync.fetchDesign(instance.serverId), { apiBase: win.DesignSync.apiBase() }), proposalId: instance.serverId }
                : null);
            if (record) win.PlanFileUI.design(record);
        }).catch(error => win.showStyledAlert(error.message)));
        actions.appendChild(download);
        return actions;
    }

    return Object.freeze({ designType, designOptionLabel, renderDesignType, renderGroup, relatedInstance, bindPreview,
        renderSelector, updateSelector, renderDesignActions, zoneLabel, renderCoverage });
});
