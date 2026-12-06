import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb, initDb } from '../db/database.js';
import {
  createStudyGroup,
  getAllStudyGroups,
  getStudentStudyGroups,
  joinStudyGroup,
  searchStudyGroups,
  StudyGroupError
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
