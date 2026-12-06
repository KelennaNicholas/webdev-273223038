import { getDb } from './database.js';

function pg(database, sql, values = []) {
  return database.query(sql, values);
}

function rows(database, sql, values = []) {
  const result = pg(database, sql, values);
  if (typeof result?.then === 'function') {
    return result.then((queryResult) => queryResult.rows);
  }
  return result.rows;
}

export function getAllGroups(database = getDb()) {
  return rows(database, 'SELECT id, name, subject, description FROM study_groups');
}

export function getGroupById(groupId, database = getDb()) {
  const result = rows(database,
    'SELECT id, name, subject, description, is_open, creator_id FROM study_groups WHERE id = $1',
    [groupId]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryRows) => queryRows[0] || null);
  }
  return result[0] || null;
}

export function insertGroup(userId, name, subject, description, database = getDb()) {
  const result = rows(database,
    `INSERT INTO study_groups (name, subject, description, creator_id)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, subject, description, creator_id`,
    [name, subject, description, userId]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryRows) => queryRows[0]);
  }
  return result[0];
}

export function searchGroups(subject, database = getDb()) {
  return rows(database,
    `SELECT id, name, subject, description FROM study_groups
     WHERE LOWER(subject) LIKE $1 OR LOWER(name) LIKE $1 OR LOWER(description) LIKE $1`,
    [`%${subject}%`]
  );
}

export function getStudentGroups(userId, database = getDb()) {
  return rows(database,
    `SELECT groups.id, groups.name, groups.subject, groups.description
     FROM memberships
     JOIN study_groups AS groups ON groups.id = memberships.study_group_id
     WHERE memberships.student_id = $1
     ORDER BY groups.id`,
    [userId]
  );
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

export function insertMembership(userId, groupId, database = getDb()) {
  const result = rows(database,
    'INSERT INTO memberships (student_id, study_group_id) VALUES ($1, $2) RETURNING id',
    [userId, groupId]
  );
  if (typeof result?.then === 'function') {
    return result.then((queryRows) => queryRows[0].id);
  }
  return result[0].id;
}

export function updateGroup(groupId, assignments, values, database = getDb()) {
  const columns = assignments.map((field, index) => `${field} = $${index + 1}`);
  const update = pg(database,
    `UPDATE study_groups SET ${columns.join(', ')} WHERE id = $${values.length + 1}`,
    [...values, groupId]
  );
  if (typeof update?.then === 'function') {
    return update
      .then(() => rows(database, 'SELECT id, name, subject, description FROM study_groups WHERE id = $1', [groupId]))
      .then((queryRows) => queryRows[0]);
  }
  const result = rows(database,
    'SELECT id, name, subject, description FROM study_groups WHERE id = $1',
    [groupId]
  );
  return result[0];
}
