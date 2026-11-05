import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/security';
import { MpesaTransaction, createId } from '../models/store';
import { createSubscriptionInvoice } from '../services/domain/finance';
import { getWorkspaceContext, recordAudit, requireRole, sendWorkspace, subscriptionPlans } from '../services/domain/workspace';
import { validationMessage } from '../services/domain/validation';
import { initiateStkPush, normalizeKenyanPhone, platformMpesaConfig } from '../services/integrations/mpesa';

const router = Router({ mergeParams: true });

router.post('/subscribe', async (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const parsed = z.object({
    plan: z.enum(['monthly', 'quarterly', 'yearly']),
    phone: z.string().min(9, 'Enter the M-Pesa phone number.')
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const plan = subscriptionPlans.find((item) => item.id === parsed.data.plan)!;
  let phone: string;
  try {
    phone = normalizeKenyanPhone(parsed.data.phone);
  } catch (error) {
    res.status(400).json({ message: error instanceof Error ? error.message : 'Enter a valid M-Pesa phone number.' });
    return;
  }

  try {
    const platformConfig = platformMpesaConfig();
    if (!platformConfig) {
      res.status(503).json({ message: 'Nyumbara subscription M-Pesa is not configured. Contact the system administrator.' });
      return;
    }
    const provider = await initiateStkPush({
      amount: plan.amount,
      phone,
      accountReference: context.landlord.id,
      description: `Nyumbara ${plan.label}`,
      landlordConfig: platformConfig
    });
    const transaction: MpesaTransaction = {
      id: createId('mpesa'),
      landlordId: context.landlord.id,
      purpose: 'subscription',
      plan: plan.id,
      amount: plan.amount,
      phone,
      initiatedById: context.actor.id,
      initiatedByRole: context.actor.role,
      initiatedByName: context.actor.name,
      merchantRequestId: provider.merchantRequestId,
      checkoutRequestId: provider.checkoutRequestId,
      // A provider initiation is not proof of payment. Activation happens only
      // after the callback/webhook is processed.
      status: 'pending',
      resultDescription: provider.responseDescription,
      createdAt: new Date().toISOString()
    };
    context.db.mpesaTransactions.push(transaction);
    const { payment, invoice } = createSubscriptionInvoice(context.db, {
      landlordId: context.landlord.id,
      plan: plan.id,
      amount: plan.amount,
      phone,
      transactionId: transaction.id
    });
    recordAudit(context.db, context.actor, 'initiated', 'subscription', payment.id, `${plan.label}; invoice ${invoice.id}; KES ${plan.amount}`);
    sendWorkspace(res, context, 'M-Pesa subscription prompt sent. Awaiting payment confirmation.', 201);
  } catch (error) {
    res.status(502).json({ message: error instanceof Error ? error.message : 'Subscription payment failed.' });
  }
});

function getInvoice(req: AuthenticatedRequest, res: any) {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['landlord'])) return;
  const invoice = context.db.subscriptionInvoices.find((item) =>
    item.id === req.params.invoiceId && item.landlordId === context.landlord.id
  );
  if (!invoice) {
    res.status(404).json({ message: 'Subscription invoice not found.' });
    return;
  }
  res.json({ invoice });
}

router.get('/invoices/:invoiceId', getInvoice);
router.get('/subscriptions/invoices/:invoiceId', getInvoice);

export default router;
