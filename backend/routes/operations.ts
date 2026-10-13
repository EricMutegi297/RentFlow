import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/security';
import { MaintenanceComment, MaintenanceIssue, Notice, NoticeDelivery, createId } from '../models/store';
import {
  ensureUnlocked,
  getWorkspaceContext,
  recordAudit,
  requirePropertyAccess,
  requireRole,
  sendWorkspace
} from '../services/domain/workspace';
import { nonEmpty, validationMessage } from '../services/domain/validation';

const router = Router({ mergeParams: true });

function noticeTargets(context: NonNullable<ReturnType<typeof getWorkspaceContext>>, propertyId: string | undefined, requested: string[] | undefined) {
  const candidates = context.db.tenants.filter((tenant) =>
    tenant.landlordId === context.landlord.id &&
    tenant.status !== 'vacated' &&
    (!propertyId || tenant.propertyId === propertyId)
  );
  const ids = requested?.length ? requested : candidates.map((tenant) => tenant.id);
  if (ids.some((id) => !candidates.some((tenant) => tenant.id === id))) return null;
  return [...new Set(ids)];
}

router.post('/maintenance', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res)) return;
  const parsed = z.object({
    propertyId: z.string().optional(),
    title: nonEmpty,
    description: z.string().trim().optional().default(''),
    priority: z.enum(['low', 'medium', 'high', 'urgent']).optional().default('medium')
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const propertyId = context.actor.role === 'tenant' ? context.actor.propertyId : parsed.data.propertyId;
  if (!propertyId || !requirePropertyAccess(context, res, propertyId, true)) return;
  const property = context.db.properties.find((item) => item.id === propertyId && item.landlordId === context.landlord.id);
  if (!property) {
    res.status(404).json({ message: 'Property not found.' });
    return;
  }
  const issue: MaintenanceIssue = {
    id: createId('issue'),
    landlordId: context.landlord.id,
    propertyId,
    tenantId: context.actor.role === 'tenant' ? context.actor.id : undefined,
    title: parsed.data.title,
    description: parsed.data.description,
    priority: parsed.data.priority,
    status: 'open',
    assignedCaretakerId: property.caretakerId,
    comments: [],
    createdByRole: context.actor.role,
    createdByName: context.actor.name,
    createdAt: new Date().toISOString()
  };
  context.db.maintenanceIssues.push(issue);
  recordAudit(context.db, context.actor, 'created', 'maintenance', issue.id, issue.title);
  sendWorkspace(res, context, 'Maintenance request logged.', 201);
});

router.put('/maintenance/:issueId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const issue = context.db.maintenanceIssues.find((item) => item.id === req.params.issueId && item.landlordId === context.landlord.id);
  if (!issue) {
    res.status(404).json({ message: 'Maintenance request not found.' });
    return;
  }
  if (!requirePropertyAccess(context, res, issue.propertyId)) return;
  const parsed = z.object({
    title: nonEmpty.optional(),
    description: z.string().trim().optional(),
    priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
    status: z.enum(['open', 'in-progress', 'resolved']).optional(),
    assignedCaretakerId: z.string().nullable().optional()
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  if (parsed.data.assignedCaretakerId && !context.db.caretakers.some((item) => item.id === parsed.data.assignedCaretakerId && item.landlordId === context.landlord.id && (item.propertyIds || [item.propertyId]).includes(issue.propertyId))) {
    res.status(400).json({ message: 'Choose a caretaker assigned to this property.' });
    return;
  }
  Object.assign(issue, parsed.data);
  recordAudit(context.db, context.actor, 'updated', 'maintenance', issue.id, `${issue.title}; ${issue.status}`);
  sendWorkspace(res, context, 'Maintenance request updated.');
});

router.post('/maintenance/:issueId/comments', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res)) return;
  const issue = context.db.maintenanceIssues.find((item) => item.id === req.params.issueId && item.landlordId === context.landlord.id);
  if (!issue) {
    res.status(404).json({ message: 'Maintenance request not found.' });
    return;
  }
  if (!requirePropertyAccess(context, res, issue.propertyId, true)) return;
  const parsed = z.object({ message: nonEmpty }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const comment: MaintenanceComment = {
    id: createId('comment'),
    authorId: context.actor.id,
    authorRole: context.actor.role,
    authorName: context.actor.name,
    message: parsed.data.message,
    createdAt: new Date().toISOString()
  };
  issue.comments ||= [];
  issue.comments.push(comment);
  recordAudit(context.db, context.actor, 'commented', 'maintenance', issue.id, issue.title);
  sendWorkspace(res, context, 'Comment added.', 201);
});

router.delete('/maintenance/:issueId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner'])) return;
  const index = context.db.maintenanceIssues.findIndex((item) => item.id === req.params.issueId && item.landlordId === context.landlord.id);
  if (index < 0) {
    res.status(404).json({ message: 'Maintenance request not found.' });
    return;
  }
  if (!requirePropertyAccess(context, res, context.db.maintenanceIssues[index].propertyId)) return;
  const [issue] = context.db.maintenanceIssues.splice(index, 1);
  recordAudit(context.db, context.actor, 'deleted', 'maintenance', issue.id, issue.title);
  sendWorkspace(res, context, 'Maintenance request deleted.');
});

router.post('/notices', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const parsed = z.object({
    propertyId: z.string().optional(),
    targetTenantIds: z.array(z.string().min(1)).optional(),
    title: nonEmpty,
    message: nonEmpty
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const propertyId = context.actor.role === 'caretaker'
    ? (parsed.data.propertyId || context.actor.propertyId)
    : context.actor.role === 'co_owner'
      ? (parsed.data.propertyId || (context.actor.propertyIds?.length === 1 ? context.actor.propertyId : undefined))
      : (parsed.data.propertyId || undefined);
  if (context.actor.role === 'co_owner' && !propertyId) {
    res.status(400).json({ message: 'Select one of your co-owned properties for this notice.' });
    return;
  }
  if (propertyId && !requirePropertyAccess(context, res, propertyId)) return;
  const targetTenantIds = noticeTargets(context, propertyId, parsed.data.targetTenantIds);
  if (!targetTenantIds) {
    res.status(400).json({ message: 'Choose tenants in the selected property.' });
    return;
  }
  const delivery: NoticeDelivery[] = targetTenantIds.map((tenantId) => ({ tenantId, status: 'pending' }));
  const notice: Notice = {
    id: createId('notice'),
    landlordId: context.landlord.id,
    propertyId,
    title: parsed.data.title,
    message: parsed.data.message,
    audience: 'tenants',
    targetTenantIds,
    delivery,
    readByTenantIds: [],
    createdByRole: context.actor.role,
    createdByName: context.actor.name,
    createdAt: new Date().toISOString()
  };
  context.db.notices.push(notice);
  recordAudit(context.db, context.actor, 'created', 'notice', notice.id, notice.title);
  sendWorkspace(res, context, 'Tenant notice published.', 201);
});

router.put('/notices/:noticeId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const notice = context.db.notices.find((item) => item.id === req.params.noticeId && item.landlordId === context.landlord.id);
  if (!notice) {
    res.status(404).json({ message: 'Notice not found.' });
    return;
  }
  if (context.actor.role === 'co_owner' && !notice.propertyId) {
    res.status(403).json({ message: 'You cannot manage notices for the entire landlord workspace.' });
    return;
  }
  if (notice.propertyId && !requirePropertyAccess(context, res, notice.propertyId)) return;
  const parsed = z.object({
    title: nonEmpty,
    message: nonEmpty,
    propertyId: z.string().optional(),
    targetTenantIds: z.array(z.string().min(1)).optional()
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: validationMessage(parsed.error) });
    return;
  }
  const propertyId = context.actor.role === 'caretaker' || context.actor.role === 'co_owner'
    ? notice.propertyId || context.actor.propertyId
    : parsed.data.propertyId || undefined;
  if (propertyId && !requirePropertyAccess(context, res, propertyId)) return;
  const targetTenantIds = noticeTargets(context, propertyId, parsed.data.targetTenantIds ?? notice.targetTenantIds);
  if (!targetTenantIds) {
    res.status(400).json({ message: 'Choose tenants in the selected property.' });
    return;
  }
  notice.title = parsed.data.title;
  notice.message = parsed.data.message;
  notice.propertyId = propertyId;
  notice.targetTenantIds = targetTenantIds;
  notice.delivery = targetTenantIds.map((tenantId) => ({ tenantId, status: 'pending' }));
  notice.readByTenantIds = [];
  recordAudit(context.db, context.actor, 'updated', 'notice', notice.id, notice.title);
  sendWorkspace(res, context, 'Notice updated.');
});

router.delete('/notices/:noticeId', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !ensureUnlocked(context, res) || !requireRole(context, res, ['landlord', 'co_owner', 'caretaker'])) return;
  const index = context.db.notices.findIndex((item) => item.id === req.params.noticeId && item.landlordId === context.landlord.id);
  const notice = context.db.notices[index];
  if (index < 0 || !notice) {
    res.status(404).json({ message: 'Notice not found.' });
    return;
  }
  if (context.actor.role === 'co_owner' && !notice.propertyId) {
    res.status(403).json({ message: 'You cannot manage notices for the entire landlord workspace.' });
    return;
  }
  if (notice.propertyId && !requirePropertyAccess(context, res, notice.propertyId)) return;
  context.db.notices.splice(index, 1);
  recordAudit(context.db, context.actor, 'deleted', 'notice', notice.id, notice.title);
  sendWorkspace(res, context, 'Notice deleted.');
});

router.post('/notices/:noticeId/read', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['tenant'])) return;
  const notice = context.db.notices.find((item) => item.id === req.params.noticeId && item.landlordId === context.landlord.id
    && (!item.propertyId || item.propertyId === context.actor.propertyId)
    && (!item.targetTenantIds?.length || item.targetTenantIds.includes(context.actor.id)));
  if (!notice) {
    res.status(404).json({ message: 'Notice not found.' });
    return;
  }
  notice.readByTenantIds ||= [];
  if (!notice.readByTenantIds.includes(context.actor.id)) notice.readByTenantIds.push(context.actor.id);
  notice.delivery ||= [];
  const delivery = notice.delivery.find((item) => item.tenantId === context.actor.id);
  if (delivery) {
    delivery.status = 'read';
    delivery.deliveredAt ||= new Date().toISOString();
    delivery.readAt = new Date().toISOString();
  }
  sendWorkspace(res, context, 'Notice marked as read.');
});

router.post('/notices/:noticeId/delivery', (req: AuthenticatedRequest, res) => {
  const context = getWorkspaceContext(req, res);
  if (!context || !requireRole(context, res, ['tenant'])) return;
  const notice = context.db.notices.find((item) => item.id === req.params.noticeId && item.landlordId === context.landlord.id
    && (!item.propertyId || item.propertyId === context.actor.propertyId)
    && (!item.targetTenantIds?.length || item.targetTenantIds.includes(context.actor.id)));
  if (!notice) {
    res.status(404).json({ message: 'Notice not found.' });
    return;
  }
  notice.delivery ||= [];
  let delivery = notice.delivery.find((item) => item.tenantId === context.actor.id);
  if (!delivery) {
    delivery = { tenantId: context.actor.id, status: 'delivered' };
    notice.delivery.push(delivery);
  } else {
    delivery.status = delivery.status === 'read' ? 'read' : 'delivered';
  }
  delivery.deliveredAt ||= new Date().toISOString();
  sendWorkspace(res, context, 'Notice delivery recorded.');
});

export default router;
