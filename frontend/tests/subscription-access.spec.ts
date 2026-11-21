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

const multiPropertyPricing: NonNullable<Workspace['subscriptionPricing']> = {
  properties: [
    { propertyId: 'property-basic', propertyName: 'Basic property', unitCount: 5, tier: 'basic', tierLabel: 'Basic', monthlyAmount: 1599 },
    { propertyId: 'property-free', propertyName: 'Small property', unitCount: 2, tier: 'free', tierLabel: 'Free', monthlyAmount: 0 },
  ],
  subtotal: 1599,
  discountPercent: 10,
  discountAmount: 160,
  total: 1439,
  requiresEnterpriseQuote: false,
  enterpriseContact: { phone: '+254702980332', email: 'erickmuthomi297@gmail.com' },
}

function createWorkspace(
  access: Workspace['access'],
  subscriptionPricing = multiPropertyPricing,
  properties: Workspace['properties'] = [],
): Workspace {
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
      properties: subscriptionPricing.properties.length,
      units: subscriptionPricing.properties.reduce((sum, property) => sum + property.unitCount, 0),
      occupiedUnits: 0,
      occupancyRate: 0,
      tenants: 0,
      caretakers: 0,
      totalIncome: 0,
      monthlyCollection: 0,
      arrears: 0,
      rentOutstanding: 0,
      waterOutstanding: 0,
      garbageOutstanding: 0,
      openMaintenance: 0,
      depositsHeld: 0,
    },
    properties,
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
    subscriptionPricing,
    plans: [{ id: 'monthly', label: 'Monthly', amount: subscriptionPricing.total ?? 0, durationDays: 30 }],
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
  await expect(page.getByText('Multi-property discount (10%)')).toBeVisible()
  await expect(page.getByText(/1,439/).first()).toBeVisible()
  await page.getByLabel('M-Pesa phone number').fill('0712345678')
  await page.getByRole('button', { name: /Pay.*1,439.*30 days/ }).click()

  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('heading', { name: 'Subscription Payment Required' })).toHaveCount(0)
})

test('enterprise pricing shows the support contacts and hides automatic payment', async ({ page }) => {
  const enterprisePricing: NonNullable<Workspace['subscriptionPricing']> = {
    properties: [{
      propertyId: 'property-enterprise',
      propertyName: 'Enterprise property',
      unitCount: 101,
      tier: 'enterprise',
      tierLabel: 'Enterprise',
      monthlyAmount: null,
    }],
    subtotal: 0,
    discountPercent: 0,
    discountAmount: null,
    total: null,
    requiresEnterpriseQuote: true,
    enterpriseContact: { phone: '+254702980332', email: 'erickmuthomi297@gmail.com' },
  }
  const workspace = createWorkspace(lockedAccess, enterprisePricing)

  await page.addInitScript(() => {
    window.sessionStorage.setItem('rentflow-session-present', '1')
  })
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { workspace } }))

  await page.goto('/')
  await expect(page.getByText('Enterprise pricing requires a custom quote.')).toBeVisible()
  await expect(page.getByRole('link', { name: '+254702980332' })).toHaveAttribute('href', 'tel:+254702980332')
  await expect(page.getByRole('link', { name: 'erickmuthomi297@gmail.com' })).toHaveAttribute('href', 'mailto:erickmuthomi297@gmail.com')
  await expect(page.getByLabel('M-Pesa phone number')).toHaveCount(0)
})

test('landlord imports tenants from a CSV template and sees the row result', async ({ page }) => {
  const workspace = createWorkspace(activeAccess, multiPropertyPricing, [{
    id: 'property-basic',
    name: 'Basic property',
    location: 'Nairobi',
    units: [{ id: 'unit-basic', name: 'Unit 1', occupied: false, monthlyRent: 25000, waterRate: 0, garbageFee: 0 }],
  }])
  const csv = [
    'propertyId,propertyName,unitId,unitName,firstName,lastName,username,idNumber,phone,email,rentDueDate,leaseStart,leaseEnd,monthlyRent,depositAmount,leaseDocumentUrl',
    'property-basic,Basic property,unit-basic,Unit 1,Jane,Doe,janedoe,ID123456,0712345678,jane@example.test,5,2026-11-21,,25000,25000,',
  ].join('\r\n')

  await page.addInitScript(() => {
    window.sessionStorage.setItem('rentflow-session-present', '1')
  })
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { workspace } }))
  await page.route('**/api/landlords/landlord-1/tenants/import', async (route) => {
    const request = route.request().postDataJSON()
    expect(request.rows).toHaveLength(1)
    expect(request.rows[0].propertyId).toBe('property-basic')
    await route.fulfill({
      json: {
        message: 'Imported 1 tenant. 0 rows skipped.',
        importedCount: 1,
        failedCount: 0,
        results: [{ rowNumber: 2, tenantName: 'Jane Doe', status: 'imported', message: 'Tenant added and password setup invitation emailed.' }],
      },
    })
  })

  await page.goto('/')
  await page.getByRole('button', { name: 'People & leases' }).click()
  await page.getByRole('button', { name: 'Import tenants (CSV)' }).click()
  await page.getByLabel('Tenant CSV file').setInputFiles({
    name: 'tenants.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  })
  await page.getByRole('button', { name: 'Import tenants', exact: true }).click()

  await expect(page.getByRole('status').filter({ hasText: 'Imported 1 tenant' })).toBeVisible()
  await expect(page.getByText('Row 2 · Jane Doe: Tenant added and password setup invitation emailed.')).toBeVisible()
})

test('caretaker can open tenant CSV import for an assigned property', async ({ page }) => {
  const landlordWorkspace = createWorkspace(activeAccess, multiPropertyPricing, [{
    id: 'property-basic',
    name: 'Basic property',
    location: 'Nairobi',
    caretakerId: 'caretaker-1',
    units: [{ id: 'unit-basic', name: 'Unit 1', occupied: false, monthlyRent: 25000, waterRate: 0, garbageFee: 0 }],
  }])
  const workspace: Workspace = {
    ...landlordWorkspace,
    currentUser: { ...landlordWorkspace.currentUser, id: 'caretaker-1', name: 'Caretaker', role: 'caretaker' },
  }

  await page.addInitScript(() => {
    window.sessionStorage.setItem('rentflow-session-present', '1')
  })
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { workspace } }))

  await page.goto('/')
  await page.getByRole('button', { name: 'Tenants & leases' }).click()
  await page.getByRole('button', { name: 'Import tenants (CSV)' }).click()
  await expect(page.getByRole('heading', { name: 'Import tenants from CSV' })).toBeVisible()
  await expect(page.getByLabel('Tenant CSV file')).toBeVisible()
})
