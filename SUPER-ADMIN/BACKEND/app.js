const express = require('express');
const cors = require('cors');
require('dotenv').config();

const app = express();

// Behind a proxy (Render etc.): use the visitor's IP for login rate limits
app.set('trust proxy', 1);

const defaultCorsOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

const corsOrigins = [
  ...new Set([
    ...(process.env.CORS_ORIGIN
      ? process.env.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean)
      : []),
    ...defaultCorsOrigins,
  ]),
];

const corsOptions = {
  origin: corsOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'Content-Type'],
  optionsSuccessStatus: 204,
};

// Middleware
app.use(cors(corsOptions));
app.options('/api/super-admin/login', cors(corsOptions), (req, res) => res.sendStatus(204));
app.options('/api/super-admin/stats', cors(corsOptions), (req, res) => res.sendStatus(204));
// Student import files arrive as base64 in JSON (up to 10 MB of file)
app.use('/api/super-admin/schools/:id/student-import', express.json({ limit: '15mb' }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use((req, res, next) => {
  console.log(req.method, req.originalUrl);
  next();
});

// Route registration
const superAdminRoutes = require('./routes/superAdminRoutes');
const { createRegistration } = require('./controllers/publicSchoolRegistrationController');
const schoolAuthRoutes = require('./routes/schoolAuthRoutes');
const spAdminRoutes = require('./routes/spAdminRoutes');
app.post('/api/public/school-registrations', createRegistration);
app.use('/api/super-admin', superAdminRoutes);
app.use('/api/school', schoolAuthRoutes);
app.use('/api/sp-admin', spAdminRoutes);



// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

module.exports = app;
