import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccessToken, decodeAccessToken, hashLoginOtp, hashPassword, verifyPassword } from './security';

test('passwords are hashed and verified without retaining plaintext', async () => {
  const hash = await hashPassword('professional-password');
  assert.notEqual(hash, 'professional-password');
  assert.equal(await verifyPassword('professional-password', hash), true);
  assert.equal(await verifyPassword('wrong-password', hash), false);
  assert.equal(await verifyPassword('professional-password', 'professional-password'), false);
});

test('signed access tokens preserve trusted identity claims', () => {
  const claims = { sub: 'landlord_1', role: 'landlord' as const, landlordId: 'landlord_1' };
  const token = createAccessToken(claims);
  assert.deepEqual(decodeAccessToken(token), claims);
});

test('tampered access tokens are rejected', () => {
  const token = createAccessToken({ sub: 'tenant_1', role: 'tenant', landlordId: 'landlord_1' });
  assert.throws(() => decodeAccessToken(`${token.slice(0, -2)}xx`));
});

test('tokens with unsupported roles are rejected', () => {
  const token = createAccessToken({ sub: 'tenant_1', role: 'tenant', landlordId: 'landlord_1' });
  const [header, payload, signature] = token.split('.');
  const forgedPayload = Buffer.from(JSON.stringify({
    ...JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
    role: 'admin'
  })).toString('base64url');
  assert.throws(() => decodeAccessToken(`${header}.${forgedPayload}.${signature}`));
});

test('co-owner sessions preserve their supported role claim', () => {
  const token = createAccessToken({ sub: 'co-owner-1', role: 'co_owner', landlordId: 'landlord-1' });
  assert.deepEqual(decodeAccessToken(token), { sub: 'co-owner-1', role: 'co_owner', landlordId: 'landlord-1' });
});

test('email OTP hashes are bound to both the challenge and code', () => {
  const expected = hashLoginOtp('challenge-one', '123456');
  assert.equal(hashLoginOtp('challenge-one', '123456'), expected);
  assert.notEqual(hashLoginOtp('challenge-two', '123456'), expected);
  assert.notEqual(hashLoginOtp('challenge-one', '654321'), expected);
});
