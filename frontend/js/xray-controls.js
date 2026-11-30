// X-ray's controls, one set on the page whichever view shows X-ray (the 3D model view, three-mode.js,
// or the 2D map, xray-2d.js): the row in the planning sheet's Floor plans section (the X-ray button,
// the Access of estimated layouts and the summary note, index.html), the bar on the map (Proposed /
// Built, the apartments button, the open storey ▲ select ▼, ×), the note under the bar (too far for
// apartments, or a design not applied here) and the apartments panel. The view on screen attaches
// itself with use(view) and receives the controls' events; release(view) hides what it showed. The
// element ids (three-xray-*, three-mode-xray, three-apartment-*) predate X-ray on the 2D map.
(function (win) {
    'use strict';
    const doc = win.document;
    let view = null, rowParts = null, barParts = null;

    // A view: { toggle(), scope(scope), access(value), step(delta), storey(level), apartments(), close(),
    //   zoomIn(), choose(key), closePanel(), linkFor(unit), floor(level), floorHover(level) }.
    const send = (name, ...args) => view?.[name]?.(...args);

    // The row is markup (index.html), translated with the page; its listeners are added once.
    function row() {
        if (rowParts) return rowParts;
        const button = doc.getElementById('three-mode-xray');
        if (!button) return null;
        const accessSelect = doc.getElementById('three-mode-suggested-access');
        rowParts = { row: button.closest('.three-mode-xray-row'), button, accessSelect,
            accessControl: accessSelect.closest('.three-mode-suggested-access'), note: doc.getElementById('three-mode-xray-note') };
        button.addEventListener('click', () => send('toggle'));
        accessSelect.addEventListener('change', () => send('access', accessSelect.value));
        return rowParts;
    }

    // Gives a new element its id, class, text, accessible name and title.
    function dress(node, { id, className, text, label, title } = {}) {
        if (node.tagName === 'BUTTON') node.type = 'button';
        if (id) node.id = id;
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        if (label) node.setAttribute('aria-label', label);
        if (title) node.title = title;
        return node;
    }

    // The bar, the note under it and the apartments panel: built the first time a view shows X-ray,
    // in the language the page has by then.
    function bar(t) {
        if (barParts) return barParts;
        const name = t('threeMode.controls.xray', 'X-ray');
        const toolbar = dress(doc.createElement('div'), { id: 'three-xray-toolbar', className: 'three-xray-toolbar', label: name });
        toolbar.setAttribute('role', 'group');
        toolbar.hidden = true;
        const scopeRow = dress(doc.createElement('div'), { className: 'three-xray-row three-xray-row--scope' });
        scopeRow.appendChild(dress(doc.createElement('span'), { className: 'three-xray-label', text: name }));
        const scopeButtons = {};
        for (const scope of ['proposed', 'built']) {
            const button = dress(doc.createElement('button'), { id: `three-xray-${scope}`, className: 'btn',
                text: scope === 'built' ? t('threeMode.parcelPanel.built', 'Built') : t('threeMode.parcelPanel.proposed', 'Proposed') });
            button.addEventListener('click', () => win.BusyControl.track(button, () => send('scope', scope)));
            scopeButtons[scope] = button;
            scopeRow.appendChild(button);
        }
        // The open storey: ▲ / storey / ▼ (and Page Up / Page Down). Shown while floor plans are up close.
        const storeyName = t('threeMode.controls.storeyPicker', 'Open storey');
        const storeyControl = dress(doc.createElement('div'), { className: 'three-xray-storey', label: storeyName,
            title: t('threeMode.controls.storeyPickerTooltip', 'The storey X-ray opens buildings at; with a building chosen, only that building. Page Up and Page Down move it.') });
        storeyControl.setAttribute('role', 'group');
        const stepButton = (delta, text, label) => {
            const button = dress(doc.createElement('button'), { className: 'btn three-xray-storey__step', text, label, title: label });
            button.addEventListener('click', () => send('step', delta));
            return button;
        };
        const upButton = stepButton(1, '▲', t('threeMode.controls.storeyUp', 'One storey up'));
        const downButton = stepButton(-1, '▼', t('threeMode.controls.storeyDown', 'One storey down'));
        const storeySelect = dress(doc.createElement('select'), { id: 'three-mode-floor-cutaway', className: 'three-xray-storey__select', label: storeyName });
        storeySelect.addEventListener('change', () => send('storey', Number(storeySelect.value)));
        storeyControl.append(upButton, storeySelect, downButton);
        // The apartments panel's button: shown while a building's apartments are up close; the
        // panel's × folds the panel into it and it opens the panel again.
        const apartmentsButton = dress(doc.createElement('button'), { id: 'three-xray-apartments', className: 'btn three-xray-apartments' });
        apartmentsButton.hidden = true;
        apartmentsButton.setAttribute('aria-controls', 'three-apartment-panel');
        const icon = dress(doc.createElement('i'), { className: 'fas fa-table-cells' });
        icon.setAttribute('aria-hidden', 'true');
        apartmentsButton.appendChild(icon);
        apartmentsButton.addEventListener('click', () => send('apartments'));
        const closeName = t('threeMode.controls.closeXray', 'Close X-ray');
        const closeButton = dress(doc.createElement('button'), { id: 'three-xray-close', className: 'btn three-xray-close', text: '×', label: closeName, title: closeName });
        closeButton.addEventListener('click', () => {
            win.BusyControl.track(closeButton, () => send('close'));
            doc.getElementById('planning-views-button')?.focus();
        });
        scopeRow.appendChild(closeButton);
        const detailRow = dress(doc.createElement('div'), { className: 'three-xray-row three-xray-row--detail' });
        detailRow.append(apartmentsButton, storeyControl);
        const main = dress(doc.createElement('div'), { className: 'three-xray-main' });
        main.append(scopeRow, detailRow);

        const zoomNote = dress(doc.createElement('p'), { id: 'three-xray-zoom-note', className: 'three-xray-zoom-note' });
        zoomNote.setAttribute('role', 'status');
        zoomNote.hidden = true;
        const zoomIn = dress(doc.createElement('button'), { id: 'three-xray-zoom-in', className: 'cb-link', text: t('threeMode.controls.xrayZoomIn', 'Zoom in') });
        zoomIn.addEventListener('click', () => send('zoomIn'));
        const zoomPart = dress(doc.createElement('span'), { className: 'three-xray-note__zoom' });
        zoomPart.append(dress(doc.createElement('span'), { text: t('threeMode.controls.xrayZoomNote', 'Apartments are not visible at this zoom.') }), ' ', zoomIn);
        // Keep the unapplied message out of textContent while hidden so copying the zoom note never copies it.
        const unappliedPart = dress(doc.createElement('span'), { className: 'three-xray-note__unapplied', text: '' });
        unappliedPart.dataset.text = t('threeMode.controls.xrayNotApplied',
            "This design's apartments can't be shown here: the design is not applied to this map. To share an apartment, use Copy link in X-ray, not the address bar.");
        unappliedPart.hidden = true;
        zoomNote.append(zoomPart, unappliedPart);
        const progress = dress(doc.createElement('span'), { className: 'three-xray-progress', label: name });
        progress.setAttribute('role', 'progressbar');
        progress.hidden = true;
        toolbar.append(main, zoomNote, progress);
        doc.body.append(toolbar);

        const setBusy = busy => {
            const active = Boolean(busy);
            progress.hidden = !active;
            toolbar.classList.toggle('is-busy', active);
            toolbar.setAttribute('aria-busy', String(active));
        };

        let panel = null;
        const getPanel = () => panel ??= win.ThreeApartmentPanel?.create({
            translate: t,
            onChoose: key => send('choose', key),
            onClose: () => send('closePanel'),
            linkFor: unit => send('linkFor', unit) ?? null,
            onFloor: level => send('floor', level),
            onFloorHover: level => send('floorHover', level)
        });
        barParts = { toolbar, scopeButtons, storeyControl, storeySelect, upButton, downButton, apartmentsButton, closeButton,
            zoomNote, zoomIn, zoomPart, unappliedPart, progress, setBusy, get panel() { return getPanel(); } };
        return barParts;
    }

    // The view now on screen takes the controls' events; the one before it lets them go.
    function use(next) {
        if (view === next) return;
        if (view) release(view);
        view = next;
    }

    // Hides what `released` showed, when it is the view attached.
    function release(released) {
        if (view !== released) return;
        view = null;
        if (rowParts) {
            rowParts.button.setAttribute('aria-pressed', 'false');
            rowParts.accessControl.hidden = true;
            rowParts.note.textContent = '';
            rowParts.note.hidden = true;
        }
        if (barParts) {
            barParts.toolbar.hidden = true;
            barParts.zoomNote.hidden = true;
            barParts.unappliedPart.hidden = true;
            barParts.unappliedPart.textContent = '';
            barParts.setBusy(false);
            barParts.apartmentsButton.hidden = true;
            barParts.panel?.hide();
        }
    }

    // The crowdfunding rounds offering apartments of a shareable building (ApartmentRound, loaded with
    // the agreement panel's funding scripts on first use), or null: nothing to read yet or here.
    // `onChange` hears when the scripts have arrived and whenever the rounds change.
    let fundingScripts = null;
    const waitingForScripts = new Set();
    function roundsFor(building, onChange) {
        const city = win.CityConfigManager?.getCurrentCityId?.();
        if (!city || !win.BuildingUnitLinks.apartmentLocator(building) || !win.AgreementPanel?.loadFundingScripts) return null;
        if (!win.ApartmentRound) {
            waitingForScripts.add(onChange);
            fundingScripts ??= win.AgreementPanel.loadFundingScripts().then(() => {
                const waiting = [...waitingForScripts];
                waitingForScripts.clear();
                waiting.forEach(call => call());
            }, error => {
                console.error(`[${new Date().toISOString()}] [XrayControls] the apartment round scripts could not be loaded`, error);
                fundingScripts = null;
                waitingForScripts.clear();
            });
            return null;
        }
        return win.ApartmentRound.buildingRounds({ city, xrayBuilding: building, onChange });
    }

    // An existing building's own floor model ({ footprint, floorPlans }, GET /buildings/floor-model), for
    // a 3D block its cell marks `floorPlansAvailable` ({ city, source }); null when it has none. Built
    // X-ray reads it in either view.
    async function floorModel(marker, buildingId, signal) {
        const base = typeof win.getBackendBase === 'function' ? win.getBackendBase() : '';
        const params = new URLSearchParams({ city: marker.city, source: marker.source, buildingId: String(buildingId) });
        const response = await win.fetch(`${base}/buildings/floor-model?${params}`, { signal, headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.json();
        return body?.model?.floorPlans ? body.model : null;
    }

    win.XrayControls = { row, bar, use, release, current: () => view, open: options => send('open', options), roundsFor, floorModel };
})(window);
