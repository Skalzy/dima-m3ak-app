// End-to-end check of the retirement-house API. Start the server first: npm run server
// Then: ADMIN_PASSWORD=<your admin password> node server/test_api.mjs
const API_URL = process.env.API_URL || 'http://localhost:3000';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@dima.local';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
  console.error('Set ADMIN_PASSWORD to the admin password first (see README, "First login").');
  process.exit(1);
}

let failures = 0;
const check = (cond, label) => {
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failures++;
};

async function call(path, token, { method, body } = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function test() {
  const admin = await call('/api/auth/login', null, { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  check(admin.data.user?.role === 'admin', 'admin can log in');
  const A = admin.data.token;

  const reg = await call('/api/auth/register', null, { body: { email: 'x@y.z', password: 'abcdef' } });
  check(reg.status === 403, 'public registration is closed');

  const email = `resident${Date.now()}@test.local`;
  const created = await call('/api/admin/residents', A, { body: { name: 'Fatima Test', email, password: 'secret12', room: '12', birthYear: 1940 } });
  check(created.status === 201, 'admin creates a resident');
  const residentId = created.data.user?.id;

  const res = await call('/api/auth/login', null, { body: { email, password: 'secret12' } });
  check(res.data.user?.role === 'resident', 'resident can log in');
  const R = res.data.token;

  const forbidden = await call('/api/admin/overview', R);
  check(forbidden.status === 403, 'resident cannot open the admin dashboard');

  await call('/api/sync', R, { body: { contacts: [{ id: 'c1', name: 'Ahmed', role: 'Fils', phone: '+212600000000', color: '#000', bg: '#fff' }] } });
  const med = await call(`/api/admin/residents/${residentId}/medications`, A, { body: { name: 'Doliprane', dosage: '1 g', time: '08:00, 20:00', timesPerDay: 2 } });
  check(med.data.medication?.timesPerDay === 2, 'admin adds a medication with dosage');
  const medId = med.data.medication.id;

  const took = await call(`/api/medications/${medId}/take`, R, { method: 'POST' });
  check(took.data.medication?.timesTakenToday === 1, 'resident records a dose');
  const gave = await call(`/api/admin/residents/${residentId}/medications/${medId}/take`, A, { method: 'POST' });
  check(gave.data.medication?.timesTakenToday === 2, 'admin records a dose given');
  const extra = await call(`/api/medications/${medId}/take`, R, { method: 'POST' });
  check(extra.data.medication?.timesTakenToday === 2, 'doses never exceed the daily count');

  const selfEdit = await call('/api/medications', R, { body: { id: medId, dosage: '10 g', timesPerDay: 9 } });
  const selfAdd = await call('/api/medications', R, { body: { name: 'Autre', time: '12:00' } });
  const selfReset = await call(`/api/medications/${medId}/reset`, R, { method: 'POST' });
  const selfDelete = await call(`/api/medications/${medId}`, R, { method: 'DELETE' });
  check(
    [selfEdit, selfAdd, selfReset, selfDelete].every(r => r.status === 403),
    'resident cannot add, change, reset or delete a medication'
  );

  const need = await call('/api/requests', R, { body: { type: 'need', category: 'water' } });
  check(need.status === 201 && need.data.request.status === 'open', 'resident sends a "need" request');
  const em = await call('/api/requests', R, { body: { type: 'emergency', latitude: 33.57, longitude: -7.59 } });
  check(em.status === 201, 'resident sends an emergency');
  const em2 = await call('/api/requests', R, { body: { type: 'emergency' } });
  check(em2.data.request?.id === em.data.request.id, 'a second emergency press does not duplicate the alert');

  const ov = await call('/api/admin/overview', A);
  const mine = ov.data.requests.filter(r => r.userId === residentId);
  check(mine.some(r => r.type === 'emergency' && r.status === 'open'), 'admin sees the emergency');
  check(mine.some(r => r.type === 'need' && r.category === 'water'), 'admin sees the need');
  const resRow = ov.data.residents.find(r => r.id === residentId);
  check(resRow?.medications[0]?.timesTakenToday === 2 && resRow.contacts.length === 1, 'admin sees doses and contacts');
  check(resRow?.medications.length === 1 && resRow.medications[0].dosage === '1 g', 'the prescription is unchanged');

  await call(`/api/admin/requests/${need.data.request.id}/acknowledge`, A, { method: 'POST' });
  const mineNow = await call('/api/requests/mine', R);
  check(mineNow.data.requests.find(r => r.id === need.data.request.id)?.status === 'acknowledged', 'resident sees "a carer is coming"');

  const sos = await call(`/api/admin/residents/${residentId}/sos`, A, { method: 'POST' });
  check(sos.status === 200 && sos.data.recipients.length === 1, 'SOS targets the resident’s contacts');
  check(sos.data.mapsUrl.includes('33.57'), 'SOS message carries the resident’s position');

  await call(`/api/admin/requests/${em.data.request.id}/resolve`, A, { method: 'POST' });
  const del = await call(`/api/admin/residents/${residentId}`, A, { method: 'DELETE' });
  check(del.status === 200, 'admin deletes the test resident');

  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
}

test().catch(err => {
  console.error('Test crashed (is the server running?):', err);
  process.exit(1);
});
