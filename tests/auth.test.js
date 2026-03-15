/**
 * FuelBunk Pro — Auth Routes Unit Tests
 * Tests login, employee-login, logout, session check routes with mocked DB.
 */

jest.mock('pg', () => {
  const Pool = jest.fn().mockImplementation(() => ({
    query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    connect: jest.fn(),
    on: jest.fn(),
  }));
  return { Pool };
});

jest.mock('bcrypt', () => ({
  hash: jest.fn().mockResolvedValue('$2b$12$mockhash'),
  compare: jest.fn().mockResolvedValue(true),
}));

const express = require('express');
const request = require('supertest');
const crypto = require('crypto');

// Create a mock db that can be configured per test
function makeDb(overrides = {}) {
  const defaults = {
    getResult: undefined, // for .get() calls
    allResult: [],
    runResult: { lastInsertRowid: 1, changes: 1 },
  };
  const cfg = { ...defaults, ...overrides };

  return {
    prepare: jest.fn().mockReturnValue({
      get: jest.fn().mockResolvedValue(cfg.getResult),
      all: jest.fn().mockResolvedValue(cfg.allResult),
      run: jest.fn().mockResolvedValue(cfg.runResult),
    }),
  };
}

// Build test app with auth routes
function buildAuthApp(db) {
  const app = express();
  app.use(express.json());
  app.set('trust proxy', 1);

  // Mock security module inline
  jest.doMock('../src/security', () => ({
    bruteForceCheck: () => (req, res, next) => {
      req._bruteForceIp = '127.0.0.1';
      next();
    },
    recordLoginAttempt: jest.fn().mockResolvedValue(undefined),
    createSession: jest.fn().mockResolvedValue('mock-token-' + crypto.randomBytes(8).toString('hex')),
    destroySession: jest.fn().mockResolvedValue(undefined),
    auditLog: jest.fn().mockResolvedValue(undefined),
    requireRole: (...roles) => (req, res, next) => next(),
    inputSanitizerMiddleware: (req, res, next) => next(),
    authMiddleware: () => (req, res, next) => next(),
  }));

  jest.doMock('../src/schema', () => ({
    hashPassword: jest.fn().mockResolvedValue('$2b$12$mock'),
    verifyPassword: jest.fn().mockResolvedValue(true),
    pool: { query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }) },
    initDatabase: jest.fn(),
  }));

  const authRoutes = require('../src/auth');
  app.use('/api/auth', authRoutes(db));
  return app;
}

describe('POST /api/auth/login', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  test('returns 400 when credentials are missing', async () => {
    const db = makeDb();
    const app = buildAuthApp(db);
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin' }); // missing password and tenantId
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/missing/i);
  });

  test('returns 404 when tenant not found', async () => {
    // Simulate tenant not found (first .get() returns undefined)
    const db = makeDb({ getResult: undefined });
    const app = buildAuthApp(db);
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'pass', tenantId: 'nonexistent' });
    expect(res.status).toBe(404);
  });
});

describe('POST /api/auth/employee-login', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  test('returns 400 when PIN is missing', async () => {
    const db = makeDb();
    const app = buildAuthApp(db);
    const res = await request(app)
      .post('/api/auth/employee-login')
      .send({ tenantId: 'stn_1' }); // no PIN
    expect(res.status).toBe(400);
  });

  test('returns 400 when PIN format is invalid (non-numeric)', async () => {
    const db = makeDb();
    const app = buildAuthApp(db);
    const res = await request(app)
      .post('/api/auth/employee-login')
      .send({ pin: 'abcd', tenantId: 'stn_1' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/PIN must be \d+-\d+ digits/);
  });

  test('returns 400 when PIN is too short (< 4 digits)', async () => {
    const db = makeDb();
    const app = buildAuthApp(db);
    const res = await request(app)
      .post('/api/auth/employee-login')
      .send({ pin: '123', tenantId: 'stn_1' });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/auth/logout', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  test('returns success even without a token', async () => {
    const db = makeDb();
    const app = buildAuthApp(db);
    const res = await request(app)
      .post('/api/auth/logout')
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test('returns success with a Bearer token', async () => {
    const db = makeDb();
    const app = buildAuthApp(db);
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', 'Bearer ' + 'a'.repeat(64))
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });
});

describe('GET /api/auth/session', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  test('returns 401 when no Authorization header', async () => {
    const db = makeDb();
    const app = buildAuthApp(db);
    const res = await request(app).get('/api/auth/session');
    expect(res.status).toBe(401);
  });

  test('returns 401 when token is not found in DB', async () => {
    const db = makeDb({ getResult: undefined }); // session lookup returns undefined
    const app = buildAuthApp(db);
    const res = await request(app)
      .get('/api/auth/session')
      .set('Authorization', 'Bearer ' + 'a'.repeat(64));
    // Session not found → 401
    expect(res.status).toBe(401);
  });

  test('returns valid session info when token found', async () => {
    const fakeSession = {
      token: 'a'.repeat(64),
      tenant_id: 'stn_test',
      user_id: 1,
      user_type: 'admin',
      user_name: 'Alice',
      role: 'Owner',
    };
    const db = makeDb({ getResult: fakeSession });
    const app = buildAuthApp(db);
    const res = await request(app)
      .get('/api/auth/session')
      .set('Authorization', 'Bearer ' + 'a'.repeat(64));
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
  });
});

describe('POST /api/auth/super-login', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  test('returns 400 when credentials missing', async () => {
    const db = makeDb();
    const app = buildAuthApp(db);
    const res = await request(app)
      .post('/api/auth/super-login')
      .send({ username: 'superadmin' }); // no password
    expect(res.status).toBe(400);
  });

  test('returns 401 when no super_admin row exists', async () => {
    const db = makeDb({ getResult: undefined }); // no admin row
    const app = buildAuthApp(db);
    const res = await request(app)
      .post('/api/auth/super-login')
      .send({ username: 'superadmin', password: 'pass' });
    expect(res.status).toBe(401);
  });
});
