async function req(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `${res.status} ${res.statusText}`);
  }
  return res.json();
}

export const api = {
  state: () => req('GET', '/api/state'),
  addEmployee: (e) => req('POST', '/api/employees', e),
  updateEmployee: (id, e) => req('PUT', `/api/employees/${id}`, e),
  removeEmployee: (id) => req('DELETE', `/api/employees/${id}`),
  needCoverage: (shift) => req('POST', '/api/coverage', shift),
  escalate: (id) => req('POST', `/api/coverage/${id}/escalate`),
  cancel: (id) => req('POST', `/api/coverage/${id}/cancel`),
  simulateInbound: (employeeId, body) => req('POST', '/api/simulate-inbound', { employeeId, body }),
};
