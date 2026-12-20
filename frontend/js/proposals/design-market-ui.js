// Display and print share values, ordering and descriptions. Only the screen table sorts.
(function (win) {
    'use strict';
    const fmt = win.CbFormat;
    const t = (key, params) => win.i18n.t('designMarket.' + key, params);
    const text = key => win.i18n.t(key);
    const el = (doc, tag, value) => {
        const node = doc.createElement(tag);
        if (value != null) node.textContent = value;
        return node;
    };
    const number = value => value == null ? '—' : value > 0 && value < 0.01
        ? '<' + fmt.formatNumber(0.01, { maxFractionDigits: 2 }) : fmt.formatNumber(value, { maxFractionDigits: 2 });
    const money = (value, currency) => value == null ? '—' : fmt.formatMoney(value, currency, { minFractionDigits: 2, maxFractionDigits: 2 });
    const percent = value => value > 0 && value < 0.0001 ? '<' + fmt.formatPercent(0.0001, { maxFractionDigits: 2 })
        : fmt.formatPercent(value, { maxFractionDigits: 2 });
    function facts(data) {
        const partial = data.total === null && data.subtotal !== null;
        return [[t('area'), fmt.formatArea(data.areaM2, { maxFractionDigits: 2 })],
            [text('proposalDrafts.sections.parcelsTitle'), fmt.formatInteger(data.rows.length)],
            [t(partial ? 'subtotal' : 'estimate'), money(data.total ?? data.subtotal, data.currency)]];
    }
    function notes(data) {
        const lines = [];
        if (data.areaM2 === 0) return [t('underground')];
        if (data.conflict) lines.push(t('conflict'));
        if (data.gapM2) lines.push(t('gap', { area: fmt.formatArea(data.gapM2, { maxFractionDigits: 2 }) }));
        if (data.failed) lines.push(t('failed'));
        else if (!data.configured) lines.push(t('noSource'));
        else if (data.unpriced) lines.push(t('missing', { n: data.unpriced }));
        const rates = data.rows.flatMap(row => row.rates);
        const sources = [...new Set(rates.map(rate => [rate.sourceName, rate.asOf].filter(Boolean).join(' · ')))];
        if (sources.length) lines.push(...sources, t('basis'));
        return lines;
    }
    function table(doc, data, { interactive = false, rows = data.rows } = {}) {
        const table = el(doc, 'table');
        table.className = 'design-schedule';
        table.setAttribute('aria-label', text('proposalDrafts.sections.parcelsTitle'));
        const labels = new Set(), repeated = new Set();
        if (interactive) for (const { id } of rows) {
            const label = win._parcelIdLabel(id);
            if (labels.has(label)) repeated.add(label);
            labels.add(label);
        }
        const columns = [
            ['id', text('agreement.land.parcel'), row => {
                const label = interactive ? win._parcelIdLabel(row.id) : row.id;
                return repeated.has(label) ? row.id : label;
            }],
            ['takeM2', text('landTake.title') + ' (m²)', row => number(row.takeM2)],
            ['cost', t('title') + (data.currency ? ' (' + data.currency + ')' : ''), row => money(row.cost, '')],
            ['parcelShare', t('parcelShare'), row => percent(row.parcelShare)],
            ['designShare', t('designShare'), row => percent(row.designShare)],
            ['parcelM2', text('densityStats.parcelArea') + ' (m²)', row => number(row.parcelM2)],
            ['rate', (data.currency || '—') + '/m²', row => number(row.rate)]
        ];
        const header = table.createTHead().insertRow(), body = table.createTBody();
        let sort = 'id', direction = 1;
        const fill = items => {
            const fragment = doc.createDocumentFragment();
            for (const row of items) {
                const tr = el(doc, 'tr');
                for (const [key, , format] of columns) {
                    const cell = el(doc, key === 'id' ? 'th' : 'td', format(row));
                    if (key === 'id') {
                        cell.scope = 'row';
                        cell.title = row.id;
                        cell.prepend(el(doc, 'small', row.number + ' '));
                    }
                    if (key === 'rate') cell.title = row.rates.map(r => [r.scope, money(r.amount, r.currency) + '/m²', r.asOf].join(' · ')).join('\n');
                    tr.append(cell);
                }
                fragment.append(tr);
            }
            body.replaceChildren(fragment);
        };
        for (const [key, label] of columns) {
            const th = el(doc, 'th');
            th.scope = 'col';
            if (interactive) {
                const button = el(doc, 'button', label);
                button.type = 'button';
                if (key === sort) th.setAttribute('aria-sort', 'ascending');
                button.addEventListener('click', () => {
                    direction = key === sort ? -direction : 1;
                    sort = key;
                    header.querySelector('[aria-sort]')?.removeAttribute('aria-sort');
                    th.setAttribute('aria-sort', direction > 0 ? 'ascending' : 'descending');
                    fill(win.DesignMarket.ordered(rows, key, direction));
                });
                th.append(button);
            } else th.textContent = label;
            header.append(th);
        }
        fill(rows);
        return table;
    }

    function render(page, data, record, retry) {
        const doc = page.ownerDocument;
        const summary = el(doc, 'dl');
        summary.setAttribute('role', 'status');
        for (const [name, value] of facts(data)) {
            const group = el(doc, 'div');
            group.append(el(doc, 'dt', name), el(doc, 'dd', value));
            summary.append(group);
        }
        page.classList.add('design-market');
        page.replaceChildren(summary);
        const controls = el(doc, 'div');
        controls.className = 'cb-actions';
        const action = (label, run) => {
            const button = el(doc, 'button', label);
            button.type = 'button';
            button.className = 'btn';
            button.addEventListener('click', () => run(button));
            controls.append(button);
        };
        if (data.failed && retry) action(text('sourceSystem.retry'), retry);
        if (data.rows.length && page.hasAttribute('data-design-market')) action(t('expand'), () => {
            const body = el(doc, 'section');
            render(body, data, record);
            win.CbDialog.open({ title: [t('title'), record.title].filter(Boolean).join(' · '), size: 'xl', body });
        });
        action(text('agreement.record.print'), button => {
            if (win.BusyControl.isBusy(button)) return;
            win.BusyControl.track(button, async () => {
                await win.ensureOptionalTool('designReport');
                await win.DesignReport.print(record, data);
            }).catch(error => {
                console.warn('[Design report] Print failed', error);
                win.showStyledAlert(t('error'));
            });
        });
        page.append(controls);
        if (data.rows.length) {
            const scroll = el(doc, 'div');
            scroll.className = 'design-market__scroll';
            scroll.tabIndex = 0;
            scroll.setAttribute('role', 'region');
            scroll.setAttribute('aria-label', text('proposalDrafts.sections.parcelsTitle'));
            scroll.append(table(doc, data, { interactive: true }));
            page.append(scroll);
        }
        for (const line of notes(data)) page.append(el(doc, 'p', line));
    }
    win.DesignMarketUI = { render, table, facts, notes };
})(window);
