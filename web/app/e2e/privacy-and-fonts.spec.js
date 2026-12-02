import { test, expect } from '@playwright/test'

test('fonts load from this origin and no request leaves it on page load', async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin
  const foreign = []
  const fonts = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.protocol === 'data:' || url.protocol === 'blob:') return
    if (url.origin !== origin) foreign.push(request.url())
    if (request.resourceType() === 'font') fonts.push(request.url())
  })
  await page.goto('/')
  await page.waitForFunction(() => !!window.__loudmouth?.ui)
  await page.evaluate(() => document.fonts.ready)
  expect(foreign).toEqual([])
  expect(fonts.length).toBeGreaterThan(0)
  expect(fonts.every(url => url.startsWith(`${origin}/assets/`))).toBe(true)
})

test('the privacy notice is a static page that the service worker serves offline', async ({ page, context }) => {
  await page.goto('/')
  await page.waitForFunction(() => !!window.__loudmouth?.ui)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }))
    }
  })

  await page.goto('/privacy.html')
  await expect(page.getByRole('heading', { level: 1, name: 'HatchPhrase privacy notice' })).toBeVisible()
  await expect(page.locator('#app')).toHaveCount(0)

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'HatchPhrase privacy notice' })).toBeVisible()
  await page.getByRole('link', { name: '← Back to HatchPhrase' }).click()
  await expect(page.locator('#nav-pane')).toHaveCount(1)
  await context.setOffline(false)
})
