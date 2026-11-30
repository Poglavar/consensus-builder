// Shared Built / Permitted / Proposed measurements table.  Both the map parcel panel and the
// 3D Design panel pass their measurements explicitly, so moving between panels cannot leave a
// price comparison wired to the figures from the last panel that rendered.
(function (global) {
    'use strict';

    const FLOOR_HEIGHT_M = 3.5;
    const COLUMN_KEYS = ['built', 'planned', 'proposed'];
    const MONEY_ROWS = ['value', 'totalCost', 'profit', 'constructionCost', 'devCharge', 'acquisitionCost', 'saleTax', 'taxReclaimed'];
    const priceStates = new Map();

    function translate(key, fallback, params) {
        const api = global.i18n;
        if (api && typeof api.t === 'function') {
            try {
                const translated = api.t(key, params || {});
                if (translated !== key) return translated;
            } catch (_) { /* use the authored fallback */ }
        }
        return fallback;
    }

    function htmlEscape(value) {
        if (typeof global.escapeHtml === 'function') return global.escapeHtml(value);
        return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
    }

    function finite(value) {
        return typeof value === 'number' && Number.isFinite(value);
    }

    function pricesFor(location) {
        const fresh = global.CityMoney.currentFloorAreaPrices(location);
        const key = `${fresh.currency}|${fresh.sourceKey}`;
        let prices = priceStates.get(key);
        if (!prices) {
            // Slider mutations are intentionally local to this source/rate set.  CityMoney returns
            // new sliders for each read, so retaining one here keeps a visitor's assumptions while
            // they switch between the 2D and 3D versions of the same comparison.
            prices = fresh;
            priceStates.set(key, prices);
        }
        return prices;
    }

    function labels(parcel) {
        return {
            built: translate('threeMode.parcelPanel.built', 'Built'),
            planned: parcel ? translate('panel.parcel.measurements.permitted', 'Permitted') : translate('threeMode.parcelPanel.planned', 'Planned'),
            proposed: translate('threeMode.parcelPanel.proposed', 'Proposed'),
            volume: translate('threeMode.parcelPanel.volume', 'Volume'),
            floorArea: translate('threeMode.parcelPanel.floorArea', 'Floor area'),
            value: translate('threeMode.parcelPanel.value', 'Value'),
            constructionCost: translate('threeMode.parcelPanel.constructionCost', 'Construction cost'),
            devCharge: translate('economicSources.devCharge', 'Development charge'),
            allInCost: translate('threeMode.parcelPanel.allInCost', 'All-in cost'),
            costDetails: parcel ? translate('panel.parcel.measurements.costs', 'Value and costs') : translate('threeMode.parcelPanel.costDetails', 'Cost details'),
            acquisitionCost: translate('threeMode.parcelPanel.acquisitionCost', 'Acquisition (land or buildings, the higher)'),
            saleTax: translate('threeMode.parcelPanel.saleTaxCost', 'Sale tax'),
            taxReclaimed: translate('threeMode.parcelPanel.taxReclaimed', 'Tax reclaimed on construction'),
            profit: translate('threeMode.parcelPanel.profit', 'Profit'),
            profitNote: translate('threeMode.parcelPanel.profitNote', 'Profit = value − all-in cost: construction, development charge, acquisition (each plot at its land value or the value of what stands on it, whichever is higher), and sale tax less any reclaimed on construction'),
            floorNote: translate('threeMode.parcelPanel.floorNote', '@ {{h}} m/storey', { h: FLOOR_HEIGHT_M }),
            unavailable: translate('panel.parcel.measurements.unavailable', 'Unavailable'),
            conditional: parcel
                ? 'Permitted is what the rules grant; {{floorArea}} more needs: {{condition}}'
                : translate('threeMode.parcelPanel.plannedConditional', 'Planned is what the rules grant; {{floorArea}} more needs: {{condition}}'),
            amountsIn: translate('threeMode.parcelPanel.amountsIn', 'amounts in {{currency}}')
        };
    }

    function missingText(parcel, L) {
        return parcel ? L.unavailable : '—';
    }

    function measurementCell(value, unit, parcel, L) {
        if (!finite(value)) return missingText(parcel, L);
        if (unit === 'area') return global.CbFormat.formatArea(value);
        return `${global.CbFormat.formatNumber(Math.round(value), { maxFractionDigits: 0 })} m³`;
    }

    function sliderHtml(idPrefix, role, labelRole, price, settable, metric) {
        const id = `${idPrefix}${role}`;
        const unavailable = !finite(price?.perSqm);
        return `
            <label for="${id}" class="parcel-panel-slider-label" data-role="${labelRole}"></label>
            <input id="${id}" type="range" class="parcel-panel-price-slider" data-role="${role}" aria-describedby="${id}-source"
                min="${price.min}" max="${price.max}" step="${price.step}" value="${unavailable ? price.min : price.perSqm}"${unavailable && !settable ? ' disabled' : ''}>
            <p id="${id}-source" class="economic-source-note" data-price-source="${metric}"></p>`;
    }

    function html(metrics, { location = null, parcel = false, idPrefix = null } = {}) {
        const m = metrics || {};
        const L = labels(parcel);
        const prices = pricesFor(location);
        const sliderIdPrefix = idPrefix || (parcel ? 'parcel-measurement-' : 'parcel-panel-');
        const unavailable = column => !m[column];
        const columnLabel = column => column === 'planned' ? L.planned : L[column];
        const header = COLUMN_KEYS.map(column => `<th scope="col"${unavailable(column) ? ' class="is-unavailable"' : ''}>${htmlEscape(columnLabel(column))}</th>`).join('');
        const metricRow = (label, field, unit) => `<tr><th scope="row">${htmlEscape(label)}</th>${COLUMN_KEYS.map(column => {
            const value = m[column] && m[column][field];
            return `<td${unavailable(column) ? ' class="is-unavailable"' : ''}>${measurementCell(value, unit, parcel, L)}</td>`;
        }).join('')}</tr>`;
        const moneyRow = (label, key, hint = '') => `<tr><th scope="row"${hint ? ` title="${htmlEscape(hint)}"` : ''}>${htmlEscape(label)}</th>${COLUMN_KEYS.map(column => `<td data-cell="${key}:${column}"${unavailable(column) ? ' class="is-unavailable"' : ''}>${missingText(parcel, L)}</td>`).join('')}</tr>`;
        const conditional = m.planned && m.planned.conditional;
        const conditionalNote = conditional
            ? `<p class="parcel-panel-note">${htmlEscape(translate(parcel ? 'panel.parcel.measurements.permittedConditional' : 'threeMode.parcelPanel.plannedConditional', L.conditional, {
                floorArea: global.CbFormat.formatArea(conditional.floorArea), condition: conditional.condition
            }))}</p>`
            : '';
        const head = `<thead><tr><th scope="col"></th>${header}</tr></thead>`;
        const valueRows = moneyRow(L.value, 'value') + moneyRow(L.allInCost, 'totalCost') + moneyRow(L.profit, 'profit', L.profitNote);
        const floorArea = metricRow(L.floorArea, 'floorArea', 'area');
        const volume = metricRow(L.volume, 'volume', 'volume');
        const table = `<table class="parcel-panel-table">${head}<tbody>
                ${parcel ? floorArea + volume : volume + floorArea + valueRows}
            </tbody></table>`;
        const costRows = `<table class="parcel-panel-table">${parcel ? head : ''}<tbody>
                ${parcel ? valueRows : ''}
                ${moneyRow(L.constructionCost, 'constructionCost')}
                ${moneyRow(L.devCharge, 'devCharge')}
                ${moneyRow(L.acquisitionCost, 'acquisitionCost')}
                ${moneyRow(L.saleTax, 'saleTax')}
                ${prices.construction.taxIncluded ? moneyRow(L.taxReclaimed, 'taxReclaimed') : ''}
            </tbody></table>`;
        const sliders = `
            ${sliderHtml(sliderIdPrefix, 'sale-slider', 'sale-label', prices.sale, false, 'sale')}
            ${sliderHtml(sliderIdPrefix, 'construction-slider', 'construction-label', prices.construction, false, 'construction')}
            ${sliderHtml(sliderIdPrefix, 'charge-slider', 'charge-label', prices.devCharge, true, 'devCharge')}
            ${sliderHtml(sliderIdPrefix, 'land-slider', 'land-label', prices.land, true, 'land')}
            ${sliderHtml(sliderIdPrefix, 'tax-slider', 'tax-label', prices.saleTax, true, 'saleTax')}`;
        const details = `<details class="${parcel ? 'parcel-measurement-costs' : 'parcel-panel-cost-details'}">
            <summary>${htmlEscape(L.costDetails)}</summary>
            ${costRows}
            ${parcel ? `<p class="parcel-panel-note">${htmlEscape(L.floorNote)} · ${htmlEscape(translate('threeMode.parcelPanel.amountsIn', L.amountsIn, { currency: prices.currency }))}</p>${sliders}` : ''}
        </details>`;
        // Design retains the former placement: cost details collapse independently from the price
        // assumptions. Parcel measurements put the entire financial model behind one disclosure.
        if (!parcel) {
            return `${table}${details}${conditionalNote}
                <p class="parcel-panel-note">${htmlEscape(L.floorNote)} · ${htmlEscape(translate('threeMode.parcelPanel.amountsIn', L.amountsIn, { currency: prices.currency }))}</p>${sliders}`;
        }
        return `${table}${conditionalNote}${details}`;
    }

    function renderValueComparison(panel, state) {
        const { metrics, location, plots, parcelCount, parcelFloorAreas, parcel } = state;
        const prices = pricesFor(location);
        const floorAreas = Object.fromEntries(COLUMN_KEYS.map(column => [column, metrics?.[column]?.floorArea ?? null]));
        const comparison = global.ProposalGain.computeValueComparison({
            floorAreas,
            plots,
            salePerM2: prices.sale.perSqm,
            constructionPerM2: prices.construction.perSqm,
            landPerM2: prices.land.perSqm,
            saleTaxShare: prices.saleTax.perSqm,
            constructionTaxIncluded: prices.construction.taxIncluded === true,
            devChargePerM2: prices.devCharge.perSqm,
            currency: prices.currency,
            parcelCount,
            parcelFloorAreas
        });
        const L = labels(parcel);
        const missing = missingText(parcel, L);
        const money = value => finite(value) ? global.CbFormat.formatMoney(Math.round(value), prices.currency, { maxFractionDigits: 0 }) : missing;
        const signedClass = value => value > 0 ? 'gain-positive' : (value < 0 ? 'gain-negative' : '');
        COLUMN_KEYS.forEach(column => {
            const figures = comparison.columns[column];
            MONEY_ROWS.forEach(row => {
                const cell = panel.querySelector(`[data-cell="${row}:${column}"]`);
                if (!cell) return;
                const amount = figures[row];
                const shown = finite(amount);
                const sign = row === 'profit' && amount > 0 ? '+' : (row === 'taxReclaimed' && amount > 0 ? '−' : '');
                cell.textContent = shown ? `${sign}${global.CbFormat.formatCompact(Math.round(amount))}` : missing;
                cell.title = shown ? sign.replace('+', '') + money(amount) : '';
                cell.className = row === 'profit' && shown ? signedClass(amount) : '';
                if (!figures.available) cell.classList.add('is-unavailable');
            });
        });
        const moneyLabel = (key, fallback, params) => translate(key, fallback, params);
        const sale = panel.querySelector('[data-role="sale-label"]');
        if (sale) sale.textContent = moneyLabel('threeMode.parcelPanel.salePrice', 'Sale price {{price}}/m²', { price: money(prices.sale.perSqm) });
        const construction = panel.querySelector('[data-role="construction-label"]');
        if (construction) construction.textContent = moneyLabel('threeMode.parcelPanel.constructionPrice', 'Construction cost {{price}}/m²', { price: money(prices.construction.perSqm) });
        const land = panel.querySelector('[data-role="land-label"]');
        if (land) land.textContent = finite(prices.land.perSqm)
            ? moneyLabel('threeMode.parcelPanel.landPrice', 'Land {{price}}/m² of land', { price: money(prices.land.perSqm) })
            : moneyLabel('threeMode.parcelPanel.landPriceUnset', 'Land price not set: move to set it');
        const charge = panel.querySelector('[data-role="charge-label"]');
        if (charge) charge.textContent = finite(prices.devCharge.perSqm)
            ? moneyLabel('threeMode.parcelPanel.devCharge', 'Development charge {{price}}/m²', { price: global.CbFormat.formatMoney(prices.devCharge.perSqm, prices.currency, { maxFractionDigits: 2 }) })
            : moneyLabel('threeMode.parcelPanel.devChargeUnset', 'Development charge not set: move to set it');
        const tax = panel.querySelector('[data-role="tax-label"]');
        if (tax) tax.textContent = finite(prices.saleTax.perSqm)
            ? moneyLabel('threeMode.parcelPanel.saleTax', 'Sale tax {{share}} of the price', { share: global.CbFormat.formatPercent(prices.saleTax.perSqm, { maxFractionDigits: 1 }) })
            : moneyLabel('threeMode.parcelPanel.saleTaxUnset', 'Sale tax not set: move to set it');
        panel.querySelectorAll('[data-price-source]').forEach(note => {
            const key = note.dataset.priceSource;
            global.EconomicSourceSettings?.renderSource(note, prices.sources[key], global, { set: prices[key]?.set === true });
        });
        const average = panel.querySelector('[data-role="avg-gain"]');
        if (average) {
            const value = comparison.avgProfitPerParcel;
            average.className = 'parcel-panel-avg' + (value !== null ? ` ${signedClass(value)}` : '');
            average.textContent = value !== null
                ? `${translate('threeMode.proposalPanel.avgPerParcel', 'Avg / parcel')}: ${value > 0 ? '+' : ''}${money(value)}`
                : '';
        }
    }

    function wire(panel, { metrics, location, plots, parcelCount = null, parcelFloorAreas = null, parcel = false } = {}) {
        if (!panel) return;
        const state = { metrics: metrics || {}, location, plots, parcelCount, parcelFloorAreas, parcel };
        [['sale-slider', 'sale'], ['construction-slider', 'construction'], ['charge-slider', 'devCharge'], ['land-slider', 'land'], ['tax-slider', 'saleTax']].forEach(([role, key]) => {
            const slider = panel.querySelector(`[data-role="${role}"]`);
            if (!slider) return;
            slider.addEventListener('input', () => {
                const value = Number(slider.value);
                if (finite(value)) Object.assign(pricesFor(location)[key], { perSqm: value, set: true });
                renderValueComparison(panel, state);
            });
        });
        renderValueComparison(panel, state);
    }

    global.MeasurementComparison = Object.freeze({ floorHeightM: FLOOR_HEIGHT_M, html, wire });
})(typeof window !== 'undefined' ? window : globalThis);
