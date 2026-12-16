import { expect, test } from '@playwright/test'

test('synthetic sample to an evidence-linked mock investigation', async ({ page }) => {
  await page.goto('/')
  const healthResponse = await page.request.get('http://localhost:5173/api/health')
  expect(healthResponse.status()).toBe(200)
  expect(await healthResponse.json()).toEqual({ status: 'ok', mongo: 'up', redis: 'up' })
  await expect(page.locator('.health-chip')).toContainText('API healthy', { timeout: 30_000 })

  await page.getByRole('link', { name: 'Architecture & Demo' }).click()
  await expect(page).toHaveURL(/\/architecture-demo$/)
  await expect(page.getByRole('heading', { name: 'System architecture' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Deterministic pipeline' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'AI provider' })).toBeVisible()
  await expect(page.getByRole('img', { name: /Evidence graph from the synthetic/ })).toBeVisible()
  await page.getByRole('link', { name: 'Open dashboard' }).click()
  await expect(page).toHaveURL('/')

  await page.getByRole('button', { name: 'Load synthetic demo' }).click()
  await expect(page).toHaveURL(/\/batches\/[^/]+$/)
  await expect(page.getByRole('heading', { name: 'Batch overview' })).toBeVisible()
  await expect(page.locator('.compact-heading .status-badge')).toHaveText('completed', { timeout: 60_000 })

  await page.getByRole('link', { name: 'Evidence graph' }).click()
  await expect(page.getByRole('heading', { name: 'Evidence graph' })).toBeVisible()
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  await expect(page.locator('.react-flow__edge').first()).toBeVisible()
  const graphViewport = page.locator('.react-flow__viewport')
  const transformBeforeZoom = await graphViewport.getAttribute('style')
  await page.getByRole('button', { name: 'Zoom In' }).click()
  await expect.poll(() => graphViewport.getAttribute('style')).not.toBe(transformBeforeZoom)
  await page.locator('.relationship-list button').first().click()
  await expect(page.getByRole('heading', { name: 'Selected relationship' })).toBeVisible()

  await page.getByRole('link', { name: 'Error groups' }).click()
  await expect(page.getByRole('heading', { name: 'Error groups' })).toBeVisible()
  await page.getByRole('checkbox').first().check()
  await page.getByRole('button', { name: 'Create incident (1 selected)' }).click()
  await expect(page).toHaveURL(/\/incidents\/[^/]+$/)
  await expect(page.getByRole('button', { name: 'Start new investigation' })).toBeVisible()

  await page.getByRole('button', { name: 'Start new investigation' }).click()
  await expect(page).toHaveURL(/\/investigations\/[^/]+$/)
  await expect(page.locator('.status-badge').first()).toHaveText(/completed/, { timeout: 60_000 })
  await expect(page.getByRole('heading', { name: 'Immutable evidence snapshot' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Competing hypotheses' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Supporting evidence' }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Contradicting evidence' }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Read-only diagnostic checks' })).toBeVisible()

  const snapshotEventIds = (await page.locator('.snapshot-panel li code').allTextContents()).map(
    (value) => value.split(' · ')[0],
  )
  const firstSupportingReference = page.locator('.hypothesis-card .reference-section').first().locator('li').first()
  const citedEventId = await firstSupportingReference.locator('code').innerText()
  expect(snapshotEventIds).toContain(citedEventId)
  await expect(firstSupportingReference.locator('.event-quote')).toBeVisible()
})
