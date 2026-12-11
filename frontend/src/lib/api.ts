const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:4000/api';

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('travelogue_token');
}

export function setToken(token: string) {
  if (typeof window !== 'undefined') {
    localStorage.setItem('travelogue_token', token);
  }
}

export function removeToken() {
  if (typeof window !== 'undefined') {
    localStorage.removeItem('travelogue_token');
    localStorage.removeItem('travelogue_user');
  }
}

export function getSavedUser() {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem('travelogue_user');
  return raw ? JSON.parse(raw) : null;
}

export function saveUser(user: any) {
  if (typeof window !== 'undefined') {
    localStorage.setItem('travelogue_user', JSON.stringify(user));
  }
}

async function request(endpoint: string, options: RequestInit = {}) {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  // Do not set Content-Type if body is FormData (browser will set multipart boundary automatically)
  if (!(typeof FormData !== 'undefined' && options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));

  if (res.status === 401 && token) {
    // Session expired or revoked: forget it and return to sign in.
    removeToken();
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('travelogue:signed-out'));
  }

  if (!res.ok) {
    throw new Error((Array.isArray(data.message) ? data.message.join(' ') : data.message) || `Request failed with status ${res.status}`);
  }

  return data;
}

async function requestBlob(endpoint: string) {
  const token = getToken();
  const res = await fetch(`${API_BASE}${endpoint}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((Array.isArray(data.message) ? data.message.join(' ') : data.message) || `Request failed with status ${res.status}`);
  }
  return res.blob();
}

export const api = {
  // Auth
  sendOtp: (contact: string, mode: 'signin' | 'signup', name?: string) =>
    request('/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ contact, mode, name }),
    }),

  verifyOtp: (contact: string, code: string, mode: 'signin' | 'signup', name?: string) =>
    request('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ contact, code, mode, name }),
    }),

  getMe: () => request('/auth/me'),

  // Views & Categories
  getViews: () => request('/views'),
  createView: (name: string) =>
    request('/views', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  getCategories: () => request('/categories'),
  createCategory: (name: string, subcategories: string[] = ['General']) =>
    request('/categories', {
      method: 'POST',
      body: JSON.stringify({ name, subcategories }),
    }),

  // Bills
  uploadBill: (formData: FormData) =>
    request('/bills/upload', {
      method: 'POST',
      body: formData,
    }),

  getExtraction: (billId: string) => request(`/bills/${billId}/extraction`),

  confirmBill: (billId: string, data: any) =>
    request(`/bills/${billId}/confirm`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getBills: (filters: { q?: string; viewId?: string; category?: string; dateFilter?: string; fromDate?: string; toDate?: string; deleted?: boolean } = {}) => {
    const params = new URLSearchParams();
    if (filters.deleted) params.set('deleted', 'true');
    if (filters.q) params.set('q', filters.q);
    if (filters.viewId) params.set('viewId', filters.viewId);
    if (filters.category) params.set('category', filters.category);
    if (filters.dateFilter) params.set('dateFilter', filters.dateFilter);
    if (filters.fromDate) params.set('fromDate', filters.fromDate);
    if (filters.toDate) params.set('toDate', filters.toDate);
    return request(`/bills?${params.toString()}`);
  },

  deleteBill: (billId: string, permanent = false) =>
    request(`/bills/${billId}${permanent ? '?permanent=true' : ''}`, { method: 'DELETE' }),

  restoreBill: (billId: string) =>
    request(`/bills/${billId}/restore`, { method: 'POST' }),

  moveBill: (billId: string, viewId: string) =>
    request(`/bills/${billId}/move`, {
      method: 'POST',
      body: JSON.stringify({ viewId }),
    }),

  deleteView: (viewId: string) =>
    request(`/views/${viewId}`, { method: 'DELETE' }),
  addBillsToView: (viewId: string, billIds: string[]) =>
    request(`/views/${viewId}/bills`, {
      method: 'POST',
      body: JSON.stringify({ billIds }),
    }),

  getBillFile: (billId: string) => requestBlob(`/bills/${billId}/file`),

  // Sharing
  getOutgoingShares: () => request('/shares/outgoing'),
  getIncomingShares: () => request('/shares/incoming'),
  createShare: (data: { targetType: 'bill' | 'view'; targetId: string; recipientContact: string; expiresInDays?: number }) =>
    request('/shares', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  removeShare: (shareId: string) =>
    request(`/shares/${shareId}`, { method: 'DELETE' }),

  // Support
  reportBug: (formData: FormData) =>
    request('/support/bug', { method: 'POST', body: formData }),

  // Travels
  getTravels: () => request('/travels'),
  getActiveTravel: () => request('/travels/active'),
  getTravel: (travelId: string) => request(`/travels/${travelId}`),
  createTravel: (data: { name?: string; origin: string; destination: string; places: string[]; type?: 'BUSINESS' | 'PERSONAL'; startAt: string; endAt: string }) =>
    request('/travels', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  deleteTravel: (travelId: string) =>
    request(`/travels/${travelId}`, { method: 'DELETE' }),
  endTravel: (travelId: string) =>
    request(`/travels/${travelId}/end`, { method: 'POST' }),
  submitTravel: (travelId: string) =>
    request(`/travels/${travelId}/submit`, { method: 'POST' }),
};
