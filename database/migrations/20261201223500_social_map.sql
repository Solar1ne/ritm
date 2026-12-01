-- +goose Up
-- Friend codes are stored as digests. Both ends of a friendship belong to
-- durable diary keys, which remain stable when a guest registers an account.
CREATE TABLE rhythm_social_codes (
    owner_key text PRIMARY KEY REFERENCES rhythm_diaries(diary_key) ON DELETE CASCADE,
    digest text NOT NULL UNIQUE CHECK (length(digest) = 64),
    display_name text NOT NULL,
    expires_at timestamptz NOT NULL
);
CREATE INDEX rhythm_social_codes_expiry ON rhythm_social_codes (expires_at);

CREATE TABLE rhythm_social_friends (
    id text PRIMARY KEY,
    left_key text NOT NULL REFERENCES rhythm_diaries(diary_key) ON DELETE CASCADE,
    right_key text NOT NULL REFERENCES rhythm_diaries(diary_key) ON DELETE CASCADE,
    left_name text NOT NULL,
    right_name text NOT NULL,
    CHECK (left_key < right_key),
    UNIQUE (left_key, right_key)
);
CREATE INDEX rhythm_social_friends_right ON rhythm_social_friends (right_key);

CREATE TABLE rhythm_social_invitations (
    id text PRIMARY KEY,
    friend_id text NOT NULL REFERENCES rhythm_social_friends(id) ON DELETE CASCADE,
    sender_key text NOT NULL REFERENCES rhythm_diaries(diary_key) ON DELETE CASCADE,
    place jsonb NOT NULL CHECK (jsonb_typeof(place) = 'object'),
    starts_at timestamptz NOT NULL,
    status text NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled'))
);
CREATE INDEX rhythm_social_invitations_friend ON rhythm_social_invitations (friend_id);
CREATE INDEX rhythm_social_invitations_start ON rhythm_social_invitations (starts_at);

-- Current presence only. pg_dump must exclude data from this transient table.
CREATE UNLOGGED TABLE rhythm_social_presence (
    owner_key text PRIMARY KEY REFERENCES rhythm_diaries(diary_key) ON DELETE CASCADE,
    value jsonb NOT NULL CHECK (jsonb_typeof(value) = 'object'),
    expires_at timestamptz NOT NULL
);
CREATE INDEX rhythm_social_presence_expiry ON rhythm_social_presence (expires_at);
