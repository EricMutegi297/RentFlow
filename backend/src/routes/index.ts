import { Response, Router } from 'express';
import {
  Caretaker,
  DatabaseShape,
  Landlord,
  MaintenanceIssue,
  Notice,
  Payment,
  Property,
  PropertyUnit,
  Tenant,
  UserRole,
  WaterBill,
  createId,
  createReceiptNumber,
  readDb,
  writeDb
} from '../data/store';
import { addDays, getAccessMeta, planDurationDays } from '../utils/trial';

const router = Router();

type Actor = {
  id: string;
  name: string;
  role: UserRole;
  propertyId?: string;
  propertyIds?: string[];
};

function sanitizeLandlord(landlord: Landlord) {
  const { password, ...safeLandlord } = landlord;
  return {
    ...safeLandlord,
    access: getAccessMeta(landlord)
  };
}

function sanitizeCaretaker(caretaker: Caretaker) {
  const { password, ...safeCaretaker } = caretaker;
  return safeCaretaker;
}

function getCaretakerPropertyIds(caretaker: Caretaker) {
  const propertyIds = Array.isArray(caretaker.propertyIds) ? caretaker.propertyIds.filter(Boolean) : [];

  if (caretaker.propertyId && !propertyIds.includes(caretaker.propertyId)) {
    propertyIds.unshift(caretaker.propertyId);
  }

  return [...new Set(propertyIds)];
}

function setCaretakerPropertyIds(caretaker: Caretaker, propertyIds: string[]) {
  const uniqueIds = [...new Set(propertyIds.filter(Boolean))];
  caretaker.propertyIds = uniqueIds;
  caretaker.propertyId = uniqueIds[0];
}

function removePropertyFromOtherCaretakers(
  db: DatabaseShape,
  landlordId: string,
  propertyId: string,
  keepCaretakerId?: string
) {
  db.caretakers.forEach((item) => {
    if (item.landlordId !== landlordId || item.id === keepCaretakerId) {
      return;
    }

    const currentPropertyIds = getCaretakerPropertyIds(item);
    if (!currentPropertyIds.includes(propertyId)) {
      return;
    }

    const remainingPropertyIds = currentPropertyIds.filter((id) => id !== propertyId);
    setCaretakerPropertyIds(item, remainingPropertyIds);
  });
}

function reconcileCaretakerAssignments(db: DatabaseShape, landlordId: string) {
  const landlordProperties = db.properties.filter((item) => item.landlordId === landlordId);
  const validPropertyIds = new Set(landlordProperties.map((item) => item.id));
  const propertyToCaretaker = new Map<string, string>();

  landlordProperties.forEach((property) => {
    if (property.caretakerId) {
      propertyToCaretaker.set(property.id, property.caretakerId);
    }
  });

  db.caretakers
    .filter((item) => item.landlordId === landlordId)
    .forEach((caretaker) => {
      const candidateIds = getCaretakerPropertyIds(caretaker).filter((id) => validPropertyIds.has(id));

      candidateIds.forEach((propertyId) => {
        if (!propertyToCaretaker.has(propertyId)) {
          propertyToCaretaker.set(propertyId, caretaker.id);
        }
      });
    });

  landlordProperties.forEach((property) => {
    property.caretakerId = propertyToCaretaker.get(property.id);
  });

  db.caretakers
    .filter((item) => item.landlordId === landlordId)
    .forEach((caretaker) => {
      const assignedPropertyIds = landlordProperties
        .filter((property) => property.caretakerId === caretaker.id)
        .map((property) => property.id);

      setCaretakerPropertyIds(caretaker, assignedPropertyIds);
    });
}

function normalizeUnit(unit: Partial<PropertyUnit> & { id: string; name: string }): PropertyUnit {
  return {
    id: unit.id,
    name: unit.name,
    occupied: Boolean(unit.occupied),
    tenantId: unit.tenantId,
    monthlyRent: Number(unit.monthlyRent || 0),
    waterRate: Number(unit.waterRate || 500)
  };
}

function parseUnitsInput(units?: string[] | string): PropertyUnit[] {
  const entries = Array.isArray(units)
    ? units
    : String(units || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

  const parsed: Array<PropertyUnit | null> = entries.map((entry) => {
    const [name, rentValue, waterRateValue] = entry.split(':').map((item) => item.trim());

    if (!name) {
      return null;
    }

    return {
      id: createId('unit'),
      name,
      occupied: false,
      monthlyRent: Number(rentValue || 0),
      waterRate: Number(waterRateValue || 500)
    };
  });

  return parsed.filter((item): item is PropertyUnit => item !== null);
}

function buildWorkspaceSnapshot(db: DatabaseShape, landlord: Landlord, actor: Actor) {
  const access = getAccessMeta(landlord);
  landlord.subscriptionStatus = access.status;

  reconcileCaretakerAssignments(db, landlord.id);

  const landlordProperties = db.properties
    .filter((item) => item.landlordId === landlord.id)
    .map((property) => ({
      ...property,
      units: property.units.map((unit) => normalizeUnit(unit as PropertyUnit))
    }));

  const tenantScope = actor.role === 'tenant'
    ? db.tenants.find((item) => item.id === actor.id && item.landlordId === landlord.id)
    : null;

  const scopedCaretakerPropertyIds = actor.role === 'caretaker'
    ? (actor.propertyIds?.length ? actor.propertyIds : actor.propertyId ? [actor.propertyId] : [])
    : [];

  const properties =
    actor.role === 'caretaker'
      ? landlordProperties.filter((item) => scopedCaretakerPropertyIds.includes(item.id))
      : actor.role === 'tenant' && tenantScope
        ? landlordProperties.filter((item) => item.id === tenantScope.propertyId)
        : landlordProperties;

  const propertyIds = properties.map((item) => item.id);

  const tenants = db.tenants
    .filter(
      (item) =>
        item.landlordId === landlord.id &&
        propertyIds.includes(item.propertyId) &&
        (actor.role !== 'tenant' || item.id === actor.id)
    )
    .map((tenant) => ({
      ...tenant,
      waterBalance: Number(tenant.waterBalance || 0)
    }));

  const tenantIds = tenants.map((item) => item.id);
  const payments = db.payments.filter(
    (item) => item.landlordId === landlord.id && tenantIds.includes(item.tenantId)
  );
  const waterBills = db.waterBills.filter(
    (item) => item.landlordId === landlord.id && tenantIds.includes(item.tenantId)
  );
  const maintenanceIssues = db.maintenanceIssues.filter(
    (item) => item.landlordId === landlord.id && propertyIds.includes(item.propertyId)
  );
  const notices = db.notices.filter(
    (item) => item.landlordId === landlord.id && (!item.propertyId || propertyIds.includes(item.propertyId))
  );
  const caretakers = db.caretakers.filter((item) => {
    if (item.landlordId !== landlord.id) {
      return false;
    }

    if (actor.role === 'landlord') {
      return true;
    }

    if (actor.role === 'caretaker') {
      return item.id === actor.id;
    }

    return getCaretakerPropertyIds(item).some((id) => propertyIds.includes(id));
  });

  const totalUnits = properties.reduce((sum, property) => sum + property.units.length, 0);
  const occupiedUnits = properties.reduce(
    (sum, property) => sum + property.units.filter((unit) => unit.occupied).length,
    0
  );
  const occupancyRate = totalUnits === 0 ? 0 : Math.round((occupiedUnits / totalUnits) * 100);
  const totalIncome = payments.reduce((sum, payment) => sum + payment.amount, 0);
  const arrears = tenants.reduce((sum, tenant) => sum + Math.max(tenant.balance, 0), 0);
  const waterOutstanding = tenants.reduce((sum, tenant) => sum + Math.max(tenant.waterBalance || 0, 0), 0);

  const currentMonth = new Date().toISOString().slice(0, 7);
  const monthlyCollection = payments
    .filter((payment) => payment.createdAt.slice(0, 7) === currentMonth)
    .reduce((sum, payment) => sum + payment.amount, 0);

  writeDb(db);

  return {
    currentUser: {
      ...actor,
      propertyId: actor.propertyId || tenantScope?.propertyId
    },
    landlord: sanitizeLandlord(landlord),
    access,
    summary: {
      properties: properties.length,
      units: totalUnits,
      occupiedUnits,
      occupancyRate,
      tenants: tenants.length,
      caretakers: caretakers.length,
      totalIncome,
      monthlyCollection,
      arrears,
      waterOutstanding,
      openMaintenance: maintenanceIssues.filter((item) => item.status !== 'resolved').length
    },
    properties,
    tenants,
    caretakers: caretakers.map(sanitizeCaretaker),
    payments,
    waterBills,
    maintenanceIssues,
    notices,
    plans: ['monthly', 'quarterly', 'yearly']
  };
}

function buildLandlordWorkspace(landlordId: string) {
  const db = readDb();
  const landlord = db.landlords.find((item) => item.id === landlordId);

  if (!landlord) {
    return null;
  }

  return buildWorkspaceSnapshot(db, landlord, {
    id: landlord.id,
    name: landlord.name,
    role: 'landlord'
  });
}

function buildCaretakerWorkspace(caretakerId: string) {
  const db = readDb();
  const caretaker = db.caretakers.find((item) => item.id === caretakerId);

  if (!caretaker) {
    return null;
  }

  const landlord = db.landlords.find((item) => item.id === caretaker.landlordId);

  if (!landlord) {
    return null;
  }

  const propertyIds = getCaretakerPropertyIds(caretaker);

  return buildWorkspaceSnapshot(db, landlord, {
    id: caretaker.id,
    name: caretaker.fullName,
    role: 'caretaker',
    propertyId: propertyIds[0],
    propertyIds
  });
}

function buildTenantWorkspace(tenantId: string) {
  const db = readDb();
  const tenant = db.tenants.find((item) => item.id === tenantId);

  if (!tenant) {
    return null;
  }

  const landlord = db.landlords.find((item) => item.id === tenant.landlordId);

  if (!landlord) {
    return null;
  }

  return buildWorkspaceSnapshot(db, landlord, {
    id: tenant.id,
    name: tenant.fullName,
    role: 'tenant',
    propertyId: tenant.propertyId
  });
}

function getLandlordContext(landlordId: string) {
  const db = readDb();
  const landlord = db.landlords.find((item) => item.id === landlordId);
  return { db, landlord };
}

function requireWorkspaceAccess(landlordId: string, res: Response) {
  const { db, landlord } = getLandlordContext(landlordId);

  if (!landlord) {
    res.status(404).json({ message: 'Landlord workspace not found.' });
    return null;
  }

  const access = getAccessMeta(landlord);
  landlord.subscriptionStatus = access.status;
  writeDb(db);

  return { db, landlord, access };
}

function resolveActor(
  db: DatabaseShape,
  landlordId: string,
  payload: Record<string, unknown>,
  res: Response,
  propertyId?: string
) {
  const actorRole = String(payload.actorRole || 'landlord') as UserRole;

  if (actorRole === 'tenant') {
    res.status(403).json({ message: 'Tenant accounts are view-only.' });
    return null;
  }

  if (actorRole === 'caretaker') {
    const actorId = String(payload.actorId || '');
    const caretaker = db.caretakers.find(
      (item) => item.id === actorId && item.landlordId === landlordId
    );

    if (!caretaker) {
      res.status(403).json({ message: 'Caretaker account is not valid for this workspace.' });
      return null;
    }

    const caretakerPropertyIds = getCaretakerPropertyIds(caretaker);

    if (propertyId && !caretakerPropertyIds.includes(propertyId)) {
      res.status(403).json({ message: 'Caretaker can only manage the assigned property.' });
      return null;
    }

    return {
      id: caretaker.id,
      name: caretaker.fullName,
      role: 'caretaker' as const,
      propertyId: caretakerPropertyIds[0],
      propertyIds: caretakerPropertyIds
    };
  }

  const landlord = db.landlords.find((item) => item.id === landlordId);

  if (!landlord) {
    res.status(404).json({ message: 'Landlord workspace not found.' });
    return null;
  }

  return {
    id: landlord.id,
    name: landlord.name,
    role: 'landlord' as const
  };
}

function sendWorkspace(res: Response, message: string, actor: Actor, landlordId: string, status = 200) {
  const workspace = actor.role === 'caretaker'
    ? buildCaretakerWorkspace(actor.id)
    : actor.role === 'tenant'
      ? buildTenantWorkspace(actor.id)
      : buildLandlordWorkspace(landlordId);

  res.status(status).json({ message, workspace });
}

router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    app: 'RentFlow API',
    version: '2.0.0',
    modules: [
      'landlord-signup',
      'caretaker-login',
      'property-and-unit-pricing',
      'tenant-registration',
      'rent-payments',
      'water-bills',
      'maintenance-and-notices',
      'subscription-lock'
    ]
  });
});

router.get('/roadmap', (_req, res) => {
  res.json({
    message: 'RentFlow role-based MVP is active.',
    nextModules: [
      'MPesa integration',
      'PDF statements and receipts',
      'Tenant self-service portal',
      'SMS and email reminders',
      'MongoDB persistence'
    ]
  });
});

router.post('/auth/signup', (req, res) => {
  const { name, email, password } = req.body as {
    name?: string;
    email?: string;
    password?: string;
  };

  if (!name || !email || !password) {
    res.status(400).json({ message: 'Name, email, and password are required.' });
    return;
  }

  const db = readDb();
  const existingLandlord = db.landlords.find(
    (item) => item.email.toLowerCase() === email.toLowerCase()
  );

  if (existingLandlord) {
    res.status(409).json({ message: 'An account with that email already exists.' });
    return;
  }

  const now = new Date();
  const landlord: Landlord = {
    id: createId('landlord'),
    name,
    email: email.toLowerCase(),
    password,
    role: 'landlord',
    createdAt: now.toISOString(),
    trialEndsAt: addDays(now, 30).toISOString(),
    subscriptionStatus: 'trial',
    plan: 'free-trial'
  };

  db.landlords.push(landlord);
  writeDb(db);

  res.status(201).json({
    message: 'Landlord account created. Your 30-day free trial has started.',
    workspace: buildLandlordWorkspace(landlord.id)
  });
});

router.post('/auth/login', (req, res) => {
  const { email, password } = req.body as {
    email?: string;
    password?: string;
  };

  if (!email || !password) {
    res.status(400).json({ message: 'Email and password are required.' });
    return;
  }

  const db = readDb();
  const normalizedEmail = email.toLowerCase();

  const landlord = db.landlords.find(
    (item) => item.email.toLowerCase() === normalizedEmail && item.password === password
  );

  if (landlord) {
    res.json({
      message: 'Welcome back to RentFlow.',
      workspace: buildLandlordWorkspace(landlord.id)
    });
    return;
  }

  const caretaker = db.caretakers.find(
    (item) => item.email.toLowerCase() === normalizedEmail && String(item.password || 'caretaker123') === password
  );

  if (caretaker) {
    res.json({
      message: 'Caretaker login successful.',
      workspace: buildCaretakerWorkspace(caretaker.id)
    });
    return;
  }

  const tenant = db.tenants.find(
    (item) => item.email.toLowerCase() === normalizedEmail && String(item.password || 'tenant123') === password
  );

  if (tenant) {
    res.json({
      message: 'Tenant login successful.',
      workspace: buildTenantWorkspace(tenant.id)
    });
    return;
  }

  res.status(401).json({ message: 'Invalid login details.' });
});

router.get('/landlords/:landlordId/workspace', (req, res) => {
  const workspace = buildLandlordWorkspace(req.params.landlordId);

  if (!workspace) {
    res.status(404).json({ message: 'Workspace not found.' });
    return;
  }

  res.json(workspace);
});

router.get('/caretakers/:caretakerId/workspace', (req, res) => {
  const workspace = buildCaretakerWorkspace(req.params.caretakerId);

  if (!workspace) {
    res.status(404).json({ message: 'Caretaker workspace not found.' });
    return;
  }

  res.json(workspace);
});

router.get('/tenants/:tenantId/workspace', (req, res) => {
  const workspace = buildTenantWorkspace(req.params.tenantId);

  if (!workspace) {
    res.status(404).json({ message: 'Tenant workspace not found.' });
    return;
  }

  res.json(workspace);
});

router.post('/landlords/:landlordId/subscribe', (req, res) => {
  const plan = String(req.body?.plan || 'monthly') as 'monthly' | 'quarterly' | 'yearly';
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (!['monthly', 'quarterly', 'yearly'].includes(plan)) {
    res.status(400).json({ message: 'Select a valid subscription plan.' });
    return;
  }

  context.landlord.plan = plan;
  context.landlord.subscriptionStatus = 'active';
  context.landlord.subscriptionEndsAt = addDays(new Date(), planDurationDays(plan)).toISOString();
  writeDb(context.db);

  sendWorkspace(
    res,
    `${plan[0].toUpperCase()}${plan.slice(1)} plan activated. Full access restored.`,
    { id: context.landlord.id, name: context.landlord.name, role: 'landlord' },
    req.params.landlordId
  );
});

router.post('/landlords/:landlordId/demo/expire', (req, res) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  context.landlord.trialEndsAt = addDays(new Date(), -1).toISOString();
  context.landlord.subscriptionEndsAt = undefined;
  context.landlord.plan = 'free-trial';
  context.landlord.subscriptionStatus = 'expired';
  writeDb(context.db);

  sendWorkspace(
    res,
    'Trial expired for demo purposes. Subscription is now required.',
    { id: context.landlord.id, name: context.landlord.name, role: 'landlord' },
    req.params.landlordId
  );
});

router.post('/landlords/:landlordId/properties', (req, res) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (context.access.locked) {
    res.status(403).json({ message: context.access.prompt, access: context.access });
    return;
  }

  const actor = resolveActor(context.db, req.params.landlordId, req.body as Record<string, unknown>, res);

  if (!actor) {
    return;
  }

  if (actor.role !== 'landlord') {
    res.status(403).json({ message: 'Only the landlord can add properties.' });
    return;
  }

  const { name, location, units } = req.body as {
    name?: string;
    location?: string;
    units?: string[] | string;
  };

  if (!name || !location) {
    res.status(400).json({ message: 'Property name and location are required.' });
    return;
  }

  const property: Property = {
    id: createId('property'),
    landlordId: req.params.landlordId,
    name,
    location,
    createdAt: new Date().toISOString(),
    units: parseUnitsInput(units)
  };

  context.db.properties.push(property);
  writeDb(context.db);

  sendWorkspace(res, 'Property created successfully.', actor, req.params.landlordId, 201);
});

const assignCaretakerToProperty = (req: any, res: Response) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (context.access.locked) {
    res.status(403).json({ message: context.access.prompt, access: context.access });
    return;
  }

  const actor = resolveActor(context.db, req.params.landlordId, req.body as Record<string, unknown>, res);

  if (!actor) {
    return;
  }

  if (actor.role !== 'landlord') {
    res.status(403).json({ message: 'Only the landlord can assign caretakers to properties.' });
    return;
  }

  const { caretakerId } = req.body as { caretakerId?: string };

  if (!caretakerId) {
    res.status(400).json({ message: 'Select a caretaker to assign.' });
    return;
  }

  const property = context.db.properties.find(
    (item) => item.id === req.params.propertyId && item.landlordId === req.params.landlordId
  );

  if (!property) {
    res.status(404).json({ message: 'Property not found.' });
    return;
  }

  const caretaker = context.db.caretakers.find(
    (item) => item.id === caretakerId && item.landlordId === req.params.landlordId
  );

  if (!caretaker) {
    res.status(404).json({ message: 'Caretaker not found.' });
    return;
  }

  removePropertyFromOtherCaretakers(context.db, req.params.landlordId, property.id, caretaker.id);

  setCaretakerPropertyIds(caretaker, [property.id, ...getCaretakerPropertyIds(caretaker)]);
  property.caretakerId = caretaker.id;

  writeDb(context.db);
  sendWorkspace(res, 'Caretaker assigned to property successfully.', actor, req.params.landlordId);
};

router.post('/landlords/:landlordId/properties/:propertyId/assign-caretaker', assignCaretakerToProperty);
router.post('/landlords/:landlordId/properties/:propertyId/assignCaretaker', assignCaretakerToProperty);

router.post('/landlords/:landlordId/properties/:propertyId/units', (req, res) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (context.access.locked) {
    res.status(403).json({ message: context.access.prompt, access: context.access });
    return;
  }

  const actor = resolveActor(context.db, req.params.landlordId, req.body as Record<string, unknown>, res);

  if (!actor) {
    return;
  }

  if (actor.role !== 'landlord') {
    res.status(403).json({ message: 'Only the landlord can add units or houses.' });
    return;
  }

  const property = context.db.properties.find(
    (item) => item.id === req.params.propertyId && item.landlordId === req.params.landlordId
  );

  if (!property) {
    res.status(404).json({ message: 'Property not found.' });
    return;
  }

  const { name, monthlyRent, waterRate } = req.body as {
    name?: string;
    monthlyRent?: string | number;
    waterRate?: string | number;
  };

  if (!name) {
    res.status(400).json({ message: 'Unit or house name is required.' });
    return;
  }

  property.units.push({
    id: createId('unit'),
    name,
    occupied: false,
    monthlyRent: Number(monthlyRent || 0),
    waterRate: Number(waterRate || 500)
  });

  writeDb(context.db);
  sendWorkspace(res, 'Unit added successfully.', actor, req.params.landlordId, 201);
});

router.post('/landlords/:landlordId/caretakers', (req, res) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (context.access.locked) {
    res.status(403).json({ message: context.access.prompt, access: context.access });
    return;
  }

  const actor = resolveActor(context.db, req.params.landlordId, req.body as Record<string, unknown>, res);

  if (!actor) {
    return;
  }

  if (actor.role !== 'landlord') {
    res.status(403).json({ message: 'Only the landlord can create caretaker accounts.' });
    return;
  }

  const { propertyId, fullName, phone, email, password } = req.body as {
    propertyId?: string;
    fullName?: string;
    phone?: string;
    email?: string;
    password?: string;
  };

  if (!propertyId || !fullName || !phone || !email) {
    res.status(400).json({ message: 'Property, name, phone, and email are required.' });
    return;
  }

  const property = context.db.properties.find(
    (item) => item.id === propertyId && item.landlordId === req.params.landlordId
  );

  if (!property) {
    res.status(404).json({ message: 'Property not found for caretaker assignment.' });
    return;
  }

  const duplicate = context.db.caretakers.find((item) => item.email.toLowerCase() === email.toLowerCase());

  if (duplicate) {
    res.status(409).json({ message: 'A caretaker account with that email already exists.' });
    return;
  }

  const caretaker: Caretaker = {
    id: createId('caretaker'),
    landlordId: req.params.landlordId,
    propertyId,
    propertyIds: [propertyId],
    fullName,
    phone,
    email: email.toLowerCase(),
    password: password || 'caretaker123',
    role: 'caretaker',
    createdAt: new Date().toISOString()
  };

  removePropertyFromOtherCaretakers(context.db, req.params.landlordId, propertyId, caretaker.id);
  property.caretakerId = caretaker.id;
  context.db.caretakers.push(caretaker);
  writeDb(context.db);

  sendWorkspace(
    res,
    'Caretaker account created and assigned to the property.',
    actor,
    req.params.landlordId,
    201
  );
});

router.put('/landlords/:landlordId/caretakers/:caretakerId', (req, res) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (context.access.locked) {
    res.status(403).json({ message: context.access.prompt, access: context.access });
    return;
  }

  const actor = resolveActor(context.db, req.params.landlordId, req.body as Record<string, unknown>, res);

  if (!actor) {
    return;
  }

  if (actor.role !== 'landlord') {
    res.status(403).json({ message: 'Only the landlord can update caretaker accounts.' });
    return;
  }

  const caretaker = context.db.caretakers.find(
    (item) => item.id === req.params.caretakerId && item.landlordId === req.params.landlordId
  );

  if (!caretaker) {
    res.status(404).json({ message: 'Caretaker not found.' });
    return;
  }

  const { propertyId, fullName, phone, email, password } = req.body as {
    propertyId?: string;
    fullName?: string;
    phone?: string;
    email?: string;
    password?: string;
  };

  if (!propertyId || !fullName || !phone || !email) {
    res.status(400).json({ message: 'Property, name, phone, and email are required.' });
    return;
  }

  const property = context.db.properties.find(
    (item) => item.id === propertyId && item.landlordId === req.params.landlordId
  );

  if (!property) {
    res.status(404).json({ message: 'Property not found for caretaker assignment.' });
    return;
  }

  const duplicate = context.db.caretakers.find(
    (item) => item.id !== caretaker.id && item.email.toLowerCase() === email.toLowerCase()
  );

  if (duplicate) {
    res.status(409).json({ message: 'A caretaker account with that email already exists.' });
    return;
  }

  const nextPropertyIds = [propertyId, ...getCaretakerPropertyIds(caretaker).filter((id) => id !== propertyId)];

  caretaker.fullName = fullName;
  caretaker.phone = phone;
  caretaker.email = email.toLowerCase();
  if (password) {
    caretaker.password = password;
  }

  removePropertyFromOtherCaretakers(context.db, req.params.landlordId, propertyId, caretaker.id);
  setCaretakerPropertyIds(caretaker, nextPropertyIds);
  property.caretakerId = caretaker.id;
  writeDb(context.db);

  sendWorkspace(res, 'Caretaker updated successfully.', actor, req.params.landlordId);
});

router.delete('/landlords/:landlordId/caretakers/:caretakerId', (req, res) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (context.access.locked) {
    res.status(403).json({ message: context.access.prompt, access: context.access });
    return;
  }

  const actor = resolveActor(context.db, req.params.landlordId, req.body as Record<string, unknown>, res);

  if (!actor) {
    return;
  }

  if (actor.role !== 'landlord') {
    res.status(403).json({ message: 'Only the landlord can delete caretaker accounts.' });
    return;
  }

  const caretakerIndex = context.db.caretakers.findIndex(
    (item) => item.id === req.params.caretakerId && item.landlordId === req.params.landlordId
  );

  if (caretakerIndex === -1) {
    res.status(404).json({ message: 'Caretaker not found.' });
    return;
  }

  const caretaker = context.db.caretakers[caretakerIndex];
  context.db.properties.forEach((item) => {
    if (item.caretakerId === caretaker.id) {
      item.caretakerId = undefined;
    }
  });

  context.db.caretakers.splice(caretakerIndex, 1);
  writeDb(context.db);

  sendWorkspace(res, 'Caretaker deleted successfully.', actor, req.params.landlordId);
});

router.post('/landlords/:landlordId/tenants', (req, res) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (context.access.locked) {
    res.status(403).json({ message: context.access.prompt, access: context.access });
    return;
  }

  const { propertyId, unitId, fullName, idNumber, phone, email, password, rentDueDate, leaseStart, leaseEnd, monthlyRent } = req.body as {
    propertyId?: string;
    unitId?: string;
    fullName?: string;
    idNumber?: string;
    phone?: string;
    email?: string;
    password?: string;
    rentDueDate?: string;
    leaseStart?: string;
    leaseEnd?: string;
    monthlyRent?: string | number;
  };

  if (!propertyId || !unitId || !fullName || !phone) {
    res.status(400).json({ message: 'Property, unit, tenant name, and phone are required.' });
    return;
  }

  const actor = resolveActor(context.db, req.params.landlordId, req.body as Record<string, unknown>, res, propertyId);

  if (!actor) {
    return;
  }

  const property = context.db.properties.find(
    (item) => item.id === propertyId && item.landlordId === req.params.landlordId
  );

  if (!property) {
    res.status(404).json({ message: 'Selected property was not found.' });
    return;
  }

  const unit = property.units.find((item) => item.id === unitId);

  if (!unit) {
    res.status(404).json({ message: 'Selected unit was not found.' });
    return;
  }

  const normalizedUnit = normalizeUnit(unit as PropertyUnit);
  Object.assign(unit, normalizedUnit);

  if (unit.occupied) {
    res.status(409).json({ message: 'That unit is already occupied.' });
    return;
  }

  const rentAmount = Number(monthlyRent || unit.monthlyRent || 0);

  if (rentAmount <= 0) {
    res.status(400).json({ message: 'Set a valid rent price for the unit or tenant.' });
    return;
  }

  unit.monthlyRent = rentAmount;

  const tenant: Tenant = {
    id: createId('tenant'),
    landlordId: req.params.landlordId,
    propertyId,
    unitId,
    fullName,
    idNumber: idNumber || '',
    phone,
    email: email || '',
    password: password || 'tenant123',
    role: 'tenant',
    rentDueDate: rentDueDate || '5',
    leaseStart: leaseStart || new Date().toISOString().slice(0, 10),
    leaseEnd: leaseEnd || '',
    monthlyRent: rentAmount,
    balance: rentAmount,
    waterBalance: 0,
    createdByRole: actor.role,
    createdAt: new Date().toISOString()
  };

  unit.occupied = true;
  unit.tenantId = tenant.id;
  context.db.tenants.push(tenant);
  writeDb(context.db);

  sendWorkspace(res, 'Tenant registered successfully.', actor, req.params.landlordId, 201);
});

router.post('/landlords/:landlordId/payments', (req, res) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (context.access.locked) {
    res.status(403).json({ message: context.access.prompt, access: context.access });
    return;
  }

  const { tenantId, amount, method, reference, category } = req.body as {
    tenantId?: string;
    amount?: number | string;
    method?: string;
    reference?: string;
    category?: 'rent' | 'water';
  };

  const paymentAmount = Number(amount);

  if (!tenantId || paymentAmount <= 0) {
    res.status(400).json({ message: 'Choose a tenant and enter a valid payment amount.' });
    return;
  }

  const tenant = context.db.tenants.find(
    (item) => item.id === tenantId && item.landlordId === req.params.landlordId
  );

  if (!tenant) {
    res.status(404).json({ message: 'Tenant was not found for payment entry.' });
    return;
  }

  const actor = resolveActor(context.db, req.params.landlordId, req.body as Record<string, unknown>, res, tenant.propertyId);

  if (!actor) {
    return;
  }

  const paymentCategory = category === 'water' ? 'water' : 'rent';

  const payment: Payment = {
    id: createId('payment'),
    landlordId: req.params.landlordId,
    tenantId,
    amount: paymentAmount,
    method: method || 'MPesa',
    reference: reference || 'Manual entry',
    receiptNumber: createReceiptNumber(),
    category: paymentCategory,
    updatedByRole: actor.role,
    updatedByName: actor.name,
    createdAt: new Date().toISOString()
  };

  if (paymentCategory === 'water') {
    tenant.waterBalance = Number(Math.max(0, (tenant.waterBalance || 0) - paymentAmount).toFixed(2));
  } else {
    tenant.balance = Number(Math.max(0, tenant.balance - paymentAmount).toFixed(2));
  }

  context.db.payments.push(payment);
  writeDb(context.db);

  sendWorkspace(res, `Payment recorded. Receipt ${payment.receiptNumber} generated.`, actor, req.params.landlordId, 201);
});

router.post('/landlords/:landlordId/water-bills', (req, res) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (context.access.locked) {
    res.status(403).json({ message: context.access.prompt, access: context.access });
    return;
  }

  const { tenantId, amount, month } = req.body as {
    tenantId?: string;
    amount?: number | string;
    month?: string;
  };

  const billAmount = Number(amount);

  if (!tenantId || billAmount <= 0) {
    res.status(400).json({ message: 'Choose a tenant and enter a valid water bill amount.' });
    return;
  }

  const tenant = context.db.tenants.find(
    (item) => item.id === tenantId && item.landlordId === req.params.landlordId
  );

  if (!tenant) {
    res.status(404).json({ message: 'Tenant was not found for water billing.' });
    return;
  }

  const actor = resolveActor(context.db, req.params.landlordId, req.body as Record<string, unknown>, res, tenant.propertyId);

  if (!actor) {
    return;
  }

  const waterBill: WaterBill = {
    id: createId('water'),
    landlordId: req.params.landlordId,
    tenantId,
    propertyId: tenant.propertyId,
    unitId: tenant.unitId,
    month: month || new Date().toISOString().slice(0, 7),
    amount: billAmount,
    status: 'pending',
    updatedByRole: actor.role,
    updatedByName: actor.name,
    createdAt: new Date().toISOString()
  };

  tenant.waterBalance = Number(((tenant.waterBalance || 0) + billAmount).toFixed(2));
  context.db.waterBills.push(waterBill);
  writeDb(context.db);

  sendWorkspace(res, 'Water bill updated successfully.', actor, req.params.landlordId, 201);
});

router.post('/landlords/:landlordId/maintenance', (req, res) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (context.access.locked) {
    res.status(403).json({ message: context.access.prompt, access: context.access });
    return;
  }

  const { propertyId, title, status } = req.body as {
    propertyId?: string;
    title?: string;
    status?: 'open' | 'in-progress' | 'resolved';
  };

  if (!propertyId || !title) {
    res.status(400).json({ message: 'Property and maintenance title are required.' });
    return;
  }

  const actor = resolveActor(context.db, req.params.landlordId, req.body as Record<string, unknown>, res, propertyId);

  if (!actor) {
    return;
  }

  const issue: MaintenanceIssue = {
    id: createId('issue'),
    landlordId: req.params.landlordId,
    propertyId,
    title,
    status: status || 'open',
    createdByRole: actor.role,
    createdByName: actor.name,
    createdAt: new Date().toISOString()
  };

  context.db.maintenanceIssues.push(issue);
  writeDb(context.db);

  sendWorkspace(res, 'Maintenance issue logged.', actor, req.params.landlordId, 201);
});

router.post('/landlords/:landlordId/notices', (req, res) => {
  const context = requireWorkspaceAccess(req.params.landlordId, res);

  if (!context) {
    return;
  }

  if (context.access.locked) {
    res.status(403).json({ message: context.access.prompt, access: context.access });
    return;
  }

  const { propertyId, title, message } = req.body as {
    propertyId?: string;
    title?: string;
    message?: string;
  };

  const actor = resolveActor(context.db, req.params.landlordId, req.body as Record<string, unknown>, res, propertyId);

  if (!actor) {
    return;
  }

  if (!title || !message) {
    res.status(400).json({ message: 'Notice title and message are required.' });
    return;
  }

  const notice: Notice = {
    id: createId('notice'),
    landlordId: req.params.landlordId,
    propertyId,
    title,
    message,
    audience: 'tenants',
    createdByRole: actor.role,
    createdByName: actor.name,
    createdAt: new Date().toISOString()
  };

  context.db.notices.push(notice);
  writeDb(context.db);

  sendWorkspace(res, 'Tenant notice created successfully.', actor, req.params.landlordId, 201);
});

export default router;
