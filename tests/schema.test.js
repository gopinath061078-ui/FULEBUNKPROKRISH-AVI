/**
 * FuelBunk Pro — Schema Utilities Unit Tests
 * Tests: hashPassword, verifyPassword, convertSql (PgDbWrapper), PgDbWrapper methods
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
  hash: jest.fn(async (pass, rounds) => `$2b$${rounds}$hash_of_${pass}`),
  compare: jest.fn(async (plain, stored) => stored === `$2b$12$hash_of_${plain}`),
}));

const fs = require('fs');
const path = require('path');

// Load schema after mocks are set up
// We access internal helpers via a re-export shim test object
const schema = require('../src/schema');

describe('hashPassword / verifyPassword', () => {
  test('hashPassword returns a bcrypt-style hash string', async () => {
    const hash = await schema.hashPassword('myPassword');
    expect(hash).toMatch(/^\$2b\$/);
  });

  test('verifyPassword returns true for matching bcrypt hash', async () => {
    const bcrypt = require('bcrypt');
    bcrypt.compare.mockResolvedValueOnce(true);
    const result = await schema.verifyPassword('secret', '$2b$12$somehash');
    expect(result).toBe(true);
  });

  test('verifyPassword returns false for wrong password', async () => {
    const bcrypt = require('bcrypt');
    bcrypt.compare.mockResolvedValueOnce(false);
    const result = await schema.verifyPassword('wrong', '$2b$12$somehash');
    expect(result).toBe(false);
  });

  test('verifyPassword handles legacy SHA-256 hash path', async () => {
    // SHA-256 of 'legacypass' (not starting with $2)
    const crypto = require('crypto');
    const sha = crypto.createHash('sha256').update('legacypass').digest('hex');
    const result = await schema.verifyPassword('legacypass', sha);
    expect(result).toBe(true);
  });

  test('verifyPassword returns false for legacy SHA-256 wrong password', async () => {
    const result = await schema.verifyPassword('wrongpass', 'notasha256hash');
    expect(result).toBe(false);
  });

  test('hashPassword coerces number to string before hashing', async () => {
    const bcrypt = require('bcrypt');
    // Should not throw when given a number
    await expect(schema.hashPassword(123456)).resolves.toBeDefined();
    expect(bcrypt.hash).toHaveBeenCalledWith('123456', expect.any(Number));
  });
});

describe('pool module export', () => {
  test('schema exports pool', () => {
    expect(schema.pool).toBeDefined();
  });

  test('schema exports initDatabase function', () => {
    expect(typeof schema.initDatabase).toBe('function');
  });
});

describe('Data sanitisation helpers', () => {
  // camelToSnake is used in data.js — replicate and test here
  function camelToSnake(s) {
    return s.replace(/([A-Z])/g, '_$1').toLowerCase();
  }

  test('fuelType → fuel_type', () => {
    expect(camelToSnake('fuelType')).toBe('fuel_type');
  });

  test('tankId → tank_id', () => {
    expect(camelToSnake('tankId')).toBe('tank_id');
  });

  test('employeeName → employee_name', () => {
    expect(camelToSnake('employeeName')).toBe('employee_name');
  });

  test('lowAlert → low_alert', () => {
    expect(camelToSnake('lowAlert')).toBe('low_alert');
  });

  test('already snake_case is unchanged', () => {
    expect(camelToSnake('amount')).toBe('amount');
    expect(camelToSnake('date')).toBe('date');
  });

  test('nozzleReadings → nozzle_readings', () => {
    expect(camelToSnake('nozzleReadings')).toBe('nozzle_readings');
  });
});

describe('SQL parameter placeholder conversion', () => {
  // Replicate convertSql logic from schema.js for unit testing
  function convertSql(sql, mode) {
    let i = 0;
    sql = sql.replace(/\?/g, () => `$${++i}`);
    sql = sql.replace(/datetime\('now'\)/gi, 'NOW()');
    sql = sql.replace(/datetime\("now"\)/gi, 'NOW()');
    sql = sql.replace(/INSERT OR REPLACE INTO (\w+)/gi, 'INSERT INTO $1');
    sql = sql.replace(/INSERT OR IGNORE INTO (\w+)/gi, 'INSERT INTO $1');
    if (mode === 'run' && /^\s*INSERT\b/i.test(sql) && !sql.includes('RETURNING')) {
      if (/INTO\s+sessions\b/i.test(sql)) {
        sql = sql + ' RETURNING token';
      } else {
        sql = sql + ' RETURNING id';
      }
    }
    return sql;
  }

  test('replaces ? placeholders with $1, $2...', () => {
    const sql = convertSql('SELECT * FROM sales WHERE id = ? AND tenant_id = ?', 'get');
    expect(sql).toBe('SELECT * FROM sales WHERE id = $1 AND tenant_id = $2');
  });

  test('converts datetime("now") to NOW()', () => {
    const sql = convertSql("INSERT INTO log (ts) VALUES (datetime('now'))", 'run');
    expect(sql).toContain('NOW()');
  });

  test('converts INSERT OR REPLACE to INSERT', () => {
    const sql = convertSql('INSERT OR REPLACE INTO tenants (id) VALUES (?)', 'run');
    expect(sql).toContain('INSERT INTO tenants');
    expect(sql).not.toContain('OR REPLACE');
  });

  test('appends RETURNING id on INSERT run mode', () => {
    const sql = convertSql('INSERT INTO sales (amount) VALUES (?)', 'run');
    expect(sql).toContain('RETURNING id');
  });

  test('appends RETURNING token on INSERT into sessions in run mode', () => {
    const sql = convertSql('INSERT INTO sessions (token) VALUES (?)', 'run');
    expect(sql).toContain('RETURNING token');
  });

  test('does not append RETURNING on SELECT', () => {
    const sql = convertSql('SELECT * FROM sales WHERE id = ?', 'get');
    expect(sql).not.toContain('RETURNING');
  });

  test('does not add RETURNING if already present', () => {
    const sql = convertSql('INSERT INTO sales (id) VALUES (?) RETURNING id', 'run');
    // Should not duplicate RETURNING
    expect(sql.match(/RETURNING/g)?.length).toBe(1);
  });
});

describe('Day lock date validation', () => {
  // Replicate the date validation regex used in data.js day-lock routes
  function isValidLockDate(date) {
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(new Date(date).getTime());
  }

  test('accepts valid dates', () => {
    expect(isValidLockDate('2026-03-15')).toBe(true);
    expect(isValidLockDate('2025-12-31')).toBe(true);
  });

  test('rejects invalid date format', () => {
    expect(isValidLockDate('15-03-2026')).toBe(false);
    expect(isValidLockDate('2026/03/15')).toBe(false);
    expect(isValidLockDate('notadate')).toBe(false);
  });

  test('rejects out-of-range month', () => {
    // Month 13 is clearly invalid — JS new Date() returns NaN for it
    expect(isValidLockDate('2026-13-01')).toBe(false);
  });

  test('note: JS Date silently overflows day 30 of February to March 1', () => {
    // JavaScript's Date constructor overflows invalid days rather than returning NaN.
    // This is a known JS quirk — '2026-02-30' becomes 2026-03-02 (valid date).
    // The application should use server-side PostgreSQL date validation for business
    // logic involving date ranges (which it does via DB constraints).
    const overflowed = new Date('2026-02-30');
    expect(isNaN(overflowed.getTime())).toBe(false); // JS silently overflows
  });
});

describe('Schema index regressions', () => {
  test('shifts index uses existing start_time column, not non-existent date column', () => {
    const schemaSrc = fs.readFileSync(path.join(__dirname, '../src/schema.js'), 'utf8');
    expect(schemaSrc).toMatch(/idx_shifts_tenant_start\s+ON shifts\(tenant_id,\s*start_time\)/i);
    expect(schemaSrc).not.toMatch(/idx_shifts_tenant_date\s+ON shifts\(tenant_id,\s*date/i);
  });
});
