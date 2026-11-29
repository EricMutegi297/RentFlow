# Nyumbara

Nyumbara is a role-based rental operations system for landlord admins, caretakers, and tenants. The landlord account is the administrator of its own workspace; there is no separate workspace-admin role. A separate super-admin role is reserved for platform-wide administration. The current implementation uses Next.js, React, TypeScript, Express, and MongoDB with a local JSON fallback for development. The production website uses `nyumbara.com`.

## Modules

- Signed sessions, bcrypt password hashing, role authorization, rate limiting, and audit history
- Property and unit create, update, delete, pricing, occupancy, and caretaker assignment
- Caretaker accounts with property-scoped permissions
- Tenant registration and CSV import, lease updates, unit transfers, deposits, documents, and move-out workflow
- Rent, water, and optional garbage collection balances and payments
- Water meter readings with consumption and rate-based billing
- Manual payments and Safaricom Daraja M-Pesa STK Push integration
- PDF receipts, PDF portfolio statements, and CSV reports
- Maintenance priorities, assignments, statuses, comments, and tenant reporting
- Targeted notices with tenant read tracking
- Trial and M-Pesa subscription billing

## Monthly subscription pricing

Pricing is calculated separately for each property using its total recorded unit count, whether units are occupied or vacant:

| Units in a property | Tier | Monthly price |
|---:|---|---:|
| 1–4 | Free | KES 0 |
| 5–20 | Basic | KES 1,599 |
| 21–50 | Standard | KES 3,999 |
| 51–100 | Premium | KES 5,999 |
| More than 100 | Enterprise | Contact us for a quote |

For landlords with more than one property, the 10% multi-property discount is applied once to the sum of the monthly property prices. The discounted total is rounded to the nearest shilling. New subscriptions are billed monthly. Enterprise quotes are available at +254702980332 or erickmuthomi297@gmail.com.

New landlord signups receive a two-month (60-day) free trial. This change applies to new signups; existing trial end dates are not extended.

Landlords and caretakers can bulk-import up to 100 tenants at a time from the Tenants screen. Download the CSV template to include the correct property and vacant-unit IDs; each row is validated independently, and each imported tenant receives a password-setup invitation by email. Imports require tenant names, username, ID number, phone, email, monthly rent, and an available unit within the user's property permissions.

## Move-in billing and arrears

Adding or importing a tenant creates an initial invoice automatically. The first month's rent is prorated by the actual calendar days from the lease start date through the end of that month, using the rent configured for that tenant; the amount is rounded to two decimal places. The move-in invoice also includes the configured deposit and agreement fee. Later monthly invoices charge the full rent, water bills posted for that month, and the configured garbage fee (once per tenant and month).

Unpaid rent, deposit, agreement, water, and garbage balances remain in the tenant's total arrears and payment reminders until paid. Carry-forward is reflected in the existing category balances rather than posting the same old charge to the ledger again.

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

4. If existing payments or balances predate the ledger migration, backfill them once:

   ```powershell
   npm run backfill:ledger --prefix backend
   ```

5. Generate the current month's tenant invoices. This is safe to rerun because existing invoices are skipped:

   ```powershell
   npm run generate:invoices --prefix backend
   ```

   You can provide a specific month and due day:

   ```powershell
   npm run generate:invoices --prefix backend -- 2026-10 5
   ```

6. Start both applications:

   ```powershell
   npm start
   ```

The automated notification engine can be run daily from a scheduler:

```powershell
npm run notifications:run --prefix backend
```

It creates idempotent in-app reminders for rent due in seven days, rent due today, three-day arrears, and leases expiring in 30 days. Email and SMS delivery are provider hooks controlled by `NOTIFICATION_EMAIL_ENABLED` and `NOTIFICATION_SMS_ENABLED`; WhatsApp remains reserved for a later provider integration.

7. Open `http://localhost:5173`. The API health endpoint is `http://localhost:5100/api/health`.

`npm start` and `npm run dev` both start development mode. Next.js Fast Refresh updates the browser when frontend files change, and the backend watcher restarts the API when backend source files change. Keep either command running while editing.

To run the optimized production build locally, use `npm run build` followed by `npm run start:prod`. Development output is stored in `frontend/.next-dev`, separately from the production build in `frontend/.next`.

## Production deployment: Vercel and Render

The frontend and API deploy as separate services. The repository includes a Render Blueprint at [`render.yaml`](./render.yaml); Vercel automatically detects Next.js when its project root is set to `frontend`.

### Vercel frontend

1. Import this GitHub repository in Vercel and set **Root Directory** to `frontend`.
2. Keep the framework as Next.js. Use `npm ci` for install and `npm run build` for build.
3. Add the production environment variable `NEXT_PUBLIC_API_URL` with the API origin and `/api` suffix: `https://api.nyumbara.com/api`. Do not include a trailing slash.
4. Add `nyumbara.com` as the production domain in Vercel and configure the DNS records Vercel provides at your domain registrar. Optionally add `www.nyumbara.com` and redirect it to the primary domain. Redeploy after changing environment variables.

### Render API

1. In Render, create a new Blueprint instance from this GitHub repository and select the root `render.yaml`.
2. Provide the Blueprint’s prompted secret values. `MONGODB_URI` must point to a production MongoDB database; use a strong random `JWT_SECRET` and `DOCUMENT_DOWNLOAD_SIGNING_SECRET` (at least 32 characters each).
3. Set `FRONTEND_URL` to `https://nyumbara.com` (the exact HTTPS origin of the Vercel app, without a path). Multiple origins may be comma-separated. Only these origins are allowed by production CORS.
4. Set the Cloudinary credentials for production document storage. The API refuses to start in production with local document storage or incomplete Cloudinary configuration.
5. Set the API custom domain to `api.nyumbara.com`, add it to Render, and configure its DNS as Render instructs. Render supplies `PORT` to the service; the Blueprint’s health check is `/api/health`.
6. Configure Vercel’s `NEXT_PUBLIC_API_URL` to `https://api.nyumbara.com/api` and redeploy the frontend.

Keep the frontend and API under the same registrable domain (`nyumbara.com` and `api.nyumbara.com`) so the browser’s secure session cookie works with the existing `SameSite=Lax` policy. Do not set `MPESA_MODE=live` until the Daraja credentials, callback URL, and production approval are ready. Email delivery is required for sign-in OTP verification and account invitations: configure `GMAIL_USER` with `GMAIL_APP_PASSWORD`, or configure `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASSWORD` (optionally `SMTP_PORT`, `SMTP_SECURE`, and `EMAIL_FROM`). Password-reset email uses the same settings.

The Render Blueprint does not contain credentials. Vercel/Render GitHub linking, DNS, production database creation, and secret entry must be completed in the respective provider dashboards; these require account access and values that should not be committed to the repository.

### MongoDB Atlas production database

1. Create a dedicated production Atlas project and a production cluster in a region close to the Render API region. Use a paid cluster tier that supports the backup and availability features required by your service; confirm current Atlas region/tier availability in the Atlas console.
2. In **Database Access**, create a dedicated application database user with a unique strong password and only `readWrite` access to the existing application database (for example, `rentflow`). The database name is an internal deployment setting and is intentionally not changed by the website rebrand. Do not use an Atlas organization/project owner account as the app user.
3. In **Network Access**, add the Render API service's outbound IP addresses as exact `/32` entries (or the narrowest CIDR ranges Render explicitly lists for that service). Confirm the outbound addresses and their stability for the selected Render plan before configuring the allowlist. Do not use `0.0.0.0/0` as a production shortcut. If the Render plan cannot provide a sufficiently stable egress range, select an appropriate stable egress option before production.
4. In Atlas, select **Connect → Drivers** and copy the SRV connection URI. Keep the existing database path and TLS enabled, for example:

   ```text
   mongodb+srv://<app-user>:<URL-encoded-password>@<cluster-host>/rentflow?retryWrites=true&w=majority&appName=Nyumbara
   ```

   URL-encode reserved characters in the username or password. Store the URI only as Render's secret `MONGODB_URI`; never commit it to `.env.example`, source control, tickets, or logs. The API now logs only a connection status, not the URI.
5. Configure Atlas automated cloud backups/snapshots, retention, and point-in-time recovery where supported by the chosen cluster tier. Define a recovery-point objective and recovery-time objective, and periodically test restoring a backup to a separate database/cluster before relying on it.
6. Before serving production traffic, deploy the backend with `NODE_ENV=production`, the Atlas `MONGODB_URI`, and the other Render secrets from the Blueprint. Atlas network access, user permissions, TLS connection, and API health should all be verified before switching the frontend to the production API.
7. Provision the indexes declared in the Mongoose schemas once from a trusted environment using the same production URI:

   ```powershell
   npm run mongo:indexes --prefix backend
   ```

   This explicitly creates the schema indexes and fails if existing data conflicts with a unique index. Resolve any reported duplicate records deliberately before retrying; do not drop production data or indexes to work around the failure. Run this before first production traffic and again after intentional schema/index changes. Index creation may take time on populated collections.

The application has schema indexes for unique identities and tenant/property lookups, financial history, billing, notices, maintenance, audit history, and M-Pesa transactions. Indexes are a query-performance and uniqueness control; application authorization must still enforce landlord/workspace isolation.

On startup, legacy MongoDB records that are missing an application `id` are assigned their existing MongoDB `_id` as the application ID before collection synchronization. This preserves the existing record and prevents the sync from trying to insert a second user with the same unique email.

### Tenant national ID OCR and review

Tenant profile setup requires an ID-card upload. Image uploads are screened on the Render API with Tesseract.js and its bundled English model; the image is not sent to an external OCR service, and extracted OCR text is not retained. The ID file itself is stored through the existing private Cloudinary document-storage flow. PDF uploads are accepted but are marked for manual review because the OCR path processes images only.

OCR only labels a file as likely to contain Kenyan ID-card text or needing manual review. It does not authenticate the card. Landlords, co-owners, and assigned caretakers can open the private ID image and approve it or reject it; rejected tenants must upload a clearer image. Tenants can use their workspace while review is pending. Never treat OCR confidence as proof of identity.

## M-Pesa

`MPESA_MODE=simulation` completes local transactions without contacting Safaricom. For sandbox or live use, configure the Daraja consumer key, consumer secret, shortcode, passkey, and a public HTTPS callback URL, then set `MPESA_MODE=live`. Use `MPESA_ENV=sandbox` until the Daraja application is approved for production.

Each landlord can instead connect an individual PayBill or Till from the landlord overview screen. For Buy Goods, configure the store shortcode and Till number separately. Set `MPESA_CONFIG_ENCRYPTION_KEY` to a random secret of at least 32 characters before saving landlord credentials. Nyumbara encrypts each consumer key, consumer secret, and passkey at rest; they are never returned to the browser. Tenant STK requests use the landlord account associated with the tenant, while local simulation remains available when no landlord account is configured.

Nyumbara subscription payments use the platform's own Buy Goods Till and are separate from landlord tenant collections. The current platform store shortcode is `1418472` and the Till is `1886214`; `1418472` is not a PayBill number. STK Push uses the shortcode as `BusinessShortCode` and the Till as `PartyB`. Configure these server variables to enable real subscription prompts:

```env
MPESA_PLATFORM_CONSUMER_KEY=...
MPESA_PLATFORM_CONSUMER_SECRET=...
MPESA_PLATFORM_SHORTCODE=...
MPESA_PLATFORM_TILL_NUMBER=...
MPESA_PLATFORM_PASSKEY=...
MPESA_PLATFORM_CALLBACK_URL=https://api.nyumbara.com/api/mpesa/callback
MPESA_PLATFORM_ENV=production
MPESA_PLATFORM_TRANSACTION_TYPE=CustomerBuyGoodsOnline
```

Subscription payments are blocked with a clear configuration message until all platform credentials are present; they never fall back to simulation.

Tenant payments initiated through a Nyumbara STK prompt are applied after Safaricom confirms the callback, then the tenant's workspace refreshes to show the updated balances. A tenant who pays directly to a Till or PayBill without an STK prompt is not automatically matched by the current integration. A landlord or caretaker must verify the M-Pesa receipt and record it under **Billing & payments → Manual entry**, selecting **M-Pesa manual** and entering the receipt code as the reference. The system then updates the balance immediately, and the tenant workspace refreshes automatically while the tenant is signed in.

## Card payments

Landlords can enable hosted Flutterwave card checkout from the landlord overview screen by entering their own Flutterwave secret key. The key is encrypted at rest with `MPESA_CONFIG_ENCRYPTION_KEY` (at least 32 characters) and is never returned to the browser. Tenants can choose an enabled M-Pesa or card option; a payment is credited only after the backend verifies the provider transaction, KES currency, exact amount, and transaction reference. The return page alone does not mark a payment as paid.

Use a Flutterwave test secret key for testing and a live secret key only after the landlord's merchant account is approved for card acceptance and its settlement terms are confirmed. Provider fees, eligibility, and settlement timing are determined by Flutterwave and the merchant agreement; they are not guaranteed by Nyumbara. Configure `FRONTEND_URL` to the public frontend origin so checkout can return to the application. Card checkout requires a valid tenant email address. Keep all provider keys in Render secret environment variables or the landlord's secure in-app settings; never commit keys to source control or include them in logs.

## Quality checks

```powershell
npm run check
```

This runs backend tests and builds, followed by frontend lint and production build checks.

## Production data security

Production API responses are marked `Cache-Control: private, no-store`, and HTTP Strict Transport Security is enabled. Configure the frontend API URL with HTTPS. Production MongoDB connections require TLS with certificate and hostname validation; do not disable certificate checks.

MongoDB Atlas encryption at rest and backup encryption, Cloudinary storage protections, and encryption for the host's local disk are provider/host settings that must be verified separately. Application-level encryption is used for selected payment credentials, not every user or tenant field.
