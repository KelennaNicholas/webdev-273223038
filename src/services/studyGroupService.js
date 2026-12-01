import { getDb } from '../db/database.js';

export class StudyGroupError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StudyGroupError';
    this.code = code;
  }
}

export function getAllStudyGroups() {
  const db = getDb();
  const stmt = db.prepare('SELECT id, name, subject, description FROM study_groups');
  return stmt.all();
}

export function createStudyGroup(userId, name, subject, description, database = getDb()) {
  const result = database.prepare(`
    INSERT INTO study_groups (name, subject, description, creator_id)
    VALUES (?, ?, ?, ?)
  `).run(name, subject, description, userId);
  return database.prepare(`
    SELECT id, name, subject, description, creator_id
    FROM study_groups
    WHERE id = ?
  `).get(result.lastInsertRowid);
}

export function searchStudyGroups(subject, database = getDb()) {
  const normalized = String(subject ?? '').trim().toLowerCase();
  if (!normalized) return getAllStudyGroups();
  return database.prepare(`
    SELECT id, name, subject, description
    FROM study_groups
    WHERE LOWER(subject) LIKE ? OR LOWER(name) LIKE ? OR LOWER(description) LIKE ?
  `).all(`%${normalized}%`, `%${normalized}%`, `%${normalized}%`);
}

export function getStudentStudyGroups(userId, database = getDb()) {
  return database.prepare(`
    SELECT groups.id, groups.name, groups.subject, groups.description
    FROM memberships
    JOIN study_groups AS groups ON groups.id = memberships.study_group_id
    WHERE memberships.student_id = ?
    ORDER BY groups.id
  `).all(userId);
}

export function listGroupSessions(userId, groupId, database = getDb()) {
  requireGroupMember(userId, groupId, database);
  return database.prepare(`
    SELECT id, study_group_id, scheduled_at
    FROM study_sessions
    WHERE study_group_id = ?
    ORDER BY scheduled_at
  `).all(groupId);
}

function requireGroupMember(userId, groupId, database) {
  const membership = database.prepare(`
    SELECT id FROM memberships
    WHERE student_id = ? AND study_group_id = ?
  `).get(userId, groupId);
  if (!membership) {
    throw new StudyGroupError('FORBIDDEN', 'Only group members may access this study group');
  }
}

export function createStudySession(userId, groupId, scheduledAt, database = getDb()) {
  requireGroupMember(userId, groupId, database);
  if (typeof scheduledAt !== 'string' || Number.isNaN(Date.parse(scheduledAt))) {
    throw new StudyGroupError('INVALID_INPUT', 'A valid session date and time are required');
  }
  const result = database.prepare(`
    INSERT INTO study_sessions (study_group_id, scheduled_at, created_by)
    VALUES (?, ?, ?)
  `).run(groupId, new Date(scheduledAt).toISOString(), userId);
  return database.prepare(`
    SELECT id, study_group_id, scheduled_at
    FROM study_sessions
    WHERE id = ?
  `).get(result.lastInsertRowid);
}

export function sendGroupMessage(userId, groupId, recipientId, body, database = getDb()) {
  requireGroupMember(userId, groupId, database);
  if (!Number.isSafeInteger(recipientId) || recipientId < 1 || recipientId === userId ||
      typeof body !== 'string' || body.trim() === '' || body.length > 5000) {
    throw new StudyGroupError('INVALID_INPUT', 'A recipient and message of 1 to 5000 characters are required');
  }
  const result = database.prepare(`
    INSERT INTO group_messages (study_group_id, sender_id, recipient_id, body)
    SELECT ?, ?, ?, ?
    WHERE EXISTS (
      SELECT 1 FROM memberships
      WHERE student_id = ? AND study_group_id = ?
    )
  `).run(groupId, userId, recipientId, body.trim(), recipientId, groupId);
  if (Number(result.changes) !== 1) {
    throw new StudyGroupError('INVALID_RECIPIENT', 'The recipient must be a member of this study group');
  }
  return database.prepare(`
    SELECT id, study_group_id, sender_id, recipient_id, body, sent_at
    FROM group_messages
    WHERE id = ?
  `).get(result.lastInsertRowid);
}

export function listGroupMessages(userId, groupId, database = getDb()) {
  requireGroupMember(userId, groupId, database);
  return database.prepare(`
    SELECT id, study_group_id, sender_id, recipient_id, body, sent_at
    FROM group_messages
    WHERE study_group_id = ?
      AND (sender_id = ? OR recipient_id = ?)
    ORDER BY id
  `).all(groupId, userId, userId);
}

export function uploadStudyNote(userId, groupId, name, content, database = getDb()) {
  requireGroupMember(userId, groupId, database);
  if (typeof name !== 'string' || name.trim() === '' || name.length > 255 ||
      typeof content !== 'string' || content.trim() === '' || Buffer.byteLength(content, 'utf8') > 1024 * 1024) {
    throw new StudyGroupError('INVALID_INPUT', 'A file name and note content of at most 1 MB are required');
  }
  const result = database.prepare(`
    INSERT INTO study_notes (study_group_id, uploader_id, name, content)
    VALUES (?, ?, ?, ?)
  `).run(groupId, userId, name.trim(), content);
  return database.prepare(`
    SELECT id, study_group_id, uploader_id, name, uploaded_at
    FROM study_notes
    WHERE id = ?
  `).get(result.lastInsertRowid);
}

export function listStudyNotes(userId, groupId, database = getDb()) {
  requireGroupMember(userId, groupId, database);
  return database.prepare(`
    SELECT id, study_group_id, uploader_id, name, uploaded_at
    FROM study_notes
    WHERE study_group_id = ?
    ORDER BY id
  `).all(groupId);
}

export function listGroupCalls(userId, groupId, database = getDb()) {
  requireGroupMember(userId, groupId, database);
  return database.prepare(`
    SELECT calls.id, calls.study_group_id, calls.started_by, calls.media_type, calls.started_at
    FROM group_calls AS calls
    WHERE calls.study_group_id = ?
    ORDER BY calls.id DESC
  `).all(groupId).map((call) => ({
    ...call,
    status: 'active',
    participants: database.prepare(`
      SELECT user_id, joined_at
      FROM call_participants
      WHERE call_id = ?
      ORDER BY id
    `).all(call.id)
  }));
}

export function getStudyNote(userId, groupId, noteId, database = getDb()) {
  requireGroupMember(userId, groupId, database);
  const note = database.prepare(`
    SELECT id, study_group_id, uploader_id, name, content, uploaded_at
    FROM study_notes
    WHERE id = ? AND study_group_id = ?
  `).get(noteId, groupId);
  if (!note) {
    throw new StudyGroupError('NOTE_NOT_FOUND', 'Study note not found');
  }
  return note;
}

export function startGroupCall(userId, groupId, mediaType, database = getDb()) {
  requireGroupMember(userId, groupId, database);
  if (mediaType !== 'voice' && mediaType !== 'video') {
    throw new StudyGroupError('INVALID_INPUT', 'Call type must be voice or video');
  }
  const result = database.prepare(`
    INSERT INTO group_calls (study_group_id, started_by, media_type)
    VALUES (?, ?, ?)
  `).run(groupId, userId, mediaType);
  database.prepare(`
    INSERT INTO call_participants (call_id, user_id)
    VALUES (?, ?)
  `).run(result.lastInsertRowid, userId);
  return getGroupCall(userId, groupId, result.lastInsertRowid, database);
}

export function joinGroupCall(userId, groupId, callId, database = getDb()) {
  requireGroupMember(userId, groupId, database);
  const call = database.prepare(`
    SELECT id FROM group_calls
    WHERE id = ? AND study_group_id = ?
  `).get(callId, groupId);
  if (!call) {
    throw new StudyGroupError('CALL_NOT_FOUND', 'Active call not found');
  }
  database.prepare(`
    INSERT INTO call_participants (call_id, user_id)
    VALUES (?, ?)
    ON CONFLICT (call_id, user_id) DO NOTHING
  `).run(callId, userId);
  return getGroupCall(userId, groupId, callId, database);
}

function getGroupCall(userId, groupId, callId, database) {
  requireGroupMember(userId, groupId, database);
  const call = database.prepare(`
    SELECT id, study_group_id, started_by, media_type, started_at
    FROM group_calls
    WHERE id = ? AND study_group_id = ?
  `).get(callId, groupId);
  if (!call) {
    throw new StudyGroupError('CALL_NOT_FOUND', 'Active call not found');
  }
  const participants = database.prepare(`
    SELECT user_id, joined_at
    FROM call_participants
    WHERE call_id = ?
    ORDER BY id
  `).all(callId);
  return { ...call, status: 'active', participants };
}

export function joinStudyGroup(userId, groupId, database = getDb()) {
  const group = database.prepare(`
    SELECT id, name, subject, description, is_open
    FROM study_groups
    WHERE id = ?
  `).get(groupId);

  if (!group) {
    throw new StudyGroupError('GROUP_NOT_FOUND', 'Study group not found');
  }

  const existingMembership = database.prepare(`
    SELECT id FROM memberships
    WHERE student_id = ? AND study_group_id = ?
  `).get(userId, groupId);

  if (existingMembership) {
    throw new StudyGroupError('ALREADY_MEMBER', 'Student is already a member of this study group');
  }

  if (!group.is_open) {
    throw new StudyGroupError('GROUP_CLOSED', 'Study group is closed');
  }

  try {
    const result = database.prepare(`
      INSERT INTO memberships (student_id, study_group_id)
      VALUES (?, ?)
    `).run(userId, groupId);
    return { ...group, membershipId: result.lastInsertRowid };
  } catch (error) {
    if (error.message.includes('UNIQUE constraint failed: memberships.student_id, memberships.study_group_id')) {
      throw new StudyGroupError('ALREADY_MEMBER', 'Student is already a member of this study group');
    }
    throw error;
  }
}

export function updateStudyGroup(userId, groupId, updates, database = getDb()) {
  const group = database.prepare(`
    SELECT id, name, subject, description, creator_id
    FROM study_groups
    WHERE id = ?
  `).get(groupId);

  if (!group) {
    throw new StudyGroupError('GROUP_NOT_FOUND', 'Study group not found');
  }
  if (group.creator_id !== userId) {
    throw new StudyGroupError('FORBIDDEN', 'Only the group creator may update this study group');
  }

  const allowedFields = ['name', 'subject', 'description'];
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    throw new StudyGroupError('INVALID_UPDATE', 'Provide at least one group field to update');
  }

  const fields = Object.keys(updates);
  if (fields.length === 0 || fields.some((field) => !allowedFields.includes(field))) {
    throw new StudyGroupError('INVALID_UPDATE', 'Provide valid group fields to update');
  }

  const values = fields.map((field) => {
    const value = updates[field];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new StudyGroupError('INVALID_UPDATE', `${field} must be a non-empty string`);
    }
    return value.trim();
  });
  const assignments = fields.map((field) => `${field} = ?`).join(', ');
  database.prepare(`UPDATE study_groups SET ${assignments} WHERE id = ?`).run(...values, groupId);
  return database.prepare(`
    SELECT id, name, subject, description
    FROM study_groups
    WHERE id = ?
  `).get(groupId);
}
