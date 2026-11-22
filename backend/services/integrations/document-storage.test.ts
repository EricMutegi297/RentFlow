import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  createDocumentStorage,
  createDocumentDownloadSignature,
  readDocumentStorageConfig,
  verifyDocumentDownloadSignature
} from './document-storage';

test('local document storage defaults safely outside production', () => {
  const config = readDocumentStorageConfig({ NODE_ENV: 'development' });
  assert.equal(config.provider, 'local');
  assert.ok(config.signingSecret.length >= 32);
});

test('production document storage rejects local storage and incomplete Cloudinary credentials', () => {
  assert.throws(
    () => readDocumentStorageConfig({ NODE_ENV: 'production', DOCUMENT_STORAGE_PROVIDER: 'local', DOCUMENT_DOWNLOAD_SIGNING_SECRET: 's'.repeat(32) }),
    /must be "cloudinary"/
  );
  assert.throws(
    () => readDocumentStorageConfig({ NODE_ENV: 'production', DOCUMENT_STORAGE_PROVIDER: 'cloudinary', DOCUMENT_DOWNLOAD_SIGNING_SECRET: 's'.repeat(32) }),
    /CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET/
  );
});

test('Cloudinary config is accepted only with all credentials and a strong signing secret', () => {
  const config = readDocumentStorageConfig({
    NODE_ENV: 'production',
    DOCUMENT_STORAGE_PROVIDER: 'cloudinary',
    DOCUMENT_DOWNLOAD_SIGNING_SECRET: 's'.repeat(32),
    CLOUDINARY_CLOUD_NAME: 'rentflow-prod',
    CLOUDINARY_API_KEY: '123456789',
    CLOUDINARY_API_SECRET: 'cloudinary-secret'
  });
  assert.equal(config.provider, 'cloudinary');
  assert.equal(config.cloudName, 'rentflow-prod');
});

test('document download signatures bind landlord, document and expiration', () => {
  const secret = 'unit-test-secret-that-is-long-enough';
  const expiresAt = Math.floor(Date.now() / 1000) + 60;
  const signature = createDocumentDownloadSignature('landlord-a', 'doc_a123', expiresAt, secret);
  assert.equal(verifyDocumentDownloadSignature('landlord-a', 'doc_a123', expiresAt, signature, secret), true);
  assert.equal(verifyDocumentDownloadSignature('landlord-b', 'doc_a123', expiresAt, signature, secret), false);
  assert.equal(verifyDocumentDownloadSignature('landlord-a', 'doc_b123', expiresAt, signature, secret), false);
  assert.equal(verifyDocumentDownloadSignature('landlord-a', 'doc_a123', expiresAt - 120, signature, secret), false);
});

test('local document storage keeps a private file round-trip inside its configured directory', async () => {
  const localDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'rentflow-documents-'));
  const content = Buffer.from('%PDF-1.7 private test document');
  try {
    const storage = createDocumentStorage({
      provider: 'local',
      localDirectory,
      signingSecret: 'unit-test-secret-that-is-long-enough'
    });
    const storageKey = await storage.upload(content, 'doc_a123', 'landlord-a', 'tenant', 'tenant-a', 'application/pdf');
    const result = await storage.download(storageKey, 'application/pdf');
    assert.equal(storageKey, 'doc_a123');
    assert.equal(result.mimeType, 'application/pdf');
    assert.deepEqual(result.buffer, content);
    await storage.delete(storageKey);
    await storage.delete(storageKey);
    await assert.rejects(storage.download(storageKey, 'application/pdf'));
    await assert.rejects(storage.download('../outside', 'application/pdf'), /storage key is invalid/i);
  } finally {
    await fs.rm(localDirectory, { recursive: true, force: true });
  }
});
