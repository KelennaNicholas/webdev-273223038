import test from 'node:test';
import assert from 'node:assert';
import { deterministicSubjectMatches, recommendStudyGroups } from './modelService.js';

test('AC-13 model provider failure or timeout uses deterministic subject fallback', async () => {
  const groups = [
    { id: 1, name: 'Math Wizards', subject: 'Mathematics', description: 'Calculus' },
    { id: 2, name: 'Code Crafters', subject: 'Computer Science', description: 'Algorithms' }
  ];

  const fakeClient = async (url, init) => {
    assert.match(url, /generativelanguage\.googleapis\.com|gemini/i);
    assert.ok(init.signal);
    throw new Error('provider timeout');
  };
  const fallback = await recommendStudyGroups(groups, 'Mathematics', fakeClient, 'test-api-key');

  assert.deepStrictEqual(fallback, [
    { id: 1, reason: 'Matches the selected subject: Mathematics' }
  ]);
  assert.deepStrictEqual(deterministicSubjectMatches(groups, 'Computer Science'), [
    { id: 2, reason: 'Matches the selected subject: Computer Science' }
  ]);
});
