// An agreement reports stale ground and links to its plan, where the user can apply the designs.
import { test, expect } from '../helpers/fixtures';
import { openCity, stackSection } from '../helpers/runtime';
import { agreementPanel, openAgreementContentTab, openAgreementDecision, panelStatus, proposeOverPark } from '../helpers/agreements';

test('See plan opens the agreement’s exact revision without applying it', async ({ mockApi: page }) => {
  test.setTimeout(120_000);
  await openCity(page);
  const { id, parkId, parkTitle } = await proposeOverPark(page, { title: 'Park agreement', author: 'Warning fixture' });
  const isApplied = () => page.evaluate(proposalId => (window as any).getProposalByIdOrHash(proposalId).applied === true, parkId);
  await page.evaluate(agreementId => (window as any).AgreementPanel.open(agreementId), id);
  const panel = agreementPanel(page);
  await panelStatus(page, 'current');

  await page.evaluate(async proposalId => { await (window as any).ProposalManager.unapplyProposal(proposalId, { silent: true, suppressCameraMove: true }); }, parkId);
  expect(await isApplied()).toBe(false);
  await openAgreementDecision(page);
  await panelStatus(page, 'stale');
  const visibleWarning = panel.locator('[data-agreement-status]');
  await expect(visibleWarning.locator('.agreement-panel-status-text'))
    .toHaveText(`Does not match the map: a design is not applied (${parkTitle}).`);
  await openAgreementContentTab(page, 'Actions');
  await expect(panel.locator('[data-agreement-action="compare"], [data-agreement-action^="apply-"]')).toHaveCount(0);

  const planCid = await page.evaluate(id => (window as any).AgreementStore.get(id).plan.cid, id);
  const seePlan = panel.getByRole('button', { name: 'See plan', exact: true });
  await expect(panel.locator('.agreement-panel-actions button').first()).toHaveText('See plan');
  await expect(seePlan.locator('.cb-icon-plan')).toHaveCount(1);
  await seePlan.press('Enter');
  const plan = stackSection(page, 'plans');
  await expect(plan.getByRole('tab', { name: 'Designs (1)', exact: true })).toHaveAttribute('aria-selected', 'true');
  expect(new URL(page.url()).searchParams.get('plan')).toBe(planCid);
  expect(await isApplied()).toBe(false);

  await plan.getByRole('tab', { name: 'Stats & analysis', exact: true }).press('Enter');
  await plan.getByRole('button', { name: 'Plan stats', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Compare with what stands today', exact: true }).press('Enter');
  const comparison = page.getByRole('dialog', { name: 'Compare plans', exact: true });
  await expect(comparison.getByRole('table').first()).toContainText('Present state');
  expect(await isApplied()).toBe(false);
  await comparison.getByRole('button', { name: 'Close', exact: true }).press('Enter');

  await plan.getByRole('tab', { name: 'Actions', exact: true }).press('Enter');
  await plan.getByRole('button', { name: 'Apply to map', exact: true }).press('Enter');
  await expect.poll(isApplied, { timeout: 30_000 }).toBe(true);
});
