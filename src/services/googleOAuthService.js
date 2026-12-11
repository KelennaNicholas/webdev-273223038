import crypto from 'node:crypto';

const STATE_LIFETIME_MS = 10 * 60 * 1000;
const GOOGLE_AUTHORIZATION_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';

export class GoogleOAuthError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'GoogleOAuthError';
    this.code = code;
  }
}

export function isGoogleOAuthConfigured(environment = process.env) {
  return Boolean(environment.GOOGLE_CLIENT_ID?.trim() && environment.GOOGLE_CLIENT_SECRET?.trim());
}

function getCredentials(environment) {
  const clientId = environment.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = environment.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new GoogleOAuthError('not_configured', 'Google sign-in is not configured.');
  }
  return { clientId, clientSecret };
}

export function createGoogleAuthorizationUrl({
  redirectUri,
  mode = 'signin',
  userId,
  environment = process.env,
  now = Date.now()
}) {
  const { clientId, clientSecret } = getCredentials(environment);
  if (typeof redirectUri !== 'string' || redirectUri.trim() === '') {
    throw new GoogleOAuthError('invalid_redirect_uri', 'A Google redirect URI is required.');
  }
  if (mode !== 'signin' && mode !== 'link') {
    throw new GoogleOAuthError('invalid_state', 'The Google sign-in request is invalid.');
  }
  if (mode === 'link' && (!Number.isSafeInteger(userId) || userId < 1)) {
    throw new GoogleOAuthError('invalid_state', 'The Google account link request is invalid.');
  }

  const payload = {
    issuedAt: now,
    nonce: crypto.randomBytes(32).toString('base64url'),
    mode,
    ...(mode === 'link' ? { userId } : {})
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', clientSecret)
    .update(encodedPayload)
    .digest('base64url');
  const state = `${encodedPayload}.${signature}`;
  const authorizationUrl = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  authorizationUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state
  }).toString();
  return authorizationUrl.toString();
}

export function verifyGoogleOAuthState(state, {
  environment = process.env,
  now = Date.now()
} = {}) {
  const { clientSecret } = getCredentials(environment);
  if (typeof state !== 'string' || state.length > 2048) {
    throw new GoogleOAuthError('invalid_state', 'The Google sign-in request expired or is invalid.');
  }

  const [encodedPayload, signature, extra] = state.split('.');
  if (
    extra !== undefined
    || !/^[A-Za-z0-9_-]+$/.test(encodedPayload)
    || !/^[A-Za-z0-9_-]{43}$/.test(signature ?? '')
  ) {
    throw new GoogleOAuthError('invalid_state', 'The Google sign-in request expired or is invalid.');
  }

  const expectedSignature = crypto.createHmac('sha256', clientSecret)
    .update(encodedPayload)
    .digest();
  const receivedSignature = Buffer.from(signature, 'base64url');
  if (!crypto.timingSafeEqual(receivedSignature, expectedSignature)) {
    throw new GoogleOAuthError('invalid_state', 'The Google sign-in request expired or is invalid.');
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    throw new GoogleOAuthError('invalid_state', 'The Google sign-in request expired or is invalid.');
  }
  if (
    !payload
    || typeof payload !== 'object'
    || !Number.isSafeInteger(payload.issuedAt)
    || payload.issuedAt > now + 30_000
    || now - payload.issuedAt > STATE_LIFETIME_MS
    || typeof payload.nonce !== 'string'
    || !/^[A-Za-z0-9_-]{43}$/.test(payload.nonce)
    || (payload.mode !== 'signin' && payload.mode !== 'link')
    || (payload.mode === 'link' && (!Number.isSafeInteger(payload.userId) || payload.userId < 1))
    || (payload.mode === 'signin' && Object.hasOwn(payload, 'userId'))
  ) {
    throw new GoogleOAuthError('invalid_state', 'The Google sign-in request expired or is invalid.');
  }
  return payload;
}

async function requestGoogle(fetchImplementation, url, options) {
  try {
    return await fetchImplementation(url, options);
  } catch (error) {
    throw new GoogleOAuthError(
      'provider_unavailable',
      'Google sign-in is temporarily unavailable.',
      { cause: error }
    );
  }
}

async function readJsonResponse(response) {
  try {
    return await response.json();
  } catch (error) {
    throw new GoogleOAuthError(
      'provider_unavailable',
      'Google sign-in returned an invalid response.',
      { cause: error }
    );
  }
}

export async function exchangeGoogleAuthorizationCode(code, redirectUri, {
  environment = process.env,
  fetchImplementation = fetch
} = {}) {
  const { clientId, clientSecret } = getCredentials(environment);
  if (typeof code !== 'string' || code.length === 0 || code.length > 4096) {
    throw new GoogleOAuthError('invalid_code', 'Google did not return a valid sign-in code.');
  }
  if (typeof redirectUri !== 'string' || redirectUri.trim() === '') {
    throw new GoogleOAuthError('invalid_redirect_uri', 'A Google redirect URI is required.');
  }

  const tokenResponse = await requestGoogle(fetchImplementation, GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri
    }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!tokenResponse.ok) {
    throw new GoogleOAuthError('provider_rejected', 'Google could not complete sign-in.');
  }
  const tokenData = await readJsonResponse(tokenResponse);
  if (
    !tokenData
    || typeof tokenData !== 'object'
    || typeof tokenData.access_token !== 'string'
    || tokenData.access_token.length === 0
  ) {
    throw new GoogleOAuthError('provider_rejected', 'Google did not return an access token.');
  }

  const userInfoResponse = await requestGoogle(fetchImplementation, GOOGLE_USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
    signal: AbortSignal.timeout(10_000)
  });
  if (!userInfoResponse.ok) {
    throw new GoogleOAuthError('provider_rejected', 'Google could not verify the signed-in account.');
  }
  const userInfo = await readJsonResponse(userInfoResponse);
  if (
    !userInfo
    || typeof userInfo !== 'object'
    || typeof userInfo.sub !== 'string'
    || userInfo.sub.length === 0
    || typeof userInfo.email !== 'string'
    || userInfo.email.trim() === ''
    || userInfo.email_verified !== true
  ) {
    throw new GoogleOAuthError('unverified_account', 'Google did not verify the account email.');
  }

  return {
    subject: userInfo.sub,
    email: userInfo.email.trim().toLowerCase()
  };
}
