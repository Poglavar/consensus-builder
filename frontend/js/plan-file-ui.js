// File actions use the share panel's explicit membership. Import parks drafts in one atomic
// mutation, including their local plan membership; before it, each design's site is bound to the
// city's parcels by the index (POST /designs/binding, derived, nothing stored). No publication.
// Lists (lists-panel.js) offers Import and Imported on each tab through importFile and imported.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.PlanFileUI = api.browser(root);
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';
    const PREFIX = 'ugt-imported-plan:';
    // An agreement read from a file is marked here by its local id, so Imported agreements lists it.
    const AGREEMENT_PREFIX = 'ugt-imported-agreement:';
    // A design read from a file is stored under a `file-` id (PlanFile.importInto).
    const IMPORTED_DESIGN = /^file-/;
    function browser(win) {
        const doc = win.document;
        const recordLabel = () => win.RecordLabel || (typeof require === 'function' ? require('./ui/record-label.js') : null);
        const t = (key, fallback, params) => win.getProposalI18nHelper()(`planFile.${key}`, fallback, params);
        const error = (e, code = 'plan-open-failed') => {
            const diagnostic = win.AppDiagnostics?.report(e, { code, context: { surface: 'plan-file' } });
            win.showStyledAlert(diagnostic?.message || 'The plan action could not finish. Please retry.');
        };
        const observe = (operation, options, action) => win.AppDiagnostics
            ? win.AppDiagnostics.run(operation, { ...options, context: { surface: 'plan-file', ...options.context } }, action) : action();
        // A download is named after its plan or design: "Riverside blocks" -> riverside-blocks.ugt.json.
        const fileStem = title => win.FileDownload.fileStem(title, 'plan');
        const download = (text, name, type) => win.FileDownload.save(win, text, name, type);
        const dataUrlOf = data => {
            let binary = '';
            for (let i = 0; i < data.byteLength; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192));
            return 'data:model/gltf-binary;base64,' + win.btoa(binary);
        };
        async function fetchModel(raw) {
            // A device-only model is embedded from this browser's storage (DeviceModels).
            if (win.DeviceModels.isDeviceModel(raw)) {
                const row = await win.DeviceModels.load(raw);
                if (!row) throw new Error(t('modelElsewhere', 'A model is kept on another device. The plan file was not created.'));
                if (row.bytes > win.PlanFile.MAX_BYTES / 2) throw new Error(t('modelLarge', 'The model is too large for a portable plan file.'));
                return dataUrlOf(new Uint8Array(await row.blob.arrayBuffer()));
            }
            const url = new URL(win.resolveBackendAssetUrl(raw), win.location.href);
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(t('modelUrl', 'The model URL cannot be downloaded safely.'));
            const response = await win.fetch(url.href, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000) });
            if (!response.ok) throw new Error(t('modelFailed', 'A model could not be downloaded. The plan file was not created.'));
            if (Number(response.headers.get('content-length')) > win.PlanFile.MAX_BYTES / 2) throw new Error(t('modelLarge', 'The model is too large for a portable plan file.'));
            const reader = response.body.getReader(), chunks = [];
            let size = 0;
            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    size += value.byteLength;
                    if (size > win.PlanFile.MAX_BYTES / 2) throw new Error(t('modelLarge', 'The model is too large for a portable plan file.'));
                    chunks.push(value);
                }
            } finally { await reader.cancel(); }
            const data = new Uint8Array(size);
            let offset = 0;
            for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
            return dataUrlOf(data);
        }
        // `designsOnly`: a design file (or a plan file read on the Designs tab) adds its designs and
        // keeps no imported plan. `edited`: a CityJSON file whose city objects were changed elsewhere.
        function review(file, { designsOnly = false, edited = false } = {}) {
            return new Promise(resolve => {
                const body = doc.createElement('div');
                const summary = doc.createElement('p');
                summary.textContent = designsOnly
                    ? t('designPreview', '“{{title}}”: {{count}} designs. Import adds them as local, unapplied drafts. Existing work stays in place. No agreement, ownership or signature is imported.', { title: file.plan.title, count: file.designs.length })
                    : t('preview', '“{{title}}”: {{count}} designs. Import adds local, unapplied drafts and saves this plan’s membership and view. Existing work stays in place. No agreement, ownership or signature is imported.', { title: file.plan.title, count: file.designs.length });
                const list = doc.createElement('ul');
                const designIds = file.designs.map(row => row.cid || '');
                file.designs.forEach(({ cid, content }) => {
                    const item = doc.createElement('li');
                    item.textContent = recordLabel().label(content.title || content.goal, cid, designIds);
                    if (cid) item.title = cid;
                    list.appendChild(item);
                });
                const location = doc.createElement('p');
                location.textContent = t('location', 'Saved location (latitude, longitude, zoom): {{at}}', { at: file.plan.view.at });
                body.append(summary, location, list);
                if (edited) {
                    const note = doc.createElement('p');
                    note.textContent = t('cityjsonEdited', 'The buildings and spaces in this CityJSON file differ from the plan it carries. Import reads the carried plan, so changes made in other tools are not imported.');
                    body.prepend(note);
                }
                const modal = win.showSimpleShareModal({ title: designsOnly ? t('reviewDesigns', 'Review design file') : t('review', 'Review plan file'), body,
                    autoCloseActions: false, onClose: () => resolve(false), actions: [
                        { id: 'cancel', label: t('cancel', 'Cancel'), onClick: m => { resolve(false); m.close(); } },
                        { id: 'import', label: t('importDrafts', 'Import as drafts'), primary: true, onClick: m => { resolve(true); m.close(); } }
                    ] });
                if (!modal) resolve(false);
            });
        }
        // The site a design binds: its authored site, else the union of its footprint's polygons.
        function siteOf(content) {
            if (content.site) return content.site;
            const parts = win.__footprintParts.footprintParts(content);
            if (parts.invalid || parts.approximate || !parts.polygons.length) return null;
            return parts.polygons.reduce((out, shape) => out ? win.turf.union(out, win.turf.feature(shape)) : win.turf.feature(shape), null).geometry;
        }
        // What the index binds each design's site to, read with the design's own parcel source when
        // the file names one. A design whose binding cannot be read is imported unbound, as before.
        async function bindingsFor(file) {
            const base = String(win.resolveBackendBaseUrl ? win.resolveBackendBaseUrl() : win.getBackendBase()).replace(/\/$/, '');
            const out = {}, queue = [...file.designs];
            const one = async row => {
                try {
                    const site = siteOf(row.content);
                    if (!site) return;
                    const context = win.CityConfigManager.getParcelContext(site, row.content.city);
                    const sourceId = file.designSources[row.cid]?.sourceId;
                    const response = await win.fetch(`${base}/designs/binding`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ site, toleranceM: row.content.toleranceM, ...context, ...(sourceId ? { parcelSourceId: sourceId } : {}) }) });
                    const payload = await response.json().catch(() => null);
                    if (!response.ok || !payload?.binding) throw new Error(payload?.error || `The server answered ${response.status}.`);
                    out[row.cid] = payload.binding;
                } catch (bindError) {
                    console.warn(`[${new Date().toISOString()}] [PlanFileUI] ${row.cid} imported unbound: its site could not be bound`, bindError);
                }
            };
            await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => { while (queue.length) await one(queue.shift()); }));
            return out;
        }
        async function commitImport(file, { keepPlan = true } = {}) {
            win.PlanFile.validate(file);
            const bindings = await bindingsFor(file);
            return observe('import', { entity: 'plan', planKey: win.Cid.cidOfObject(file.plan), code: 'plan-import-failed' }, () => win.ProposalManager.runParcelMutation('import-plan-file', null, options => {
                const context = options._parcelMutation;
                const plan = win.PlanFile.importInto(file, context.proposals, { bindings });
                if (keepPlan) {
                    context.storage.setItem(PREFIX + plan.cid, JSON.stringify(plan));
                    const planKey = `plan:${plan.cid}`;
                    // Keep the portable-import receipt for Imported, but expose only the bound
                    // named-plan shape to Lists. An existing canonical row may carry publication
                    // metadata; the import receipt must not replace or downgrade it.
                    if (!context.storage.getItem(planKey)) {
                        const members = plan.memberIds.map(id => context.proposals.getProposal(id));
                        if (members.some(member => !member)) throw new Error(t('missingMembers', 'Some imported designs were removed from this device. Import the file again to restore them.'));
                        const snapshot = win.PlanComposition.bind(plan, members);
                        context.storage.setItem(planKey, JSON.stringify(snapshot));
                    }
                }
                return plan;
            }, { _mapMutation: false }));
        }
        async function openPlan(plan) {
            const members = plan.memberIds.map(id => win.proposalStorage.getProposal(id)).filter(Boolean);
            if (members.length !== plan.memberIds.length) throw new Error(t('missingMembers', 'Some imported designs were removed from this device. Import the file again to restore them.'));
            const snapshot = await win.PlanWorkspace.resolve(plan, members);
            return win.PlanDialog.details(snapshot);
        }
        // What was read from files on this device, per Lists tab: [{ title, id, open }].
        function importedRows(kind) {
            if (kind === 'designs') return win.proposalStorage.getAllProposals().filter(record => IMPORTED_DESIGN.test(String(record.proposalId)))
                .map(record => ({ title: record.title || record.name || win.i18n.t('planDialog.untitledDesign'), id: record.published?.cid || record.cid || record.proposalId, open: () => {
                    win.MapShell?.closeSheets(); return win.openListedProposal(record, record.proposalId, 'details');
                } }));
            const rows = [];
            win.PersistentStorage.forEach((raw, key) => {
                key = String(key);
                if (kind === 'plans' && key.startsWith(PREFIX)) {
                    try {
                        const plan = JSON.parse(raw);
                        if (!win.PlanRecord.validate(plan.content) && Array.isArray(plan.memberIds)) rows.push({ title: plan.content.title, id: plan.published?.cid || plan.cid, open: () => openPlan(plan) });
                    } catch (_) { /* leave an invalid local entry untouched */ }
                }
                if (kind === 'agreements' && key.startsWith(AGREEMENT_PREFIX)) {
                    const agreement = win.AgreementStore.get(key.slice(AGREEMENT_PREFIX.length));
                    if (agreement) rows.push({ title: agreement.title || win.i18n.t('agreement.panel.untitled'), id: agreement.published?.cid || agreement.id, open: () => {
                        win.MapShell?.closeSheets(); return win.AgreementPanel.open(agreement.id);
                    } });
                }
            });
            return rows;
        }
        const IMPORTED_TEXT = {
            designs: [['importedDesigns', 'Imported designs'], ['noImportedDesigns', 'No designs have been imported on this device.']],
            plans: [['importedPlans', 'Imported plans'], ['noImports', 'No plans have been imported on this device.']],
            agreements: [['importedAgreements', 'Imported agreements'], ['noImportedAgreements', 'No agreements have been imported on this device.']]
        };
        function imported(kind) {
            const rows = importedRows(kind), [title, empty] = IMPORTED_TEXT[kind];
            const ids = rows.map(row => row.id);
            const body = doc.createElement('div'); body.className = 'plan-file-imported';
            if (!rows.length) body.textContent = t(...empty);
            const modal = win.showSimpleShareModal({ title: t(...title), body, actions: [] });
            for (const row of rows) {
                const button = doc.createElement('button'); button.type = 'button'; button.className = 'btn';
                button.textContent = row.title;
                if (row.id) button.append(' ', recordLabel().badge(doc, row.id, ids));
                button.addEventListener('click', () => { modal.close(); Promise.resolve().then(row.open).catch(e => error(e)); });
                body.appendChild(button);
            }
        }
        function actionIcon(button, name) {
            const icon = doc.createElement('i'); icon.className = `fas fa-${name}`;
            icon.setAttribute('aria-hidden', 'true'); button.prepend(icon);
        }
        // ---- planning application: what the design or plan would send in its jurisdiction's format ----
        const number = value => new Intl.NumberFormat(win.i18n?.getLocale?.() || 'en', { maximumFractionDigits: 0 }).format(value);
        const ATTACHMENT_LABELS = { 'sitePlan.proposed': ['sitePlan', 'Proposed site plan'], visualisations: ['visualisations', '3D views of the design'] };
        // The preview of `model` (PlanningApplicationPreview.preview) for the design or plan `title`.
        function showApplication(model, title, { plan }) {
            const at = key => `application.${key}`;
            const body = doc.createElement('div'); body.className = 'plan-application';
            const paragraph = (text, className = '') => { const p = doc.createElement('p'); p.textContent = text; if (className) p.className = className; body.appendChild(p); return p; };
            paragraph(t(at(plan ? 'introPlan' : 'introDesign'), plan
                ? 'This is what the council would receive from this plan as a planning application in the {{format}} format, used by {{systems}}.'
                : 'This is what the council would receive from this design as a planning application in the {{format}} format, used by {{systems}}.',
            { format: model.target.format, systems: (model.target.systems || []).join(', ') }));
            const list = doc.createElement('dl'); list.className = 'plan-application-figures';
            const row = (key, fallback, value) => {
                const term = doc.createElement('dt'); term.textContent = t(at(key), fallback);
                const detail = doc.createElement('dd'); detail.textContent = value; detail.dataset.applicationFigure = key;
                list.append(term, detail);
            };
            const unknown = t(at('notStated'), 'Not stated by the design');
            const m2 = value => value === null ? unknown : t(at('squareMetres'), '{{value}} m²', { value: number(value) });
            row('redLine', 'Red line (site boundary)', model.redLine ? m2(model.redLine.areaM2) : t(at('noSite'), 'No site drawn'));
            row('floorArea', 'New floor area', m2(model.figures.grossFloorAreaM2));
            row('homes', 'Homes (estimated from floor area)', model.figures.homes === null ? unknown : number(model.figures.homes));
            row('buildings', 'Buildings', number(model.figures.buildings));
            row('tallest', 'Tallest building', model.figures.tallestStoreys === null ? unknown
                : t(at('storeys'), '{{count}} storeys', { count: number(model.figures.tallestStoreys) }));
            row('openSpace', 'Open space', model.figures.openSpaceM2 === null ? unknown : m2(model.figures.openSpaceM2));
            body.appendChild(list);
            const heading = doc.createElement('h3'); heading.textContent = t(at('attachments'), 'Drawings attached'); body.appendChild(heading);
            const files = doc.createElement('ul'); files.className = 'plan-application-attachments';
            model.attachments.forEach(id => { const item = doc.createElement('li'); item.textContent = ATTACHMENT_LABELS[id] ? t(at(ATTACHMENT_LABELS[id][0]), ATTACHMENT_LABELS[id][1]) : id; files.appendChild(item); });
            body.appendChild(files);
            if (model.link) {
                const p = paragraph(t(at('link'), 'Permanent link, so officers and the public see the design itself:') + ' ');
                const a = doc.createElement('a'); a.className = 'cb-link'; a.href = model.link; a.textContent = model.link; a.target = '_blank'; a.rel = 'noopener';
                p.appendChild(a);
            } else paragraph(t(at(plan ? 'publishPlan' : 'publishDesign'), plan ? 'Publish the plan to give the application a permanent link.' : 'Publish the design to give the application a permanent link.'));
            const sending = paragraph(t(at('sending'), 'Sending it to the council directly is switched on once the council connects its system.') + ' ');
            const contact = doc.createElement('a'); contact.className = 'cb-link'; contact.href = '/feedback.html';
            contact.textContent = t(at('contact'), 'Ask for it for your council'); contact.target = '_blank'; contact.rel = 'noopener';
            sending.appendChild(contact);
            const boundary = win.PlanningApplicationPreview.boundaryFeature(model, title);
            win.showSimpleShareModal({ title: t(at('title'), 'Planning application'), body, actions: [
                ...(boundary ? [{ label: t(at('downloadRedLine'), 'Download red line (GeoJSON)'), keepOpen: true,
                    onClick: () => download(JSON.stringify(boundary, null, 2) + '\n', `${fileStem(title)}.red-line.geojson`, 'application/geo+json') }] : []),
                { label: t(at('close'), 'Close'), primary: true }
            ] });
        }
        // The planning application entry, added once the city's jurisdiction has a submission target.
        async function addApplicationEntry({ button, getRecords, getTitle, getCity, getLink, plan }) {
            const target = await win.PlanningRestrictionFeed?.submissionTarget?.(getCity());
            if (!target) return;
            button(t('application.entry', 'Planning application ({{format}})', { format: target.format }), () => {
                const unite = features => features.slice(1).reduce((union, feature) => win.__parcelArrangement.clipWith(win.turf, 'union', union, feature, { site: 'planning-application' }) || union, features[0]);
                const model = win.PlanningApplicationPreview.preview({ records: structuredClone(getRecords()), target, link: getLink(),
                    siteOf: record => win.__siteBinding.siteOf(record, { turf: win.turf }), unite, areaOf: geometry => win.__planYield.geometryAreaM2(geometry) });
                showApplication(model, getTitle(), { plan });
            }, 'planning-application', 'file-signature');
        }
        let crsFieldCounter = 0;
        function buildCrsControl({ getRecords, getView, getCity }) {
            const registry = win.ExportCrs;
            if (!registry || typeof registry.optionsFor !== 'function') return null;
            let records = [], view = null;
            try { records = getRecords() || []; } catch (_) { records = []; }
            try { view = getView() || null; } catch (_) { view = null; }
            const centroid = registry.centroidOfRecords(records, view);
            const cityManager = win.CityConfigManager;
            let cityConfig = null;
            try {
                if (centroid && typeof cityManager?.getCityConfigAt === 'function') cityConfig = cityManager.getCityConfigAt(centroid[1], centroid[0]);
                if (!cityConfig && typeof cityManager?.getCityConfig === 'function') cityConfig = cityManager.getCityConfig(getCity());
                if (!cityConfig && typeof cityManager?.getCurrentCityConfig === 'function') cityConfig = cityManager.getCurrentCityConfig();
            } catch (_) { cityConfig = null; }
            const options = registry.optionsFor({
                lng: centroid ? centroid[0] : undefined,
                lat: centroid ? centroid[1] : undefined,
                countryCode: registry.countryCodeOf(cityConfig),
                datasetCrs: cityConfig?.projection?.datasetCrs || null,
                datasetDefinition: cityConfig?.projection?.definition || null
            });
            if (!options.length) return null;
            const id = `plan-file-crs-${++crsFieldCounter}`;
            const row = doc.createElement('div'); row.className = 'plan-file-crs';
            const label = doc.createElement('label'); label.className = 'plan-file-crs__label'; label.htmlFor = id;
            label.textContent = t('crsLabel', 'GIS coordinate system');
            const select = doc.createElement('select'); select.id = id; select.className = 'plan-file-crs__select';
            select.dataset.planFileCrs = '1';
            const defaultOpt = doc.createElement('option'); defaultOpt.value = 'default';
            defaultOpt.textContent = t('crsDefault', 'Default (WGS 84 / UTM)');
            select.appendChild(defaultOpt);
            const byCode = new Map();
            options.forEach(entry => {
                byCode.set(String(entry.code), entry);
                const opt = doc.createElement('option');
                opt.value = String(entry.code);
                opt.textContent = entry.label;
                select.appendChild(opt);
            });
            select.value = 'default';
            row.append(label, select);
            return { row, select, selected: () => byCode.get(String(select.value)) || null };
        }
        // `extras`: further downloads, [{ label, hook, make: () => ({ text, name, type }) }].
        // `getCity` and `getLink` (the permanent address, or null) feed the planning application entry.
        function controls({ getRecords = null, getView = () => win.MapShare.capture(win), getTitle = () => 'My plan', getSources = () => ({}), getSchedule = () => null, extras = [],
            getCity = () => win.CityConfigManager?.getCurrentCityId?.(), getLink = () => null, plan = false, report = null } = {}) {
            const group = doc.createElement('div'); group.className = 'plan-file-controls';
            let busy = false;
            const buttons = [];
            const crsControl = getRecords ? buildCrsControl({ getRecords, getView, getCity }) : null;
            if (crsControl) group.appendChild(crsControl.row);
            const setBusy = active => {
                busy = active;
                buttons.forEach(c => { c.disabled = active; });
                if (crsControl) crsControl.select.disabled = active;
            };
            const button = (label, action, hook, icon = 'download') => {
                const b = doc.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = label;
                b.dataset.planFileAction = hook;
                actionIcon(b, icon);
                b.addEventListener('click', async () => {
                    if (busy) return;
                    setBusy(true);
                    try { await win.BusyControl.track(b, async () => {
                        await new Promise(win.requestAnimationFrame);
                        return observe('export', { entity: 'file', code: 'plan-export-failed', context: { format: hook } }, action);
                    }); } catch (e) { error(e, 'plan-export-failed'); }
                    finally { setBusy(false); }
                });
                buttons.push(b); group.appendChild(b); return b;
            };
            if (getRecords) {
                const make = () => win.PlanFile.create(structuredClone(getRecords()), { title: getTitle(), view: structuredClone(getView()), schedule: getSchedule(), designSources: getSources(), fetchModel });
                const suffixFor = crs => crs ? `-epsg${crs.code}` : '';
                button(t('json', 'Download editable plan'), async () => download(win.PlanFile.stringify(await make()), `${fileStem(getTitle())}.ugt.json`, 'application/json'), 'json');
                button(t('geojson', 'Download GeoJSON'), () => {
                    const crs = crsControl ? crsControl.selected() : null;
                    const geoOptions = crs
                        ? { title: getTitle(), view: structuredClone(getView()), crs, proj4: win.proj4 }
                        : { title: getTitle(), view: structuredClone(getView()) };
                    return download(JSON.stringify(win.PlanFile.geojsonRecords(structuredClone(getRecords()), geoOptions), null, 2) + '\n', `${fileStem(getTitle())}${suffixFor(crs)}.geojson`, 'application/geo+json');
                }, 'geojson');
                // CityJSON beside our own files: buildings, roads and spaces as city objects, the plan file inside (city-json-export.js).
                button(t('cityjson', 'Download CityJSON'), async () => {
                    await win.ensureOptionalTool('cityJson');
                    const crs = crsControl ? crsControl.selected() : null;
                    const exportOptions = crs ? { proj4: win.proj4, crs } : { proj4: win.proj4 };
                    download(JSON.stringify(win.CityJsonExport.fromPlanFile(await make(), exportOptions)) + '\n', `${fileStem(getTitle())}${suffixFor(crs)}.city.json`, 'application/city+json');
                }, 'cityjson');
            }
            if (report) button(win.getProposalI18nHelper()('agreement.record.print', 'Print or save as PDF'), async () => {
                await win.ensureOptionalTool('designReport');
                return win.DesignReport.print(report);
            }, 'print-design', 'print');
            extras.forEach(extra => button(extra.label, () => { const file = extra.make(); download(file.text, file.name, file.type); }, extra.hook));
            if (getRecords) addApplicationEntry({ button, getRecords, getTitle, getCity, getLink, plan }).catch(e => error(e, 'plan-export-failed'));
            return group;
        }
        // Read one chosen file into this device: on the Plans tab a plan file (kept as an imported
        // plan), on the Designs tab a design or plan file (its designs only), on the Agreements tab an
        // agreement file. A CityJSON file we wrote reads back as the plan file it carries; another
        // CityJSON or CityGML city model is refused here, since its buildings import into a design
        // through the building editors' Upload footprints.
        // Resolves once the import is done, cancelled or refused; a refusal is shown.
        async function importFile(kind, file) {
            let format = kind === 'agreements' ? 'agreement' : 'json';
            const note = outcome => win.AppDiagnostics?.event('import', outcome, { entity: 'file', context: { surface: 'plan-file', format } });
            try {
                let parsed, edited = false;
                try {
                    if (file.size > win.PlanFile.MAX_BYTES) throw new Error(t('tooLarge', 'Plan files are limited to 32 MiB.'));
                    const text = await file.text();
                    if (kind === 'agreements') parsed = win.AgreementFile.parse(text);
                    // Only a city model loads the optional CityJSON tool (city-model-reader.js reads
                    // CityJSON as {"type":"CityJSON"} and CityGML as XML); an ordinary plan file does not.
                    else if (!/^\s*</.test(text) && !/"type"\s*:\s*"CityJSON"/.test(text)) parsed = win.PlanFile.parse(text);
                    else {
                        await win.ensureOptionalTool('cityJson');
                        const carried = win.CityJsonExport.readBack(text, { proj4: win.proj4 });
                        if (carried) { format = 'cityjson'; parsed = carried.file; edited = carried.edited; }
                        else if (win.CityModelReader.readCityModel(text)) {
                            format = 'city-model'; note('failure');
                            win.CbDialog.alert(t('cityModelNoPlan', 'This city model carries no plan from this site. To use its buildings, open a design in the Freeform editor and choose Upload footprints.'));
                            return;
                        } else parsed = win.PlanFile.parse(text);
                    }
                } catch (e) {
                    note('failure');
                    const crs = win.CityModelReader?.crsErrorMessage(e, win.i18n);
                    if (crs) { win.CbDialog.alert(crs); return; }
                    throw e;
                }
                const designsOnly = kind === 'designs';
                if (!await (kind === 'agreements' ? reviewAgreement(parsed) : review(parsed, { designsOnly, edited }))) { note('cancelled'); return; }
                if (kind === 'agreements') {
                    const agreement = await importAgreement(parsed);
                    win.updateShowProposalsButton?.(); win.refreshProposalsLayer?.();
                    win.showSimpleShareModal({ title: t('agreementImported', 'Agreement imported'), body: t('agreementImportedBody', 'The agreement and its plan’s designs are saved here as drafts. Apply the plan’s designs to read its land.'),
                        actions: [{ label: win.getProposalI18nHelper()('common.openAgreement', 'Open agreement'), primary: true, onClick: () => Promise.resolve(win.AgreementPanel.open(agreement.id)).catch(e => error(e)) }] });
                    return;
                }
                const plan = await commitImport(parsed, { keepPlan: !designsOnly });
                win.updateShowProposalsButton?.(); win.refreshProposalsLayer?.();
                if (designsOnly) {
                    win.showEphemeralMessage(t('designsImported', 'Designs imported as local drafts: {{count}}', { count: plan.memberIds.length }), 5000, 'success');
                    return;
                }
                win.showSimpleShareModal({ title: t('imported', 'Plan imported'), body: t('importedBody', 'The designs are saved as local drafts. Open the imported plan to review its members, download it again or publish a link.'),
                    actions: [{ label: t('open', 'Open imported plan'), primary: true, onClick: () => Promise.resolve().then(() => openPlan(plan)).catch(e => error(e)) }] });
            } catch (e) { error(e, 'plan-import-failed'); }
        }
        // The download controls of one resolved plan (PlanWorkspace.resolve): its members as they are
        // in that exact revision, its view, schedule and sources.
        function planControls(row, { getRow = () => row } = {}) {
            return controls({ getRecords: () => win.PlanComposition.localRecords(getRow(), { apiBase: win.DesignSync.apiBase() }),
                getView: () => getRow().content.view, getTitle: () => getRow().content.title, getSources: () => getRow().designSources || {},
                getSchedule: () => getRow().content.schedule || null, plan: true,
                getCity: () => getRow().content.view?.city || win.CityConfigManager?.getCurrentCityId?.(),
                getLink: () => getRow().published && getRow().cid ? `${win.location.origin}/plans/${getRow().cid}` : null });
        }
        // Download a plan ({ cid, content }, or a stored row) or a design as a file, from any surface.
        async function plan(record, members = []) {
            const row = await win.PlanWorkspace.resolve(record, members);
            win.showSimpleShareModal({ title: t('plan', 'Download plan'), body: planControls(row), actions: [] });
        }
        // A road also downloads as its OSM document (Road → Import reads it back) and a parcel layout
        // as its plots (the layout editor's Upload GeoJSON reads them back).
        const EXTRA_LABELS = { 'road-osm': ['roadOsm', 'Download road for import (OSM)'], 'road-osm-xml': ['roadOsmXml', 'Download road for JOSM or SUMO (OSM XML)'], 'layout-plots': ['layoutPlots', 'Download plots (GeoJSON)'] };
        function design(record) {
            const title = () => record.title || 'My design';
            const extras = win.DesignFileExports.downloadsFor(record).map(file => ({ label: t(...EXTRA_LABELS[file.id]), hook: file.id,
                make: () => ({ text: file.text, name: fileStem(title()) + file.suffix, type: file.type }) }));
            const cid = () => win.DesignSync.publishedCid(record);
            win.showSimpleShareModal({ title: t('design', 'Download design'), body: controls({ getRecords: () => [record], getTitle: title, extras, report: record,
                getCity: () => record.city || win.CityConfigManager?.getCurrentCityId?.(),
                getLink: () => cid() ? `${win.location.origin}/designs/${cid()}` : null }), actions: [] });
        }
        // ---- agreements: the terms with the plan file of their plan (agreement-file.js) ----------
        // Download one agreement, stored or published (`designs`: a published one's fetched designs).
        async function downloadAgreement(record, designs = []) {
            if (!record?.plan) throw new Error(t('agreementNoPlan', 'This agreement has no plan yet, so it cannot be downloaded.'));
            return observe('export', { entity: 'file', code: 'plan-export-failed', context: { format: 'agreement' } }, async () => {
                const row = await win.PlanWorkspace.resolve(record.plan, designs);
                const cidMap = {};
                const planFile = await win.PlanFile.create(structuredClone(win.PlanComposition.localRecords(row, { apiBase: win.DesignSync.apiBase() })), {
                    title: row.content.title, view: structuredClone(row.content.view), schedule: row.content.schedule || null,
                    designSources: row.designSources || {}, fetchModel, cidMap });
                const file = win.AgreementFile.create(record, planFile, cidMap);
                return download(win.AgreementFile.stringify(file), `${win.FileDownload.fileStem(record.title || row.content.title, 'agreement')}.ugt-agreement.json`, 'application/json');
            });
        }
        function reviewAgreement(file) {
            return new Promise(resolve => {
                const body = doc.createElement('p');
                body.textContent = t('agreementPreview', '“{{title}}”: an agreement over the plan “{{plan}}” with {{count}} designs. Import adds the designs as local, unapplied drafts and the agreement as a local draft. It is not proposed or published, and no vote or signature is imported.',
                    { title: file.agreement.title || file.planFile.plan.title, plan: file.planFile.plan.title, count: file.planFile.designs.length });
                const modal = win.showSimpleShareModal({ title: t('reviewAgreement', 'Review agreement file'), body,
                    autoCloseActions: false, onClose: () => resolve(false), actions: [
                        { id: 'cancel', label: t('cancel', 'Cancel'), onClick: m => { resolve(false); m.close(); } },
                        { id: 'import', label: t('importDrafts', 'Import as drafts'), primary: true, onClick: m => { resolve(true); m.close(); } }
                    ] });
                if (!modal) resolve(false);
            });
        }
        // The plan's designs arrive as drafts (one mutation, as a plan file import), then the agreement
        // is stored under a new id over them.
        async function importAgreement(file) {
            const checked = win.AgreementFile.validate(file);
            const plan = await commitImport(checked.planFile);
            const agreement = win.AgreementStore.save(win.AgreementFile.localAgreement(checked, plan, { id: win.AgreementRecord.newId() }));
            win.PersistentStorage.setItem(AGREEMENT_PREFIX + agreement.id, '1');
            return agreement;
        }
        return { controls, planControls, plan, design, review, commitImport, openPlan, downloadAgreement, importAgreement, importFile, imported, importedRows };
    }
    return { PREFIX, browser };
});
