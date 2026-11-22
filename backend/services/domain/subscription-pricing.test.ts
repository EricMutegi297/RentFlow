import assert from 'node:assert/strict';
import test from 'node:test';
import { Property } from '../../models/store';
import { calculateSubscriptionPricing } from './subscription-pricing';

function property(id: string, units: number): Pick<Property, 'id' | 'name' | 'units'> {
  return {
    id,
    name: id,
    units: Array.from({ length: units }, (_, index) => ({
      id: `${id}_unit_${index + 1}`,
      name: `Unit ${index + 1}`,
      occupied: false,
      monthlyRent: 0,
      waterRate: 0
    }))
  };
}

test('property pricing applies each unit-count tier at its boundaries', () => {
  const quote = calculateSubscriptionPricing([
    property('free', 4),
    property('basic-min', 5),
    property('basic-max', 20),
    property('standard-min', 21),
    property('standard-max', 50),
    property('premium-min', 51),
    property('premium-max', 100),
    property('enterprise', 101)
  ]);

  assert.deepEqual(quote.properties.map(({ tier, monthlyAmount }) => [tier, monthlyAmount]), [
    ['free', 0],
    ['basic', 1599],
    ['basic', 1599],
    ['standard', 3999],
    ['standard', 3999],
    ['premium', 5999],
    ['premium', 5999],
    ['enterprise', null]
  ]);
  assert.equal(quote.requiresEnterpriseQuote, true);
  assert.equal(quote.total, null);
});

test('multiple properties receive one 10 percent discount on the summed monthly prices', () => {
  const quote = calculateSubscriptionPricing([
    property('basic', 5),
    property('standard', 21)
  ]);

  assert.equal(quote.subtotal, 5598);
  assert.equal(quote.discountPercent, 10);
  assert.equal(quote.discountAmount, 560);
  assert.equal(quote.total, 5038);
});

test('a single property has no multi-property discount and 1-4 units are free', () => {
  const free = calculateSubscriptionPricing([property('small', 4)]);
  const basic = calculateSubscriptionPricing([property('basic', 5)]);

  assert.equal(free.total, 0);
  assert.equal(basic.total, 1599);
  assert.equal(basic.discountPercent, 0);
});

test('enterprise contact details are included when a property exceeds 100 units', () => {
  const quote = calculateSubscriptionPricing([property('enterprise', 101)]);

  assert.deepEqual(quote.enterpriseContact, {
    phone: '+254702980332',
    email: 'erickmuthomi297@gmail.com'
  });
  assert.equal(quote.total, null);
});
