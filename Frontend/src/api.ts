const API_BASE = import.meta.env.VITE_API_BASE || '/api';
const TOKEN_KEY = 'labdesk.accessToken';

export type ApiError = Error & { status?: number; payload?: unknown };

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  } catch {
    throw new Error('Cannot reach the API gateway. Check that services and the gateway are running.');
  }

  const raw = await response.text();
  let payload: unknown;
  try {
    payload = raw ? JSON.parse(raw) : undefined;
  } catch {
    payload = raw;
  }

  if (!response.ok) {
    const message = typeof payload === 'object' && payload && 'error' in payload
      ? String((payload as { error: unknown }).error)
      : typeof payload === 'string' && payload.includes('<html')
        ? `Request failed (${response.status}). Check the service route and request body.`
        : `Request failed (${response.status})`;
    const error = new Error(message) as ApiError;
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload as T;
}

function post<T>(path: string, body: unknown) {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body) });
}

export const tokenKey = TOKEN_KEY;

export const api = {
  login: (body: { email: string; password: string }) => post<{ token: string; user: Record<string, unknown> }>('/auth/login', body),
  register: (body: { email: string; password: string }) => post<{ token: string; user: Record<string, unknown> }>('/auth/register', body),
  requestPasswordReset: (email: string) => post<{ message: string }>('/auth/password-reset/request', { email }),
  resetPassword: (body: { token: string; password: string }) => post<{ message: string }>('/auth/password-reset/confirm', body),
  completeProfile: (body: { name?: string; batch_id: string }) => request<{ token: string; user: Record<string, unknown> }>('/auth/profile', {
    method: 'PUT',
    body: JSON.stringify(body),
  }),
  me: () => request<Record<string, unknown>>('/auth/me'),
  listAdminBatches: () => request<import('./types').Batch[]>('/auth/admin/batches'),
  listTeacherBatches: () => request<import('./types').Batch[]>('/auth/teacher/batches'),
  listTeachers: () => request<Array<{ id: string; name: string; email: string; institution_id: string; batch_id: string[] }>>('/auth/admin/teachers'),
  listStudents: () => request<Array<{ id: string; name: string; email: string; institution_id: string; batch_id: string[] }>>('/auth/admin/students'),
  listPendingUsers: () => request<import('./types').ManagedUser[]>('/auth/admin/pending-users'),
  promoteUserToTeacher: (id: string, batch_id: string[]) => request<import('./types').ManagedUser>(`/auth/admin/users/${encodeURIComponent(id)}/teacher`, {
    method: 'PUT',
    body: JSON.stringify({ batch_id }),
  }),
  updateStudentBatch: (id: string, batch_id: string[]) => request<Record<string, unknown>>(`/auth/admin/students/${encodeURIComponent(id)}/batch`, {
    method: 'PUT',
    body: JSON.stringify({ batch_id }),
  }),
  updateTeacherBatches: (id: string, batch_id: string[]) => request<Record<string, unknown>>(`/auth/admin/teachers/${encodeURIComponent(id)}/batches`, {
    method: 'PUT',
    body: JSON.stringify({ batch_id }),
  }),
  health: () => fetch('/health').then(async (response) => {
    if (!response.ok) throw new Error(`Gateway health check failed (${response.status})`);
    return response.json() as Promise<{ status: string; services: string[] }>;
  }),
  environments: () => request<{ count: number; environments: Array<Record<string, unknown>> }>('/execution/environments'),
  listPracticals: () => request<Record<string, unknown>[]>('/practicals'),
  getPractical: (id: string) => request<Record<string, unknown>>(`/practicals/${encodeURIComponent(id)}`),
  createPractical: (body: Record<string, unknown>) => post<Record<string, unknown>>('/practicals', body),
  assignPracticalBatches: (id: string, batch_ids: string[]) => post<{ added: number }>(`/practicals/${encodeURIComponent(id)}/batches`, { batch_ids }),
  deletePractical: (id: string) => request<void>(`/practicals/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listAssessments: () => request<Record<string, unknown>[]>('/assessments'),
  getAssessment: (id: string) => request<Record<string, unknown>>(`/assessments/${encodeURIComponent(id)}`),
  createQuestion: (body: Record<string, unknown>) => post<Record<string, unknown>>('/assessments/questions', body),
  createAssessment: (body: Record<string, unknown>) => post<Record<string, unknown>>('/assessments', body),
  assignAssessmentBatches: (id: string, batch_ids: string[]) => post<{ added: number }>(`/assessments/${encodeURIComponent(id)}/batches`, { batch_ids }),
  deleteAssessment: (id: string) => request<void>(`/assessments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  run: (body: Record<string, unknown>) => request<Record<string, unknown>>('/execution/execute?sync=true', {
    method: 'POST',
    body: JSON.stringify({ ...body, sync: true }),
  }),
  submit: (body: Record<string, unknown>) => post<Record<string, unknown>>('/submissions', body),
  listSubmissions: () => request<Record<string, unknown>[]>('/submissions'),
  teacherDashboard: () => request<import('./types').ActivityProgress[]>('/submissions/dashboard'),
  getSubmission: (id: string) => request<Record<string, unknown>>(`/submissions/${encodeURIComponent(id)}`),
};

export function decodeToken(token: string): Record<string, unknown> {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='))) as Record<string, unknown>;
  } catch {
    return {};
  }
}
