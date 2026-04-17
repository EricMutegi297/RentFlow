import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import routes from './routes';

const app = express();
const PORT = Number(process.env.PORT || 5100);

app.use(cors({ origin: 'http://localhost:5173', credentials: true }));
app.use(express.json());

app.get('/', (_req, res) => {
  res.json({
    name: 'RentFlow API',
    status: 'running',
    description: 'Rental management foundation for landlords, tenants, caretakers, rent, and water billing.'
  });
});

app.use('/api', routes);

app.listen(PORT, () => {
  console.log(`RentFlow API running on http://localhost:${PORT}`);
});
