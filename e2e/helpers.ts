import { expect, test as base } from '@playwright/test'
import type { Page } from '@playwright/test'

/** Base map tiles come from the public internet and are not part of what is tested: stub them and fail on any other console error or page error. */
export const test = base.extend<{ problems: string[] }>({
  problems: async ({ page }, use) => {
    const problems: string[] = []
    await page.route(/tile\.openstreetmap\.org|basemaps|tiles\./, route => route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') }))
    page.on('pageerror', error => problems.push('pageerror: ' + error.message))
    page.on('console', message => { if (message.type() === 'error') problems.push('console: ' + message.text()) })
    await use(problems)
    expect(problems, 'no page or console errors').toEqual([])
  },
})
export { expect }

export const MODES = { coverage: 'Coverage', disaster: 'Disaster response', search: 'Search & rescue', operations: 'Regional operations', planning: 'Planning', multimodal: 'Multimodal' } as const
export type ModeId = keyof typeof MODES

export async function open(page: Page, mode: ModeId, extra = '') {
  await page.goto(`/rescueSim/?mode=${mode}${extra}`)
  await expect(page.locator('.leaflet-container')).toBeVisible()
}
/** On narrow screens the panels are collapsed drawers: open one by its toggle name when the control is not visible. */
export async function reveal(page: Page, name: RegExp | string) {
  const target = page.getByRole('button', { name }).first()
  if (await target.isVisible().catch(() => false)) return
  for (const toggle of [/^Setup$/, /^Results$/, /^Dashboard$/]) {
    const b = page.getByRole('button', { name: toggle }).first()
    if (await b.isVisible().catch(() => false)) { await b.click(); if (await target.isVisible().catch(() => false)) return }
  }
}

/** A visitor dismisses the guided-case card before using controls it overlaps (it docks over panel content on narrow screens). */
export async function closeGuide(page: Page) {
  const close = page.getByRole('complementary', { name: /Guided (case study|demonstration)/ }).getByRole('button', { name: /^(Close|Finish)/ })
  if (await close.first().isVisible().catch(() => false)) await close.first().click()
}
/** Playback sits under the panels on a phone: collapse them as a visitor would. */
export async function showMap(page: Page) {
  for (const name of ['Setup', 'Results', 'Dashboard']) {
    const toggle = page.getByRole('button', { name, exact: true }).first()
    if (await toggle.isVisible().catch(() => false) && (await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click()
  }
}

/** Waits for a finished run: the Play control becomes enabled once the map is uncovered. */
export async function expectPlayback(page: Page, timeout = 90_000) {
  await expect(async () => {
    await showMap(page)
    await expect(page.getByRole('button', { name: 'Play' }).first()).toBeEnabled({ timeout: 1000 })
  }).toPass({ timeout, intervals: [500, 1000, 2000] })
}
