import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import routes from './routes';
import { initializeStore } from './data/store';

const app = express();
const PORT = Number(process.env.PORT || 5100);
const allowedOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174'
];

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
app.use(express.json());

app.get('/', (_req, res) => {
  res.json({
    name: 'RentFlow API',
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

async function startServer() {
  await initializeStore();

  app.listen(PORT, () => {
    console.log(`RentFlow API running on http://localhost:${PORT}`);
  });
}

void startServer();
