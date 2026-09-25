# RentFlow

RentFlow is a role-based rental operations system for landlord admins, caretakers, and tenants. The landlord account is the administrator of its own workspace; there is no separate workspace-admin role. A separate super-admin role is reserved for platform-wide administration. The current implementation uses Next.js, React, TypeScript, Express, and MongoDB with a local JSON fallback for development.

## Modules

- Signed sessions, bcrypt password hashing, role authorization, rate limiting, and audit history
- Property and unit create, update, delete, pricing, occupancy, and caretaker assignment
- Caretaker accounts with property-scoped permissions
- Tenant registration, lease updates, unit transfers, deposits, documents, and move-out workflow
- Rent, water, and optional garbage collection balances and payments
- Water meter readings with consumption and rate-based billing
- Manual payments and Safaricom Daraja M-Pesa STK Push integration
- PDF receipts, PDF portfolio statements, and CSV reports
- Maintenance priorities, assignments, statuses, comments, and tenant reporting
- Targeted notices with tenant read tracking
- Trial and M-Pesa subscription billing

## Architecture

```text
backend/src/
  auth/          password and signed-session security
  data/          persistent store and domain records
  domain/        workspace authorization and billing rules
  routes/        domain-specific Express routers
  services/      Daraja and PDF adapters

frontend/src/
  components/    shared workspace interface
  features/      landlord, caretaker, tenant, and shared workflows
  lib/           API client and formatting
  pages/         Next.js Pages Router entry points
```

## Local setup

1. Install all dependencies from the repository root:

   ```powershell
   npm install
   npm install --prefix backend
   npm install --prefix frontend
   ```

2. Copy `backend/.env.example` to `backend/.env` and set a unique `JWT_SECRET`.

3. Set `MONGODB_URI` to the MongoDB database URI. To import existing local JSON data before starting the API, run this once from the repository root:

   ```powershell
   npm run migrate:json --prefix backend
   ```

   The command imports `backend/data/db.json` into the typed MongoDB collections, retaining each string `id`. An optional first argument can specify another JSON file. The import is safe to rerun: matching IDs are updated and unrelated collection documents are left untouched.

4. Start both applications:

   ```powershell
   npm start
   ```

5. Open `http://localhost:5173`. The API health endpoint is `http://localhost:5100/api/health`.

`npm start` and `npm run dev` both start development mode. Next.js Fast Refresh updates the browser when frontend files change, and the backend watcher restarts the API when backend source files change. Keep either command running while editing.

To run the optimized production build locally, use `npm run build` followed by `npm run start:prod`. Development output is stored in `frontend/.next-dev`, separately from the production build in `frontend/.next`.

## M-Pesa

`MPESA_MODE=simulation` completes local transactions without contacting Safaricom. For sandbox or live use, configure the Daraja consumer key, consumer secret, shortcode, passkey, and a public HTTPS callback URL, then set `MPESA_MODE=live`. Use `MPESA_ENV=sandbox` until the Daraja application is approved for production.

Each landlord can instead connect an individual PayBill or Till from the landlord overview screen. Set `MPESA_CONFIG_ENCRYPTION_KEY` to a random secret of at least 32 characters before saving landlord credentials. RentFlow encrypts each consumer key, consumer secret, and passkey at rest; they are never returned to the browser. Tenant STK requests use the landlord account associated with the tenant, while local simulation remains available when no landlord account is configured.

RentFlow subscription payments use the platform's own PayBill/Till and are separate from landlord tenant collections. Configure these server variables to enable real subscription prompts:

```env
MPESA_PLATFORM_CONSUMER_KEY=...
MPESA_PLATFORM_CONSUMER_SECRET=...
MPESA_PLATFORM_SHORTCODE=...
MPESA_PLATFORM_PASSKEY=...
MPESA_PLATFORM_CALLBACK_URL=https://your-domain.example/api/mpesa/callback
MPESA_PLATFORM_ENV=sandbox
```

Subscription payments are blocked with a clear configuration message until all platform credentials are present; they never fall back to simulation.

## Quality checks

```powershell
npm run check
```

This runs backend tests and builds, followed by frontend lint and production build checks.
