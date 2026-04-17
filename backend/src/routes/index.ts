import { Router } from 'express';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    app: 'RentFlow API',
    version: '0.1.0',
    modules: [
      'auth-trial',
      'properties-units',
      'tenants',
      'caretakers',
      'rent-billing',
      'water-billing',
      'receipts-subscriptions'
    ]
  });
});

router.get('/roadmap', (_req, res) => {
  res.json({
    message: 'RentFlow foundation is ready.',
    nextModules: [
      'Landlord signup and 30-day trial',
      'Property and unit setup',
      'Tenant onboarding',
      'Caretaker assignment',
      'Rent and water billing',
      'Receipt generation and subscription gating'
    ]
  });
});

export default router;
