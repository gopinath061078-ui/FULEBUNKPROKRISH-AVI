## Roster and Schema Fixes (2026-03-15)
- FEAT-ROSTER-DATE: Staff and Allocation -> Roster now blocks allocation changes on past dates.
  - Past days in current week are read-only (no Assign dropdown, no remove action).
  - Past-day headers are visually dimmed and tagged as past.
  - Guard checks use station-local date helper via window.today() fallback, avoiding UTC off-by-one behavior.
  - rosterAssign() rejects past dates and rosterUnassign() ignores past dates.
- FEAT-ROSTER-SHIFT-FILTER: In roster Assign dropdown, only employees configured for that shift are shown.
  - Supports comma-separated employee shift mappings.
  - rosterAssign() also enforces shift eligibility at function level to block manual bypass.
- FIX-SCHEMA-SHIFTS-INDEX: Replaced invalid shifts index definition.
  - Old index attempted to use non-existent shifts.date column.
  - New index is idx_shifts_tenant_start on shifts(tenant_id, start_time).

## Bug Fix (Previous Session)
- BUG-EMP-LOGIN: Employee login showed Select employee error even after selection.
  - Root cause: doEmpLogin() searched EMP_LIST while dropdown used fetchPublicEmployees() cache.
  - Fix: Added fb_emp_cache fallback lookup in doEmpLogin() and emp_doLogin(), and normalized ID comparison with parseInt.
