import { expect, test } from '@playwright/test'
import { mockResponsiveApp } from './fixtures-responsive'

// Block the entry script to ensure the HTML itself starts these requests.
// Dev mode does not serve production chunks, so this runs against vite preview.
test('starts only the current route and locale before React boots', async ({ page }) => {
  await page.route('**/assets/index-*.js', route => route.abort())
  await page.goto('/login?lang=zh-TW')
  test.skip(await page.locator('script[src*="/@vite/client"]').count() > 0, 'production build only')
  const links = page.locator('link[rel="modulepreload"]')
  await expect(page.locator('#startup')).toBeVisible()
  await expect(links.and(page.locator('[href*="/Login-"]'))).toHaveCount(1)
  await expect(links.and(page.locator('[href*="locale-zh-TW-auth-"]'))).toHaveCount(1)
  await expect(links.and(page.locator('[href*="/ProjectEditor-"]'))).toHaveCount(0)
  await expect(links.and(page.locator('[href*="locale-zh-core-"]'))).toHaveCount(0)

  await mockResponsiveApp(page)
  await page.goto('/project/responsive-project-0')
  await expect(links.and(page.locator('[href*="/ProjectEditor-"]'))).toHaveCount(1)
  await expect(links.and(page.locator('[href*="locale-zh-chat-"]'))).toHaveCount(1)
  await expect(links.and(page.locator('[href*="/Login-"]'))).toHaveCount(0)
})
