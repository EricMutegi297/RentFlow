import crypto from 'crypto';
import path from 'path';
import { NextFunction, Router, Response } from 'express';
import multer from 'multer';
import { AuthenticatedRequest } from '../middleware/security';
import { DocumentAsset, DocumentCategory, createId, writeDbAndWait } from '../models/store';
import {
  ensureUnlocked,
  getWorkspaceContext,
  recordAudit,
  requirePropertyAccess
} from '../services/domain/workspace';
import {
  createDocumentDownloadSignature,
  createDocumentStorage,
  DOCUMENT_DOWNLOAD_TTL_SECONDS,
  MAX_DOCUMENT_BYTES,
  readDocumentStorageConfig,
  verifyDocumentDownloadSignature
} from '../services/integrations/document-storage';
import { inspectIdentityDocument } from '../services/integrations/identity-ocr';
import type { IdentityOcrResult } from '../services/integrations/identity-ocr';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, fields: 0, parts: 1 },
  fileFilter: (_req, file, callback) => {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
    callback(null, allowed.includes(file.mimetype));
  }
});
const parseUpload = upload.single('file');

function receiveUpload(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  parseUpload(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      res.status(status).json({
        message: error.code === 'LIMIT_FILE_SIZE'
          ? `Files must not exceed ${MAX_DOCUMENT_BYTES / (1024 * 1024)} MiB.`
          : 'Upload must contain one file in the "file" field and no additional form fields.'
      });
      return;
    }
    next(error);
  });
}

const categoryRules: Record<DocumentCategory, { entityType: DocumentAsset['entityType']; mimeTypes: string[] }> = {
  'tenant-id': { entityType: 'tenant', mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] },
  'tenant-lease': { entityType: 'tenant', mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] },
  'property-photo': { entityType: 'property', mimeTypes: ['image/jpeg', 'image/png', 'image/webp'] },
  'property-document': { entityType: 'property', mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] },
  'maintenance-photo': { entityType: 'maintenance', mimeTypes: ['image/jpeg', 'image/png', 'image/webp'] }
};

type DocumentOwner =
  | { asset: DocumentAsset; propertyId: string; tenantId?: string; issueTenantId?: string }
  | null;

function safeDocument(asset: DocumentAsset) {
  const { storageKey: _storageKey, storageProvider: _storageProvider, ...metadata } = asset;
  return metadata;
}

function findDocument(db: NonNullable<ReturnType<typeof getWorkspaceContext>>['db'], landlordId: string, documentId: string): DocumentOwner {
  for (const tenant of db.tenants) {
    if (tenant.landlordId !== landlordId) continue;
    const asset = tenant.documents?.find((document) => document.id === documentId && document.landlordId === landlordId);
    if (asset && asset.entityType === 'tenant' && asset.entityId === tenant.id) {
      return { asset, propertyId: tenant.propertyId, tenantId: tenant.id };
    }
  }
  for (const property of db.properties) {
    if (property.landlordId !== landlordId) continue;
    const asset = property.documents?.find((document) => document.id === documentId && document.landlordId === landlordId);
    if (asset && asset.entityType === 'property' && asset.entityId === property.id) return { asset, propertyId: property.id };
  }
  for (const issue of db.maintenanceIssues) {
    if (issue.landlordId !== landlordId) continue;
    const asset = issue.documents?.find((document) => document.id === documentId && document.landlordId === landlordId);
    if (asset && asset.entityType === 'maintenance' && asset.entityId === issue.id) {
      return { asset, propertyId: issue.propertyId, issueTenantId: issue.tenantId };
    }
  }
  return null;
}

function authorizeDocumentAccess(
  owner: Exclude<DocumentOwner, null>,
  context: NonNullable<ReturnType<typeof getWorkspaceContext>>,
  res: Response
) {
  if (context.actor.role === 'tenant') {
    const belongsToTenant = owner.tenantId === context.actor.id
      || (owner.asset.entityType === 'maintenance' && owner.issueTenantId === context.actor.id);
    if (!belongsToTenant && owner.asset.entityType !== 'property') {
      res.status(403).json({ message: 'You cannot access this document.' });
      return false;
    }
    if (owner.asset.entityType === 'property' && !requirePropertyAccess(context, res, owner.propertyId, true)) return false;
    return true;
  }
  return requirePropertyAccess(context, res, owner.propertyId);
}

function verifiedMimeType(buffer: Buffer): DocumentAsset['mimeType'] | null {
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

function safeFilename(value: string) {
  const basename = path.basename(value.replace(/\\/g, '/'));
  const safe = basename.replace(/[^\w .()-]/g, '_').trim().slice(0, 120);
  return safe || 'document';
}

function uploadDocument(category: DocumentCategory) {
  return async (req: AuthenticatedRequest, res: Response) => {
    const context = getWorkspaceContext(req, res);
    if (!context || !ensureUnlocked(context, res)) return;
    const rule = categoryRules[category];
    const file = req.file;
    if (!file || file.size < 1) {
      res.status(400).json({ message: 'Attach a non-empty file using the "file" form field.' });
      return;
    }
    const detectedMimeType = verifiedMimeType(file.buffer);
    if (!detectedMimeType || detectedMimeType !== file.mimetype || !rule.mimeTypes.includes(detectedMimeType)) {
      res.status(400).json({ message: 'The file type is not supported or does not match its content.' });
      return;
    }

    let entityId: string;
    if (rule.entityType === 'tenant') {
      const tenant = context.db.tenants.find((item) =>
        item.id === req.params.tenantId && item.landlordId === context.landlord.id
      );
      if (!tenant) {
        res.status(404).json({ message: 'Tenant not found.' });
        return;
      }
      if (context.actor.role === 'tenant') {
        if (context.actor.id !== tenant.id) {
          res.status(403).json({ message: 'You cannot upload documents for another tenant.' });
          return;
        }
      } else if (!requirePropertyAccess(context, res, tenant.propertyId)) {
        return;
      }
      entityId = tenant.id;
    } else if (rule.entityType === 'property') {
      const property = context.db.properties.find((item) =>
        item.id === req.params.propertyId && item.landlordId === context.landlord.id
      );
      if (!property) {
        res.status(404).json({ message: 'Property not found.' });
        return;
      }
      if (context.actor.role === 'tenant' || !requirePropertyAccess(context, res, property.id)) {
        if (context.actor.role === 'tenant') res.status(403).json({ message: 'You cannot upload property documents.' });
        return;
      }
      entityId = property.id;
    } else {
      const issue = context.db.maintenanceIssues.find((item) =>
        item.id === req.params.issueId && item.landlordId === context.landlord.id
      );
      if (!issue) {
        res.status(404).json({ message: 'Maintenance request not found.' });
        return;
      }
      if (!requirePropertyAccess(context, res, issue.propertyId, true)) return;
      if (context.actor.role === 'tenant' && issue.tenantId !== context.actor.id) {
        res.status(403).json({ message: 'You can only attach photos to your own maintenance request.' });
        return;
      }
      entityId = issue.id;
    }

    let identityOcr: IdentityOcrResult | undefined;
    if (category === 'tenant-id') {
      try {
        identityOcr = await inspectIdentityDocument(file.buffer, detectedMimeType);
      } catch (error) {
        console.error(
          'Tenant ID OCR failed; the document requires manual review.',
          error instanceof Error ? error.name : 'Unknown error'
        );
        identityOcr = { status: 'manual_review' };
      }
    }

    const documentId = createId('doc');
    const filename = safeFilename(file.originalname);
    const config = readDocumentStorageConfig();
    const storage = createDocumentStorage(config);
    let storageKey: string;
    try {
      storageKey = await storage.upload(
        file.buffer,
        documentId,
        context.landlord.id,
        rule.entityType,
        entityId,
        detectedMimeType
      );
    } catch {
      res.status(502).json({ message: 'The document storage provider could not accept this file.' });
      return;
    }

    const asset: DocumentAsset = {
      id: documentId,
      landlordId: context.landlord.id,
      entityType: rule.entityType,
      entityId,
      category,
      filename,
      mimeType: detectedMimeType,
      sizeBytes: file.size,
      storageProvider: config.provider,
      storageKey,
      uploadedById: context.actor.id,
      uploadedByRole: context.actor.role,
      uploadedAt: new Date().toISOString(),
      ocrStatus: identityOcr?.status,
      ocrConfidence: identityOcr?.confidence
    };

    if (rule.entityType === 'tenant') {
      const tenant = context.db.tenants.find((item) => item.id === entityId)!;
      tenant.documents ||= [];
      tenant.documents.push(asset);
      if (category === 'tenant-lease') tenant.agreementDocumentId = asset.id;
      if (category === 'tenant-id') {
        tenant.identityVerificationStatus = 'pending_review';
        tenant.identityVerificationDocumentId = asset.id;
        delete tenant.identityReviewedById;
        delete tenant.identityReviewedAt;
      }
    } else if (rule.entityType === 'property') {
      const property = context.db.properties.find((item) => item.id === entityId)!;
      property.documents ||= [];
      property.documents.push(asset);
    } else {
      const issue = context.db.maintenanceIssues.find((item) => item.id === entityId)!;
      issue.documents ||= [];
      issue.documents.push(asset);
    }

    recordAudit(context.db, context.actor, 'uploaded', 'document', asset.id, `Uploaded ${category}`);
    try {
      await writeDbAndWait(context.db);
    } catch {
      try {
        await storage.delete(storageKey);
      } catch {
        console.error('Document cleanup failed after metadata persistence failed.');
      }
      res.status(500).json({ message: 'Document metadata could not be saved.' });
      return;
    }

    const expiresAt = Math.floor(Date.now() / 1000) + DOCUMENT_DOWNLOAD_TTL_SECONDS;
    const signature = createDocumentDownloadSignature(context.landlord.id, asset.id, expiresAt, config.signingSecret);
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(201).json({
      message: category === 'tenant-id'
        ? identityOcr?.status === 'likely_id'
          ? 'ID image uploaded. OCR found text consistent with a Kenyan ID card; staff review is still required.'
          : 'ID image uploaded for staff review. OCR could not confirm that it is a Kenyan ID card.'
        : 'Document uploaded.',
      document: safeDocument(asset),
      downloadUrl: `/api/landlords/${encodeURIComponent(context.landlord.id)}/documents/${encodeURIComponent(asset.id)}/content?expiresAt=${expiresAt}&signature=${signature}`,
      expiresAt: new Date(expiresAt * 1000).toISOString()
    });
  };
}

router.post('/landlords/:landlordId/tenants/:tenantId/documents/tenant-id', receiveUpload, uploadDocument('tenant-id'));
router.post('/landlords/:landlordId/tenants/:tenantId/documents/tenant-lease', receiveUpload, uploadDocument('tenant-lease'));
router.post('/landlords/:landlordId/properties/:propertyId/documents/property-photo', receiveUpload, uploadDocument('property-photo'));
router.post('/landlords/:landlordId/properties/:propertyId/documents/property-document', receiveUpload, uploadDocument('property-document'));

router.post(
  '/landlords/:landlordId/maintenance/:issueId/documents',
  receiveUpload,
  uploadDocument('maintenance-photo')
);

router.get('/landlords/:landlordId/documents/:documentId/download-url', (req: AuthenticatedRequest, res: Response) => {
  const context = getWorkspaceContext(req, res);
  if (!context) return;
  const documentId = typeof req.params.documentId === 'string' ? req.params.documentId : '';
  const owner = findDocument(context.db, context.landlord.id, documentId);
  if (!owner) {
    res.status(404).json({ message: 'Document not found.' });
    return;
  }
  if (!authorizeDocumentAccess(owner, context, res)) return;
  const expiresAt = Math.floor(Date.now() / 1000) + DOCUMENT_DOWNLOAD_TTL_SECONDS;
  const signature = createDocumentDownloadSignature(context.landlord.id, owner.asset.id, expiresAt);
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({
    downloadUrl: `/api/landlords/${encodeURIComponent(context.landlord.id)}/documents/${encodeURIComponent(owner.asset.id)}/content?expiresAt=${expiresAt}&signature=${signature}`,
    expiresAt: new Date(expiresAt * 1000).toISOString()
  });
});

router.get('/landlords/:landlordId/documents/:documentId/content', async (req: AuthenticatedRequest, res: Response) => {
  const context = getWorkspaceContext(req, res);
  if (!context) return;
  const documentId = typeof req.params.documentId === 'string' ? req.params.documentId : '';
  const expiresAt = Number(req.query.expiresAt);
  const signature = typeof req.query.signature === 'string' ? req.query.signature : '';
  const config = readDocumentStorageConfig();
  if (!verifyDocumentDownloadSignature(
    context.landlord.id,
    documentId,
    expiresAt,
    signature,
    config.signingSecret
  ) || expiresAt - Math.floor(Date.now() / 1000) > DOCUMENT_DOWNLOAD_TTL_SECONDS) {
    res.status(403).json({ message: 'This document link is invalid or has expired.' });
    return;
  }

  const owner = findDocument(context.db, context.landlord.id, documentId);
  if (!owner) {
    res.status(404).json({ message: 'Document not found.' });
    return;
  }
  if (!authorizeDocumentAccess(owner, context, res)) return;

  try {
    const contents = await createDocumentStorage(config).download(owner.asset.storageKey, owner.asset.mimeType);
    if (contents.buffer.length !== owner.asset.sizeBytes) {
      res.status(502).json({ message: 'The stored document failed integrity validation.' });
      return;
    }
    const encodedFilename = encodeURIComponent(owner.asset.filename).replace(/['()*]/g, (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    );
    res.setHeader('Content-Type', contents.mimeType);
    res.setHeader('Content-Length', contents.buffer.length);
    res.setHeader('Content-Disposition', `attachment; filename="document"; filename*=UTF-8''${encodedFilename}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(contents.buffer);
  } catch {
    res.status(502).json({ message: 'The document storage provider could not retrieve this file.' });
  }
});

export default router;
