import 'dotenv/config';
import mongoose from 'mongoose';
import { MongoDatabaseRepository } from '../models/mongo-database-repository';
import { generateAutomatedNotifications } from '../services/integrations/notification-engine';

async function main() {
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) throw new Error('Set MONGODB_URI or MONGO_URI before running notifications.');
  await mongoose.connect(mongoUri);
  try {
    const repository = new MongoDatabaseRepository();
    const db = await repository.loadDatabaseShape();
    const result = generateAutomatedNotifications(db);
    if (result.created.length > 0) await repository.saveDatabaseShape(db);
    console.log(`Notification engine created ${result.created.length} notification(s); skipped ${result.skipped}.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Notification engine failed.', error);
  process.exitCode = 1;
});
