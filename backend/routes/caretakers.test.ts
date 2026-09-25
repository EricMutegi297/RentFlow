import assert from 'node:assert/strict';
import test from 'node:test';
import { Caretaker, Property } from '../models/store';
import { createCaretakerSchema, transferCaretakerSchema, transferPropertyAssignment } from './caretakers';

test('caretaker creation accepts blank legacy optional fields', () => {
  const result = createCaretakerSchema.safeParse({
    firstName: 'Reagan',
    lastName: 'Ouma',
    username: 'reagan',
    phone: '0798986565',
    email: 'ericksabarea@gmail.com',
    propertyId: '',
    fullName: '',
    password: ''
  });

  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.data.propertyId, undefined);
  assert.equal(result.data.fullName, undefined);
});

test('caretaker creation reports a useful required-name error', () => {
  const result = createCaretakerSchema.safeParse({
    firstName: '',
    lastName: 'Ouma',
    username: 'reagan',
    phone: '0798986565',
    email: 'ericksabarea@gmail.com'
  });

  assert.equal(result.success, false);
  if (result.success) return;
  assert.equal(result.error.issues[0]?.message, 'First name is required.');
});

function caretaker(id: string, propertyIds: string[]): Caretaker {
  return {
    id,
    landlordId: 'landlord_1',
    fullName: id,
    phone: '0700000000',
    email: `${id}@example.com`,
    role: 'caretaker',
    createdAt: '2026-01-01T00:00:00.000Z',
    propertyId: propertyIds[0],
    propertyIds
  };
}

function property(id: string, caretakerId?: string): Property {
  return {
    id,
    landlordId: 'landlord_1',
    name: id,
    location: 'Nairobi',
    caretakerId,
    createdAt: '2026-01-01T00:00:00.000Z',
    units: []
  };
}

test('caretaker transfer moves an assignment to an unassigned property', () => {
  const current = caretaker('caretaker_a', ['property_a', 'property_extra']);
  const source = property('property_a', current.id);
  const target = property('property_b');

  transferPropertyAssignment(current, source, target);

  assert.deepEqual(current.propertyIds, ['property_extra', 'property_b']);
  assert.equal(source.caretakerId, undefined);
  assert.equal(target.caretakerId, current.id);
});

test('caretaker transfer swaps two assigned properties atomically', () => {
  const first = caretaker('caretaker_a', ['property_a', 'property_extra']);
  const second = caretaker('caretaker_b', ['property_b']);
  const source = property('property_a', first.id);
  const target = property('property_b', second.id);

  transferPropertyAssignment(first, source, target, second);

  assert.deepEqual(first.propertyIds, ['property_extra', 'property_b']);
  assert.deepEqual(second.propertyIds, ['property_a']);
  assert.equal(source.caretakerId, second.id);
  assert.equal(target.caretakerId, first.id);
});

test('caretaker transfer requires different source and target properties', () => {
  const result = transferCaretakerSchema.safeParse({ sourcePropertyId: 'property_a', targetPropertyId: 'property_a' });

  assert.equal(result.success, false);
  if (result.success) return;
  assert.equal(result.error.issues[0]?.message, 'Choose a different destination property.');
});
