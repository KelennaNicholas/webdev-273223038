import { getDb } from '../db/database.js';
import {
  getAllGroups,
  getGroupById,
  insertGroup,
  searchGroups,
  getStudentGroups,
  insertMembership,
  updateGroup
} from '../db/studyGroupRepository.js';
import {
  findMembership,
  listSessions,
  insertSession,
  insertMessage,
  listMessages,
  insertNote,
  listNotes,
  getNote,
  insertCall,
  insertCallParticipant,
  findCall,
  getCall,
  listCallParticipants,
  listCalls
} from '../db/collaborationRepository.js';

export class StudyGroupError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StudyGroupError';
    this.code = code;
  }
}

export function getAllStudyGroups(database = getDb()) {
  return getAllGroups(database);
}

export function createStudyGroup(userId, name, subject, description, database = getDb()) {
  return insertGroup(userId, name, subject, description, database);
}

export function searchStudyGroups(subject, database = getDb()) {
  const normalized = String(subject ?? '').trim().toLowerCase();
  if (!normalized) return getAllStudyGroups(database);
  return searchGroups(normalized, database);
}

export function getStudentStudyGroups(userId, database = getDb()) {
  return getStudentGroups(userId, database);
}

export function listGroupSessions(userId, groupId, database = getDb()) {
  const membershipCheck = requireGroupMember(userId, groupId, database);
  if (typeof membershipCheck?.then === 'function') {
    return membershipCheck.then(() => listSessions(groupId, database));
  }
  return listSessions(groupId, database);
}

function requireGroupMember(userId, groupId, database) {
  const membership = findMembership(userId, groupId, database);
  if (typeof membership?.then === 'function') {
    return membership.then((row) => {
      if (!row) throw new StudyGroupError('FORBIDDEN', 'Only group members may access this study group');
    });
  }
  if (!membership) throw new StudyGroupError('FORBIDDEN', 'Only group members may access this study group');
}

export function createStudySession(userId, groupId, scheduledAt, database = getDb()) {
  const membershipCheck = requireGroupMember(userId, groupId, database);
  const create = () => {
  if (typeof scheduledAt !== 'string' || Number.isNaN(Date.parse(scheduledAt))) {
    throw new StudyGroupError('INVALID_INPUT', 'A valid session date and time are required');
  }
  return insertSession(groupId, new Date(scheduledAt).toISOString(), userId, database);
  };
  return typeof membershipCheck?.then === 'function'
    ? membershipCheck.then(create)
    : create();
}

export function sendGroupMessage(userId, groupId, recipientId, body, database = getDb()) {
  const membershipCheck = requireGroupMember(userId, groupId, database);
  const send = () => {
  if (!Number.isSafeInteger(recipientId) || recipientId < 1 || recipientId === userId ||
      typeof body !== 'string' || body.trim() === '' || body.length > 5000) {
    throw new StudyGroupError('INVALID_INPUT', 'A recipient and message of 1 to 5000 characters are required');
  }
  const result = insertMessage(userId, groupId, recipientId, body.trim(), database);
  if (typeof result?.then === 'function') {
    return result.then((message) => {
      if (!message) throw new StudyGroupError('INVALID_RECIPIENT', 'The recipient must be a member of this study group');
      return message;
    });
  }
  if (!result) {
    throw new StudyGroupError('INVALID_RECIPIENT', 'The recipient must be a member of this study group');
  }
  return result;
  };
  return typeof membershipCheck?.then === 'function' ? membershipCheck.then(send) : send();
}

export function listGroupMessages(userId, groupId, database = getDb()) {
  const membershipCheck = requireGroupMember(userId, groupId, database);
  if (typeof membershipCheck?.then === 'function') return membershipCheck.then(() => listMessages(userId, groupId, database));
  return listMessages(userId, groupId, database);
}

export function uploadStudyNote(userId, groupId, name, content, database = getDb()) {
  const membershipCheck = requireGroupMember(userId, groupId, database);
  const upload = () => {
  if (typeof name !== 'string' || name.trim() === '' || name.length > 255 ||
      typeof content !== 'string' || content.trim() === '' || Buffer.byteLength(content, 'utf8') > 1024 * 1024) {
    throw new StudyGroupError('INVALID_INPUT', 'A file name and note content of at most 1 MB are required');
  }
  return insertNote(userId, groupId, name.trim(), content, database);
  };
  return typeof membershipCheck?.then === 'function' ? membershipCheck.then(upload) : upload();
}

export function listStudyNotes(userId, groupId, database = getDb()) {
  const membershipCheck = requireGroupMember(userId, groupId, database);
  if (typeof membershipCheck?.then === 'function') return membershipCheck.then(() => listNotes(groupId, database));
  return listNotes(groupId, database);
}

export function listGroupCalls(userId, groupId, database = getDb()) {
  const membershipCheck = requireGroupMember(userId, groupId, database);
  const list = () => listCalls(groupId, database);
  if (typeof membershipCheck?.then === 'function') {
    return membershipCheck.then(() => list()).then((calls) => addCallParticipants(calls, database));
  }
  return addCallParticipants(list(), database);
}

function addCallParticipants(calls, database) {
  const add = (rows) => rows.map((call) => ({
    ...call,
    status: 'active',
    participants: Array.isArray(rows) ? listCallParticipants(call.id, database) : []
  }));
  if (calls?.then) return calls.then((rows) => Promise.all(rows.map(async (call) => ({
    ...call,
    status: 'active',
    participants: await listCallParticipants(call.id, database)
  }))));
  return calls.map((call) => ({
    ...call,
    status: 'active',
    participants: listCallParticipants(call.id, database)
  }));
}

export function getStudyNote(userId, groupId, noteId, database = getDb()) {
  const membershipCheck = requireGroupMember(userId, groupId, database);
  const load = () => {
    const note = getNote(groupId, noteId, database);
    if (typeof note?.then === 'function') {
      return note.then((row) => {
        if (!row) throw new StudyGroupError('NOTE_NOT_FOUND', 'Study note not found');
        return row;
      });
    }
    if (!note) throw new StudyGroupError('NOTE_NOT_FOUND', 'Study note not found');
    return note;
  };
  return typeof membershipCheck?.then === 'function' ? membershipCheck.then(load) : load();
}

export function startGroupCall(userId, groupId, mediaType, database = getDb()) {
  const membershipCheck = requireGroupMember(userId, groupId, database);
  const start = () => {
  if (mediaType !== 'voice' && mediaType !== 'video') {
    throw new StudyGroupError('INVALID_INPUT', 'Call type must be voice or video');
  }
  const callId = insertCall(userId, groupId, mediaType, database);
  if (typeof callId?.then === 'function') {
    return callId.then(async (id) => {
      await insertCallParticipant(id, userId, database);
      return getGroupCall(userId, groupId, id, database);
    });
  }
  insertCallParticipant(callId, userId, database);
  return getGroupCall(userId, groupId, callId, database);
  };
  return typeof membershipCheck?.then === 'function' ? membershipCheck.then(start) : start();
}

export function joinGroupCall(userId, groupId, callId, database = getDb()) {
  const membershipCheck = requireGroupMember(userId, groupId, database);
  const join = () => {
    const call = findCall(groupId, callId, database);
    if (typeof call?.then === 'function') {
      return call.then(async (row) => {
        if (!row) throw new StudyGroupError('CALL_NOT_FOUND', 'Active call not found');
        await insertCallParticipant(callId, userId, database);
        return getGroupCall(userId, groupId, callId, database);
      });
    }
    if (!call) throw new StudyGroupError('CALL_NOT_FOUND', 'Active call not found');
    insertCallParticipant(callId, userId, database);
    return getGroupCall(userId, groupId, callId, database);
  };
  return typeof membershipCheck?.then === 'function' ? membershipCheck.then(join) : join();
}

function getGroupCall(userId, groupId, callId, database) {
  const membershipCheck = requireGroupMember(userId, groupId, database);
  const load = () => {
    const call = getCall(groupId, callId, database);
    if (typeof call?.then === 'function') {
      return call.then(async (row) => {
        if (!row) throw new StudyGroupError('CALL_NOT_FOUND', 'Active call not found');
        const participants = await listCallParticipants(callId, database);
        return { ...row, status: 'active', participants };
      });
    }
    if (!call) throw new StudyGroupError('CALL_NOT_FOUND', 'Active call not found');
    return { ...call, status: 'active', participants: listCallParticipants(callId, database) };
  };
  return typeof membershipCheck?.then === 'function' ? membershipCheck.then(load) : load();
}

export function joinStudyGroup(userId, groupId, database = getDb()) {
  const group = getGroupById(groupId, database);
  if (typeof group?.then === 'function') {
    return group.then((resolvedGroup) =>
      joinStudyGroupWithGroup(userId, groupId, resolvedGroup, database)
    );
  }
  return joinStudyGroupWithGroup(userId, groupId, group, database);
}

function joinStudyGroupWithGroup(userId, groupId, group, database) {
  if (!group) {
    throw new StudyGroupError('GROUP_NOT_FOUND', 'Study group not found');
  }

  const existingMembershipPromise = findMembership(userId, groupId, database);
  if (typeof existingMembershipPromise?.then === 'function') {
    return existingMembershipPromise.then((existingMembership) =>
      validateAndInsertMembership(userId, groupId, group, existingMembership, database)
    );
  }
  return validateAndInsertMembership(userId, groupId, group, existingMembershipPromise, database);
}

function validateAndInsertMembership(userId, groupId, group, existingMembership, database) {

  if (existingMembership) {
    throw new StudyGroupError('ALREADY_MEMBER', 'Student is already a member of this study group');
  }

  if (!group.is_open) {
    throw new StudyGroupError('GROUP_CLOSED', 'Study group is closed');
  }

  try {
    const membershipIdPromise = insertMembership(userId, groupId, database);
    if (typeof membershipIdPromise?.then === 'function') {
      return membershipIdPromise
        .then((membershipId) => ({ ...group, membershipId }))
        .catch((error) => {
          if (error.code === '23505') {
            throw new StudyGroupError('ALREADY_MEMBER', 'Student is already a member of this study group');
          }
          throw error;
        });
    }
    return { ...group, membershipId: membershipIdPromise };
  } catch (error) {
    if (error.message?.includes('UNIQUE constraint failed') || error.code === '23505') {
      throw new StudyGroupError('ALREADY_MEMBER', 'Student is already a member of this study group');
    }
    throw error;
  }
}

export function updateStudyGroup(userId, groupId, updates, database = getDb()) {
  const group = getGroupById(groupId, database);
  if (typeof group?.then === 'function') {
    return group.then((resolvedGroup) =>
      updateStudyGroupWithGroup(userId, groupId, updates, resolvedGroup, database)
    );
  }
  return updateStudyGroupWithGroup(userId, groupId, updates, group, database);
}

function updateStudyGroupWithGroup(userId, groupId, updates, group, database) {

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
  return updateGroup(groupId, fields, values, database);
}
