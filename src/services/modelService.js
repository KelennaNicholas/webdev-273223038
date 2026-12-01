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

export async function recommendStudyGroups(groups, subject, client = globalThis.fetch, apiKey = process.env.GEMINI_API_KEY) {
  const fallback = deterministicSubjectMatches(groups, subject);
  if (!apiKey) return fallback;

  try {
    const response = await client(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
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
    if (!response.ok) return fallback;

    const payload = await response.json();
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    const parsed = JSON.parse(text);
    const validIds = new Set(groups.map((group) => group.id));
    const matches = (parsed.matches ?? []).filter((match) =>
      validIds.has(Number(match.id)) && typeof match.reason === 'string'
    );
    return matches.length > 0 ? matches : fallback;
  } catch {
    return fallback;
  }
}
