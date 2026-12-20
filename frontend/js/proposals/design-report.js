// A self-contained print document. The browser paginates text and vector drawings together,
// preserving the viewer's fonts, language and selectable text in Save as PDF.
(function (win) {
    'use strict';
    const t = key => win.i18n.t('designMarket.' + key);
    const fmt = win.CbFormat;
    const ui = win.DesignMarketUI;
    const svgNS = 'http://www.w3.org/2000/svg';
    const xy = point => [point.lng, point.lat];
    const polygons = shape => {
        const g = shape?.geometry || shape;
        return g?.type === 'MultiPolygon' ? g.coordinates : g?.type === 'Polygon' ? [g.coordinates] : [];
    };
    function element(doc, tag, value) {
        const node = doc.createElement(tag);
        if (value) node.textContent = value;
        return node;
    }
    function draw(parent, tag, attributes, value) {
        const node = parent.ownerDocument.createElementNS(svgNS, tag);
        for (const [key, val] of Object.entries(attributes)) node.setAttribute(key, val);
        if (value) node.textContent = value;
        parent.append(node);
        return node;
    }

    // Orthographic print view in local metres. Fit to the land taken, so a long road parcel
    // extending past the design cannot shrink the drawing into a corner of the page.
    function scene(record, data) {
        const definition = record.roadProposal?.definition;
        const segments = definition ? win.corridorSegmentEntries(definition) : [];
        const lines = segments.map(s => s.points.map(xy)).filter(line => line.length > 1);
        const shape = data.site || win.turf.multiLineString(lines);
        const frame = win.__metricFrame.frameFor(shape);
        const buildings = win.collectProposalBuildingFeatures({ ...record, geometry: { ...record.geometry } });
        const centre = win.EconomicSources.locationOf(shape);
        return { record, data, frame, segments, shape, buildings, centre, definition, lines };
    }

    function drawing(doc, model, view) {
        const { record, data, frame, shape, buildings, definition, segments } = view;
        const width = 980, height = 416;
        const svg = doc.createElementNS(svgNS, 'svg');
        svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', [t(model ? 'model' : 'map'), record.title].join(' · '));
        const metric = pos => frame.toMetric(pos);
        const coords = win.turf.coordAll(shape).map(metric);
        const bounds = pts => pts.reduce(([x1,y1,x2,y2], [x,y]) =>
            [Math.min(x1,x), Math.min(y1,y), Math.max(x2,x), Math.max(y2,y)], [Infinity,Infinity,-Infinity,-Infinity]);
        const [west,south,east,north] = bounds(coords);
        const span = Math.max(east - west, north - south, 1);
        const angle = model ? (north - south > east - west ? -1.08 : 0.42) : 0;
        const c = Math.cos(angle), s = Math.sin(angle), pitch = model ? 0.62 : Math.PI / 2;
        const project = ([x,y], z = 0) => [x*c - y*s, -(x*s + y*c)*Math.sin(pitch) - z*Math.cos(pitch)];
        const pad = span * 0.09;
        const base = [[west-pad,south-pad],[east+pad,south-pad],[east+pad,north+pad],[west-pad,north+pad]];
        const fit = base.map(p => project(p));
        const blocks = buildings.map(b => ({ shape: b, height: Number(b.properties?.height) || (Number(b.properties?.floors) || 1) * 3 }));
        if (model) for (const block of blocks) {
            for (const point of win.turf.coordAll(block.shape)) fit.push(project(metric(point), block.height));
        }
        const [left,top,right,bottom] = bounds(fit);
        const scale = Math.min((width-52)/(right-left), (height-46)/(bottom-top));
        const screen = (point, z) => {
            const [x,y] = project(point, z);
            return [width/2 + scale*(x - (left+right)/2), height/2 + scale*(y - (top+bottom)/2)];
        };
        const position = (point, z) => screen(metric(point), z);
        const path = (points, close = true) => 'M' + points.map(p => p.map(n => n.toFixed(2)).join(',')).join('L') + (close ? 'Z' : '');
        const ink = (parent, d, css) => draw(parent, 'path', { d, class: css, 'fill-rule': 'evenodd' });
        const plot = (parent, feature, css, z = 0) => {
            for (const rings of polygons(feature)) ink(parent, rings.map(ring => path(ring.map(p => position(p,z)))).join(''), css);
        };
        const board = base.map(p => screen(p));
        let ground = svg;
        if (model) {
            const boardPath = path(board);
            ink(svg, path(board.map(([x,y]) => [x+6,y+14])), 'shadow');
            ink(svg, path(board.map(([x,y]) => [x,y+8])), 'edge');
            ink(svg, boardPath, 'board');
            const cut = draw(draw(svg, 'defs', {}), 'clipPath', { id: 'board' });
            draw(cut, 'path', { d: boardPath });
            ground = draw(svg, 'g', { 'clip-path': 'url(#board)' });
        }
        for (const row of data.rows) plot(ground, row.parcel, 'parcel');
        if (data.site) plot(ground, data.site, model ? 'ground ' + record.goal : 'take');
        for (const plotRecord of record.parcelLayout?.plots || []) plot(ground, plotRecord.geometry, 'plot');
        if (model) {
            if (segments.length) {
                const roadFrame = win.__corridorFootprint.frameForDefinition(definition);
                const pieces = win.corridorRenderPieces(segments, roadFrame, { junctions: definition.junctions });
                for (const piece of pieces) {
                    for (const strip of win.buildCorridorPieceStrips(piece, roadFrame)) {
                        for (const ring of strip.polygons) {
                            ink(ground, path(ring.map(p => position(xy(p)))), 'lane ' + strip.type);
                        }
                        if (strip.type !== 'rail') continue;
                        const mid = (strip.left + strip.right)/2, half = win.corridorRailGaugeOf(strip)/2000;
                        const line = offset => win.buildCorridorOffsetLine(piece.points, offset, roadFrame).map(p => position(xy(p)));
                        const ties = ink(ground, path(line(mid), false), 'ties');
                        ties.setAttribute('stroke-width', Math.max(1, scale * half * 2.7 * Math.sin(pitch)));
                        for (const side of [-half, half]) ink(ground, path(line(mid + side), false), 'rail-line');
                    }
                }
            }
            // Paint further walls first, then each roof with courtyard holes intact.
            const depth = shape => position(win.turf.center(shape).geometry.coordinates)[1];
            blocks.sort((a,b) => depth(a.shape) - depth(b.shape));
            for (const block of blocks) {
                for (const rings of polygons(block.shape)) {
                    const walls = [];
                    for (const ring of rings) for (let i = 1; i < ring.length; i++) {
                        const a = position(ring[i-1]), b = position(ring[i]);
                        walls.push({ depth: a[1]+b[1], shade: (a[0]-b[0])*(a[1]-b[1]) > 0,
                            points: [a,b,position(ring[i],block.height),position(ring[i-1],block.height)] });
                    }
                    walls.sort((a,b) => a.depth - b.depth).forEach(w => ink(svg, path(w.points), w.shade ? 'wall dark' : 'wall'));
                }
                plot(svg, block.shape, 'roof', block.height);
            }
        } else {
            if (!data.site) for (const line of view.lines) ink(svg, path(line.map(p => position(p)), false), 'below');
            for (const block of blocks) plot(svg, block.shape, 'roof');
            const placed = [];
            // The leader anchors on the take itself. Move nearby labels into free space.
            for (const row of data.rows) {
                const [x,y] = position(win.turf.pointOnFeature(row.take).geometry.coordinates);
                const radius = row.number > 99 ? 19 : 15;
                for (let i = 0; i < 80; i++) {
                    const angle = i * 2.4 - Math.PI / 2, distance = 33 + 12*Math.sqrt(i);
                    const cx = x + Math.cos(angle)*distance, cy = y + Math.sin(angle)*distance;
                    if (cx < 23 || cy < 23 || cx > width-23 || cy > height-23 || (cx < 200 && cy > height-80) || (cx > width-80 && cy < 106)
                        || placed.some(p => Math.hypot(p[0]-cx,p[1]-cy) < radius+20)) continue;
                    placed.push([cx,cy]);
                    ink(svg, path([[x,y],[cx,cy]], false), 'leader');
                    draw(svg,'circle',{ cx:x, cy:y, r:3, class:'anchor' });
                    draw(svg,'circle',{ cx, cy, r:radius, class:'marker' });
                    draw(svg,'text',{ x:cx, y:cy+6, class:'number' }, String(row.number));
                    break;
                }
            }
            const metres = 110 / scale, step = Math.pow(10, Math.floor(Math.log10(metres)));
            const size = [5,2,1].find(n => n*step <= metres) * step;
            const ruler = draw(svg, 'g', { transform: 'translate(24 ' + (height-24) + ')' });
            draw(ruler, 'rect', { x:-10, y:-40, width:size*scale+24, height:52, class:'key' });
            draw(ruler,'text',{ x:0, y:-14 }, fmt.formatLength(size));
            ink(ruler, path([[0,-8],[0,0],[size*scale,0],[size*scale,-8]], false), 'ruler');
            const northMark = draw(svg, 'g', { transform: 'translate(' + (width-38) + ' 44)' });
            draw(northMark,'text',{ x:0, y:-10, 'text-anchor':'middle' }, 'N');
            ink(northMark, 'M0,0L12,36L0,28L-12,36Z', 'anchor');
        }
        return svg;
    }

    function render(doc, record, data) {
        const view = scene(record, data);
        const title = record.title || record.name || record.proposalName || win.i18n.t('proposalDrafts.proposal');
        const cid = win.DesignSync.publishedCid(record);
        const identity = cid ? 'CID ' + cid : record.proposalId
            ? win.i18n.t('agentDialog.localProposalKey', { id: record.proposalId }) : '';
        const node = (tag, value) => element(doc, tag, value);
        const pages = [];
        function page(heading) {
            const sheet = node('article'), head = node('header'), footer = node('footer'), content = node('main');
            head.append(node(pages.length ? 'strong' : 'h1', title), node('span', heading));
            if (identity) head.append(node('code', identity));
            footer.append(node('b', 'Urban Game Theory'), node('span'));
            sheet.append(head, content, footer);
            doc.body.append(sheet);
            pages.push(sheet);
            return content;
        }
        const intro = page(win.i18n.t('panel.proposal.tabs.overview'));
        const meta = [win.CityConfigManager.getCityConfig(record.city)?.label, record.author,
            record.createdAt && fmt.formatDate(record.createdAt), view.centre?.slice().reverse().map(v => v.toFixed(5)).join(', ')];
        intro.append(node('p', meta.filter(Boolean).join('   ·   ')));
        const facts = node('dl');
        for (const [label, value] of ui.facts(data)) {
            const group = node('div');
            group.append(node('dt', label), node('dd', value));
            facts.append(group);
        }
        intro.append(facts);
        for (const model of [true, false]) {
            const figure = node('figure'), label = node('figcaption', t(model ? 'model' : 'map'));
            if (model && view.segments.length) {
                const length = win.turf.length(win.turf.multiLineString(view.lines), { units: 'meters' });
                const widths = view.segments.map(entry => entry.width);
                const range = [...new Set([Math.min(...widths),Math.max(...widths)])].map(n => fmt.formatLength(n)).join(' – ');
                label.append(node('span', t('length') + ' ' + fmt.formatLength(length) + '   ·   ' + t('width') + ' ' + range));
            }
            figure.append(label, drawing(doc, model, view));
            intro.append(figure);
        }
        if (data.rows.length) intro.append(node('p', t('legend')));
        const notes = ui.notes(data);
        if (data.total == null) intro.append(node('p', notes[0]));
        const detail = () => {
            const section = page(t('title'));
            section.append(node('h2', t('schedule')));
            return section;
        };
        let section = detail();
        const table = () => {
            const tab = ui.table(doc, data, { rows: [] });
            section.append(tab);
            return tab.tBodies[0];
        };
        if (data.rows.length) {
            const rows = [...ui.table(doc, data).tBodies[0].rows];
            let body = table();
            for (const row of rows) {
                body.append(row);
                if (section.scrollHeight > section.clientHeight && body.rows.length > 1) {
                    section = detail();
                    body = table();
                    body.append(row);
                }
            }
        }
        const totals = ui.facts(data);
        const summary = node('aside');
        summary.append(node('strong', totals[0].join(' · ')), node('strong', totals[2].join(' · ')));
        section.append(summary);
        if (section.scrollHeight > section.clientHeight) { section = detail(); section.append(summary); }
        const prices = data.rows.filter(row => row.rates.length > 1).map(row => {
            const parts = row.rates.map(rate => [rate.scope, fmt.formatArea(rate.areaM2, { maxFractionDigits: 2 })
                + ' × ' + fmt.formatMoney(rate.amount, rate.currency, { maxFractionDigits: 2 }) + '/m²'].filter(Boolean).join(' · '));
            return row.id + '   ·   ' + parts.join('   +   ');
        });
        for (const line of [...notes, ...prices, record.description].filter(Boolean)) {
            // A free-form description may span several sheets. Keep words and the final
            // line intact when continuing the text on a fresh page.
            let p = node('p');
            section.append(p);
            for (const chunk of String(line).match(/.{1,180}(?:\s+|$)|.{1,180}/gu) || []) {
                const text = doc.createTextNode(chunk);
                p.append(text);
                if (section.scrollHeight <= section.clientHeight) continue;
                text.remove();
                if (!p.hasChildNodes()) p.remove();
                section = detail();
                p = node('p', chunk);
                section.append(p);
            }
        }
        pages.forEach((sheet, i) => { sheet.querySelector('footer span:last-child').textContent = (i+1) + ' / ' + pages.length; });
    }

    async function print(record, data) {
        const snapshot = structuredClone(record);
        const report = data || await win.DesignMarket.read(snapshot);
        const frame = win.document.createElement('iframe');
        frame.className = 'design-report-frame';
        frame.setAttribute('aria-hidden', 'true');
        frame.tabIndex = -1;
        win.document.body.append(frame);
        try {
            const doc = frame.contentDocument;
            doc.documentElement.lang = win.document.documentElement.lang;
            doc.documentElement.dir = win.document.documentElement.dir;
            doc.title = snapshot.title || t('title');
            await Promise.all(['css/tokens.css', 'css/design-report.css'].map(file => new Promise((resolve, reject) => {
                const link = doc.createElement('link');
                link.rel = 'stylesheet';
                link.href = win.__CSS_ASSETS?.[file] || win.appendBuildToken(file);
                link.onload = resolve;
                link.onerror = () => reject(new Error('Report stylesheet unavailable'));
                doc.head.append(link);
            })));
            await doc.fonts.ready;
            render(doc, snapshot, report);
            frame.contentWindow.addEventListener('afterprint', () => frame.remove(), { once: true });
            frame.contentWindow.focus();
            frame.contentWindow.print();
        } catch (error) {
            frame.remove();
            throw error;
        }
    }
    win.DesignReport = { print, render };
})(window);
