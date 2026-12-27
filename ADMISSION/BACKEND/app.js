import express from 'express';
import studentDocumentRoutes from './routes/studentDocumentRoutes.js';
import { serveCloudUpload, persistDocument, readDocument, discardNewDocument } from './utils/documentStorage.js';
import { mountWorkspace } from './src/workspace/runtime.js';
import { authMiddleware } from './middleware/auth.js';
import prisma from './src/lib/prisma.js';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

// Import routes
import authRoutes from './routes/authRoutes.js';
import schoolRoutes from './routes/schoolRoutes.js';
import studentRoutes from './routes/studentRoutes.js';
import leadRoutes from './routes/leadRoutes.js';
import admissionRoutes from './routes/admissionRoutes.js';
import applicationRoutes from './routes/applicationRoutes.js';
import parentRoutes from './routes/parentRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import communicationRoutes from './routes/communicationRoutes.js';
import emailRoutes from './routes/email.routes.js';
import templateRoutes from './routes/templateRoutes.js';
import smsRoutes from './routes/sms.routes.js';
import whatsappRoutes from './routes/whatsapp.routes.js';
import campaignV2Routes from './routes/campaign.routes.js';
import counselingRoutes from './routes/counselingRoutes.js';
import userRoutes from './routes/userRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import feesRoutes from './routes/feesRoutes.js';
import setupRoutes from './routes/setupRoutes.js';
import studentImportRoutes from './routes/studentImport.routes.js';
import pipelineRoutes from './routes/pipelineRoutes.js';
import securityRoutes from './routes/securityRoutes.js';
import taskRoutes from './routes/taskRoutes.js';
import { signUploadUrlsInResponse, verifySignedUpload } from './utils/signedUploads.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Create Express app
const app = express();
// One disposable, non-student round-trip per service boot verifies write/read permissions.
let documentStorageStatus = 'checking';
(async () => {
  let test;
  try {
    const sample = Buffer.from('%PDF-1.4 edneX storage readiness check');
    test = await persistDocument(sample);
    const result = await readDocument(test.path);
    if (!result?.buffer.equals(sample)) throw new Error('Storage readiness mismatch');
    documentStorageStatus = 'ready';
    console.info('Private document storage readiness succeeded');
  } catch (error) {
    documentStorageStatus = 'unavailable';
    console.error('Private document storage readiness failed:', error.name, error.code || '', error.$metadata?.httpStatusCode || '');
  } finally {
    if (test) await discardNewDocument(test.filename).catch(() => {});
  }
})();


// Behind Render's proxy: use the visitor's IP (for login rate limits), not the proxy's
app.set('trust proxy', 1);

// ============================================================================
// MIDDLEWARE
// ============================================================================

// CORS configuration

app.use(
  cors({
    origin: true,
    credentials: true,
  })
);

// Body parser middleware
app.use(express.json({limit:"1mb"}));
app.use(express.urlencoded({ extended: true }));
// Uploaded documents are served only through short-lived signed links
// (see utils/signedUploads.js). JSON responses get their /uploads links signed.
app.use('/uploads', verifySignedUpload, serveCloudUpload, express.static(path.resolve(__dirname, process.env.UPLOAD_DIR || './uploads')));
app.use(signUploadUrlsInResponse);

// Request logging middleware
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  next();
});

// ============================================================================
// HEALTH CHECK ENDPOINT
// ============================================================================

app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Server is running',
    documentStorage: documentStorageStatus,
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
  });
});

// Root route
app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    message: '🎓 School ERP Backend API',
    version: '1.0.0',
    status: 'Running',
    endpoints: {
      health:     'GET  /api/health',
      schools:    'GET  /api/schools',
      students:   'GET  /api/students',
      leads:      'GET  /api/leads',
      admissions: 'GET  /api/admissions',
    },
  });
});


// ============================================================================
// API ROUTES
// ============================================================================

// Authentication routes (no auth required for login/signup)
app.use('/api/auth', authRoutes);

// School routes
mountWorkspace(app,authMiddleware,prisma,{manage:true});
app.use('/api/schools', schoolRoutes);

// Student routes
app.use('/api/student-documents', studentDocumentRoutes);
app.use('/api/students', studentRoutes);

// Lead routes
app.use('/api/leads', leadRoutes);

// Admission routes
app.use('/api/admissions', admissionRoutes);

// Application routes (multi-step form)
app.use('/api/applications', applicationRoutes);

// Admission resume workflow alias routes
app.use('/api/admission', applicationRoutes);

// Parent routes
app.use('/api/parents', parentRoutes);

// Communication routes
app.use('/api/communication', communicationRoutes);

// Email routes
app.use('/api/email', emailRoutes);

// Template routes
app.use('/api/templates', templateRoutes);

// SMS routes
app.use('/api/sms', smsRoutes);

// Counseling Workspace routes
app.use('/api/counseling', counselingRoutes);

// WhatsApp routes
app.use('/api/whatsapp', whatsappRoutes);

// Campaign routes (v2 strict module)
app.use('/api/campaigns', campaignV2Routes);

// Dashboard routes
app.use('/api', dashboardRoutes);

// User Management routes
app.use('/api/users', userRoutes);

// Admin routes
app.use('/api/admin', adminRoutes);

// Fees routes
app.use('/api/fees', feesRoutes);

// School setup routes (academic years, classes, sections)
app.use('/api/setup', setupRoutes);

// Import of the school's existing students (school admins)
app.use('/api/student-import', studentImportRoutes);

// Admission pipeline (derived from leads, visits, applications, admissions)
app.use('/api/pipeline', pipelineRoutes);

// Security & Compliance (admins): staff by role, audit log
app.use('/api/security', securityRoutes);

// Admission-owned tasks are intentionally separate from Lead CRM tasks.
app.use('/api/admission-tasks', taskRoutes);



// ============================================================================
// ERROR HANDLING
// ============================================================================

app.use((error, req, res, next) => {
  if (error?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({
      success: false,
      message: 'File too large. Max size is 5MB',
    });
  }

  if (error?.name === 'MulterError') {
    return res.status(400).json({
      success: false,
      message: error.message || 'File upload failed',
    });
  }

  next(error);
});

// 404 Not Found
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found',
    path: req.path,
    method: req.method,
  });
});

// Global error handler
app.use((error, req, res, next) => {
  console.error('❌ [SERVER ERROR]', {
    message: error.message,
    path: req.path,
    method: req.method,
    stack: error.stack,
  });

  res.status(error.statusCode || error.status || 500).json({
    success: false,
    message: error.message || 'Internal Server Error',
    ...(error.details && { details: error.details }),
    ...(process.env.NODE_ENV === 'development' && { stack: error.stack }),
  });
});

export default app;

