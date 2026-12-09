// Amrod Vendor API client — https://newapidocs.amrod.co.za
// Tokens live for 1 hour; all catalogue endpoints return the full dataset in a single call.

const IDENTITY_URL = process.env.AMROD_IDENTITY_URL || 'https://identity.amrod.co.za/VendorLogin';
const API_URL = (process.env.AMROD_API_URL || 'https://vendorapi.amrod.co.za/api/v1').replace(/\/$/, '');
const TOKEN_TTL_MS = 55 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;

class AmrodError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'AmrodError';
    this.code = code;
  }
}

let cachedToken = null;

function isConfigured() {
  return Boolean(process.env.AMROD_USERNAME && process.env.AMROD_PASSWORD && process.env.AMROD_CUSTOMER_CODE);
}

async function getToken(forceRefresh = false) {
  if (!forceRefresh && cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.value;
  if (!isConfigured()) {
    throw new AmrodError('Amrod is not configured. Set AMROD_USERNAME, AMROD_PASSWORD and AMROD_CUSTOMER_CODE.', 'NOT_CONFIGURED');
  }

  const res = await fetch(IDENTITY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      UserName: process.env.AMROD_USERNAME,
      Password: process.env.AMROD_PASSWORD,
      CustomerCode: process.env.AMROD_CUSTOMER_CODE,
    }),
    signal: AbortSignal.timeout(30000),
  });

  // Failed logins come back as a plain message such as "Invalid User" or "API Access Denied"
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { /* plain-text response */ }
  const token = data && typeof data === 'object' ? (data.token || data.Token || data.access_token) : null;

  if (!res.ok || !token) {
    const reason = (data && (data.message || data.Message)) || text || `HTTP ${res.status}`;
    throw new AmrodError(`Amrod login failed: ${String(reason).slice(0, 200)}`, 'AUTH_FAILED');
  }

  cachedToken = { value: token, expiresAt: Date.now() + TOKEN_TTL_MS };
  return token;
}

async function request(path) {
  const send = async (token) => fetch(API_URL + path, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  let res = await send(await getToken());
  if (res.status === 401) res = await send(await getToken(true));

  if (res.status === 204) {
    throw new AmrodError('Amrod returned no data. The API is offline daily from 00:00 to 01:00 (SAST).', 'NO_CONTENT');
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new AmrodError(`Amrod ${path} failed with HTTP ${res.status}: ${body.slice(0, 200)}`, 'HTTP_ERROR');
  }

  const data = await res.json();
  if (Array.isArray(data)) return data;
  return data.items || data.data || data.value || [];
}

module.exports = {
  AmrodError,
  isConfigured,
  getToken,
  getProductsWithBranding: () => request('/Products/GetProductsAndBranding'),
  getPrices: () => request('/Prices/'),
  getStock: () => request('/Stock/'),
  getUpdatedStock: () => request('/Stock/GetUpdated'),
  getCategories: () => request('/Categories/'),
};
