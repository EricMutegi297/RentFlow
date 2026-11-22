import assert from 'node:assert/strict';
import test from 'node:test';
import { platformNotificationEmailContent, sendCaretakerInvitation, sendPasswordReset } from './email';

test('caretaker invitation links use the first configured frontend origin', async (context) => {
  const envKeys = ['FRONTEND_URL', 'NODE_ENV', 'GMAIL_USER', 'GMAIL_APP_PASSWORD', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD'] as const;
  const originalValues = new Map(envKeys.map((key) => [key, process.env[key]]));
  context.after(() => {
    for (const key of envKeys) {
      const originalValue = originalValues.get(key);
      if (originalValue === undefined) delete process.env[key];
      else process.env[key] = originalValue;
    }
  });

  process.env.FRONTEND_URL = 'https://www.nyumbara.com,https://nyumbara.com,https://rent-flow-opal-two.vercel.app';
  process.env.NODE_ENV = 'test';
  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASSWORD;

  const result = await sendCaretakerInvitation({
    email: 'caretaker@example.com',
    name: 'Test Caretaker',
    token: 'invitation-token'
  });

  assert.equal(result.url, 'https://www.nyumbara.com/?caretakerInvite=invitation-token&inviteType=caretaker');
});

test('password reset does not expose a local reset link in production when email is unconfigured', async (context) => {
  const envKeys = ['FRONTEND_URL', 'NODE_ENV', 'GMAIL_USER', 'GMAIL_APP_PASSWORD', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD'] as const;
  const originalValues = new Map(envKeys.map((key) => [key, process.env[key]]));
  context.after(() => {
    for (const key of envKeys) {
      const originalValue = originalValues.get(key);
      if (originalValue === undefined) delete process.env[key];
      else process.env[key] = originalValue;
    }
  });

  process.env.NODE_ENV = 'production';
  process.env.FRONTEND_URL = 'https://www.nyumbara.com';
  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASSWORD;

  await assert.rejects(
    sendPasswordReset({ email: 'user@example.com', name: 'Test User', token: 'reset-token' }),
    /not configured/
  );
});

test('password reset returns a development link when local email is unconfigured', async (context) => {
  const envKeys = ['FRONTEND_URL', 'NODE_ENV', 'GMAIL_USER', 'GMAIL_APP_PASSWORD', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD'] as const;
  const originalValues = new Map(envKeys.map((key) => [key, process.env[key]]));
  context.after(() => {
    for (const key of envKeys) {
      const originalValue = originalValues.get(key);
      if (originalValue === undefined) delete process.env[key];
      else process.env[key] = originalValue;
    }
  });

  process.env.NODE_ENV = 'development';
  process.env.FRONTEND_URL = 'http://localhost:5173';
  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASSWORD;

  const result = await sendPasswordReset({ email: 'user@example.com', name: 'Test User', token: 'reset-token' });

  assert.equal(result.delivered, false);
  assert.equal(result.url, 'http://localhost:5173/?passwordReset=reset-token');
});

test('platform notification email includes property name and unit count as text and escaped HTML', () => {
  const content = platformNotificationEmailContent({
    id: 'notification-1',
    type: 'property-created',
    title: 'New property added',
    message: 'New property added: <Kilimani Court> (64 units) by Manager (manager@example.test).',
    landlordId: 'landlord-1',
    landlordName: 'Manager',
    landlordEmail: 'manager@example.test',
    propertyId: 'property-1',
    propertyName: '<Kilimani Court>',
    unitCount: 64,
    emailStatus: 'pending',
    createdAt: '2026-01-01T00:00:00.000Z'
  });

  assert.match(content.subject, /New property added/);
  assert.match(content.text, /Kilimani Court.*64 units/);
  assert.match(content.html, /&lt;Kilimani Court&gt;.*64 units/);
  assert.doesNotMatch(content.html, /<Kilimani Court>/);
});
