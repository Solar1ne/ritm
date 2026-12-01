package filestore

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"rhythm/internal/accounts"
	"rhythm/internal/social"
)

const socialGraphFile = ".social.json"
const socialPresenceFile = ".social-presence.json"
const maxSocialBytes = 16 << 20

func (s *Store) SocialState(ctx context.Context, principal string, now time.Time) (social.State, error) {
	return s.social(ctx, principal, nil, now)
}

func (s *Store) SocialAction(ctx context.Context, principal string, action social.Action, now time.Time) (social.State, error) {
	return s.social(ctx, principal, &action, now)
}

func (s *Store) social(ctx context.Context, principal string, action *social.Action, now time.Time) (social.State, error) {
	if !accounts.ValidPrincipal(principal) {
		return social.State{}, accounts.ErrUnauthorized
	}
	if err := s.acquire(ctx); err != nil {
		return social.State{}, err
	}
	defer s.release()
	owner := strings.TrimSuffix(recordFile(principal), ".json")
	name := ""
	if action != nil && (action.Type == "createCode" || action.Type == "redeemCode") {
		record, err := s.read(ctx, principal)
		if err != nil {
			return social.State{}, err
		}
		if record.Profile != nil {
			name = record.Profile.Name
		}
	} else if err := s.checkDiaryOwner(ctx, principal); err != nil {
		return social.State{}, err
	}
	g, err := s.readSocial(ctx)
	if err != nil {
		return social.State{}, err
	}
	if action == nil {
		return g.View(owner, now), nil
	}
	change, err := g.Apply(owner, name, *action, now)
	if err != nil {
		return social.State{}, err
	}
	// A user command changes either relationships or transient presence. Never
	// acknowledge a cross-file operation whose second half might fail.
	if change.ShareOwner != "" {
		err = s.saveSocial(ctx, socialPresenceFile, g.Shares)
	} else if change.CodeOwner != "" || change.LinkID != "" || change.MeetingID != "" {
		err = s.saveSocial(ctx, socialGraphFile, g)
	}
	if err != nil {
		return social.State{}, err
	}
	return g.Result(owner, now, change), nil
}

func (s *Store) readSocial(ctx context.Context) (social.Graph, error) {
	g := social.NewGraph()
	if err := s.Check(ctx); err != nil {
		return g, err
	}
	if err := s.readSocialFile(socialGraphFile, &g); err != nil {
		return g, err
	}
	if err := s.readSocialFile(socialPresenceFile, &g.Shares); err != nil {
		return g, err
	}
	if g.Codes == nil || g.Links == nil || g.Meetings == nil || g.Shares == nil {
		return g, accounts.ErrUnavailable
	}
	return g, ctx.Err()
}

func (s *Store) readSocialFile(file string, target any) error {
	f, err := os.Open(filepath.Join(s.dir, file))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return err
	}
	if !st.Mode().IsRegular() || st.Size() > maxSocialBytes {
		return accounts.ErrUnavailable
	}
	decoder := json.NewDecoder(io.LimitReader(f, maxSocialBytes+1))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return accounts.ErrUnavailable
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		return accounts.ErrUnavailable
	}
	return nil
}

func (s *Store) saveSocial(ctx context.Context, file string, data any) error {
	encoded, err := json.Marshal(data)
	if err != nil {
		return err
	}
	if len(encoded) > maxSocialBytes {
		return social.ErrCapacity
	}
	return s.commit(ctx, filepath.Join(s.dir, file), encoded)
}

func (s *Store) PruneSocial(ctx context.Context, now time.Time) error {
	if err := s.acquire(ctx); err != nil {
		return err
	}
	defer s.release()
	g, err := s.readSocial(ctx)
	if err != nil {
		return err
	}
	durable, shares := g.Prune(now)
	if shares {
		if err := s.saveSocial(ctx, socialPresenceFile, g.Shares); err != nil {
			return err
		}
	}
	if durable {
		return s.saveSocial(ctx, socialGraphFile, g)
	}
	return nil
}

var _ social.Repository = (*Store)(nil)
