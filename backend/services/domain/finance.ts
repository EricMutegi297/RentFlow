import {
  DatabaseShape,
  GarbageBill,
  MpesaTransaction,
  CardPaymentTransaction,
  Payment,
  LedgerEntry,
  SubscriptionPlan,
  SubscriptionInvoice,
  SubscriptionPayment,
  UserRole,
  createId,
  createReceiptNumber
} from '../../models/store';
import { addDays, planDurationDays } from '../../utils/trial';

export type UnsettledRentMonth = { month: string; amount: number };

function parseDateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

export function calculateRentChargeForMonth(
  tenant: DatabaseShape['tenants'][number],
  month: string
) {
  const rent = Number(tenant.monthlyRent);
  const leaseStart = parseDateOnly(tenant.leaseStart);
  const monthParts = /^(\d{4})-(\d{2})$/.exec(month);
  if (!Number.isFinite(rent) || rent <= 0 || !leaseStart || !monthParts) return 0;

  const year = Number(monthParts[1]);
  const monthNumber = Number(monthParts[2]);
  if (monthNumber < 1 || monthNumber > 12) return 0;
  const leaseMonth = tenant.leaseStart.slice(0, 7);
  if (month < leaseMonth) return 0;
  if (month !== leaseMonth) return Number(rent.toFixed(2));

  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const chargeableDays = daysInMonth - leaseStart.getUTCDate() + 1;
  return Number((rent * chargeableDays / daysInMonth).toFixed(2));
}

export function getUnsettledRentMonths(
  tenant: DatabaseShape['tenants'][number],
  payments: Payment[],
  now = new Date()
): UnsettledRentMonth[] {
  const leaseStart = parseDateOnly(tenant.leaseStart);
  if (!leaseStart || leaseStart > now) return [];

  const dueDay = Math.min(28, Math.max(1, Number(tenant.rentDueDate) || 5));
  const start = new Date(Date.UTC(leaseStart.getUTCFullYear(), leaseStart.getUTCMonth(), 1));
  const current = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const vacatedAt = tenant.status === 'vacated' && tenant.vacatedAt
    ? new Date(tenant.vacatedAt)
    : undefined;
  const months: UnsettledRentMonth[] = [];
  let credit = payments
    .filter((payment) => payment.tenantId === tenant.id && payment.category === 'rent' &&
      (payment.status || 'completed') === 'completed' && new Date(payment.createdAt) <= now)
    .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);

  for (const cursor = start; cursor <= current; cursor.setUTCMonth(cursor.getUTCMonth() + 1)) {
    const month = cursor.toISOString().slice(0, 7);
    const dueDate = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), dueDay));
    const firstMonth = month === tenant.leaseStart.slice(0, 7);
    if (!firstMonth && dueDate > now) continue;
    if (vacatedAt && (firstMonth ? leaseStart : dueDate) > vacatedAt) continue;

    const rentDue = calculateRentChargeForMonth(tenant, month);
    if (rentDue <= 0) continue;
    const paid = Math.min(rentDue, credit);
    credit = Number((credit - paid).toFixed(2));
    const outstanding = Number((rentDue - paid).toFixed(2));
    if (outstanding > 0) months.push({ month, amount: outstanding });
  }
  return months;
}

export function reconcileMonthlyRentBalances(db: DatabaseShape, landlordId: string, now = new Date()) {
  let changed = false;
  db.tenants
    .filter((tenant) => tenant.landlordId === landlordId && tenant.status !== 'vacated')
    .forEach((tenant) => {
      const months = getUnsettledRentMonths(tenant, db.payments, now);
      const balance = Number(months.reduce((sum, item) => sum + item.amount, 0).toFixed(2));
      if (Number(tenant.balance || 0) !== balance) {
        tenant.balance = balance;
        changed = true;
      }
    });
  return changed;
}

export function calculateWaterCharge(previousReading: number, currentReading: number, rate: number) {
  if (![previousReading, currentReading, rate].every(Number.isFinite)) {
    throw new Error('Meter readings and rate must be valid numbers.');
  }
  if (previousReading < 0 || currentReading < previousReading || rate <= 0) {
    throw new Error('Current reading must be at least the previous reading and the rate must be positive.');
  }
  const consumption = Number((currentReading - previousReading).toFixed(2));
  return { consumption, amount: Number((consumption * rate).toFixed(2)) };
}

function applyWaterPayment(db: DatabaseShape, tenantId: string, amount: number) {
  let remaining = amount;
  const bills = db.waterBills
    .filter((bill) => bill.tenantId === tenantId && bill.status !== 'paid')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  bills.forEach((bill) => {
    if (remaining <= 0) return;
    const outstanding = Math.max(0, bill.amount - Number(bill.amountPaid || 0));
    const applied = Math.min(outstanding, remaining);
    bill.amountPaid = Number((Number(bill.amountPaid || 0) + applied).toFixed(2));
    remaining = Number((remaining - applied).toFixed(2));
    if (bill.amountPaid >= bill.amount) bill.status = 'paid';
  });
}

function applyGarbagePayment(db: DatabaseShape, tenantId: string, amount: number) {
  let remaining = amount;
  db.garbageBills
    .filter((bill) => bill.tenantId === tenantId && bill.status !== 'paid')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .forEach((bill) => {
      if (remaining <= 0) return;
      const outstanding = Math.max(0, bill.amount - Number(bill.amountPaid || 0));
      const applied = Math.min(outstanding, remaining);
      bill.amountPaid = Number((Number(bill.amountPaid || 0) + applied).toFixed(2));
      remaining = Number((remaining - applied).toFixed(2));
      if (bill.amountPaid >= bill.amount) bill.status = 'paid';
    });
}

export function createCompletedPayment(
  db: DatabaseShape,
  input: {
    landlordId: string;
    tenantId: string;
    amount: number;
    category: 'rent' | 'water' | 'garbage' | 'deposit' | 'agreement';
    method: string;
    reference: string;
    provider: 'manual' | 'mpesa' | 'card';
    updatedByRole: 'landlord' | 'co_owner' | 'caretaker' | 'tenant';
    updatedByName: string;
    phone?: string;
    checkoutRequestId?: string;
    paidByTenantId?: string;
    paidByTenantName?: string;
    receiptNumber?: string;
    invoiceId?: string;
  }
) {
  const tenant = db.tenants.find((item) => item.id === input.tenantId && item.landlordId === input.landlordId);
  if (!tenant) throw new Error('Tenant was not found for this payment.');
  const payment: Payment = {
    id: createId('payment'),
    landlordId: input.landlordId,
    tenantId: input.tenantId,
    invoiceId: input.invoiceId,
    amount: input.amount,
    method: input.method,
    reference: input.reference,
    receiptNumber: input.receiptNumber || createReceiptNumber(),
    category: input.category,
    status: 'completed',
    provider: input.provider,
    phone: input.phone,
    checkoutRequestId: input.checkoutRequestId,
    paidByTenantId: input.paidByTenantId,
    paidByTenantName: input.paidByTenantName,
    updatedByRole: input.updatedByRole,
    updatedByName: input.updatedByName,
    createdAt: new Date().toISOString()
  };
  if (input.category === 'water') {
    tenant.waterBalance = Number(Math.max(0, (tenant.waterBalance || 0) - input.amount).toFixed(2));
    applyWaterPayment(db, tenant.id, input.amount);
  } else if (input.category === 'garbage') {
    tenant.garbageBalance = Number(Math.max(0, (tenant.garbageBalance || 0) - input.amount).toFixed(2));
    applyGarbagePayment(db, tenant.id, input.amount);
  } else if (input.category === 'deposit') {
    tenant.depositBalance = Number(Math.max(0, (tenant.depositBalance || 0) - input.amount).toFixed(2));
  } else if (input.category === 'agreement') {
    tenant.agreementFeeBalance = Number(Math.max(0, (tenant.agreementFeeBalance || 0) - input.amount).toFixed(2));
  } else {
    tenant.balance = Number(Math.max(0, tenant.balance - input.amount).toFixed(2));
  }
  db.payments.push(payment);
  const invoices = db.tenantInvoices || [];
  const invoiceCategoryBalance = (invoiceId: string, category: Payment['category']) => {
    const invoice = invoices.find((item) => item.id === invoiceId);
    if (!invoice) return 0;
    const charged = invoice.lines
      .filter((line) => line.category === category)
      .reduce((sum, line) => sum + line.amount, 0);
    const paid = db.payments
      .filter((item) => item.invoiceId === invoiceId && item.category === category && item.status !== 'failed')
      .reduce((sum, item) => sum + item.amount, 0);
    return Math.max(0, charged - paid);
  };
  const invoice = input.invoiceId
    ? invoices.find((item) => item.id === input.invoiceId && item.tenantId === tenant.id && item.status !== 'void')
    : invoices
      .filter((item) => item.tenantId === tenant.id && item.status !== 'void' && item.status !== 'paid')
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .find((item) => invoiceCategoryBalance(item.id, input.category) > 0);
  if (invoice) {
    payment.invoiceId = invoice.id;
    const categories = new Set(invoice.lines.map((line) => line.category));
    invoice.amountPaid = Number(Array.from(categories).reduce((sum, category) => {
      const categoryTotal = invoice.lines
        .filter((line) => line.category === category)
        .reduce((categorySum, line) => categorySum + line.amount, 0);
      const categoryPaid = db.payments
        .filter((item) => item.invoiceId === invoice.id && item.category === category && item.status !== 'failed')
        .reduce((categorySum, item) => categorySum + item.amount, 0);
      return sum + Math.min(categoryTotal, categoryPaid);
    }, 0).toFixed(2));
    invoice.balanceDue = Number(Math.max(0, invoice.total - invoice.amountPaid).toFixed(2));
    invoice.status = invoice.balanceDue === 0
      ? 'paid'
      : invoice.amountPaid > 0
        ? 'partially-paid'
        : 'issued';
    if (invoice.status === 'paid') invoice.paidAt = payment.createdAt;
  }
  const ledgerEntry: LedgerEntry = {
    id: createId('ledger'),
    landlordId: input.landlordId,
    tenantId: input.tenantId,
    paymentId: payment.id,
    type: 'payment',
    category: input.category,
    description: `${input.category} payment`,
    debit: 0,
    credit: input.amount,
    reference: input.reference,
    occurredAt: payment.createdAt,
    createdAt: payment.createdAt
  };
  db.ledgerEntries ||= [];
  db.ledgerEntries.push(ledgerEntry);
  if (input.category === 'rent') {
    tenant.balance = Number(getUnsettledRentMonths(tenant, db.payments).reduce((sum, item) => sum + item.amount, 0).toFixed(2));
  }
  return payment;
}

export function createTenantInvoice(
  db: DatabaseShape,
  input: {
    landlordId: string;
    tenantId: string;
    month: string;
    dueDate: string;
    updatedByRole?: UserRole;
    updatedByName?: string;
  }
) {
  const tenant = db.tenants.find((item) => item.id === input.tenantId && item.landlordId === input.landlordId);
  if (!tenant) throw new Error('Tenant was not found for this invoice.');
  const moveInMonth = input.month === tenant.leaseStart.slice(0, 7);
  if (!moveInMonth && !db.garbageBills.some((bill) => bill.tenantId === tenant.id && bill.month === input.month)) {
    const property = db.properties.find((item) => item.id === tenant.propertyId && item.landlordId === input.landlordId);
    const unit = property?.units.find((item) => item.id === tenant.unitId);
    const garbageFee = Number(property?.garbageFee ?? unit?.garbageFee ?? 0);
    if (garbageFee > 0) {
      const createdAt = new Date().toISOString();
      const bill: GarbageBill = {
        id: createId('garbage'),
        landlordId: input.landlordId,
        tenantId: tenant.id,
        propertyId: tenant.propertyId,
        unitId: tenant.unitId,
        month: input.month,
        amount: garbageFee,
        amountPaid: 0,
        status: 'pending',
        updatedByRole: input.updatedByRole || 'landlord',
        updatedByName: input.updatedByName || 'Nyumbara automated billing',
        createdAt
      };
      db.garbageBills.push(bill);
      tenant.garbageBalance = Number((Number(tenant.garbageBalance || 0) + garbageFee).toFixed(2));
      db.ledgerEntries ||= [];
      db.ledgerEntries.push({
        id: createId('ledger'),
        landlordId: input.landlordId,
        tenantId: tenant.id,
        type: 'charge',
        category: 'garbage',
        description: `Garbage - ${input.month}`,
        debit: garbageFee,
        credit: 0,
        occurredAt: createdAt,
        createdAt
      });
    }
  }
  const waterAmount = db.waterBills
    .filter((bill) => bill.tenantId === tenant.id && bill.month === input.month)
    .reduce((sum, bill) => sum + Math.max(0, bill.amount - Number(bill.amountPaid || 0)), 0);
  const garbageAmount = db.garbageBills
    .filter((bill) => bill.tenantId === tenant.id && bill.month === input.month)
    .reduce((sum, bill) => sum + Math.max(0, bill.amount - Number(bill.amountPaid || 0)), 0);
  const lines = [
    { category: 'rent' as const, description: `Rent - ${input.month}`, amount: calculateRentChargeForMonth(tenant, input.month) },
    { category: 'water' as const, description: `Water - ${input.month}`, amount: Number(waterAmount.toFixed(2)) },
    { category: 'garbage' as const, description: `Garbage - ${input.month}`, amount: Number(garbageAmount.toFixed(2)) },
    ...(moveInMonth ? [
      { category: 'deposit' as const, description: 'Tenancy deposit', amount: Number(tenant.depositBalance || 0) },
      { category: 'agreement' as const, description: 'Tenancy agreement fee', amount: Number(tenant.agreementFeeBalance || 0) }
    ] : [])
  ].filter((line) => line.amount > 0);
  const total = Number(lines.reduce((sum, line) => sum + line.amount, 0).toFixed(2));
  const invoice = {
    id: createId('invoice'),
    landlordId: input.landlordId,
    tenantId: tenant.id,
    propertyId: tenant.propertyId,
    unitId: tenant.unitId,
    number: `INV-${input.month.replace('-', '')}-${Date.now().toString().slice(-5)}`,
    month: input.month,
    lines,
    total,
    amountPaid: 0,
    balanceDue: total,
    dueDate: input.dueDate,
    status: 'issued' as const,
    createdAt: new Date().toISOString()
  };
  db.tenantInvoices ||= [];
  db.ledgerEntries ||= [];
  const ledgerEntries = db.ledgerEntries;
  db.tenantInvoices.push(invoice);
  lines.filter((line) => line.category === 'rent' || line.category === 'deposit' || line.category === 'agreement').forEach((line) => ledgerEntries.push({
    id: createId('ledger'),
    landlordId: input.landlordId,
    tenantId: tenant.id,
    invoiceId: invoice.id,
    type: 'charge',
    category: line.category,
    description: line.description,
    debit: line.amount,
    credit: 0,
    occurredAt: invoice.createdAt,
    createdAt: invoice.createdAt
  }));
  return invoice;
}

export function activateSubscription(db: DatabaseShape, landlordId: string, plan: Exclude<SubscriptionPlan, 'free-trial'>) {
  const landlord = db.landlords.find((item) => item.id === landlordId);
  if (!landlord) throw new Error('Landlord account not found.');
  const baseDate = landlord.subscriptionEndsAt && new Date(landlord.subscriptionEndsAt) > new Date()
    ? new Date(landlord.subscriptionEndsAt)
    : new Date();
  landlord.plan = plan;
  landlord.subscriptionStatus = 'active';
  landlord.subscriptionEndsAt = addDays(baseDate, planDurationDays(plan)).toISOString();
  return landlord;
}

export function completeMpesaTransaction(db: DatabaseShape, transaction: MpesaTransaction, receiptNumber: string) {
  if (transaction.status === 'completed' || transaction.status === 'failed') return;
  transaction.status = 'completed';
  transaction.receiptNumber = receiptNumber;
  transaction.completedAt = new Date().toISOString();

  if (transaction.purpose === 'subscription' && transaction.plan && transaction.plan !== 'free-trial') {
    activateSubscription(db, transaction.landlordId, transaction.plan);
    const subscription = db.subscriptionPayments.find((item) => item.transactionId === transaction.id);
    if (subscription) {
      subscription.status = 'completed';
      const invoice = db.subscriptionInvoices.find((item) => item.id === subscription.invoiceId);
      if (invoice) {
        invoice.status = 'paid';
        invoice.paidAt = new Date().toISOString();
        invoice.receiptNumber = receiptNumber;
      }
    }
    return;
  }

  if (!transaction.tenantId) throw new Error('Payment transaction has no tenant.');
  const categories = transaction.purpose === 'arrears'
    ? (['rent', 'deposit', 'agreement', 'water', 'garbage'] as const)
    : [transaction.purpose as 'rent' | 'water' | 'garbage' | 'deposit' | 'agreement'];
  let remaining = transaction.amount;
  categories.forEach((category) => {
    if (remaining <= 0) return;
    const tenant = db.tenants.find((item) => item.id === transaction.tenantId);
    if (!tenant) throw new Error('Payment transaction has no valid tenant.');
    const balance = category === 'rent' ? tenant.balance
      : category === 'deposit' ? Number(tenant.depositBalance || 0)
        : category === 'agreement' ? Number(tenant.agreementFeeBalance || 0)
        : category === 'water' ? Number(tenant.waterBalance || 0)
          : Number(tenant.garbageBalance || 0);
    const amount = Math.min(Math.max(0, balance), remaining);
    if (amount <= 0) return;
    createCompletedPayment(db, {
      landlordId: transaction.landlordId,
      tenantId: transaction.tenantId!,
      amount,
      category,
      method: 'M-Pesa',
      reference: receiptNumber,
      receiptNumber,
      provider: 'mpesa',
      phone: transaction.phone,
      checkoutRequestId: transaction.checkoutRequestId,
      paidByTenantId: transaction.paidByTenantId,
      paidByTenantName: transaction.paidByTenantName,
      updatedByRole: transaction.initiatedByRole,
      updatedByName: transaction.initiatedByName
    });
    remaining = Number((remaining - amount).toFixed(2));
  });
}

export function completeCardPaymentTransaction(
  db: DatabaseShape,
  transaction: CardPaymentTransaction,
  providerTransactionId: string
) {
  if (transaction.status !== 'pending') return;
  transaction.status = 'completed';
  transaction.providerTransactionId = providerTransactionId;
  transaction.completedAt = new Date().toISOString();

  if (transaction.purpose === 'arrears') {
    const tenant = db.tenants.find((item) => item.id === transaction.tenantId && item.landlordId === transaction.landlordId);
    if (!tenant) throw new Error('Payment transaction has no valid tenant.');
    let remaining = transaction.amount;
    const categories = ['rent', 'deposit', 'agreement', 'water', 'garbage'] as const;
    for (const category of categories) {
      if (remaining <= 0) break;
      const balance = category === 'rent' ? tenant.balance
        : category === 'deposit' ? Number(tenant.depositBalance || 0)
          : category === 'agreement' ? Number(tenant.agreementFeeBalance || 0)
            : category === 'water' ? Number(tenant.waterBalance || 0)
              : Number(tenant.garbageBalance || 0);
      const amount = Math.min(Math.max(0, balance), remaining);
      if (amount <= 0) continue;
      createCompletedPayment(db, {
        landlordId: transaction.landlordId,
        tenantId: tenant.id,
        amount,
        category,
        method: 'Bank card',
        reference: providerTransactionId,
        provider: 'card',
        paidByTenantId: transaction.paidByTenantId,
        paidByTenantName: transaction.paidByTenantName,
        updatedByRole: transaction.initiatedByRole,
        updatedByName: transaction.initiatedByName
      });
      remaining = Number((remaining - amount).toFixed(2));
    }
    return;
  }

  createCompletedPayment(db, {
    landlordId: transaction.landlordId,
    tenantId: transaction.tenantId,
    amount: transaction.amount,
    category: transaction.purpose,
    method: 'Bank card',
    reference: providerTransactionId,
    provider: 'card',
    paidByTenantId: transaction.paidByTenantId,
    paidByTenantName: transaction.paidByTenantName,
    updatedByRole: transaction.initiatedByRole,
    updatedByName: transaction.initiatedByName
  });
}

export function createSubscriptionInvoice(
  db: DatabaseShape,
  input: {
    landlordId: string;
    plan: Exclude<SubscriptionPlan, 'free-trial'>;
    amount: number;
    phone: string;
    transactionId: string;
  }
) {
  const paymentId = createId('subscription');
  const invoice: SubscriptionInvoice = {
    id: createId('invoice'),
    landlordId: input.landlordId,
    paymentId,
    plan: input.plan,
    amount: input.amount,
    currency: 'KES',
    status: 'issued',
    createdAt: new Date().toISOString()
  };
  const payment: SubscriptionPayment = {
    id: paymentId,
    landlordId: input.landlordId,
    plan: input.plan,
    amount: input.amount,
    phone: input.phone,
    provider: 'mpesa',
    status: 'pending',
    transactionId: input.transactionId,
    invoiceId: invoice.id,
    createdAt: invoice.createdAt
  };
  db.subscriptionInvoices.push(invoice);
  db.subscriptionPayments.push(payment);
  return { invoice, payment };
}
