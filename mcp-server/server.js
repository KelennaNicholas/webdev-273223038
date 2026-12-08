import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateEnvironment } from '../src/environment.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The lectures, read once when the server starts.
const lectures = JSON.parse(fs.readFileSync(path.join(__dirname, 'lectures.json'), 'utf8'));

// A tool result: one text part, and whether the tool failed.
function textResult(id, text, isError) {
  return { jsonrpc: '2.0', id: id, result: { content: [{ type: 'text', text: text }], isError: isError } };
}

// The tools this server offers. The description is what the model reads to choose.
const tools = [
  {
    name: 'find_lecture',
    description: 'Return the title and topics of one course lecture by its number, 1 to 12. Use it when asked what a lecture covers.',
    inputSchema: {
      type: 'object',
      properties: { number: { type: 'integer', description: 'Lecture number, 1 to 12' } },
      required: ['number'],
    },
  },
  {
    name: 'list_lectures',
    description: 'List the number and title of every course lecture. Use it when asked what the course covers.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'search_study_groups',
    description: 'Find available study groups by subject and return names, descriptions, and group IDs.',
    inputSchema: {
      type: 'object',
      properties: {
        token: { type: 'string', description: 'Student session token' },
        subject: { type: 'string', description: 'Subject to search' }
      },
      required: ['token']
    }
  },
  {
    name: 'join_study_group',
    description: 'Add the signed-in student to an open study group and return the membership result.',
    inputSchema: {
      type: 'object',
      properties: {
        token: { type: 'string', description: 'Student session token' },
        groupId: { type: 'integer', description: 'Study group ID' }
      },
      required: ['token', 'groupId']
    }
  },
  {
    name: 'list_group_sessions',
    description: 'List scheduled study sessions for a group that the signed-in student belongs to.',
    inputSchema: {
      type: 'object',
      properties: {
        token: { type: 'string', description: 'Student session token' },
        groupId: { type: 'integer', description: 'Study group ID' }
      },
      required: ['token', 'groupId']
    }
  },
];

let groupServicesPromise;
async function getGroupServices() {
  if (!groupServicesPromise) {
    groupServicesPromise = (async () => {
      validateEnvironment();
      const [database, auth, studyGroups] = await Promise.all([
        import('../src/db/database.js'),
        import('../src/services/authService.js'),
        import('../src/services/studyGroupService.js'),
      ]);
      await database.initDb();
      return { authenticateSession: auth.authenticateSession, ...studyGroups };
    })();
  }
  return groupServicesPromise;
}

// Print one reply as one line of JSON on stdout.
function send(reply) {
  process.stdout.write(JSON.stringify(reply) + '\n');
}

// Decide what to answer. Return the reply, or null to answer nothing.
export async function handle(msg) {
  if (msg.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'lectures', version: '0.1.0' },
      },
    };
  }
  if (msg.method === 'notifications/initialized') {
    return null; // a notification: it has no id and gets no reply
  }
  if (msg.method === 'tools/list') {
    return { jsonrpc: '2.0', id: msg.id, result: { tools: tools } };
  }
  if (msg.method === 'tools/call') {
    const name = msg.params.name;
    const args = msg.params.arguments || {};
    if (name === 'find_lecture') {
      const lecture = lectures.find((l) => l.number === args.number);
      if (!lecture) {
        // The tool ran and failed: a normal result the model can read, marked isError.
        return textResult(msg.id, 'There is no lecture ' + args.number + '. The course has lectures 1 to 12.', true);
      }
      return textResult(msg.id, 'Lecture ' + lecture.number + ': ' + lecture.title + '. Topics: ' + lecture.topics, false);
    }
    if (name === 'list_lectures') {
      return textResult(msg.id, lectures.map((l) => l.number + '. ' + l.title).join('\n'), false);
    }
    if (name === 'search_study_groups' || name === 'join_study_group' || name === 'list_group_sessions') {
      try {
        const { authenticateSession, joinStudyGroup, listGroupSessions, searchStudyGroups, StudyGroupError } = await getGroupServices();
        const user = await authenticateSession(args.token);
        if (!user) return textResult(msg.id, 'Authentication required', true);

        if (name === 'search_study_groups') {
          const groups = searchStudyGroups(args.subject);
          return textResult(msg.id, JSON.stringify(groups), false);
        }
        if (name === 'join_study_group') {
          const membership = await joinStudyGroup(user.id, args.groupId);
          return textResult(msg.id, JSON.stringify(membership), false);
        }
        const sessions = await listGroupSessions(user.id, args.groupId);
        return textResult(msg.id, JSON.stringify(sessions), false);
      } catch (error) {
        if (error.name === 'StudyGroupError') return textResult(msg.id, error.message, true);
        return textResult(msg.id, 'Study-group tools are unavailable', true);
      }
    }
    // A tool we never offered: the message itself is wrong, so it is a protocol error.
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Unknown tool: ' + name } };
  }
  if (msg.id !== undefined) {
    // Any other request we do not know.
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Unknown method: ' + msg.method } };
  }
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const lines = readline.createInterface({ input: process.stdin });
  lines.on('line', async (line) => {
    const reply = await handle(JSON.parse(line));
    if (reply) send(reply);
  });
}