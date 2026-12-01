const { normalizeEmployee, MONTHLY_TYPE } = require('./employeeLink');

// HR webhook ตอบช้า (9-14s) — cache 5 นาที + ใช้ของเก่าถ้า HR ล่ม เพื่อไม่ให้คำขออื่นรอ
const FETCH_TIMEOUT_MS = 20000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const EMPLOYEE_API_URL = 'https://n8n-plant.icpladda.com/webhook/api/employee';
let cache = { rows: null, at: 0, pending: null };

// ponytail: in-memory per process; move to shared cache if server scales out.
async function fetchRows() {
  const fresh = cache.rows && Date.now() - cache.at < CACHE_TTL_MS;
  if (fresh) return cache.rows;
  cache.pending ||= (async () => {
    try {
      const response = await fetch(EMPLOYEE_API_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`โหลดข้อมูลพนักงานไม่สำเร็จ (${response.status})`);
      const payload = await response.json();
      const rows = Array.isArray(payload?.value) ? payload.value : Array.isArray(payload) ? payload : [];
      cache = { rows, at: Date.now(), pending: null };
      return rows;
    } catch (err) {
      cache.pending = null;
      if (cache.rows) return cache.rows; // HR ล่ม: ใช้รายชื่อล่าสุดที่มี
      throw err;
    }
  })();
  // มีรายชื่อเก่าอยู่แล้ว: ตอบทันที แล้วอัปเดตเบื้องหลัง ไม่ให้ผู้ใช้รอ HR
  return cache.rows || cache.pending;
}

// Fetch the HR webhook and return active monthly employees (all departments),
// normalized. Throws on a non-OK response so callers can decide whether the
// failure is fatal (the directory route) or skippable (auto-link).
async function fetchMonthlyEmployees() {
  return (await fetchRows())
    .map(normalizeEmployee)
    .filter((e) => e.isActive && e.empType === MONTHLY_TYPE && e.employeeId && e.name);
}

async function fetchActiveEmployees() {
  return (await fetchRows())
    .map(normalizeEmployee)
    .filter((e) => e.isActive && e.employeeId && e.name);
}

module.exports = { EMPLOYEE_API_URL, fetchMonthlyEmployees, fetchActiveEmployees };

