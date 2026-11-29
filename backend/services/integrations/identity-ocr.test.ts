import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectIdentityDocument, looksLikeKenyanIdentityCard } from './identity-ocr';

test('OCR screening recognizes Kenyan identity-card wording and an ID number', () => {
  assert.equal(looksLikeKenyanIdentityCard('REPUBLIC OF KENYA IDENTITY CARD ID NUMBER 12345678'), true);
  assert.equal(looksLikeKenyanIdentityCard('Invoice total KES 12345678'), false);
});

test('PDF identity uploads are marked for manual review instead of being called verified', async () => {
  assert.deepEqual(await inspectIdentityDocument(Buffer.from('not processed'), 'application/pdf'), {
    status: 'not_scanned'
  });
});

test('unreadable identity images return a reviewable OCR error', async () => {
  await assert.rejects(inspectIdentityDocument(Buffer.from('not an image'), 'image/png'));
});
