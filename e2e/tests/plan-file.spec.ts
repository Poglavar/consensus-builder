// Isolated real-browser file/UI checks. No production plans, source API or wallet is contacted.
import { test as base, expect } from '../helpers/fixtures';
import path from 'node:path';
import { readFileSync } from 'node:fs';
const root = path.resolve(__dirname, '../../frontend');
const test = base.extend<{ checkPageErrors: void }>({
  checkPageErrors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await use();
    expect(errors, 'Uncaught browser errors').toEqual([]);
  }, { auto: true }],
});

test.beforeEach(async ({ page }) => {
  await page.route('**/plan-file-fixture', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<meta charset="utf-8"><div id="downloads"></div><div id="status-log-modal"><div class="cb-dialog__footer"></div></div>' }));
  for (const file of ['city-model-reader.js', 'city-json-export.js']) {
    await page.route(`**/js/${file}`, route => route.fulfill({
      contentType: 'application/javascript', body: readFileSync(path.join(root, 'js', file), 'utf8')
    }));
  }
  await page.goto('/plan-file-fixture');
  await page.evaluate(() => { (window as any).MapHighlight = { color: '#469973' }; });
  // Scripts load from the app's server, not from disk, so the buttons they create carry their source identity
  // under the control-coverage server.
  for (const file of ['vendor/proj4-2.22.0/proj4.js', 'js/app-diagnostics.js', 'vendor/noble-hashes-1.8.0/sha256.js', 'vendor/ipfs-file-cid/ipfs-file-cid.js', 'js/cid.js',
    'js/proposals/authored-record.js', 'js/proposals/formation-depth.js', 'js/design-record.js', 'js/plan-record.js', 'js/plan-composition.js',
    'js/export-crs.js', 'js/plan-file.js', 'js/optional-tools-loader.js', 'js/data-source.js', 'js/device-models.js', 'js/ui/busy-control.js', 'js/ui/file-download.js', 'js/ui/modal-escape.js', 'js/ui/dialogs.js', 'js/ui/record-label.js', 'js/proposals/dialog-share.js']) {
    await page.addScriptTag({ url: `/${file}` });
  }
  await page.evaluate(() => {
    const w = window as any;
    w.getProposalI18nHelper = () => (_key: string, fallback: string, params: any = {}) => fallback.replace(/\{\{(\w+)\}\}/g, (_: string, key: string) => String(params[key]));
    w.errors = []; w.showStyledAlert = (message: string) => w.errors.push(message);
    w.writes = 0; w.applies = 0; w.failImport = false;
    const records = new Map(), values = new Map();
    w.proposalStorage = { getAllProposals: () => [...records.values()], getProposal: (id: string) => records.get(id) };
    w.PersistentStorage = { forEach: (fn: any) => values.forEach((value, key) => fn(value, key)) };
    w.ProposalManager = { runParcelMutation: async (_kind: string, _id: any, work: any) => {
      const draft = new Map(records), puts = new Map();
      const store = { getAllProposals: () => [...draft.values()], getProposal: (id: string) => draft.get(id),
        importProposal: (record: any) => { if (w.failImport) throw new Error('Storage failed'); draft.set(record.proposalId, record); return record; } };
      const result = await work({ _parcelMutation: { proposals: store, storage: {
        getItem: (key: string) => puts.get(key) ?? values.get(key) ?? null,
        setItem: (key: string, value: string) => puts.set(key, value)
      } } });
      draft.forEach((v, k) => records.set(k, v)); puts.forEach((v, k) => values.set(k, v)); w.writes++; return result;
    } };
    w.MapShare = { capture: () => ({ at: '45,15,17', mode: '2d', city: 'zagreb' }) };
    const site = { type: 'Polygon', coordinates: [[[15,45],[15.001,45],[15.001,45.001],[15,45.001],[15,45]]] };
    w.sample = { proposalId: 'sample', goal: 'park', title: '<img src=x onerror=alert(1)>', site, structureProposal: { kind: 'park', geometry: site } };
    w.PlanWorkspace = { resolve: async (plan: any, members: any[]) => ({ ...plan, members }) };
    w.PlanDialog = { details: (plan: any) => { w.opened = plan; } };
  });
  await page.addScriptTag({ url: '/js/plan-file-ui.js' });
  await page.addStyleTag({ content: '.cb-dialog-backdrop{position:fixed;inset:0;background:#fff}.cb-dialog{background:white;padding:20px}.cb-dialog button{margin:5px}' });
});

// Lists → Plans → Import plan file hands the chosen file to PlanFileUI.importFile and keeps its
// button busy until that settles; `settled` waits for the same promise.
async function choose(page: any, body?: string) {
  const text = body ?? await page.evaluate(async () => {
    const w = window as any; return w.PlanFile.stringify(await w.PlanFile.create([w.sample], { title: 'File plan', view: w.MapShare.capture() }));
  });
  await page.evaluate((text: string) => { const w = window as any; w.importing = w.PlanFileUI.importFile('plans', new File([text], 'test.ugt.json', { type: 'application/json' })); }, text);
}
const settled = (page: any) => page.evaluate(() => (window as any).importing.then(() => true));

test('preview, cancel, repeated choice and confirmation preserve unapplied drafts', async ({ page }) => {
  await choose(page);
  await expect(page.getByRole('heading', { name: 'Review plan file' })).toBeVisible();
  expect(await page.evaluate(() => document.querySelectorAll('.cb-dialog-body img').length)).toBe(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await page.evaluate(() => (window as any).writes)).toBe(0);
  expect(await settled(page)).toBe(true);
  await choose(page);
  await page.getByRole('button', { name: 'Import as drafts' }).click();
  expect(await page.evaluate(() => (window as any).errors)).toEqual([]);
  await expect(page.getByRole('heading', { name: 'Plan imported', exact: true })).toBeVisible();
  const snapshot = await page.evaluate(() => { const w = window as any; return { writes: w.writes, records: w.proposalStorage.getAllProposals(), applies: w.applies }; });
  expect(snapshot.records).toHaveLength(1); expect(snapshot.records[0].applied).toBe(false); expect(snapshot.records[0].published).toBeUndefined(); expect(snapshot.applies).toBe(0);
  await page.getByRole('button', { name: 'Open imported plan' }).click();
  const opened = await page.evaluate(() => (window as any).opened);
  expect(opened.content.title).toBe('File plan');
  expect(opened.content.view.at).toBe('45,15,17');
  expect(opened.members.map((member: any) => member.proposalId)).toEqual(snapshot.records.map((record: any) => record.proposalId));
  expect(opened.memberIds).toHaveLength(1);
  await choose(page); await page.getByRole('button', { name: 'Import as drafts' }).click();
  await expect(page.getByRole('heading', { name: 'Plan imported', exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).proposalStorage.getAllProposals().length)).toBe(1);
});

test('malformed, unsupported and storage-failed flows leave no writes and restore controls', async ({ page }) => {
  for (const text of ['{', '{"schema":"ugt-plan-file/v99"}']) {
    await choose(page, text);
    await expect.poll(() => page.evaluate(() => (window as any).errors.length)).toBeGreaterThan(0);
    expect(await settled(page)).toBe(true);
  }
  await page.evaluate(() => { (window as any).failImport = true; });
  await choose(page); await page.getByRole('button', { name: 'Import as drafts' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).AppDiagnostics.snapshot().entries.some((row: any) => row.code === 'plan-import-failed'))).toBe(true);
  expect(await page.evaluate(() => (window as any).errors.some((message: string) => message.includes('Storage failed')))).toBe(false);
  expect(await page.evaluate(() => (window as any).writes)).toBe(0);
  expect(await settled(page)).toBe(true);
});

test('diagnostic download redacts private error text and sends nothing automatically', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  await page.evaluate(() => {
    (window as any).AppDiagnostics.report(new Error('alice@example.com ?token=SECRET wallet=PRIVATE 192.0.2.1'), {
      code: 'plan-export-failed', context: { surface: 'plan-file', title: 'Private plan', url: 'https://private.example/?token=SECRET' }
    });
  });
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download diagnostics', exact: true }).click();
  const download = await downloading;
  const stream = await download.createReadStream(); const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString(), data = JSON.parse(text);
  expect(download.suggestedFilename()).toBe('ugt-diagnostics.json');
  expect(text).toBe(await page.evaluate(() => (window as any).AppDiagnostics.exportText()));
  expect(data.entries[0].code).toBe('plan-export-failed');
  for (const value of ['SECRET', 'alice@example.com', 'PRIVATE', '192.0.2.1', 'Private plan']) expect(text).not.toContain(value);
  await expect(page.getByRole('button', { name: 'Send diagnostic report', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear diagnostics', exact: true }).click();
  expect(await page.evaluate(() => (window as any).AppDiagnostics.snapshot().entries)).toEqual([]);
  expect(await page.evaluate(() => (window as any).AppDiagnostics.exportText())).toBe('{\n  "version": 1,\n  "entries": []\n}\n');
  expect(requests).toEqual([]);
});

test('Escape and closing the review settle cancellation and allow the same file again', async ({ page }) => {
  for (const method of ['escape', 'close']) {
    await choose(page);
    await expect(page.getByRole('heading', { name: 'Review plan file' })).toBeVisible();
    if (method === 'escape') await page.keyboard.press('Escape');
    else await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Review plan file' })).toHaveCount(0);
    expect(await settled(page)).toBe(true);
    expect(await page.evaluate(() => (window as any).writes)).toBe(0);
  }
});

test('JSON and GIS downloads use the selected scope and downloads remain repeatable', async ({ page }) => {
  await page.evaluate(() => {
    const w = window as any;
    document.getElementById('downloads')!.appendChild(w.PlanFileUI.controls({ getRecords: () => [w.sample], getTitle: () => 'Selected plan' }));
  });
  for (const label of ['Download editable plan', 'Download GeoJSON', 'Download editable plan']) {
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: label, exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(label.includes('GeoJSON') ? /\.geojson$/ : /\.ugt\.json$/);
    const stream = await download.createReadStream(); const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
    const json = JSON.parse(Buffer.concat(chunks).toString());
    if (label.includes('GeoJSON')) expect(json.features.every((f: any) => f.properties.ugt_title === '<img src=x onerror=alert(1)>')).toBe(true);
    else { expect(json.plan.title).toBe('Selected plan'); expect(json.designs).toHaveLength(1); }
    await expect(page.getByRole('button', { name: label, exact: true })).toBeEnabled();
  }
});

test('selecting a national GIS CRS exports projected GeoJSON and CityJSON and imports CityJSON back unedited', async ({ page }) => {
  await page.evaluate(() => {
    const w = window as any;
    w.CityConfigManager = {
      getCurrentCityId: () => 'zagreb',
      getCityConfigAt: () => ({ id: 'zagreb', countryCode: 'HR', projection: { datasetCrs: 'EPSG:3765' } })
    };
    const zagrebSite = { type: 'Polygon', coordinates: [[[15.978, 45.804], [15.979, 45.804], [15.979, 45.805], [15.978, 45.805], [15.978, 45.804]]] };
    w.zagrebPark = { proposalId: 'zg-park', goal: 'park', title: 'Stara Trešnjevka', city: 'zagreb', site: zagrebSite,
      structureProposal: { kind: 'park', geometry: zagrebSite } };
    document.getElementById('downloads')!.appendChild(w.PlanFileUI.controls({ getRecords: () => [w.zagrebPark], getTitle: () => 'Trešnjevka' }));
  });
  const select = page.locator('[data-plan-file-crs]');
  await expect(select).toBeVisible();
  await select.selectOption('3765');

  const geoDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download GeoJSON', exact: true }).click();
  const geoFile = await geoDownload;
  expect(geoFile.suggestedFilename()).toBe('tresnjevka-epsg3765.geojson');
  const geoChunks: Buffer[] = [];
  for await (const chunk of (await geoFile.createReadStream())!) geoChunks.push(Buffer.from(chunk));
  const geo = JSON.parse(Buffer.concat(geoChunks).toString());
  expect(geo.crs).toEqual({ type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::3765' } });
  expect(geo.ugt.crs).toBe('EPSG:3765');
  expect(geo.features[0].geometry.coordinates[0][0][0]).toBeGreaterThan(450000);

  const cjDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CityJSON', exact: true }).click();
  const cjFile = await cjDownload;
  expect(cjFile.suggestedFilename()).toBe('tresnjevka-epsg3765.city.json');
  const cjChunks: Buffer[] = [];
  for await (const chunk of (await cjFile.createReadStream())!) cjChunks.push(Buffer.from(chunk));
  const cjText = Buffer.concat(cjChunks).toString();
  const cj = JSON.parse(cjText);
  expect(cj.metadata.referenceSystem).toBe('https://www.opengis.net/def/crs/EPSG/0/3765');

  // Re-importing the unmodified EPSG:3765 CityJSON reads back cleanly without an "edited elsewhere" warning.
  await page.evaluate((text: string) => {
    const w = window as any;
    w.importing = w.PlanFileUI.importFile('plans', new File([text], 'tresnjevka-epsg3765.city.json', { type: 'application/city+json' }));
  }, cjText);
  const review = page.locator('.cb-dialog').filter({ hasText: 'Review plan file' });
  await expect(review).toBeVisible();
  await expect(review).not.toContainText('differ from the plan it carries');
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await settled(page)).toBe(true);
});

for (const [label, reference, expectedUrl] of [
  ['served path', '/uploads/models/portable.glb', 'http://localhost:4020/uploads/models/portable.glb'],
  ['old development origin', 'http://localhost:4999/uploads/models/portable.glb', 'http://localhost:4020/uploads/models/portable.glb'],
  ['public absolute URL', 'https://models.example/uploads/models/portable.glb', 'https://models.example/uploads/models/portable.glb'],
]) {
  test(`model download resolves ${label} and embeds the fetched bytes`, async ({ page }) => {
    // A self-contained GLB with an empty scene is enough to check lossless file transport.
    const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }] }));
    const jsonLength = Math.ceil(json.length / 4) * 4;
    const glb = Buffer.alloc(20 + jsonLength, 32);
    glb.writeUInt32LE(0x46546c67, 0); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(jsonLength, 12); glb.writeUInt32LE(0x4e4f534a, 16); json.copy(glb, 20);
    const requests: string[] = [];
    let release!: () => void;
    const responseReady = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/uploads/models/portable.glb', async route => {
      requests.push(route.request().url());
      await responseReady;
      await route.fulfill({ body: glb, contentType: 'model/gltf-binary', headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    await page.evaluate(modelUrl => {
      const w = window as any;
      const url = new URL(location.href);
      url.searchParams.set('backend', 'http://localhost:4020');
      history.replaceState(null, '', url);
      w.sample = { ...w.sample, goal: 'single', structureProposal: undefined, buildingProposal: {},
        geometry: { buildings: [{ type: 'Feature', geometry: w.sample.site, properties: { modelUrl } }] } };
      document.getElementById('downloads')!.appendChild(w.PlanFileUI.controls({ getRecords: () => [w.sample] }));
    }, reference);
    const button = page.getByRole('button', { name: 'Download editable plan', exact: true });
    const downloading = page.waitForEvent('download');
    try {
      await button.click();
      await expect.poll(() => requests.length).toBe(1);
      await expect(button).toHaveAttribute('aria-busy', 'true');
      await expect(button).toBeDisabled();
    } finally { release(); }
    const download = await downloading;
    const stream = await download.createReadStream(); const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
    const file = JSON.parse(Buffer.concat(chunks).toString());
    expect(requests).toEqual([expectedUrl]);
    // Named after the plan's title; this one has the default, "My plan".
    expect(download.suggestedFilename()).toBe('my-plan.ugt.json');
    expect(file.designs[0].content.geometry.buildings[0].properties.modelUrl).toBe('data:model/gltf-binary;base64,' + glb.toString('base64'));
    expect(await page.evaluate(file => { const w = window as any; return w.PlanFile.parse(JSON.stringify(file)).schema; }, file)).toBe('ugt-plan-file/v1');
    expect(await page.evaluate(() => (window as any).sample.geometry.buildings[0].properties.modelUrl)).toBe(reference);
    expect(await page.evaluate(() => (window as any).errors)).toEqual([]);
    await expect(button).toBeEnabled();
    await expect(button).not.toHaveAttribute('aria-busy', 'true');
  });
}

const diagnosticDictionaries = Object.fromEntries(['en', 'es', 'hr', 'sr'].map(lang =>
  [lang, JSON.parse(readFileSync(path.join(root, 'i18n', `${lang}.json`), 'utf8')).diagnostics]));
async function loadDiagnosticLanguages(page: any) {
  await page.route('**/i18n/*.json?*', route => {
    const name = path.basename(new URL(route.request().url()).pathname);
    return route.fulfill({ contentType: 'application/json', body: readFileSync(path.join(root, 'i18n', name), 'utf8') });
  });
  // Keep the real startup order and asynchronous dictionary loading.
  for (const file of ['js/i18n.js', 'js/i18n-loader.js']) await page.addScriptTag({ url: `/${file}` });
  await page.evaluate(() => (window as any).i18n.translationsReady);
}

test('diagnostic controls and import errors follow all supported languages after startup', async ({ page }) => {
  await loadDiagnosticLanguages(page);
  for (const lang of ['hr', 'es', 'sr', 'en']) {
    const dictionary = diagnosticDictionaries[lang];
    await page.evaluate(lang => (window as any).i18n.setLanguage(lang, { persist: false }), lang);
    await expect(page.locator('[data-diagnostics-export]')).toHaveText(dictionary.ui.download);
    await expect(page.locator('[data-diagnostics-clear]')).toHaveText(dictionary.ui.clear);
    await expect(page.locator('[data-i18n-key="diagnostics.ui.notice"]')).toHaveText(dictionary.ui.notice);
    await choose(page, '{');
    await expect.poll(() => page.evaluate(() => (window as any).errors.at(-1))).toBe(dictionary.errors['plan-import-failed']);
    const diagnostic = await page.evaluate(() => (window as any).AppDiagnostics.snapshot().entries.find((row: any) => row.kind === 'error'));
    expect(diagnostic.code).toBe('plan-import-failed');
    expect(diagnostic.message).toBe(dictionary.errors['plan-import-failed']);
  }
});

test('optional diagnostic sending localizes confirmation and outcomes and keeps its busy state across a language change', async ({ page }) => {
  await page.goto('/plan-file-fixture');
  await page.evaluate(() => {
    const w = window as any;
    w.UGT_DIAGNOSTICS_SUBMISSION_ENABLED = true;
    w.getBackendBase = () => 'http://localhost';
    const fetch = w.fetch.bind(w);
    w.fetch = (url: string, options: any) => url.endsWith('/diagnostics/reports') ? new Promise(resolve => {
      w.finishDiagnosticSend = () => resolve({ ok: true, json: async () => ({ accepted: JSON.parse(options.body).entries.length }) });
    }) : fetch(url, options);
  });
  for (const file of ['js/app-diagnostics.js', 'js/ui/busy-control.js', 'js/ui/file-download.js']) await page.addScriptTag({ url: `/${file}` });
  await loadDiagnosticLanguages(page);
  await page.evaluate(() => {
    const w = window as any; w.i18n.setLanguage('hr', { persist: false });
    w.AppDiagnostics.report(new Error('synthetic failure'));
  });
  const confirmations: string[] = [];
  page.on('dialog', async dialog => { confirmations.push(dialog.message()); await dialog.accept(); });
  const send = page.locator('[data-diagnostics-send]');
  await expect(send).toHaveText(diagnosticDictionaries.hr.ui.send);
  await send.click();
  await expect(send).toHaveAttribute('aria-busy', 'true');
  expect(confirmations[0]).toBe(diagnosticDictionaries.hr.ui.confirmSend);
  await page.evaluate(() => (window as any).i18n.setLanguage('es', { persist: false }));
  await expect(send).toHaveText(diagnosticDictionaries.es.ui.send);
  await page.evaluate(() => (window as any).finishDiagnosticSend());
  await expect(send).not.toHaveAttribute('aria-busy');
  const status = page.locator('[role=status]');
  await expect(status).toHaveText(diagnosticDictionaries.es.ui.sent);
  await page.evaluate(() => (window as any).i18n.setLanguage('sr', { persist: false }));
  await expect(status).toHaveText(diagnosticDictionaries.sr.ui.sent);
  await send.click(); // The real one-minute client budget supplies the failure outcome.
  await expect(status).toHaveText(diagnosticDictionaries.sr.ui.sendFailed);
  expect(confirmations[1]).toBe(diagnosticDictionaries.sr.ui.confirmSend);
  await page.evaluate(() => { (window as any).getBackendBase = () => { throw new Error('synthetic configuration failure'); }; });
  await send.click();
  await expect(status).toHaveText(diagnosticDictionaries.sr.ui.sendUnavailable);
  await expect(send).not.toHaveAttribute('aria-busy');
});
