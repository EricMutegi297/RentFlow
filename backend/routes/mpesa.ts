import { Router } from 'express';
import { readDb, writeDb } from '../models/store';
import { completeMpesaTransaction } from '../services/domain/finance';

const router = Router();

type CallbackItem = { Name?: string; Value?: string | number };

function processCallback(req: any, res: any) {
  const callback = req.body?.Body?.stkCallback as {
    CheckoutRequestID?: string;
    ResultCode?: number;
    ResultDesc?: string;
    CallbackMetadata?: { Item?: CallbackItem[] };
  } | undefined;

  if (!callback?.CheckoutRequestID) {
    res.status(400).json({ ResultCode: 1, ResultDesc: 'Invalid callback payload.' });
    return;
  }

  const db = readDb();
  const transaction = db.mpesaTransactions.find((item) => item.checkoutRequestId === callback.CheckoutRequestID);
  if (!transaction) {
    res.json({ ResultCode: 0, ResultDesc: 'Callback acknowledged.' });
    return;
  }

  transaction.resultDescription = callback.ResultDesc || '';
  if (Number(callback.ResultCode) === 0) {
    const metadata = callback.CallbackMetadata?.Item || [];
    const receipt = String(metadata.find((item) => item.Name === 'MpesaReceiptNumber')?.Value || `MPESA-${Date.now()}`);
    completeMpesaTransaction(db, transaction, receipt);
  } else {
    transaction.status = 'failed';
    transaction.completedAt = new Date().toISOString();
    const subscription = db.subscriptionPayments.find((item) => item.transactionId === transaction.id);
    if (subscription) {
      subscription.status = 'failed';
      const invoice = db.subscriptionInvoices.find((item) => item.id === subscription.invoiceId);
      if (invoice) invoice.status = 'failed';
    }
  }
  writeDb(db);
  res.json({ ResultCode: 0, ResultDesc: 'Callback processed.' });
}

// Daraja calls this endpoint asynchronously. It is intentionally not exposed
// through the authenticated workspace router.
router.post('/callback', processCallback);
router.post('/webhook', processCallback);

export default router;
