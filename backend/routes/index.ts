import { NextFunction, Request, Response, Router } from 'express';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { sendCurrentWorkspace } from '../controllers/workspace';
import { readDb } from '../models/store';
import { canAccessLockedWorkspace, getWorkspaceContext, tenantAgreementUploadIsRequired } from '../services/domain/workspace';
import authRoutes from './auth';
import caretakerRoutes from './caretakers';
import documentRoutes from './documents';
import financeRoutes from './finance';
import mpesaRoutes from './mpesa';
import platformAdminRoutes from './platform-admin';
import operationRoutes from './operations';
import propertyRoutes from './properties';
import subscriptionRoutes from './subscriptions';
import tenantRoutes from './tenants';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    app: 'Nyumbara API',
    version: '3.0.0',
    modules: [
      'secure-authentication',
      'role-based-access',
      'property-and-unit-lifecycle',
      'tenant-lease-and-vacancy',
      'private-document-storage',
      'caretaker-management',
      'rent-water-and-garbage-ledger',
      'meter-based-water-billing',
      'mpesa-payments',
      'flutterwave-card-payments',
      'maintenance-workflows',
      'notice-delivery',
      'pdf-receipts-and-reports',
      'subscription-billing',
      'platform-subscription-mpesa',
      'audit-log'
    ]
  });
});

router.get('/roadmap', (_req, res) => {
  res.json({
    message: 'Nyumbara professional operations suite is active.',
    externalConfiguration: [
      'Daraja credentials and a public HTTPS callback URL are required for live M-Pesa transactions.',
      'Set MPESA_MODE=live after sandbox certification.'
    ]
  });
});

router.use('/auth', authRoutes);
router.use('/mpesa', mpesaRoutes);
router.use(requireAuth);
router.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  if (req.auth?.role === 'super_admin') {
    next();
    return;
  }
  const context = getWorkspaceContext(req, res);
  if (!context) return;
  if (canAccessLockedWorkspace(context, req.method, req.path)) {
    next();
    return;
  }
  res.status(403).json({ message: context.access.prompt, access: context.access });
});
router.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  if (req.auth?.role !== 'tenant') {
    next();
    return;
  }
  const tenant = readDb().tenants.find((item) =>
    item.id === req.auth?.sub && item.landlordId === req.auth?.landlordId
  );
  if (!tenant || !tenantAgreementUploadIsRequired(tenant)) {
    next();
    return;
  }
  const allowedUploadPath = `/landlords/${encodeURIComponent(tenant.landlordId)}/tenants/${encodeURIComponent(tenant.id)}/documents/tenant-lease`;
  if (req.method === 'POST' && req.path === allowedUploadPath) {
    next();
    return;
  }
  res.status(403).json({ message: 'Your one-week deadline has passed. Upload your signed tenancy agreement to continue using Nyumbara.', agreementUploadRequired: true });
});
router.use(documentRoutes);
router.use('/platform-admin', platformAdminRoutes);

router.get('/workspace', (req: AuthenticatedRequest, res) => sendCurrentWorkspace(req, res));
router.get('/landlords/:landlordId/workspace', (req: AuthenticatedRequest, res) => sendCurrentWorkspace(req, res));
router.get('/caretakers/:caretakerId/workspace', (req: AuthenticatedRequest, res) => {
  if (req.auth?.role !== 'caretaker' || req.auth.sub !== req.params.caretakerId) {
    res.status(403).json({ message: 'You cannot access another caretaker workspace.' });
    return;
  }
  sendCurrentWorkspace(req, res);
});
router.get('/tenants/:tenantId/workspace', (req: AuthenticatedRequest, res) => {
  if (req.auth?.role !== 'tenant' || req.auth.sub !== req.params.tenantId) {
    res.status(403).json({ message: 'You cannot access another tenant workspace.' });
    return;
  }
  sendCurrentWorkspace(req, res);
});

router.use('/landlords/:landlordId', propertyRoutes);
router.use('/landlords/:landlordId', caretakerRoutes);
router.use('/landlords/:landlordId', tenantRoutes);
router.use('/landlords/:landlordId', financeRoutes);
router.use('/landlords/:landlordId', operationRoutes);
router.use('/landlords/:landlordId', subscriptionRoutes);

export default router;
