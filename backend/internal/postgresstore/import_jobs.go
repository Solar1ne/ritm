package postgresstore

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"regexp"
	"time"

	"github.com/jackc/pgx/v5"

	"rhythm/internal/accounts"
	"rhythm/internal/importjobs"
	"rhythm/internal/rhythm"
	"rhythm/internal/workoutimport"
)

const receiptColumns = `j.job_id::text,j.status,j.attempt,j.process_count,j.imported,j.duplicates,
COALESCE(j.error_code,''),COALESCE(j.worker_id,'')`

const maxImportAttempts = 5

var (
	requestIDPattern = regexp.MustCompile(`^[a-zA-Z0-9._:-]{1,80}$`)
	workerIDPattern  = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
	errorCodePattern = regexp.MustCompile(`^[a-z][a-z0-9_]{0,63}$`)
	jobIDPattern     = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
)

func readReceipt(row pgx.Row, extra ...any) (importjobs.Job, error) {
	var j importjobs.Job
	targets := []any{&j.ID, &j.Status, &j.Attempt, &j.ProcessCount, &j.Imported, &j.Duplicates, &j.ErrorCode, &j.WorkerID}
	if err := row.Scan(append(targets, extra...)...); err != nil {
		return importjobs.Job{}, err
	}
	// The schema enforces exactly one outbox event with the job's stable ID.
	j.EventID = j.ID
	return j, nil
}

func (s *Store) EnqueueImport(ctx context.Context, principal string, in importjobs.Input) (importjobs.Job, error) {
	if (in.Format != "csv" && in.Format != "tcx") || len(in.Content) == 0 || len(in.Content) > workoutimport.MaxBytes {
		return importjobs.Job{}, &rhythm.ValidationError{Message: "Выберите непустой файл CSV или TCX до 1 МиБ."}
	}
	if in.RequestID != "" && !requestIDPattern.MatchString(in.RequestID) {
		return importjobs.Job{}, &rhythm.ValidationError{Message: "Некорректный идентификатор запроса импорта."}
	}
	hash := sha256.Sum256([]byte(fmt.Sprintf("%d:%t:%s:", in.Revision, in.CompletePlanned, in.Format) + in.Content))
	var job importjobs.Job
	err := s.transaction(ctx, pgx.TxOptions{}, func(tx pgx.Tx) error {
		diary, err := lockedRecord(ctx, tx, principal)
		if err != nil {
			return err
		}
		key := diaryKey(principal)
		if in.RequestID != "" {
			var previousHash []byte
			row := tx.QueryRow(ctx, "SELECT "+receiptColumns+",j.request_digest FROM rhythm_workout_import_jobs j WHERE j.diary_key=$1 AND j.request_id=$2", key, in.RequestID)
			job, err = readReceipt(row, &previousHash)
			if err == nil {
				if !bytes.Equal(hash[:], previousHash) {
					return rhythm.ErrConflict
				}
				return nil
			}
			if !errors.Is(err, pgx.ErrNoRows) {
				return dbError(err)
			}
		}
		if diary.Profile == nil {
			return &rhythm.ValidationError{Message: "Сначала создайте свой план."}
		}
		if in.Revision != diary.Revision {
			return rhythm.ErrConflict
		}
		var active int
		if err := tx.QueryRow(ctx, "SELECT count(*) FROM rhythm_workout_import_jobs WHERE diary_key=$1 AND finished_at IS NULL", key).Scan(&active); err != nil {
			return dbError(err)
		}
		if active >= 8 {
			return rhythm.ErrCapacity
		}
		// Keep bounded receipts and their outbox entries; unfinished jobs are never pruned.
		if _, err := tx.Exec(ctx, `DELETE FROM rhythm_workout_import_jobs WHERE job_id IN (
			SELECT job_id FROM rhythm_workout_import_jobs WHERE diary_key=$1 AND finished_at IS NOT NULL
			ORDER BY finished_at DESC, job_id DESC OFFSET 100)`, key); err != nil {
			return dbError(err)
		}
		row := tx.QueryRow(ctx, `INSERT INTO rhythm_workout_import_jobs AS j
			(diary_key,request_id,request_digest,format,content,complete_planned)
			VALUES ($1,COALESCE(NULLIF($2,''),gen_random_uuid()::text),$3,$4,$5,$6) RETURNING `+receiptColumns,
			key, in.RequestID, hash[:], in.Format, []byte(in.Content), in.CompletePlanned)
		job, err = readReceipt(row)
		if err != nil {
			return dbError(err)
		}
		_, err = tx.Exec(ctx, "INSERT INTO rhythm_import_outbox(event_id,job_id) VALUES($1,$1)", job.ID)
		return dbError(err)
	})
	if err != nil {
		return importjobs.Job{}, err
	}
	return job, nil
}

func (s *Store) ImportJob(ctx context.Context, principal, id string) (importjobs.Job, error) {
	if !accounts.ValidPrincipal(principal) {
		return importjobs.Job{}, accounts.ErrUnauthorized
	}
	if !jobIDPattern.MatchString(id) {
		return importjobs.Job{}, importjobs.ErrNotFound
	}
	row := s.pool.QueryRow(ctx, "SELECT "+receiptColumns+` FROM rhythm_workout_import_jobs j
		JOIN rhythm_diaries d USING(diary_key) WHERE d.owner=$1 AND j.job_id=$2`, principal, id)
	job, err := readReceipt(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return importjobs.Job{}, importjobs.ErrNotFound
	}
	return job, dbError(err)
}

func (s *Store) RecentImports(ctx context.Context, principal string) ([]importjobs.Job, error) {
	if !accounts.ValidPrincipal(principal) {
		return nil, accounts.ErrUnauthorized
	}
	rows, err := s.pool.Query(ctx, "SELECT "+receiptColumns+` FROM rhythm_workout_import_jobs j
		JOIN rhythm_diaries d USING(diary_key) WHERE d.owner=$1
		ORDER BY j.finished_at DESC NULLS FIRST, j.created_at DESC, j.job_id DESC LIMIT 20`, principal)
	if err != nil {
		return nil, dbError(err)
	}
	defer rows.Close()
	jobs := make([]importjobs.Job, 0)
	for rows.Next() {
		job, err := readReceipt(rows)
		if err != nil {
			return nil, dbError(err)
		}
		jobs = append(jobs, job)
	}
	return jobs, dbError(rows.Err())
}

// RelayImport promotes one pending event into the PostgreSQL work queue. Publishing
// and marking the outbox sent commit together. No network or external broker participates.
func (s *Store) RelayImport(ctx context.Context) (string, error) {
	var eventID string
	err := s.transaction(ctx, pgx.TxOptions{}, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `SELECT o.event_id::text FROM rhythm_import_outbox o JOIN rhythm_workout_import_jobs j ON j.job_id=o.job_id
			WHERE o.published_at IS NULL AND j.status='pending' ORDER BY o.created_at,o.event_id
			LIMIT 1 FOR UPDATE OF j SKIP LOCKED`).Scan(&eventID)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return dbError(err)
		}
		if _, err := tx.Exec(ctx, "UPDATE rhythm_workout_import_jobs SET status='queued' WHERE job_id=$1", eventID); err != nil {
			return dbError(err)
		}
		_, err = tx.Exec(ctx, "UPDATE rhythm_import_outbox SET published_at=clock_timestamp() WHERE event_id=$1", eventID)
		return dbError(err)
	})
	if err != nil {
		return "", err
	}
	return eventID, nil
}

// ClaimImport retires expired last attempts and claims available work in one
// short statement. The disjoint predicates prevent both updates touching one job.
// A live last attempt remains entitled to complete.
func (s *Store) ClaimImport(ctx context.Context, worker string, lease time.Duration) (*importjobs.Claim, error) {
	if !workerIDPattern.MatchString(worker) || lease < time.Millisecond || lease > 24*time.Hour {
		return nil, errors.New("invalid worker name or lease")
	}
	var claim importjobs.Claim
	var content []byte
	row := s.pool.QueryRow(ctx, `WITH exhausted AS (
		SELECT job_id FROM rhythm_workout_import_jobs
		WHERE status='processing' AND attempt >= $3 AND lease_until <= clock_timestamp()
		ORDER BY created_at,job_id LIMIT 1 FOR UPDATE SKIP LOCKED),
		retired AS (
		UPDATE rhythm_workout_import_jobs j SET status='failed',error_code='attempts_exhausted',
		content=NULL,claim_token=NULL,lease_until=NULL,finished_at=clock_timestamp()
		FROM exhausted e WHERE j.job_id=e.job_id),
		candidate AS (
		SELECT job_id FROM rhythm_workout_import_jobs WHERE status='queued'
		OR (status='processing' AND attempt < $3 AND lease_until <= clock_timestamp())
		ORDER BY created_at,job_id LIMIT 1 FOR UPDATE SKIP LOCKED)
		UPDATE rhythm_workout_import_jobs j SET status='processing',attempt=attempt+1,
		worker_id=$1,claim_token=gen_random_uuid(),lease_until=clock_timestamp()+($2::bigint * interval '1 millisecond')
		FROM candidate c WHERE j.job_id=c.job_id
		RETURNING `+receiptColumns+",j.claim_token::text,j.format,j.content,j.complete_planned", worker, lease.Milliseconds(), maxImportAttempts)
	job, err := readReceipt(row, &claim.Token, &claim.Format, &content, &claim.CompletePlanned)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, dbError(err)
	}
	claim.Job, claim.Content = job, string(content)
	return &claim, nil
}

const liveClaim = "j.job_id=$1 AND j.claim_token=$2 AND j.status='processing' AND j.lease_until>clock_timestamp()"

func readFinalReceipt(row pgx.Row) (importjobs.Job, error) {
	job, err := readReceipt(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return importjobs.Job{}, importjobs.ErrStaleOwner
	}
	return job, dbError(err)
}

func (s *Store) FailImport(ctx context.Context, claim importjobs.Claim, code string) (importjobs.Job, error) {
	if !errorCodePattern.MatchString(code) {
		return importjobs.Job{}, errors.New("invalid import error code")
	}
	return readFinalReceipt(s.pool.QueryRow(ctx, `UPDATE rhythm_workout_import_jobs j SET status='failed',
		error_code=$3,content=NULL,claim_token=NULL,lease_until=NULL,finished_at=clock_timestamp()
		WHERE `+liveClaim+" RETURNING "+receiptColumns, claim.ID, claim.Token, code))
}

func (s *Store) CompleteImport(ctx context.Context, claim importjobs.Claim, workouts []rhythm.Workout, now time.Time) (importjobs.Job, error) {
	var job importjobs.Job
	err := s.transaction(ctx, pgx.TxOptions{}, func(tx pgx.Tx) error {
		// Keep the same diary -> job lock order as enqueue, clear and account deletion.
		var key string
		var revision int64
		var document []byte
		err := tx.QueryRow(ctx, `SELECT d.diary_key,d.revision,d.document FROM rhythm_diaries d JOIN rhythm_workout_import_jobs j
			USING(diary_key) WHERE `+liveClaim+" FOR UPDATE OF d", claim.ID, claim.Token).Scan(&key, &revision, &document)
		if errors.Is(err, pgx.ErrNoRows) {
			return importjobs.ErrStaleOwner
		}
		if err != nil {
			return dbError(err)
		}
		var completePlanned bool
		err = tx.QueryRow(ctx, "SELECT j.complete_planned FROM rhythm_workout_import_jobs j WHERE "+liveClaim+" FOR UPDATE", claim.ID, claim.Token).Scan(&completePlanned)
		if errors.Is(err, pgx.ErrNoRows) {
			return importjobs.ErrStaleOwner
		}
		if err != nil {
			return dbError(err)
		}
		current, err := decodeRecord(document, revision)
		if err != nil {
			return err
		}
		next, err := rhythm.ImportWorkouts(current, current.Revision, workouts, completePlanned, now)
		if err != nil {
			return err
		}
		if next.Revision != current.Revision {
			if err := writeDiary(ctx, tx, key, next); err != nil {
				return err
			}
		}
		added := len(next.Workouts) - len(current.Workouts)
		// Recheck database time after the diary write. On a lost lease both changes roll back.
		job, err = readFinalReceipt(tx.QueryRow(ctx, `UPDATE rhythm_workout_import_jobs j SET status='done',process_count=process_count+1,
			imported=$3,duplicates=$4,content=NULL,claim_token=NULL,lease_until=NULL,finished_at=clock_timestamp()
			WHERE `+liveClaim+" RETURNING "+receiptColumns, claim.ID, claim.Token, added, len(workouts)-added))
		return err
	})
	if err != nil {
		return importjobs.Job{}, err
	}
	return job, nil
}
