CREATE TABLE study_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  study_group_id INTEGER NOT NULL,
  scheduled_at TEXT NOT NULL,
  created_by INTEGER NOT NULL,
  FOREIGN KEY (study_group_id) REFERENCES study_groups(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE group_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  study_group_id INTEGER NOT NULL,
  sender_id INTEGER NOT NULL,
  recipient_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (study_group_id) REFERENCES study_groups(id),
  FOREIGN KEY (sender_id) REFERENCES users(id),
  FOREIGN KEY (recipient_id) REFERENCES users(id)
);

CREATE TABLE study_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  study_group_id INTEGER NOT NULL,
  uploader_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (study_group_id) REFERENCES study_groups(id),
  FOREIGN KEY (uploader_id) REFERENCES users(id)
);

CREATE TABLE group_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  study_group_id INTEGER NOT NULL,
  started_by INTEGER NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('voice', 'video')),
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (study_group_id) REFERENCES study_groups(id),
  FOREIGN KEY (started_by) REFERENCES users(id)
);

CREATE TABLE call_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  call_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (call_id) REFERENCES group_calls(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  UNIQUE (call_id, user_id)
);
