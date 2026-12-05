package postgresstore

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"rhythm/internal/accounts"
	"rhythm/internal/social"
)

func (s *Store) SocialState(ctx context.Context, principal string, now time.Time) (social.State, error) {
	if !accounts.ValidPrincipal(principal) {
		return social.State{}, accounts.ErrUnauthorized
	}
	var state social.State
	err := s.transaction(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		_, err := socialOwner(ctx, tx, principal, false)
		if err != nil {
			return err
		}
		owner := diaryKey(principal)
		g, err := loadSocial(ctx, tx, owner, "", now)
		if err != nil {
			return err
		}
		state = g.View(owner, now)
		return nil
	})
	return state, err
}

func (s *Store) SocialAction(ctx context.Context, principal string, a social.Action, now time.Time) (social.State, error) {
	if !accounts.ValidPrincipal(principal) {
		return social.State{}, accounts.ErrUnauthorized
	}
	owner := diaryKey(principal)
	var state social.State
	err := s.transaction(ctx, pgx.TxOptions{}, func(tx pgx.Tx) error {
		peer, err := actionPeer(ctx, tx, owner, a, now)
		if err != nil {
			return err
		}
		keys := []string{owner}
		if peer != "" && peer != owner {
			keys = append(keys, peer)
			sort.Strings(keys)
		}
		// Every command that touches two people takes their locks in this order;
		// independent circles and live position updates can proceed concurrently.
		for _, key := range keys {
			if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('rhythm/social/' || $1,0))", key); err != nil {
				return dbError(err)
			}
		}
		name, err := socialOwner(ctx, tx, principal, true)
		if err != nil {
			return err
		}
		if peer != "" && peer != owner {
			// Deletion takes the diary lock before cascading through codes and
			// friendships. Match that order before touching the friend's code.
			var found string
			err := tx.QueryRow(ctx, "SELECT diary_key FROM rhythm_diaries WHERE diary_key=$1 FOR KEY SHARE", peer).Scan(&found)
			if errors.Is(err, pgx.ErrNoRows) {
				return social.ErrNotFound
			}
			if err != nil {
				return dbError(err)
			}
		}
		// Redeeming a code checks it again after taking both locks. A second
		// redemption cannot observe the old hash after the winner commits.
		loadPeer := ""
		if a.Type == "redeemCode" {
			loadPeer = peer
		}
		g, err := loadSocial(ctx, tx, owner, loadPeer, now)
		if err != nil {
			return err
		}
		change, err := g.Apply(owner, name, a, now)
		if err != nil {
			return err
		}
		if err := saveSocial(ctx, tx, g, change); err != nil {
			return err
		}
		state = g.Result(owner, now, change)
		return nil
	})
	return state, err
}

func socialOwner(ctx context.Context, tx pgx.Tx, principal string, writing bool) (string, error) {
	// Protect ownership against account deletion/claim while a write is in flight.
	query := "SELECT owner, COALESCE(document #>> '{profile,name}', '') FROM rhythm_diaries WHERE diary_key=$1"
	if writing {
		query += " FOR KEY SHARE"
	}
	var owner, name string
	err := tx.QueryRow(ctx, query, diaryKey(principal)).Scan(&owner, &name)
	if errors.Is(err, pgx.ErrNoRows) && !strings.HasPrefix(principal, "u_") {
		if writing {
			_, err := lockedRecord(ctx, tx, principal)
			return "", err
		}
		claimed, err := claimedGuest(ctx, tx, principal)
		if err != nil {
			return "", err
		}
		if claimed {
			return "", accounts.ErrUnauthorized
		}
		return "", nil
	}
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && owner != principal) {
		return "", accounts.ErrUnauthorized
	}
	return name, dbError(err)
}

func actionPeer(ctx context.Context, tx pgx.Tx, owner string, a social.Action, now time.Time) (string, error) {
	var peer string
	var err error
	switch a.Type {
	case "redeemCode":
		err = tx.QueryRow(ctx, "SELECT owner_key FROM rhythm_social_codes WHERE digest=$1 AND expires_at>$2", social.CodeDigest(a.Code), now).Scan(&peer)
	case "removeFriend", "invite":
		err = tx.QueryRow(ctx, `SELECT CASE WHEN left_key=$1 THEN right_key ELSE left_key END FROM rhythm_social_friends
		WHERE id=$2 AND (right_key=$1 OR left_key=$1)`, owner, a.FriendID).Scan(&peer)
	case "acceptInvite", "declineInvite", "cancelInvite":
		err = tx.QueryRow(ctx, `SELECT CASE WHEN f.left_key=$1 THEN f.right_key ELSE f.left_key END FROM rhythm_social_friends f
		JOIN rhythm_social_invitations i ON i.friend_id=f.id WHERE i.id=$2 AND (f.right_key=$1 OR f.left_key=$1)`, owner, a.InvitationID).Scan(&peer)
	default:
		return "", nil
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return "", social.ErrNotFound
	}
	return peer, dbError(err)
}

func eachSocialRow(ctx context.Context, tx pgx.Tx, query string, args []any, visit func(pgx.Rows) error) error {
	rows, err := tx.Query(ctx, query, args...)
	if err != nil {
		return dbError(err)
	}
	defer rows.Close()
	for rows.Next() {
		if err := visit(rows); err != nil {
			return dbError(err)
		}
	}
	return dbError(rows.Err())
}

func loadSocial(ctx context.Context, tx pgx.Tx, owner, peer string, now time.Time) (social.Graph, error) {
	g := social.NewGraph()
	owners := []string{owner}
	if peer != "" && peer != owner {
		owners = append(owners, peer)
	}
	err := eachSocialRow(ctx, tx, `SELECT owner_key,digest,display_name,expires_at FROM rhythm_social_codes
		WHERE owner_key=ANY($1) AND expires_at>$2`, []any{owners, now}, func(r pgx.Rows) error {
		var key string
		var c social.Code
		if err := r.Scan(&key, &c.Digest, &c.Name, &c.ExpiresAt); err != nil {
			return err
		}
		g.Codes[key] = c
		return nil
	})
	if err != nil {
		return g, err
	}
	visible := []string{owner}
	friendIDs := []string{}
	err = eachSocialRow(ctx, tx, `SELECT id,left_key,right_key,left_name,right_name FROM rhythm_social_friends
		WHERE left_key=ANY($1) OR right_key=ANY($1)`, []any{owners}, func(r pgx.Rows) error {
		var l social.Link
		if err := r.Scan(&l.ID, &l.Left, &l.Right, &l.LeftName, &l.RightName); err != nil {
			return err
		}
		g.Links[l.ID] = l
		if other, _, ok := l.Other(owner); ok {
			visible = append(visible, other)
			friendIDs = append(friendIDs, l.ID)
		}
		return nil
	})
	if err != nil {
		return g, err
	}
	// Include a prospective friend's share in the immediate post-redeem result.
	// Graph.View projects it only if Apply actually establishes the link.
	if peer != "" {
		visible = append(visible, peer)
	}
	err = eachSocialRow(ctx, tx, `SELECT owner_key,value FROM rhythm_social_presence WHERE owner_key=ANY($1) AND expires_at>$2`, []any{visible, now}, func(r pgx.Rows) error {
		var key string
		var p social.Presence
		if err := r.Scan(&key, &p); err != nil {
			return err
		}
		g.Shares[key] = p
		return nil
	})
	if err != nil {
		return g, err
	}
	err = eachSocialRow(ctx, tx, `SELECT id,friend_id,sender_key,place,starts_at,status FROM rhythm_social_invitations
		WHERE friend_id=ANY($1) AND starts_at>$2`, []any{friendIDs, now}, func(r pgx.Rows) error {
		var m social.Meeting
		if err := r.Scan(&m.ID, &m.FriendID, &m.Sender, &m.Place, &m.StartsAt, &m.Status); err != nil {
			return err
		}
		g.Meetings[m.ID] = m
		return nil
	})
	return g, err
}

func saveSocial(ctx context.Context, tx pgx.Tx, g social.Graph, c social.Change) error {
	var err error
	if k := c.CodeOwner; k != "" {
		if v, ok := g.Codes[k]; ok {
			_, err = tx.Exec(ctx, `INSERT INTO rhythm_social_codes(owner_key,digest,display_name,expires_at) VALUES($1,$2,$3,$4)
			ON CONFLICT(owner_key) DO UPDATE SET digest=EXCLUDED.digest,display_name=EXCLUDED.display_name,expires_at=EXCLUDED.expires_at`, k, v.Digest, v.Name, v.ExpiresAt)
		} else {
			_, err = tx.Exec(ctx, "DELETE FROM rhythm_social_codes WHERE owner_key=$1", k)
		}
		if err != nil {
			return dbError(err)
		}
	}
	if k := c.LinkID; k != "" {
		if l, ok := g.Links[k]; ok {
			_, err = tx.Exec(ctx, "INSERT INTO rhythm_social_friends(id,left_key,right_key,left_name,right_name) VALUES($1,$2,$3,$4,$5)", l.ID, l.Left, l.Right, l.LeftName, l.RightName)
		} else {
			_, err = tx.Exec(ctx, "DELETE FROM rhythm_social_friends WHERE id=$1", k)
		}
		if err != nil {
			return dbError(err)
		}
	}
	if k := c.ShareOwner; k != "" {
		if p, ok := g.Shares[k]; ok {
			_, err = tx.Exec(ctx, `INSERT INTO rhythm_social_presence(owner_key,value,expires_at) VALUES($1,$2,$3)
			ON CONFLICT(owner_key) DO UPDATE SET value=EXCLUDED.value,expires_at=EXCLUDED.expires_at`, k, p, p.ExpiresAt)
		} else {
			_, err = tx.Exec(ctx, "DELETE FROM rhythm_social_presence WHERE owner_key=$1", k)
		}
		if err != nil {
			return dbError(err)
		}
	}
	if k := c.MeetingID; k != "" {
		m := g.Meetings[k]
		_, err = tx.Exec(ctx, `INSERT INTO rhythm_social_invitations(id,friend_id,sender_key,place,starts_at,status)
		VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status`, m.ID, m.FriendID, m.Sender, m.Place, m.StartsAt, m.Status)
	}
	return dbError(err)
}

func (s *Store) PruneSocial(ctx context.Context, now time.Time) error {
	return s.transaction(ctx, pgx.TxOptions{}, func(tx pgx.Tx) error {
		for _, sql := range []string{"DELETE FROM rhythm_social_presence WHERE expires_at<=$1", "DELETE FROM rhythm_social_codes WHERE expires_at<=$1", "DELETE FROM rhythm_social_invitations WHERE starts_at<=$1"} {
			if _, err := tx.Exec(ctx, sql, now); err != nil {
				return dbError(err)
			}
		}
		return nil
	})
}

var _ social.Repository = (*Store)(nil)
