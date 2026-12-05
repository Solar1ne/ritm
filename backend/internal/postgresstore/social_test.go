package postgresstore

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"rhythm/internal/accounts"
	"rhythm/internal/filestore"
	"rhythm/internal/social"
)

func TestSocialAdapterContract(t *testing.T) {
	t.Run("file", func(t *testing.T) {
		s, err := filestore.New(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		checkSocial(t, s)
	})
	t.Run("postgres", func(t *testing.T) { s, _ := testDatabase(t, true); checkSocial(t, s) })
}

func checkSocial(t *testing.T, r social.Repository) {
	t.Helper()
	ctx := context.Background()
	at := time.Date(2026, 12, 1, 18, 0, 0, 0, time.UTC)
	a, b, c := guest("a"), guest("b"), guest("c")
	do := func(owner string, command social.Action) social.State {
		t.Helper()
		s, err := r.SocialAction(ctx, owner, command, at)
		if err != nil {
			t.Fatalf("%s: %v", command.Type, err)
		}
		return s
	}
	deny := func(owner string, command social.Action, target error) {
		t.Helper()
		_, err := r.SocialAction(ctx, owner, command, at)
		if !errors.Is(err, target) {
			t.Fatalf("%s: %v", command.Type, err)
		}
	}
	read := func(owner string) social.State {
		t.Helper()
		s, err := r.SocialState(ctx, owner, at)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	code := do(a, social.Action{Type: "createCode"}).Code
	if len(code) != 20 || read(a).Code != "" {
		t.Fatal("plaintext code could be recovered from state")
	}
	deny(a, social.Action{Type: "redeemCode", Code: code}, social.ErrConflict)
	joined := do(b, social.Action{Type: "redeemCode", Code: code})
	if len(joined.Friends) != 1 {
		t.Fatal("friendship missing")
	}
	friend := joined.Friends[0].ID
	if read(a).Friends[0].ID != friend {
		t.Fatal("asymmetric friendship")
	}
	deny(c, social.Action{Type: "redeemCode", Code: code}, social.ErrNotFound)
	if len(read(c).Friends) != 0 {
		t.Fatal("stranger sees a friend")
	}
	place := social.Place{ID: "node/123", Name: "Тестовый зал", Lat: 55.76, Lon: 37.62}
	p := do(a, social.Action{Type: "shareGym", Place: &place, Minutes: 60}).Presence
	if p == nil || p.Kind != "gym" || p.ShareID != "" || read(b).Friends[0].Presence.Place.ID != place.ID {
		t.Fatal("no shared gym")
	}
	deny(a, social.Action{Type: "shareGym", Place: &place, Minutes: 121}, social.ErrInvalid)
	lat, lon := 55.751234, 37.619876
	p = do(a, social.Action{Type: "shareLive", Lat: &lat, Lon: &lon, Minutes: 15}).Presence
	if p.ShareID == "" || p.Place != nil || p.Lat != 55.7512 {
		t.Fatal("invalid live snapshot")
	}
	until := p.ExpiresAt
	at = at.Add(time.Minute)
	up := social.Action{Type: "updateLive", ShareID: p.ShareID, Lat: &lon, Lon: &lat}
	p = do(a, up).Presence
	if !p.ExpiresAt.Equal(until) || !p.UpdatedAt.Equal(at) || p.Lat != 37.6199 || read(b).Friends[0].Presence.ShareID != "" {
		t.Fatal("live session extended or leaked")
	}
	do(a, social.Action{Type: "stopSharing"})
	deny(a, up, social.ErrConflict)
	do(a, social.Action{Type: "shareLive", Lat: &lat, Lon: &lon, Minutes: 1})
	deny(a, up, social.ErrConflict)
	at = at.Add(time.Minute)
	if read(a).Presence != nil || read(b).Friends[0].Presence != nil {
		t.Fatal("expired location disclosed")
	}
	if err := r.PruneSocial(ctx, at); err != nil {
		t.Fatal(err)
	}
	invite := social.Action{Type: "invite", FriendID: friend, Place: &place, StartsAt: at.Add(time.Hour)}
	deny(c, invite, social.ErrNotFound)
	v := do(a, invite)
	if len(v.Invitations) != 1 || v.Invitations[0].Incoming || !read(b).Invitations[0].Incoming {
		t.Fatal("invite ownership")
	}
	if len(do(a, invite).Invitations) != 1 {
		t.Fatal("retry duplicated invitation")
	}
	id := v.Invitations[0].ID
	accept := social.Action{Type: "acceptInvite", InvitationID: id}
	deny(a, accept, social.ErrNotFound)
	deny(c, accept, social.ErrNotFound)
	for range 2 {
		if do(b, accept).Invitations[0].Status != "accepted" {
			t.Fatal("accept is not idempotent")
		}
	}
	deny(b, social.Action{Type: "cancelInvite", InvitationID: id}, social.ErrNotFound)
	if do(a, social.Action{Type: "cancelInvite", InvitationID: id}).Invitations[0].Status != "cancelled" {
		t.Fatal("sender cancel")
	}
	invite.StartsAt = at.Add(2 * time.Hour)
	next := do(a, invite)
	do(b, social.Action{Type: "acceptInvite", InvitationID: next.Invitations[1].ID})
	if do(b, social.Action{Type: "declineInvite", InvitationID: next.Invitations[1].ID}).Invitations[1].Status != "declined" {
		t.Fatal("recipient decline")
	}
	if read(a).Invitations[1].Status != "declined" {
		t.Fatal("sender did not see recipient withdraw")
	}
	if exposed, _ := json.Marshal(read(b)); bytes.Contains(exposed, []byte(a)) || bytes.Contains(exposed, []byte(b)) {
		t.Fatal("private diary key disclosed")
	}
	deny(c, social.Action{Type: "removeFriend", FriendID: friend}, social.ErrNotFound)
	do(b, social.Action{Type: "removeFriend", FriendID: friend})
	if len(read(a).Friends) != 0 || len(read(b).Invitations) != 0 {
		t.Fatal("friend retained after unlink")
	}
	deny(b, accept, social.ErrNotFound)

	// A code has exactly one winning caller even in separate server sessions.
	code = do(a, social.Action{Type: "createCode"}).Code
	start := make(chan struct{})
	results := make(chan error, 2)
	for _, owner := range []string{b, c} {
		go func() {
			<-start
			_, err := r.SocialAction(ctx, owner, social.Action{Type: "redeemCode", Code: code}, at)
			results <- err
		}()
	}
	close(start)
	wins := 0
	for range 2 {
		err := <-results
		if err == nil {
			wins++
		} else if !errors.Is(err, social.ErrNotFound) {
			t.Fatal(err)
		}
	}
	if wins != 1 || len(read(a).Friends) != 1 {
		t.Fatal("code used more than once")
	}
	code = do(b, social.Action{Type: "createCode"}).Code
	at = at.Add(30 * time.Minute)
	deny(c, social.Action{Type: "redeemCode", Code: code}, social.ErrNotFound)
}

func TestSocialFileEphemeralDataAndPhysicalExpiry(t *testing.T) {
	dir := t.TempDir()
	s, err := filestore.New(dir)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	now := time.Now().UTC()
	a := guest("a")
	created, err := s.SocialAction(ctx, a, social.Action{Type: "createCode"}, now)
	if err != nil {
		t.Fatal(err)
	}
	lat, lon := 62.4819, 21.8967
	_, err = s.SocialAction(ctx, a, social.Action{Type: "shareLive", Lat: &lat, Lon: &lon, Minutes: 1}, now)
	if err != nil {
		t.Fatal(err)
	}
	graphPath, presencePath := filepath.Join(dir, ".social.json"), filepath.Join(dir, ".social-presence.json")
	body, err := os.ReadFile(graphPath)
	if err != nil || bytes.Contains(body, []byte(created.Code)) || bytes.Contains(body, []byte("62.4819")) {
		t.Fatal("durable graph exposes raw code or GPS")
	}
	if err = s.PruneSocial(ctx, now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{graphPath, presencePath} {
		raw, err := os.ReadFile(file)
		if err != nil || bytes.Contains(raw, []byte("62.4819")) || bytes.Contains(raw, []byte(social.CodeDigest(created.Code))) {
			t.Fatal("expired data remains in current file")
		}
	}
}

func TestSocialAccountDeletionCascadesAndRevokes(t *testing.T) {
	s, _ := testDatabase(t, true)
	ctx := context.Background()
	now := time.Now().UTC()
	ac := service(t, s)
	a, err := ac.Register(ctx, guest("a"), 0, "socialone", deletionPassword, now)
	if err != nil {
		t.Fatal(err)
	}
	b, err := ac.Register(ctx, guest("b"), 0, "socialtwo", deletionPassword, now)
	if err != nil {
		t.Fatal(err)
	}
	code, err := s.SocialAction(ctx, a.Principal, social.Action{Type: "createCode"}, now)
	if err != nil {
		t.Fatal(err)
	}
	friends, err := s.SocialAction(ctx, b.Principal, social.Action{Type: "redeemCode", Code: code.Code}, now)
	if err != nil {
		t.Fatal(err)
	}
	p := social.Place{ID: "node/12", Name: "Зал", Lat: 4, Lon: 8}
	for _, action := range []social.Action{{Type: "createCode"}, {Type: "shareGym", Place: &p}, {Type: "invite", Place: &p, FriendID: friends.Friends[0].ID, StartsAt: now.Add(time.Hour)}} {
		if _, err := s.SocialAction(ctx, a.Principal, action, now); err != nil {
			t.Fatal(err)
		}
	}
	if err := ac.Delete(ctx, a.Token, deletionPassword, 0, now); err != nil {
		t.Fatal(err)
	}
	v, err := s.SocialState(ctx, b.Principal, now)
	if err != nil || len(v.Friends) != 0 || len(v.Invitations) != 0 {
		t.Fatalf("friend of deleted account: %v", err)
	}
	for _, table := range []string{"codes", "friends", "presence", "invitations"} {
		var n int
		if err := s.pool.QueryRow(ctx, "SELECT count(*) FROM rhythm_social_"+table).Scan(&n); err != nil || n != 0 {
			t.Fatalf("remaining %s: %d %v", table, n, err)
		}
	}
	for _, id := range []string{a.Principal, guest("a"), strings.Repeat("x", 20)} {
		if _, err := s.SocialAction(ctx, id, social.Action{Type: "createCode"}, now); !errors.Is(err, accounts.ErrUnauthorized) {
			t.Fatal("former owner recreated social presence", err)
		}
	}
}

func TestSocialOfflineImportKeepsLinksAndMeetingsButDropsCodesAndLocations(t *testing.T) {
	to, _ := testDatabase(t, true)
	dir := t.TempDir()
	from, err := filestore.New(dir)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	now := time.Now().UTC()
	a, b := "t_"+strings.Repeat("a", 64), "t_"+strings.Repeat("b", 64)
	action := func(owner string, cmd social.Action) social.State {
		t.Helper()
		s, err := from.SocialAction(ctx, owner, cmd, now)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	f := action(b, social.Action{Type: "redeemCode", Code: action(a, social.Action{Type: "createCode"}).Code}).Friends[0].ID
	place := social.Place{ID: "way/1", Name: "Зал", Lat: 52, Lon: 12}
	action(a, social.Action{Type: "invite", FriendID: f, Place: &place, StartsAt: now.Add(time.Hour)})
	action(a, social.Action{Type: "shareGym", Place: &place})
	code := action(a, social.Action{Type: "createCode"}).Code
	if err := filestore.WithSnapshot(ctx, dir, strings.Repeat("p", 32), func(s filestore.Snapshot) error {
		input := ImportData{Records: s.Records, Accounts: s.Accounts, Secret: s.Secret, Fingerprint: s.Fingerprint, Social: s.Social}
		_, err := to.Import(ctx, input, now)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	v, err := to.SocialState(ctx, b, now)
	if err != nil || len(v.Friends) != 1 || v.Friends[0].Presence != nil || len(v.Invitations) != 1 || v.Invitations[0].FriendID != f {
		t.Fatalf("imported view: %+v %v", v, err)
	}
	if _, err := to.SocialAction(ctx, guest("c"), social.Action{Type: "redeemCode", Code: code}, now); !errors.Is(err, social.ErrNotFound) {
		t.Fatalf("imported active code: %v", err)
	}
}

func TestSocialPresenceUsesOneUnloggedRowAndCleanupRemovesExpiredMaterial(t *testing.T) {
	s, _ := testDatabase(t, true)
	ctx := context.Background()
	now := time.Now().UTC()
	a := guest("a")
	lat, lon := 45.01, 12.02
	first, err := s.SocialAction(ctx, a, social.Action{Type: "shareLive", Lat: &lat, Lon: &lon, Minutes: 1}, now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SocialAction(ctx, a, social.Action{Type: "updateLive", ShareID: first.Presence.ShareID, Lat: &lon, Lon: &lat}, now.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	var count int
	var lastLat float64
	var persistence string
	if err := s.pool.QueryRow(ctx, `SELECT count(*), max((value->>'lat')::float8) FROM rhythm_social_presence`).Scan(&count, &lastLat); err != nil || count != 1 || lastLat != lon {
		t.Fatalf("presence history=%d last=%f err=%v", count, lastLat, err)
	}
	if err := s.pool.QueryRow(ctx, "SELECT relpersistence::text FROM pg_class WHERE oid='rhythm_social_presence'::regclass").Scan(&persistence); err != nil || persistence != "u" {
		t.Fatalf("presence durability=%s err=%v", persistence, err)
	}
	if err := s.PruneSocial(ctx, now.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	if err := s.pool.QueryRow(ctx, "SELECT count(*) FROM rhythm_social_presence").Scan(&count); err != nil || count != 0 {
		t.Fatalf("remaining expired points=%d err=%v", count, err)
	}
}
