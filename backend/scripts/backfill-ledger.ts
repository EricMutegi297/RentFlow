import 'dotenv/config';
import mongoose from 'mongoose';
import { MongoDatabaseRepository } from '../models/mongo-database-repository';
import { createId, type LedgerCategory } from '../models/store';

async function main() {
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) throw new Error('Set MONGODB_URI or MONGO_URI before backfilling the ledger.');

  await mongoose.connect(mongoUri);
  try {
    const repository = new MongoDatabaseRepository();
    const db = await repository.loadDatabaseShape();
    db.ledgerEntries ||= [];
    let created = 0;
    for (const payment of db.payments) {
      if (db.ledgerEntries.some((entry) => entry.paymentId === payment.id)) continue;
      db.ledgerEntries.push({
        id: createId('ledger'),
        landlordId: payment.landlordId,
        tenantId: payment.tenantId,
        paymentId: payment.id,
        invoiceId: payment.invoiceId,
        type: 'payment',
        category: payment.category,
        description: `${payment.category} payment`,
        debit: 0,
        credit: payment.amount,
        reference: payment.reference,
        occurredAt: payment.createdAt,
        createdAt: payment.createdAt
      });
      created += 1;
    }
    for (const tenant of db.tenants) {
      const tenantEntries = db.ledgerEntries.filter((entry) => entry.tenantId === tenant.id);
      const openingBalances: Array<[LedgerCategory, number, string]> = [
        ['rent', Math.max(0, tenant.balance || 0), 'Opening rent balance'],
        ['water', Math.max(0, tenant.waterBalance || 0), 'Opening water balance'],
        ['garbage', Math.max(0, tenant.garbageBalance || 0), 'Opening garbage balance'],
        ['deposit', Math.max(0, tenant.depositBalance || 0), 'Opening deposit balance']
      ];
      openingBalances.forEach(([category, amount, description]) => {
        if (amount <= 0 || tenantEntries.some((entry) => entry.description === description)) return;
        const timestamp = tenant.createdAt || new Date().toISOString();
        db.ledgerEntries?.push({
          id: createId('ledger'),
          landlordId: tenant.landlordId,
          tenantId: tenant.id,
          type: 'adjustment',
          category,
          description,
          debit: amount,
          credit: 0,
          occurredAt: timestamp,
          createdAt: timestamp
        });
        created += 1;
      });
    }
    if (created > 0) await repository.saveDatabaseShape(db);
    console.log(`Created ${created} ledger opening/payment entr${created === 1 ? 'y' : 'ies'}.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Ledger backfill failed.', error);
  process.exitCode = 1;
});
