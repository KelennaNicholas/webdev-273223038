CREATE TABLE google_accounts (
  google_subject TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id)
);
