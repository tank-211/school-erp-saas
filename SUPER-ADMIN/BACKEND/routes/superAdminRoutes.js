const express = require('express');
const router = express.Router();
const { createLoginLimiter } = require('../utils/loginLimiter');
// Staff login: 10 failed attempts per IP + email, 50 per IP, in 15 minutes
const staffLoginLimiter = createLoginLimiter();
const verifyInternalStaff = require('../src/middleware/verifyInternalStaff');
const verifySuperAdmin = require('../src/middleware/verifySuperAdmin');
const { login } = require('../controllers/superAdminAuthController');
const { listRegistrations, updateRegistrationStatus } = require('../controllers/publicSchoolRegistrationController');
const { getAllSchools, getSchoolById, getStats, createSchool, updateSchool, deleteSchool } = require('../controllers/superAdminSchoolController');
const {
  getSchoolGateway,
  saveSchoolGateway,
  testSchoolGateway,
  disconnectSchoolGateway,
} = require('../controllers/schoolPaymentGatewayController');
const { getAllStaff, createStaff, updateStaff } = require('../controllers/superAdminStaffController');
const {
  getSchoolCommunication,
  saveSchoolCommunication,
  testSchoolCommunication,
  disconnectSchoolCommunication,
} = require('../controllers/schoolCommunicationController');
const { renewSchoolSubscription, getSchoolRenewals } = require('../controllers/superAdminBillingController');
const studentImport = require('../controllers/schoolStudentImportController');
const {
  getAllUsers,
  createUser,
  updateUser,
  deleteUser,
  resetUserPassword,
} = require('../controllers/superAdminUserController');

const {
  getPaymentGateway,
  createPaymentGateway,
  updatePaymentGateway,
  testPaymentGateway,
} = require("../controllers/superAdminPaymentGatewayController");

// Auth (no middleware needed)
router.options('/login', (req, res) => res.sendStatus(204));
router.post('/login', staffLoginLimiter, login);

// Protected routes
router.get('/school-registration-requests', verifyInternalStaff, listRegistrations);
router.patch('/school-registration-requests/:id', verifySuperAdmin, updateRegistrationStatus);
router.options('/stats', (req, res) => res.sendStatus(204));
router.options('/schools/:id/renew', (req, res) => res.sendStatus(204));
router.options('/schools/:id/renewals', (req, res) => res.sendStatus(204));
router.get('/schools', verifyInternalStaff, getAllSchools);
// Changes to schools, subscriptions and school users: super_admin only.
// Other staff roles (support, billing…) can view.
router.post('/schools', verifySuperAdmin, createSchool);
router.get('/schools/:id', verifyInternalStaff, getSchoolById);
// Each school's own Razorpay account: any staff can view, only super admins change it
router.options('/schools/:id/payment-gateway', (req, res) => res.sendStatus(204));
router.options('/schools/:id/payment-gateway/test', (req, res) => res.sendStatus(204));
router.get('/schools/:id/payment-gateway', verifyInternalStaff, getSchoolGateway);
router.put('/schools/:id/payment-gateway', verifySuperAdmin, saveSchoolGateway);
router.post('/schools/:id/payment-gateway/test', verifySuperAdmin, testSchoolGateway);
router.delete('/schools/:id/payment-gateway', verifySuperAdmin, disconnectSchoolGateway);
// Each school's own email, SMS and WhatsApp accounts: any staff can view,
// only super admins change them. Without :channel the routes mean email.
router.options('/schools/:id/communication', (req, res) => res.sendStatus(204));
router.options('/schools/:id/communication/:channel', (req, res) => res.sendStatus(204));
router.options('/schools/:id/communication/:channel/test', (req, res) => res.sendStatus(204));
router.get('/schools/:id/communication', verifyInternalStaff, getSchoolCommunication);
router.put('/schools/:id/communication', verifySuperAdmin, saveSchoolCommunication);
router.post('/schools/:id/communication/test', verifySuperAdmin, testSchoolCommunication);
router.delete('/schools/:id/communication', verifySuperAdmin, disconnectSchoolCommunication);
router.put('/schools/:id/communication/:channel', verifySuperAdmin, saveSchoolCommunication);
router.post('/schools/:id/communication/:channel/test', verifySuperAdmin, testSchoolCommunication);
router.delete('/schools/:id/communication/:channel', verifySuperAdmin, disconnectSchoolCommunication);
// Import of a school's existing students: any staff can look, only super admins change data
for (const path of [
  '/schools/:id/student-import',
  '/schools/:id/student-import/template',
  '/schools/:id/student-import/batches',
  '/schools/:id/student-import/follow-up',
  '/schools/:id/student-import/preview',
  '/schools/:id/student-import/batches/:batchId/undo',
  '/schools/:id/student-import/admissions/:admissionId/class',
  '/schools/:id/student-import/admissions/:admissionId/documents',
]) {
  router.options(path, (req, res) => res.sendStatus(204));
}
router.get('/schools/:id/student-import/template', verifyInternalStaff, studentImport.downloadTemplate);
router.get('/schools/:id/student-import/batches', verifyInternalStaff, studentImport.getBatches);
router.get('/schools/:id/student-import/follow-up', verifyInternalStaff, studentImport.getFollowUp);
router.post('/schools/:id/student-import/preview', verifySuperAdmin, studentImport.previewImport);
router.post('/schools/:id/student-import', verifySuperAdmin, studentImport.runImport);
router.post('/schools/:id/student-import/batches/:batchId/undo', verifySuperAdmin, studentImport.undoImport);
router.patch('/schools/:id/student-import/admissions/:admissionId/class', verifySuperAdmin, studentImport.setClass);
router.post('/schools/:id/student-import/admissions/:admissionId/documents', verifySuperAdmin, studentImport.addDocument);
router.patch('/schools/:id', verifySuperAdmin, updateSchool);
router.delete('/schools/:id', verifySuperAdmin, deleteSchool);
router.get('/stats', verifyInternalStaff, getStats);
router.get('/staff', verifyInternalStaff, getAllStaff);
// Only a super_admin may create platform staff (any role, incl. super_admin)
router.post('/staff', verifySuperAdmin, createStaff);
router.options('/staff/:id', (req, res) => res.sendStatus(204));
// Only a super_admin may change a staff member's role or deactivate them
router.patch('/staff/:id', verifySuperAdmin, updateStaff);
router.post('/schools/:id/renew', verifySuperAdmin, renewSchoolSubscription);
router.get('/schools/:id/renewals', verifyInternalStaff, getSchoolRenewals);
router.get('/users', verifyInternalStaff, getAllUsers);

router.post('/users', verifySuperAdmin, createUser);

router.patch('/users/:id', verifySuperAdmin, updateUser);

router.delete('/users/:id', verifySuperAdmin, deleteUser);

router.post(
  '/users/:id/reset-password',
  verifySuperAdmin,
  resetUserPassword
);

// Payment Gateway
router.get(
  "/payment-gateway",
  verifyInternalStaff,
  getPaymentGateway
);

// Platform payment credentials: super_admin only
router.post(
  "/payment-gateway",
  verifySuperAdmin,
  createPaymentGateway
);

router.patch(
  "/payment-gateway",
  verifySuperAdmin,
  updatePaymentGateway
);

// Writes the gateway status, so super_admin only like the other changes
router.post(
  "/payment-gateway/test",
  verifySuperAdmin,
  testPaymentGateway
);

module.exports = router;
module.exports.staffLoginLimiter = staffLoginLimiter;
