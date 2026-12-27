const crypto = require('crypto');
const prisma = require('../config/prisma');

let tableReady;
const ensureTable = async () => {
  if (!tableReady) {
    const sql = [
      'CREATE TABLE IF NOT EXISTS school_registration_requests (',
      'id BIGSERIAL PRIMARY KEY,',
      'reference VARCHAR(24) NOT NULL UNIQUE,',
      'school_name VARCHAR(255) NOT NULL,',
      'school_email VARCHAR(150) NOT NULL,',
      'phone VARCHAR(30) NOT NULL,',
      'city VARCHAR(100) NOT NULL,',
      'state VARCHAR(100) NOT NULL,',
      "country VARCHAR(100) NOT NULL DEFAULT 'India',",
      'contact_name VARCHAR(150) NOT NULL,',
      'contact_email VARCHAR(150) NOT NULL,',
      'message TEXT,',
      "status VARCHAR(30) NOT NULL DEFAULT 'pending',",
      'created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),',
      'reviewed_at TIMESTAMPTZ',
      ')'
    ].join(' ');
    tableReady = prisma.$executeRawUnsafe(sql).catch((error) => {
      tableReady = null;
      throw error;
    });
  }
  return tableReady;
};

const clean = (v, max = 255) => String(v || '').trim().slice(0, max);
const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

const createRegistration = async (req, res) => {
  try {
    const body = req.body || {};
    const school_name = clean(body.school_name);
    const school_email = clean(body.school_email, 150).toLowerCase();
    const phone = clean(body.phone, 30);
    const city = clean(body.city, 100);
    const state = clean(body.state, 100);
    const country = clean(body.country, 100) || 'India';
    const contact_name = clean(body.contact_name, 150);
    const contact_email = clean(body.contact_email, 150).toLowerCase();
    const message = clean(body.message, 3000);

    if (!school_name || !school_email || !phone || !city || !state || !contact_name || !contact_email) {
      return res.status(400).json({ error: 'Please complete all required school and contact details.' });
    }
    if (!validEmail(school_email) || !validEmail(contact_email)) {
      return res.status(400).json({ error: 'Please enter valid email addresses.' });
    }
    if (phone.replace(/\D/g, '').length < 8) {
      return res.status(400).json({ error: 'Please enter a valid contact number.' });
    }

    await ensureTable();
    const reference = 'EDX-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const rows = await prisma.$queryRawUnsafe(
      'INSERT INTO school_registration_requests (reference, school_name, school_email, phone, city, state, country, contact_name, contact_email, message) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING reference, status, created_at',
      reference, school_name, school_email, phone, city, state, country, contact_name, contact_email, message || null
    );
    return res.status(201).json({ message: 'Registration request received.', ...rows[0] });
  } catch (error) {
    console.error('Public school registration failed:', error);
    return res.status(500).json({ error: 'Could not submit your request. Please contact acurabizsol272@gmail.com.' });
  }
};

const listRegistrations = async (_req, res) => {
  try {
    await ensureTable();
    const rows = await prisma.$queryRawUnsafe(
      'SELECT id, reference, school_name, school_email, phone, city, state, country, contact_name, contact_email, message, status, created_at, reviewed_at FROM school_registration_requests ORDER BY created_at DESC LIMIT 250'
    );
    return res.json({ registrations: rows.map((row) => ({ ...row, id: String(row.id) })) });
  } catch (error) {
    console.error('List school registrations failed:', error);
    return res.status(500).json({ error: 'Could not load school registration requests.' });
  }
};

const updateRegistrationStatus = async (req, res) => {
  try {
    const id = String(req.params.id || '');
    const status = clean(req.body?.status, 30).toLowerCase();
    if (!/^\d+$/.test(id) || !['pending', 'contacted', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'Invalid registration or status.' });
    }
    await ensureTable();
    const rows = await prisma.$queryRawUnsafe(
      'UPDATE school_registration_requests SET status = $1, reviewed_at = NOW() WHERE id = $2::bigint RETURNING id, reference, status',
      status, id
    );
    if (!rows.length) return res.status(404).json({ error: 'Registration request not found.' });
    return res.json({ registration: { ...rows[0], id: String(rows[0].id) } });
  } catch (error) {
    console.error('Update school registration failed:', error);
    return res.status(500).json({ error: 'Could not update registration request.' });
  }
};

module.exports = { createRegistration, listRegistrations, updateRegistrationStatus };
