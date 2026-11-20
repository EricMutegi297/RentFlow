import crypto from 'crypto';

export type StkPushInput = {
  amount: number;
  phone: string;
  accountReference: string;
  description: string;
  landlordConfig?: MpesaLandlordConfig;
};

export type MpesaLandlordConfig = {
  shortcode: string;
  partyB?: string;
  consumerKey: string;
  consumerSecret: string;
  passkey: string;
  callbackUrl: string;
  environment: 'sandbox' | 'production';
  transactionType?: 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline';
  enabled: boolean;
};

export function platformMpesaConfig(): MpesaLandlordConfig | undefined {
  const consumerKey = process.env.MPESA_PLATFORM_CONSUMER_KEY;
  const consumerSecret = process.env.MPESA_PLATFORM_CONSUMER_SECRET;
  const shortcode = process.env.MPESA_PLATFORM_SHORTCODE;
  const tillNumber = process.env.MPESA_PLATFORM_TILL_NUMBER?.trim();
  const passkey = process.env.MPESA_PLATFORM_PASSKEY;
  const callbackUrl = process.env.MPESA_PLATFORM_CALLBACK_URL;
  const transactionType = process.env.MPESA_PLATFORM_TRANSACTION_TYPE === 'CustomerBuyGoodsOnline'
    ? 'CustomerBuyGoodsOnline'
    : 'CustomerPayBillOnline';
  if (!consumerKey || !consumerSecret || !shortcode || !passkey || !callbackUrl) return undefined;
  if (transactionType === 'CustomerBuyGoodsOnline' && !tillNumber) return undefined;
  return {
    consumerKey,
    consumerSecret,
    shortcode,
    partyB: transactionType === 'CustomerBuyGoodsOnline' ? tillNumber : shortcode,
    passkey,
    callbackUrl,
    environment: process.env.MPESA_PLATFORM_ENV === 'production' ? 'production' : 'sandbox',
    transactionType,
    enabled: true
  };
}

export function platformMpesaPaymentInfo() {
  const transactionType = process.env.MPESA_PLATFORM_TRANSACTION_TYPE === 'CustomerBuyGoodsOnline'
    ? 'CustomerBuyGoodsOnline'
    : 'CustomerPayBillOnline';
  return {
    shortcode: process.env.MPESA_PLATFORM_SHORTCODE?.trim() || '',
    tillNumber: process.env.MPESA_PLATFORM_TILL_NUMBER?.trim() || '',
    transactionType,
    environment: process.env.MPESA_PLATFORM_ENV === 'production' ? 'production' as const : 'sandbox' as const,
    stkPushAvailable: Boolean(platformMpesaConfig())
  };
}

export type StkPushResult = {
  simulated: boolean;
  merchantRequestId: string;
  checkoutRequestId: string;
  responseDescription: string;
};

export function normalizeKenyanPhone(phone: string) {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('254') && digits.length === 12) return digits;
  if (digits.startsWith('0') && digits.length === 10) return `254${digits.slice(1)}`;
  if (digits.length === 9) return `254${digits}`;
  throw new Error('Enter a valid Kenyan M-Pesa phone number.');
}

function timestamp() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}${get('month')}${get('day')}${get('hour')}${get('minute')}${get('second')}`;
}

function configuration() {
  const consumerKey = process.env.MPESA_CONSUMER_KEY;
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET;
  const shortcode = process.env.MPESA_SHORTCODE;
  const tillNumber = process.env.MPESA_TILL_NUMBER?.trim();
  const passkey = process.env.MPESA_PASSKEY;
  const callbackUrl = process.env.MPESA_CALLBACK_URL;
  const mode = process.env.MPESA_MODE || 'simulation';
  const transactionType = process.env.MPESA_TRANSACTION_TYPE === 'CustomerBuyGoodsOnline'
    ? 'CustomerBuyGoodsOnline' as const
    : 'CustomerPayBillOnline' as const;

  return {
    consumerKey,
    consumerSecret,
    shortcode,
    passkey,
    callbackUrl,
    mode,
    transactionType,
    partyB: transactionType === 'CustomerBuyGoodsOnline' ? tillNumber : shortcode,
    configured: Boolean(
      consumerKey && consumerSecret && shortcode && passkey && callbackUrl
        && (transactionType !== 'CustomerBuyGoodsOnline' || tillNumber)
    ),
    baseUrl: process.env.MPESA_ENV === 'production'
      ? 'https://api.safaricom.co.ke'
      : 'https://sandbox.safaricom.co.ke'
  };
}

function encryptionKey() {
  const value = process.env.MPESA_CONFIG_ENCRYPTION_KEY;
  if (!value || value.length < 32) {
    throw new Error('MPESA_CONFIG_ENCRYPTION_KEY must be configured with at least 32 characters.');
  }
  return Buffer.from(value.slice(0, 32));
}

export function encryptMpesaSecret(value: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptMpesaSecret(value: string) {
  const [ivValue, tagValue, encryptedValue] = value.split('.');
  if (!ivValue || !tagValue || !encryptedValue) throw new Error('Stored M-Pesa credential is invalid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivValue, 'base64'));
  decipher.setAuthTag(Buffer.from(tagValue, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(encryptedValue, 'base64')), decipher.final()]).toString('utf8');
}

async function accessToken(baseUrl: string, consumerKey: string, consumerSecret: string) {
  const credentials = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
  const response = await fetch(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${credentials}` }
  });
  const payload = await response.json() as { access_token?: string; errorMessage?: string };

  if (!response.ok || !payload.access_token) {
    throw new Error(payload.errorMessage || 'M-Pesa authentication failed.');
  }
  return payload.access_token;
}

export async function initiateStkPush(input: StkPushInput): Promise<StkPushResult> {
  const config = configuration();
  const phone = normalizeKenyanPhone(input.phone);
  const selected = input.landlordConfig;

  if (selected && !selected.enabled) {
    throw new Error('The landlord M-Pesa account is disabled.');
  }
  if (selected?.transactionType === 'CustomerBuyGoodsOnline' && !selected.partyB) {
    throw new Error('The Buy Goods Till number is not configured.');
  }

  if (!selected && config.mode === 'simulation') {
    const suffix = Date.now().toString();
    return {
      simulated: true,
      merchantRequestId: `SIM-MERCHANT-${suffix}`,
      checkoutRequestId: `SIM-CHECKOUT-${suffix}`,
      responseDescription: 'Simulated M-Pesa prompt created; awaiting callback confirmation.'
    };
  }

  if (!selected && !config.configured) {
    throw new Error('M-Pesa is not configured. Add the Daraja credentials and callback URL to the server environment.');
  }

  const active = selected ? {
    consumerKey: selected.consumerKey,
    consumerSecret: selected.consumerSecret,
    shortcode: selected.shortcode,
    partyB: selected.partyB || selected.shortcode,
    passkey: selected.passkey,
    callbackUrl: selected.callbackUrl,
    transactionType: selected.transactionType,
    baseUrl: selected.environment === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke'
  } : config;
  const requestTimestamp = timestamp();
  const password = Buffer.from(`${active.shortcode}${active.passkey}${requestTimestamp}`).toString('base64');
  const token = await accessToken(active.baseUrl, active.consumerKey!, active.consumerSecret!);
  const response = await fetch(`${active.baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      BusinessShortCode: active.shortcode,
      Password: password,
      Timestamp: requestTimestamp,
      TransactionType: active.transactionType || 'CustomerPayBillOnline',
      Amount: Math.round(input.amount),
      PartyA: phone,
      PartyB: active.partyB || active.shortcode,
      PhoneNumber: phone,
      CallBackURL: active.callbackUrl,
      AccountReference: input.accountReference.slice(0, 12),
      TransactionDesc: input.description.slice(0, 20)
    })
  });
  const payload = await response.json() as {
    MerchantRequestID?: string;
    CheckoutRequestID?: string;
    ResponseDescription?: string;
    errorMessage?: string;
  };

  if (!response.ok || !payload.CheckoutRequestID || !payload.MerchantRequestID) {
    throw new Error(payload.errorMessage || 'M-Pesa could not initiate the payment.');
  }

  return {
    simulated: false,
    merchantRequestId: payload.MerchantRequestID,
    checkoutRequestId: payload.CheckoutRequestID,
    responseDescription: payload.ResponseDescription || 'M-Pesa prompt sent.'
  };
}

export function mpesaMode() {
  return configuration();
}
