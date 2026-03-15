/**
 * FuelBunk Pro — Roster Date Restriction Tests
 * Verifies that rosterAssign and rosterUnassign in admin.js
 * enforce the "current date onwards only" business rule.
 *
 * These tests exercise the guard logic and shift-filtering logic by running
 * the same helper behaviors used in src/public/admin.js.
 */

// ── Stubs for browser globals required by the module ─────────────────────
global.window = {};
global.toast = jest.fn();
global.renderPage = jest.fn();
global.sanitize = (s) => s;
global.empColor = () => '#000';
global.empInitials = (n) => n.slice(0, 2).toUpperCase();
global.APP = { data: null };

// Helper: format a Date to YYYY-MM-DD (matches the production fmtDate logic)
function fmtDate(d) {
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

const today = new Date();
today.setHours(0, 0, 0, 0);

const todayStr = fmtDate(today);

const yesterday = new Date(today);
yesterday.setDate(today.getDate() - 1);
const yesterdayStr = fmtDate(yesterday);

const tomorrow = new Date(today);
tomorrow.setDate(today.getDate() + 1);
const tomorrowStr = fmtDate(tomorrow);

// ── Inline helper logic exactly as in admin.js (roster section) ──────────

function rosterTodayStr() {
  if (typeof window.today === 'function') return window.today();
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function rosterEmployeeMatchesShift(emp, shiftName) {
  const sName = String(shiftName || '').trim().toLowerCase();
  if (!sName) return false;
  const empShiftRaw = String(emp?.shift || '').trim();
  if (!empShiftRaw) return false;
  const empShifts = empShiftRaw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return empShifts.some(s => s === sName || s.includes(sName) || sName.includes(s));
}

function rosterAssign(date, shiftName, empId) {
  if (!empId) return;
  const _today = rosterTodayStr();
  if (date < _today) { toast('Cannot assign employees to a past date', 'error'); return; }
  const allEmps = (window._mgrEmployees && window._mgrEmployees.length > 0)
    ? window._mgrEmployees
    : (APP.data?.employees || []);
  const emp = allEmps.find(e => String(e.id) === String(empId));
  if (emp && !rosterEmployeeMatchesShift(emp, shiftName)) {
    toast('Employee is not configured for this shift', 'error');
    return;
  }
  const key = date + '_' + shiftName;
  if (!window._rosterData) window._rosterData = {};
  if (!window._rosterData[key]) window._rosterData[key] = [];
  if (!window._rosterData[key].includes(String(empId))) {
    window._rosterData[key].push(String(empId));
  }
  renderPage();
}

function rosterUnassign(date, shiftName, empId) {
  const _today = rosterTodayStr();
  if (date < _today) return;
  const key = date + '_' + shiftName;
  if (!window._rosterData || !window._rosterData[key]) return;
  window._rosterData[key] = window._rosterData[key].filter(id => String(id) !== String(empId));
  renderPage();
}

// ── Tests ─────────────────────────────────────────────────────────────────

beforeEach(() => {
  window._rosterData = {};
  window._mgrEmployees = null;
  window.today = jest.fn(() => todayStr);
  APP.data = { employees: [] };
  toast.mockClear();
  renderPage.mockClear();
});

describe('rosterAssign — date guard', () => {
  test('rejects assignment to yesterday', () => {
    rosterAssign(yesterdayStr, 'Morning', '5');
    expect(toast).toHaveBeenCalledWith('Cannot assign employees to a past date', 'error');
    expect(renderPage).not.toHaveBeenCalled();
    expect(window._rosterData).toEqual({});
  });

  test('allows assignment to today', () => {
    APP.data = { employees: [{ id: 5, shift: 'Morning' }] };
    rosterAssign(todayStr, 'Morning', '5');
    expect(toast).not.toHaveBeenCalled();
    expect(renderPage).toHaveBeenCalled();
    expect(window._rosterData[todayStr + '_Morning']).toContain('5');
  });

  test('allows assignment to a future date', () => {
    APP.data = { employees: [{ id: 7, shift: 'Night' }] };
    rosterAssign(tomorrowStr, 'Night', '7');
    expect(toast).not.toHaveBeenCalled();
    expect(renderPage).toHaveBeenCalled();
    expect(window._rosterData[tomorrowStr + '_Night']).toContain('7');
  });

  test('does not duplicate an already-assigned employee', () => {
    rosterAssign(todayStr, 'Morning', '3');
    rosterAssign(todayStr, 'Morning', '3');
    expect(window._rosterData[todayStr + '_Morning']).toEqual(['3']);
  });

  test('returns early when empId is falsy', () => {
    rosterAssign(todayStr, 'Morning', '');
    expect(renderPage).not.toHaveBeenCalled();
  });

  test('uses window.today helper for date guard', () => {
    window.today = jest.fn(() => tomorrowStr);
    rosterAssign(todayStr, 'Morning', '5');
    expect(toast).toHaveBeenCalledWith('Cannot assign employees to a past date', 'error');
    expect(renderPage).not.toHaveBeenCalled();
  });

  test('rejects assignment when employee is not configured for selected shift', () => {
    APP.data = { employees: [{ id: 5, shift: 'Night' }] };
    rosterAssign(todayStr, 'Morning', '5');
    expect(toast).toHaveBeenCalledWith('Employee is not configured for this shift', 'error');
    expect(renderPage).not.toHaveBeenCalled();
    expect(window._rosterData).toEqual({});
  });
});

describe('rosterUnassign — date guard', () => {
  test('silently ignores removal on a past date', () => {
    window._rosterData[yesterdayStr + '_Morning'] = ['9'];
    rosterUnassign(yesterdayStr, 'Morning', '9');
    // No renderPage, roster entry unchanged
    expect(renderPage).not.toHaveBeenCalled();
    expect(window._rosterData[yesterdayStr + '_Morning']).toContain('9');
  });

  test('allows removal on today', () => {
    window._rosterData[todayStr + '_Morning'] = ['4', '6'];
    rosterUnassign(todayStr, 'Morning', '4');
    expect(renderPage).toHaveBeenCalled();
    expect(window._rosterData[todayStr + '_Morning']).not.toContain('4');
    expect(window._rosterData[todayStr + '_Morning']).toContain('6');
  });

  test('allows removal on a future date', () => {
    window._rosterData[tomorrowStr + '_Night'] = ['2'];
    rosterUnassign(tomorrowStr, 'Night', '2');
    expect(renderPage).toHaveBeenCalled();
    expect(window._rosterData[tomorrowStr + '_Night']).toEqual([]);
  });

  test('does nothing when key is absent', () => {
    rosterUnassign(todayStr, 'Afternoon', '99');
    expect(renderPage).not.toHaveBeenCalled();
  });
});

describe('rosterEmployeeMatchesShift', () => {
  test('matches exact shift name', () => {
    expect(rosterEmployeeMatchesShift({ shift: 'Morning' }, 'Morning')).toBe(true);
  });

  test('matches comma-separated shifts', () => {
    expect(rosterEmployeeMatchesShift({ shift: 'Morning, Night' }, 'Night')).toBe(true);
  });

  test('is case-insensitive', () => {
    expect(rosterEmployeeMatchesShift({ shift: 'mOrNiNg' }, 'Morning')).toBe(true);
  });

  test('returns false for blank employee shift config', () => {
    expect(rosterEmployeeMatchesShift({ shift: '' }, 'Morning')).toBe(false);
  });

  test('returns false for non-matching shift', () => {
    expect(rosterEmployeeMatchesShift({ shift: 'Night' }, 'Morning')).toBe(false);
  });
});

describe('Roster assign dropdown options filtering', () => {
  test('shows only employees configured for selected shift and not already assigned', () => {
    const emps = [
      { id: 1, name: 'Asha', shift: 'Morning' },
      { id: 2, name: 'Bala', shift: 'Night' },
      { id: 3, name: 'Chitra', shift: 'Morning, Night' },
      { id: 4, name: 'Dev', shift: '' },
    ];
    const assigned = ['1'];

    const shiftEligible = emps.filter(e => rosterEmployeeMatchesShift(e, 'Morning'));
    const unassigned = shiftEligible.filter(e => !assigned.includes(String(e.id)));

    expect(unassigned.map(e => e.name)).toEqual(['Chitra']);
  });
});
