import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import routes from './routes';
import { initializeStore } from './models/store';
import { validateDocumentStorageConfig } from './services/integrations/document-storage';

const app = express();
const PORT = Number(process.env.PORT || 5100);
const developmentOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174'
];
const configuredOrigins = (process.env.FRONTEND_URL || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const allowedOrigins = process.env.NODE_ENV === 'production'
  ? configuredOrigins
  : [...developmentOrigins, ...configuredOrigins];

app.disable('x-powered-by');
app.use(helmet({
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: false
  }
}));

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error('Not allowed by CORS'));
    },
    credentials: true
  })
);
app.use(express.json({ limit: '1mb' }));
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});
app.use('/api/auth', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many authentication attempts. Please try again later.' }
}));
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 500,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many requests. Please wait and try again.' }
}));

app.get('/', (_req, res) => {
  res.json({
    name: 'Nyumbara API',
    status: 'running',
    description: 'Rental management foundation for landlords, tenants, caretakers, rent, and water billing.'
  });
});

app.use('/api', routes);
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ message: 'API route not found.' });
});

app.use((error: Error & { status?: number; body?: unknown }, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof SyntaxError && 'body' in error) {
    res.status(400).json({ message: 'Invalid request payload.' });
    return;
  }

  const status = Number(error.status || 500);
  res.status(status).json({ message: error.message || 'Internal server error.' });
});

export async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.MONGODB_URI?.trim()) {
      throw new Error('MONGODB_URI must be configured in production.');
    }
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
      throw new Error('JWT_SECRET must contain at least 32 characters in production.');
    }
    if (configuredOrigins.length === 0 || configuredOrigins.some((origin) => {
      try {
        const parsed = new URL(origin);
        return parsed.protocol !== 'https:' || parsed.origin !== origin;
      } catch {
        return true;
      }
    })) {
      throw new Error('FRONTEND_URL must contain one or more valid HTTPS origins in production.');
    }
  }

  validateDocumentStorageConfig();
  await initializeStore();

  app.listen(PORT, () => {
    console.log(`Nyumbara API running on http://localhost:${PORT}`);
  });
}
