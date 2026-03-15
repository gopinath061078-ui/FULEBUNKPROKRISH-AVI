/**
 * FuelBunk Pro — Security Middleware Unit Tests
 * Tests: inputSanitizer, requireRole, bruteForceCheck, createSession, authMiddleware
 */

// Mock pg pool before requiring any modules that use it
jest.mock('pg', () => {
  const mockQuery = jest.fn();
  const mockConnect = jest.fn();
  const mockRelease = jest.fn();
  const mockClient = {
    query: jest.fn(),
    release: mockRelease,
  };
  mockConnect.mockResolvedValue(mockClient);
  const Pool = jest.fn().mockImplementation(() => ({
    query: mockQuery,
    connect: mockConnect,
    on: jest.fn(),
    totalCount: 5,
    idleCount: 3,
    waitingCount: 0,
  }));
  return { Pool };
});

jest.mock('bcrypt', () => ({
  hash: jest.fn().mockResolvedValue('$2b$12$hashedpassword'),
  compare: jest.fn().mockResolvedValue(true),
}));

const security = require('../src/security');

describe('inputSanitizerMiddleware', () => {
  const { inputSanitizerMiddleware } = security;
  const mockNext = jest.fn();

  beforeEach(() => mockNext.mockClear());

  test('strips HTML tags from string body fields', () => {
    // The sanitizer removes <tag> delimiters but keeps the text content
    // <script>alert(1)</script>Bob → alert(1)Bob  (tags removed, content kept)
    const req = { body: { name: '<script>alert(1)</script>Bob' } };
    const res = {};
    inputSanitizerMiddleware(req, res, mockNext);
    expect(req.body.name).toBe('alert(1)Bob');
    expect(req.body.name).not.toContain('<script>');
    expect(req.body.name).not.toContain('</script>');
    expect(mockNext).toHaveBeenCalled();
  });

  test('strips null bytes from strings', () => {
    const req = { body: { username: 'admin\x00hidden' } };
    const res = {};
    inputSanitizerMiddleware(req, res, mockNext);
    expect(req.body.username).toBe('adminhidden');
    expect(mockNext).toHaveBeenCalled();
  });

  test('passes numbers and booleans through unchanged', () => {
    const req = { body: { amount: 500.5, active: true } };
    const res = {};
    inputSanitizerMiddleware(req, res, mockNext);
    expect(req.body.amount).toBe(500.5);
    expect(req.body.active).toBe(true);
  });

  test('handles nested objects recursively', () => {
    const req = { body: { user: { name: '<b>Bob</b>', age: 30 } } };
    const res = {};
    inputSanitizerMiddleware(req, res, mockNext);
    expect(req.body.user.name).toBe('Bob');
    expect(req.body.user.age).toBe(30);
  });

  test('handles arrays inside body', () => {
    const req = { body: { items: ['<em>fuel</em>', 'petrol'] } };
    const res = {};
    inputSanitizerMiddleware(req, res, mockNext);
    expect(req.body.items[0]).toBe('fuel');
    expect(req.body.items[1]).toBe('petrol');
  });

  test('handles null body gracefully', () => {
    const req = { body: null };
    const res = {};
    expect(() => inputSanitizerMiddleware(req, res, mockNext)).not.toThrow();
    expect(mockNext).toHaveBeenCalled();
  });

  test('calls next even with no body', () => {
    const req = {};
    const res = {};
    inputSanitizerMiddleware(req, res, mockNext);
    expect(mockNext).toHaveBeenCalled();
  });
});

describe('requireRole', () => {
  const { requireRole } = security;

  const makeReq = (userType, userRole) => ({ userType, userRole });
  const mockRes = () => {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
  };

  test('allows super user through any role check', () => {
    const next = jest.fn();
    const req = makeReq('super', 'super');
    requireRole('admin')(req, mockRes(), next);
    expect(next).toHaveBeenCalled();
  });

  test('allows matching userType', () => {
    const next = jest.fn();
    const req = makeReq('admin', 'Manager');
    requireRole('admin')(req, mockRes(), next);
    expect(next).toHaveBeenCalled();
  });

  test('allows matching userRole case-insensitively', () => {
    const next = jest.fn();
    const req = makeReq('admin', 'owner');
    requireRole('Owner')(req, mockRes(), next);
    expect(next).toHaveBeenCalled();
  });

  test('rejects user with insufficient role', () => {
    const next = jest.fn();
    const res = mockRes();
    const req = makeReq('employee', 'attendant');
    requireRole('admin')(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  test('returns 401 when user is not authenticated', () => {
    const next = jest.fn();
    const res = mockRes();
    const req = {};
    requireRole('admin')(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('admin userType satisfies admin role requirement', () => {
    const next = jest.fn();
    const req = makeReq('admin', 'Cashier');
    requireRole('admin')(req, mockRes(), next);
    expect(next).toHaveBeenCalled();
  });
});

describe('bruteForceCheck', () => {
  const { bruteForceCheck } = security;

  const makeDb = (userCnt, ipCnt) => ({
    prepare: jest.fn().mockReturnValue({
      get: jest.fn()
        .mockResolvedValueOnce({ cnt: userCnt })
        .mockResolvedValueOnce({ cnt: ipCnt }),
    }),
  });

  const makeReq = (username = 'testuser', ip = '1.2.3.4') => ({
    headers: { 'x-forwarded-for': ip },
    ip,
    body: { username },
  });

  const mockRes = () => {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
  };

  test('allows request when under threshold', async () => {
    const db = makeDb(0, 0);
    const next = jest.fn();
    await bruteForceCheck(db)(makeReq(), mockRes(), next);
    expect(next).toHaveBeenCalled();
  });

  test('blocks when username failed attempts >= 5', async () => {
    const db = makeDb(5, 0);
    const res = mockRes();
    const next = jest.fn();
    await bruteForceCheck(db)(makeReq(), res, next);
    expect(res.status).toHaveBeenCalledWith(429);
    expect(next).not.toHaveBeenCalled();
  });

  test('blocks when IP failed attempts >= 50', async () => {
    const db = makeDb(0, 50);
    const res = mockRes();
    const next = jest.fn();
    await bruteForceCheck(db)(makeReq(), res, next);
    expect(res.status).toHaveBeenCalledWith(429);
    expect(next).not.toHaveBeenCalled();
  });

  test('allows request when db throws (fail-open for brute force check)', async () => {
    const db = { prepare: jest.fn().mockReturnValue({ get: jest.fn().mockRejectedValue(new Error('DB error')) }) };
    const next = jest.fn();
    await bruteForceCheck(db)(makeReq(), mockRes(), next);
    expect(next).toHaveBeenCalled();
  });
});

describe('authMiddleware', () => {
  const { authMiddleware } = security;

  const mockRes = () => {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
  };

  test('skips auth for public paths', async () => {
    const db = { prepare: jest.fn() };
    const next = jest.fn();
    const req = { originalUrl: '/api/auth/login', headers: {} };
    await authMiddleware(db)(req, mockRes(), next);
    expect(next).toHaveBeenCalled();
    expect(db.prepare).not.toHaveBeenCalled();
  });

  test('skips auth for /api/health', async () => {
    const db = { prepare: jest.fn() };
    const next = jest.fn();
    const req = { originalUrl: '/api/health', headers: {} };
    await authMiddleware(db)(req, mockRes(), next);
    expect(next).toHaveBeenCalled();
  });

  test('returns 401 when no Authorization header', async () => {
    const db = { prepare: jest.fn() };
    const res = mockRes();
    const next = jest.fn();
    const req = { originalUrl: '/api/data/sales', headers: {} };
    await authMiddleware(db)(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('returns 401 when token not found in db', async () => {
    const db = {
      prepare: jest.fn().mockReturnValue({
        get: jest.fn().mockResolvedValue(undefined),
      }),
    };
    const res = mockRes();
    const next = jest.fn();
    const req = {
      originalUrl: '/api/data/sales',
      headers: { authorization: 'Bearer ' + 'a'.repeat(64) },
    };
    await authMiddleware(db)(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('populates req.session fields when token is valid', async () => {
    const fakeSession = {
      tenant_id: 'stn_1', user_id: 5, user_type: 'admin',
      user_name: 'Alice', role: 'Owner',
    };
    const db = {
      prepare: jest.fn().mockReturnValue({
        get: jest.fn().mockResolvedValue(fakeSession),
      }),
    };
    const next = jest.fn();
    const req = {
      originalUrl: '/api/data/sales',
      headers: { authorization: 'Bearer ' + 'a'.repeat(64) },
    };
    await authMiddleware(db)(req, mockRes(), next);
    expect(req.tenantId).toBe('stn_1');
    expect(req.userType).toBe('admin');
    expect(req.userRole).toBe('Owner');
    expect(next).toHaveBeenCalled();
  });

  test('returns 401 for invalid token format (too short)', async () => {
    const db = { prepare: jest.fn() };
    const res = mockRes();
    const next = jest.fn();
    const req = {
      originalUrl: '/api/data/sales',
      headers: { authorization: 'Bearer short' },
    };
    await authMiddleware(db)(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  test('allows /api/tenants GET without auth', async () => {
    const db = { prepare: jest.fn() };
    const next = jest.fn();
    const req = { originalUrl: '/api/tenants', method: 'GET', headers: {} };
    await authMiddleware(db)(req, mockRes(), next);
    expect(next).toHaveBeenCalled();
  });
});
