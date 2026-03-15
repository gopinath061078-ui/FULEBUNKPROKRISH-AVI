/**
 * FuelBunk Pro — verify-pin security logic tests
 *
 * These tests validate the fixed logic where server accepts raw PIN and can
 * verify against bcrypt hashes (post-migration) while still supporting legacy
 * SHA-256 pinHash fallback.
 */

jest.mock('bcrypt', () => ({
  compare: jest.fn(),
}));

const crypto = require('crypto');
const bcrypt = require('bcrypt');

// Copy of server verification decision logic, isolated for deterministic tests.
// In production this logic lives in src/server.js /api/public/verify-pin/:tenantId
async function verifyPinAgainstStoredHash({ pin, pinHash, storedHash }) {
  if (!storedHash) return false;

  // bcrypt path when raw PIN is provided
  if (pin !== undefined) {
    if (storedHash.startsWith('$2')) {
      return bcrypt.compare(String(pin), storedHash);
    }
    // Legacy SHA-256 path (migrates on auth route, but verify must still handle)
    const sha = crypto.createHash('sha256').update(String(pin)).digest('hex');
    return sha === storedHash;
  }

  // Legacy fallback when only pre-hashed value provided by old clients
  return storedHash === pinHash;
}

describe('verifyPinAgainstStoredHash', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns true for bcrypt hash when raw PIN is correct', async () => {
    bcrypt.compare.mockResolvedValueOnce(true);
    const result = await verifyPinAgainstStoredHash({
      pin: '1234',
      storedHash: '$2b$12$abcdefghijklmnopqrstuvwxyz0123456789012345678901234',
    });
    expect(result).toBe(true);
    expect(bcrypt.compare).toHaveBeenCalledWith('1234', expect.stringMatching(/^\$2/));
  });

  test('returns false for bcrypt hash when raw PIN is incorrect', async () => {
    bcrypt.compare.mockResolvedValueOnce(false);
    const result = await verifyPinAgainstStoredHash({
      pin: '9999',
      storedHash: '$2b$12$abcdefghijklmnopqrstuvwxyz0123456789012345678901234',
    });
    expect(result).toBe(false);
  });

  test('returns true for legacy SHA-256 hash when raw PIN matches', async () => {
    const stored = crypto.createHash('sha256').update('4321').digest('hex');
    const result = await verifyPinAgainstStoredHash({ pin: '4321', storedHash: stored });
    expect(result).toBe(true);
  });

  test('returns false for legacy SHA-256 hash when raw PIN mismatches', async () => {
    const stored = crypto.createHash('sha256').update('4321').digest('hex');
    const result = await verifyPinAgainstStoredHash({ pin: '1111', storedHash: stored });
    expect(result).toBe(false);
  });

  test('supports old client fallback using pinHash equality', async () => {
    const pinHash = crypto.createHash('sha256').update('1234').digest('hex');
    const result = await verifyPinAgainstStoredHash({ pinHash, storedHash: pinHash });
    expect(result).toBe(true);
  });

  test('returns false when stored hash is missing', async () => {
    const result = await verifyPinAgainstStoredHash({ pin: '1234', storedHash: '' });
    expect(result).toBe(false);
  });
});
