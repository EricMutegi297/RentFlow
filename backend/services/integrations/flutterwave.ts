type FlutterwaveResponse<T> = {
  status?: string;
  data?: T;
};

export async function createFlutterwaveCheckout(input: {
  secretKey: string;
  txRef: string;
  amount: number;
  email: string;
  name: string;
  phone?: string;
  redirectUrl: string;
  description: string;
}) {
  const response = await fetch('https://api.flutterwave.com/v3/payments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.secretKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      tx_ref: input.txRef,
      amount: input.amount,
      currency: 'KES',
      redirect_url: input.redirectUrl,
      payment_options: 'card',
      customer: {
        email: input.email,
        name: input.name,
        phonenumber: input.phone
      },
      customizations: {
        title: 'Nyumbara rent payment',
        description: input.description
      }
    })
  });
  const payload = await response.json() as FlutterwaveResponse<{ link?: string }>;
  if (!response.ok || payload.status !== 'success' || !payload.data?.link) {
    throw new Error('Flutterwave could not start the card checkout.');
  }
  return payload.data.link;
}

export async function verifyFlutterwaveTransaction(secretKey: string, transactionId: string) {
  const response = await fetch(
    `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(transactionId)}/verify`,
    { headers: { Authorization: `Bearer ${secretKey}` } }
  );
  const payload = await response.json() as FlutterwaveResponse<{
    id?: string | number;
    tx_ref?: string;
    status?: string;
    amount?: number;
    currency?: string;
  }>;
  if (!response.ok || payload.status !== 'success' || !payload.data) {
    throw new Error('Flutterwave could not verify the card transaction.');
  }
  return payload.data;
}
