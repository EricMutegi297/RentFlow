# Nyumbara Frontend

Nyumbara's frontend runs on Next.js with React and TypeScript.

The application is organized into landlord-admin, caretaker, tenant, and shared workflow modules under `src/features`. The landlord role is the workspace administrator, while `super_admin` is reserved for platform-wide administration. Signed API requests are centralized in `src/lib/api.ts`.

## Scripts

- `npm run dev` starts the Next development server on port `5173`.
- `npm run build` creates a production Next build.
- `npm run start` serves the production build on port `5173`.
- `npm run lint` runs ESLint.

Set `NEXT_PUBLIC_API_URL` when the API is not available at `http://localhost:5100/api`.

The active application entry is `src/pages/index.tsx`, which renders the role-based Nyumbara dashboard.
