import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createGoogleAuthorizationUrl,
  exchangeGoogleAuthorizationCode,
  GoogleOAuthError,
  isGoogleOAuthConfigured,
  verifyGoogleOAuthState
} from './googleOAuthService.js';

const environment = {
  GOOGLE_CLIENT_ID: 'test-client-id',
  GOOGLE_CLIENT_SECRET: 'test-client-secret'
};

function signState(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', environment.GOOGLE_CLIENT_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

function response(data, ok = true) {
  return { ok, json: async () => data };
}

test('Google OAuth configuration and authorization URL include the callback and signed state', () => {
  assert.strictEqual(isGoogleOAuthConfigured(environment), true);
  assert.strictEqual(isGoogleOAuthConfigured({}), false);
  assert.strictEqual(isGoogleOAuthConfigured({ GOOGLE_CLIENT_ID: environment.GOOGLE_CLIENT_ID }), false);

  const url = new URL(createGoogleAuthorizationUrl({
    redirectUri: 'https://groups.example/api/auth/google/callback',
    environment,
    now: 1000
  }));
  assert.strictEqual(url.origin, 'https://accounts.google.com');
  assert.strictEqual(url.searchParams.get('client_id'), environment.GOOGLE_CLIENT_ID);
  assert.strictEqual(url.searchParams.get('redirect_uri'), 'https://groups.example/api/auth/google/callback');
  assert.strictEqual(url.searchParams.get('scope'), 'openid email profile');
  const verifiedState = verifyGoogleOAuthState(url.searchParams.get('state'), { environment, now: 1000 });
  assert.strictEqual(verifiedState.issuedAt, 1000);
  assert.strictEqual(verifiedState.mode, 'signin');
  assert.match(verifiedState.nonce, /^[A-Za-z0-9_-]{43}$/);
});

test('Google OAuth authorization rejects missing configuration and invalid inputs', () => {
  assert.throws(
    () => createGoogleAuthorizationUrl({ redirectUri: 'https://groups.example/callback', environment: {} }),
    (error) => error instanceof GoogleOAuthError && error.code === 'not_configured'
  );
  assert.throws(
    () => createGoogleAuthorizationUrl({ redirectUri: '', environment }),
    (error) => error instanceof GoogleOAuthError && error.code === 'invalid_redirect_uri'
  );
  assert.throws(
    () => createGoogleAuthorizationUrl({ redirectUri: 5, environment }),
    (error) => error instanceof GoogleOAuthError && error.code === 'invalid_redirect_uri'
  );
  assert.throws(
    () => createGoogleAuthorizationUrl({ redirectUri: 'https://groups.example/callback', mode: 'other', environment }),
    (error) => error instanceof GoogleOAuthError && error.code === 'invalid_state'
  );
  assert.throws(
    () => createGoogleAuthorizationUrl({
      redirectUri: 'https://groups.example/callback',
      mode: 'link',
      userId: 0,
      environment
    }),
    (error) => error instanceof GoogleOAuthError && error.code === 'invalid_state'
  );
  assert.throws(
    () => createGoogleAuthorizationUrl({
      redirectUri: 'https://groups.example/callback',
      mode: 'link',
      userId: '17',
      environment
    }),
    (error) => error instanceof GoogleOAuthError && error.code === 'invalid_state'
  );
});

test('Google OAuth state rejects malformed, altered, expired, future, and invalid signed states', () => {
  const valid = createGoogleAuthorizationUrl({
    redirectUri: 'https://groups.example/callback',
    environment,
    now: 1_000_000
  });
  const state = new URL(valid).searchParams.get('state');
  const [encodedPayload, signature] = state.split('.');
  const alteredSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  for (const invalidState of [
    null,
    `${state}.extra`,
    `${encodedPayload}.${alteredSignature}`,
    `${encodedPayload}.short`,
    encodedPayload,
    '%%%'
  ]) {
    assert.throws(
      () => verifyGoogleOAuthState(invalidState, { environment, now: 1_000_000 }),
      (error) => error instanceof GoogleOAuthError && error.code === 'invalid_state'
    );
  }
  assert.throws(
    () => verifyGoogleOAuthState('x'.repeat(2049), { environment, now: 1_000_000 }),
    (error) => error.code === 'invalid_state'
  );
  assert.throws(
    () => verifyGoogleOAuthState(state, { environment, now: 1_700_001 }),
    (error) => error.code === 'invalid_state'
  );

  const futureState = signState({
    issuedAt: 1_040_001,
    nonce: crypto.randomBytes(32).toString('base64url'),
    mode: 'signin'
  });
  assert.throws(
    () => verifyGoogleOAuthState(futureState, { environment, now: 1_000_000 }),
    (error) => error.code === 'invalid_state'
  );

  for (const payload of [
    null,
    17,
    {},
    { issuedAt: 1_000_000, nonce: 'bad', mode: 'signin' },
    { issuedAt: 1_000_000, nonce: 17, mode: 'signin' },
    { issuedAt: 1_000_000, nonce: crypto.randomBytes(32).toString('base64url'), mode: 'other' },
    { issuedAt: 1_000_000, nonce: crypto.randomBytes(32).toString('base64url'), mode: 'link' },
    {
      issuedAt: 1_000_000,
      nonce: crypto.randomBytes(32).toString('base64url'),
      mode: 'link',
      userId: '17'
    },
    { issuedAt: 1_000_000, nonce: crypto.randomBytes(32).toString('base64url'), mode: 'signin', userId: 3 }
  ]) {
    assert.throws(
      () => verifyGoogleOAuthState(signState(payload), { environment, now: 1_000_000 }),
      (error) => error.code === 'invalid_state'
    );
  }
  const invalidJson = Buffer.from('not-json').toString('base64url');
  const invalidJsonSignature = crypto.createHmac('sha256', environment.GOOGLE_CLIENT_SECRET)
    .update(invalidJson)
    .digest('base64url');
  assert.throws(
    () => verifyGoogleOAuthState(`${invalidJson}.${invalidJsonSignature}`, {
      environment,
      now: 1_000_000
    }),
    (error) => error.code === 'invalid_state'
  );
});

test('Google OAuth accepts a link state only with a valid user ID', () => {
  const url = new URL(createGoogleAuthorizationUrl({
    redirectUri: 'https://groups.example/callback',
    mode: 'link',
    userId: 17,
    environment,
    now: 4000
  }));
  const payload = verifyGoogleOAuthState(url.searchParams.get('state'), {
    environment,
    now: 4000
  });
  assert.strictEqual(payload.mode, 'link');
  assert.strictEqual(payload.userId, 17);
  assert.match(payload.nonce, /^[A-Za-z0-9_-]{43}$/);
});

test('Google OAuth defaults to the process configuration and platform fetch', async () => {
  const previousClientId = process.env.GOOGLE_CLIENT_ID;
  const previousClientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const previousFetch = globalThis.fetch;
  process.env.GOOGLE_CLIENT_ID = environment.GOOGLE_CLIENT_ID;
  process.env.GOOGLE_CLIENT_SECRET = environment.GOOGLE_CLIENT_SECRET;
  globalThis.fetch = async (url) => url === 'https://oauth2.googleapis.com/token'
    ? response({ access_token: 'default-fetch-token' })
    : response({ sub: 'default-fetch-subject', email: 'default@example.com', email_verified: true });

  try {
    assert.strictEqual(isGoogleOAuthConfigured(), true);
    const url = new URL(createGoogleAuthorizationUrl({
      redirectUri: 'http://localhost:3000/api/auth/google/callback'
    }));
    assert.strictEqual(verifyGoogleOAuthState(url.searchParams.get('state')).mode, 'signin');
    assert.deepStrictEqual(await exchangeGoogleAuthorizationCode(
      'default-code',
      'http://localhost:3000/api/auth/google/callback'
    ), {
      subject: 'default-fetch-subject',
      email: 'default@example.com'
    });
  } finally {
    if (previousClientId === undefined) {
      delete process.env.GOOGLE_CLIENT_ID;
    } else {
      process.env.GOOGLE_CLIENT_ID = previousClientId;
    }
    if (previousClientSecret === undefined) {
      delete process.env.GOOGLE_CLIENT_SECRET;
    } else {
      process.env.GOOGLE_CLIENT_SECRET = previousClientSecret;
    }
    globalThis.fetch = previousFetch;
  }
});

test('Google OAuth exchanges a code and returns only a verified Google identity', async () => {
  const calls = [];
  const profile = await exchangeGoogleAuthorizationCode('authorization-code', 'https://groups.example/callback', {
    environment,
    fetchImplementation: async (url, options) => {
      calls.push({ url, options });
      return calls.length === 1
        ? response({ access_token: 'provider-access-token' })
        : response({ sub: 'google-subject', email: 'Student@Example.com', email_verified: true });
    }
  });
  assert.deepStrictEqual(profile, { subject: 'google-subject', email: 'student@example.com' });
  assert.strictEqual(calls[0].url, 'https://oauth2.googleapis.com/token');
  assert.strictEqual(new URLSearchParams(calls[0].options.body).get('code'), 'authorization-code');
  assert.strictEqual(calls[1].url, 'https://openidconnect.googleapis.com/v1/userinfo');
  assert.strictEqual(calls[1].options.headers.Authorization, 'Bearer provider-access-token');
});

test('Google OAuth reports invalid callback input and provider failures', async () => {
  await assert.rejects(
    exchangeGoogleAuthorizationCode('', 'https://groups.example/callback', { environment }),
    (error) => error.code === 'invalid_code'
  );
  await assert.rejects(
    exchangeGoogleAuthorizationCode(17, 'https://groups.example/callback', { environment }),
    (error) => error.code === 'invalid_code'
  );
  await assert.rejects(
    exchangeGoogleAuthorizationCode(`x${'x'.repeat(4096)}`, 'https://groups.example/callback', { environment }),
    (error) => error.code === 'invalid_code'
  );
  await assert.rejects(
    exchangeGoogleAuthorizationCode('code', '', { environment }),
    (error) => error.code === 'invalid_redirect_uri'
  );
  await assert.rejects(
    exchangeGoogleAuthorizationCode('code', 17, { environment }),
    (error) => error.code === 'invalid_redirect_uri'
  );
  await assert.rejects(
    exchangeGoogleAuthorizationCode('code', 'https://groups.example/callback', {
      environment: {},
      fetchImplementation: async () => response({})
    }),
    (error) => error.code === 'not_configured'
  );
  await assert.rejects(
    exchangeGoogleAuthorizationCode('code', 'https://groups.example/callback', {
      environment,
      fetchImplementation: async () => { throw new Error('network unavailable'); }
    }),
    (error) => error.code === 'provider_unavailable'
  );
  await assert.rejects(
    exchangeGoogleAuthorizationCode('code', 'https://groups.example/callback', {
      environment,
      fetchImplementation: async () => response({}, false)
    }),
    (error) => error.code === 'provider_rejected'
  );
  await assert.rejects(
    exchangeGoogleAuthorizationCode('code', 'https://groups.example/callback', {
      environment,
      fetchImplementation: async () => response({})
    }),
    (error) => error.code === 'provider_rejected'
  );
  await assert.rejects(
    exchangeGoogleAuthorizationCode('code', 'https://groups.example/callback', {
      environment,
      fetchImplementation: async () => response({ access_token: '' })
    }),
    (error) => error.code === 'provider_rejected'
  );
  await assert.rejects(
    exchangeGoogleAuthorizationCode('code', 'https://groups.example/callback', {
      environment,
      fetchImplementation: async (url) => url === 'https://oauth2.googleapis.com/token'
        ? response({ access_token: 'token' })
        : response({}, false)
    }),
    (error) => error.code === 'provider_rejected'
  );
  await assert.rejects(
    exchangeGoogleAuthorizationCode('code', 'https://groups.example/callback', {
      environment,
      fetchImplementation: async (url) => url === 'https://oauth2.googleapis.com/token'
        ? response({ access_token: 'token' })
        : response({ sub: 'subject', email: 'student@example.com', email_verified: false })
    }),
    (error) => error.code === 'unverified_account'
  );
  for (const userInfo of [
    null,
    {},
    { sub: '', email: 'student@example.com', email_verified: true },
    { sub: 'subject', email: 17, email_verified: true },
    { sub: 'subject', email: '  ', email_verified: true }
  ]) {
    await assert.rejects(
      exchangeGoogleAuthorizationCode('code', 'https://groups.example/callback', {
        environment,
        fetchImplementation: async (url) => url === 'https://oauth2.googleapis.com/token'
          ? response({ access_token: 'token' })
          : response(userInfo)
      }),
      (error) => error.code === 'unverified_account'
    );
  }
  await assert.rejects(
    exchangeGoogleAuthorizationCode('code', 'https://groups.example/callback', {
      environment,
      fetchImplementation: async () => ({ ok: true, json: async () => { throw new Error('invalid JSON'); } })
    }),
    (error) => error.code === 'provider_unavailable'
  );
});
