import { getDb } from './database.js';

function rows(database, sql, values = []) {
  const result = database.query(sql, values);
  if (typeof result?.then === 'function') {
    return result.then((queryResult) => queryResult.rows);
  }
  return result.rows;
}

export function findMembership(userId, groupId, database = getDb()) {
  const result = rows(database,
    'SELECT id FROM memberships WHERE student_id = $1 AND study_group_id = $2',
    [userId, groupId]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryRows) => queryRows[0] || null);
  }
  return result[0] || null;
}

export function listSessions(groupId, database = getDb()) {
  return rows(database,
    'SELECT id, study_group_id, scheduled_at FROM study_sessions WHERE study_group_id = $1 ORDER BY scheduled_at',
    [groupId]
  );
}

export function insertSession(groupId, scheduledAt, userId, database = getDb()) {
  const result = rows(database,
    `INSERT INTO study_sessions (study_group_id, scheduled_at, created_by)
     VALUES ($1, $2, $3)
     RETURNING id, study_group_id, scheduled_at`,
    [groupId, scheduledAt, userId]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryRows) => queryRows[0]);
  }
  return result[0];
}

export function insertMessage(userId, groupId, recipientId, body, database = getDb()) {
  const result = rows(database,
    `INSERT INTO group_messages (study_group_id, sender_id, recipient_id, body)
     SELECT $1, $2, $3, $4
     WHERE EXISTS (
       SELECT 1 FROM memberships
       WHERE student_id = $5 AND study_group_id = $1
     )
     RETURNING id, study_group_id, sender_id, recipient_id, body, sent_at`,
    [groupId, userId, recipientId, body, recipientId]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryRows) => queryRows[0] || null);
  }
  return result[0] || null;
}

export function listMessages(userId, groupId, database = getDb()) {
  return rows(database,
    `SELECT id, study_group_id, sender_id, recipient_id, body, sent_at
     FROM group_messages
     WHERE study_group_id = $1 AND (sender_id = $2 OR recipient_id = $2)
     ORDER BY id`,
    [groupId, userId]
  );
}

export function insertNote(userId, groupId, name, content, database = getDb()) {
  const result = rows(database,
    `INSERT INTO study_notes (study_group_id, uploader_id, name, content)
     VALUES ($1, $2, $3, $4)
     RETURNING id, study_group_id, uploader_id, name, uploaded_at`,
    [groupId, userId, name, content]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryRows) => queryRows[0]);
  }
  return result[0];
}

export function listNotes(groupId, database = getDb()) {
  return rows(database,
    'SELECT id, study_group_id, uploader_id, name, uploaded_at FROM study_notes WHERE study_group_id = $1 ORDER BY id',
    [groupId]
  );
}

export function getNote(groupId, noteId, database = getDb()) {
  const result = rows(database,
    'SELECT id, study_group_id, uploader_id, name, content, uploaded_at FROM study_notes WHERE id = $1 AND study_group_id = $2',
    [noteId, groupId]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryRows) => queryRows[0] || null);
  }
  return result[0] || null;
}

export function insertCall(userId, groupId, mediaType, database = getDb()) {
  const result = rows(database,
    'INSERT INTO group_calls (study_group_id, started_by, media_type) VALUES ($1, $2, $3) RETURNING id',
    [groupId, userId, mediaType]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryRows) => queryRows[0].id);
  }
  return result[0].id;
}

export function insertCallParticipant(callId, userId, database = getDb()) {
  return database.query(
    'INSERT INTO call_participants (call_id, user_id) VALUES ($1, $2) ON CONFLICT (call_id, user_id) DO NOTHING',
    [callId, userId]
  );
}

export function findCall(groupId, callId, database = getDb()) {
  const result = rows(database,
    'SELECT id FROM group_calls WHERE id = $1 AND study_group_id = $2',
    [callId, groupId]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryRows) => queryRows[0] || null);
  }
  return result[0] || null;
}

export function getCall(groupId, callId, database = getDb()) {
  const result = rows(database,
    'SELECT id, study_group_id, started_by, media_type, started_at FROM group_calls WHERE id = $1 AND study_group_id = $2',
    [callId, groupId]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryRows) => queryRows[0] || null);
  }
  return result[0] || null;
}

export function listCallParticipants(callId, database = getDb()) {
  return rows(database,
    'SELECT user_id, joined_at FROM call_participants WHERE call_id = $1 ORDER BY id',
    [callId]
  );
}

export function listCalls(groupId, database = getDb()) {
  return rows(database,
    'SELECT id, study_group_id, started_by, media_type, started_at FROM group_calls WHERE study_group_id = $1 ORDER BY id DESC',
    [groupId]
  );
}
