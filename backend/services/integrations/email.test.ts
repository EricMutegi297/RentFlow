import assert from 'node:assert/strict';
import test from 'node:test';
import { sendCaretakerInvitation } from './email';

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
