import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createAccessToken, requireAuth } from '../middleware/security';
import { DatabaseShape, readDb, writeDbAndWait } from '../models/store';
import financeRoutes from './finance';

function database(): DatabaseShape {
  return {
    superAdmins: [],
    landlords: [{
      id: 'landlord_mpesa_test',
      name: 'M-Pesa Test Landlord',
      username: 'mpesa-test-landlord',
      email: 'mpesa-landlord@example.test',
      password: 'not-used',
      role: 'landlord',
      createdAt: '2026-01-01T00:00:00.000Z',
      trialEndsAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
      subscriptionStatus: 'active',
      plan: 'monthly',
      subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      mpesaConfig: {
        shortcode: '123456',
        tillNumber: '1886214',
        consumerKeyEncrypted: 'saved-consumer-key',
        consumerSecretEncrypted: 'saved-consumer-secret',
        passkeyEncrypted: 'saved-passkey',
        callbackUrl: 'https://api.example.test/api/mpesa/callback',
        environment: 'sandbox',
        transactionType: 'CustomerBuyGoodsOnline',
        enabled: true,
        updatedAt: '2026-01-01T00:00:00.000Z'
      }
    }],
    coOwners: [],
    properties: [],
    tenants: [],
    caretakers: [],
    payments: [],
    ledgerEntries: [],
    tenantInvoices: [],
    waterBills: [],
    garbageBills: [],
    maintenanceIssues: [],
    notices: [],
    platformNotifications: [],
    waterMeterReadings: [],
    auditLogs: [],
    mpesaTransactions: [],
    cardPaymentTransactions: [],
    subscriptionPayments: [],
    subscriptionInvoices: []
  };
}

test('M-Pesa settings can be updated without resending saved credentials', async (context) => {
  const envKeys = ['NODE_ENV', 'JWT_SECRET'] as const;
  const originalValues = new Map(envKeys.map((key) => [key, process.env[key]]));
  const originalDb = readDb();
  const app = express();
  app.use(express.json());
  app.use(requireAuth);
  app.use('/landlords/:landlordId', financeRoutes);
  const server = app.listen(0);

  context.after(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await writeDbAndWait(originalDb);
    for (const key of envKeys) {
      const originalValue = originalValues.get(key);
      if (originalValue === undefined) delete process.env[key];
      else process.env[key] = originalValue;
    }
  });

  process.env.NODE_ENV = 'production';
  process.env.JWT_SECRET = 'mpesa-config-route-test-jwt-secret';
  await writeDbAndWait(database());
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/landlords/landlord_mpesa_test/mpesa-config`;
  const token = createAccessToken({
    sub: 'landlord_mpesa_test',
    role: 'landlord',
    landlordId: 'landlord_mpesa_test'
  });
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json'
  };
  const settings = {
    shortcode: '654321',
    tillNumber: '1886214',
    callbackUrl: 'https://api.example.test/api/mpesa/callback-v2',
    environment: 'production',
    transactionType: 'CustomerBuyGoodsOnline',
    enabled: true
  };

  const updateResponse = await fetch(url, {
    method: 'PUT',
    headers,
    body: JSON.stringify(settings)
  });
  assert.equal(updateResponse.status, 200);

  const savedConfig = readDb().landlords[0].mpesaConfig;
  assert.equal(savedConfig?.shortcode, settings.shortcode);
  assert.equal(savedConfig?.callbackUrl, settings.callbackUrl);
  assert.equal(savedConfig?.consumerKeyEncrypted, 'saved-consumer-key');
  assert.equal(savedConfig?.consumerSecretEncrypted, 'saved-consumer-secret');
  assert.equal(savedConfig?.passkeyEncrypted, 'saved-passkey');

  const configResponse = await fetch(url, { headers });
  const config = await configResponse.json() as Record<string, unknown>;
  assert.equal(config.shortcode, settings.shortcode);
  assert.equal(config.callbackUrl, settings.callbackUrl);
  assert.equal('consumerKey' in config, false);
  assert.equal('consumerSecret' in config, false);
  assert.equal('passkey' in config, false);

  const dbWithoutConfig = readDb();
  delete dbWithoutConfig.landlords[0].mpesaConfig;
  await writeDbAndWait(dbWithoutConfig);
  const incompleteSetupResponse = await fetch(url, {
    method: 'PUT',
    headers,
    body: JSON.stringify(settings)
  });
  assert.equal(incompleteSetupResponse.status, 400);
});
