import AxeBuilder from '@axe-core/playwright'
import { expect, MODES, open, test } from './helpers'
import type { ModeId } from './helpers'

for (const mode of Object.keys(MODES) as ModeId[]) {
  test(`${mode} workspace loads with a map and mode navigation`, async ({ page }) => {
    await open(page, mode)
    await expect(page.locator('.leaflet-container')).toBeVisible()
    const nav = page.getByRole('navigation', { name: 'Simulation mode' }).or(page.getByLabel('Simulation mode'))
    await expect(nav.first()).toBeVisible()
  })
}

test('light and dark themes apply and persist the chosen class', async ({ page }) => {
  await open(page, 'coverage')
  const select = page.getByLabel('Appearance')
  for (const theme of ['dark', 'light']) {
    await select.selectOption(theme)
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme ?? document.body.dataset.theme ?? document.documentElement.className)).toContain(theme)
  }
})

for (const theme of ['light', 'dark']) {
  test(`basic accessibility scan, ${theme} theme (no serious structural violations)`, async ({ page }) => {
    await open(page, 'coverage')
    await page.getByLabel('Appearance').selectOption(theme)
    await page.waitForTimeout(1200) // let theme colour transitions finish before measuring contrast
    // The map itself (tiles, markers) is excluded; panels and controls are scanned.
    const results = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze()
    const serious = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
    expect(serious.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([])
  })
}

test('multimodal workspace after a run has no serious accessibility violations', async ({ page }) => {
  await open(page, 'multimodal')
  const setup = page.getByRole('button', { name: /^Setup$/ }).first()
  if (!(await page.getByRole('tab', { name: 'Run' }).isVisible()) && await setup.isVisible()) await setup.click()
  await page.getByRole('tab', { name: 'Run' }).click()
  await page.getByRole('button', { name: 'Run one replication with playback' }).click()
  await expect(page.getByRole('heading', { name: /persons delivered/ })).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(1200)
  const results = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze()
  const serious = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([])
})

test('gallery lists the flagship cases, links into workspaces and has no serious accessibility violations', async ({ page }) => {
  await page.goto('/rescueSim/?mode=gallery')
  await expect(page.getByRole('heading', { name: /B\. Cascadia tsunami/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: /D\. Missing vessel/ })).toBeVisible()
  const results = await new AxeBuilder({ page }).analyze()
  const serious = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([])
  await page.getByRole('link', { name: 'Open in Multimodal' }).nth(1).click()
  await expect(page.locator('.leaflet-container')).toBeVisible()
  const heading = page.getByRole('heading', { name: /Cascadia tsunami, Grays Harbor/ })
  await page.waitForTimeout(1500)
  if (!(await heading.isVisible())) await page.getByRole('button', { name: /^Setup$/ }).first().click()
  await expect(heading).toBeVisible({ timeout: 30_000 })
})
