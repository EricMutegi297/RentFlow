import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/security';
import crypto from 'crypto';
import { CardPaymentTransaction, GarbageBill, MpesaTransaction, WaterBill, WaterMeterReading, createId, mergeDbPatch, writeDb } from '../models/store';
import { calculateWaterCharge, createTenantInvoice } from '../services/domain/finance';
import { paymentService } from '../services/domain/payment-service';
import {
  ensureUnlocked,
  getWorkspaceContext,
  recordAudit,
  requirePropertyAccess,
  requireRole,
  sendWorkspace
} from '../services/domain/workspace';
import { positiveMoney, validationMessage } from '../services/domain/validation';
import { decryptMpesaSecret, encryptMpesaSecret, initiateStkPush, normalizeKenyanPhone } from '../services/integrations/mpesa';
import { createFlutterwaveCheckout, verifyFlutterwaveTransaction } from '../services/integrations/flutterwave';
import { sendReceiptPdf, sendStatementPdf, sendTenantInvoicePdf } from '../services/integrations/documents';

const router = Router({ mergeParams: true });
const paymentSchema = z.object({
  tenantId: z.string().min(1, 'Choose a tenant.'),
  amount: positiveMoney,
  category: z.enum(['rent', 'water', 'garbage', 'deposit', 'agreement']).default('rent'),
  method: z.string().trim().min(1).default('Manual'),
  reference: z.string().trim().min(1, 'Enter a payment reference.')
});

function scopedTenant(context: NonNullable<ReturnType<typeof getWorkspaceContext>>, requestedId?: string) {
  const tenantId = context.actor.role === 'tenant' ? context.actor.id : requestedId;
  const tenant = context.db.tenants.find((item) => item.id === tenantId && item.landlordId === context.landlord.id && item.status !== 'vacated');
  if (!tenant) return null;
  if ((context.actor.role === 'caretaker' || context.actor.role === 'co_owner') && !context.actor.propertyIds?.includes(tenant.propertyId)) return null;
  return tenant;
}

function paymentTenant(context: NonNullable<ReturnType<typeof getWorkspaceContext>>, requestedId?: string) {
  if (context.actor.role !== 'tenant') return scopedTenant(context, requestedId);
  const tenant = context.db.tenants.find((item) => item.id === requestedId && item.landlordId === context.landlord.id && item.status !== 'vacated');
  return tenant || null;
}

router.get('/payment-tenants', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['tenant'])) return;
  res.json({
    tenants: context.db.tenants
      .filter((tenant) => tenant.landlordId === context.landlord.id && tenant.status !== 'vacated')
      .map((tenant) => ({
        id: tenant.id,
        fullName: tenant.fullName,
        amountDue: Number((Number(tenant.balance || 0) + Number(tenant.depositBalance || 0) + Number(tenant.agreementFeeBalance || 0) + Number(tenant.waterBalance || 0) + Number(tenant.garbageBalance || 0)).toFixed(2))
      }))
  });
});

function scopedFinanceTenantIds(context: NonNullable<ReturnType<typeof getWorkspaceContext>>) {
  return context.db.tenants
    .filter((tenant) => tenant.landlordId === context.landlord.id && scopedTenant(context, tenant.id))
    .map((tenant) => tenant.id);
}

function csvValue(value: unknown) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function appendLedgerCharge(
  context: NonNullable<ReturnType<typeof getWorkspaceContext>>,
  tenantId: string,
  category: 'water' | 'garbage' | 'rent' | 'deposit',
  amount: number,
  description: string,
  occurredAt = new Date().toISOString()
) {
  if (amount <= 0) return;
  context.db.ledgerEntries ||= [];
  context.db.ledgerEntries.push({
    id: createId('ledger'),
    landlordId: context.landlord.id,
    tenantId,
    type: 'charge',
    category,
    description,
    debit: amount,
    credit: 0,
    occurredAt,
    createdAt: occurredAt
  });
}

router.get('/mpesa-config', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['landlord'])) return;
  const config = context.landlord.mpesaConfig;
  res.json({
    configured: Boolean(config),
    enabled: config?.enabled || false,
    shortcode: config?.shortcode || '',
    tillNumber: config?.tillNumber || '',
    callbackUrl: config?.callbackUrl || '',
    environment: config?.environment || 'sandbox',
    transactionType: config?.transactionType || 'CustomerPayBillOnline'
  });
});

router.put('/mpesa-config', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord'])) return;
  const parsed = z.object({
    shortcode: z.string().trim().min(5),
    tillNumber: z.string().trim().optional(),
    consumerKey: z.string().trim().min(1).optional(),
    consumerSecret: z.string().trim().min(1).optional(),
    passkey: z.string().trim().min(1).optional(),
    callbackUrl: z.string().url(),
    environment: z.enum(['sandbox', 'production']).default('sandbox'),
    transactionType: z.enum(['CustomerPayBillOnline', 'CustomerBuyGoodsOnline']).default('CustomerPayBillOnline'),
    enabled: z.boolean().default(true)
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  if (parsed.data.transactionType === 'CustomerBuyGoodsOnline' && !parsed.data.tillNumber) {
    res.status(400).json({ message: 'Enter the Buy Goods Till number.' });
    return;
  }
  const existingConfig = context.landlord.mpesaConfig;
  let consumerKeyEncrypted = existingConfig?.consumerKeyEncrypted;
  let consumerSecretEncrypted = existingConfig?.consumerSecretEncrypted;
  let passkeyEncrypted = existingConfig?.passkeyEncrypted;
  try {
    if (parsed.data.consumerKey) consumerKeyEncrypted = encryptMpesaSecret(parsed.data.consumerKey);
    if (parsed.data.consumerSecret) consumerSecretEncrypted = encryptMpesaSecret(parsed.data.consumerSecret);
    if (parsed.data.passkey) passkeyEncrypted = encryptMpesaSecret(parsed.data.passkey);
  } catch (error) {
    res.status(500).json({ message: error instanceof Error ? error.message : 'Could not secure M-Pesa configuration.' });
    return;
  }
  if (!consumerKeyEncrypted || !consumerSecretEncrypted || !passkeyEncrypted) {
    res.status(400).json({ message: 'Enter a consumer key, consumer secret, and passkey to connect the account.' });
    return;
  }
  try {
    context.landlord.mpesaConfig = {
      shortcode: parsed.data.shortcode,
      tillNumber: parsed.data.tillNumber || undefined,
      consumerKeyEncrypted,
      consumerSecretEncrypted,
      passkeyEncrypted,
      callbackUrl: parsed.data.callbackUrl,
      environment: parsed.data.environment,
      transactionType: parsed.data.transactionType,
      enabled: parsed.data.enabled,
      updatedAt: new Date().toISOString()
    };
  } catch (error) {
    res.status(500).json({ message: error instanceof Error ? error.message : 'Could not secure M-Pesa configuration.' });
    return;
  }
  recordAudit(context.db, context.actor, 'updated', 'mpesa-config', context.landlord.id, `M-Pesa ${parsed.data.environment} account`);
  sendWorkspace(res, context, 'Landlord M-Pesa account configured securely.');
});

router.get('/card-config', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['landlord'])) return;
  const config = context.landlord.cardPaymentConfig;
  res.json({
    configured: Boolean(config),
    enabled: config?.enabled || false,
    environment: config?.environment || 'sandbox'
  });
});

router.put('/card-config', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord'])) return;
  const parsed = z.object({
    secretKey: z.string().trim().min(1).optional(),
    environment: z.enum(['sandbox', 'production']).default('sandbox'),
    enabled: z.boolean().default(true)
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const existing = context.landlord.cardPaymentConfig;
  if (parsed.data.enabled && !parsed.data.secretKey && !existing?.secretKeyEncrypted) {
    res.status(400).json({ message: 'Enter the Flutterwave secret key before enabling card payments.' });
    return;
  }
  try {
    const secretKeyEncrypted = parsed.data.secretKey
      ? encryptMpesaSecret(parsed.data.secretKey)
      : existing?.secretKeyEncrypted;
    if (!secretKeyEncrypted) {
      sendWorkspace(res, context, 'Card payments are already disabled.');
      return;
    }
    context.landlord.cardPaymentConfig = {
      secretKeyEncrypted,
      environment: parsed.data.environment,
      enabled: parsed.data.enabled,
      updatedAt: new Date().toISOString()
    };
  } catch (error) {
    res.status(500).json({ message: error instanceof Error ? error.message : 'Could not secure card-payment configuration.' });
    return;
  }
  recordAudit(context.db, context.actor, 'updated', 'card-payment-config', context.landlord.id, `Flutterwave ${parsed.data.environment} account`);
  sendWorkspace(res, context, 'Landlord card payments configured securely.');
});

router.post('/payments', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const tenant = scopedTenant(context, parsed.data.tenantId);
  if (!tenant) {
    res.status(404).json({ message: 'Tenant not found in your assigned portfolio.' });
    return;
  }
  try {
    const result = await paymentService.createPayment({
      landlordId: context.landlord.id,
      tenantId: tenant.id,
      paidByTenantId: context.actor.role === 'tenant' ? context.actor.id : undefined,
      paidByTenantName: context.actor.role === 'tenant' ? context.actor.name : undefined,
      amount: parsed.data.amount,
      category: parsed.data.category,
      method: parsed.data.method,
      reference: parsed.data.reference,
      provider: 'manual',
      updatedByRole: context.actor.role,
      updatedByName: context.actor.name
    }, context.actor);
    mergeDbPatch(context.db, result.patch);
    sendWorkspace(res, context, `Payment recorded. Receipt ${result.value.receiptNumber} is ready.`, 201, false);
  } catch (error) {
    res.status(500).json({ message: error instanceof Error ? error.message : 'Could not record payment.' });
  }
});

router.post('/payments/mpesa', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res)) return;
  const parsed = z.object({
    tenantId: z.string().optional(),
    amount: positiveMoney,
    category: z.enum(['rent', 'water', 'garbage', 'deposit', 'agreement']).optional(),
    phone: z.string().min(9)
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const tenant = paymentTenant(context, parsed.data.tenantId);
  if (!tenant) {
    res.status(404).json({ message: 'Tenant not found in your assigned portfolio.' });
    return;
  }
  let phone: string;
  try {
    phone = normalizeKenyanPhone(parsed.data.phone);
  } catch (error) {
    res.status(400).json({ message: error instanceof Error ? error.message : 'Enter a valid M-Pesa phone number.' });
    return;
  }

  try {
    const landlordConfig = context.landlord.mpesaConfig ? {
      shortcode: context.landlord.mpesaConfig.shortcode,
      partyB: context.landlord.mpesaConfig.transactionType === 'CustomerBuyGoodsOnline'
        ? context.landlord.mpesaConfig.tillNumber
        : context.landlord.mpesaConfig.shortcode,
      consumerKey: decryptMpesaSecret(context.landlord.mpesaConfig.consumerKeyEncrypted),
      consumerSecret: decryptMpesaSecret(context.landlord.mpesaConfig.consumerSecretEncrypted),
      passkey: decryptMpesaSecret(context.landlord.mpesaConfig.passkeyEncrypted),
      callbackUrl: context.landlord.mpesaConfig.callbackUrl,
      environment: context.landlord.mpesaConfig.environment,
      transactionType: context.landlord.mpesaConfig.transactionType,
      enabled: context.landlord.mpesaConfig.enabled
    } : undefined;
    const provider = await initiateStkPush({
      amount: parsed.data.amount,
      phone,
      accountReference: tenant.id,
      description: `${parsed.data.category || 'arrears'} payment`,
      landlordConfig
    });
    const transaction: MpesaTransaction = {
      id: createId('mpesa'),
      landlordId: context.landlord.id,
      tenantId: tenant.id,
      paidByTenantId: context.actor.role === 'tenant' ? context.actor.id : undefined,
      paidByTenantName: context.actor.role === 'tenant' ? context.actor.name : undefined,
      purpose: parsed.data.category || 'arrears',
      amount: parsed.data.amount,
      phone,
      initiatedById: context.actor.id,
      initiatedByRole: context.actor.role,
      initiatedByName: context.actor.name,
      merchantRequestId: provider.merchantRequestId,
      checkoutRequestId: provider.checkoutRequestId,
      status: provider.simulated ? 'simulated' : 'pending',
      resultDescription: provider.responseDescription,
      createdAt: new Date().toISOString()
    };
    const saved = await paymentService.saveMpesaTransaction(transaction, context.actor);
    mergeDbPatch(context.db, saved.patch);
    if (provider.simulated) {
      const completion = await paymentService.completeMpesaTransaction(
        transaction.checkoutRequestId || '',
        `SIM${Date.now()}`,
        transaction.resultDescription || '',
        true
      );
      mergeDbPatch(context.db, completion.patch);
    }
    sendWorkspace(res, context, provider.simulated ? 'Simulated M-Pesa payment completed.' : 'M-Pesa prompt sent to the customer phone.', 201, false);
  } catch (error) {
    res.status(502).json({ message: error instanceof Error ? error.message : 'M-Pesa payment failed.' });
  }
});

router.post('/payments/card', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res)) return;
  if (!requireRole(context, res, ['landlord', 'co_owner', 'caretaker', 'tenant'])) return;
  const parsed = z.object({
    tenantId: z.string().optional(),
    amount: positiveMoney,
    category: z.enum(['rent', 'water', 'garbage', 'deposit', 'agreement']).optional()
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const tenant = paymentTenant(context, parsed.data.tenantId);
  if (!tenant) {
    res.status(404).json({ message: 'Tenant not found in your assigned portfolio.' });
    return;
  }
  const config = context.landlord.cardPaymentConfig;
  if (!config?.enabled) {
    res.status(409).json({ message: 'The landlord has not enabled card payments.' });
    return;
  }
  if (!tenant.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(tenant.email)) {
    res.status(400).json({ message: 'Add a valid email address to the tenant profile before using card checkout.' });
    return;
  }

  const purpose = context.actor.role === 'tenant' ? 'arrears' : parsed.data.category;
  if (!purpose) {
    res.status(400).json({ message: 'Choose a charge category for this payment.' });
    return;
  }
  const transaction: CardPaymentTransaction = {
    id: createId('card'),
    landlordId: context.landlord.id,
    tenantId: tenant.id,
    paidByTenantId: context.actor.role === 'tenant' ? context.actor.id : undefined,
    paidByTenantName: context.actor.role === 'tenant' ? context.actor.name : undefined,
    purpose,
    amount: parsed.data.amount,
    txRef: `NYU-${crypto.randomUUID()}`,
    status: 'pending',
    initiatedById: context.actor.id,
    initiatedByRole: context.actor.role,
    initiatedByName: context.actor.name,
    createdAt: new Date().toISOString()
  };

  try {
    const saved = await paymentService.saveCardPaymentTransaction(transaction, context.actor);
    mergeDbPatch(context.db, saved.patch);
    const frontendOrigin = process.env.FRONTEND_URL?.split(',').map((origin) => origin.trim()).find(Boolean);
    if (!frontendOrigin) throw new Error('FRONTEND_URL must be configured before card checkout can be started.');
    const redirectUrl = new URL('/', frontendOrigin);
    redirectUrl.searchParams.set('cardPayment', '1');
    const checkoutUrl = await createFlutterwaveCheckout({
      secretKey: decryptMpesaSecret(config.secretKeyEncrypted),
      txRef: transaction.txRef,
      amount: transaction.amount,
      email: tenant.email,
      name: tenant.fullName,
      phone: tenant.phone,
      redirectUrl: redirectUrl.toString(),
      description: `${purpose} payment for ${tenant.fullName}`
    });
    res.status(201).json({ checkoutUrl, txRef: transaction.txRef });
  } catch (error) {
    await paymentService.completeCardPaymentTransaction(
      transaction.txRef,
      '',
      false,
      'Card checkout could not be started.'
    );
    res.status(502).json({ message: error instanceof Error ? error.message : 'Card checkout could not be started.' });
  }
});

router.post('/payments/card/verify', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res)) return;
  const parsed = z.object({
    txRef: z.string().trim().min(1),
    transactionId: z.string().trim().min(1)
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const transaction = (context.db.cardPaymentTransactions || []).find((item) =>
    item.txRef === parsed.data.txRef && item.landlordId === context.landlord.id
  );
  if (!transaction) {
    res.status(404).json({ message: 'Card payment transaction was not found.' });
    return;
  }
  if (context.actor.role === 'tenant') {
    if (transaction.paidByTenantId !== context.actor.id) {
      res.status(403).json({ message: 'You cannot verify a payment started by another account.' });
      return;
    }
  } else if (!scopedTenant(context, transaction.tenantId)) {
    res.status(404).json({ message: 'Tenant not found in your assigned portfolio.' });
    return;
  }
  const config = context.landlord.cardPaymentConfig;
  if (!config?.enabled) {
    res.status(409).json({ message: 'The landlord card-payment account is not enabled.' });
    return;
  }

  try {
    const verified = await verifyFlutterwaveTransaction(
      decryptMpesaSecret(config.secretKeyEncrypted),
      parsed.data.transactionId
    );
    const validTransaction = String(verified.id) === parsed.data.transactionId
      && verified.tx_ref === transaction.txRef
      && verified.currency === 'KES'
      && Math.round(Number(verified.amount) * 100) === Math.round(transaction.amount * 100);
    if (!validTransaction) {
      res.status(409).json({ message: 'The card payment details could not be matched to this rent transaction.' });
      return;
    }
    const succeeded = verified.status === 'successful';
    if (!succeeded && !['failed', 'cancelled'].includes(verified.status || '')) {
      sendWorkspace(res, context, 'The card payment is still processing. Check again shortly.', 202, false);
      return;
    }
    const result = await paymentService.completeCardPaymentTransaction(
      transaction.txRef,
      String(verified.id),
      succeeded,
      succeeded ? 'Flutterwave card payment verified.' : 'Flutterwave reports that the payment was not successful.'
    );
    mergeDbPatch(context.db, result.patch);
    if (!succeeded) {
      sendWorkspace(res, context, 'The card payment was not completed. No payment was recorded.', 409, false);
      return;
    }
    sendWorkspace(res, context, 'Card payment verified. Your receipt is ready.', 200, false);
  } catch (error) {
    res.status(502).json({ message: error instanceof Error ? error.message : 'Card payment verification failed.' });
  }
});

router.post('/water-readings', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const parsed = z.object({
    tenantId: z.string().min(1),
    month: z.string().regex(/^\d{4}-\d{2}$/, 'Use a valid billing month.'),
    currentReading: z.coerce.number().min(0),
    previousReading: z.coerce.number().min(0, 'Enter the previous meter reading.'),
  }).strict().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const tenant = scopedTenant(context, parsed.data.tenantId);
  if (!tenant) {
    res.status(404).json({ message: 'Tenant not found in your assigned portfolio.' });
    return;
  }
  if (!requirePropertyAccess(context, res, tenant.propertyId)) return;
  if (context.db.waterMeterReadings.some((reading) => reading.tenantId === tenant.id && reading.month === parsed.data.month)) {
    res.status(409).json({ message: 'A water reading already exists for this tenant and month.' });
    return;
  }
  const property = context.db.properties.find((item) => item.id === tenant.propertyId);
  const unit = property?.units.find((item) => item.id === tenant.unitId);
  const previousReading = parsed.data.previousReading;
  const rate = property?.waterRate ?? unit?.waterRate ?? 500;
  if (tenant.waterFirstBillingExempt) {
    const reading: WaterMeterReading = {
      id: createId('meter'),
      landlordId: context.landlord.id,
      tenantId: tenant.id,
      propertyId: tenant.propertyId,
      unitId: tenant.unitId,
      month: parsed.data.month,
      previousReading,
      currentReading: parsed.data.currentReading,
      consumption: 0,
      rate,
      amount: 0,
      recordedByRole: context.actor.role,
      recordedByName: context.actor.name,
      createdAt: new Date().toISOString()
    };
    tenant.waterFirstBillingExempt = false;
    context.db.waterMeterReadings.push(reading);
    recordAudit(context.db, context.actor, 'recorded', 'water-reading', reading.id, 'First billing water exemption applied');
    sendWorkspace(res, context, 'Water reading saved. Water is exempt during the tenant’s first billing.', 201);
    return;
  }
  let charge: ReturnType<typeof calculateWaterCharge>;
  try {
    charge = calculateWaterCharge(previousReading, parsed.data.currentReading, rate);
  } catch (error) {
    res.status(400).json({ message: error instanceof Error ? error.message : 'Invalid water reading.' });
    return;
  }
  const reading: WaterMeterReading = {
    id: createId('meter'),
    landlordId: context.landlord.id,
    tenantId: tenant.id,
    propertyId: tenant.propertyId,
    unitId: tenant.unitId,
    month: parsed.data.month,
    previousReading,
    currentReading: parsed.data.currentReading,
    consumption: charge.consumption,
    rate,
    amount: charge.amount,
    recordedByRole: context.actor.role,
    recordedByName: context.actor.name,
    createdAt: new Date().toISOString()
  };
  const bill: WaterBill = {
    id: createId('water'),
    landlordId: context.landlord.id,
    tenantId: tenant.id,
    propertyId: tenant.propertyId,
    unitId: tenant.unitId,
    month: parsed.data.month,
    amount: charge.amount,
    amountPaid: 0,
    status: charge.amount === 0 ? 'paid' : 'pending',
    previousReading,
    currentReading: parsed.data.currentReading,
    consumption: charge.consumption,
    rate,
    meterReadingId: reading.id,
    updatedByRole: context.actor.role,
    updatedByName: context.actor.name,
    createdAt: new Date().toISOString()
  };
  tenant.waterBalance = Number(((tenant.waterBalance || 0) + charge.amount).toFixed(2));
  appendLedgerCharge(context, tenant.id, 'water', charge.amount, `Water - ${parsed.data.month}`);
  context.db.waterMeterReadings.push(reading);
  context.db.waterBills.push(bill);
  recordAudit(context.db, context.actor, 'recorded', 'water-reading', reading.id, `${charge.consumption} units; KES ${charge.amount}`);
  sendWorkspace(res, context, `Water reading saved. ${charge.consumption} units billed at KES ${rate}.`, 201);
});

router.post('/water-bills', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  res.status(400).json({ message: 'Water bills must be created from previous and current meter readings.' });
});

router.get('/invoice-preview', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context) return;
  const tenant = paymentTenant(context, typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined);
  if (!tenant) {
    res.status(404).json({ message: 'Tenant not found in your assigned portfolio.' });
    return;
  }
  const lines = [
    { category: 'rent', label: 'Rent', amount: Math.max(0, Number(tenant.balance || 0)) },
    { category: 'deposit', label: 'Deposit', amount: Math.max(0, Number(tenant.depositBalance || 0)) },
    { category: 'agreement', label: 'Agreement fee', amount: Math.max(0, Number(tenant.agreementFeeBalance || 0)) },
    { category: 'water', label: 'Water', amount: Math.max(0, Number(tenant.waterBalance || 0)) },
    { category: 'garbage', label: 'Garbage collection', amount: Math.max(0, Number(tenant.garbageBalance || 0)) }
  ].filter((line) => line.amount > 0);
  res.json({
    invoice: {
      tenantId: tenant.id,
      tenantName: tenant.fullName,
      issuedAt: new Date().toISOString(),
      firstBilling: tenant.waterFirstBillingExempt === true,
      lines,
      total: lines.reduce((sum, line) => sum + line.amount, 0)
    }
  });
});

router.post('/invoices', (req: AuthenticatedRequest, res) => {
    const context = getWorkspaceContext(req, res);
    if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
    const parsed = z.object({
      tenantId: z.string().min(1),
      month: z.string().regex(/^\d{4}-\d{2}$/),
      dueDate: z.string().min(1)
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: validationMessage(parsed.error) });
      return;
    }
    const tenant = scopedTenant(context, parsed.data.tenantId);
    if (!tenant) {
      res.status(404).json({ message: 'Tenant not found in your assigned portfolio.' });
      return;
    }
    const existing = (context.db.tenantInvoices || []).find((invoice) =>
      invoice.tenantId === tenant.id && invoice.month === parsed.data.month && invoice.status !== 'void'
    );
    if (existing) {
      res.status(409).json({ message: 'An invoice already exists for this tenant and month.', invoice: existing });
      return;
    }
    const invoice = createTenantInvoice(context.db, {
      landlordId: context.landlord.id,
      tenantId: tenant.id,
      month: parsed.data.month,
      dueDate: parsed.data.dueDate,
      updatedByRole: context.actor.role,
      updatedByName: context.actor.name
    });
    writeDb(context.db);
    res.status(201).json({ invoice });
});

router.get('/invoices', (req: AuthenticatedRequest, res) => {
    const context = getWorkspaceContext(req, res);
    if (!context) return;
    const tenantId = context.actor.role === 'tenant' ? context.actor.id : (typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined);
    const tenantIds = tenantId ? (scopedTenant(context, tenantId) ? [tenantId] : []) : scopedFinanceTenantIds(context);
    const invoices = (context.db.tenantInvoices || [])
      .filter((invoice) => invoice.landlordId === context.landlord.id && tenantIds.includes(invoice.tenantId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ invoices });
});

router.get('/ledger', (req: AuthenticatedRequest, res) => {
    const context = getWorkspaceContext(req, res);
    if (!context) return;
    const tenantId = context.actor.role === 'tenant' ? context.actor.id : (typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined);
    const tenantIds = tenantId ? (scopedTenant(context, tenantId) ? [tenantId] : []) : scopedFinanceTenantIds(context);
    const entries = (context.db.ledgerEntries || [])
      .filter((entry) => entry.landlordId === context.landlord.id && tenantIds.includes(entry.tenantId))
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    const balance = Number(entries.reduce((sum, entry) => sum + entry.debit - entry.credit, 0).toFixed(2));
    res.json({ entries, balance });
});

router.get('/invoices/:invoiceId/pdf', (req: AuthenticatedRequest, res) => {
    const context = getWorkspaceContext(req, res);
    if (!context) return;
    const invoice = (context.db.tenantInvoices || []).find((item) =>
      item.id === req.params.invoiceId && item.landlordId === context.landlord.id
    );
    const tenant = invoice ? context.db.tenants.find((item) => item.id === invoice.tenantId) : undefined;
    const property = invoice ? context.db.properties.find((item) => item.id === invoice.propertyId) : undefined;
    if (!invoice || !tenant || !scopedTenant(context, tenant.id)) {
      res.status(404).json({ message: 'Invoice not found in your workspace.' });
      return;
    }
    sendTenantInvoicePdf(res, invoice, tenant, context.landlord, property);
});

router.get('/payments', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context) return;
  const tenantIds = scopedFinanceTenantIds(context);
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  const from = typeof req.query.from === 'string' ? req.query.from : undefined;
  const to = typeof req.query.to === 'string' ? req.query.to : undefined;
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const payments = context.db.payments
    .filter((payment) => tenantIds.includes(payment.tenantId))
    .filter((payment) => !category || payment.category === category)
    .filter((payment) => !from || payment.createdAt >= from)
    .filter((payment) => !to || payment.createdAt <= to)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({
    payments: payments.slice(offset, offset + limit),
    pagination: { offset, limit, total: payments.length }
  });
});

router.get('/water-bills', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context) return;
  const tenantIds = scopedFinanceTenantIds(context);
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const bills = context.db.waterBills
    .filter((bill) => tenantIds.includes(bill.tenantId))
    .filter((bill) => !status || bill.status === status)
    .sort((a, b) => b.month.localeCompare(a.month) || b.createdAt.localeCompare(a.createdAt));
  res.json({ waterBills: bills });
});

router.get('/water-readings', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context) return;
  const tenantIds = scopedFinanceTenantIds(context);
  const readings = context.db.waterMeterReadings
    .filter((reading) => tenantIds.includes(reading.tenantId))
    .sort((a, b) => b.month.localeCompare(a.month) || b.createdAt.localeCompare(a.createdAt));
  res.json({ waterMeterReadings: readings });
});

router.patch('/water-bills/:billId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const bill = context.db.waterBills.find((item) => item.id === req.params.billId && item.landlordId === context.landlord.id);
  const tenant = bill ? scopedTenant(context, bill.tenantId) : null;
  if (!bill || !tenant) {
    res.status(404).json({ message: 'Water bill not found in your assigned portfolio.' });
    return;
  }
  if (!requirePropertyAccess(context, res, bill.propertyId)) return;
  const parsed = z.object({
    status: z.enum(['pending', 'paid']).optional(),
    amountPaid: z.coerce.number().min(0).optional()
  }).refine((value) => value.status !== undefined || value.amountPaid !== undefined, 'Provide status or amountPaid.').safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const oldPaid = Number(bill.amountPaid || 0);
  const amountPaid = Math.min(bill.amount, parsed.data.amountPaid ?? (parsed.data.status === 'paid' ? bill.amount : oldPaid));
  bill.amountPaid = Number(amountPaid.toFixed(2));
  bill.status = parsed.data.status || (bill.amountPaid >= bill.amount ? 'paid' : 'pending');
  if (bill.status === 'paid') bill.amountPaid = bill.amount;
  tenant.waterBalance = Number(Math.max(0, (tenant.waterBalance || 0) + oldPaid - bill.amountPaid).toFixed(2));
  bill.updatedByRole = context.actor.role;
  bill.updatedByName = context.actor.name;
  recordAudit(context.db, context.actor, 'updated', 'water-bill', bill.id, `${bill.status}; paid ${bill.amountPaid}`);
  writeDb(context.db);
  res.json({ message: 'Water bill updated.', bill });
});

router.post('/garbage-bills', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const parsed = z.object({ tenantId: z.string().min(1), month: z.string().regex(/^\d{4}-\d{2}$/) }).strict().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const tenant = scopedTenant(context, parsed.data.tenantId);
  if (!tenant) {
    res.status(404).json({ message: 'Tenant not found in your assigned portfolio.' });
    return;
  }
  if (!requirePropertyAccess(context, res, tenant.propertyId)) return;
  if (context.db.garbageBills.some((bill) => bill.tenantId === tenant.id && bill.month === parsed.data.month)) {
    res.status(409).json({ message: 'Garbage collection has already been billed for this tenant and month.' });
    return;
  }
  const property = context.db.properties.find((item) => item.id === tenant.propertyId);
  const unit = property?.units.find((item) => item.id === tenant.unitId);
  const amount = Number(property?.garbageFee ?? unit?.garbageFee ?? 0);
  if (amount <= 0) {
    res.status(400).json({ message: 'The landlord has not configured a garbage collection fee for this property.' });
    return;
  }
  const bill: GarbageBill = {
    id: createId('garbage'), landlordId: context.landlord.id, tenantId: tenant.id, propertyId: tenant.propertyId,
    unitId: tenant.unitId, month: parsed.data.month, amount, amountPaid: 0, status: 'pending',
    updatedByRole: context.actor.role, updatedByName: context.actor.name, createdAt: new Date().toISOString()
  };
  tenant.garbageBalance = Number(((tenant.garbageBalance || 0) + amount).toFixed(2));
  appendLedgerCharge(context, tenant.id, 'garbage', amount, `Garbage - ${parsed.data.month}`);
  context.db.garbageBills.push(bill);
  recordAudit(context.db, context.actor, 'created', 'garbage-bill', bill.id, `KES ${amount}`);
  sendWorkspace(res, context, 'Garbage collection fee billed.', 201);
});

router.get('/payments/:paymentId/receipt', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context) return;
  const payment = context.db.payments.find((item) => item.id === req.params.paymentId && item.landlordId === context.landlord.id);
  const tenant = payment ? context.db.tenants.find((item) => item.id === payment.tenantId) : undefined;
  if (!payment || !tenant || !scopedTenant(context, tenant.id)) {
    res.status(404).json({ message: 'Receipt not found.' });
    return;
  }
  if (payment.status && payment.status !== 'completed') {
    res.status(409).json({ message: 'A receipt is available after the payment is completed.' });
    return;
  }
  const property = context.db.properties.find((item) => item.id === tenant.propertyId);
  sendReceiptPdf(res, payment, tenant, context.landlord, property);
});

router.get('/payments/:paymentId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context) return;
  const tenantIds = scopedFinanceTenantIds(context);
  const payment = context.db.payments.find((item) => item.id === req.params.paymentId
    && item.landlordId === context.landlord.id
    && tenantIds.includes(item.tenantId));
  if (!payment) {
    res.status(404).json({ message: 'Payment not found.' });
    return;
  }
  res.json({ payment });
});

router.get('/reports/statement.pdf', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker', 'tenant'])) return;
  const tenantIds = scopedFinanceTenantIds(context);
  sendStatementPdf(
    res,
    context.landlord,
    context.db.tenants.filter((item) => tenantIds.includes(item.id)),
    context.db.payments.filter((item) => tenantIds.includes(item.tenantId)),
    context.db.waterBills.filter((item) => tenantIds.includes(item.tenantId))
  );
});

router.get('/reports/summary.csv', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  const rows = [['Tenant', 'Status', 'Monthly rent', 'Rent balance', 'Water balance', 'Garbage balance']];
  const tenantIds = new Set(scopedFinanceTenantIds(context));
  context.db.tenants.filter((tenant) => tenantIds.has(tenant.id)).forEach((tenant) => {
    rows.push([tenant.fullName, tenant.status || 'active', String(tenant.monthlyRent), String(tenant.balance), String(tenant.waterBalance || 0), String(tenant.garbageBalance || 0)]);
  });
  const csv = rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="nyumbara-summary.csv"');
  res.send(csv);
});

router.get('/reports/payments.csv', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker', 'tenant'])) return;
  const tenantIds = scopedFinanceTenantIds(context);
  const tenants = new Map(context.db.tenants.filter((tenant) => tenantIds.includes(tenant.id)).map((tenant) => [tenant.id, tenant]));
  const rows = [['Payment ID', 'Receipt number', 'Date', 'Tenant', 'Category', 'Amount', 'Method', 'Reference', 'Status']];
  context.db.payments
    .filter((payment) => tenantIds.includes(payment.tenantId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .forEach((payment) => rows.push([
      payment.id, payment.receiptNumber, payment.createdAt, tenants.get(payment.tenantId)?.fullName || '',
      payment.category, String(payment.amount), payment.method, payment.reference, payment.status || 'completed'
    ]));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="nyumbara-payments.csv"');
  res.send(rows.map((row) => row.map(csvValue).join(',')).join('\n'));
});

router.get('/reports/water.csv', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker', 'tenant'])) return;
  const tenantIds = scopedFinanceTenantIds(context);
  const tenants = new Map(context.db.tenants.filter((tenant) => tenantIds.includes(tenant.id)).map((tenant) => [tenant.id, tenant]));
  const rows = [['Bill ID', 'Month', 'Tenant', 'Previous reading', 'Current reading', 'Consumption', 'Rate', 'Amount', 'Amount paid', 'Status']];
  context.db.waterBills
    .filter((bill) => tenantIds.includes(bill.tenantId))
    .sort((a, b) => b.month.localeCompare(a.month))
    .forEach((bill) => rows.push([
      bill.id, bill.month, tenants.get(bill.tenantId)?.fullName || '', String(bill.previousReading ?? ''),
      String(bill.currentReading ?? ''), String(bill.consumption ?? ''), String(bill.rate ?? ''),
      String(bill.amount), String(bill.amountPaid || 0), bill.status
    ]));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="nyumbara-water-bills.csv"');
  res.send(rows.map((row) => row.map(csvValue).join(',')).join('\n'));
});

export default router;
