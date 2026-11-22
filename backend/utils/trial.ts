import { AccessStatus, Landlord, SubscriptionPlan } from '../models/store';

export interface AccessMeta {
  status: AccessStatus;
  locked: boolean;
  daysLeft: number;
  prompt: string;
}

const DAY_IN_MS = 1000 * 60 * 60 * 24;
export const FREE_TRIAL_DAYS = 60;

export function addDays(baseDate: Date, days: number) {
  const next = new Date(baseDate);
  next.setDate(next.getDate() + days);
  return next;
}

export function planDurationDays(plan: SubscriptionPlan) {
  switch (plan) {
    case 'monthly':
      return 30;
    case 'quarterly':
      return 90;
    case 'yearly':
      return 365;
    default:
      return 30;
  }
}

export function getAccessMeta(landlord: Landlord, freeTierEligible = false): AccessMeta {
  const now = new Date();

  if (landlord.subscriptionEndsAt) {
    const subscriptionEndsAt = new Date(landlord.subscriptionEndsAt);

    if (subscriptionEndsAt > now) {
      const diff = Math.max(0, Math.ceil((subscriptionEndsAt.getTime() - now.getTime()) / DAY_IN_MS));
      return {
        status: 'active',
        locked: false,
        daysLeft: diff,
        prompt: `Subscription active for ${diff} more day(s).`
      };
    }
  }

  if (freeTierEligible) {
    return {
      status: 'active',
      locked: false,
      daysLeft: 0,
      prompt: 'Your portfolio is covered by the free tier.'
    };
  }

  const trialEndsAt = new Date(landlord.trialEndsAt);
  const diff = Math.max(0, Math.ceil((trialEndsAt.getTime() - now.getTime()) / DAY_IN_MS));

  if (trialEndsAt > now) {
    return {
      status: 'trial',
      locked: false,
      daysLeft: diff,
      prompt: `Free trial ends in ${diff} day(s).`
    };
  }

  return {
    status: 'expired',
    locked: true,
    daysLeft: 0,
    prompt: 'Trial expired. Subscribe to restore full access.'
  };
}
