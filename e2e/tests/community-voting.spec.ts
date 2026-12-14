// UI boundaries: identities remain local; shared ballots expose revision and private history.
import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { openCity, stubBasemapTiles, PARCEL_ID, runParcelCommand } from '../helpers/runtime';
import { installLayerDatasets, FIXTURE_ROAD_PARCEL_ID } from '../helpers/mocks/layer-datasets';
import { applyLayout, agreementEditor, editorSave, editorClosed, storedAgreements, proposeOverPark, openAgreementDecision, agreementPanel } from '../helpers/agreements';
import { fileAgreement, pageIndex } from '../helpers/mocks/shared-server';
import { followLink } from '../helpers/links';
import { selectNativeOption } from '../helpers/controls';

test('organiser generates and restores local assignments while the agreement stores only verifiers', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  const { layoutId } = await applyLayout(page);
  await page.evaluate(id => {
    const w = window as any;
    const plan = w.PlanComposition.create('Community plan', [w.proposalStorage.getProposal(id)], w.MapShare.capture(w));
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
  }, layoutId);
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster=editor.locator('[data-voting-roster]');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  await expect(roster).toBeVisible();
  await editor.locator('[data-agreement-title]').fill('Residents vote');
  const traffic:string[]=[];
  page.on('request',request=>traffic.push(request.url()+' '+(request.postData()||'')));
  await roster.locator('[data-roster-count]').fill('3');
  await roster.locator('[data-roster-action="generate"]').click();
  await expect(roster).toContainText('3 eligible codes prepared');
  page.once('dialog',dialog=>dialog.accept());
  await roster.locator('[data-roster-action="remove"]').click();
  await expect(roster).toContainText('0 eligible codes prepared');
  await expect(roster.locator('[data-roster-action="remove"]')).toHaveCount(0);
  await expect(editorSave(editor)).toBeEnabled();
  await roster.locator('[data-roster-labels]').fill('local-only-resident@example.test\nLocal resident B');
  await roster.getByLabel('Household for these people (optional)').fill('12 Acacia Avenue');
  await roster.locator('[data-roster-action="generate"]').click();
  // The plan claims no street code, so the rule is one held on any plan (Strong Suburbs needs its code).
  await roster.getByLabel('Ballot rule').selectOption({label:'Street vote — 2023 government consultation'});
  await expect(roster.locator('[data-roster-rule-source]')).toContainText('at least 60% of those eligible');
  // The rule names the document it comes from, and links it.
  await followLink(page, roster.locator('[data-roster-rule-source]').getByRole('link', { name: 'Street vote development orders consultation' }),
    'https://www.gov.uk/government/consultations/street-vote-development-orders-consultation/street-vote-development-orders');
  await expect(roster).toContainText('2 eligible codes prepared');
  await expect(editorSave(editor)).toBeDisabled();
  const downloaded=page.waitForEvent('download');
  await roster.locator('[data-roster-action="save"]').click();
  const file=await downloaded;
  const local=JSON.parse(fs.readFileSync((await file.path())!, 'utf8'));
  expect(local.entries).toHaveLength(2);
  expect(local.entries[0].label).toBe('local-only-resident@example.test');
  await expect(editorSave(editor)).toBeEnabled();
  const csvDownload=page.waitForEvent('download');
  await roster.locator('[data-roster-action="csv"]').click();
  const csvFile=await csvDownload;
  const csv=fs.readFileSync((await csvFile.path())!, 'utf8');
  expect(csvFile.suggestedFilename()).toBe('voting-codes.csv');
  expect(csv).toContain('Person,Household,Code\r\n');
  expect(csv).toContain(`"${local.entries[0].label}","12 Acacia Avenue","${local.entries[0].code}"`);
  // Open a saved voter list replaces the draft's list after a confirmation.
  page.once('dialog',dialog=>dialog.accept());
  const listChooser=page.waitForEvent('filechooser');
  await roster.getByRole('button',{name:'Open a saved voter list'}).click();
  await (await listChooser).setFiles({name:'voter-list.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(local))});
  await expect(roster.locator('[data-roster-progress]')).toHaveText('');
  await expect(editorSave(editor)).toBeEnabled();
  await editorSave(editor).click();
  await editorClosed(page);
  const [saved]=await storedAgreements(page);
  expect(saved.consultation.voting.codeHashes).toHaveLength(2);
  // One household of two residents and the pinned rule; the household label itself stays local.
  expect(saved.consultation.voting).toMatchObject({schema:'community-voting/v2',households:[saved.consultation.voting.codeHashes],
    rule:{id:'gb-street-vote-consultation-2023',version:'2026-11-25'}});
  expect(JSON.stringify(saved)).not.toContain('Acacia');
  expect(JSON.stringify(saved)).not.toContain(local.entries[0].code);
  expect(JSON.stringify(saved)).not.toContain(local.entries[0].label);
  expect(traffic.join('\n')).not.toContain(local.entries[0].label);
  expect(traffic.join('\n')).not.toContain(local.entries[0].code);
});

async function openCommunityPlanWithoutCodes(page: Page) {
  await stubBasemapTiles(page);
  const { layoutId } = await applyLayout(page);
  await page.evaluate(id => {
    const w = window as any;
    const plan = w.PlanComposition.create('Community plan without codes', [w.proposalStorage.getProposal(id)], w.MapShare.capture(w));
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
  }, layoutId);
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster=editor.locator('[data-voting-roster]');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  await editor.locator('[data-agreement-title]').fill('Residents vote without codes');
  return { editor, roster };
}

test('starting a vote from saved terms keeps the plan and ballot rule in a new draft', async ({ mockApi: page }) => {
  const { editor, roster } = await openCommunityPlanWithoutCodes(page);
  const rule = 'gb-street-vote-consultation-2023@2026-11-25';
  await selectNativeOption(roster.locator('[data-roster-rule]'), rule);
  await expect(roster.locator('[data-roster-terms]')).toBeVisible();
  await editorSave(editor).click();
  await editorClosed(page);
  const [terms] = await storedAgreements(page);
  expect(terms.consultation.voting.codeHashes).toEqual([]);
  await page.evaluate(id => (window as any).AgreementPanel.open(id), terms.id);
  const start = 'Start a vote on these terms';
  await agreementPanel(page).getByRole('button', { name: start }).press('Enter');
  await expect(editor.locator('#agreement-editor-title')).toHaveText(start);
  await expect(editor.locator('[data-agreement-title]')).toHaveValue(terms.title);
  await expect(editor.locator('select[data-agreement-plan]')).toHaveValue(terms.plan.cid);
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await expect(roster.locator('[data-roster-rule]')).toHaveValue(rule);
  await roster.locator('[data-roster-count]').fill('2');
  await roster.locator('[data-roster-action="generate"]').click();
  await expect(roster).toContainText('2 eligible codes prepared');
  expect(await storedAgreements(page)).toEqual([terms]);
});

test('organiser can remove code voting from a draft before saving the agreement', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  const { editor, roster } = await openCommunityPlanWithoutCodes(page);
  await roster.locator('[data-roster-count]').fill('1');
  await roster.locator('[data-roster-action="generate"]').click();
  await expect(roster).toContainText('1 eligible codes prepared');
  page.once('dialog',dialog=>dialog.accept());
  await roster.locator('[data-roster-action="remove"]').click();
  await expect(roster).toContainText('0 eligible codes prepared');
  await expect(roster.locator('[data-roster-action="remove"]')).toHaveCount(0);
  await expect(editorSave(editor)).toBeEnabled();
  await editorSave(editor).click();
  await editorClosed(page);
  const [saved]=await storedAgreements(page);
  expect(saved.rule.electorate).toBe('community');
  expect(saved.consultation).not.toHaveProperty('voting');
});

test('organiser generates codes from a resident CSV, regroups a household and keeps the groups in the agreement', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  const { layoutId } = await applyLayout(page);
  await page.evaluate(id => {
    const w = window as any;
    const plan = w.PlanComposition.create('Street vote plan', [w.proposalStorage.getProposal(id)], w.MapShare.capture(w));
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
  }, layoutId);
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster=editor.locator('[data-voting-roster]');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  await editor.locator('[data-agreement-title]').fill('Street vote');
  // The import is a native button, so the keyboard opens the file picker.
  const chooser=page.waitForEvent('filechooser');
  await roster.getByRole('button',{name:'Generate codes from a resident CSV'}).press('Enter');
  await (await chooser).setFiles({name:'residents.csv',mimeType:'text/csv',
    buffer:Buffer.from('Person,Household\r\nResident A,No. 1\r\nResident B,No. 1\r\nResident C,No. 3\r\n')});
  await expect(roster).toContainText('3 eligible codes prepared');
  await roster.getByText('Show local code assignments').click();
  await roster.getByLabel('Household of Resident C').fill('No. 1');
  await roster.getByLabel('Household of Resident C').press('Tab');
  // Years at the address stay in the local voter list, for a rule that counts long residents.
  await roster.getByLabel('Years at the address of Resident A').fill('12');
  await roster.getByLabel('Years at the address of Resident A').press('Tab');
  await selectNativeOption(roster.getByLabel('Ballot rule'), {label:'Street vote — 2023 government consultation'});
  await expect(editorSave(editor)).toBeDisabled();
  const downloaded=page.waitForEvent('download');
  await roster.locator('[data-roster-action="save"]').click();
  const local=JSON.parse(fs.readFileSync((await (await downloaded).path())!, 'utf8'));
  expect(local.entries.map((row:any)=>row.household)).toEqual(['No. 1','No. 1','No. 1']);
  expect(local.entries.map((row:any)=>row.years ?? null)).toEqual([12,null,null]);
  await expect(editorSave(editor)).toBeEnabled();
  await editorSave(editor).click();
  await editorClosed(page);
  const [saved]=await storedAgreements(page);
  expect(saved.consultation.voting.households).toEqual([saved.consultation.voting.codeHashes]);
  expect(saved.consultation.voting.rule).toEqual({id:'gb-street-vote-consultation-2023',version:'2026-11-25'});
  expect(JSON.stringify(saved)).not.toContain('Resident');
});

test('a voter checks, changes and reviews one ballot without a wallet', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);await openCity(page);
  const initial=await proposeOverPark(page,{title:'Community vote'}),index=pageIndex(page);
  const code='KRM-TAV-DBN-WEX-HPS';
  const voting=await page.evaluate(async code=>{const w=window as any,id=crypto.randomUUID();return w.CommunityVoting.configuration({schema:'community-voting/v2',id,codeHashes:[await w.CommunityVoting.codeHash(id,code),await w.CommunityVoting.codeHash(id,'ABC-DEF-GHJ-KMN-PQR')],rule:{id:'gb-street-vote-strong-suburbs',version:'2026-11-25'}});},code);
  const base=index.agreements.get(initial.cid)!.content;
  const content={...base,consultation:{organiser:null,participationUrl:null,voting}};
  // Owner sign-off is a separate owners' agreement on the same plan, listed beside the resident result.
  fileAgreement(index,{...base,title:'Owners sign off',rule:{...base.rule,electorate:'owners'}});
  const cid=fileAgreement(index,content);let version=0,publicReads=0,choice:string|null=null;const history:any[]=[];
  // The index's before / after picture of it (a 1×1 PNG).
  index.agreements.get(cid)!.screenshotPairUrl='https://images.example.test/pair.png';
  await page.route('https://images.example.test/**',route=>route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=','base64')}));
  await page.route(`**/agreements/${cid}/voting**`,async route=>{
    const request=route.request(),body=request.method()==='POST'?request.postDataJSON():null;
    if(!body)publicReads++;
    if(body){expect(body.code.replace(/[ -]/g,'').toUpperCase()).toBe(code.replace(/-/g,''));}
    if(request.url().endsWith('/ballot')){
      expect(body.expectedVersion).toBe(version);expect(body.requestId).toMatch(/^[a-f0-9-]{36}$/);
      choice=body.choice;version++;history.push({version,choice,occurredAt:new Date().toISOString()});
    }
    // The API evaluates the rule; this mock answers what it would for two one-person households.
    const support=choice==='support'?1:0,voted=version?1:0;
    const tests=[{measure:'cast-support',count:support,total:voted,needed:voted?1:0,met:support>0},
      {measure:'household-turnout',count:voted,total:2,needed:1,met:voted>0},{measure:'household-support',count:support,total:voted,needed:voted?1:0,met:support>0}]
      .map(test=>({...test,numerator:test.measure==='cast-support'?3:1,denominator:test.measure==='cast-support'?5:2,strict:false}));
    await route.fulfill({contentType:'application/json',body:JSON.stringify({agreementCid:cid,enabled:true,eligible:2,votes:voted,closed:false,
      counts:{support,oppose:choice==='oppose'?1:0,abstain:choice==='abstain'?1:0},households:{eligible:2,voted,supporting:support},
      rule:{id:'gb-street-vote-strong-suburbs',version:'2026-11-25',tests,passed:tests.every(test=>test.met),final:false},
      ...(body?{entry:{version,choice,history}}:{})})});
  });
  await page.goto(`/agreements/${cid}?city=zg`);
  // The link reloads at its plan's saved view before the agreement opens; wait for it before picking a tab.
  await expect(agreementPanel(page)).toBeVisible({ timeout: 45_000 });
  await openAgreementDecision(page);
  const panel=page.locator('[data-community-voting]');await expect(panel).toBeVisible({timeout:45_000});
  // The vote is named for assistive technology without a visible heading, and comes before its progress.
  await expect(panel).toHaveAttribute('aria-label','Vote with a code');
  await expect(panel.getByRole('heading',{name:'Vote with a code'})).toHaveCount(0);
  await expect(panel.locator('.voting-tally')).toBeVisible();
  expect(await panel.evaluate(el=>!!(el.querySelector('[data-voting-code]')!.compareDocumentPosition(el.querySelector('.voting-tally')!)&Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  // The panel opens on the picture; clicking it shows it enlarged, Escape closes it.
  await agreementPanel(page).locator('[data-agreement-action="enlarge-picture"]').click();
  const enlarged=page.locator('.community-pictures-dialog');
  await expect(enlarged.locator('img')).toHaveAttribute('src','https://images.example.test/pair.png');
  await page.keyboard.press('Escape');await expect(enlarged).toHaveCount(0);
  const turnout=panel.locator('[data-voting-meter="turnout"]');
  await expect(turnout).toHaveAttribute('value','0');
  await expect(turnout).toHaveAttribute('max','2');
  await expect(panel.locator('[data-voting-meter="support"]')).toHaveAttribute('value','0');
  await expect(panel.locator('[data-voting-meter="support"]')).toHaveAttribute('max','1');
  await expect(panel).toContainText('Not yet voted: 2');
  // The Decisions tab counts votes cast of eligible voters.
  await expect(page.locator('#click-stack .click-stack__content-tabs').getByRole('tab',{name:'Decisions (0/2)',exact:true})).toBeVisible();
  await expect(panel.locator('[data-voting-rule]')).toHaveAttribute('data-voting-rule','not-passing');
  await expect(panel.locator('[data-voting-rule]')).toContainText('Not passing');
  await expect(panel.locator('[data-voting-test="household-turnout"]')).toContainText('0 of 2 · needs 1 (at least 50%)');
  // The tally names the rule's source document and links it.
  await followLink(page, panel.locator('.voting-tally-note').getByRole('link', { name: 'Strong Suburbs' }),
    'https://policyexchange.org.uk/wp-content/uploads/2022/10/Strong-Suburbs.pdf');
  await expect(panel.locator('.voting-owners')).toContainText('Owners sign off');
  const before=publicReads;
  await panel.getByRole('button',{name:'Refresh results'}).click();
  await expect.poll(()=>publicReads).toBe(before+1);
  await expect(panel.getByRole('button',{name:'Refresh results'})).not.toHaveAttribute('aria-busy','true');
  await panel.locator('[data-voting-code]').fill(code.toLowerCase().replace(/-/g,' '));
  await panel.getByRole('button',{name:'Check my vote'}).click();await expect(panel).toContainText('No vote yet');
  await panel.getByRole('radio',{name:'Support',exact:true}).check();await panel.getByRole('button',{name:'Save my vote'}).click();
  await expect(panel).toContainText('Your vote was saved and read back.');await expect(panel.locator('tbody tr')).toHaveCount(1);
  await expect(turnout).toHaveAttribute('value','1');
  await expect(turnout).toHaveAttribute('aria-valuetext','1 of 2 voted · 50%');
  await expect(panel.locator('[data-voting-result="support"]')).toContainText('1 · 100%');
  await expect(panel.locator('[data-voting-rule]')).toHaveAttribute('data-voting-rule','passing');
  await expect(panel).toContainText('Households voted: 1 of 2');
  await panel.getByRole('radio',{name:'Oppose',exact:true}).check();await panel.getByRole('button',{name:'Save my vote'}).click();
  await expect(panel.locator('tbody tr')).toHaveCount(2);await expect(panel.locator('[data-voting-meter="support"]')).toHaveAttribute('value','0');
  await expect(panel.locator('[data-voting-result="oppose"]')).toContainText('1 · 100%');
  await expect(turnout).toHaveAttribute('value','1');
  await panel.getByRole('button',{name:'Refresh history'}).click();await expect(panel.locator('tbody tr')).toHaveCount(2);
  await panel.getByRole('button',{name:'Use another code'}).click();await expect(panel.locator('[data-voting-code]')).toHaveValue('');
  await panel.locator('.voting-owners').getByRole('button',{name:'Open'}).click();
  await expect(page.locator('#agreement-panel-title')).toHaveText('Owners sign off',{timeout:45_000});
});

// Living Tradition's street vote covers only eligible houses: the editor reads the plan's raised
// houses from the shared API's building facts, lists them, and holds the agreement until each one
// passes; the stored record keeps that check.
test('a Living Tradition street vote waits until every covered house is eligible and records the check', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  const fact = (value: unknown) => ({ value, source: 'osm', key: 'k', raw: String(value) });
  // Not listed: the heritage register (England's National Heritage List) has no entry reaching them.
  const notListed = { value: { listed: false, grade: null, register: 'National Heritage List for England', reference: null, name: null, url: 'https://www.planning.data.gov.uk/dataset/listed-building', basis: 'none' }, source: 'gb-eng-nhle', key: 'listed-building', raw: 'no entry' };
  const georgian = { storeys: fact(3), built: fact({ from: 1828, to: 1830 }), roof_shape: fact('flat'), parapet: fact(true), height_m: null, footprint_m2: fact(45.6), row_size: fact(20), heritage: notListed };
  const parapetTagged = new Set(['osm:way/101']);
  // No. 102 shares its row with a listed entry the register cannot place until its address is mapped.
  const entry = { reference: '1195683', name: 'NUMBERS 26 TO 50', grade: 'II', url: 'https://historicengland.org.uk/listing/the-list/list-entry/1195683' };
  const rowUncertain = new Set(['osm:way/102']);
  const reads: string[] = [];
  await page.route('https://zagreb.lol/api/building-facts*', route => {
    const ids = new URL(route.request().url()).searchParams.get('ids')!.split(',');
    reads.push(ids.join(','));
    route.fulfill({ json: { fields: [], sources: [], buildings: ids.map(id => ({ id, found: true,
      facts: { ...georgian, parapet: parapetTagged.has(id) ? fact(true) : null, heritage: rowUncertain.has(id) ? null : notListed },
      unknown_reasons: rowUncertain.has(id) ? { heritage: { code: 'row-uncertain', message: 'A listed entry on this row may cover this house.', entries: [entry] } } : {},
      edit: { url: `https://www.openstreetmap.org/edit?editor=id&way=${id.split('/')[1]}`, source: 'OpenStreetMap', keys: { parapet: 'building:parapet' } },
      // Tagging the parapet is an OpenStreetMap edit, so it raises the building's version.
      source_version: { version: parapetTagged.has(id) ? 3 : 2, changed: '2026-11-27T15:00:00Z' } })) } });
  });
  const { layoutId } = await applyLayout(page);
  await page.evaluate(id => {
    const w = window as any;
    // The plan raises two existing houses with a mansard (Based on existing buildings).
    const design = w.proposalStorage.getProposal(id);
    const raised = (source: string) => ({ type: 'Feature', geometry: null, properties: { type: 'proposedBuilding', basedOnExisting: true, sourceBuildingId: source, roof: 'mansard' } });
    design.geometry = { ...(design.geometry || {}), buildings: [raised('w101'), raised('w102')] };
    const plan = w.PlanComposition.create('Mansard street', [design], w.MapShare.capture(w));
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
  }, layoutId);
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster = editor.locator('[data-voting-roster]'), covered = editor.locator('.voting-eligibility');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  await roster.locator('[data-roster-count]').fill('2');
  await roster.locator('[data-roster-action="generate"]').click();
  await roster.getByLabel('Ballot rule').selectOption({ label: 'Street vote — Living Tradition mansards' });
  await expect(covered).toContainText('1 of 2 covered houses eligible');
  const blocked = covered.locator('li[data-verdict="unknown"]');
  await expect(blocked).toContainText('unknown 17.2, 17.9');
  await expect(blocked.getByRole('link', { name: 'Edit in OpenStreetMap' })).toHaveAttribute('href', 'https://www.openstreetmap.org/edit?editor=id&way=102');
  // Each test it does not pass, in the building card's words: the key to add, the register's reason and its entry.
  const tests = blocked.getByRole('list', { name: 'Tests not passed by Building way/102' });
  await expect(tests.locator('li[data-status="unknown"]').first()).toContainText('17.2 Parapet along the whole street front: Unknown Add building:parapet in OpenStreetMap');
  await expect(tests.locator('li').nth(1)).toContainText('17.9 Not Grade I or II* listed: Unknown A listed entry on this row may cover this house');
  await expect(tests.getByRole('link', { name: 'List entry 1195683' })).toHaveAttribute('href', entry.url);
  const downloaded = page.waitForEvent('download');
  await roster.locator('[data-roster-action="save"]').click();
  await downloaded;
  await expect(editorSave(editor)).toBeDisabled();
  await expect(editor.locator('[data-agreement-waiting]')).toContainText('Not every covered house is known to be eligible yet');
  // The author tags No. 102's parapet and address in OpenStreetMap (the register then matches it, not listed) and checks again.
  parapetTagged.add('osm:way/102');
  rowUncertain.delete('osm:way/102');
  await covered.getByRole('button', { name: 'Check again' }).click();
  await expect(covered).toContainText('2 of 2 covered houses eligible');
  await expect(editorSave(editor)).toBeEnabled();
  await editorSave(editor).click();
  await editorClosed(page);
  const [saved] = await storedAgreements(page);
  expect(saved.consultation.voting.rule).toEqual({ id: 'gb-street-vote-living-tradition', version: '2026-11-27' });
  expect(saved.consultation.voting.eligibility.houses.map((house: any) => [house.id, house.verdict])).toEqual([['osm:way/101', 'eligible'], ['osm:way/102', 'eligible']]);
  expect(reads.at(-1)).toBe('osm:way/101,osm:way/102');
});

// The author adds a covered house's missing parapet in the editor itself: signs in with their
// OpenStreetMap account in a popup, the tag is saved in one changeset as their edit, and the house
// counts as eligible at once, though the shared API's copy of OSM has not caught up yet.
test('an author saves a covered house\'s missing parapet to OpenStreetMap and the vote can start at once', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  const fact = (value: unknown) => ({ value, source: 'osm', key: 'k', raw: String(value) });
  const notListed = { value: { listed: false, grade: null, register: 'National Heritage List for England', reference: null, name: null, url: 'https://www.planning.data.gov.uk/dataset/listed-building', basis: 'none' }, source: 'gb-eng-nhle', key: 'listed-building', raw: 'no entry' };
  const georgian = { storeys: fact(3), built: fact({ from: 1828, to: 1830 }), roof_shape: fact('flat'), parapet: fact(true), height_m: null, footprint_m2: fact(45.6), row_size: fact(20), heritage: notListed };
  // The shared API keeps answering No. 102 without a parapet at version 2: its OSM copy lags.
  await page.route('https://zagreb.lol/api/building-facts*', route => {
    const ids = new URL(route.request().url()).searchParams.get('ids')!.split(',');
    route.fulfill({ json: { fields: [], sources: [], buildings: ids.map(id => ({ id, found: true,
      facts: { ...georgian, parapet: id === 'osm:way/102' ? null : fact(true) }, unknown_reasons: {},
      edit: { url: `https://www.openstreetmap.org/edit?editor=id&way=${id.split('/')[1]}`, source: 'OpenStreetMap', keys: { parapet: 'building:parapet', roof_shape: 'roof:shape', storeys: 'building:levels' } },
      source_version: { version: 2, changed: '2026-11-27T15:00:00Z' } })) } });
  });
  // OpenStreetMap: sign-in (the popup returns to our callback page), the account, and the edit.
  const osm: string[] = [];
  const context = page.context();
  await context.route('https://www.openstreetmap.org/oauth2/authorize*', route => {
    const state = new URL(route.request().url()).searchParams.get('state');
    osm.push('authorize');
    route.fulfill({ status: 302, headers: { location: `${new URL(page.url()).origin}/osm-callback.html?code=the-code&state=${state}` } });
  });
  await context.route('https://www.openstreetmap.org/oauth2/token', route => { osm.push(`token ${route.request().postData()?.includes('code=the-code')}`); route.fulfill({ json: { access_token: 'tok' } }); });
  await context.route('https://api.openstreetmap.org/api/0.6/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/0.6/', '');
    osm.push(`${request.method()} ${path}`);
    if (path === 'user/details.json') return route.fulfill({ json: { user: { id: 7, display_name: 'mapper' } } });
    if (path === 'ways.json') return route.fulfill({ json: { elements: [{ type: 'way', id: 102, version: 2, nodes: [1, 2, 3, 1], tags: { building: 'terrace' } }] } });
    if (path === 'changeset/create') return route.fulfill({ body: '901' });
    if (path === 'changeset/901/upload') {
      osm.push(request.postData()!.includes('<tag k="building:parapet" v="yes"/>') ? 'parapet uploaded' : 'no parapet');
      return route.fulfill({ body: '<diffResult><way old_id="102" new_id="102" new_version="3"/></diffResult>' });
    }
    return route.fulfill({ body: '' });
  });
  const { layoutId } = await applyLayout(page);
  await page.evaluate(id => {
    const w = window as any;
    const design = w.proposalStorage.getProposal(id);
    const raised = (source: string) => ({ type: 'Feature', geometry: null, properties: { type: 'proposedBuilding', basedOnExisting: true, sourceBuildingId: source, roof: 'mansard' } });
    design.geometry = { ...(design.geometry || {}), buildings: [raised('w101'), raised('w102')] };
    const plan = w.PlanComposition.create('Mansard street', [design], w.MapShare.capture(w));
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
  }, layoutId);
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster = editor.locator('[data-voting-roster]'), covered = editor.locator('.voting-eligibility');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  await roster.locator('[data-roster-count]').fill('2');
  await roster.locator('[data-roster-action="generate"]').click();
  await roster.getByLabel('Ballot rule').selectOption({ label: 'Street vote — Living Tradition mansards' });
  await expect(covered).toContainText('1 of 2 covered houses eligible');
  // Only No. 102 is offered, and only its unknown fact.
  const facts = covered.locator('.voting-eligibility__facts');
  await expect(facts.getByRole('heading', { name: 'Add the missing facts' })).toBeVisible();
  await expect(facts.locator('[data-fact-house]')).toHaveCount(1);
  await selectNativeOption(facts.getByLabel('Building way/102: Parapet'), 'yes');
  await expect(facts).toContainText('You sign in with your OpenStreetMap account first.');
  const popup = page.waitForEvent('popup');
  await facts.getByRole('button', { name: 'Save to OpenStreetMap' }).click();
  await (await popup).waitForEvent('close');
  await expect(covered).toContainText('2 of 2 covered houses eligible');
  await expect(covered.getByRole('link', { name: 'Changeset 901' })).toHaveAttribute('href', 'https://www.openstreetmap.org/changeset/901');
  expect(osm).toEqual(['authorize', 'token true', 'GET user/details.json', 'GET ways.json', 'PUT changeset/create', 'POST changeset/901/upload', 'parapet uploaded', 'PUT changeset/901/close']);
  const downloaded = page.waitForEvent('download');
  await roster.locator('[data-roster-action="save"]').click();
  await downloaded;
  await expect(editorSave(editor)).toBeEnabled();
  await editorSave(editor).click();
  await editorClosed(page);
  const [saved] = await storedAgreements(page);
  // The record keeps the version the author's edit made.
  expect(saved.consultation.voting.eligibility.houses.find((house: any) => house.id === 'osm:way/102')).toMatchObject({ verdict: 'eligible', sourceVersion: { version: 3 } });
});

// Storeys missing on both covered houses are added once for all of them; the parapet left for later
// keeps the facts offered, and the author can sign out of OpenStreetMap there.
test('an author adds the storeys of all covered houses at once and signs out of OpenStreetMap', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  const fact = (value: unknown) => ({ value, source: 'osm', key: 'k', raw: String(value) });
  const notListed = { value: { listed: false, grade: null, register: 'National Heritage List for England', reference: null, name: null, url: 'https://www.planning.data.gov.uk/dataset/listed-building', basis: 'none' }, source: 'gb-eng-nhle', key: 'listed-building', raw: 'no entry' };
  const georgian = { storeys: null, built: fact({ from: 1828, to: 1830 }), roof_shape: fact('flat'), parapet: fact(true), height_m: null, footprint_m2: fact(45.6), row_size: fact(20), heritage: notListed };
  await page.route('https://zagreb.lol/api/building-facts*', route => {
    const ids = new URL(route.request().url()).searchParams.get('ids')!.split(',');
    route.fulfill({ json: { fields: [], sources: [], buildings: ids.map(id => ({ id, found: true,
      facts: { ...georgian, parapet: id === 'osm:way/102' ? null : fact(true) }, unknown_reasons: {},
      edit: { url: `https://www.openstreetmap.org/edit?editor=id&way=${id.split('/')[1]}`, source: 'OpenStreetMap', keys: { parapet: 'building:parapet', roof_shape: 'roof:shape', storeys: 'building:levels' } },
      source_version: { version: 2, changed: '2026-11-27T15:00:00Z' } })) } });
  });
  const uploads: string[] = [];
  const context = page.context();
  await context.route('https://www.openstreetmap.org/oauth2/authorize*', route => {
    const state = new URL(route.request().url()).searchParams.get('state');
    route.fulfill({ status: 302, headers: { location: `${new URL(page.url()).origin}/osm-callback.html?code=the-code&state=${state}` } });
  });
  await context.route('https://www.openstreetmap.org/oauth2/token', route => route.fulfill({ json: { access_token: 'tok' } }));
  await context.route('https://api.openstreetmap.org/api/0.6/**', route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/0.6/', '');
    if (path === 'user/details.json') return route.fulfill({ json: { user: { id: 7, display_name: 'mapper' } } });
    if (path === 'ways.json') return route.fulfill({ json: { elements: url.searchParams.get('ways')!.split(',').map(id => ({ type: 'way', id: Number(id), version: 2, nodes: [1, 2, 3, 1], tags: { building: 'terrace' } })) } });
    if (path === 'changeset/create') return route.fulfill({ body: '902' });
    if (path === 'changeset/902/upload') {
      const body = request.postData()!;
      uploads.push(...[...body.matchAll(/<way id="(\d+)"[\s\S]*?<\/way>/g)].map(([way, id]) => `${id} ${/k="building:levels" v="3"/.test(way) ? 'levels 3' : 'no levels'}`));
      return route.fulfill({ body: '<diffResult><way old_id="101" new_id="101" new_version="3"/><way old_id="102" new_id="102" new_version="3"/></diffResult>' });
    }
    return route.fulfill({ body: '' });
  });
  const { layoutId } = await applyLayout(page);
  await page.evaluate(id => {
    const w = window as any;
    const design = w.proposalStorage.getProposal(id);
    const raised = (source: string) => ({ type: 'Feature', geometry: null, properties: { type: 'proposedBuilding', basedOnExisting: true, sourceBuildingId: source, roof: 'mansard' } });
    design.geometry = { ...(design.geometry || {}), buildings: [raised('w101'), raised('w102')] };
    const plan = w.PlanComposition.create('Mansard street', [design], w.MapShare.capture(w));
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
  }, layoutId);
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster = editor.locator('[data-voting-roster]'), covered = editor.locator('.voting-eligibility');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  await roster.locator('[data-roster-count]').fill('2');
  await roster.locator('[data-roster-action="generate"]').click();
  // The roster redraws once the codes are made; choose the rule in the finished form.
  await expect(roster).toContainText('2 eligible codes prepared');
  await selectNativeOption(roster.getByLabel('Ballot rule'), { label: 'Street vote — Living Tradition mansards' });
  await expect(covered).toContainText('0 of 2 covered houses eligible');
  const facts = covered.locator('.voting-eligibility__facts');
  const own = (house: string) => facts.locator(`[data-fact-house="osm:way/${house}"][data-fact-field="storeys"]`);
  await expect(own('101')).toHaveValue('');
  // The all-houses storeys fills each house's own field.
  const all = facts.locator('[data-fact-all="storeys"]');
  await all.fill('3');
  await all.press('Tab');
  await expect(own('101')).toHaveValue('3');
  await expect(own('102')).toHaveValue('3');
  await expect(facts).toContainText('You sign in with your OpenStreetMap account first.');
  const popup = page.waitForEvent('popup');
  await facts.getByRole('button', { name: 'Save to OpenStreetMap' }).click();
  await (await popup).waitForEvent('close');
  await expect(covered.getByRole('link', { name: 'Changeset 902' })).toBeVisible();
  expect(uploads.sort()).toEqual(['101 levels 3', '102 levels 3']);
  // No. 101 is eligible now; No. 102 still lacks its parapet, so its fact stays offered, as the signed-in author.
  await expect(covered).toContainText('1 of 2 covered houses eligible');
  await expect(facts).toContainText('Saving as mapper on OpenStreetMap.');
  await facts.getByRole('button', { name: 'Sign out of OpenStreetMap' }).click();
  await expect(facts).toContainText('You sign in with your OpenStreetMap account first.');
  await expect(facts.getByRole('button', { name: 'Sign out of OpenStreetMap' })).toHaveCount(0);
});

// A street vote names its street: Street here picks a segment of a street and a side, the parcels
// along it become the selection, and the agreement editor offers that street for the vote record.
test('a street vote names the street segment picked with Street here', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  const { layoutId } = await applyLayout(page);
  // A street running west to east 6 m south of the laid-out parcel, so the parcel is on its north side.
  const street = await page.evaluate(id => {
    const w = window as any, fabric = w.LiveParcelFabric;
    const pieces = fabric.peekBounds(w.map.getBounds()).filter((f: any) => fabric.explicitCadastreIds(f).map(String).includes(id));
    const [west, south, east] = w.turf.bbox({ type: 'FeatureCollection', features: pieces });
    const lat = south - 6 / 111320, pad = 20 / (111320 * Math.cos(lat * Math.PI / 180));
    return { coordinates: [[west - pad, lat], [east + pad, lat]], point: [(west + east) / 2, lat] };
  }, PARCEL_ID);
  const [start, end] = street.coordinates;
  await page.route('**/streets/segments?**', route => route.fulfill({ json: {
    street: { name: 'Acacia Avenue', wayIds: ['101'], lengthM: 120, official: { scheme: 'GB-USRN', id: '21000001' }, officialIds: [], complete: true },
    points: [], coverage: { ways: 'overpass', waysComplete: true, buildings: 'osm', numbers: 'osm' },
    segments: [{ id: '0.0', chain: 0, fromM: 0, toM: 120, lengthM: 120, coordinates: street.coordinates, wayIds: ['101'], numbers: [],
      from: { id: 'p0', kind: 'branch', names: ['Mill Lane'], point: start }, to: { id: 'p1', kind: 'end', point: end } }] } }));
  await page.evaluate(point => { (window as any).StreetPicker.open({ lng: point[0], lat: point[1] }); }, street.point);
  const picker = page.getByRole('dialog', { name: 'Acacia Avenue' });
  await expect(picker.getByRole('radio', { name: /Between Mill Lane and its end/ })).toBeChecked();
  await picker.getByText('North side', { exact: true }).click();
  await expect(picker.getByRole('radio', { name: 'North side' })).toBeChecked();
  await picker.getByRole('button', { name: 'Select parcels' }).click();
  await expect(picker).toHaveCount(0);
  const selected: string[] = await page.evaluate(() => [...(window as any).multiParcelSelection.selectedParcels].map(String));
  expect(selected.length).toBeGreaterThan(0);
  await page.evaluate(id => {
    const w = window as any;
    const plan = w.PlanComposition.create('Acacia Avenue plan', [w.proposalStorage.getProposal(id)], w.MapShare.capture(w));
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
  }, layoutId);
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster = editor.locator('[data-voting-roster]'), named = editor.locator('.voting-street');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  // The plan claims no street code, so the rule is one held on any plan (Strong Suburbs needs its code).
  await roster.getByLabel('Ballot rule').selectOption({ label: 'Street vote — 2023 government consultation' });
  const box = named.getByRole('checkbox', { name: /Acacia Avenue · Between Mill Lane and its end · North side/ });
  await expect(box).toBeChecked();
  // The organiser can leave the street out of the record, and name it again.
  const streetStatus = named.locator('[data-voting-street-status]');
  await box.uncheck();
  await expect(streetStatus).toHaveText('The vote names no street.');
  // Changing the ballot rule refreshes the form, but must keep the street choice and announcement.
  await roster.getByLabel('Ballot rule').selectOption({ index: 0 });
  await expect(named).toBeHidden();
  await roster.getByLabel('Ballot rule').selectOption({ label: 'Street vote — 2023 government consultation' });
  await expect(streetStatus).toHaveText('The vote names no street.');
  await roster.locator('[data-roster-count]').fill('2');
  await roster.locator('[data-roster-action="generate"]').click();
  await expect(roster).toContainText('2 eligible codes prepared');
  await expect(box).not.toBeChecked();
  await expect(streetStatus).toHaveText('The vote names no street.');
  await box.press('Space');
  await expect(streetStatus).toHaveText(/^The vote names Acacia Avenue · Between Mill Lane and its end · North side\.$/);
  const downloaded = page.waitForEvent('download');
  await roster.locator('[data-roster-action="save"]').click();
  await downloaded;
  await expect(editorSave(editor)).toBeEnabled();
  await editorSave(editor).click();
  await editorClosed(page);
  const [saved] = await storedAgreements(page);
  // The plots along it, by cadastral parcel: their owners vote.
  const plots: string[] = await page.evaluate(() => [...(window as any).StreetPicker.lastPick().cadastreIds].map(String).sort());
  expect(saved.consultation.voting.street).toEqual({ name: 'Acacia Avenue', osmWayIds: ['101'], part: 'segment', side: 'left',
    official: { scheme: 'GB-USRN', id: '21000001' }, from: { kind: 'branch', names: ['Mill Lane'], point: start.map((v: number) => Math.round(v * 1e7) / 1e7) },
    to: { kind: 'end', point: end.map((v: number) => Math.round(v * 1e7) / 1e7) }, parcelIds: plots });
  // A plot on the voted street that is not a corner plot is a voter, never a compensated neighbour.
  const voter = plots.find(id => !saved.inputs.parcels.some((parcel: any) => parcel.parcelId === id))!;
  expect(voter).toBeTruthy();
  await page.evaluate(agreementId => { void (window as any).AgreementDialog.open({ agreementId }); }, saved.id);
  await expect(editor).toBeVisible();
  await editor.getByRole('tab', { name: 'Neighbours (0)' }).click();
  const id = editor.getByLabel('Add a neighbouring parcel by its id');
  await id.fill(voter);
  await id.press('Enter');
  await editor.locator(`[data-agreement-affected="${voter}"]`).getByLabel('Outlook and sky').check();
  await expect(editor.locator('[data-agreement-issue="affected-voter"]')).toContainText('A plot of the voted street or block is a voter');
  await expect(editorSave(editor)).toBeDisabled();
});

// Street here, on a road parcel's click stack, reads the street at the click: the picker offers each
// part of it and the whole street, the sides follow the chosen part's direction, and Select parcels
// selects the plots along it on the chosen side.
test('Street here on a road parcel picks a part of the street or the whole of it, and a side', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  await installLayerDatasets(page);
  await openCity(page);
  await page.evaluate(async id => { await (window as any).CadastralParcelRepository.ensureIds([id]); }, FIXTURE_ROAD_PARCEL_ID);
  await expect.poll(() => page.evaluate(id => (window as any).isRoadParcel(id) && !!(window as any).ParcelPresenter.getLayer(id), FIXTURE_ROAD_PARCEL_ID)).toBe(true);
  // Fixture Street runs west to east through the road parcel (its longer part), then turns north.
  const lat = 45.800575, corner: [number, number] = [15.98236, lat];
  const points: string[] = [];
  await page.route('**/streets/segments?**', route => {
    points.push(new URL(route.request().url()).searchParams.get('point')!);
    route.fulfill({ json: {
      street: { name: 'Fixture Street', wayIds: ['101', '102'], lengthM: 45, official: null, officialIds: [], complete: true },
      points: [], coverage: { ways: 'overpass', waysComplete: true, buildings: 'osm', numbers: 'osm' },
      segments: [
        { id: '0.0', chain: 0, fromM: 0, toM: 25, lengthM: 25, coordinates: [[15.98204, lat], corner], wayIds: ['101'], numbers: [],
          from: { id: 'p0', kind: 'branch', names: ['Mill Lane'], point: [15.98204, lat] }, to: { id: 'p1', kind: 'bend', point: corner } },
        { id: '0.1', chain: 0, fromM: 25, toM: 45, lengthM: 20, coordinates: [corner, [15.98236, 45.80076]], wayIds: ['102'], numbers: [],
          from: { id: 'p1', kind: 'bend', point: corner }, to: { id: 'p2', kind: 'end', point: [15.98236, 45.80076] } }] } });
  });
  await runParcelCommand(page, 15.9822, lat, 'parcel.street');
  const picker = page.getByRole('dialog', { name: 'Fixture Street' });
  await expect(picker).toBeVisible();
  // The street is read where the road parcel was clicked.
  expect(points).toHaveLength(1);
  const [lng, clickedLat] = points[0].split(',').map(Number);
  expect(Math.abs(lng - 15.9822)).toBeLessThan(0.00002);
  expect(Math.abs(clickedLat - lat)).toBeLessThan(0.00002);
  // The part nearest the click is chosen; it runs east, so its sides are north and south.
  await expect(picker.getByRole('radio', { name: /Between Mill Lane and the bend/ })).toBeChecked();
  await expect(picker.getByRole('radio', { name: 'North side' })).toBeVisible();
  // The northward part's sides are west and east.
  await picker.getByRole('radio', { name: /Between the bend and its end/ }).check();
  await expect(picker.getByRole('radio', { name: 'West side' })).toBeVisible();
  await expect(picker.getByRole('radio', { name: 'North side' })).toHaveCount(0);
  // The whole street takes its sides from its longest part.
  await picker.getByRole('radio', { name: /The whole street/ }).check();
  await expect(picker.getByRole('radio', { name: 'South side' })).toBeVisible();
  await picker.getByText('South side', { exact: true }).click();
  await expect(picker.getByRole('radio', { name: 'South side' })).toBeChecked();
  await picker.getByRole('button', { name: 'Select parcels' }).click();
  await expect(picker).toHaveCount(0);
  const pick = await page.evaluate(() => { const p = (window as any).StreetPicker.lastPick(); return { label: p.label, part: p.reference.part, side: p.reference.side, ids: p.parcelIds.map(String) }; });
  expect(pick).toMatchObject({ label: 'Fixture Street · The whole street · South side', part: 'street', side: 'right' });
  expect(pick.ids.length).toBeGreaterThan(0);
  expect(pick.ids).not.toContain(FIXTURE_ROAD_PARCEL_ID);
  const selected: string[] = await page.evaluate(() => [...(window as any).multiParcelSelection.selectedParcels].map(String));
  expect(selected.sort()).toEqual([...pick.ids].sort());
});

// A plan claiming the Strong Suburbs street code, under the Strong Suburbs ballot rule: the editor
// checks every building of the plan against the code and shows each rule it breaks, with the facts.
// The vote is held only on a complying plan (para 2): a building that breaks the code holds Save
// back, one not known yet does not, and the record keeps the check.
test('a Strong Suburbs street vote checks the plan against the street code it claims', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  const fact = (value: unknown) => ({ value, source: 'osm', key: 'k', raw: String(value) });
  const notListed = { value: { listed: false, grade: null, register: 'National Heritage List for England', reference: null, name: null, url: 'https://www.planning.data.gov.uk/dataset/listed-building', basis: 'none' }, source: 'gb-eng-nhle', key: 'listed-building', raw: 'no entry' };
  await page.route('https://zagreb.lol/api/building-facts*', route => {
    const ids = new URL(route.request().url()).searchParams.get('ids')!.split(',');
    route.fulfill({ json: { fields: [], sources: [], buildings: ids.map(id => ({ id, found: true, facts: { built: fact({ from: 1931, to: 1931 }), storeys: fact(2), heritage: notListed } })) } });
  });
  const densityReads: string[] = [];
  await page.route('https://www.planning.data.gov.uk/entity.json*', route => route.fulfill({ json: { entities: [], links: {} } }));
  const { layoutId } = await applyLayout(page);
  const centre = await page.evaluate(() => { const c = (window as any).map.getCenter(); return [c.lng, c.lat]; });
  const d = 0.0001, box = (r: number) => ({ type: 'Polygon', coordinates: [[[centre[0] - r, centre[1] - r], [centre[0] + r, centre[1] - r], [centre[0] + r, centre[1] + r], [centre[0] - r, centre[1] + r], [centre[0] - r, centre[1] - r]]] });
  let densityPerHa = 45;
  await page.route('https://zagreb.lol/api/population/small-areas*', route => {
    densityReads.push(route.request().url());
    route.fulfill({ json: { areas: [{ scheme: 'GB-MSOA-2021', code: 'E02000001', name: 'Test 001', population: 4500, populationYear: 2024, landAreaHa: 100, densityPerHa, geometry: box(0.01) }], sources: [] } });
  });
  await page.evaluate(({ id, footprint }) => {
    const w = window as any;
    // The plan raises one existing house to four storeys with a low mansard (the setback storey the code allows:
    // 3 m in all, para 36) and claims the code.
    const design = w.proposalStorage.getProposal(id);
    design.geometry = { ...(design.geometry || {}), buildings: [{ type: 'Feature', geometry: footprint,
      properties: { type: 'proposedBuilding', basedOnExisting: true, sourceBuildingId: 'w201', height: 12, floorHeightM: 3, roof: 'mansard-low' } }] };
    const plan = w.PlanComposition.create('Strong street', [design], { ...w.MapShare.capture(w), city: 'london' }, null,
      [{ id: 'gb-strong-suburbs-street-code', version: '2021' }]);
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
    // The page is on Zagreb and holds only a summary of London's configuration (a city's full
    // configuration loads when it is opened): London plans under England's planning rule set.
    const ruleSetIds = w.PlanningRestrictionFeed.ruleSetIds;
    w.PlanningRestrictionFeed.ruleSetIds = (city: string) => (city === 'london' ? ['gb-eng-planning'] : ruleSetIds(city));
  }, { id: layoutId, footprint: box(d) });
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster = editor.locator('[data-voting-roster]'), code = editor.locator('.voting-street-code');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  await roster.locator('[data-roster-count]').fill('2');
  await roster.locator('[data-roster-action="generate"]').click();
  await expect(code).toBeHidden();
  await roster.getByLabel('Ballot rule').selectOption({ label: 'Street vote — Strong Suburbs' });
  await expect(roster.locator('[data-roster-rule-code]')).toContainText('Held only on a plan that claims the Strong Suburbs street code');
  // Strong Suburbs compensates neighbours on other streets at 150% of their loss (paras 54–57): the vote starts there.
  await expect(editor.getByLabel('Compensation to neighbours')).toHaveValue('gb-strong-suburbs@2026-11-27');
  await expect(code).toContainText('Street code: Strong Suburbs street code');
  await expect(code).toContainText('0 of 1 buildings meet the code, 1 break it');
  const building = code.locator('li[data-verdict="breaks"]');
  await expect(building).toContainText('Building way/201');
  // Four storeys and a mansard over the cap of 3 that the area under the house sets, without a named street.
  await expect(building.locator('li[data-status="fail"]').first()).toContainText("30 Storeys within the density cap: No 4 storeys proposed · The vote names no street: the cap is at most 3");
  // Para 35's light planes are checked (8e103fa53); without a named street the plots on other streets are not known.
  await expect(building.locator('li[data-status="unknown"]', { hasText: '35 Under the light planes from plots on other streets' }))
    .toContainText('The vote names no street, so the plots on other streets are not known');
  await expect(code.locator('details')).not.toContainText('35 Under the light planes');
  expect(densityReads.length).toBeGreaterThan(0);
  const downloaded = page.waitForEvent('download');
  await roster.locator('[data-roster-action="save"]').click();
  await downloaded;
  // The breaking building holds Save back, named with the rule it breaks.
  await expect(editorSave(editor)).toBeDisabled();
  await expect(editor.locator('[data-agreement-errors]')).toContainText('These buildings break it or are excluded by it: Building way/201 — Breaks the code: 30 Storeys within the density cap');
  // A denser area under the house lifts the bound to 5: without a named street four storeys are not known to break it, which does not hold the vote.
  densityPerHa = 130;
  await code.getByRole('button', { name: 'Check again' }).click();
  await expect(code).toContainText('0 of 1 buildings meet the code, 0 break it, 1 not known yet');
  await expect(editorSave(editor)).toBeEnabled();
  await editorSave(editor).click();
  await editorClosed(page);
  const [saved] = await storedAgreements(page);
  expect(saved.consultation.voting.rule).toEqual({ id: 'gb-street-vote-strong-suburbs', version: '2026-11-27' });
  expect(saved.rule.neighbourCompensation).toMatchObject({ multipleBasisPoints: 15000, preset: { id: 'gb-strong-suburbs', version: '2026-11-27' } });
  expect(saved.rule.neighbourCompensation.method).toMatch(/RICS-nominated surveyor/);
  expect(saved.consultation.voting.streetCode).toMatchObject({ set: { id: 'gb-strong-suburbs-street-code', version: '2021' }, planCid: saved.plan.cid, street: null,
    buildings: [{ factId: 'osm:way/201', verdict: 'unknown', failing: [], excluded: [] }] });
  // A counter-agreement on a vote without a recorded check checks the plan as it opens: the check
  // waits for the plan's design, so it reads its one building, not "0 of 0", without Check again.
  await page.evaluate(record => {
    const { streetCode: _check, ...voting } = record.consultation.voting;
    void (window as any).AgreementDialog.open({ from: { ...record, consultation: { ...record.consultation, voting } } });
  }, saved);
  await expect(editor).toBeVisible();
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await expect(code).toContainText('0 of 1 buildings meet the code, 0 break it, 1 not known yet', { timeout: 45_000 });
});

// Strong Suburbs paras 54–57: a street vote compensates a neighbour on another street whose plot it
// builds over, at 150% under the valuation method (no per-house amount stored) OR with an optional
// fixed amount directly (no multiplier applied), without the neighbour's consent.
test('a street vote compensates a neighbour on another street at the Strong Suburbs multiple, saved and shown in Decisions', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  const { layoutId } = await applyLayout(page);
  await page.evaluate(id => {
    const w = window as any;
    const plan = w.PlanComposition.create('Street vote plan', [w.proposalStorage.getProposal(id)], w.MapShare.capture(w));
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
  }, layoutId);
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster = editor.locator('[data-voting-roster]');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  await editor.locator('[data-agreement-title]').fill('Street vote with a compensated neighbour');
  await roster.locator('[data-roster-count]').fill('2');
  await roster.locator('[data-roster-action="generate"]').click();
  await roster.getByLabel('Ballot rule').selectOption({ label: 'Street vote — 2023 government consultation' });
  const downloaded = page.waitForEvent('download');
  await roster.locator('[data-roster-action="save"]').click();
  await downloaded;
  // Under a rule whose source states no compensation, the vote starts at 1×; the author chooses Strong Suburbs' 150% + method.
  await expect(editor.getByLabel('Compensation to neighbours')).toHaveValue('');
  await selectNativeOption(editor.getByLabel('Compensation to neighbours'), { value: 'gb-strong-suburbs@2026-11-27' });
  await expect(editor.locator('[data-agreement-neighbour-source] a')).toContainText('Strong Suburbs');
  await expect(editor.getByLabel('Method for establishing market-value loss')).toHaveValue(/RICS-nominated surveyor/);
  await editor.getByRole('tab', { name: 'Neighbours (0)' }).click();
  await expect(editor.locator('[data-agreement-neighbours-vote]')).toContainText('Plots on the voted street or in the voted block are voters');
  await expect(editor.getByRole('button', { name: 'Find affected neighbours' })).toBeEnabled();
  const id = editor.getByLabel('Add a neighbouring parcel by its id');
  await id.fill('n-42');
  await id.press('Enter');
  const row = editor.locator('[data-agreement-affected="n-42"]');
  // In a vote the only case is compensation, owed without the neighbour's consent; fixed payment stays optional (blank = by valuation method).
  await expect(row.getByLabel('Case').locator('option')).toHaveText(['Compensation: owed without their consent']);
  await row.getByLabel('Outlook and sky').check();
  const payment = row.getByLabel(/^Fixed compensation amount/);
  await expect(payment).toHaveValue('');
  await expect(row.locator('[data-affected-payment-hint]')).toContainText('determined by the valuation method in Rules (1.5×)');
  // Add a second neighbour with an optional fixed compensation amount directly (no multiplier applied).
  await id.fill('n-43');
  await id.press('Enter');
  const fixedRow = editor.locator('[data-agreement-affected="n-43"]');
  await fixedRow.getByLabel('Outlook and sky').check();
  await fixedRow.getByLabel(/^Fixed compensation amount/).fill('7500');
  await expect(fixedRow.locator('[data-affected-payment-hint]')).toContainText('Fixed compensation amount');
  await expect(editorSave(editor)).toBeEnabled();
  await editorSave(editor).click();
  await editorClosed(page);
  const [saved] = await storedAgreements(page);
  expect(saved.rule).toMatchObject({ electorate: 'community', binding: false, approvalConfig: null,
    neighbourCompensation: { multipleBasisPoints: 15000, preset: { id: 'gb-strong-suburbs', version: '2026-11-27' } } });
  expect(saved.rule.neighbourCompensation.method).toMatch(/RICS-nominated surveyor/);
  expect(saved.affected).toEqual([
    { parcelId: 'n-42', effect: 'compensation', rights: ['outlook'], note: null, readings: [], considerationCents: null },
    { parcelId: 'n-43', effect: 'compensation', rights: ['outlook'], note: null, readings: [], considerationCents: 750000 }
  ]);
  // The vote moves no cash and asks no neighbour's consent.
  expect(saved.money.lines).toEqual([]);
  expect(await page.evaluate(agreementId => (window as any).AgreementRecord.approvalSubject((window as any).AgreementStore.get(agreementId)), saved.id)).not.toHaveProperty('waiverParcelIds');
  // The vote's Decisions tab lists both neighbours, the valuation method, and the interactive payout estimator for rule-based rows.
  await page.evaluate(agreementId => (window as any).AgreementPanel.open(agreementId), saved.id);
  await openAgreementDecision(page);
  const terms = agreementPanel(page).locator('[data-agreement-affected-table]');
  await expect(terms).toBeVisible();
  await expect(terms.locator('tbody tr')).toHaveCount(2);
  await expect(terms.locator('tbody tr').nth(0)).toContainText('Owner(s) of parcel n-42');
  await expect(terms.locator('tbody tr').nth(1)).toContainText('Owner(s) of parcel n-43');
  await expect(terms.locator('tbody tr').nth(1)).toContainText('7');
  await expect(agreementPanel(page).locator('[data-agreement-affected-multiple]')).toContainText('Compensation is 1.5× the market-value loss.');
  await expect(agreementPanel(page).locator('[data-agreement-affected-method]')).toContainText('RICS-nominated surveyor');
  await expect(agreementPanel(page).locator('[data-agreement-affected-vote]')).toContainText('Terms of the vote');
  // Adjusting the local estimator updates the estimated payout for n-42 live without touching n-43's fixed sum.
  const estimator = agreementPanel(page).locator('[data-agreement-compensation-estimator]');
  await expect(estimator).toBeVisible();
  const lossInput = estimator.locator('[data-compensation-estimator-input]');
  await lossInput.fill('10000');
  await expect(estimator.locator('[data-compensation-estimator-output]')).toContainText('15');
  await expect(agreementPanel(page).locator('[data-compensation-row-payout="n-42"]')).toContainText('15');
  const slider = estimator.locator('[data-compensation-estimator-slider]');
  await expect(slider).toHaveValue('10000');
  await slider.press('ArrowRight');
  await expect(lossInput).toHaveValue('10500');
  await expect(agreementPanel(page).locator('[data-compensation-row-payout="n-42"]')).toContainText('15,750');
  // Adjusting a single plot's assumed loss updates only that plot's estimated payout.
  await agreementPanel(page).locator('[data-compensation-row-loss="n-42"]').fill('4000');
  await expect(agreementPanel(page).locator('[data-compensation-row-payout="n-42"]')).toContainText('6');
});

test('a published street vote lists each compensated neighbour with its readings, valuation method, multiple and estimator', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page); await openCity(page);
  const initial = await proposeOverPark(page, { title: 'Calbourne Avenue street vote' }), index = pageIndex(page);
  const content = await page.evaluate(id => {
    const w = window as any, record = w.AgreementStore.get(id);
    const reading = { kind: 'boundary', before: 19.3, after: 48.4, guide: 30, grade: 'fail' };
    const method = w.AgreementRecord.NEIGHBOUR_PRESETS[0].method;
    const vote = w.AgreementRecord.settle({ ...record, published: null,
      affected: [{ parcelId: 'n-7', effect: 'compensation', rights: ['outlook'], readings: [reading], considerationCents: null }],
      rule: { ...record.rule, neighbourCompensation: { multipleBasisPoints: 15000, method, preset: { id: 'gb-strong-suburbs', version: '2026-11-27' } } } });
    return w.AgreementRecord.published(vote, null, { requireSponsor: false });
  }, initial.id);
  expect(content.rule.electorate).toBe('community');
  const cid = fileAgreement(index, content);
  await page.goto(`/agreements/${cid}?city=zg`);
  await expect(agreementPanel(page)).toBeVisible({ timeout: 45_000 });
  await openAgreementDecision(page);
  const row = agreementPanel(page).locator('[data-agreement-affected-table] tbody tr');
  await expect(row).toHaveCount(1, { timeout: 45_000 });
  await expect(row).toContainText('Owner(s) of parcel n-7');
  await expect(row).toContainText('Compensation: owed without their consent');
  await expect(row).toContainText('Angle from the plot boundary: 19° → 48° (guide 30°), beyond a guide');
  await expect(agreementPanel(page).locator('[data-agreement-affected-multiple]')).toContainText('Compensation is 1.5× the market-value loss.');
  await expect(agreementPanel(page).locator('[data-agreement-affected-method]')).toContainText('RICS-nominated surveyor');
  await followLink(page, agreementPanel(page).locator('[data-agreement-affected-multiple] a'),
    'https://policyexchange.org.uk/wp-content/uploads/2022/10/Strong-Suburbs.pdf');
  await expect(agreementPanel(page).locator('[data-agreement-compensation-estimator]')).toBeVisible();
});

// A first-time reader of a published vote: under the picture and above the actions, what the designs
// propose (their own descriptions), where the vote is held and who holds a code, under whose code with
// the check the vote records, and how it is decided. The record alone tells it: nothing is recomputed.
const MEWS_DESCRIPTION = 'Create Mews block plan: a mews house at the end of each back garden of the block. Example scheme; the residents and votes are made up.';
const MEWS_TITLE = 'Example: Chestnut Glen and Laburnum Avenue mews — block vote';
async function publishBlockVote(page: any) {
  const initial = await proposeOverPark(page, { title: 'Mews block vote', description: MEWS_DESCRIPTION }), index = pageIndex(page);
  const base = index.agreements.get(initial.cid)!.content;
  const voting = await page.evaluate(async (planCid: string) => {
    const w = window as any, id = crypto.randomUUID();
    const codeHashes = [await w.CommunityVoting.codeHash(id, 'KRM-TAV-DBN-WEX-HPS'), await w.CommunityVoting.codeHash(id, 'ABC-DEF-GHJ-KMN-PQR')];
    return w.CommunityVoting.configuration({ schema: 'community-voting/v2', id, codeHashes, longResidents: [codeHashes[0]],
      rule: { id: 'gb-block-vote-create-mews', version: '2026-11-27' }, block: { parcelSourceId: 'fixture', parcelIds: ['p-1', 'p-2', 'p-3'] },
      streetCode: { set: { id: 'gb-create-mews-block-code', version: '2022' }, checkedAt: '2026-11-28T16:11:03.430Z', planCid, street: null,
        buildings: [{ design: 0, index: 0, factId: null, kind: 'new', verdict: 'waivable', failing: ['cmPlotPlane'], excluded: [], unknown: ['cmTallest'] }] } });
  }, base.planCid);
  // The vote is the plan's only agreement: the draft it was made from leaves this device and the index.
  await page.evaluate((id: string) => (window as any).AgreementStore.remove(id), initial.id);
  index.agreements.delete(initial.cid);
  return fileAgreement(index, { ...base, title: MEWS_TITLE, deadline: '2027-01-31T12:00:00.000Z', consultation: { organiser: null, participationUrl: null, voting } });
}
// A date as the page words it (its locale).
const pageDate = (page: any, iso: string): Promise<string> => page.evaluate((value: string) => (window as any).CbFormat.formatDate(value), iso);

test('a published block vote tells its reader what is proposed, who votes, under whose code, what the check found and how it is decided', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page); await openCity(page);
  const cid = await publishBlockVote(page);
  await page.goto(`/agreements/${cid}?city=zg`);
  await expect(agreementPanel(page)).toBeVisible({ timeout: 45_000 });
  const about = agreementPanel(page).locator('[data-record-about]');
  await expect(about).toBeVisible({ timeout: 45_000 });
  await expect(about.locator('[data-record-about-description]')).toHaveText(MEWS_DESCRIPTION);
  await expect(about.locator('[data-record-about-place]')).toHaveText('The vote covers the block of 3 plots that holds the plan’s land.');
  await expect(about.locator('[data-record-about-voters]')).toHaveText('2 residents in 2 households hold a voting code.');
  await expect(about.locator('[data-record-about-code]')).toContainText('Rules: Create Mews block plan code');
  // The check names its code, counts only the verdicts that occur and says what the neighbours are asked to waive.
  await expect(about.locator('[data-record-about-check]')).toHaveText(`Checked against Create Mews block plan code on ${await pageDate(page, '2026-11-28T16:11:03.430Z')} (buildings: 1):`);
  await expect(about.locator('[data-record-about-verdicts] li')).toHaveText(['Meets the code if neighbours waive: 1']);
  await expect(about.locator('[data-record-about-waivers]')).toHaveText('Neighbours’ waivers needed: 26e Under the 70° planes from the other plots (1).');
  await expect(about.locator('[data-record-about-rule]')).toHaveText('Ballot rule: Block vote — Create Mews');
  await expect(about.locator('[data-record-about-rule-source]')).toContainText('at least two-thirds of eligible voters vote in favour');
  const mews = 'https://www.createstreets.com/wp-content/uploads/2022/02/Create-Mews.pdf';
  await followLink(page, about.locator('[data-record-about-code]').getByRole('link'), mews);
  await followLink(page, about.locator('[data-record-about-rule-source]').getByRole('link'), mews);
  await expect(about.locator('[data-record-about-deadline]')).toHaveText(`Deadline: ${await pageDate(page, '2027-01-31T12:00:00.000Z')}`);
  // Each building of the check, under its verdict, with the tests it fails and those not known.
  const buildings = about.locator('[data-record-about-buildings]');
  await buildings.locator('summary').click();
  const building = buildings.locator('li[data-verdict="waivable"]');
  await expect(building.locator('> strong')).toHaveText('Meets the code if neighbours waive (1)');
  await expect(building.locator('.record-about__buildings > li > span')).toHaveText('New building 1 of design 1');
  await expect(building.locator('.record-about__tests li')).toHaveText(['needs a neighbour’s waiver: 26e Under the 70° planes from the other plots', 'unknown 26h At most 9 m above the block’s tallest building']);
  // It opens the Actions page, above the actions, and gives way on the other pages.
  expect(await about.evaluate(el => !!(el.compareDocumentPosition(el.parentElement!.querySelector('.agreement-panel-actions')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await openAgreementDecision(page);
  await expect(about).toBeHidden();
});

// The inspector's header gives a long record title its own lines instead of cutting it short, at
// desktop and phone widths, with its buttons beside it and nothing wider than the screen.
test('a long agreement title wraps in the inspector header beside its buttons', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page); await openCity(page);
  const cid = await publishBlockVote(page);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto(`/agreements/${cid}?city=zg`);
    await expect(agreementPanel(page)).toBeVisible({ timeout: 45_000 });
    const heading = page.locator('#click-stack .click-stack__section.is-expanded[data-kind="agreements"] .click-stack__heading');
    const title = heading.locator('.click-stack__row-detail');
    await expect(title).toHaveText(MEWS_TITLE);
    // Shown in full: more than one line, none of it clipped.
    const box = await title.evaluate(el => ({ lines: el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight), clipped: el.scrollHeight > el.clientHeight + 1 }));
    expect(box.lines, `${viewport.width}px`).toBeGreaterThan(1.5);
    expect(box.clipped, `${viewport.width}px`).toBe(false);
    // The header's buttons stay on screen, beside the title, and nothing scrolls sideways.
    for (const name of ['Copy link', 'Show on map', 'Close inspector']) {
      const button = heading.getByRole('button', { name, exact: true });
      await expect(button).toBeVisible();
      const rect = (await button.boundingBox())!;
      expect(rect.x + rect.width, `${name} at ${viewport.width}px`).toBeLessThanOrEqual(viewport.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(heading.locator('.click-stack__row')).toHaveAccessibleName(new RegExp(MEWS_TITLE));
  }
});
