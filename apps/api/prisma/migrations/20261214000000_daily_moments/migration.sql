CREATE TABLE daily_moments (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date date NOT NULL CHECK (date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  content varchar(500) NOT NULL CHECK (length(btrim(content)) > 0),
  time varchar(5) CHECK (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  entry_id uuid REFERENCES entries(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX daily_moments_user_id_date_id_idx ON daily_moments(user_id, date, id);
CREATE INDEX daily_moments_entry_id_idx ON daily_moments(entry_id);
