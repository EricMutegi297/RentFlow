import PDFDocument from 'pdfkit';
import { Response } from 'express';
import { Landlord, Payment, Property, Tenant, TenantInvoice, WaterBill } from '../../models/store';

const money = new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES' });

function startDocument(res: Response, filename: string, title: string) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  const document = new PDFDocument({ margin: 48, size: 'A4' });
  document.pipe(res);
  document.fontSize(22).fillColor('#172033').text('Nyumbara');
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
  const unit = property?.units.find((item) => item.id === tenant.unitId);
  if (unit) row(document, 'Unit', unit.name);
  const billingMonth = new Intl.DateTimeFormat('en-US', { month: 'long' }).format(new Date(payment.createdAt));
  const paymentLabel = payment.category === 'water'
    ? `${billingMonth} Water`
    : payment.category === 'garbage'
      ? `${billingMonth} Garbage collection`
      : payment.category === 'deposit'
        ? `${billingMonth} Deposit`
        : payment.category === 'agreement'
          ? 'Tenancy agreement fee'
          : `${billingMonth} Rent`;
  row(document, 'Payment type', paymentLabel);
  row(document, 'Method', payment.method);
  row(document, 'Transaction reference', payment.reference || 'Not provided');
  row(document, 'Payment status', (payment.status || 'completed').toUpperCase());
  const amountY = document.y + 4;
  document.roundedRect(48, amountY, 499, 66, 6).fill('#f0fdf7');
  document.fontSize(10).fillColor('#475467').text('AMOUNT RECEIVED', 64, amountY + 13);
  document.fontSize(19).fillColor('#067647').text(money.format(payment.amount), 64, amountY + 30);
  document.y = amountY + 78;
  document.moveDown().fontSize(9).fillColor('#667085').text(`This receipt confirms payment received by ${landlord.name}. Keep it for your records.`);
  document.end();
}

export function sendStatementPdf(
  res: Response,
  landlord: Landlord,
  tenants: Tenant[],
  payments: Payment[],
  waterBills: WaterBill[]
) {
  const document = startDocument(res, `nyumbara-statement-${new Date().toISOString().slice(0, 10)}.pdf`, 'Portfolio statement');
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
  row(document, 'Issue date', new Date(invoice.createdAt).toLocaleDateString('en-KE'));
  row(document, 'Billing month', invoice.month);
  row(document, 'Due date', new Date(invoice.dueDate).toLocaleDateString('en-KE'));
  row(document, 'Billed to', tenant.fullName);
  row(document, 'Property', property?.name || 'Property');
  const unit = property?.units.find((item) => item.id === invoice.unitId);
  if (unit) row(document, 'Unit', unit.name);
  row(document, 'Invoice status', invoice.status.replace('-', ' ').toUpperCase());

  document.moveDown().fontSize(12).fillColor('#172033').text('CHARGES');
  document.moveDown(0.5);
  const tableTop = document.y;
  document.rect(48, tableTop, 499, 24).fill('#f2f4f7');
  document.fontSize(9).fillColor('#475467').text('DESCRIPTION', 60, tableTop + 7);
  document.text('AMOUNT (KES)', 420, tableTop + 7, { width: 115, align: 'right' });
  document.y = tableTop + 31;
  invoice.lines.forEach((line, index) => {
    const y = document.y;
    if (index > 0) document.strokeColor('#eaecf0').moveTo(48, y - 5).lineTo(547, y - 5).stroke();
    document.fontSize(10).fillColor('#344054').text(line.description, 60, y, { width: 330 });
    document.fontSize(10).fillColor('#172033').text(money.format(line.amount), 410, y, { width: 125, align: 'right' });
    document.y = y + 25;
  });
  document.moveDown(0.4).strokeColor('#d7dde5').moveTo(48, document.y).lineTo(547, document.y).stroke();
  document.moveDown(0.6);
  const paid = Math.max(0, Number(invoice.amountPaid || 0));
  const balance = Math.max(0, Number(invoice.balanceDue ?? invoice.total - paid));
  row(document, 'Invoice total', money.format(invoice.total));
  row(document, 'Payments received', money.format(paid));
  const balanceY = document.y;
  document.roundedRect(48, balanceY, 499, 48, 6).fill(balance > 0 ? '#fffaeb' : '#f0fdf7');
  document.fontSize(10).fillColor('#475467').text('BALANCE DUE', 64, balanceY + 8);
  document.fontSize(15).fillColor(balance > 0 ? '#b54708' : '#067647').text(money.format(balance), 64, balanceY + 22);
  document.y = balanceY + 61;
  document.moveDown().fontSize(9).fillColor('#667085').text(`Issued by ${landlord.name} through Nyumbara. Please quote invoice ${invoice.number} when making payment.`);
  document.end();
}
