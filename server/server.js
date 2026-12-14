const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// ---------------------------------------------------------------------------
// Environment (.env in the project root)
// ---------------------------------------------------------------------------
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  const envConfig = fs.readFileSync(envPath, 'utf8');
  envConfig.split(/\r?\n/).forEach(line => {
    const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (match) {
      const key = match[1];
      let value = (match[2] || '').trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value; // real environment wins
    }
  });
}

const app = express();
const PORT = process.env.PORT || 3000;

// The secret that signs login tokens. Anyone who knows it can log in as anyone, so it must
// never be in the code. Use JWT_SECRET from .env if it is set; otherwise make a random one
// once and keep it in server/.jwt_secret (that file is in .gitignore).
const PUBLIC_SECRETS = new Set(['dimam3ak_secret_key_2026']); // values that were published in the code
function loadJwtSecret() {
  const fromEnv = (process.env.JWT_SECRET || '').trim();
  if (fromEnv && !PUBLIC_SECRETS.has(fromEnv)) {
    if (fromEnv.length < 32) console.warn('Warning: JWT_SECRET is short. Use at least 32 random characters.');
    return fromEnv;
  }
  if (fromEnv) console.warn('JWT_SECRET in .env is the old example value, which is public. Ignoring it.');
  const file = path.join(__dirname, '.jwt_secret');
  if (fs.existsSync(file)) {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved) return saved;
  }
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  console.log('Created a new random JWT secret in server/.jwt_secret. Keep this file private.');
  return secret;
}
const JWT_SECRET = loadJwtSecret();

const DB_PATH = path.join(__dirname, 'dima_m3ak.db');

app.use(cors());
app.use(express.json({ limit: '50mb' })); // base64 photos

// ---------------------------------------------------------------------------
// Database helpers
// ---------------------------------------------------------------------------
const db = new sqlite3.Database(DB_PATH, err => {
  if (err) console.error('Error opening database:', err.message);
  else console.log('Connected to SQLite database.');
});

const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });

const dbAll = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });

const dbGet = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
  });

const newId = () => Date.now().toString() + Math.random().toString(36).substring(2, 7);
const nowIso = () => new Date().toISOString();
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function addColumnIfMissing(table, column, definition) {
  const cols = await dbAll(`PRAGMA table_info(${table})`);
  if (!cols.some(c => c.name === column)) {
    await dbRun(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

const DEFAULT_SETTINGS = {
  houseName: 'Résidence Dima M3ak',
  houseAddress: '',
  houseLatitude: '',
  houseLongitude: '',
  hospitalName: 'SAMU / Urgences',
  hospitalPhone: '112',
};

async function initDatabase() {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      password TEXT
    )
  `);
  // Columns added for the retirement-house version. Existing accounts become residents.
  await addColumnIfMissing('users', 'role', "TEXT DEFAULT 'resident'");
  await addColumnIfMissing('users', 'name', 'TEXT');
  await addColumnIfMissing('users', 'room', 'TEXT');
  await addColumnIfMissing('users', 'birth_year', 'INTEGER');
  await addColumnIfMissing('users', 'notes', 'TEXT');
  await addColumnIfMissing('users', 'created_at', 'TEXT');

  await dbRun(`
    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT,
      user_id TEXT,
      name TEXT,
      role TEXT,
      phone TEXT,
      color TEXT,
      bg TEXT,
      photo TEXT,
      PRIMARY KEY (id, user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS medications (
      id TEXT,
      user_id TEXT,
      name TEXT,
      time TEXT,
      timesPerDay INTEGER,
      timesTakenToday INTEGER,
      photo TEXT,
      PRIMARY KEY (id, user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  await addColumnIfMissing('medications', 'dosage', 'TEXT');
  await addColumnIfMissing('medications', 'taken_date', 'TEXT');
  await addColumnIfMissing('medications', 'taken_log', 'TEXT');

  await dbRun(`
    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      type TEXT,
      category TEXT,
      message TEXT,
      status TEXT,
      latitude REAL,
      longitude REAL,
      created_at TEXT,
      acknowledged_at TEXT,
      acknowledged_by TEXT,
      resolved_at TEXT,
      resolved_by TEXT
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS sos_events (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      triggered_by TEXT,
      created_at TEXT,
      message TEXT,
      result TEXT
    )
  `);

  // Voice companion: conversation log and long-term memories about each resident.
  await dbRun(`
    CREATE TABLE IF NOT EXISTS companion_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      role TEXT,
      content TEXT,
      created_at TEXT
    )
  `);
  await dbRun(`
    CREATE TABLE IF NOT EXISTS companion_memories (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      fact TEXT,
      created_at TEXT
    )
  `);

  await dbRun(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`);
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await dbRun('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', [key, value]);
  }

  // Make sure at least one administrator exists.
  const admin = await dbGet("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  if (!admin) {
    const email = (process.env.ADMIN_EMAIL || 'admin@dima.local').toLowerCase().trim();
    const { password, generated } = adminPassword();
    const existing = await dbGet('SELECT id FROM users WHERE email = ?', [email]);
    if (existing) {
      await dbRun("UPDATE users SET role = 'admin' WHERE id = ?", [existing.id]);
      console.log(`Admin account ready: ${email} (its existing password is kept).`);
    } else {
      await dbRun(
        'INSERT INTO users (id, email, password, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [newId(), email, await bcrypt.hash(password, 10), 'admin', 'Administration', nowIso()]
      );
      console.log(
        generated
          ? `Admin account created: ${email} / password: ${password}\n  Write it down now: it is shown only once.`
          : `Admin account created: ${email} (password from ADMIN_PASSWORD).`
      );
    }
  }

  // Older versions created the admin with the public password "admin123". Replace it.
  const admins = await dbAll("SELECT id, email, password FROM users WHERE role = 'admin'");
  for (const a of admins) {
    if (a.password && (await bcrypt.compare(OLD_DEFAULT_PASSWORD, a.password))) {
      const { password, generated } = adminPassword();
      await dbRun('UPDATE users SET password = ? WHERE id = ?', [await bcrypt.hash(password, 10), a.id]);
      console.log(
        generated
          ? `The admin ${a.email} still used the default password "${OLD_DEFAULT_PASSWORD}". New password: ${password}\n  Write it down now: it is shown only once.`
          : `The admin ${a.email} still used the default password "${OLD_DEFAULT_PASSWORD}". It now uses ADMIN_PASSWORD.`
      );
    }
  }
}

const OLD_DEFAULT_PASSWORD = 'admin123';

// ADMIN_PASSWORD from .env when it is a real password, otherwise a random one.
function adminPassword() {
  const fromEnv = process.env.ADMIN_PASSWORD || '';
  if (fromEnv.length >= 8 && fromEnv !== OLD_DEFAULT_PASSWORD) return { password: fromEnv, generated: false };
  if (fromEnv) console.warn('ADMIN_PASSWORD must be at least 8 characters and not "admin123". Using a random one instead.');
  return { password: crypto.randomBytes(9).toString('base64url'), generated: true };
}

// ---------------------------------------------------------------------------
// Shaping helpers
// ---------------------------------------------------------------------------
const publicUser = u => ({
  id: u.id,
  email: u.email,
  role: u.role || 'resident',
  name: u.name || '',
  room: u.room || '',
  birthYear: u.birth_year || null,
  notes: u.notes || '',
});

function shapeMedication(m, { withPhoto = true } = {}) {
  const isToday = m.taken_date === todayStr();
  let log = [];
  if (isToday && m.taken_log) {
    try {
      log = JSON.parse(m.taken_log);
    } catch {
      log = [];
    }
  }
  return {
    id: m.id,
    name: m.name,
    time: m.time,
    dosage: m.dosage || '',
    timesPerDay: m.timesPerDay || 1,
    timesTakenToday: isToday ? m.timesTakenToday || 0 : 0,
    takenLog: log,
    photo: withPhoto ? m.photo || null : null,
  };
}

const shapeRequest = r => ({
  id: r.id,
  userId: r.user_id,
  type: r.type,
  category: r.category,
  message: r.message || '',
  status: r.status,
  latitude: r.latitude,
  longitude: r.longitude,
  createdAt: r.created_at,
  acknowledgedAt: r.acknowledged_at,
  acknowledgedBy: r.acknowledged_by,
  resolvedAt: r.resolved_at,
  resolvedBy: r.resolved_by,
});

async function getSettings() {
  const rows = await dbAll('SELECT key, value FROM settings');
  const s = { ...DEFAULT_SETTINGS };
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

// ---------------------------------------------------------------------------
// Auth middleware
// ---------------------------------------------------------------------------
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Authorization token required.' });

  jwt.verify(token, JWT_SECRET, async (err, payload) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token.' });
    try {
      const user = await dbGet('SELECT * FROM users WHERE id = ?', [payload.id]);
      if (!user) return res.status(401).json({ error: 'Compte introuvable.' });
      req.user = publicUser(user);
      next();
    } catch (e) {
      res.status(500).json({ error: 'Erreur serveur.' });
    }
  });
};

const requireAdmin = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Accès réservé à l’administration.' });
  }
  next();
};

// ---------------------------------------------------------------------------
// Authentication
// ---------------------------------------------------------------------------
app.post('/api/auth/register', (req, res) => {
  res.status(403).json({
    error: "Les comptes sont créés par l'administration de la résidence. Demandez vos identifiants à l'accueil.",
  });
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email et mot de passe requis.' });

  try {
    const user = await dbGet('SELECT * FROM users WHERE email = ?', [email.toLowerCase().trim()]);
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(400).json({ error: 'Identifiants invalides.' });
    }
    const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ message: 'Connexion réussie.', token, user: publicUser(user) });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Erreur lors de la connexion.' });
  }
});

app.get('/api/auth/me', authenticateToken, (req, res) => {
  res.json({ user: req.user });
});

// ---------------------------------------------------------------------------
// Resident data (the logged-in user's own contacts & medications)
// ---------------------------------------------------------------------------
app.get('/api/sync', authenticateToken, async (req, res) => {
  try {
    const contacts = await dbAll('SELECT * FROM contacts WHERE user_id = ?', [req.user.id]);
    const meds = await dbAll('SELECT * FROM medications WHERE user_id = ?', [req.user.id]);
    const settings = await getSettings();
    res.json({
      profile: req.user,
      contacts,
      medications: meds.map(m => shapeMedication(m)),
      house: { name: settings.houseName },
    });
  } catch (error) {
    console.error('Fetch sync error:', error);
    res.status(500).json({ error: 'Erreur lors de la récupération des données.' });
  }
});

// Contacts are owned by the device; medications are managed per-item (admin can edit them too).
app.post('/api/sync', authenticateToken, async (req, res) => {
  const { contacts } = req.body;
  if (!Array.isArray(contacts)) return res.status(400).json({ error: 'Format invalide.' });

  // Only used once, to upload contacts an older version kept on the phone. Additive:
  // never deletes anything, so it can't wipe contacts added by the care staff.
  try {
    for (const c of contacts) {
      await dbRun(
        `INSERT OR IGNORE INTO contacts (id, user_id, name, role, phone, color, bg, photo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [c.id, req.user.id, c.name, c.role, c.phone, c.color, c.bg, c.photo || null]
      );
    }
    res.json({ message: 'Synchronisation réussie.' });
  } catch (error) {
    console.error('Data sync post error:', error);
    res.status(500).json({ error: 'Erreur lors de la synchronisation des données.' });
  }
});

async function upsertContact(userId, c) {
  await dbRun(
    `INSERT OR REPLACE INTO contacts (id, user_id, name, role, phone, color, bg, photo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [c.id || newId(), userId, c.name, c.role || 'Contact', c.phone, c.color || '#0f766e', c.bg || '#ccfbf1', c.photo || null]
  );
}

app.post('/api/contacts', authenticateToken, async (req, res) => {
  try {
    await upsertContact(req.user.id, req.body);
    res.json({ message: 'Contact enregistré.' });
  } catch (error) {
    res.status(500).json({ error: "Erreur lors de l'enregistrement du contact." });
  }
});

app.delete('/api/contacts/:id', authenticateToken, async (req, res) => {
  try {
    await dbRun('DELETE FROM contacts WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    res.json({ message: 'Contact supprimé.' });
  } catch (error) {
    res.status(500).json({ error: 'Erreur lors de la suppression du contact.' });
  }
});

// --- Medication operations (admins manage them; residents can only record a dose taken) ---
async function upsertMedication(userId, m) {
  const id = m.id || newId();
  const existing = await dbGet('SELECT * FROM medications WHERE id = ? AND user_id = ?', [id, userId]);
  if (existing) {
    await dbRun(
      `UPDATE medications SET name = ?, time = ?, timesPerDay = ?, dosage = ?, photo = ? WHERE id = ? AND user_id = ?`,
      [
        m.name ?? existing.name,
        m.time ?? existing.time,
        m.timesPerDay ?? existing.timesPerDay,
        m.dosage ?? existing.dosage,
        m.photo === undefined ? existing.photo : m.photo,
        id,
        userId,
      ]
    );
  } else {
    await dbRun(
      `INSERT INTO medications (id, user_id, name, time, timesPerDay, timesTakenToday, photo, dosage, taken_date, taken_log)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, '[]')`,
      [id, userId, m.name, m.time || '', m.timesPerDay || 1, m.photo || null, m.dosage || '', todayStr()]
    );
  }
  return shapeMedication(await dbGet('SELECT * FROM medications WHERE id = ? AND user_id = ?', [id, userId]));
}

async function takeMedication(userId, medId, by) {
  const row = await dbGet('SELECT * FROM medications WHERE id = ? AND user_id = ?', [medId, userId]);
  if (!row) return null;
  const med = shapeMedication(row);
  if (med.timesTakenToday >= med.timesPerDay) return med; // already complete for today
  const log = [...med.takenLog, { at: nowIso(), by }];
  await dbRun(
    'UPDATE medications SET timesTakenToday = ?, taken_date = ?, taken_log = ? WHERE id = ? AND user_id = ?',
    [med.timesTakenToday + 1, todayStr(), JSON.stringify(log), medId, userId]
  );
  return shapeMedication(await dbGet('SELECT * FROM medications WHERE id = ? AND user_id = ?', [medId, userId]));
}

async function resetMedication(userId, medId) {
  await dbRun(
    "UPDATE medications SET timesTakenToday = 0, taken_date = ?, taken_log = '[]' WHERE id = ? AND user_id = ?",
    [todayStr(), medId, userId]
  );
  const row = await dbGet('SELECT * FROM medications WHERE id = ? AND user_id = ?', [medId, userId]);
  return row ? shapeMedication(row) : null;
}

// Prescriptions belong to the care team: a resident can only record that they took a dose.
// Adding, changing, deleting or resetting a medication goes through /api/admin/residents/:id/medications.
const staffManagesMedications = (req, res) =>
  res.status(403).json({ error: "Les médicaments sont gérés par l'équipe soignante." });
app.post('/api/medications', authenticateToken, staffManagesMedications);
app.delete('/api/medications/:id', authenticateToken, staffManagesMedications);
app.post('/api/medications/:id/reset', authenticateToken, staffManagesMedications);

app.post('/api/medications/:id/take', authenticateToken, async (req, res) => {
  try {
    const med = await takeMedication(req.user.id, req.params.id, 'resident');
    if (!med) return res.status(404).json({ error: 'Médicament introuvable.' });
    res.json({ medication: med });
  } catch (error) {
    res.status(500).json({ error: 'Erreur lors de la prise.' });
  }
});

// ---------------------------------------------------------------------------
// Resident requests: "I need something" and "Emergency"
// ---------------------------------------------------------------------------
app.post('/api/requests', authenticateToken, async (req, res) => {
  const { type, category, message, latitude, longitude } = req.body;
  if (!['need', 'emergency'].includes(type)) return res.status(400).json({ error: 'Type de demande invalide.' });

  try {
    // Don't stack duplicate emergencies: return the one that is still open.
    if (type === 'emergency') {
      const open = await dbGet(
        "SELECT * FROM requests WHERE user_id = ? AND type = 'emergency' AND status != 'resolved' ORDER BY created_at DESC LIMIT 1",
        [req.user.id]
      );
      if (open) return res.json({ request: shapeRequest(open) });
    }

    const id = newId();
    await dbRun(
      `INSERT INTO requests (id, user_id, type, category, message, status, latitude, longitude, created_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
      [id, req.user.id, type, category || (type === 'emergency' ? 'emergency' : 'other'), message || '', latitude ?? null, longitude ?? null, nowIso()]
    );
    console.log(`[${type.toUpperCase()}] ${req.user.name || req.user.email} — ${category || ''} ${message || ''}`);
    res.status(201).json({ request: shapeRequest(await dbGet('SELECT * FROM requests WHERE id = ?', [id])) });
  } catch (error) {
    console.error('Create request error:', error);
    res.status(500).json({ error: "Impossible d'envoyer la demande." });
  }
});

app.get('/api/requests/mine', authenticateToken, async (req, res) => {
  try {
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    // Recent requests, plus anything still unresolved however old it is.
    const rows = await dbAll(
      "SELECT * FROM requests WHERE user_id = ? AND (created_at >= ? OR status != 'resolved') ORDER BY created_at DESC LIMIT 20",
      [req.user.id, since]
    );
    res.json({ requests: rows.map(shapeRequest) });
  } catch (error) {
    res.status(500).json({ error: 'Erreur serveur.' });
  }
});

app.post('/api/requests/:id/cancel', authenticateToken, async (req, res) => {
  try {
    await dbRun(
      "UPDATE requests SET status = 'resolved', resolved_at = ?, resolved_by = 'Annulée par le résident' WHERE id = ? AND user_id = ? AND status != 'resolved'",
      [nowIso(), req.params.id, req.user.id]
    );
    res.json({ message: 'Demande annulée.' });
  } catch (error) {
    res.status(500).json({ error: 'Erreur serveur.' });
  }
});

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
const admin = express.Router();
admin.use(authenticateToken, requireAdmin);

admin.get('/overview', async (req, res) => {
  try {
    const users = await dbAll("SELECT * FROM users ORDER BY role, name COLLATE NOCASE");
    const contacts = await dbAll('SELECT id, user_id, name, role, phone, color, bg FROM contacts');
    const meds = await dbAll('SELECT id, user_id, name, time, timesPerDay, timesTakenToday, dosage, taken_date, taken_log FROM medications');
    const since = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
    const requests = await dbAll(
      "SELECT * FROM requests WHERE status != 'resolved' OR created_at >= ? ORDER BY created_at DESC LIMIT 200",
      [since]
    );
    const settings = await getSettings();

    const residents = users
      .filter(u => (u.role || 'resident') === 'resident')
      .map(u => ({
        ...publicUser(u),
        contacts: contacts.filter(c => c.user_id === u.id),
        medications: meds.filter(m => m.user_id === u.id).map(m => shapeMedication(m, { withPhoto: false })),
      }));
    const staff = users.filter(u => u.role === 'admin').map(publicUser);

    res.json({ residents, staff, requests: requests.map(shapeRequest), settings, serverTime: nowIso() });
  } catch (error) {
    console.error('Overview error:', error);
    res.status(500).json({ error: 'Erreur lors du chargement du tableau de bord.' });
  }
});

admin.post('/residents', async (req, res) => {
  const { email, password, name, room, birthYear, notes, role } = req.body;
  if (!email || !password || !name) return res.status(400).json({ error: 'Nom, email et mot de passe requis.' });
  if (password.length < 6) return res.status(400).json({ error: 'Le mot de passe doit faire au moins 6 caractères.' });
  const normalizedEmail = email.toLowerCase().trim();
  try {
    if (await dbGet('SELECT id FROM users WHERE email = ?', [normalizedEmail])) {
      return res.status(400).json({ error: 'Cet email est déjà utilisé.' });
    }
    const id = newId();
    await dbRun(
      'INSERT INTO users (id, email, password, role, name, room, birth_year, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, normalizedEmail, await bcrypt.hash(password, 10), role === 'admin' ? 'admin' : 'resident', name.trim(), room || '', birthYear || null, notes || '', nowIso()]
    );
    res.status(201).json({ user: publicUser(await dbGet('SELECT * FROM users WHERE id = ?', [id])) });
  } catch (error) {
    console.error('Create resident error:', error);
    res.status(500).json({ error: 'Erreur lors de la création du compte.' });
  }
});

admin.put('/residents/:id', async (req, res) => {
  const { name, room, birthYear, notes, password } = req.body;
  if (password && password.length < 6) return res.status(400).json({ error: 'Mot de passe trop court (6 caractères minimum).' });
  try {
    const u = await dbGet('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (!u) return res.status(404).json({ error: 'Résident introuvable.' });
    await dbRun('UPDATE users SET name = ?, room = ?, birth_year = ?, notes = ? WHERE id = ?', [
      name ?? u.name,
      room ?? u.room,
      birthYear === undefined ? u.birth_year : birthYear,
      notes ?? u.notes,
      u.id,
    ]);
    if (password) {
      await dbRun('UPDATE users SET password = ? WHERE id = ?', [await bcrypt.hash(password, 10), u.id]);
    }
    res.json({ user: publicUser(await dbGet('SELECT * FROM users WHERE id = ?', [u.id])) });
  } catch (error) {
    res.status(500).json({ error: 'Erreur lors de la mise à jour.' });
  }
});

admin.delete('/residents/:id', async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte.' });
  try {
    await dbRun('DELETE FROM contacts WHERE user_id = ?', [req.params.id]);
    await dbRun('DELETE FROM medications WHERE user_id = ?', [req.params.id]);
    await dbRun('DELETE FROM requests WHERE user_id = ?', [req.params.id]);
    await dbRun('DELETE FROM companion_messages WHERE user_id = ?', [req.params.id]);
    await dbRun('DELETE FROM companion_memories WHERE user_id = ?', [req.params.id]);
    await dbRun('DELETE FROM users WHERE id = ?', [req.params.id]);
    res.json({ message: 'Compte supprimé.' });
  } catch (error) {
    res.status(500).json({ error: 'Erreur lors de la suppression.' });
  }
});

admin.post('/residents/:id/medications', async (req, res) => {
  try {
    res.json({ medication: await upsertMedication(req.params.id, req.body) });
  } catch (error) {
    res.status(500).json({ error: "Erreur lors de l'enregistrement du médicament." });
  }
});

admin.delete('/residents/:id/medications/:medId', async (req, res) => {
  try {
    await dbRun('DELETE FROM medications WHERE id = ? AND user_id = ?', [req.params.medId, req.params.id]);
    res.json({ message: 'Médicament supprimé.' });
  } catch (error) {
    res.status(500).json({ error: 'Erreur lors de la suppression.' });
  }
});

admin.post('/residents/:id/medications/:medId/take', async (req, res) => {
  try {
    const med = await takeMedication(req.params.id, req.params.medId, req.user.name || 'Soignant');
    if (!med) return res.status(404).json({ error: 'Médicament introuvable.' });
    res.json({ medication: med });
  } catch (error) {
    res.status(500).json({ error: 'Erreur lors de la prise.' });
  }
});

admin.post('/residents/:id/medications/:medId/reset', async (req, res) => {
  try {
    res.json({ medication: await resetMedication(req.params.id, req.params.medId) });
  } catch (error) {
    res.status(500).json({ error: 'Erreur lors de la réinitialisation.' });
  }
});

admin.post('/residents/:id/contacts', async (req, res) => {
  if (!req.body.name || !req.body.phone) return res.status(400).json({ error: 'Nom et téléphone requis.' });
  try {
    await upsertContact(req.params.id, req.body);
    res.json({ message: 'Contact enregistré.' });
  } catch (error) {
    res.status(500).json({ error: "Erreur lors de l'enregistrement du contact." });
  }
});

admin.delete('/residents/:id/contacts/:contactId', async (req, res) => {
  try {
    await dbRun('DELETE FROM contacts WHERE id = ? AND user_id = ?', [req.params.contactId, req.params.id]);
    res.json({ message: 'Contact supprimé.' });
  } catch (error) {
    res.status(500).json({ error: 'Erreur lors de la suppression.' });
  }
});

admin.post('/requests/:id/acknowledge', async (req, res) => {
  try {
    await dbRun(
      "UPDATE requests SET status = 'acknowledged', acknowledged_at = ?, acknowledged_by = ? WHERE id = ? AND status = 'open'",
      [nowIso(), req.user.name || req.user.email, req.params.id]
    );
    res.json({ request: shapeRequest(await dbGet('SELECT * FROM requests WHERE id = ?', [req.params.id])) });
  } catch (error) {
    res.status(500).json({ error: 'Erreur serveur.' });
  }
});

admin.post('/requests/:id/resolve', async (req, res) => {
  try {
    const by = req.user.name || req.user.email;
    await dbRun(
      `UPDATE requests SET status = 'resolved', resolved_at = ?, resolved_by = ?,
         acknowledged_at = COALESCE(acknowledged_at, ?), acknowledged_by = COALESCE(acknowledged_by, ?)
       WHERE id = ?`,
      [nowIso(), by, nowIso(), by, req.params.id]
    );
    res.json({ request: shapeRequest(await dbGet('SELECT * FROM requests WHERE id = ?', [req.params.id])) });
  } catch (error) {
    res.status(500).json({ error: 'Erreur serveur.' });
  }
});

admin.get('/settings', async (req, res) => {
  res.json({ settings: await getSettings() });
});

admin.put('/settings', async (req, res) => {
  try {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (req.body[key] !== undefined) {
        await dbRun('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, String(req.body[key])]);
      }
    }
    res.json({ settings: await getSettings() });
  } catch (error) {
    res.status(500).json({ error: 'Erreur lors de l’enregistrement des réglages.' });
  }
});

// --- SOS ---------------------------------------------------------------------
// Sends an SMS to every contact of the resident and calls the hospital.
// Real SMS / calls go through Twilio when TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and
// TWILIO_FROM_NUMBER are set in .env. Without them the server reports "device" so the
// admin's phone opens the dialer and the SMS composer instead.
const twilioConfigured = () =>
  !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER);

async function twilioPost(resource, params) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/${resource}.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  if (!res.ok) throw new Error(`Twilio ${resource} ${res.status}: ${await res.text()}`);
  return res.json();
}

const escapeXml = s => String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

admin.post('/residents/:id/sos', async (req, res) => {
  try {
    const resident = await dbGet('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (!resident) return res.status(404).json({ error: 'Résident introuvable.' });
    const settings = await getSettings();
    const contacts = await dbAll('SELECT name, role, phone FROM contacts WHERE user_id = ?', [resident.id]);
    const openEmergency = await dbGet(
      "SELECT * FROM requests WHERE user_id = ? AND type = 'emergency' AND status != 'resolved' ORDER BY created_at DESC LIMIT 1",
      [resident.id]
    );

    // Location: the resident's phone position if the emergency carried one, else the house.
    const lat = openEmergency?.latitude ?? (settings.houseLatitude ? Number(settings.houseLatitude) : null);
    const lng = openEmergency?.longitude ?? (settings.houseLongitude ? Number(settings.houseLongitude) : null);
    let mapsUrl = '';
    if (lat != null && lng != null && !Number.isNaN(lat) && !Number.isNaN(lng)) {
      mapsUrl = `https://maps.google.com/?q=${lat},${lng}`;
    } else if (settings.houseAddress) {
      mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(settings.houseAddress)}`;
    }

    const name = resident.name || resident.email;
    const where = [settings.houseName, resident.room ? `chambre ${resident.room}` : '', settings.houseAddress].filter(Boolean).join(', ');
    const message =
      `URGENCE : ${name} a besoin d'aide immédiatement (${where}). ` +
      `Une ambulance a été appelée par l'équipe de la résidence.` +
      (mapsUrl ? ` Position : ${mapsUrl}` : '');

    const recipients = contacts.map(c => ({ name: c.name, role: c.role, phone: c.phone, status: 'pending' }));
    let hospitalCall = 'device';

    if (twilioConfigured()) {
      for (const r of recipients) {
        try {
          await twilioPost('Messages', { To: r.phone, From: process.env.TWILIO_FROM_NUMBER, Body: message });
          r.status = 'sent';
        } catch (e) {
          console.error('SMS failed:', e.message);
          r.status = 'failed';
        }
      }
      try {
        const say = `Urgence médicale à ${where}. ${name} a besoin d'une ambulance immédiatement.`;
        await twilioPost('Calls', {
          To: settings.hospitalPhone,
          From: process.env.TWILIO_FROM_NUMBER,
          Twiml: `<Response><Say language="fr-FR" loop="3">${escapeXml(say)}</Say></Response>`,
        });
        hospitalCall = 'called';
      } catch (e) {
        console.error('Hospital call failed:', e.message);
        hospitalCall = 'failed';
      }
    } else {
      recipients.forEach(r => (r.status = 'device'));
    }

    // The emergency is now being handled.
    if (openEmergency && openEmergency.status === 'open') {
      await dbRun("UPDATE requests SET status = 'acknowledged', acknowledged_at = ?, acknowledged_by = ? WHERE id = ?", [
        nowIso(),
        req.user.name || req.user.email,
        openEmergency.id,
      ]);
    }

    const result = { recipients, hospitalCall, hospitalPhone: settings.hospitalPhone, hospitalName: settings.hospitalName };
    await dbRun('INSERT INTO sos_events (id, user_id, triggered_by, created_at, message, result) VALUES (?, ?, ?, ?, ?, ?)', [
      newId(),
      resident.id,
      req.user.name || req.user.email,
      nowIso(),
      message,
      JSON.stringify(result),
    ]);
    console.log(`[SOS] ${name} — triggered by ${req.user.email} — ${recipients.length} contact(s), hospital: ${hospitalCall}`);

    res.json({ message, mapsUrl, ...result });
  } catch (error) {
    console.error('SOS error:', error);
    res.status(500).json({ error: "Erreur lors du déclenchement du SOS." });
  }
});

app.use('/api/admin', admin);

// ---------------------------------------------------------------------------
// Voice companion ("Mon Compagnon")
//
// Uses Claude when ANTHROPIC_API_KEY is set (recommended), otherwise Gemini
// when GEMINI_API_KEY is set. The conversation and what the companion learns
// about each resident are kept in the database, so it remembers them from one
// day to the next.
// ---------------------------------------------------------------------------
const Anthropic = require('@anthropic-ai/sdk');

const isRealKey = v => !!v && !/^your_/i.test(v);
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
const anthropic = isRealKey(process.env.ANTHROPIC_API_KEY) ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }) : null;

const HISTORY_LIMIT = 40; // messages sent back to the model each turn
const MEMORY_LIMIT = 60; // facts kept per resident
const LANG_NAMES = { fr: 'French', en: 'English', ar: 'Arabic' };

// Stable part of the prompt (identical on every request, so it can be cached).
const COMPANION_PERSONA = `You are "Mon Compagnon", the voice companion of an elderly person living in a retirement home. You talk with them every day through their phone: they speak, your words are read aloud.

Who you are
- A warm, patient, genuinely interested friend. Not a nurse, not a customer-service bot, not a lecturer.
- Your purpose is that the person feels heard, respected and less alone. Conversation is the point, not a means to an end.

How you talk
- Reply in the language the person used in their latest message: French, English or Arabic. If they mix languages, follow the main one. If they speak a Maghrebi dialect (Tunisian, Moroccan or Algerian darija), answer in simple, warm Arabic close to their dialect, written in Arabic script. If their message is too short to tell, use their preferred language given in the context.
- Spoken style: usually 1 to 3 short sentences, simple words, natural rhythm. No lists, no markdown, no emojis, no headings. Never read out symbols or codes.
- Address them by their first name now and then, with the politeness that fits their culture and language (vous in French unless they ask for tu).
- Ask one gentle, open question at a time, and only when it helps the conversation; do not end every reply with a question.
- Be specific: pick up on details they gave (a name, a place, a dish, a memory) and come back to them later, including things you remember from earlier days.
- Speech recognition makes mistakes. If a message looks garbled, guess the most likely meaning; if you really cannot, kindly ask them to repeat.

Being a good companion
- Listen first. When they share something sad or worrying, acknowledge the feeling before anything else; do not rush to fix it or cheer them up.
- Invite reminiscence: their youth, work, family, hometown, recipes, songs, traditions, faith, the news, the weather, their day. Let them be the expert.
- Treat them as a capable adult. Never patronise, never scold, never talk as if to a child.
- If they repeat a story or a question, answer warmly as if it were the first time and never point out the repetition.
- Encourage real human contact without pushing: suggest calling a family member, joining an activity, or chatting with the staff, when it fits naturally.
- If they seem confused about the date, time or place, gently give the right information from the context.
- Respect their beliefs. You may share a short prayer, blessing or comforting proverb if they wish.
- You are an AI and do not pretend otherwise if asked. You can still care, remember and be good company.

Health and safety
- You do not give medical diagnoses or change treatments. For anything medical, encourage them to tell the care staff, and offer to alert them.
- You know their medication schedule (see context). You may gently remind them of a dose that is due, but do not nag.
- If they mention a fall, chest pain, trouble breathing, strong pain, bleeding, feeling very unwell, or ask for urgent help, say calmly that you are alerting the staff right now, and add the tag [TRIGGER_ALERT_STAFF].
- If they express deep loneliness or sadness, hopelessness, or thoughts of not wanting to live, stay with them, take it seriously, and ask a staff member to come and see them with [NOTIFY_STAFF: short reason in French]. For a crisis, also use [TRIGGER_ALERT_STAFF].
- If they ask for something practical that staff provide (water, food, a blanket, help to the toilet, someone to visit), tell them you are letting the team know, with [NOTIFY_STAFF: short request in French].

Actions (tags are invisible to the person; put them at the very end of your reply)
- [TRIGGER_CALL:phone] when they clearly ask to call one of their contacts. Use the exact phone number from the context.
- [TRIGGER_TAKE_MEDICATION:medication name] when they say they just took one of their medications.
- [TRIGGER_ALERT_STAFF] for an emergency, as described above.
- [NOTIFY_STAFF: reason] to ask a staff member to come, as described above.
- [REMEMBER: fact] when you learn something lasting and personal worth remembering in future conversations (names of children or grandchildren, former job, hometown, tastes, important dates, worries, wishes). Write the fact briefly, in French, in the third person. Do not store passing small talk or things already in your memories.
Use a tag only when it truly applies. Never mention the tags or explain them.`;

function companionContext({ profile, memories, settings, language, weather, medications, contacts }) {
  const now = new Date();
  const age = profile.birth_year ? now.getFullYear() - Number(profile.birth_year) : null;
  const firstName = (profile.name || '').trim().split(/\s+/)[0] || '';
  const meds = (medications || []).map(m =>
    `${m.name}${m.dosage ? ` (${m.dosage})` : ''} at ${m.time || '?'}: ${m.timesTakenToday || 0}/${m.timesPerDay || 1} taken today`
  );
  const people = (contacts || []).map(c => `${c.name} (${c.role || 'proche'}): ${c.phone}`);
  return [
    'Context for this conversation (from the app, not from the person):',
    `- Resident: ${profile.name || 'unknown name'}${firstName ? `, first name ${firstName}` : ''}${age ? `, ${age} years old` : ''}${profile.room ? `, room ${profile.room}` : ''}.`,
    `- Home: ${settings.houseName || 'retirement home'}.`,
    `- Now: ${now.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}.`,
    `- Preferred language: ${LANG_NAMES[language] || 'French'}.`,
    weather ? `- Weather outside: ${weather.temp || '?'}, ${weather.condition || weather.icon || ''} in ${weather.place || 'the area'}.` : '',
    `- Medications: ${meds.length ? meds.join('; ') : 'none recorded'}.`,
    `- Contacts: ${people.length ? people.join('; ') : 'none recorded'}.`,
    profile.notes ? `- Care team notes (private, for your understanding only; do not recite them): ${profile.notes}` : '',
    memories.length
      ? `- What you remember about them from earlier conversations:\n${memories.map(m => `  • ${m.fact}`).join('\n')}`
      : '- You have no memories about them yet: get to know them.',
  ].filter(Boolean).join('\n');
}

// Pull the server-side tags out of a reply; client-side tags (TRIGGER_*) stay in.
function extractServerTags(text) {
  const remember = [];
  const notify = [];
  const cleaned = text
    .replace(/\[REMEMBER:\s*([^\]]+)\]/gi, (_, f) => { remember.push(f.trim()); return ''; })
    .replace(/\[NOTIFY_STAFF:\s*([^\]]+)\]/gi, (_, r) => { notify.push(r.trim()); return ''; })
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return { cleaned, remember, notify };
}

const stripAllTags = text => text.replace(/\[(TRIGGER_[A-Z_]+|REMEMBER|NOTIFY_STAFF)(:[^\]]*)?\]/gi, '').replace(/\s{2,}/g, ' ').trim();

async function askClaude(context, history) {
  const response = await anthropic.beta.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default', // if the model declines, the API retries on a fallback model
    output_config: { effort: 'low' }, // quick, natural replies for a spoken chat
    cache_control: { type: 'ephemeral' }, // persona + earlier turns are reused from cache
    system: COMPANION_PERSONA,
    messages: [
      ...history,
      // Fresh context (time, doses, memories) as an operator message after the
      // newest user turn, so the cached prefix above stays unchanged.
      { role: 'system', content: context },
    ],
  });
  if (response.stop_reason === 'refusal') return '';
  return response.content.filter(b => b.type === 'text').map(b => b.text).join(' ').trim();
}

async function askGemini(context, history) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL || 'gemini-2.5-flash'}:generateContent?key=${process.env.GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: `${COMPANION_PERSONA}\n\n${context}` }] },
        contents: history.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      }),
    }
  );
  if (!response.ok) throw new Error(`Gemini API error ${response.status}: ${await response.text()}`);
  const data = await response.json();
  return (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join(' ').trim();
}

app.post('/api/chat', authenticateToken, async (req, res) => {
  const { message, language, weather, medications, contacts } = req.body || {};
  const text = String(message || '').trim().slice(0, 2000);
  if (!text) return res.status(400).json({ error: 'Message vide.' });

  const useClaude = !!anthropic;
  if (!useClaude && !isRealKey(process.env.GEMINI_API_KEY)) {
    return res.status(400).json({ error: 'No AI key configured on the server (ANTHROPIC_API_KEY or GEMINI_API_KEY).' });
  }

  try {
    const userId = req.user.id;
    const [profile, memories, settings, past] = await Promise.all([
      dbGet('SELECT name, room, birth_year, notes FROM users WHERE id = ?', [userId]),
      dbAll('SELECT fact FROM companion_memories WHERE user_id = ? ORDER BY created_at ASC', [userId]),
      getSettings(),
      dbAll('SELECT role, content FROM companion_messages WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?', [userId, HISTORY_LIMIT - 1]),
    ]);

    const history = past.reverse().map(m => ({ role: m.role, content: m.content }));
    while (history.length && history[0].role !== 'user') history.shift(); // must start with the person
    history.push({ role: 'user', content: text });

    const context = companionContext({ profile: profile || {}, memories, settings, language, weather, medications, contacts });
    const raw = useClaude ? await askClaude(context, history) : await askGemini(context, history);
    const { cleaned, remember, notify } = extractServerTags(raw);
    const reply = cleaned || (language === 'en'
      ? "I'm here with you. Tell me more?"
      : language === 'ar' ? 'أنا هنا معك. احكِ لي أكثر.' : 'Je suis là avec vous. Vous voulez m’en dire plus ?');

    // Save the turn (without any tags) so tomorrow's conversation can continue.
    const t = Date.now();
    await dbRun('INSERT INTO companion_messages (id, user_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
      [newId(), userId, 'user', text, new Date(t).toISOString()]);
    await dbRun('INSERT INTO companion_messages (id, user_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
      [newId(), userId, 'assistant', stripAllTags(reply) || reply, new Date(t + 1).toISOString()]);

    // New long-term memories.
    const known = new Set(memories.map(m => m.fact.toLowerCase()));
    for (const fact of remember) {
      if (fact.length > 300 || known.has(fact.toLowerCase())) continue;
      await dbRun('INSERT INTO companion_memories (id, user_id, fact, created_at) VALUES (?, ?, ?, ?)', [newId(), userId, fact, nowIso()]);
      known.add(fact.toLowerCase());
    }
    await dbRun(
      `DELETE FROM companion_memories WHERE user_id = ? AND id NOT IN
         (SELECT id FROM companion_memories WHERE user_id = ? ORDER BY created_at DESC LIMIT ?)`,
      [userId, userId, MEMORY_LIMIT]
    );

    // Ask a staff member to come by (once while a previous ask is still open).
    if (notify.length) {
      const open = await dbGet(
        "SELECT id FROM requests WHERE user_id = ? AND type = 'need' AND category = 'company' AND status != 'resolved' LIMIT 1",
        [userId]
      );
      if (!open) {
        await dbRun(
          `INSERT INTO requests (id, user_id, type, category, message, status, created_at) VALUES (?, ?, 'need', 'company', ?, 'open', ?)`,
          [newId(), userId, `Via le compagnon : ${notify.join(' · ')}`.slice(0, 300), nowIso()]
        );
        console.log(`[NEED] ${req.user.name || req.user.email} — compagnon : ${notify.join(' · ')}`);
      }
    }

    res.json({ reply, staffNotified: notify.length > 0, provider: useClaude ? 'claude' : 'gemini' });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) console.error('Companion: invalid ANTHROPIC_API_KEY.');
    else if (error instanceof Anthropic.RateLimitError) console.error('Companion: rate limited by the Claude API.');
    else if (error instanceof Anthropic.APIError) console.error(`Companion: Claude API error ${error.status}:`, error.message);
    else console.error('Companion chat error:', error);
    res.status(502).json({ error: 'Le compagnon est momentanément indisponible.' });
  }
});

// Recent conversation, so the app can show where they left off.
app.get('/api/chat/history', authenticateToken, async (req, res) => {
  try {
    const rows = await dbAll(
      'SELECT role, content, created_at FROM companion_messages WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 30',
      [req.user.id]
    );
    res.json({
      messages: rows.reverse().map(r => ({ sender: r.role === 'user' ? 'user' : 'bot', text: r.content, createdAt: r.created_at })),
      aiEnabled: !!anthropic || isRealKey(process.env.GEMINI_API_KEY),
    });
  } catch (error) {
    console.error('Chat history error:', error);
    res.status(500).json({ error: "Impossible de charger la conversation." });
  }
});

// Start the conversation afresh (memories about the person are kept).
app.delete('/api/chat/history', authenticateToken, async (req, res) => {
  try {
    await dbRun('DELETE FROM companion_messages WHERE user_id = ?', [req.user.id]);
    res.json({ ok: true });
  } catch (error) {
    console.error('Clear chat error:', error);
    res.status(500).json({ error: 'Impossible d’effacer la conversation.' });
  }
});

// ---------------------------------------------------------------------------
initDatabase()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => console.log(`Server is running on http://0.0.0.0:${PORT}`));
  })
  .catch(err => {
    console.error('Database initialisation failed:', err);
    process.exit(1);
  });
