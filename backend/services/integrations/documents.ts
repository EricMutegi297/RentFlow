import PDFDocument from 'pdfkit';
import { Response } from 'express';
import { Landlord, Payment, Property, Tenant, TenantInvoice, WaterBill } from '../../models/store';

const money = new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES' });

function startDocument(res: Response, filename: string, title: string) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  const document = new PDFDocument({ margin: 48, size: 'A4' });
  document.pipe(res);
  document.fontSize(22).fillColor('#172033').text('RentFlow');
  document.moveDown(0.25).fontSize(15).fillColor('#13795b').text(title);
  document.moveDown().strokeColor('#d7dde5').moveTo(48, document.y).lineTo(547, document.y).stroke();
  document.moveDown();
  return document;
}

function row(document: PDFKit.PDFDocument, label: string, value: string) {
  const y = document.y;
  document.fontSize(10).fillColor('#667085').text(label, 48, y, { width: 150 });
  document.fontSize(11).fillColor('#172033').text(value, 205, y, { width: 340 });
  document.moveDown(0.8);
}

export function sendReceiptPdf(
  res: Response,
  payment: Payment,
  tenant: Tenant,
  landlord: Landlord,
  property?: Property
) {
  const document = startDocument(res, `${payment.receiptNumber}.pdf`, 'Official payment receipt');
  row(document, 'Receipt number', payment.receiptNumber);
  row(document, 'Date', new Date(payment.createdAt).toLocaleString('en-KE'));
  row(document, 'Received from', tenant.fullName);
  row(document, 'Property', property?.name || 'Property');
  const billingMonth = new Intl.DateTimeFormat('en-US', { month: 'long' }).format(new Date(payment.createdAt));
  const paymentLabel = payment.category === 'water'
    ? `${billingMonth} Water`
    : payment.category === 'garbage'
      ? `${billingMonth} Garbage collection`
      : payment.category === 'deposit'
        ? `${billingMonth} Deposit`
        : `${billingMonth} Rent`;
  row(document, 'Payment type', paymentLabel);
  row(document, 'Amount', money.format(payment.amount));
  row(document, 'Method', payment.method);
  row(document, 'Reference', payment.reference);
  row(document, 'Status', payment.status || 'completed');
  document.moveDown().fontSize(10).fillColor('#667085').text(`Issued by ${landlord.name} through RentFlow.`);
  document.end();
}

export function sendStatementPdf(
  res: Response,
  landlord: Landlord,
  tenants: Tenant[],
  payments: Payment[],
  waterBills: WaterBill[]
) {
  const document = startDocument(res, `rentflow-statement-${new Date().toISOString().slice(0, 10)}.pdf`, 'Portfolio statement');
  row(document, 'Landlord', landlord.name);
  row(document, 'Generated', new Date().toLocaleString('en-KE'));
  row(document, 'Active tenants', String(tenants.filter((tenant) => tenant.status !== 'vacated').length));
  row(document, 'Collections', money.format(payments.filter((payment) => (payment.status || 'completed') === 'completed').reduce((sum, payment) => sum + payment.amount, 0)));
  row(document, 'Rent outstanding', money.format(tenants.reduce((sum, tenant) => sum + Math.max(tenant.balance, 0), 0)));
  row(document, 'Water outstanding', money.format(tenants.reduce((sum, tenant) => sum + Math.max(tenant.waterBalance || 0, 0), 0)));
  row(document, 'Garbage outstanding', money.format(tenants.reduce((sum, tenant) => sum + Math.max(tenant.garbageBalance || 0, 0), 0)));

  document.moveDown().fontSize(13).fillColor('#172033').text('Recent payments');
  document.moveDown(0.5);
  payments.slice(0, 25).forEach((payment) => {
    const tenant = tenants.find((item) => item.id === payment.tenantId);
    document.fontSize(9).fillColor('#172033').text(
      `${new Date(payment.createdAt).toLocaleDateString('en-KE')}  ${tenant?.fullName || 'Tenant'}  ${payment.category.toUpperCase()}  ${money.format(payment.amount)}  ${payment.receiptNumber}`
    );
    document.moveDown(0.35);
  });

  if (waterBills.length > 0) {
    document.moveDown().fontSize(10).fillColor('#667085').text(`${waterBills.length} water bills are included in this reporting period.`);
  }

  document.end();
}

export function sendTenantInvoicePdf(
  res: Response,
  invoice: TenantInvoice,
  tenant: Tenant,
  landlord: Landlord,
  property?: Property
) {
  const document = startDocument(res, `${invoice.number}.pdf`, 'Tenant invoice');
  row(document, 'Invoice number', invoice.number);
  row(document, 'Billing month', invoice.month);
  row(document, 'Due date', new Date(invoice.dueDate).toLocaleDateString('en-KE'));
  row(document, 'Tenant', tenant.fullName);
  row(document, 'Property', property?.name || 'Property');
  document.moveDown().fontSize(12).fillColor('#172033').text('Charges');
  document.moveDown(0.5);
  invoice.lines.forEach((line) => row(document, line.description, money.format(line.amount)));
  document.moveDown().strokeColor('#d7dde5').moveTo(48, document.y).lineTo(547, document.y).stroke();
  document.moveDown().fontSize(13).fillColor('#172033').text(`Total: ${money.format(invoice.total)}`);
  document.moveDown().fontSize(10).fillColor('#667085').text(`Issued by ${landlord.name} through RentFlow.`);
  document.end();
}
