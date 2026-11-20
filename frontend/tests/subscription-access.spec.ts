import { expect, test } from '@playwright/test'
import type { Workspace } from '../src/types'

const lockedAccess: Workspace['access'] = {
  status: 'expired',
  locked: true,
  daysLeft: 0,
  prompt: 'Trial expired. Subscribe to restore full access.',
}

const activeAccess: Workspace['access'] = {
  status: 'active',
  locked: false,
  daysLeft: 30,
  prompt: 'Subscription active for 30 more day(s).',
}

function createWorkspace(access: Workspace['access']): Workspace {
  return {
    currentUser: { id: 'landlord-1', name: 'Owner', role: 'landlord', landlordId: 'landlord-1' },
    landlord: {
      id: 'landlord-1',
      name: 'Owner',
      email: 'owner@example.test',
      plan: access.status === 'active' ? 'monthly' : 'free-trial',
      access,
      trialEndsAt: '2026-11-01T00:00:00.000Z',
      ...(access.status === 'active' ? { subscriptionEndsAt: '2026-12-20T00:00:00.000Z' } : {}),
    },
    paymentMethods: { mpesa: true, card: false },
    access,
    summary: {
      properties: 0,
      units: 0,
      occupiedUnits: 0,
      occupancyRate: 0,
      tenants: 0,
      caretakers: 0,
      totalIncome: 0,
      monthlyCollection: 0,
      arrears: 0,
      waterOutstanding: 0,
      garbageOutstanding: 0,
      openMaintenance: 0,
      depositsHeld: 0,
    },
    properties: [],
    tenants: [],
    caretakers: [],
    payments: [],
    ledgerEntries: [],
    tenantInvoices: [],
    waterBills: [],
    garbageBills: [],
    waterMeterReadings: [],
    maintenanceIssues: [],
    notices: [],
    auditLogs: [],
    subscriptionPayments: [],
    plans: [{ id: 'monthly', label: 'Monthly', amount: 5, durationDays: 30 }],
    paymentProvider: { mode: 'live', configured: true, currency: 'KES' },
    subscriptionPayment: {
      accountNumber: 'owner',
      shortcode: '1418472',
      tillNumber: '1886214',
      transactionType: 'CustomerBuyGoodsOnline',
      environment: 'production',
      stkPushAvailable: true,
      lastMonthRentCollected: 0,
    },
  }
}

test('subscription access refreshes automatically after payment confirmation', async ({ page }) => {
  let paymentStarted = false
  const lockedWorkspace = createWorkspace(lockedAccess)
  const activeWorkspace = createWorkspace(activeAccess)

  await page.addInitScript(() => {
    window.sessionStorage.setItem('rentflow-session-present', '1')
  })
  await page.route('**/api/auth/me', (route) => route.fulfill({
    json: { workspace: paymentStarted ? activeWorkspace : lockedWorkspace },
  }))
  await page.route('**/api/landlords/landlord-1/subscribe', async (route) => {
    paymentStarted = true
    await route.fulfill({
      json: { message: 'M-Pesa subscription prompt sent. Awaiting payment confirmation.', workspace: lockedWorkspace },
    })
  })

  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Subscription Payment Required' })).toBeVisible()
  await page.getByLabel('M-Pesa phone number').fill('0712345678')
  await page.getByRole('button', { name: /Pay.*5.*M-Pesa/ }).click()

  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('heading', { name: 'Subscription Payment Required' })).toHaveCount(0)
})
