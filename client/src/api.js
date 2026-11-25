// Thin fetch wrapper. Errors carry .status and .fields (per-field messages from the server).
export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || res.statusText);
    err.status = res.status;
    err.fields = data.fields || {};
    throw err;
  }
  return data;
}

export async function searchCatalog(params) {
  // Clean empty params so we don't send clutter
  const queryParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== '' && value !== false) {
      queryParams.append(key, value);
    }
  }
  const response = await fetch(`/api/catalog?${queryParams.toString()}`);
  if (!response.ok) throw new Error('Search failed');
  return response.json();
}

// Adding Material Detail
export async function getMaterialDetail(id) {
  const response = await fetch(`/api/catalog/${id}`); 
  if (!response.ok) throw new Error('Failed to fetch details');
  return response.json();
}

export async function checkoutItem(payload) {
  return api('/staff/checkout', {
    method: 'POST',
    body: payload,
  });
}

export async function returnItem(payload) {
  return api('/staff/return', {
    method: 'POST',
    body: payload,
  });
}