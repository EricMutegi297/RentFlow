import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initiateStkPush, platformMpesaConfig, platformMpesaPaymentInfo } from './mpesa';

test('Buy Goods STK uses the store short code and Till as separate merchant fields', async (t) => {
  const keys = [
    'MPESA_PLATFORM_CONSUMER_KEY',
    'MPESA_PLATFORM_CONSUMER_SECRET',
    'MPESA_PLATFORM_SHORTCODE',
    'MPESA_PLATFORM_TILL_NUMBER',
    'MPESA_PLATFORM_PASSKEY',
    'MPESA_PLATFORM_CALLBACK_URL',
    'MPESA_PLATFORM_ENV',
    'MPESA_PLATFORM_TRANSACTION_TYPE'
  ] as const;
  const previousEnvironment = new Map(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    keys.forEach((key) => {
      const previous = previousEnvironment.get(key);
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  });

  process.env.MPESA_PLATFORM_CONSUMER_KEY = 'test-consumer-key';
  process.env.MPESA_PLATFORM_CONSUMER_SECRET = 'test-consumer-secret';
  process.env.MPESA_PLATFORM_SHORTCODE = '1418472';
  process.env.MPESA_PLATFORM_TILL_NUMBER = '1886214';
  process.env.MPESA_PLATFORM_PASSKEY = 'test-passkey';
  process.env.MPESA_PLATFORM_CALLBACK_URL = 'https://api.example.test/api/mpesa/callback';
  process.env.MPESA_PLATFORM_ENV = 'production';
  process.env.MPESA_PLATFORM_TRANSACTION_TYPE = 'CustomerBuyGoodsOnline';

  const config = platformMpesaConfig();
  assert.ok(config);
  assert.equal(config.shortcode, '1418472');
  assert.equal(config.partyB, '1886214');
  assert.equal(platformMpesaPaymentInfo().tillNumber, '1886214');
  assert.equal(platformMpesaPaymentInfo().stkPushAvailable, true);

  const originalFetch = globalThis.fetch;
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), init });
    const body = requests.length === 1
      ? { access_token: 'test-access-token' }
      : { CheckoutRequestID: 'checkout_1', MerchantRequestID: 'merchant_1' };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  await initiateStkPush({
    amount: 1500,
    phone: '254712345678',
    accountReference: 'landlord_1',
    description: 'Nyumbara monthly',
    landlordConfig: config
  });

  const request = JSON.parse(String(requests[1].init?.body)) as {
    BusinessShortCode: string;
    PartyB: string;
    TransactionType: string;
  };
  assert.match(requests[1].url, /^https:\/\/api\.safaricom\.co\.ke\//);
  assert.equal(request.BusinessShortCode, '1418472');
  assert.equal(request.PartyB, '1886214');
  assert.equal(request.TransactionType, 'CustomerBuyGoodsOnline');
});
