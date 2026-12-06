import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.STUDY_GROUP_DB_PATH = ':memory:';
const [{ handle }, { initDb, getDb }, { createUserSession, registerUser }, { createStudySession }] = await Promise.all([
  import('./server.js'),
  import('../src/db/database.js'),
  import('../src/services/authService.js'),
  import('../src/services/studyGroupService.js')
]);

test('AC-11 MCP study-group actions reuse service rules for members and non-members', async () => {
  await initDb();
  await getDb().query('DELETE FROM memberships WHERE study_group_id = $1', [1]);
  const memberSession = await createUserSession(1);
  const joinReply = await handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'join_study_group',
      arguments: { token: memberSession.token, groupId: 1 }
    }
  });
  const joined = JSON.parse(joinReply.result.content[0].text);

  assert.strictEqual(joined.id, 1);
  const { rows } = await getDb().query(
    'SELECT COUNT(*)::int AS count FROM memberships WHERE student_id = $1 AND study_group_id = $2',
    [1, 1]
  );
  assert.strictEqual(rows[0].count, 1);

  await createStudySession(1, 1, '2026-12-01T18:30:00.000Z');
  const outsider = await registerUser(`mcp-outsider-${Date.now()}@example.com`, 'securePassword123');
  const outsiderSession = await createUserSession(outsider.id);
  const deniedReply = await handle({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: {
      name: 'list_group_sessions',
      arguments: { token: outsiderSession.token, groupId: 1 }
    }
  });

  assert.strictEqual(deniedReply.result.isError, true);
  assert.match(deniedReply.result.content[0].text, /members/i);
});
