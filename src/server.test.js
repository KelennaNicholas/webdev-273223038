import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { validateEnvironment } from './environment.js';

process.env.NODE_ENV = 'test';
const [{ default: app, createApp }, { initDb, getDb }, { registerUser, createUserSession }] = await Promise.all([
  import('./server.js'),
  import('./db/database.js'),
  import('./services/authService.js')
]);

test('startup environment validation allows optional configuration and names missing required variables', () => {
  assert.doesNotThrow(() => validateEnvironment());
  assert.throws(
    () => validateEnvironment(undefined, {}),
    /Missing required environment variable\(s\): DATABASE_URL/
  );
  assert.throws(
    () => validateEnvironment(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'], {}),
    /GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET/
  );
});

test('HTTP startup names DATABASE_URL and stops before loading database modules when it is missing', () => {
  const serverPath = fileURLToPath(new URL('./server.js', import.meta.url));
  const result = spawnSync(process.execPath, [serverPath], {
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: '',
      TEST_DATABASE_URL: ''
    }
  });

  assert.ifError(result.error);
  assert.notStrictEqual(result.status, 0);
  assert.match(result.stderr, /Missing required environment variable\(s\): DATABASE_URL/);
});

async function withServer(callback, appToServe = app) {
  await initDb();
  await getDb().query('DELETE FROM call_participants');
  await getDb().query('DELETE FROM group_calls');
  await getDb().query('DELETE FROM study_notes');
  await getDb().query('DELETE FROM group_messages');
  await getDb().query('DELETE FROM study_sessions');
  await getDb().query('DELETE FROM memberships');
  await getDb().query('UPDATE study_groups SET is_open = TRUE');

  const server = http.createServer(appToServe);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;

  try {
    await callback(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function getMembershipCount(studentId, groupId) {
  const { rows } = await getDb().query(
    `SELECT COUNT(*)::int AS count FROM memberships
     WHERE student_id = $1 AND study_group_id = $2`,
    [studentId, groupId]
  );
  return rows[0].count;
}

async function getTotalMembershipCount() {
  const { rows } = await getDb().query('SELECT COUNT(*)::int AS count FROM memberships');
  return rows[0].count;
}

async function withHttpServer(callback, appToServe = app) {
  const server = http.createServer(appToServe);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://localhost:${server.address().port}`;

  try {
    await callback(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function signIn(baseUrl, email = 'student@example.com', password = 'securePassword123') {
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  return { response: loginResponse, data: await loginResponse.json() };
}

test('AC-2 Google sign-in starts authorization and returns a cookie-backed app session', async () => {
  const suffix = Date.now();
  let user;
  let authorization;
  let callbackRedirectUri;
  const googleOAuth = {
    isConfigured: () => true,
    createAuthorizationUrl: (options) => {
      authorization = options;
      return 'https://accounts.google.com/test-authorization?state=verified-state';
    },
    verifyState: (state) => {
      assert.strictEqual(state, 'verified-state');
      return { mode: 'signin' };
    },
    exchangeCode: async (code, redirectUri) => {
      assert.strictEqual(code, 'one-time-code');
      callbackRedirectUri = redirectUri;
      return { subject: `google-${suffix}`, email: user.email };
    }
  };
  const googleApp = createApp({
    googleOAuth,
    resolveGoogleUser: async (subject, email) => {
      assert.strictEqual(subject, `google-${suffix}`);
      assert.strictEqual(email, user.email);
      return user;
    }
  });

  await withServer(async (baseUrl) => {
    user = await registerUser(`google-login-${suffix}@example.com`, 'securePassword123');
    const home = await fetch(baseUrl);
    assert.match(await home.text(), /Continue with Google/);

    const providersResponse = await fetch(`${baseUrl}/api/auth/providers`);
    assert.deepStrictEqual(await providersResponse.json(), { google: true });

    const startResponse = await fetch(`${baseUrl}/api/auth/google`, { redirect: 'manual' });
    assert.strictEqual(startResponse.status, 302);
    assert.strictEqual(
      startResponse.headers.get('location'),
      'https://accounts.google.com/test-authorization?state=verified-state'
    );
    assert.strictEqual(authorization.mode, 'signin');
    assert.ok(authorization.redirectUri.endsWith('/api/auth/google/callback'));
    const stateCookie = startResponse.headers.getSetCookie()
      .find((cookie) => cookie.startsWith('study_groups_oauth_state='));
    assert.match(stateCookie, /HttpOnly/);

    const csrfFailure = await fetch(
      `${baseUrl}/api/auth/google/callback?state=verified-state&code=one-time-code`,
      { redirect: 'manual' }
    );
    assert.strictEqual(csrfFailure.headers.get('location'), '/?auth_error=invalid_state');
    assert.strictEqual(callbackRedirectUri, undefined);

    const callbackResponse = await fetch(
      `${baseUrl}/api/auth/google/callback?state=verified-state&code=one-time-code`,
      { headers: { Cookie: stateCookie.split(';')[0] }, redirect: 'manual' }
    );
    assert.strictEqual(callbackResponse.status, 302);
    assert.strictEqual(callbackResponse.headers.get('location'), '/?google_sign_in=success');
    assert.strictEqual(callbackRedirectUri, authorization.redirectUri);

    const cookies = callbackResponse.headers.getSetCookie();
    const sessionCookie = cookies.find((cookie) => cookie.startsWith('study_groups_session='));
    assert.match(sessionCookie, /HttpOnly/);
    assert.match(sessionCookie, /SameSite=Lax/);
    const memberships = await fetch(`${baseUrl}/api/study-groups/mine`, {
      headers: { Cookie: sessionCookie.split(';')[0] }
    });
    assert.strictEqual(memberships.status, 200);
  }, googleApp);
});

test('Google account linking requires the current authenticated session', async () => {
  const suffix = Date.now();
  let user;
  let authorization;
  const googleOAuth = {
    isConfigured: () => true,
    createAuthorizationUrl: (options) => {
      authorization = options;
      return 'https://accounts.google.com/test-link-authorization?state=verified-state';
    },
    verifyState: () => ({ mode: 'link', userId: user.id }),
    exchangeCode: async () => ({ subject: `linked-google-${suffix}`, email: user.email })
  };
  const googleApp = createApp({ googleOAuth });

  await withServer(async (baseUrl) => {
    user = await registerUser(`google-link-http-${suffix}@example.com`, 'securePassword123');
    const session = await createUserSession(user.id);
    const cookie = `study_groups_session=${session.token}`;

    const startResponse = await fetch(`${baseUrl}/api/auth/google/link`, {
      headers: { Cookie: cookie },
      redirect: 'manual'
    });
    assert.strictEqual(startResponse.status, 302);
    assert.strictEqual(authorization.mode, 'link');
    assert.strictEqual(authorization.userId, user.id);
    const stateCookie = startResponse.headers.getSetCookie()
      .find((cookie) => cookie.startsWith('study_groups_oauth_state='));

    const callbackResponse = await fetch(
      `${baseUrl}/api/auth/google/callback?state=verified-state&code=one-time-code`,
      { headers: { Cookie: `${cookie}; ${stateCookie.split(';')[0]}` }, redirect: 'manual' }
    );
    assert.strictEqual(callbackResponse.headers.get('location'), '/?google_sign_in=success');
    const { rows } = await getDb().query(
      'SELECT user_id FROM google_accounts WHERE google_subject = $1',
      [`linked-google-${suffix}`]
    );
    assert.deepStrictEqual(rows, [{ user_id: user.id }]);

    const unauthenticated = await fetch(`${baseUrl}/api/auth/google/link`, { redirect: 'manual' });
    assert.strictEqual(unauthenticated.status, 401);
  }, googleApp);
});

test('Google sign-in is unavailable when its credentials are not configured', async () => {
  const googleApp = createApp({
    googleOAuth: {
      isConfigured: () => false,
      createAuthorizationUrl: () => { throw new Error('Should not be called'); }
    }
  });

  await withServer(async (baseUrl) => {
    const providers = await fetch(`${baseUrl}/api/auth/providers`);
    assert.deepStrictEqual(await providers.json(), { google: false });

    const response = await fetch(`${baseUrl}/api/auth/google`, { redirect: 'manual' });
    assert.strictEqual(response.status, 503);
  }, googleApp);
});

test('recommendation response exposes its fallback state and sign-out revokes the active session', async () => {
  const uiApp = createApp({
    getRecommendations: async (groups, subject) => ({
      matches: [{ id: groups[0].id, reason: `Matches ${subject}` }],
      source: 'fallback'
    })
  });

  await withServer(async (baseUrl) => {
    const { data: login } = await signIn(baseUrl);
    const headers = { Authorization: `Bearer ${login.accessToken}` };
    const recommendation = await fetch(`${baseUrl}/api/study-groups/recommendations`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject: 'Mathematics' })
    });
    assert.strictEqual(recommendation.status, 200);
    assert.deepStrictEqual(await recommendation.json(), {
      matches: [{ id: 1, reason: 'Matches Mathematics' }],
      source: 'fallback'
    });

    const logout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers
    });
    assert.strictEqual(logout.status, 204);
    assert.match(logout.headers.getSetCookie().join(';'), /study_groups_session=.*Max-Age=0/);

    const afterLogout = await fetch(`${baseUrl}/api/study-groups/mine`, { headers });
    assert.strictEqual(afterLogout.status, 401);
  }, uiApp);
});

test('GET /health returns ok after one successful database query', async () => {
  let queryCount = 0;
  const healthApp = createApp({
    checkDatabase: async () => { queryCount += 1; }
  });

  await withHttpServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health`);

    assert.strictEqual(response.status, 200);
    assert.deepStrictEqual(await response.json(), { status: 'ok', db: 'ok' });
    assert.strictEqual(queryCount, 1);
  }, healthApp);
});

test('GET /health reports the database down when its query fails', async () => {
  const healthApp = createApp({
    checkDatabase: async () => { throw new Error('Database unavailable'); }
  });

  await withHttpServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health`);

    assert.strictEqual(response.status, 503);
    assert.deepStrictEqual(await response.json(), { status: 'error', db: 'down' });
  }, healthApp);
});

test('unknown paths return a short 404 response', async () => {
  await withHttpServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/missing-path`);

    assert.strictEqual(response.status, 404);
    assert.deepStrictEqual(await response.json(), { error: 'Not found.' });
  });
});

test('malformed JSON returns 400 without exposing parser details', async () => {
  await withHttpServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email":'
    });
    const responseText = await response.text();

    assert.strictEqual(response.status, 400);
    assert.deepStrictEqual(JSON.parse(responseText), { error: 'The request could not be read.' });
    assert.doesNotMatch(responseText, /SyntaxError|stack|entity\.parse\.failed/i);
  });
});

test('unexpected errors are logged and return a generic 500 response', async () => {
  const failure = new Error('Private database failure details');
  const failingApp = createApp({
    getAllStudyGroups: async () => { throw failure; }
  });
  const originalConsoleError = console.error;
  const loggedErrors = [];
  console.error = (...args) => loggedErrors.push(args);

  try {
    await withHttpServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/study-groups`);
      const responseText = await response.text();

      assert.strictEqual(response.status, 500);
      assert.deepStrictEqual(JSON.parse(responseText), {
        error: 'An unexpected server error occurred.'
      });
      assert.doesNotMatch(responseText, /Private database failure details|Error:|stack/i);
    }, failingApp);
  } finally {
    console.error = originalConsoleError;
  }

  assert.strictEqual(loggedErrors[0][0], failure);
  assert.match(loggedErrors[0][0].stack, /Private database failure details/);
});

test('API endpoints: login (AC-14) and get study groups (AC-15, AC-16)', async () => {
  await withServer(async (baseUrl) => {
    const { response: loginResponse, data: loginData } = await signIn(baseUrl);
    assert.strictEqual(loginResponse.status, 200);
    assert.strictEqual(loginData.success, true);
    assert.ok(loginData.user);
    assert.ok(loginData.accessToken);

    const groupsResponse = await fetch(`${baseUrl}/api/study-groups`);
    const groups = await groupsResponse.json();
    assert.strictEqual(groupsResponse.status, 200);
    assert.ok(Array.isArray(groups));
    assert.ok(groups.length >= 2);
    assert.ok(groups[0].name);
    assert.ok(groups[0].subject);
  });
});

test('AC-5 and AC-17 an authenticated student joins an open group and creates one membership', async () => {
  await withServer(async (baseUrl) => {
    const { data: login } = await signIn(baseUrl);
    const response = await fetch(`${baseUrl}/api/study-groups/1/join`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${login.accessToken}` }
    });
    const membership = await response.json();
    const { rows } = await getDb().query(
      'SELECT id FROM memberships WHERE student_id = $1 AND study_group_id = $2',
      [login.user.id, 1]
    );

    assert.strictEqual(response.status, 201);
    assert.strictEqual(membership.id, 1);
    assert.strictEqual(membership.membershipId, rows[0].id);
    assert.strictEqual(await getMembershipCount(login.user.id, 1), 1);
  });
});

test('AC-18 joining a group twice returns 409 without a duplicate membership', async () => {
  await withServer(async (baseUrl) => {
    const { data: login } = await signIn(baseUrl);
    const headers = { Authorization: `Bearer ${login.accessToken}` };
    await fetch(`${baseUrl}/api/study-groups/1/join`, { method: 'POST', headers });
    const response = await fetch(`${baseUrl}/api/study-groups/1/join`, { method: 'POST', headers });

    assert.strictEqual(response.status, 409);
    assert.strictEqual(await getMembershipCount(login.user.id, 1), 1);
  });
});

test('AC-19 joining a closed group returns 409 without creating a membership', async () => {
  await withServer(async (baseUrl) => {
    await getDb().query('UPDATE study_groups SET is_open = FALSE WHERE id = 2');
    const { data: login } = await signIn(baseUrl);
    const response = await fetch(`${baseUrl}/api/study-groups/2/join`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${login.accessToken}` }
    });

    assert.strictEqual(response.status, 409);
    assert.strictEqual(await getMembershipCount(login.user.id, 2), 0);
  });
});

test('AC-20 joining a nonexistent group returns 404 without creating a membership', async () => {
  await withServer(async (baseUrl) => {
    const { data: login } = await signIn(baseUrl);
    const response = await fetch(`${baseUrl}/api/study-groups/999/join`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${login.accessToken}` }
    });

    assert.strictEqual(response.status, 404);
    assert.strictEqual(await getMembershipCount(login.user.id, 999), 0);
  });
});

test('AC-21 joining without authentication returns 401 without creating a membership', async () => {
  await withServer(async (baseUrl) => {
    const membershipCount = await getTotalMembershipCount();
    const response = await fetch(`${baseUrl}/api/study-groups/1/join`, { method: 'POST' });

    assert.strictEqual(response.status, 401);
    assert.strictEqual(await getTotalMembershipCount(), membershipCount);
  });
});

test('joining with an invalid study group ID returns 400', async () => {
  await withServer(async (baseUrl) => {
    const { data: login } = await signIn(baseUrl);
    const response = await fetch(`${baseUrl}/api/study-groups/invalid/join`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${login.accessToken}` }
    });

    assert.strictEqual(response.status, 400);
  });
});

test('PATCH without a session returns 401 before calling the update service', async () => {
  let serviceCalled = false;
  const unauthenticatedTestApp = createApp({
    updateStudyGroup() {
      serviceCalled = true;
      throw new Error('Update service should not be called');
    }
  });

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/study-groups/1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Updated group' })
    });

    assert.strictEqual(response.status, 401);
    assert.strictEqual(serviceCalled, false);
  }, unauthenticatedTestApp);
});

test('PATCH by a signed-in non-owner returns 403 from the update service', async () => {
  await withServer(async (baseUrl) => {
    const email = `non-owner-${Date.now()}@example.com`;
    const password = 'securePassword123';
    await registerUser(email, password);
    const { data: login } = await signIn(baseUrl, email, password);
    const response = await fetch(`${baseUrl}/api/study-groups/1`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${login.accessToken}`
      },
      body: JSON.stringify({ name: 'Updated group' })
    });

    assert.strictEqual(response.status, 403);
    assert.strictEqual(
      (await getDb().query('SELECT name FROM study_groups WHERE id = 1')).rows[0].name,
      'Math Wizards'
    );
  });
});

test('AC-3 an authenticated student creates a study group saved with their creator ID', async () => {
  await withServer(async (baseUrl) => {
    const { data: login } = await signIn(baseUrl);
    const response = await fetch(`${baseUrl}/api/study-groups`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${login.accessToken}`
      },
      body: JSON.stringify({
        name: 'Physics Circle',
        subject: 'Physics',
        description: 'Weekly physics study'
      })
    });
    const group = await response.json();

    assert.strictEqual(response.status, 201);
    assert.strictEqual(group.name, 'Physics Circle');
    assert.strictEqual(group.creator_id, login.user.id);
    const groupsResponse = await fetch(`${baseUrl}/api/study-groups`);
    const groups = await groupsResponse.json();
    assert.ok(groups.some((item) => item.id === group.id && item.name === 'Physics Circle'));
    assert.strictEqual(
      (await getDb().query('SELECT creator_id FROM study_groups WHERE id = $1', [group.id])).rows[0].creator_id,
      login.user.id
    );
  });
});

test('AC-6 a group member schedules a session that appears on the group schedule', async () => {
  await withServer(async (baseUrl) => {
    const { data: login } = await signIn(baseUrl);
    const headers = { Authorization: `Bearer ${login.accessToken}` };
    await fetch(`${baseUrl}/api/study-groups/1/join`, { method: 'POST', headers });
    const scheduledAt = '2026-12-01T18:30:00.000Z';
    const createResponse = await fetch(`${baseUrl}/api/study-groups/1/sessions`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scheduledAt })
    });
    const created = await createResponse.json();
    const listResponse = await fetch(`${baseUrl}/api/study-groups/1/sessions`, { headers });
    const sessions = await listResponse.json();

    assert.strictEqual(createResponse.status, 201);
    assert.strictEqual(created.study_group_id, 1);
    assert.strictEqual(created.scheduled_at, scheduledAt);
    assert.ok(sessions.some((session) => session.id === created.id));
    assert.strictEqual(
      (await getDb().query('SELECT created_by FROM study_sessions WHERE id = $1', [created.id])).rows[0].created_by,
      login.user.id
    );
  });
});

test('AC-7 a group member sends a message that the recipient sees in the conversation', async () => {
  await withServer(async (baseUrl) => {
    const first = await signIn(baseUrl);
    const secondEmail = `message-recipient-${Date.now()}@example.com`;
    const secondUser = await registerUser(secondEmail, 'securePassword123');
    const second = await signIn(baseUrl, secondEmail, 'securePassword123');
    for (const login of [first.data, second.data]) {
      await fetch(`${baseUrl}/api/study-groups/1/join`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${login.accessToken}` }
      });
    }

    const sendResponse = await fetch(`${baseUrl}/api/study-groups/1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${first.data.accessToken}`
      },
      body: JSON.stringify({ recipientId: secondUser.id, body: 'Meet after class?' })
    });
    const sent = await sendResponse.json();
    const senderConversationResponse = await fetch(`${baseUrl}/api/study-groups/1/messages`, {
      headers: { Authorization: `Bearer ${first.data.accessToken}` }
    });
    const senderConversation = await senderConversationResponse.json();
    const conversationResponse = await fetch(`${baseUrl}/api/study-groups/1/messages`, {
      headers: { Authorization: `Bearer ${second.data.accessToken}` }
    });
    const conversation = await conversationResponse.json();

    assert.strictEqual(sendResponse.status, 201);
    assert.strictEqual(conversationResponse.status, 200);
    assert.ok(senderConversation.some((message) => message.id === sent.id));
    assert.ok(conversation.some((message) =>
      message.id === sent.id && message.body === 'Meet after class?'
    ));
  });
});

test('AC-8 a group member uploads notes that another member can open and download', async () => {
  await withServer(async (baseUrl) => {
    const first = await signIn(baseUrl);
    const secondEmail = `notes-reader-${Date.now()}@example.com`;
    await registerUser(secondEmail, 'securePassword123');
    const second = await signIn(baseUrl, secondEmail, 'securePassword123');
    for (const login of [first.data, second.data]) {
      await fetch(`${baseUrl}/api/study-groups/1/join`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${login.accessToken}` }
      });
    }

    const uploadResponse = await fetch(`${baseUrl}/api/study-groups/1/notes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${first.data.accessToken}`
      },
      body: JSON.stringify({ name: 'lecture-notes.txt', content: 'Key ideas from today.' })
    });
    const note = await uploadResponse.json();
    const listResponse = await fetch(`${baseUrl}/api/study-groups/1/notes`, {
      headers: { Authorization: `Bearer ${second.data.accessToken}` }
    });
    const notes = await listResponse.json();
    const downloadResponse = await fetch(
      `${baseUrl}/api/study-groups/1/notes/${note.id}`,
      { headers: { Authorization: `Bearer ${second.data.accessToken}` } }
    );

    assert.strictEqual(uploadResponse.status, 201);
    assert.ok(notes.some((item) => item.id === note.id && item.name === 'lecture-notes.txt'));
    assert.strictEqual(downloadResponse.status, 200);
    assert.match(downloadResponse.headers.get('content-disposition'), /attachment/);
    assert.strictEqual(await downloadResponse.text(), 'Key ideas from today.');
  });
});

test('AC-9 a non-member is denied access to shared notes and cannot download them', async () => {
  await withServer(async (baseUrl) => {
    const member = await signIn(baseUrl);
    await fetch(`${baseUrl}/api/study-groups/1/join`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${member.data.accessToken}` }
    });
    const uploadResponse = await fetch(`${baseUrl}/api/study-groups/1/notes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${member.data.accessToken}`
      },
      body: JSON.stringify({ name: 'private-to-members.txt', content: 'Members only.' })
    });
    const note = await uploadResponse.json();
    const outsiderEmail = `notes-outsider-${Date.now()}@example.com`;
    await registerUser(outsiderEmail, 'securePassword123');
    const outsider = await signIn(baseUrl, outsiderEmail, 'securePassword123');
    const headers = { Authorization: `Bearer ${outsider.data.accessToken}` };
    const listResponse = await fetch(`${baseUrl}/api/study-groups/1/notes`, { headers });
    const downloadResponse = await fetch(`${baseUrl}/api/study-groups/1/notes/${note.id}`, { headers });

    assert.strictEqual(listResponse.status, 403);
    assert.strictEqual(downloadResponse.status, 403);
    assert.match((await downloadResponse.json()).error, /members/i);
  });
});

test('AC-10 a member starts an active voice or video call another member can join', async () => {
  await withServer(async (baseUrl) => {
    const first = await signIn(baseUrl);
    const secondEmail = `call-member-${Date.now()}@example.com`;
    const secondUser = await registerUser(secondEmail, 'securePassword123');
    const second = await signIn(baseUrl, secondEmail, 'securePassword123');
    for (const login of [first.data, second.data]) {
      await fetch(`${baseUrl}/api/study-groups/1/join`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${login.accessToken}` }
      });
    }

    const startResponse = await fetch(`${baseUrl}/api/study-groups/1/calls`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${first.data.accessToken}`
      },
      body: JSON.stringify({ mediaType: 'video' })
    });
    const call = await startResponse.json();
    const joinResponse = await fetch(`${baseUrl}/api/study-groups/1/calls/${call.id}/join`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${second.data.accessToken}` }
    });
    const joinedCall = await joinResponse.json();

    assert.strictEqual(startResponse.status, 201);
    assert.strictEqual(call.status, 'active');
    assert.strictEqual(call.media_type, 'video');
    assert.strictEqual(joinResponse.status, 200);
    assert.strictEqual(joinedCall.status, 'active');
    assert.deepStrictEqual(
      joinedCall.participants.map((participant) => participant.user_id),
      [first.data.user.id, secondUser.id]
    );
  });
});

test('AC-12 the browser does not show payment prompts or paid-only options', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(baseUrl);
    const page = await response.text();

    assert.strictEqual(response.status, 200);
    assert.doesNotMatch(page, /payment|subscribe|premium|paid.only/i);
  });
});
