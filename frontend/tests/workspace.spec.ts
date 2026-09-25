import { expect, test } from '@playwright/test'

const email = process.env.E2E_EMAIL || 'owner96994@rentflow.app'
const password = process.env.E2E_PASSWORD || 'demo1234'

test('landlord workspace restores its session and exposes completed modules', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expect(page.getByText('Service charges')).toBeVisible()
  await page.screenshot({ path: 'test-results/landlord-desktop.png', fullPage: true })

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()

  await page.getByRole('button', { name: 'Properties' }).click()
  await expect(page.getByRole('heading', { name: /properties ·/i })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Garbage' })).toBeVisible()

  await page.getByRole('button', { name: 'Billing & payments' }).click()
  await expect(page.getByRole('heading', { name: 'Garbage collection fee' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Payment ledger' })).toBeVisible()

  await page.getByRole('button', { name: 'Reports' }).click()
  await expect(page.getByRole('button', { name: 'Summary CSV' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Payments CSV' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Water CSV' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeVisible()
})

test('workspace remains usable at a mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Workspace navigation' })).toBeVisible()
  await page.screenshot({ path: 'test-results/landlord-mobile.png', fullPage: true })
})
