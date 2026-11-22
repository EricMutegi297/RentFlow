import { DatabaseShape, PlatformNotification, createId, writeDbAndWait } from '../../models/store';
import { sendPlatformNotificationEmail } from '../integrations/email';

type PlatformNotificationInput =
  | {
    type: 'landlord-signup';
    landlord: { id: string; name: string; email: string; username?: string };
  }
  | {
    type: 'property-created';
    landlord: { id: string; name: string; email: string };
    property: { id: string; name: string; unitCount: number };
  };

type NotificationDependencies = {
  persist: (db: DatabaseShape) => Promise<void>;
  sendEmail: (input: { email: string; notification: PlatformNotification }) => Promise<{ delivered: boolean }>;
  logError: (message: string) => void;
};

const defaultDependencies: NotificationDependencies = {
  persist: writeDbAndWait,
  sendEmail: sendPlatformNotificationEmail,
  logError: (message) => console.error(message)
};

function createPlatformNotification(input: PlatformNotificationInput): PlatformNotification {
  const createdAt = new Date().toISOString();
  if (input.type === 'landlord-signup') {
    const username = input.landlord.username ? ` Username: ${input.landlord.username}.` : '';
    return {
      id: createId('platform-notification'),
      type: input.type,
      title: 'New landlord/manager signup',
      message: `New landlord/manager signup: ${input.landlord.name} (${input.landlord.email}).${username}`,
      landlordId: input.landlord.id,
      landlordName: input.landlord.name,
      landlordEmail: input.landlord.email,
      emailStatus: 'pending',
      createdAt
    };
  }

  return {
    id: createId('platform-notification'),
    type: input.type,
    title: 'New property added',
    message: `New property added: ${input.property.name} (${input.property.unitCount} units) by ${input.landlord.name} (${input.landlord.email}).`,
    landlordId: input.landlord.id,
    landlordName: input.landlord.name,
    landlordEmail: input.landlord.email,
    propertyId: input.property.id,
    propertyName: input.property.name,
    unitCount: input.property.unitCount,
    emailStatus: 'pending',
    createdAt
  };
}

export async function notifyPlatformAdmins(
  db: DatabaseShape,
  input: PlatformNotificationInput,
  overrides: Partial<NotificationDependencies> = {}
) {
  const dependencies = { ...defaultDependencies, ...overrides };
  const notification = createPlatformNotification(input);
  db.platformNotifications ||= [];
  db.platformNotifications.unshift(notification);
  await dependencies.persist(db);

  const recipients = [...new Set(db.superAdmins.map((admin) => admin.email.trim().toLowerCase()).filter(Boolean))];
  if (recipients.length === 0) {
    notification.emailStatus = 'failed';
    dependencies.logError('Platform notification could not be emailed because no super-admin email recipients are configured.');
    await dependencies.persist(db);
    return notification;
  }

  const results = await Promise.all(recipients.map(async (email) => {
    try {
      const delivery = await dependencies.sendEmail({ email, notification });
      return delivery.delivered ? 'sent' : 'skipped';
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Unknown email delivery error.';
      dependencies.logError(`Platform notification email delivery failed for ${email}: ${detail}`);
      return 'failed';
    }
  }));
  const sentCount = results.filter((result) => result === 'sent').length;
  notification.emailStatus = sentCount === recipients.length
    ? 'sent'
    : sentCount > 0
      ? 'partial'
      : results.every((result) => result === 'skipped')
        ? 'skipped'
        : 'failed';
  await dependencies.persist(db);
  return notification;
}
