import { Property } from '../../models/store';

export type PropertySubscriptionTier = 'free' | 'basic' | 'standard' | 'premium' | 'enterprise';

export type PropertySubscriptionPrice = {
  propertyId: string;
  propertyName: string;
  unitCount: number;
  tier: PropertySubscriptionTier;
  tierLabel: string;
  monthlyAmount: number | null;
};

export type SubscriptionPricing = {
  properties: PropertySubscriptionPrice[];
  subtotal: number;
  discountPercent: 0 | 10;
  discountAmount: number | null;
  total: number | null;
  requiresEnterpriseQuote: boolean;
  enterpriseContact: { phone: string; email: string };
};

export const enterpriseContact = {
  phone: '+254702980332',
  email: 'erickmuthomi297@gmail.com'
} as const;

function priceProperty(property: Pick<Property, 'id' | 'name' | 'units'>): PropertySubscriptionPrice {
  const unitCount = property.units.length;
  if (unitCount <= 4) {
    return { propertyId: property.id, propertyName: property.name, unitCount, tier: 'free', tierLabel: 'Free', monthlyAmount: 0 };
  }
  if (unitCount <= 20) {
    return { propertyId: property.id, propertyName: property.name, unitCount, tier: 'basic', tierLabel: 'Basic', monthlyAmount: 1599 };
  }
  if (unitCount <= 50) {
    return { propertyId: property.id, propertyName: property.name, unitCount, tier: 'standard', tierLabel: 'Standard', monthlyAmount: 3999 };
  }
  if (unitCount <= 100) {
    return { propertyId: property.id, propertyName: property.name, unitCount, tier: 'premium', tierLabel: 'Premium', monthlyAmount: 5999 };
  }
  return { propertyId: property.id, propertyName: property.name, unitCount, tier: 'enterprise', tierLabel: 'Enterprise', monthlyAmount: null };
}

export function calculateSubscriptionPricing(
  properties: Array<Pick<Property, 'id' | 'name' | 'units'>>
): SubscriptionPricing {
  const pricedProperties = properties.map(priceProperty);
  const requiresEnterpriseQuote = pricedProperties.some((property) => property.tier === 'enterprise');
  const subtotal = pricedProperties.reduce((sum, property) => sum + (property.monthlyAmount || 0), 0);
  const discountPercent: 0 | 10 = pricedProperties.length > 1 ? 10 : 0;
  const total = requiresEnterpriseQuote
    ? null
    : Math.round(subtotal * (1 - discountPercent / 100));

  return {
    properties: pricedProperties,
    subtotal,
    discountPercent,
    discountAmount: total === null ? null : subtotal - total,
    total,
    requiresEnterpriseQuote,
    enterpriseContact
  };
}

export function subscriptionPlansFor(pricing: SubscriptionPricing) {
  return [{
    id: 'monthly' as const,
    label: 'Monthly',
    amount: pricing.total ?? 0,
    durationDays: 30
  }];
}
