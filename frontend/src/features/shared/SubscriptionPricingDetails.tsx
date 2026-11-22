import { currency } from '../../services/format'
import type { Workspace } from '../../types'

type Pricing = NonNullable<Workspace['subscriptionPricing']>

export function SubscriptionPricingDetails({ pricing }: { pricing: Pricing }) {
  return (
    <section className="subscription-pricing-details" aria-label="Monthly subscription pricing">
      <h3>Monthly price by property</h3>
      <div className="subscription-property-prices">
        {pricing.properties.map((property) => (
          <div className="subscription-property-price" key={property.propertyId}>
            <span><strong>{property.propertyName}</strong><small>{property.unitCount} units</small></span>
            <span>{property.tierLabel}</span>
            <strong>{property.monthlyAmount === null ? 'Custom quote' : currency.format(property.monthlyAmount)}</strong>
          </div>
        ))}
        {pricing.properties.length === 0 && <p className="muted">Add properties to see your subscription price.</p>}
      </div>
      <div className="subscription-price-summary">
        <div><span>{pricing.requiresEnterpriseQuote ? 'Known subtotal (excludes Enterprise)' : 'Subtotal'}</span><strong>{currency.format(pricing.subtotal)}</strong></div>
        {pricing.discountPercent > 0 && pricing.discountAmount !== null && (
          <div><span>Multi-property discount ({pricing.discountPercent}%)</span><strong>−{currency.format(pricing.discountAmount)}</strong></div>
        )}
        {pricing.discountPercent > 0 && pricing.requiresEnterpriseQuote && (
          <div><span>Multi-property discount</span><strong>{pricing.discountPercent}% off quoted total</strong></div>
        )}
        <div className="subscription-price-total">
          <span>Monthly total</span>
          <strong>{pricing.total === null ? 'Contact us' : currency.format(pricing.total)}</strong>
        </div>
      </div>
      {pricing.requiresEnterpriseQuote ? (
        <div className="subscription-enterprise-contact" role="status">
          <strong>Enterprise pricing requires a custom quote.</strong>
          <span>Contact us to discuss your portfolio and final monthly price.</span>
          <div>
            <a href={`tel:${pricing.enterpriseContact.phone}`}>{pricing.enterpriseContact.phone}</a>
            <a href={`mailto:${pricing.enterpriseContact.email}`}>{pricing.enterpriseContact.email}</a>
          </div>
        </div>
      ) : pricing.total === 0 ? (
        <p className="subscription-free-note" role="status">Your current portfolio is covered by the free tier. No subscription payment is due.</p>
      ) : null}
    </section>
  )
}
