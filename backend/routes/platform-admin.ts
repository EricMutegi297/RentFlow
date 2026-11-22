import { Response, Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, clearLoginOtpChallenge } from '../middleware/security';
import { createId, readDb, writeDb, writeDbAndWait } from '../models/store';
import { createDocumentStorage, readDocumentStorageConfig } from '../services/integrations/document-storage';
import { buildPlatformWorkspace } from '../services/domain/workspace';
import { deletePlatformLandlord, setPlatformLandlordStatus, updatePlatformLandlord } from '../services/domain/platform-admin';

const router = Router();

const profileSchema = z.object({
  name: z.string().trim().min(2, 'Enter the landlord name.'),
  email: z.string().trim().email('Enter a valid email address.'),
  username: z.string().trim().min(3, 'Username must contain at least 3 characters.')
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Username may contain letters, numbers, dots, hyphens and underscores.')
});
const statusSchema = z.object({
  status: z.enum(['active', 'deactivated', 'archived'])
});
const landlordDeletionConfirmationSchema = z.object({
  username: z.string().trim().min(1, 'Enter the landlord username to confirm deletion.')
});

function platformAdmin(req: AuthenticatedRequest, res: Response) {
  if (req.auth?.role !== 'super_admin') {
    res.status(403).json({ message: 'Only a platform administrator can manage landlord accounts.' });
    return null;
  }
  const db = readDb();
  const admin = db.superAdmins.find((item) => item.id === req.auth?.sub);
  if (!admin) {
    res.status(401).json({ message: 'Platform administrator account is unavailable.' });
    return null;
  }
  return { db, admin };
}

function recordPlatformAudit(
  db: ReturnType<typeof readDb>,
  admin: NonNullable<ReturnType<typeof platformAdmin>>['admin'],
  landlordId: string,
  action: string,
  details: string
) {
  db.auditLogs.push({
    id: createId('audit'),
    landlordId,
    actorId: admin.id,
    actorRole: 'super_admin',
    actorName: admin.name,
    action,
    entityType: 'landlord-account',
    entityId: landlordId,
    details,
    createdAt: new Date().toISOString()
  });
}

router.put('/landlords/:landlordId', (req: AuthenticatedRequest, res) => {
  const context = platformAdmin(req, res);
  if (!context) return;
  const landlordId = req.params.landlordId;
  if (typeof landlordId !== 'string') {
    res.status(400).json({ message: 'A single landlord ID is required.' });
    return;
  }
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.issues[0]?.message || 'Enter valid landlord details.' });
    return;
  }

  const result = updatePlatformLandlord(context.db, landlordId, {
    ...parsed.data,
    email: parsed.data.email.toLowerCase(),
    username: parsed.data.username.toLowerCase()
  });
  if ('error' in result) {
    if (result.error === 'not-found') {
      res.status(404).json({ message: 'Landlord account not found.' });
      return;
    }
    res.status(409).json({
      message: result.error === 'email-in-use'
        ? 'That email is already used by another account.'
        : 'That username is already used by another account.'
    });
    return;
  }

  if (result.loginIdentifierChanged) clearLoginOtpChallenge(result.landlord);
  recordPlatformAudit(context.db, context.admin, result.landlord.id, 'updated', 'Landlord name, email, or username updated.');
  writeDb(context.db);
  res.json({
    message: 'Landlord details updated.',
    workspace: buildPlatformWorkspace(context.db, {
      id: context.admin.id,
      name: context.admin.name,
      role: 'super_admin',
      landlordId: 'platform'
    })
  });
});

router.patch('/landlords/:landlordId/status', (req: AuthenticatedRequest, res) => {
  const context = platformAdmin(req, res);
  if (!context) return;
  const landlordId = req.params.landlordId;
  if (typeof landlordId !== 'string') {
    res.status(400).json({ message: 'A single landlord ID is required.' });
    return;
  }
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.issues[0]?.message || 'Choose a valid landlord account status.' });
    return;
  }

  const landlord = context.db.landlords.find((item) => item.id === landlordId);
  if (!landlord) {
    res.status(404).json({ message: 'Landlord account not found.' });
    return;
  }
  const previousStatus = landlord.accountStatus || 'active';
  setPlatformLandlordStatus(context.db, landlord.id, parsed.data.status);
  const action = parsed.data.status === 'active' && previousStatus === 'archived'
    ? 'restored'
    : parsed.data.status === 'active'
      ? 'activated'
      : parsed.data.status;
  recordPlatformAudit(
    context.db,
    context.admin,
    landlord.id,
    action,
    `Account status changed from ${previousStatus} to ${parsed.data.status}. Associated records were retained.`
  );
  writeDb(context.db);
  res.json({
    message: `Landlord account ${parsed.data.status}.`,
    workspace: buildPlatformWorkspace(context.db, {
      id: context.admin.id,
      name: context.admin.name,
      role: 'super_admin',
      landlordId: 'platform'
    })
  });
});

router.delete('/landlords/:landlordId', async (req: AuthenticatedRequest, res) => {
  const context = platformAdmin(req, res);
  if (!context) return;
  const landlordId = req.params.landlordId;
  if (typeof landlordId !== 'string') {
    res.status(400).json({ message: 'A single landlord ID is required.' });
    return;
  }

  const parsed = landlordDeletionConfirmationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.issues[0]?.message || 'Enter the landlord username to confirm deletion.' });
    return;
  }

  const result = deletePlatformLandlord(context.db, landlordId, parsed.data.username);
  if ('error' in result) {
    res.status(result.error === 'not-found' ? 404 : 409).json({
      message: result.error === 'not-found'
        ? 'Landlord account not found.'
        : result.error === 'not-deletable'
          ? 'Only archived or deactivated landlord accounts can be permanently deleted.'
          : 'The username does not match this landlord account. Nothing was deleted.'
    });
    return;
  }

  const documentsByStorageKey = new Map(
    result.documents.map((document) => [`${document.storageProvider}:${document.storageKey}`, document])
  );
  const documents = [...documentsByStorageKey.values()];
  if (documents.length > 0) {
    try {
      const config = readDocumentStorageConfig();
      if (documents.some((document) => document.storageProvider !== config.provider)) {
        throw new Error('Stored document provider does not match the configured provider.');
      }
      const storage = createDocumentStorage(config);
      for (const document of documents) await storage.delete(document.storageKey);
    } catch (error) {
      console.error('Failed to remove landlord documents before permanent account deletion.', error);
      res.status(502).json({
        message: 'Could not remove all uploaded files. The account records were not deleted; resolve the storage issue and retry.'
      });
      return;
    }
  }

  try {
    await writeDbAndWait(context.db);
  } catch (error) {
    console.error('Failed to persist permanent landlord account deletion.', error);
    res.status(500).json({ message: 'The account deletion could not be completed. Refresh and check the account before retrying.' });
    return;
  }

  clearLoginOtpChallenge(result.landlord);
  res.json({
    message: 'Landlord account and all Nyumbara workspace data were permanently deleted.',
    workspace: buildPlatformWorkspace(context.db, {
      id: context.admin.id,
      name: context.admin.name,
      role: 'super_admin',
      landlordId: 'platform'
    })
  });
});

export default router;
