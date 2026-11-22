import fs from 'fs/promises';
import path from 'path';
import { createHmac, timingSafeEqual } from 'crypto';
import { v2 as cloudinary } from 'cloudinary';
import type { DocumentAsset } from '../../models/store';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_DOWNLOAD_TTL_SECONDS = 5 * 60;
const developmentSigningSecret = 'rentflow-local-document-link-secret-change-before-production';

export interface DocumentStorageConfig {
  provider: 'local' | 'cloudinary';
  localDirectory: string;
  cloudName?: string;
  apiKey?: string;
  apiSecret?: string;
  signingSecret: string;
}

export interface StoredDocumentContent {
  buffer: Buffer;
  mimeType: DocumentAsset['mimeType'];
}

export interface DocumentStorage {
  upload(
    buffer: Buffer,
    documentId: string,
    landlordId: string,
    entityType: DocumentAsset['entityType'],
    entityId: string,
    mimeType: DocumentAsset['mimeType']
  ): Promise<string>;
  download(storageKey: string, mimeType: DocumentAsset['mimeType']): Promise<StoredDocumentContent>;
  delete(storageKey: string): Promise<void>;
}

export function readDocumentStorageConfig(env: NodeJS.ProcessEnv = process.env): DocumentStorageConfig {
  const provider = env.DOCUMENT_STORAGE_PROVIDER?.trim().toLowerCase() || 'local';
  if (provider !== 'local' && provider !== 'cloudinary') {
    throw new Error('DOCUMENT_STORAGE_PROVIDER must be either "local" or "cloudinary".');
  }
  if (env.NODE_ENV === 'production' && provider !== 'cloudinary') {
    throw new Error('DOCUMENT_STORAGE_PROVIDER must be "cloudinary" in production.');
  }

  const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = env.CLOUDINARY_API_SECRET?.trim();
  if (provider === 'cloudinary') {
    const missing = [
      ['CLOUDINARY_CLOUD_NAME', cloudName],
      ['CLOUDINARY_API_KEY', apiKey],
      ['CLOUDINARY_API_SECRET', apiSecret]
    ].filter(([, value]) => !value).map(([name]) => name);
    if (missing.length) {
      throw new Error(`Cloudinary document storage is missing configuration: ${missing.join(', ')}.`);
    }
    if (!/^[a-zA-Z0-9-]+$/.test(cloudName!)) {
      throw new Error('CLOUDINARY_CLOUD_NAME contains invalid characters.');
    }
  }

  const signingSecret = env.DOCUMENT_DOWNLOAD_SIGNING_SECRET?.trim()
    || (env.NODE_ENV !== 'production' ? env.JWT_SECRET?.trim() : undefined)
    || (env.NODE_ENV !== 'production' ? developmentSigningSecret : undefined);
  if (!signingSecret || signingSecret.length < 32) {
    throw new Error('DOCUMENT_DOWNLOAD_SIGNING_SECRET must contain at least 32 characters.');
  }

  const localDirectory = path.resolve(process.cwd(), env.DOCUMENT_LOCAL_DIRECTORY?.trim() || 'private-documents');
  const publicSegments = new Set(['public', 'static', '.next', 'dist']);
  if (localDirectory.split(path.sep).some((segment) => publicSegments.has(segment.toLowerCase()))) {
    throw new Error('DOCUMENT_LOCAL_DIRECTORY must not be inside a public or build-output directory.');
  }

  return {
    provider,
    localDirectory,
    cloudName,
    apiKey,
    apiSecret,
    signingSecret
  };
}

export function validateDocumentStorageConfig() {
  const config = readDocumentStorageConfig();
  if (config.provider === 'local') {
    return;
  }
  cloudinary.config({
    cloud_name: config.cloudName,
    api_key: config.apiKey,
    api_secret: config.apiSecret,
    secure: true
  });
}

function safeSegment(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function localFilePath(config: DocumentStorageConfig, storageKey: string) {
  if (!/^doc_[a-z0-9]+$/.test(storageKey)) {
    throw new Error('Document storage key is invalid.');
  }
  const resolved = path.resolve(config.localDirectory, storageKey);
  if (!resolved.startsWith(`${config.localDirectory}${path.sep}`)) {
    throw new Error('Document storage key is outside the configured directory.');
  }
  return resolved;
}

class LocalDocumentStorage implements DocumentStorage {
  constructor(private readonly config: DocumentStorageConfig) {}

  async upload(buffer: Buffer, documentId: string): Promise<string> {
    await fs.mkdir(this.config.localDirectory, { recursive: true, mode: 0o700 });
    await fs.writeFile(localFilePath(this.config, documentId), buffer, { flag: 'wx', mode: 0o600 });
    return documentId;
  }

  async download(storageKey: string, mimeType: DocumentAsset['mimeType']): Promise<StoredDocumentContent> {
    return { buffer: await fs.readFile(localFilePath(this.config, storageKey)), mimeType };
  }

  async delete(storageKey: string): Promise<void> {
    await fs.rm(localFilePath(this.config, storageKey), { force: true });
  }
}

type CloudinaryStorageKey = {
  resourceType: 'image' | 'raw';
  publicId: string;
  version: number;
  format: string;
};

function parseCloudinaryStorageKey(storageKey: string): CloudinaryStorageKey {
  const [resourceType, version, format, ...publicIdParts] = storageKey.split(':');
  const publicId = publicIdParts.join(':');
  if (
    (resourceType !== 'image' && resourceType !== 'raw')
    || !/^\d+$/.test(version || '')
    || !/^[a-zA-Z0-9]+$/.test(format || '')
    || !publicId
    || !/^[a-zA-Z0-9_/-]+$/.test(publicId)
  ) {
    throw new Error('Cloudinary document reference is invalid.');
  }
  return { resourceType, version: Number(version), format, publicId };
}

class CloudinaryDocumentStorage implements DocumentStorage {
  async upload(
    buffer: Buffer,
    documentId: string,
    landlordId: string,
    entityType: DocumentAsset['entityType'],
    entityId: string,
    mimeType: DocumentAsset['mimeType']
  ): Promise<string> {
    const resourceType = mimeType.startsWith('image/') ? 'image' : 'raw';
    const publicId = [
      'rentflow',
      safeSegment(landlordId),
      entityType,
      safeSegment(entityId),
      safeSegment(documentId)
    ].join('/');
    const result = await new Promise<import('cloudinary').UploadApiResponse>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream({
        public_id: publicId,
        resource_type: resourceType,
        type: 'authenticated',
        overwrite: false,
        unique_filename: false,
        use_filename: false
      }, (error, response) => {
        if (error) {
          reject(error);
        } else if (response) {
          resolve(response);
        } else {
          reject(new Error('Cloudinary returned no upload result.'));
        }
      });
      stream.end(buffer);
    });
    return `${result.resource_type}:${result.version}:${result.format}:${result.public_id}`;
  }

  async download(storageKey: string, mimeType: DocumentAsset['mimeType']): Promise<StoredDocumentContent> {
    const reference = parseCloudinaryStorageKey(storageKey);
    const config = readDocumentStorageConfig();
    cloudinary.config({
      cloud_name: config.cloudName,
      api_key: config.apiKey,
      api_secret: config.apiSecret,
      secure: true
    });
    const url = cloudinary.utils.private_download_url(reference.publicId, reference.format, {
      resource_type: reference.resourceType,
      type: 'authenticated',
      expires_at: Math.floor(Date.now() / 1000) + DOCUMENT_DOWNLOAD_TTL_SECONDS,
      attachment: true
    });
    const response = await fetch(url, { redirect: 'error' });
    if (!response.ok) {
      throw new Error('Private document download failed.');
    }
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > MAX_DOCUMENT_BYTES) {
      throw new Error('Stored document exceeds the download limit.');
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_DOCUMENT_BYTES) {
      throw new Error('Stored document exceeds the download limit.');
    }
    return { buffer, mimeType };
  }

  async delete(storageKey: string): Promise<void> {
    const reference = parseCloudinaryStorageKey(storageKey);
    await cloudinary.uploader.destroy(reference.publicId, {
      resource_type: reference.resourceType,
      type: 'authenticated',
      invalidate: true
    });
  }
}

export function createDocumentStorage(config = readDocumentStorageConfig()): DocumentStorage {
  return config.provider === 'cloudinary'
    ? new CloudinaryDocumentStorage()
    : new LocalDocumentStorage(config);
}

export function createDocumentDownloadSignature(
  landlordId: string,
  documentId: string,
  expiresAt: number,
  secret = readDocumentStorageConfig().signingSecret
) {
  return createHmac('sha256', secret)
    .update(`${landlordId}\n${documentId}\n${expiresAt}`)
    .digest('hex');
}

export function verifyDocumentDownloadSignature(
  landlordId: string,
  documentId: string,
  expiresAt: number,
  signature: string,
  secret = readDocumentStorageConfig().signingSecret
) {
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000) || !/^[a-f0-9]{64}$/i.test(signature)) {
    return false;
  }
  const expected = Buffer.from(createDocumentDownloadSignature(landlordId, documentId, expiresAt, secret), 'hex');
  const provided = Buffer.from(signature, 'hex');
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}
