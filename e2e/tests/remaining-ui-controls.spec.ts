// Cover reachable controls left outside the focused feature suites.
import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel, clickMapPoint, showProposal, PARCEL_ID, PARCEL_GEOMETRY, runParcelCommand, closeParcel, showSelectionDesignTab } from '../helpers/runtime';
import { installLayerDatasets } from '../helpers/mocks/layer-datasets';
import { installAreaMonitorSpaFallback } from '../helpers/mocks/area-monitor-server';
import { selectNativeOption } from '../helpers/controls';
import { openPlanningSection } from '../helpers/layers';
import { waitForMapReady } from '../helpers/app';
import type { Page } from '@playwright/test';

const BLOCK_PARCEL_IDS = ['HR-335754-1234', 'HR-335754-1235', 'HR-335754-1236', 'HR-335754-1237', 'HR-335754-1238'];

async function renderedOutline(page: Page, stroke: string): Promise<string> {
  return page.evaluate(expectedStroke => {
    const pane = (window as any).map?.getPane?.('onMapEditorPane');
    const paths = Array.from((pane?.querySelectorAll('path') || []) as NodeListOf<SVGPathElement>);
    const candidates = paths.map(path => {
      const rect = path.getBoundingClientRect();
      return { path, area: rect.width * rect.height, stroke: getComputedStyle(path).stroke };
    }).filter(candidate => candidate.stroke === expectedStroke && candidate.area > 16)
      .sort((a, b) => b.area - a.area);
    // Compare only the primary live Leaflet outline's rendered geometry. The SVG path data omits
    // proposal IDs and other volatile feature properties, while Undo must restore the same shape.
    return candidates[0]?.path.getAttribute('d') || '';
  }, stroke);
}

async function openRowHouseEditor(page: Page): Promise<void> {
  await installLayerDatasets(page);
  await openCity(page);
  await page.evaluate(async ids => { await (window as any).CadastralParcelRepository.ensureIds(ids); }, BLOCK_PARCEL_IDS);
  await openParcel(page, 'proposals', BLOCK_PARCEL_IDS[0]);
  await page.locator('.multi-select-detect-btn').click();
  await expect.poll(() => page.evaluate(() => (window as any).multiParcelSelection.selectedParcels.size)).toBeGreaterThan(1);
  await closeParcel(page);
  await showSelectionDesignTab(page);
  await page.locator('.parcel-build-btn--row').click();
  await expect(page.locator('#rowhouse').locator('.on-map-editor__panel')).toBeVisible();
  await expect(page.locator('#btn-rowhouse-done')).toBeEnabled({ timeout: 20_000 });
}

async function openProfile(page: Page, username: string) {
  await page.locator('#username-display').click();
  const welcome = page.locator('#welcome-modal');
  if (await welcome.isVisible()) {
    await page.locator('#username-input').fill(username);
    await page.locator('#welcome-submit-btn').click();
  }
  await page.locator('#username-display').click();
  const profile = page.locator('.agent-dialog-modal');
  await expect(profile).toBeVisible();
  return profile;
}

test.describe('Remaining UI controls @features', () => {
  test('row-house Undo restores the prior generated preview after rotation', async ({ mockApi: page }) => {
    await openRowHouseEditor(page);
    const before = await renderedOutline(page, 'rgb(13, 110, 253)');
    expect(before).not.toBe('');
    await page.locator('#rowhouse-rotate-counterclockwise').click();
    await expect.poll(() => renderedOutline(page, 'rgb(13, 110, 253)')).not.toBe(before);
    // The Leaflet-owned Undo control lives in the map container beside the modal.
    const undo = page.locator('.geom-undo-button');
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect.poll(() => renderedOutline(page, 'rgb(13, 110, 253)')).toBe(before);
    await expect(undo).toBeDisabled();
  });

  test('site card and proposal panel minimize, switch tabs, and close independently', async ({ mockApi: page }) => {
    await openCity(page);
    await runParcelCommand(page, 15.9822, 45.80025, 'parcel.useAsSite');
    const card = page.locator('#site-panel');
    await expect(card).toBeVisible();
    const cardMinimize = card.locator('[data-site-action="minimize"]');
    await cardMinimize.click();
    await expect(cardMinimize).toHaveAttribute('aria-expanded', 'false');
    await expect(card).toHaveClass(/is-minimized/);
    await cardMinimize.click();
    await expect(cardMinimize).toHaveAttribute('aria-expanded', 'true');

    await card.locator('[data-site-action="propose"]').click();
    const panel = page.locator('#site-info-panel');
    await expect(panel).toBeVisible();
    const proposalsTab = panel.locator('[data-site-tab="proposals"]');
    await proposalsTab.click();
    await expect(proposalsTab).toHaveAttribute('aria-selected', 'true');
    const panelMinimize = panel.locator('[data-site-action="minimize-propose"]');
    await panelMinimize.click();
    await expect(panelMinimize).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toHaveClass(/is-minimized/);
    await panelMinimize.click();
    await panel.locator('[data-site-action="close-propose"]').click();
    await expect(panel).toBeHidden();
    await expect(card).toBeVisible();
  });

  test('proposal similarity opens the matching proposal details', async ({ mockApi: page }) => {
    await openCity(page);
    await openParcel(page, 'proposals', PARCEL_ID);
    const { sourceId, similarId } = await page.evaluate(({ parcelId, geometry }) => {
      const w = window as any;
      const sourceId = w.proposalStorage.addProposal({
        title: 'Unapplied park source for navigation', goal: 'park', city: 'zagreb', applied: false,
        lifecycleStatus: 'Active', cadastreParcelIds: [parcelId],
        structureProposal: { kind: 'park', applied: false, geometry }, geometry,
      });
      const similarId = w.proposalStorage.addProposal({
        title: 'Related park proposal for navigation', goal: 'park', city: 'zagreb', applied: false,
        lifecycleStatus: 'Active', cadastreParcelIds: [parcelId],
        structureProposal: { kind: 'park', applied: false, geometry }, geometry,
      });
      return { sourceId, similarId };
    }, { parcelId: PARCEL_ID, geometry: PARCEL_GEOMETRY });
    const details = page.locator('#proposal-details-panel');
    await page.evaluate(() => (window as any).showProposalDialog({ goal: 'park' }));
    const dialog = page.locator('.create-proposal-modal:visible');
    await expect(dialog).toBeVisible();
    const similar = dialog.locator(`.proposal-similar-item[data-proposal-id="${similarId}"]`);
    await expect(similar).toBeVisible();
    await similar.click();
    await expect.poll(() => page.evaluate(() => (window as any).currentlyHighlightedProposalId)).toBe(similarId);
    // Opening a similar proposal intentionally keeps the create dialog open; dismiss it before
    // the helper clicks Proposal actions in the inspector underneath.
    await dialog.getByRole('button', { name: 'Close design dialog', exact: true }).click();
    await expect(dialog).toBeHidden();
    await showProposal(page, similarId);
    await expect(details).toBeVisible();
    await expect(details).toContainText('Related park proposal for navigation');
  });

  test('logout dialog close keeps the profile open', async ({ mockApi: page }) => {
    await openCity(page);
    const profile = await openProfile(page, 'Logout close control actor');
    await profile.locator('.logout-button').click();
    const modal = page.locator('#logout-modal');
    await expect(modal).toBeVisible();
    await modal.locator('[data-logout-close]').click();
    await expect(modal).toBeHidden();
    await expect(profile).toBeVisible();
  });

  test('track speed picker close does not start a corridor', async ({ mockApi: page }) => {
    await openCity(page);
    await openParcel(page, 'proposals');
    await page.locator('.parcel-transport-btn--track').click();
    const modal = page.locator('#track-speed-modal');
    await expect(modal).toBeVisible();
    await modal.locator('[data-track-speed-close]').click();
    await expect(modal).toBeHidden();
    await expect(page.locator('#road-drawing-controls')).toBeHidden();
  });

  test('parcel coverage header close returns to Settings', async ({ mockApi: page }) => {
    await openCity(page);
    await page.locator('#settings-button').click();
    // Local (browser) data sits inside the Advanced accordion.
    const advanced = page.locator('#settings-sheet details.accordion-section[data-section="advanced"]');
    if (!(await advanced.evaluate((details: HTMLDetailsElement) => details.open))) await advanced.locator(':scope > summary').click();
    await page.locator('#settings-sheet section[data-section="data"] #showParcelCoverageButton').click();
    const modal = page.locator('#parcel-coverage-modal');
    await expect(modal).toBeVisible();
    await modal.locator('[data-parcel-coverage-close]').click();
    await expect(modal).toBeHidden();
    await expect(page.locator('#settings-sheet')).toBeVisible();
  });

  test('status log header close returns to Settings', async ({ mockApi: page }) => {
    await openCity(page);
    await page.evaluate(() => {
      (window as any).updateStatus('Status close control fixture');
      const error = Object.assign(new Error('Status diagnostics fixture'), { code: 'plan-export-failed' });
      (window as any).AppDiagnostics.report(error, { context: { surface: 'plan-file' } });
    });
    await page.locator('#settings-button').click();
    // Diagnostics sits inside the Advanced accordion.
    const advanced = page.locator('#settings-sheet details.accordion-section[data-section="advanced"]');
    if (!(await advanced.evaluate((details: HTMLDetailsElement) => details.open))) await advanced.locator(':scope > summary').click();
    const diagnostics = page.locator('#settings-sheet section[data-section="diagnostics"]');
    await diagnostics.locator('.status-bar').click();
    await expect(diagnostics.locator('#status-log-expanded')).toBeVisible();
    await diagnostics.locator('[data-status-open-log]').click();
    const modal = page.locator('#status-log-modal');
    await expect(modal).toBeVisible();

    const downloadStarted = page.waitForEvent('download');
    await modal.locator('[data-diagnostics-export]').click();
    const download = await downloadStarted;
    expect(download.suggestedFilename()).toBe('ugt-diagnostics.json');
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
    const exported = JSON.parse(Buffer.concat(chunks).toString());
    expect(exported).toMatchObject({ version: 1 });
    expect(exported.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'error', code: 'plan-export-failed', context: { surface: 'plan-file' } })
    ]));

    // The lasting sharing choice beside the download, kept in this browser.
    const share = modal.getByRole('checkbox', { name: 'Share anonymous step and error counts' });
    const sharing = () => page.evaluate(() => localStorage.getItem('ugt-diagnostics-sharing'));
    await expect(share).not.toBeChecked();
    expect(await sharing()).toBeNull();
    await share.check();
    await expect.poll(sharing).toBe('yes');
    await share.uncheck();
    await expect.poll(sharing).toBe('no');
    await share.check();
    await expect.poll(sharing).toBe('yes');

    await modal.locator('[data-diagnostics-clear]').click();
    expect(await page.evaluate(() => (window as any).AppDiagnostics.snapshot().entries)).toEqual([]);
    await modal.locator('[data-status-log-close]').click();
    await expect(modal).toBeHidden();
    await expect(page.locator('#settings-sheet')).toBeVisible();
  });

  test('Activity source, actor, controller, action, and result filters narrow events', async ({ mockApi: page }) => {
    await page.route('**/agent/activity**', route => route.fulfill({ json: { events: [
      {
        id: 'filter-human-propose', occurredAt: '2026-10-01T12:00:00Z', recordedAt: '2026-10-01T12:00:00Z',
        actor: { id: 'human-1', name: 'Filter Human', kind: 'human', controller: 'human' },
        action: { type: 'propose' }, entity: { type: 'agreement', id: 'filter-agreement-1' },
        source: 'live', message: 'Proposed filter test agreement', ok: true,
      },
      {
        id: 'filter-agent-create', occurredAt: '2026-10-01T11:00:00Z', recordedAt: '2026-10-01T11:00:00Z',
        actor: { id: 'agent-1', name: 'Filter Algorithm', kind: 'agent', controller: 'algorithm' },
        action: { type: 'create' }, entity: { type: 'design', id: 'filter-design-2' },
        source: 'live', message: 'Created filter test design', ok: true,
      },
      {
        id: 'filter-agent-failure', occurredAt: '2026-10-01T10:00:00Z', recordedAt: '2026-10-01T10:00:00Z',
        actor: { id: 'agent-2', name: 'Filter LLM', kind: 'agent', controller: 'llm' },
        action: { type: 'propose' }, entity: { type: 'agreement', id: 'filter-agreement-3' },
        source: 'live', message: 'Failed filter test agreement', ok: false,
      },
    ] } }));

    await openCity(page);
    await page.locator('#activity-button').click();
    const modal = page.locator('#activity-sheet');
    await expect(modal).toBeVisible();
    const content = modal.locator('#game-log-content');
    await expect(content).toContainText('Proposed filter test agreement');
    await expect(content).toContainText('Created filter test design');
    await expect(content).toContainText('Failed filter test agreement');

    await modal.locator('#activity-panel-controls details > summary').click();
    const field = (name: string) => modal.locator(`[data-activity-filter-field="${name}"]`);
    await selectNativeOption(field('source'), 'simulation');
    await expect(content).not.toContainText('Proposed filter test agreement');
    await selectNativeOption(field('source'), 'live');
    await expect(content).toContainText('Proposed filter test agreement');

    await selectNativeOption(field('kind'), 'human');
    await expect(content).toContainText('Proposed filter test agreement');
    await expect(content).not.toContainText('Created filter test design');
    await selectNativeOption(field('kind'), 'agent');
    await expect(content).toContainText('Created filter test design');
    await expect(content).not.toContainText('Proposed filter test agreement');

    await selectNativeOption(field('controller'), 'llm');
    await expect(content).toContainText('Failed filter test agreement');
    await expect(content).not.toContainText('Created filter test design');

    await selectNativeOption(field('controller'), 'algorithm');
    await selectNativeOption(field('action'), 'create');
    await expect(content).not.toContainText('Failed filter test agreement');
    await expect(content).toContainText('Created filter test design');

    await selectNativeOption(field('status'), 'failed');
    await expect(content).toContainText(/No matching activity/i);
    await selectNativeOption(field('status'), 'success');
    await expect(content).toContainText('Created filter test design');
    await selectNativeOption(field('controller'), 'all');
    await selectNativeOption(field('kind'), 'all');
    await selectNativeOption(field('action'), 'propose');
    await selectNativeOption(field('status'), 'failed');
    await expect(content).toContainText('Failed filter test agreement');
    await expect(content).not.toContainText('Proposed filter test agreement');
    await selectNativeOption(field('status'), 'success');
    await expect(content).toContainText('Proposed filter test agreement');
    await expect(content).not.toContainText('Failed filter test agreement');
  });

  test('actor explorer search narrows profiles and activity, then restores the list', async ({ mockApi: page }) => {
    await page.route('**/agent/activity**', route => route.fulfill({ json: { events: [
      {
        id: 'search-ari', occurredAt: '2026-10-01T12:00:00Z', recordedAt: '2026-10-01T12:00:00Z',
        actor: { id: 'search-human', name: 'Ari Steward', kind: 'human', controller: 'human' },
        action: { type: 'propose' }, entity: { type: 'agreement', id: 'search-park' },
        source: 'live', message: 'Proposed a river park', ok: true,
      },
      {
        id: 'search-agent', occurredAt: '2026-10-01T11:00:00Z', recordedAt: '2026-10-01T11:00:00Z',
        actor: { id: 'search-agent', name: 'Block Planner', kind: 'agent', controller: 'algorithm' },
        action: { type: 'create' }, entity: { type: 'design', id: 'search-square' },
        source: 'live', message: 'Created a square design', ok: true,
      },
    ] } }));
    await page.goto('/actor-explorer.html');
    const profiles = page.locator('.ae-profile-grid .cb-option');
    const events = page.locator('.ae-event');
    const activity = page.locator('.ae-activity');
    await expect(profiles).toHaveCount(2);
    await expect(activity).toContainText('Choose an actor to see its activity.');
    const search = page.getByRole('searchbox', { name: 'Search actor, agreement, run or transaction' });
    await search.fill('Ari');
    await expect(profiles).toHaveCount(1);
    await expect(profiles).toContainText('Ari Steward');
    await page.getByRole('button', { name: /Ari Steward/ }).click();
    await expect(events).toHaveCount(1);
    await expect(events).toContainText('Proposed a river park');

    await page.getByRole('button', { name: 'Clear selection' }).click();
    await search.fill('search-square');
    await expect(profiles).toHaveCount(1);
    await expect(profiles).toContainText('Block Planner');
    await page.getByRole('button', { name: /Block Planner/ }).click();
    await expect(events).toHaveCount(1);
    await expect(events).toContainText('Created a square design');
    await page.getByRole('button', { name: 'Clear selection' }).click();
    await expect(profiles).toHaveCount(2);
    await expect(activity).toContainText('Choose an actor to see its activity.');
  });

  test('the watched-area name filter narrows the list, also when a monitor opens it', async ({ mockApi: page }) => {
    await openCity(page);
    await page.locator('#activity-button').click();
    await page.locator('#activity-watched-tab').click();
    await expect(page.locator('#activity-watched-pane')).toBeVisible();
    const inlineList = page.locator('#activity-watched-areas-list');
    const inlineFilter = inlineList.locator('.area-monitor-list-filter');
    await expect(inlineFilter).toBeVisible();
    await inlineFilter.fill('vukovarska');
    await expect(inlineList.locator('.area-monitor-list-item:not([hidden])')).toHaveCount(1);
    await expect(inlineList.locator('.area-monitor-list-item:not([hidden])')).toContainText('Vukovarska Corridor');
    await inlineFilter.fill('no such area');
    await expect(inlineList.locator('.area-monitor-list-message:not([hidden])')).toContainText('No monitors match');

    await installAreaMonitorSpaFallback(page);
    await page.goto('/monitors/1?city=zg', { waitUntil: 'domcontentloaded' });
    const detail = page.locator('#area-monitor-detail-panel');
    await expect(detail).toBeVisible();
    // A monitor's "List other monitors" opens the same Watched areas list.
    await detail.locator('#am-list-others').click();
    const sheetList = page.locator('#activity-watched-areas-list');
    const sheetFilter = sheetList.locator('.area-monitor-list-filter');
    await expect(sheetFilter).toBeVisible();
    await sheetFilter.fill('jarunski');
    await expect(sheetList.locator('.area-monitor-list-item:not([hidden])')).toHaveCount(1);
    await expect(sheetList.locator('.area-monitor-list-item:not([hidden])')).toContainText('Zapadni Jarunski Most');
    await sheetFilter.fill('unmatched');
    await expect(sheetList.locator('.area-monitor-list-message:not([hidden])')).toContainText('No monitors match');
  });

  test('anchor dialog checkboxes determine which parcels are submitted', async ({ mockApi: page }) => {
    await openCity(page);
    await page.evaluate(() => {
      const w = window as any;
      w.solanaWalletManager = { getState: () => ({ status: 'connected', accounts: ['e2e-owner'], cluster: 'devnet' }) };
      w.resolveParcelNftAddressSolana = async () => '4zadC1FgWPQLv6qv66mjEBthBqTvrmxL5oDcHQzNtkV1';
      w.__mintedParcelIds = [];
      w.SolanaParcelAnchors = { anchorParcels: async (parcelIds: string[]) => {
        w.__mintedParcelIds.push(...parcelIds);
        return { anchoredParcelIds: parcelIds, transactions: [{ parcelIds, txHash: 'e2e-parcel-anchor' }], alreadyAnchored: [], skipped: [] };
      } };
      const feature = (parcelId: string) => ({ type: 'Feature', properties: { parcelId }, geometry: null });
      void w.ParcelsUIClaim.openParcelMintModal({ parcels: [
        { parcelId: 'TEST-PARCEL-1', parcelName: 'Test Parcel One', feature: feature('TEST-PARCEL-1') },
        { parcelId: 'TEST-PARCEL-2', parcelName: 'Test Parcel Two', feature: feature('TEST-PARCEL-2') },
      ] });
    });
    const dialog = page.locator('.parcel-mint-modal');
    await expect(dialog).toBeVisible();
    const first = dialog.locator('#parcel-mint-checkbox-0');
    const second = dialog.locator('#parcel-mint-checkbox-1');
    await expect(first).toBeChecked();
    await expect(second).toBeChecked();
    await first.uncheck();
    await expect(first).not.toBeChecked();
    await dialog.getByRole('button', { name: 'Mint anchor', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Some anchors are minted');
    await expect.poll(() => page.evaluate(() => (window as any).__mintedParcelIds)).toEqual(['TEST-PARCEL-2']);
  });

  test('X-ray on the 2D map draws a proposed building\'s estimated storey and clears it on close', async ({ mockApi: page }) => {
    await openCity(page);
    await page.evaluate(async ({ parcelId, geometry }) => {
      const w = window as any;
      await w.CadastralParcelRepository.ensureIds([parcelId]);
      w.proposedBuildings = [{
        type: 'Feature', id: 'suggested-layout-control-fixture', geometry,
        properties: { parcelId, height: 10, levels: 3, name: 'Suggested layout fixture' },
      }];
      w.dispatchEvent(new Event('proposedBuildingsUpdated'));
    }, { parcelId: PARCEL_ID, geometry: PARCEL_GEOMETRY });
    await openPlanningSection(page, 'floor-plans');
    const xray = page.locator('#three-mode-xray');
    await expect(xray).toBeVisible();
    await expect(xray).toHaveAttribute('aria-pressed', 'false');
    await xray.click();
    await expect(xray).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#three-xray-toolbar')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).__xray2D.snapshot().drawn)).toBeGreaterThan(0);
    await expect.poll(() => new URL(page.url()).searchParams.get('xray')).toBe('proposed');
    await page.locator('#three-xray-close').click();
    await expect(xray).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#three-xray-toolbar')).toBeHidden();
    await expect.poll(() => page.evaluate(() => (window as any).__xray2D.snapshot().drawn)).toBe(0);
    expect(new URL(page.url()).searchParams.has('xray')).toBe(false);
  });

  test('station height and bearing controls synchronize and save their new values', async ({ mockApi: page }) => {
    await openCity(page);
    const stationId = await page.evaluate(async ({ parcelId, geometry }) => {
      const w = window as any;
      await w.CadastralParcelRepository.ensureIds([parcelId]);
      const center = [15.9822, 45.80025];
      return w.proposalStorage.addProposal({
        proposalId: 'remaining-controls-station', title: 'Editable elevated station', description: 'Station input test.',
        offer: 100, offerCurrency: 'EUR', city: 'zg', goal: 'station', lifecycleStatus: 'Active', applied: false,
        cadastreParcelIds: [parcelId], structureProposal: {
          kind: 'station', stationType: 'elevated', center, bearing: 37, platformHeightM: 12,
          geometry, modelVersion: w.TransitStationModels?.MODEL_VERSION || 1,
        },
      });
    }, { parcelId: PARCEL_ID, geometry: PARCEL_GEOMETRY });
    await showProposal(page, stationId);
    await page.locator('#proposal-details-footer .btn-edit-geometry').click();
    const editor = page.locator('#station-geometry-editor');
    await expect(editor.locator('.on-map-editor__panel')).toBeVisible();
    const bearingRange = editor.locator('[data-station-editor-bearing-range]');
    const bearing = editor.locator('[data-station-editor-bearing]');
    const height = editor.locator('[data-station-editor-height]');
    await bearing.fill('52');
    await bearing.press('Tab');
    await expect(bearingRange).toHaveValue('52');
    await bearingRange.focus();
    await page.keyboard.press('ArrowRight');
    await expect(bearingRange).toHaveValue('53');
    await expect(bearing).toHaveValue('53');
    await height.fill('14.5');
    await height.press('Tab');
    await expect(height).toHaveValue('14.5');
    await editor.locator('[data-station-editor-action="save"]').click();
    // A local station is saved in place: same record, same id.
    await expect.poll(() => page.evaluate(id => (window as any).proposalStorage.getProposal(id)?.structureProposal?.bearing, stationId)).toBe(53);
    const saved = await page.evaluate(id => {
      const proposal = (window as any).proposalStorage.getProposal(id);
      return {
        id: proposal?.proposalId,
        bearing: proposal?.structureProposal?.bearing,
        height: proposal?.structureProposal?.platformHeightM,
        geometry: proposal?.structureProposal?.geometry,
      };
    }, stationId);
    expect(saved.id).toBe(stationId);
    expect(saved.bearing).toBe(53);
    expect(saved.height).toBe(14.5);
    expect(saved.geometry).toBeTruthy();
    await page.reload();
    await openCity(page);
    const reloaded = await page.evaluate(id => {
      const proposal = (window as any).proposalStorage.getAllProposals().find((item: any) => item.proposalId === id);
      return {
        bearing: proposal?.structureProposal?.bearing,
        height: proposal?.structureProposal?.platformHeightM,
        geometry: proposal?.structureProposal?.geometry,
      };
    }, saved.id);
    expect(reloaded).toEqual({ bearing: 53, height: 14.5, geometry: saved.geometry });
  });
});
