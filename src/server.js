import express from 'express';
import path from 'path';
import { initDb } from './db/database.js';
import { authenticateSession, authenticateUser, createUserSession } from './services/authService.js';
import {
  createStudyGroup,
  createStudySession,
  getStudyNote,
  getAllStudyGroups,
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
  updateStudyGroup as updateStudyGroupService
} from './services/studyGroupService.js';
import { recommendStudyGroups } from './services/modelService.js';

initDb();

function requireAuthentication(req, res, next) {
  const authorization = req.get('authorization');
  const match = authorization?.match(/^Bearer ([0-9a-f]{64})$/);
  const user = match ? authenticateSession(match[1]) : null;
  if (!user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  req.user = user;
  next();
}

function validateIdParam(req, res, next, value) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    return res.status(400).json({ error: 'A valid ID is required' });
  }
  next();
}

export function createApp({ updateStudyGroup = updateStudyGroupService } = {}) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(path.resolve('src/public')));
  app.param('groupId', validateIdParam);
  app.param('callId', validateIdParam);
  app.param('noteId', validateIdParam);

  // API: Login (AC-14)
  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    const user = authenticateUser(email, password);
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    const session = createUserSession(user.id);
    res.json({ success: true, user, accessToken: session.token, expiresAt: session.expiresAt });
  });

  // API: Get study groups (AC-15, AC-16)
  app.get('/api/study-groups', (req, res) => {
    const groups = getAllStudyGroups();
    res.json(groups);
  });

  app.get('/api/study-groups/mine', requireAuthentication, (req, res) => {
    res.json(getStudentStudyGroups(req.user.id));
  });

  app.post('/api/study-groups', requireAuthentication, (req, res, next) => {
    const { name, subject, description } = req.body ?? {};
    if ([name, subject, description].some((value) => typeof value !== 'string' || !value.trim())) {
      return res.status(400).json({ error: 'Name, subject, and description are required' });
    }
    try {
      const group = createStudyGroup(req.user.id, name.trim(), subject.trim(), description.trim());
      res.status(201).json(group);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/study-groups/:groupId/sessions', requireAuthentication, (req, res, next) => {
    try {
      const session = createStudySession(req.user.id, Number(req.params.groupId), req.body?.scheduledAt);
      res.status(201).json(session);
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(error.code === 'INVALID_INPUT' ? 400 : 403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.get('/api/study-groups/:groupId/sessions', requireAuthentication, (req, res, next) => {
    try {
      res.json(listGroupSessions(req.user.id, Number(req.params.groupId)));
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.post('/api/study-groups/:groupId/messages', requireAuthentication, (req, res, next) => {
    try {
      const message = sendGroupMessage(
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

  app.get('/api/study-groups/:groupId/messages', requireAuthentication, (req, res, next) => {
    try {
      res.json(listGroupMessages(req.user.id, Number(req.params.groupId)));
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.post('/api/study-groups/:groupId/notes', requireAuthentication, (req, res, next) => {
    try {
      const note = uploadStudyNote(req.user.id, Number(req.params.groupId), req.body?.name, req.body?.content);
      res.status(201).json(note);
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(error.code === 'INVALID_INPUT' ? 400 : 403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.get('/api/study-groups/:groupId/notes', requireAuthentication, (req, res, next) => {
    try {
      res.json(listStudyNotes(req.user.id, Number(req.params.groupId)));
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.get('/api/study-groups/:groupId/notes/:noteId', requireAuthentication, (req, res, next) => {
    try {
      const note = getStudyNote(req.user.id, Number(req.params.groupId), Number(req.params.noteId));
      res.type('text/plain').attachment(note.name).send(note.content);
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(error.code === 'NOTE_NOT_FOUND' ? 404 : 403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.post('/api/study-groups/:groupId/calls', requireAuthentication, (req, res, next) => {
    try {
      res.status(201).json(startGroupCall(req.user.id, Number(req.params.groupId), req.body?.mediaType));
    } catch (error) {
      if (error instanceof StudyGroupError) {
        return res.status(error.code === 'INVALID_INPUT' ? 400 : 403).json({ error: error.message });
      }
      next(error);
    }
  });

  app.post('/api/study-groups/:groupId/calls/:callId/join', requireAuthentication, (req, res, next) => {
    try {
      res.json(joinGroupCall(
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

  app.get('/api/study-groups/:groupId/calls', requireAuthentication, (req, res, next) => {
    try {
      res.json(listGroupCalls(req.user.id, Number(req.params.groupId)));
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
    const matches = await recommendStudyGroups(getAllStudyGroups(), req.body.subject.trim());
    res.json({ matches });
  });

  app.post('/api/study-groups/:groupId/join', requireAuthentication, (req, res) => {
    if (!/^[1-9]\d*$/.test(req.params.groupId) || !Number.isSafeInteger(Number(req.params.groupId))) {
      return res.status(400).json({ error: 'A valid study group ID is required' });
    }

    try {
      const membership = joinStudyGroup(req.user.id, Number(req.params.groupId));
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

  app.patch('/api/study-groups/:groupId', requireAuthentication, (req, res, next) => {
    if (!/^[1-9]\d*$/.test(req.params.groupId) || !Number.isSafeInteger(Number(req.params.groupId))) {
      return res.status(400).json({ error: 'A valid study group ID is required' });
    }

    try {
      const group = updateStudyGroup(req.user.id, Number(req.params.groupId), req.body);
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

  app.use((error, req, res, next) => {
    console.error(error);
    if (res.headersSent) {
      return next(error);
    }
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
      ? error.status
      : 500;
    res.status(status).json({ error: status === 500 ? 'Internal server error' : error.message });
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
