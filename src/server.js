import express from 'express';
import path from 'path';
import { validateEnvironment } from './environment.js';
import { recommendStudyGroups } from './services/modelService.js';

validateEnvironment();

const [database, authService, studyGroupService] = await Promise.all([
  import('./db/database.js'),
  import('./services/authService.js'),
  import('./services/studyGroupService.js')
]);
const { getDb, initDb } = database;
const { authenticateSession, authenticateUser, createUserSession } = authService;
const {
  createStudyGroup,
  createStudySession,
  getStudyNote,
  getAllStudyGroups: getAllStudyGroupsService,
  joinGroupCall,
  joinStudyGroup,
  getStudentStudyGroups,
  listGroupMessages,
  listGroupCalls,
  listGroupSessions,
  listStudyNotes,
  sendGroupMessage,
  startGroupCall,
  StudyGroupError,
  uploadStudyNote,
  updateStudyGroup: updateStudyGroupService
} = studyGroupService;

await initDb();

async function requireAuthentication(req, res, next) {
  const authorization = req.get('authorization');
  const match = authorization?.match(/^Bearer ([0-9a-f]{64})$/);
  try {
    const user = match ? await authenticateSession(match[1]) : null;
    if (!user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

function validateIdParam(req, res, next, value) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    return res.status(400).json({ error: 'A valid ID is required' });
  }
  next();
}

export function createApp({
  updateStudyGroup = updateStudyGroupService,
  checkDatabase = () => getDb().query('SELECT 1'),
  getAllStudyGroups = getAllStudyGroupsService
} = {}) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.get('/health', async (req, res) => {
    try {
      await checkDatabase();
      res.json({ status: 'ok', db: 'ok' });
    } catch {
      res.status(503).json({ status: 'error', db: 'down' });
    }
  });
  app.use(express.static(path.resolve('src/public')));
  app.param('groupId', validateIdParam);
  app.param('callId', validateIdParam);
  app.param('noteId', validateIdParam);

  // API: Login (AC-14)
  app.post('/api/auth/login', async (req, res, next) => {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    try {
      const user = await authenticateUser(email, password);
      if (!user) {
        return res.status(401).json({ error: 'Invalid email or password' });
      }
      const session = await createUserSession(user.id);
      res.json({ success: true, user, accessToken: session.token, expiresAt: session.expiresAt });
    } catch (error) {
      next(error);
    }
  });

  // API: Get study groups (AC-15, AC-16)
  app.get('/api/study-groups', async (req, res, next) => {
    try {
      const groups = await getAllStudyGroups();
      res.json(groups);
    } catch (error) { next(error); }
  });

  app.get('/api/study-groups/mine', requireAuthentication, async (req, res, next) => {
    try { res.json(await getStudentStudyGroups(req.user.id)); } catch (error) { next(error); }
  });

  app.post('/api/study-groups', requireAuthentication, async (req, res, next) => {
    const { name, subject, description } = req.body ?? {};
    if ([name, subject, description].some((value) => typeof value !== 'string' || !value.trim())) {
      return res.status(400).json({ error: 'Name, subject, and description are required' });
    }
    try {
      const group = await createStudyGroup(req.user.id, name.trim(), subject.trim(), description.trim());
      res.status(201).json(group);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/study-groups/:groupId/sessions', requireAuthentication, async (req, res, next) => {
    try {
      const session = await createStudySession(req.user.id, Number(req.params.groupId), req.body?.scheduledAt);
      res.status(201).json(session);
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(error.code === 'INVALID_INPUT' ? 400 : 403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.get('/api/study-groups/:groupId/sessions', requireAuthentication, async (req, res, next) => {
    try {
      res.json(await listGroupSessions(req.user.id, Number(req.params.groupId)));
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.post('/api/study-groups/:groupId/messages', requireAuthentication, async (req, res, next) => {
    try {
      const message = await sendGroupMessage(
        req.user.id,
        Number(req.params.groupId),
        req.body?.recipientId,
        req.body?.body
      );
      res.status(201).json(message);
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(error.code === 'INVALID_INPUT' ? 400 : 403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.get('/api/study-groups/:groupId/messages', requireAuthentication, async (req, res, next) => {
    try {
      res.json(await listGroupMessages(req.user.id, Number(req.params.groupId)));
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.post('/api/study-groups/:groupId/notes', requireAuthentication, async (req, res, next) => {
    try {
      const note = await uploadStudyNote(req.user.id, Number(req.params.groupId), req.body?.name, req.body?.content);
      res.status(201).json(note);
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(error.code === 'INVALID_INPUT' ? 400 : 403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.get('/api/study-groups/:groupId/notes', requireAuthentication, async (req, res, next) => {
    try {
      res.json(await listStudyNotes(req.user.id, Number(req.params.groupId)));
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.get('/api/study-groups/:groupId/notes/:noteId', requireAuthentication, async (req, res, next) => {
    try {
      const note = await getStudyNote(req.user.id, Number(req.params.groupId), Number(req.params.noteId));
      res.type('text/plain').attachment(note.name).send(note.content);
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(error.code === 'NOTE_NOT_FOUND' ? 404 : 403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.post('/api/study-groups/:groupId/calls', requireAuthentication, async (req, res, next) => {
    try {
      res.status(201).json(await startGroupCall(req.user.id, Number(req.params.groupId), req.body?.mediaType));
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(error.code === 'INVALID_INPUT' ? 400 : 403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.post('/api/study-groups/:groupId/calls/:callId/join', requireAuthentication, async (req, res, next) => {
    try {
      res.json(await joinGroupCall(
        req.user.id,
        Number(req.params.groupId),
        Number(req.params.callId)
      ));
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(error.code === 'CALL_NOT_FOUND' ? 404 : 403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.get('/api/study-groups/:groupId/calls', requireAuthentication, async (req, res, next) => {
    try {
      res.json(await listGroupCalls(req.user.id, Number(req.params.groupId)));
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.post('/api/study-groups/recommendations', requireAuthentication, async (req, res) => {
    if (typeof req.body?.subject !== 'string' || req.body.subject.trim() === '') {
      return res.status(400).json({ error: 'A subject is required' });
    }
    const matches = await recommendStudyGroups(await getAllStudyGroups(), req.body.subject.trim());
    res.json({ matches });
  });

  app.post('/api/study-groups/:groupId/join', requireAuthentication, async (req, res, next) => {
    if (!/^[1-9]\d*$/.test(req.params.groupId) || !Number.isSafeInteger(Number(req.params.groupId))) {
      return res.status(400).json({ error: 'A valid study group ID is required' });
    }

    try {
      const membership = await joinStudyGroup(req.user.id, Number(req.params.groupId));
      res.status(201).json(membership);
    } catch (error) {
      if (error instanceof StudyGroupError) {
        if (error.code === 'GROUP_NOT_FOUND') {
          return res.status(404).json({ error: error.message });
        }
        if (error.code === 'ALREADY_MEMBER' || error.code === 'GROUP_CLOSED') {
          return res.status(409).json({ error: error.message });
        }
      }
      next(error);
    }
  });

  app.patch('/api/study-groups/:groupId', requireAuthentication, async (req, res, next) => {
    if (!/^[1-9]\d*$/.test(req.params.groupId) || !Number.isSafeInteger(Number(req.params.groupId))) {
      return res.status(400).json({ error: 'A valid study group ID is required' });
    }

    try {
      const group = await updateStudyGroup(req.user.id, Number(req.params.groupId), req.body);
      res.json(group);
    } catch (error) {
      if (error instanceof StudyGroupError) {
        if (error.code === 'GROUP_NOT_FOUND') {
          return res.status(404).json({ error: error.message });
        }
        if (error.code === 'FORBIDDEN') {
          return res.status(403).json({ error: error.message });
        }
        if (error.code === 'INVALID_UPDATE') {
          return res.status(400).json({ error: error.message });
        }
      }
      next(error);
    }
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  app.use((error, req, res, next) => {
    console.error(error);
    if (res.headersSent) {
      return next(error);
    }
    const isMalformedJson = error.type === 'entity.parse.failed';
    const message = isMalformedJson
      ? 'The request could not be read.'
      : 'An unexpected server error occurred.';
    res.status(isMalformedJson ? 400 : 500).json({ error: message });
  });

  return app;
}

const app = createApp();

const PORT = process.env.PORT || 3000;
if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

export default app;
