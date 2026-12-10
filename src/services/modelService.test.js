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

test('AC-13 deterministic and provider recommendations validate input and model output', async () => {
  const groups = [
    { id: 1, name: 'Math Wizards', subject: 'Mathematics', description: 'Calculus' },
    { id: 2, name: 'Code Crafters', subject: 'Computer Science', description: 'Algorithms' }
  ];
  const fallback = [
    { id: 1, reason: 'Matches the selected subject: Mathematics' }
  ];

  assert.deepStrictEqual(deterministicSubjectMatches(groups, '  '), []);
  assert.deepStrictEqual(deterministicSubjectMatches(groups, null), []);
  assert.deepStrictEqual(
    deterministicSubjectMatches(groups, 'MATHEMATICS').slice(0, 1),
    fallback
  );
  assert.deepStrictEqual(
    await recommendStudyGroups(groups, 'Mathematics', async () => {
      throw new Error('Client should not be called without a key');
    }, ''),
    fallback
  );
  assert.deepStrictEqual(
    await recommendStudyGroups(groups, null, async () => {
      throw new Error('Client should not be called without a key');
    }, ''),
    []
  );

  const response = (payload, ok = true) => ({
    ok,
    json: async () => payload
  });
  const callProvider = (payload, ok = true) =>
    recommendStudyGroups(groups, 'Mathematics', async () => response(payload, ok), 'test-key');

  assert.deepStrictEqual(await callProvider({}, false), fallback);
  assert.deepStrictEqual(await callProvider({
    candidates: [{
      content: {
        parts: [{
          text: JSON.stringify({
            matches: [
              { id: 2, reason: 'wrong group' },
              { id: 1, reason: 17 },
              { id: '1', reason: 'verified group' }
            ]
          })
        }]
      }
    }]
  }), [
    { id: 2, reason: 'wrong group' },
    { id: '1', reason: 'verified group' }
  ]);

  for (const payload of [
    {},
    { candidates: [] },
    { candidates: [{}] },
    { candidates: [{ content: {} }] },
    { candidates: [{ content: { parts: [] } }] },
    null,
    { candidates: [{ content: { parts: [{ text: '{"matches":[]}' }] } }] },
    { candidates: [{ content: { parts: [{ text: '{}' }] } }] }
  ]) {
    assert.deepStrictEqual(await callProvider(payload), fallback);
  }
});
