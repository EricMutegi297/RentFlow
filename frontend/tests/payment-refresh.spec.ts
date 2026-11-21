import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../src/types'

const access: Workspace['access'] = {
  status: 'active',
  locked: false,
  daysLeft: 30,
  prompt: 'Subscription active for 30 more day(s).',
}

function tenantWorkspace(balance: number, payments: Workspace['payments'] = []): Workspace {
  const tenant: Workspace['tenants'][number] = {
    id: 'tenant-1',
    propertyId: 'property-1',
    unitId: 'unit-1',
    fullName: 'Jane Doe',
    firstName: 'Jane',
    lastName: 'Doe',
    username: 'janedoe',
    idNumber: 'ID123',
    phone: '0712345678',
    email: 'jane@example.test',
    monthlyRent: 1000,
    balance,
    unsettledRentMonths: balance > 0 ? [{ month: '2026-11', amount: balance }] : [],
    waterBalance: 0,
    garbageBalance: 0,
    depositAmount: 0,
    depositBalance: 0,
    agreementFeeAmount: 0,
    agreementFeeBalance: 0,
    rentDueDate: '5',
    leaseStart: '2026-01-01',
    leaseEnd: '',
    status: 'active',
    profileComplete: true,
  }

  return {
    currentUser: { id: tenant.id, name: tenant.fullName, role: 'tenant', landlordId: 'landlord-1', profileComplete: true },
    landlord: { id: 'landlord-1', name: 'Owner', email: 'owner@example.test', plan: 'monthly', access },
    paymentMethods: { mpesa: true, card: false },
    access,
    summary: {
      properties: 1,
      units: 1,
      occupiedUnits: 1,
      occupancyRate: 100,
      tenants: 1,
      caretakers: 0,
      totalIncome: payments.reduce((sum, payment) => sum + payment.amount, 0),
      monthlyCollection: payments.reduce((sum, payment) => sum + payment.amount, 0),
      arrears: balance,
      rentOutstanding: balance,
      waterOutstanding: 0,
      garbageOutstanding: 0,
      openMaintenance: 0,
      depositsHeld: 0,
    },
    properties: [{
      id: 'property-1',
      name: "Jane's property",
      location: 'Nairobi',
      units: [{ id: 'unit-1', name: 'Unit 1', occupied: true, tenantId: tenant.id, monthlyRent: 1000, waterRate: 0, garbageFee: 0 }],
    }],
    tenants: [tenant],
    caretakers: [],
    payments,
    ledgerEntries: [],
    tenantInvoices: [],
    waterBills: [],
    garbageBills: [],
    waterMeterReadings: [],
    maintenanceIssues: [],
    notices: [],
    auditLogs: [],
    subscriptionPayments: [],
    plans: [{ id: 'monthly', label: 'Monthly', amount: 0, durationDays: 30 }],
    paymentProvider: { mode: 'live', configured: true, currency: 'KES' },
  }
}

async function openTenantWorkspace(page: Page) {
  await page.addInitScript(() => {
    window.sessionStorage.setItem('rentflow-session-present', '1')
  })
  await page.goto('/')
}

test('confirmed STK payment refreshes tenant balances and reveals the receipt', async ({ page }) => {
  const unpaidWorkspace = tenantWorkspace(1000)
  const paidWorkspace = tenantWorkspace(0, [{
    id: 'payment-1',
    tenantId: 'tenant-1',
    amount: 1000,
    category: 'rent',
    receiptNumber: 'QWE123456',
    method: 'M-Pesa',
    reference: 'QWE123456',
    provider: 'mpesa',
    status: 'completed',
    createdAt: '2026-11-21T10:00:00.000Z',
  }])
  let confirmed = false

  await page.route('**/api/auth/me', (route) => route.fulfill({
    json: { workspace: confirmed ? paidWorkspace : unpaidWorkspace },
  }))
  await page.route('**/api/landlords/landlord-1/payments/mpesa', async (route) => {
    confirmed = true
    await route.fulfill({
      status: 201,
      json: { message: 'M-Pesa prompt sent to the customer phone.', workspace: unpaidWorkspace },
    })
  })

  await openTenantWorkspace(page)
  await page.getByRole('button', { name: 'Payments & bills' }).click()
  await page.getByLabel('M-Pesa phone').fill('0712345678')
  await page.getByRole('button', { name: /Pay total/ }).click()

  await expect(page.getByRole('heading', { name: 'Payment completed' })).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.metric').filter({ hasText: 'Rent outstanding' }).locator('strong')).toHaveText(/0/)
  await expect(page.getByText('QWE123456')).toBeVisible()
})

test('tenant balance refreshes after a manually recorded external payment', async ({ page }) => {
  const unpaidWorkspace = tenantWorkspace(1000)
  const paidWorkspace = tenantWorkspace(0, [{
    id: 'manual-payment-1',
    tenantId: 'tenant-1',
    amount: 1000,
    category: 'rent',
    receiptNumber: 'MANUAL123',
    method: 'M-Pesa manual',
    reference: 'MANUAL123',
    provider: 'manual',
    status: 'completed',
    createdAt: '2026-11-21T10:00:00.000Z',
  }])
  let paymentRecorded = false

  await page.route('**/api/auth/me', (route) => route.fulfill({
    json: { workspace: paymentRecorded ? paidWorkspace : unpaidWorkspace },
  }))

  await openTenantWorkspace(page)
  await expect(page.locator('.metric').filter({ hasText: 'Rent balance' }).locator('strong')).toHaveText(/1,000/)

  paymentRecorded = true
  await expect(page.locator('.metric').filter({ hasText: 'Rent balance' }).locator('strong')).toHaveText(/0/, { timeout: 20000 })
})
