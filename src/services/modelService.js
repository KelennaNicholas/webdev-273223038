export function deterministicSubjectMatches(groups, subject) {
  const normalized = String(subject ?? '').trim().toLowerCase();
  if (!normalized) return [];

  return groups
    .filter((group) => {
      const text = `${group.name} ${group.subject} ${group.description}`.toLowerCase();
      return text.includes(normalized);
    })
    .slice(0, 10)
    .map((group) => ({
      id: group.id,
      reason: `Matches the selected subject: ${group.subject}`
    }));
}

export async function recommendStudyGroupsWithSource(
  groups,
  subject,
  client = globalThis.fetch,
  apiKey = process.env.GEMINI_API_KEY
) {
  const fallback = deterministicSubjectMatches(groups, subject);
  if (!apiKey) return { matches: fallback, source: 'fallback' };

  try {
    const model = process.env.MODEL_NAME || 'gemini-3.8-flash';
    const response = await client(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: `Rank these public study groups for subject interest "${subject}". Return only valid JSON with {matches:[{id:number,reason:string}]}. Groups: ${JSON.stringify(groups)}`
            }]
          }]
        }),
        signal: AbortSignal.timeout(1500)
      }
    );
    if (!response.ok) return { matches: fallback, source: 'fallback' };

    const payload = await response.json();
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    const parsed = JSON.parse(text);
    const validIds = new Set(groups.map((group) => group.id));
    const matches = (parsed.matches ?? []).filter((match) =>
      validIds.has(Number(match.id)) && typeof match.reason === 'string'
    );
    return matches.length > 0
      ? { matches, source: 'gemini' }
      : { matches: fallback, source: 'fallback' };
  } catch {
    return { matches: fallback, source: 'fallback' };
  }
}

export async function recommendStudyGroups(groups, subject, client, apiKey) {
  const result = await recommendStudyGroupsWithSource(groups, subject, client, apiKey);
  return result.matches;
}
