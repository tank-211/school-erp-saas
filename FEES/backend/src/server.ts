import express, { Request, Response, NextFunction } from 'express';
const cors = require('cors');
import 'dotenv/config';
import logger from './config/logger';
import { errorHandler, asyncHandler } from './middleware/errorHandler';
import prisma, { initializeDatabase } from './config/database';

// Import routes
import authRoutes from './routes/authRoutes';
import studentRoutes from './routes/studentRoutes';
import feePaymentRoutes from './routes/feePaymentRoutes';
import refundRoutes from './routes/refundRoutes';
import reportRoutes from './routes/reportRoutes';
import dashboardRoutes from './routes/dashboardRoutes';
import invoiceRoutes from './routes/invoiceRoutes';
import paymentRoutes from './routes/paymentRoutes';
import notificationRoutes from './routes/notificationRoutes';
import bulkUploadRoutes from './routes/bulkUploadRoutes';
import feeStructureRoutes from './routes/feeStructureRoutes';
import schoolRoutes from './routes/schoolRoutes';
import { authenticate } from './middleware/auth';
import { mountWorkspace } from './workspace/runtime';

const app = express();

// Behind a proxy (Render etc.): use the visitor's IP for login rate limits
app.set('trust proxy', 1);
const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || 'localhost';

// Credentialed browser requests cannot use Access-Control-Allow-Origin: *.
// Keep the allowlist explicit; set CORS_ORIGIN to a comma-separated list of
// deployed frontend origins in each environment. Requests without an Origin
// header (for example, server-to-server/webhook calls) are not browser CORS.
const allowedCorsOrigins = [
  'https://ednex-fees.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  ...(process.env.CORS_ORIGIN || '').split(',').map((origin: string) => origin.trim()).filter(Boolean),
];

app.use(
  cors({
    origin(origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) {
      if (!origin || allowedCorsOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Ednex-Branch'],
  })
);

// Keep the raw body: Razorpay webhook signatures are computed over the exact bytes
app.use(express.json({
  limit: '50mb',
  verify: (req: any, _res, buf) => {
    req.rawBody = buf;
  },
}));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use('/api/fee-structures', feeStructureRoutes);
// Request logging middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  logger.debug(`${req.method} ${req.path}`, {
    ip: req.ip,
    userAgent: req.headers['user-agent'],
  });
  next();
});

// Health check endpoint
app.get('/health', (req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
  });
});

// API routes
app.use('/api/auth', authRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/fee-payments', feePaymentRoutes);
app.use('/api/refunds', refundRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/bulk-upload', bulkUploadRoutes);
// The caller's own school: letterhead details and class/year lists
mountWorkspace(app,authenticate,prisma);
app.use('/api/school', schoolRoutes);

// 404 handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    message: 'Route not found',
    path: req.path,
    timestamp: new Date().toISOString(),
  });
});

// Global error handler
app.use(errorHandler);

// Graceful shutdown
const gracefulShutdown = async () => {
  logger.info('Received shutdown signal. Starting graceful shutdown...');

  try {
    // Close database connection
    await prisma.$disconnect();
    logger.info('Database connection closed');

    // Close server
    if (server) {
      server.close(() => {
        logger.info('Server closed');
        process.exit(0);
      });

      // Force shutdown after 10 seconds
      setTimeout(() => {
        logger.error('Forcing shutdown after 10 seconds');
        process.exit(1);
      }, 10000);
    }
  } catch (error: any) {
    logger.error('Error during shutdown', { error: error.message });
    process.exit(1);
  }
};

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

// Start server
let server: any;

const startServer = async () => {
  try {
    // Initialize database (but don't fail if it's not available in development)
    await initializeDatabase();

  server = app.listen(PORT, () => {
    console.log('');
    console.log('========================================');
    console.log('🚀 FEES BACKEND SERVER STARTED');
    console.log(`🌐 URL: http://${HOST}:${PORT}`);
    console.log(`📊 Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log('========================================');
    console.log('');

    logger.info('FEES Backend Server Started', {
      url: `http://${HOST}:${PORT}`,
      environment: process.env.NODE_ENV || 'development',
    });
  });
  } catch (error: any) {
    logger.error('❌ Failed to start server', { error: error.message });
    process.exit(1);
  }
};

// Start the server
startServer();

export default app;
