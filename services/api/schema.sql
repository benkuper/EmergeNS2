CREATE TABLE IF NOT EXISTS jobs(
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
 owner text NOT NULL,
 request_key text NOT NULL,
 spec jsonb NOT NULL,
 state text NOT NULL DEFAULT 'queued',
 attempt integer NOT NULL DEFAULT 0,
 progress float8 NOT NULL DEFAULT 0,
 lease timestamptz,
 created timestamptz NOT NULL DEFAULT now(),
 expires timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 reason text,
 manifest jsonb,
 artifact bytea,
 checksum text,
 UNIQUE(owner,request_key)
);
CREATE TABLE IF NOT EXISTS events(
 seq bigserial PRIMARY KEY,
 job text REFERENCES jobs ON DELETE CASCADE,
 state text NOT NULL,
 progress float8 NOT NULL
);
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS partial jsonb;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS completed timestamptz;
ALTER TABLE events ADD COLUMN IF NOT EXISTS partial jsonb;
ALTER TABLE events ADD COLUMN IF NOT EXISTS attempt integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS job_events ON events(job,seq);
CREATE OR REPLACE FUNCTION notify_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO events(job,state,progress,attempt,partial)
 VALUES (NEW.id,NEW.state,NEW.progress,NEW.attempt,CASE WHEN NEW.state='running' THEN NEW.partial END);
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER changed AFTER INSERT OR UPDATE OF state,progress ON jobs
 FOR EACH ROW EXECUTE FUNCTION notify_event();
