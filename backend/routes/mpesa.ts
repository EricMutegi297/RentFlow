import { Router } from 'express';
import { paymentService } from '../services/domain/payment-service';

const router = Router();

type CallbackItem = { Name?: string; Value?: string | number };

async function processCallback(req: any, res: any) {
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

  const metadata = callback.CallbackMetadata?.Item || [];
  const succeeded = Number(callback.ResultCode) === 0;
  const receipt = String(metadata.find((item) => item.Name === 'MpesaReceiptNumber')?.Value || `MPESA-${Date.now()}`);
  const result = await paymentService.completeMpesaTransaction(
    callback.CheckoutRequestID,
    receipt,
    callback.ResultDesc || '',
    succeeded
  );
  if (!result.value.transaction) {
    res.json({ ResultCode: 0, ResultDesc: 'Callback acknowledged.' });
    return;
  }
  res.json({ ResultCode: 0, ResultDesc: 'Callback processed.' });
}

// Daraja calls this endpoint asynchronously. It is intentionally not exposed
// through the authenticated workspace router.
router.post('/callback', processCallback);
router.post('/webhook', processCallback);

export default router;
