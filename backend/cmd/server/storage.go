package main

import (
	"context"
	"os"

	"go.uber.org/fx"

	"rhythm/config"
	"rhythm/internal/accounts"
	"rhythm/internal/filestore"
	"rhythm/internal/httpapi"
	"rhythm/internal/postgresstore"
	"rhythm/internal/social"
)

// The two adapters implement the same account, diary and session contracts.
// Only the PostgreSQL adapter also owns an import queue and a connection pool.
type webStore interface {
	httpapi.Repository
	accounts.Repository
	social.Repository
	SessionSecret(context.Context, string) ([]byte, error)
}

type storage struct {
	store   webStore
	imports httpapi.ImportJobs
	kind    string
	secret  []byte
	close   func()
}

func manageStorage(startup context.Context, lc fx.Lifecycle, cfg config.Config) *storage {
	var db storage
	lc.Append(fx.Hook{
		OnStart: func(context.Context) error {
			return db.open(startup, cfg)
		},
		OnStop: func(context.Context) error {
			if db.close != nil {
				db.close()
			}
			return nil
		},
	})
	return &db
}

func (db *storage) open(ctx context.Context, cfg config.Config) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if cfg.Database.URL == "" {
		store, err := filestore.New(cfg.Server.DataDir)
		if err != nil {
			return err
		}
		db.store, db.kind = store, "file"
	} else {
		store, err := postgresstore.Open(ctx, cfg.Database.URL)
		if err != nil {
			return err
		}
		if err := store.Check(ctx); err != nil {
			store.Close()
			return err
		}
		db.store, db.imports, db.kind, db.close = store, store, "postgresql", store.Close
	}
	secret, err := db.store.SessionSecret(ctx, os.Getenv("SESSION_SECRET"))
	if err != nil {
		// Fx calls OnStop only for hooks that successfully finished OnStart.
		if db.close != nil {
			db.close()
		}
		return err
	}
	db.secret = secret
	return nil
}
