import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { getDb, initDb } from '../db/database.js';
import { registerUser } from './authService.js';
import {
  createStudyGroup,
  getAllStudyGroups,
  getStudentStudyGroups,
  joinStudyGroup,
  searchStudyGroups,
  StudyGroupError,
  listGroupSessions,
  createStudySession,
  sendGroupMessage,
  listGroupMessages,
  uploadStudyNote,
  listStudyNotes,
  getStudyNote,
  listGroupCalls,
  startGroupCall,
  joinGroupCall,
  updateStudyGroup
} from './studyGroupService.js';

async function withMembershipDb(callback) {
  await initDb();
  const db = getDb();
  await db.query('DELETE FROM memberships WHERE student_id = $1 AND study_group_id IN ($2, $3)', [1, 1, 2]);
  await db.query('UPDATE study_groups SET is_open = TRUE WHERE id = 2');
  try {
    await callback(db);
  } finally {
    await db.query('DELETE FROM memberships WHERE student_id = $1 AND study_group_id IN ($2, $3)', [1, 1, 2]);
    await db.query('UPDATE study_groups SET is_open = TRUE WHERE id = 2');
  }
}

function createSynchronousDatabase() {
  const group = {
    id: 41,
    name: 'Synchronous Group',
    subject: 'History',
    description: 'Synchronous service test',
    is_open: true,
    creator_id: 1
  };
  const memberships = new Set();
  const sessions = [];
  const messages = [];
  const notes = [];
  const calls = [];
  const participants = [];
  let nextId = 1;
  let membershipInsertError;
  const rows = (items) => ({ rows: items });

  return {
    group,
    setMembershipInsertError(error) {
      membershipInsertError = error;
    },
    query(sql, values = []) {
      if (sql.startsWith('SELECT id FROM memberships')) {
        return rows(memberships.has(`${values[0]}:${values[1]}`) ? [{ id: 1 }] : []);
      }
      if (sql.startsWith('INSERT INTO memberships')) {
        if (membershipInsertError) throw membershipInsertError;
        const key = `${values[0]}:${values[1]}`;
        if (memberships.has(key)) throw new Error('UNIQUE constraint failed');
        memberships.add(key);
        return rows([{ id: nextId++ }]);
      }
      if (sql.includes('is_open, creator_id FROM study_groups')) {
        return rows(group.id === values[0] ? [{ ...group }] : []);
      }
      if (sql.startsWith('SELECT id, name, subject, description FROM study_groups')) {
        return rows(group.id === values[0] || !sql.includes('WHERE id = $1') ? [{
          id: group.id,
          name: group.name,
          subject: group.subject,
          description: group.description
        }] : []);
      }
      if (sql.startsWith('INSERT INTO study_groups')) {
        return rows([{
          id: group.id,
          name: values[0],
          subject: values[1],
          description: values[2],
          creator_id: values[3]
        }]);
      }
      if (sql.startsWith('SELECT groups.id')) {
        return rows(memberships.has(`${values[0]}:${group.id}`) ? [{
          id: group.id,
          name: group.name,
          subject: group.subject,
          description: group.description
        }] : []);
      }
      if (sql.startsWith('SELECT id, study_group_id, scheduled_at FROM study_sessions')) {
        return rows(sessions.filter((session) => session.study_group_id === values[0]));
      }
      if (sql.startsWith('INSERT INTO study_sessions')) {
        const session = {
          id: nextId++,
          study_group_id: values[0],
          scheduled_at: values[1]
        };
        sessions.push(session);
        return rows([session]);
      }
      if (sql.startsWith('INSERT INTO group_messages')) {
        if (!memberships.has(`${values[4]}:${values[0]}`)) return rows([]);
        const message = {
          id: nextId++,
          study_group_id: values[0],
          sender_id: values[1],
          recipient_id: values[2],
          body: values[3]
        };
        messages.push(message);
        return rows([message]);
      }
      if (sql.startsWith('SELECT id, study_group_id, sender_id, recipient_id, body, sent_at')) {
        return rows(messages.filter((message) =>
          message.study_group_id === values[0] &&
          (message.sender_id === values[1] || message.recipient_id === values[1])
        ));
      }
      if (sql.startsWith('INSERT INTO study_notes')) {
        const note = {
          id: nextId++,
          study_group_id: values[0],
          uploader_id: values[1],
          name: values[2],
          content: values[3]
        };
        notes.push(note);
        return rows([note]);
      }
      if (sql.startsWith('SELECT id, study_group_id, uploader_id, name, content, uploaded_at FROM study_notes')) {
        return rows(notes.filter((note) => note.id === values[0] && note.study_group_id === values[1]));
      }
      if (sql.startsWith('SELECT id, study_group_id, uploader_id, name, uploaded_at FROM study_notes')) {
        return rows(notes.filter((note) => note.study_group_id === values[0]));
      }
      if (sql.startsWith('INSERT INTO group_calls')) {
        const call = {
          id: nextId++,
          study_group_id: values[0],
          started_by: values[1],
          media_type: values[2]
        };
        calls.push(call);
        return rows([{ id: call.id }]);
      }
      if (sql.startsWith('INSERT INTO call_participants')) {
        if (!participants.some((participant) =>
          participant.call_id === values[0] && participant.user_id === values[1]
        )) {
          participants.push({ call_id: values[0], user_id: values[1] });
        }
        return rows([]);
      }
      if (sql.startsWith('SELECT id FROM group_calls')) {
        return rows(calls.filter((call) =>
          call.id === values[0] && call.study_group_id === values[1]
        ).map((call) => ({ id: call.id })));
      }
      if (sql.startsWith('SELECT id, study_group_id, started_by, media_type, started_at FROM group_calls WHERE id = $1')) {
        return rows(calls.filter((call) =>
          call.id === values[0] && call.study_group_id === values[1]
        ));
      }
      if (sql.startsWith('SELECT id, study_group_id, started_by, media_type, started_at FROM group_calls')) {
        return rows(calls.filter((call) => call.study_group_id === values[0]));
      }
      if (sql.startsWith('SELECT user_id, joined_at FROM call_participants')) {
        return rows(participants
          .filter((participant) => participant.call_id === values[0])
          .map(({ user_id }) => ({ user_id })));
      }
      if (sql.startsWith('UPDATE study_groups SET')) {
        const assignments = sql.match(/SET (.+) WHERE/)[1].split(', ');
        assignments.forEach((assignment, index) => {
          group[assignment.split(' = ')[0]] = values[index];
        });
        return rows([]);
      }
      throw new Error(`Unexpected query: ${sql}`);
    }
  };
}

test('AC-4, AC-15 & AC-16: search or retrieve study groups or handle empty state', async () => {
  await initDb();
  const groups = await searchStudyGroups('Mathematics');
  assert.ok(Array.isArray(groups), 'Should return an array of groups');
  assert.ok(groups.length > 0, 'Search should find matching groups');
  assert.ok(groups.every((group) =>
    `${group.name} ${group.subject} ${group.description}`.toLowerCase().includes('mathematics')
  ));
  const allGroups = await getAllStudyGroups();
  assert.ok(allGroups[0].name, 'Group should have a name');
  assert.ok(allGroups[0].subject, 'Group should have a subject');
});

test('AC-17 joining an open group creates one membership visible in the student group list', async () => {
  await withMembershipDb(async (db) => {
    const group = await joinStudyGroup(1, 1, db);
    assert.strictEqual(group.id, 1);
    assert.ok(group.membershipId);
    assert.deepStrictEqual((await getStudentStudyGroups(1, db)).map((item) => item.id), [1]);
    const { rows } = await db.query('SELECT COUNT(*)::int AS count FROM memberships');
    assert.strictEqual(rows[0].count, 1);
  });
});

test('AC-18 joining a group again is refused without creating another membership', async () => {
  await withMembershipDb(async (db) => {
    await joinStudyGroup(1, 1, db);
    await assert.rejects(
      joinStudyGroup(1, 1, db),
      (error) => error instanceof StudyGroupError && error.code === 'ALREADY_MEMBER'
    );
    const { rows } = await db.query('SELECT COUNT(*)::int AS count FROM memberships');
    assert.strictEqual(rows[0].count, 1);

    const raceDatabase = {
      async query(sql, values) {
        if (sql.includes('INSERT INTO memberships')) {
          await db.query(sql, values);
          const error = new Error('Membership already exists');
          error.code = '23505';
          throw error;
        }
        return db.query(sql, values);
      }
    };
    const concurrentDatabase = {
      query: raceDatabase.query.bind(raceDatabase)
    };
    await db.query('DELETE FROM memberships WHERE student_id = $1 AND study_group_id = $2', [1, 1]);
    await assert.rejects(
      joinStudyGroup(1, 1, concurrentDatabase),
      (error) => error instanceof StudyGroupError && error.code === 'ALREADY_MEMBER'
    );
    const { rows: raceRows } = await db.query('SELECT COUNT(*)::int AS count FROM memberships');
    assert.strictEqual(raceRows[0].count, 1);
  });
});

test('AC-19 joining a closed group is refused without creating a membership', async () => {
  await withMembershipDb(async (db) => {
    await db.query('UPDATE study_groups SET is_open = FALSE WHERE id = 2');
    await assert.rejects(
      joinStudyGroup(1, 2, db),
      (error) => error instanceof StudyGroupError && error.code === 'GROUP_CLOSED'
    );
    const { rows } = await db.query('SELECT COUNT(*)::int AS count FROM memberships');
    assert.strictEqual(rows[0].count, 0);
  });
});

test('AC-20 joining a nonexistent group is refused without creating a membership', async () => {
  await withMembershipDb(async (db) => {
    await assert.rejects(
      joinStudyGroup(1, 999, db),
      (error) => error instanceof StudyGroupError && error.code === 'GROUP_NOT_FOUND'
    );
    const { rows } = await db.query('SELECT COUNT(*)::int AS count FROM memberships');
    assert.strictEqual(rows[0].count, 0);
  });
});

test('AC-3 through AC-10 service rules also support synchronous data adapters', () => {
  const db = createSynchronousDatabase();
  const { group } = db;

  assert.strictEqual(getAllStudyGroups(db)[0].id, group.id);
  assert.strictEqual(searchStudyGroups('history', db)[0].id, group.id);
  assert.strictEqual(getStudentStudyGroups(1, db).length, 0);
  assert.throws(
    () => listGroupSessions(9, group.id, db),
    (error) => error instanceof StudyGroupError && error.code === 'FORBIDDEN'
  );

  assert.ok(joinStudyGroup(1, group.id, db).membershipId);
  assert.ok(joinStudyGroup(2, group.id, db).membershipId);
  assert.deepStrictEqual(getStudentStudyGroups(1, db).map((item) => item.id), [group.id]);
  assert.throws(
    () => joinStudyGroup(1, group.id, db),
    (error) => error instanceof StudyGroupError && error.code === 'ALREADY_MEMBER'
  );
  assert.throws(
    () => joinStudyGroup(1, 999, db),
    (error) => error instanceof StudyGroupError && error.code === 'GROUP_NOT_FOUND'
  );
  group.is_open = false;
  assert.throws(
    () => joinStudyGroup(3, group.id, db),
    (error) => error instanceof StudyGroupError && error.code === 'GROUP_CLOSED'
  );
  group.is_open = true;
  db.setMembershipInsertError(Object.assign(new Error('duplicate membership'), { code: '23505' }));
  assert.throws(
    () => joinStudyGroup(3, group.id, db),
    (error) => error instanceof StudyGroupError && error.code === 'ALREADY_MEMBER'
  );
  const insertError = new Error('database unavailable');
  db.setMembershipInsertError(insertError);
  assert.throws(() => joinStudyGroup(3, group.id, db), (error) => error === insertError);
  db.setMembershipInsertError(new Error('UNIQUE constraint failed: memberships.student_id'));
  assert.throws(
    () => joinStudyGroup(3, group.id, db),
    (error) => error instanceof StudyGroupError && error.code === 'ALREADY_MEMBER'
  );
  db.setMembershipInsertError(null);

  assert.strictEqual(listGroupSessions(1, group.id, db).length, 0);
  assert.strictEqual(createStudySession(1, group.id, '2026-12-10T12:00:00Z', db).study_group_id, group.id);
  assert.throws(
    () => createStudySession(1, group.id, 12, db),
    (error) => error instanceof StudyGroupError && error.code === 'INVALID_INPUT'
  );
  assert.strictEqual(
    sendGroupMessage(1, group.id, 2, '  hello  ', db).body,
    'hello'
  );
  assert.strictEqual(listGroupMessages(2, group.id, db).length, 1);
  assert.throws(
    () => sendGroupMessage(1, group.id, 3, 'not a member', db),
    (error) => error instanceof StudyGroupError && error.code === 'INVALID_RECIPIENT'
  );
  for (const [recipientId, body] of [
    [Number.MAX_SAFE_INTEGER + 1, 'unsafe recipient'],
    [2, null],
    [2, '  '],
    [1, 'self message']
  ]) {
    assert.throws(
      () => sendGroupMessage(1, group.id, recipientId, body, db),
      (error) => error instanceof StudyGroupError && error.code === 'INVALID_INPUT'
    );
  }

  const note = uploadStudyNote(1, group.id, ' notes.txt ', 'content', db);
  assert.strictEqual(note.name, 'notes.txt');
  assert.strictEqual(listStudyNotes(2, group.id, db).length, 1);
  assert.strictEqual(getStudyNote(2, group.id, note.id, db).content, 'content');
  assert.throws(
    () => getStudyNote(1, group.id, 999, db),
    (error) => error instanceof StudyGroupError && error.code === 'NOTE_NOT_FOUND'
  );
  for (const [name, content] of [
    [null, 'content'],
    ['notes.txt', null]
  ]) {
    assert.throws(
      () => uploadStudyNote(1, group.id, name, content, db),
      (error) => error instanceof StudyGroupError && error.code === 'INVALID_INPUT'
    );
  }

  assert.deepStrictEqual(listGroupCalls(1, group.id, db), []);
  const call = startGroupCall(1, group.id, 'video', db);
  assert.strictEqual(call.status, 'active');
  assert.strictEqual(joinGroupCall(2, group.id, call.id, db).participants.length, 2);
  assert.strictEqual(listGroupCalls(1, group.id, db)[0].participants.length, 2);
  assert.throws(
    () => joinGroupCall(1, group.id, 999, db),
    (error) => error instanceof StudyGroupError && error.code === 'CALL_NOT_FOUND'
  );

  assert.strictEqual(
    updateStudyGroup(1, group.id, { name: 'Synchronous Updated' }, db).name,
    'Synchronous Updated'
  );
  assert.throws(
    () => updateStudyGroup(1, group.id, { name: ' ' }, db),
    (error) => error instanceof StudyGroupError && error.code === 'INVALID_UPDATE'
  );
});

test('AC-10 group-call listings await participants from asynchronous data adapters', async () => {
  const call = {
    id: 8,
    study_group_id: 41,
    started_by: 1,
    media_type: 'voice'
  };
  const database = {
    query(sql) {
      if (sql.startsWith('SELECT id FROM memberships')) return { rows: [{ id: 1 }] };
      if (sql.startsWith('SELECT id, study_group_id, started_by, media_type, started_at FROM group_calls')) {
        return Promise.resolve({ rows: [call] });
      }
      if (sql.startsWith('SELECT user_id, joined_at FROM call_participants')) {
        return Promise.resolve({ rows: [{ user_id: 1 }, { user_id: 2 }] });
      }
      throw new Error(`Unexpected query: ${sql}`);
    }
  };

  assert.deepStrictEqual(await listGroupCalls(1, 41, database), [{
    ...call,
    status: 'active',
    participants: [{ user_id: 1 }, { user_id: 2 }]
  }]);
});

test('AC-10 a call removed between lookup and load returns not found for both adapter types', async () => {
  const isCallLookup = (sql) => sql.startsWith('SELECT id FROM group_calls');
  const isCallLoad = (sql) =>
    sql.startsWith('SELECT id, study_group_id, started_by, media_type, started_at FROM group_calls WHERE id');
  const syncDatabase = {
    query(sql) {
      if (sql.startsWith('SELECT id FROM memberships') || isCallLookup(sql)) {
        return { rows: [{ id: 8 }] };
      }
      if (sql.startsWith('INSERT INTO call_participants')) return { rows: [] };
      if (isCallLoad(sql)) return { rows: [] };
      throw new Error(`Unexpected query: ${sql}`);
    }
  };
  assert.throws(
    () => joinGroupCall(1, 41, 8, syncDatabase),
    (error) => error instanceof StudyGroupError && error.code === 'CALL_NOT_FOUND'
  );

  const asyncDatabase = {
    query(sql) {
      if (sql.startsWith('SELECT id FROM memberships') || isCallLookup(sql)) {
        return Promise.resolve({ rows: [{ id: 8 }] });
      }
      if (sql.startsWith('INSERT INTO call_participants')) return Promise.resolve({ rows: [] });
      if (isCallLoad(sql)) return Promise.resolve({ rows: [] });
      throw new Error(`Unexpected query: ${sql}`);
    }
  };
  await assert.rejects(
    joinGroupCall(1, 41, 8, asyncDatabase),
    (error) => error instanceof StudyGroupError && error.code === 'CALL_NOT_FOUND'
  );
});

test('AC-3 and AC-4 study-group service handles group creation, search, and updates', async () => {
  await initDb();
  const db = getDb();
  const user = await registerUser(`coverage-${randomUUID()}@example.com`, 'password', db);
  const group = await createStudyGroup(
    user.id,
    'Coverage Group',
    'Physics',
    'A group for coverage tests',
    db
  );

  assert.ok((await getAllStudyGroups(db)).some((item) => item.id === group.id));
  assert.ok((await searchStudyGroups('  PHYSICS ', db)).some((item) => item.id === group.id));
  assert.ok((await searchStudyGroups(null, db)).some((item) => item.id === group.id));
  assert.deepStrictEqual(await searchStudyGroups('no-such-subject', db), []);
  assert.deepStrictEqual(
    (await getStudentStudyGroups(user.id, db)).map((item) => item.id),
    []
  );

  const changed = await updateStudyGroup(user.id, group.id, {
    name: 'Updated Coverage Group',
    description: 'Updated description'
  }, db);
  assert.strictEqual(changed.name, 'Updated Coverage Group');
  assert.strictEqual(changed.description, 'Updated description');

  await assert.rejects(
    updateStudyGroup(user.id, 999999, { name: 'Missing' }, db),
    (error) => error instanceof StudyGroupError && error.code === 'GROUP_NOT_FOUND'
  );
  await assert.rejects(
    updateStudyGroup(user.id + 1, group.id, { name: 'Not the creator' }, db),
    (error) => error instanceof StudyGroupError && error.code === 'FORBIDDEN'
  );

  for (const updates of [null, [], {}, { is_open: true }, { name: '  ' }, { name: 12 }]) {
    await assert.rejects(
      updateStudyGroup(user.id, group.id, updates, db),
      (error) => error instanceof StudyGroupError && error.code === 'INVALID_UPDATE'
    );
  }

  await db.query('DELETE FROM study_groups WHERE id = $1', [group.id]);
  await db.query('DELETE FROM users WHERE id = $1', [user.id]);
});

test('AC-6 through AC-10 collaboration services enforce membership and validate activity', async () => {
  await initDb();
  const db = getDb();
  const suffix = randomUUID();
  const owner = await registerUser(`owner-${suffix}@example.com`, 'password', db);
  const recipient = await registerUser(`recipient-${suffix}@example.com`, 'password', db);
  const outsider = await registerUser(`outsider-${suffix}@example.com`, 'password', db);
  const group = await createStudyGroup(
    owner.id,
    'Collaboration Coverage',
    'Biology',
    'Private test group',
    db
  );

  try {
    await joinStudyGroup(owner.id, group.id, db);
    await joinStudyGroup(recipient.id, group.id, db);

    const insertionError = Object.assign(new Error('database unavailable'), { code: '40001' });
    const failingDatabase = {
      query(sql, values) {
        if (sql.startsWith('INSERT INTO memberships')) return Promise.reject(insertionError);
        return db.query(sql, values);
      }
    };
    await assert.rejects(
      joinStudyGroup(outsider.id, group.id, failingDatabase),
      (error) => error === insertionError
    );

    assert.deepStrictEqual(await listGroupSessions(owner.id, group.id, db), []);
    const scheduledAt = '2026-12-10T12:00:00.000Z';
    const session = await createStudySession(owner.id, group.id, scheduledAt, db);
    assert.strictEqual(session.study_group_id, group.id);
    assert.strictEqual((await listGroupSessions(owner.id, group.id, db)).length, 1);
    for (const invalidDate of [null, 'not-a-date']) {
      await assert.rejects(
        createStudySession(owner.id, group.id, invalidDate, db),
        (error) => error instanceof StudyGroupError && error.code === 'INVALID_INPUT'
      );
    }

    const message = await sendGroupMessage(
      owner.id,
      group.id,
      recipient.id,
      '  See you at the study session.  ',
      db
    );
    assert.strictEqual(message.body, 'See you at the study session.');
    assert.strictEqual((await listGroupMessages(recipient.id, group.id, db)).length, 1);
    for (const [recipientId, body] of [
      [recipient.id, ''],
      [owner.id, 'self message'],
      [0, 'invalid recipient'],
      [Number.MAX_SAFE_INTEGER + 1, 'unsafe recipient'],
      [recipient.id, null],
      [recipient.id, 'x'.repeat(5001)]
    ]) {
      await assert.rejects(
        sendGroupMessage(owner.id, group.id, recipientId, body, db),
        (error) => error instanceof StudyGroupError && error.code === 'INVALID_INPUT'
      );
    }
    await assert.rejects(
      sendGroupMessage(owner.id, group.id, outsider.id, 'not a member', db),
      (error) => error instanceof StudyGroupError && error.code === 'INVALID_RECIPIENT'
    );
    await assert.rejects(
      listGroupMessages(outsider.id, group.id, db),
      (error) => error instanceof StudyGroupError && error.code === 'FORBIDDEN'
    );

    const note = await uploadStudyNote(owner.id, group.id, '  Notes.txt  ', 'Study material', db);
    assert.strictEqual(note.name, 'Notes.txt');
    assert.strictEqual((await listStudyNotes(recipient.id, group.id, db)).length, 1);
    assert.strictEqual((await getStudyNote(recipient.id, group.id, note.id, db)).content, 'Study material');
    await assert.rejects(
      getStudyNote(owner.id, group.id, note.id + 1, db),
      (error) => error instanceof StudyGroupError && error.code === 'NOTE_NOT_FOUND'
    );
    for (const [name, content] of [
      [null, 'content'],
      ['', 'content'],
      ['x'.repeat(256), 'content'],
      ['notes.txt', '  '],
      ['notes.txt', null],
      ['notes.txt', 'é'.repeat(512 * 1024 + 1)]
    ]) {
      await assert.rejects(
        uploadStudyNote(owner.id, group.id, name, content, db),
        (error) => error instanceof StudyGroupError && error.code === 'INVALID_INPUT'
      );
    }
    await assert.rejects(
      listStudyNotes(outsider.id, group.id, db),
      (error) => error instanceof StudyGroupError && error.code === 'FORBIDDEN'
    );

    assert.deepStrictEqual(await listGroupCalls(owner.id, group.id, db), []);
    await assert.rejects(
      startGroupCall(owner.id, group.id, 'text', db),
      (error) => error instanceof StudyGroupError && error.code === 'INVALID_INPUT'
    );
    const call = await startGroupCall(owner.id, group.id, 'voice', db);
    assert.strictEqual(call.status, 'active');
    assert.strictEqual(call.participants.length, 1);
    const joinedCall = await joinGroupCall(recipient.id, group.id, call.id, db);
    assert.strictEqual(joinedCall.participants.length, 2);
    assert.strictEqual((await listGroupCalls(owner.id, group.id, db))[0].id, call.id);
    await assert.rejects(
      joinGroupCall(owner.id, group.id, call.id + 1, db),
      (error) => error instanceof StudyGroupError && error.code === 'CALL_NOT_FOUND'
    );
    await assert.rejects(
      listGroupCalls(outsider.id, group.id, db),
      (error) => error instanceof StudyGroupError && error.code === 'FORBIDDEN'
    );

    await assert.rejects(
      createStudySession(outsider.id, group.id, scheduledAt, db),
      (error) => error instanceof StudyGroupError && error.code === 'FORBIDDEN'
    );
  } finally {
    await db.query('DELETE FROM call_participants WHERE call_id IN (SELECT id FROM group_calls WHERE study_group_id = $1)', [group.id]);
    await db.query('DELETE FROM group_calls WHERE study_group_id = $1', [group.id]);
    await db.query('DELETE FROM study_notes WHERE study_group_id = $1', [group.id]);
    await db.query('DELETE FROM group_messages WHERE study_group_id = $1', [group.id]);
    await db.query('DELETE FROM study_sessions WHERE study_group_id = $1', [group.id]);
    await db.query('DELETE FROM memberships WHERE study_group_id = $1', [group.id]);
    await db.query('DELETE FROM study_groups WHERE id = $1', [group.id]);
    await db.query('DELETE FROM users WHERE id IN ($1, $2, $3)', [owner.id, recipient.id, outsider.id]);
  }
});
