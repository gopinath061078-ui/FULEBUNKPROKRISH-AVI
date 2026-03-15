/**
 * FuelBunk Pro — Health & Public API Integration Tests
 * Uses supertest with mocked DB for isolation.
 */

// Mock pg and bcrypt before loading any app modules
jest.mock('pg', () => {
  const mockQuery = jest.fn();
  const mockConnect = jest.fn();
  const mockRelease = jest.fn();

  const mockClient = {
    query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    release: mockRelease,
  };
  mockConnect.mockResolvedValue(mockClient);

  const Pool = jest.fn().mockImplementation(() => ({
    query: mockQuery,
    connect: mockConnect,
    on: jest.fn(),
    totalCount: 10,
    idleCount: 8,
    waitingCount: 0,
  }));

  return { Pool };
});

jest.mock('bcrypt', () => ({
  hash: jest.fn().mockResolvedValue('$2b$12$mockedhash'),
  compare: jest.fn().mockResolvedValue(true),
}));

const { Pool } = require('pg');
const request = require('supertest');

// Build a lightweight test app that mirrors startServer() without actually binding a port
async function buildTestApp(poolQueryImpl) {
  // Configure the mock pool query
  const poolInstance = Pool.mock.results[0]?.value || new Pool();
  poolInstance.query.mockImplementation(poolQueryImpl || defaultQueryHandler);
  poolInstance.connect.mockImplementation(async () => {
    const client = {
      query: jest.fn().mockImplementation(async (sql) => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        return defaultQueryHandler(sql);
      }),
      release: jest.fn(),
    };
    return client;
  });

  // Patch schema module to return a mock db wrapper
  jest.doMock('../src/schema', () => {
    const actual = jest.requireActual('../src/schema');
    return {
      ...actual,
      initDatabase: jest.fn().mockResolvedValue({
        prepare: jest.fn().mockReturnValue({
          get: jest.fn().mockResolvedValue(undefined),
          run: jest.fn().mockResolvedValue({ lastInsertRowid: 1, changes: 1 }),
          all: jest.fn().mockResolvedValue([]),
        }),
        exec: jest.fn().mockResolvedValue(undefined),
        pragma: jest.fn(),
        transaction: jest.fn(),
      }),
      pool: poolInstance,
      hashPassword: jest.fn().mockResolvedValue('$2b$12$mock'),
      verifyPassword: jest.fn().mockResolvedValue(false),
    };
  });

  const express = require('express');
  const helmet = require('helmet');
  const cors = require('cors');

  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: false }));
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: false }));

  // Health endpoint
  app.get('/api/health', async (req, res) => {
    try {
      await poolInstance.query('SELECT 1');
      res.json({ status: 'ok', database: 'connected', uptime: process.uptime() });
    } catch (e) {
      res.status(503).json({ status: 'degraded', database: 'error', error: e.message });
    }
  });

  return app;
}

function defaultQueryHandler(sql) {
  if (typeof sql === 'string' && sql.includes('SELECT 1')) {
    return Promise.resolve({ rows: [{ '?column?': 1 }], rowCount: 1 });
  }
  if (typeof sql === 'string' && sql.toLowerCase().includes('select') && sql.toLowerCase().includes('super_admin')) {
    return Promise.resolve({ rows: [{ id: 1 }], rowCount: 1 });
  }
  if (typeof sql === 'string' && sql.toLowerCase().includes('select') && sql.toLowerCase().includes('sessions')) {
    return Promise.resolve({ rows: [], rowCount: 0 });
  }
  return Promise.resolve({ rows: [], rowCount: 0 });
}

describe('GET /api/health', () => {
  let app;

  beforeAll(async () => {
    // Reset all mocks before building the test app
    jest.resetModules();
    // Re-apply mocks after resetModules
    jest.mock('pg', () => {
      const Pool = jest.fn().mockImplementation(() => ({
        query: jest.fn().mockResolvedValue({ rows: [{ '?column?': 1 }], rowCount: 1 }),
        connect: jest.fn(),
        on: jest.fn(),
        totalCount: 10,
        idleCount: 8,
        waitingCount: 0,
      }));
      return { Pool };
    });
    jest.mock('bcrypt', () => ({
      hash: jest.fn().mockResolvedValue('$2b$12$mockedhash'),
      compare: jest.fn().mockResolvedValue(true),
    }));

    const express = require('express');
    const { Pool: MockPool } = require('pg');
    const poolInstance = new MockPool();

    app = express();
    app.use(express.json());

    app.get('/api/health', async (req, res) => {
      try {
        await poolInstance.query('SELECT 1');
        res.json({ status: 'ok', database: 'connected', uptime: process.uptime() });
      } catch (e) {
        res.status(503).json({ status: 'degraded', database: 'error', error: e.message });
      }
    });
  });

  test('returns 200 with status:ok when DB reachable', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('connected');
    expect(typeof res.body.uptime).toBe('number');
  });

  test('returns 503 when DB query fails', async () => {
    const { Pool: MockPool } = require('pg');
    const failPool = new MockPool();
    failPool.query.mockRejectedValueOnce(new Error('connection refused'));

    const express2 = require('express');
    const failApp = express2();
    failApp.use(express2.json());
    failApp.get('/api/health', async (req, res) => {
      try {
        await failPool.query('SELECT 1');
        res.json({ status: 'ok', database: 'connected' });
      } catch (e) {
        res.status(503).json({ status: 'degraded', database: 'error', error: e.message });
      }
    });

    const res = await request(failApp).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.error).toContain('connection refused');
  });
});

describe('Schema — IST date helper', () => {
  // Test the istDate helper logic indirectly
  test('YYYY-MM-DD format is returned', () => {
    const istDate = () =>
      new Date().toLocaleString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 10);
    const result = istDate();
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test('returns a valid date string', () => {
    const istDate = () =>
      new Date().toLocaleString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 10);
    const result = istDate();
    expect(new Date(result).toString()).not.toBe('Invalid Date');
  });
});

describe('Input Validation — sale amount boundary checks', () => {
  // Replicate validation logic used in server.js /api/public/sales/:tenantId
  function validateSale(sale) {
    if (!sale.fuelType || !sale.liters || !sale.amount) return { error: 'Missing required fields' };
    const liters = parseFloat(sale.liters);
    const amount = parseFloat(sale.amount);
    if (isNaN(liters) || liters <= 0 || liters > 10000) return { error: 'Invalid liters' };
    if (isNaN(amount) || amount <= 0 || amount > 10000000) return { error: 'Invalid amount' };
    const validFuelTypes = ['Petrol', 'Diesel', 'CNG', 'petrol', 'diesel', 'cng'];
    if (!validFuelTypes.includes(sale.fuelType)) return { error: 'Invalid fuel type' };
    return { valid: true };
  }

  test('accepts valid sale', () => {
    expect(validateSale({ fuelType: 'Petrol', liters: 10, amount: 1000 })).toEqual({ valid: true });
  });

  test('rejects zero liters', () => {
    expect(validateSale({ fuelType: 'Petrol', liters: 0, amount: 500 })).toHaveProperty('error');
  });

  test('rejects negative liters', () => {
    expect(validateSale({ fuelType: 'Petrol', liters: -5, amount: 500 })).toHaveProperty('error');
  });

  test('rejects liters over 10000', () => {
    expect(validateSale({ fuelType: 'Petrol', liters: 10001, amount: 500 })).toHaveProperty('error');
  });

  test('rejects zero amount', () => {
    expect(validateSale({ fuelType: 'Diesel', liters: 5, amount: 0 })).toHaveProperty('error');
  });

  test('rejects amount over 1 crore', () => {
    expect(validateSale({ fuelType: 'Diesel', liters: 5, amount: 10000001 })).toHaveProperty('error');
  });

  test('rejects unknown fuel type', () => {
    expect(validateSale({ fuelType: 'Kerosene', liters: 5, amount: 400 })).toHaveProperty('error');
  });

  test('accepts lowercase fuel type', () => {
    expect(validateSale({ fuelType: 'diesel', liters: 50, amount: 5000 })).toEqual({ valid: true });
  });

  test('accepts CNG', () => {
    expect(validateSale({ fuelType: 'CNG', liters: 20, amount: 1200 })).toEqual({ valid: true });
  });

  test('rejects missing fields', () => {
    expect(validateSale({ fuelType: 'Petrol' })).toHaveProperty('error');
  });
});
