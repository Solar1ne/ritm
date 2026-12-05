package main

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"
)

func TestSocialCleanupRetriesAndWaitsForCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	ticks := make(chan time.Time, 1)
	started, finished := make(chan struct{}), make(chan struct{})
	var log bytes.Buffer
	defer func() {
		cancel()
		select {
		case <-finished:
		case <-time.After(2 * time.Second):
			t.Error("cleanup did not stop")
		}
	}()
	want := time.Date(2026, 12, 1, 10, 30, 0, 0, time.UTC)
	ticks <- want
	retried := make(chan time.Time, 1)
	go func() {
		defer close(finished)
		calls := 0
		prune := func(attempt context.Context, now time.Time) error {
			calls++
			if calls == 1 {
				return errors.New("private coordinate in database error")
			}
			close(started)
			retried <- now
			<-attempt.Done()
			return attempt.Err()
		}
		runSocialCleanup(ctx, ticks, prune, slog.New(slog.NewJSONHandler(&log, nil)))
	}()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("no retry after transient storage error")
	}
	if got := <-retried; !got.Equal(want) {
		t.Fatalf("wrong prune cutoff %v", got)
	}
	cancel()
	select {
	case <-finished:
	case <-time.After(2 * time.Second):
		t.Fatal("pruning did not observe cancellation")
	}
	if text := log.String(); !strings.Contains(text, "storage_unavailable") || strings.Contains(text, "private coordinate") {
		t.Fatal("cleanup failed to report a redacted diagnostic")
	}
}
