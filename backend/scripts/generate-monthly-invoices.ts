import 'dotenv/config';
import mongoose from 'mongoose';
import { MongoDatabaseRepository } from '../models/mongo-database-repository';
import { createTenantInvoice } from '../services/domain/finance';

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

function dueDateFor(month: string, day: number) {
  const date = new Date(`${month}-01T00:00:00.000Z`);
  date.setUTCDate(Math.min(Math.max(day, 1), 28));
  return date.toISOString().slice(0, 10);
}

async function main() {
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) throw new Error('Set MONGODB_URI or MONGO_URI before generating invoices.');
  const month = process.argv[2] || currentMonth();
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Month must use YYYY-MM format.');
  const dueDay = Number(process.argv[3] || 5);

  await mongoose.connect(mongoUri);
  try {
    const repository = new MongoDatabaseRepository();
    const db = await repository.loadDatabaseShape();
    db.tenantInvoices ||= [];
    const created: string[] = [];
    db.tenants
      .filter((tenant) => tenant.status !== 'vacated' && tenant.leaseStart.slice(0, 7) <= month)
      .forEach((tenant) => {
        const exists = db.tenantInvoices?.some((invoice) =>
          invoice.landlordId === tenant.landlordId &&
          invoice.tenantId === tenant.id &&
          invoice.month === month &&
          invoice.status !== 'void'
        );
        if (exists) return;
        const invoice = createTenantInvoice(db, {
          landlordId: tenant.landlordId,
          tenantId: tenant.id,
          month,
          dueDate: dueDateFor(month, dueDay)
        });
        created.push(invoice.number);
      });
    if (created.length > 0) await repository.saveDatabaseShape(db);
    console.log(`Generated ${created.length} invoice(s) for ${month}.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Monthly invoice generation failed.', error);
  process.exitCode = 1;
});
