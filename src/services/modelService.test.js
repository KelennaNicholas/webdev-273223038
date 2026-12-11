import test from 'node:test';
import assert from 'node:assert';
import {
  deterministicSubjectMatches,
  recommendStudyGroups,
  recommendStudyGroupsWithSource
} from './modelService.js';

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
  assert.deepStrictEqual(
    await recommendStudyGroupsWithSource(groups, 'Mathematics', fakeClient, 'test-api-key'),
    {
      matches: [{ id: 1, reason: 'Matches the selected subject: Mathematics' }],
      source: 'fallback'
    }
  );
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
    await recommendStudyGroupsWithSource(groups, 'Mathematics', async () => {
      throw new Error('Client should not be called without a key');
    }, ''),
    { matches: fallback, source: 'fallback' }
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
  assert.deepStrictEqual(await recommendStudyGroupsWithSource(
    groups,
    'Mathematics',
    async () => response({
      candidates: [{
        content: {
          parts: [{ text: JSON.stringify({ matches: [{ id: 1, reason: 'Verified suggestion' }] }) }]
        }
      }]
    }),
    'test-key'
  ), {
    matches: [{ id: 1, reason: 'Verified suggestion' }],
    source: 'gemini'
  });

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

test('model recommendations use the configured model or the supported default', async () => {
  const previousModel = process.env.MODEL_NAME;
  const groups = [{ id: 1, name: 'Math Circle', subject: 'Mathematics', description: 'Peer study' }];
  const response = {
    ok: true,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{ text: JSON.stringify({ matches: [{ id: 1, reason: 'Matches the subject' }] }) }]
        }
      }]
    })
  };
  const requestUrls = [];

  try {
    delete process.env.MODEL_NAME;
    await recommendStudyGroupsWithSource(groups, 'Mathematics', async (url) => {
      requestUrls.push(url);
      return response;
    }, 'test-key');
    process.env.MODEL_NAME = 'gemini-test-flash';
    await recommendStudyGroupsWithSource(groups, 'Mathematics', async (url) => {
      requestUrls.push(url);
      return response;
    }, 'test-key');
  } finally {
    if (previousModel === undefined) {
      delete process.env.MODEL_NAME;
    } else {
      process.env.MODEL_NAME = previousModel;
    }
  }

  assert.match(requestUrls[0], /models\/gemini-3\.8-flash:generateContent/);
  assert.match(requestUrls[1], /models\/gemini-test-flash:generateContent/);
});
