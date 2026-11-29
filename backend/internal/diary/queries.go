package diary

import (
	"context"
	"time"

	"rhythm/internal/rhythm"
)

type Reader interface {
	Read(context.Context, string) (rhythm.Record, error)
}

type Snapshot struct {
	Record       rhythm.Record
	AsOf         time.Time
	NeedsAdvance bool
}

// ReadState returns the persisted snapshot, including its revision. A legacy
// conversion or a missing week is an explicit command on the write side.
func ReadState(ctx context.Context, reader Reader, owner string, now func() time.Time) (Snapshot, error) {
	record, err := reader.Read(ctx, owner)
	if err != nil {
		return Snapshot{}, err
	}
	if record.Profile != nil {
		if err := rhythm.ValidateProfile(*record.Profile); err != nil {
			return Snapshot{}, err
		}
	}
	// Reading can block across local midnight. Evaluate the calendar after the snapshot is available.
	at := now()
	return Snapshot{Record: record, AsOf: at, NeedsAdvance: rhythm.NeedsCalendarAdvance(record, at)}, nil
}
