-- +goose Up
CREATE TABLE rhythm_workout_import_jobs (
    job_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    diary_key text NOT NULL REFERENCES rhythm_diaries(diary_key) ON DELETE CASCADE,
    request_id text NOT NULL,
    request_digest bytea NOT NULL CHECK (octet_length(request_digest) = 32),
    format text NOT NULL CHECK (format IN ('csv','tcx')),
    content bytea,
    complete_planned boolean NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','queued','processing','done','failed')),
    attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
    worker_id text,
    claim_token uuid,
    lease_until timestamptz,
    process_count integer NOT NULL DEFAULT 0 CHECK (process_count = CASE WHEN status = 'done' THEN 1 ELSE 0 END),
    imported integer NOT NULL DEFAULT 0 CHECK (imported >= 0),
    duplicates integer NOT NULL DEFAULT 0 CHECK (duplicates >= 0),
    error_code text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    finished_at timestamptz,
    UNIQUE (diary_key, request_id),
    CHECK ((status = 'processing') = (claim_token IS NOT NULL)),
    CHECK ((status = 'processing') = (lease_until IS NOT NULL)),
    CHECK ((attempt > 0) = (worker_id IS NOT NULL)),
    CHECK ((status IN ('done','failed')) = (content IS NULL)),
    CHECK (content IS NULL OR octet_length(content) BETWEEN 1 AND 1048576),
    CHECK ((status IN ('done','failed')) = (finished_at IS NOT NULL)),
    CHECK ((status = 'failed') = (error_code IS NOT NULL))
);
CREATE INDEX rhythm_workout_jobs_owner_time ON rhythm_workout_import_jobs(diary_key, created_at DESC, job_id DESC);
CREATE INDEX rhythm_workout_jobs_available ON rhythm_workout_import_jobs(created_at, job_id) WHERE status IN ('queued','processing');

-- One stable event maps to one job. The payload remains in the access-controlled job row.
CREATE TABLE rhythm_import_outbox (
    event_id uuid PRIMARY KEY,
    job_id uuid NOT NULL UNIQUE REFERENCES rhythm_workout_import_jobs(job_id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    published_at timestamptz,
    CHECK (event_id = job_id)
);
CREATE INDEX rhythm_import_outbox_pending ON rhythm_import_outbox(created_at, event_id) WHERE published_at IS NULL;
