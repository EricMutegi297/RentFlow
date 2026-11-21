import { DatabaseShape, Notice, Tenant, createId } from '../../models/store';

export type NotificationRunResult = {
  created: Notice[];
  skipped: number;
};

function dateAtUtc(date: Date, day: number) {
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), day));
  return result;
}

function nextMonthDateAtUtc(date: Date, day: number) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, day));
}

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function daysBetween(from: Date, to: Date) {
  return Math.round((to.getTime() - from.getTime()) / 86400000);
}

function tenantBalance(tenant: Tenant) {
  return Number([
    tenant.balance,
    tenant.depositBalance,
    tenant.agreementFeeBalance,
    tenant.waterBalance,
    tenant.garbageBalance
  ].reduce<number>((sum, amount) => sum + Math.max(0, Number(amount || 0)), 0).toFixed(2));
}

function addNotification(db: DatabaseShape, tenant: Tenant, input: Pick<Notice, 'title' | 'message' | 'notificationType'> & { eventKey: string }) {
  db.notices ||= [];
  if (db.notices.some((notice) => notice.eventKey === input.eventKey)) return null;
  const now = new Date().toISOString();
  const notice: Notice = {
    id: createId('notification'),
    landlordId: tenant.landlordId,
    propertyId: tenant.propertyId,
    title: input.title,
    message: input.message,
    audience: 'tenants',
    targetTenantIds: [tenant.id],
    delivery: [{ tenantId: tenant.id, status: 'delivered', deliveredAt: now }],
    readByTenantIds: [],
    eventKey: input.eventKey,
    notificationType: input.notificationType,
    channels: ['in-app', 'email', 'sms'],
    deliveryStatus: {
      'in-app': 'delivered',
      email: process.env.NOTIFICATION_EMAIL_ENABLED === 'true' ? 'pending' : 'skipped',
      sms: process.env.NOTIFICATION_SMS_ENABLED === 'true' ? 'pending' : 'skipped'
    },
    createdByRole: 'landlord',
    createdByName: 'Nyumbara automated notifications',
    createdAt: now
  };
  db.notices.push(notice);
  return notice;
}

export function generateAutomatedNotifications(db: DatabaseShape, now = new Date()): NotificationRunResult {
  const created: Notice[] = [];
  let skipped = 0;
  const today = dateKey(now);
  db.tenants.filter((tenant) => tenant.status !== 'vacated').forEach((tenant) => {
    const leaseStart = new Date(`${tenant.leaseStart}T00:00:00.000Z`);
    const leaseHasStarted = Number.isFinite(leaseStart.getTime()) && leaseStart <= now;
    const dueDay = Math.min(Math.max(Number(tenant.rentDueDate) || 5, 1), 28);
    let dueDate = dateAtUtc(now, dueDay);
    let dueDays = daysBetween(now, dueDate);
    if (dueDays < -3) {
      dueDate = nextMonthDateAtUtc(now, dueDay);
      dueDays = daysBetween(now, dueDate);
    }
    const balance = tenantBalance(tenant);
    const candidates: Array<Pick<Notice, 'title' | 'message' | 'notificationType'> & { eventKey: string }> = [];
    if (leaseHasStarted && dueDays === 7 && balance > 0) {
      candidates.push({
        eventKey: `rent-due-7:${tenant.id}:${today}`,
        notificationType: 'rent-due',
        title: 'Payment due in 7 days',
        message: `Your payment is due in 7 days. Current outstanding balance: KES ${balance.toLocaleString('en-KE')}.`
      });
    }
    if (leaseHasStarted && dueDays === 0 && balance > 0) {
      candidates.push({
        eventKey: `rent-due-today:${tenant.id}:${today}`,
        notificationType: 'rent-due',
        title: 'Payment is due today',
        message: `Your current outstanding balance of KES ${balance.toLocaleString('en-KE')} is due today.`
      });
    }
    if (leaseHasStarted && dueDays === -3 && balance > 0) {
      candidates.push({
        eventKey: `rent-overdue-3:${tenant.id}:${today}`,
        notificationType: 'rent-overdue',
        title: 'Payment overdue',
        message: `Your Nyumbara account has an outstanding balance of KES ${balance.toLocaleString('en-KE')}.`
      });
    }
    if (tenant.leaseEnd) {
      const leaseDays = daysBetween(now, new Date(`${tenant.leaseEnd}T00:00:00.000Z`));
      if (leaseDays === 30) {
        candidates.push({
          eventKey: `lease-expiry-30:${tenant.id}:${tenant.leaseEnd}`,
          notificationType: 'lease-expiry',
          title: 'Lease expires in 30 days',
          message: `Your lease expires on ${tenant.leaseEnd}. Please contact your landlord to discuss renewal.`
        });
      }
    }
    candidates.forEach((candidate) => {
      const notice = addNotification(db, tenant, candidate);
      if (notice) created.push(notice);
      else skipped += 1;
    });
  });
  return { created, skipped };
}
