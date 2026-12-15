export const API_URL = import.meta.env.VITE_API_URL || '';

let accessToken = null;
let onTokenRefreshed = null;

export const setAccessToken = (token) => {
  accessToken = token;
};

export const setTokenRefreshHandler = (fn) => {
  onTokenRefreshed = fn;
};

export async function apiFetch(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  let res = await fetch(`${API_URL}${path}`, { ...options, headers, credentials: 'include' });

  if (res.status === 401 && !options._retry && !path.startsWith('/api/auth/')) {
    const refreshRes = await fetch(`${API_URL}/api/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    });
    if (refreshRes.ok) {
      const refData = await refreshRes.json();
      accessToken = refData.data.accessToken;
      if (onTokenRefreshed) onTokenRefreshed(refData.data.accessToken, refData.data.user);
      headers.Authorization = `Bearer ${accessToken}`;
      res = await fetch(`${API_URL}${path}`, {
        ...options,
        headers,
        credentials: 'include',
        _retry: true,
      });
    }
  }

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || 'Request failed');
  }
  return data.data;
}
