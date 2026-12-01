package main

import (
	"context"
	"log/slog"
	"time"

	"go.uber.org/fx"
)

// Expired map presence is invisible immediately on reads. This hook also
// removes expired records from an idle deployment with no incoming requests.
func manageSocialCleanup(lc fx.Lifecycle, db *storage, logger *slog.Logger) {
	var cancel context.CancelFunc
	done := make(chan struct{})
	lc.Append(fx.Hook{
		OnStart: func(context.Context) error {
			ctx, stop := context.WithCancel(context.Background())
			cancel = stop
			go func() {
				defer close(done)
				ticker := time.NewTicker(time.Minute)
				defer ticker.Stop()
				runSocialCleanup(ctx, ticker.C, db.store.PruneSocial, logger)
			}()
			return nil
		},
		OnStop: func(context.Context) error {
			cancel()
			<-done
			return nil
		},
	})
}

func runSocialCleanup(ctx context.Context, ticks <-chan time.Time, prune func(context.Context, time.Time) error, logger *slog.Logger) {
	for now := time.Now(); ctx.Err() == nil; {
		attempt, cancel := context.WithTimeout(ctx, 10*time.Second)
		err := prune(attempt, now)
		cancel()
		if err != nil && ctx.Err() == nil {
			logger.Warn("social expiry cleanup failed", "kind", "storage_unavailable")
		}
		select {
		case <-ctx.Done():
			return
		case now = <-ticks:
		}
	}
}
