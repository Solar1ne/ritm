package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"rhythm/internal/social"
)

type socialWirePresence struct {
	Kind      string    `json:"kind"`
	ShareID   string    `json:"shareId"`
	Lat       float64   `json:"lat"`
	Lon       float64   `json:"lon"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type socialWireView struct {
	Code    string `json:"code"`
	Friends []struct {
		ID       string              `json:"id"`
		Name     string              `json:"name"`
		Presence *socialWirePresence `json:"presence"`
	} `json:"friends"`
	Invitations []struct {
		ID       string `json:"id"`
		FriendID string `json:"friendId"`
		Incoming bool   `json:"incoming"`
		Status   string `json:"status"`
	} `json:"invitations"`
	Presence *socialWirePresence `json:"presence"`
}

func socialRequest(t *testing.T, s *Server, cookie *http.Cookie, action map[string]any, status int) socialWireView {
	t.Helper()
	method := http.MethodGet
	var body any
	if action != nil {
		method, body = http.MethodPost, action
	}
	response := request(t, s, method, "/api/social", body, cookie)
	if response.Code != status || response.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("social %v: got %d (want %d), cache %q: %s", action["type"], response.Code, status, response.Header().Get("Cache-Control"), response.Body)
	}
	var view socialWireView
	if status == http.StatusOK {
		if err := json.Unmarshal(response.Body.Bytes(), &view); err != nil {
			t.Fatal(err)
		}
		if view.Friends == nil || view.Invitations == nil {
			t.Fatal("social collections must serialize as arrays")
		}
	}
	return view
}

func TestSocialRequiresAuthorizedBoundSession(t *testing.T) {
	s, _ := setupAccounts(t, func(c *Config) { c.Social = c.Repository.(social.Repository) })
	socialRequest(t, s, nil, nil, http.StatusUnauthorized)
	guestCookie := guest(t, s)
	socialRequest(t, s, guestCookie, nil, http.StatusForbidden)
	_, account, _ := registerAccount(t, s, "map-owner", guestCookie, 0)
	socialRequest(t, s, account, nil, http.StatusOK)

	for _, tc := range []struct {
		method, origin, binding string
		want                    int
	}{
		{http.MethodGet, testOrigin, "", http.StatusConflict},
		{http.MethodPost, testOrigin, "stale-binding", http.StatusConflict},
		{http.MethodPost, "https://other.invalid", "", http.StatusForbidden},
	} {
		r := httptest.NewRequest(tc.method, testOrigin+"/api/social", strings.NewReader(`{"type":"createCode"}`))
		r.AddCookie(account)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", tc.origin)
		r.Header.Set(sessionBindingHeader, tc.binding)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Fatalf("%s origin %s: got %d, want %d", tc.method, tc.origin, w.Code, tc.want)
		}
	}
	for _, action := range []map[string]any{
		{"type": "createCode", "owner": "someone_else"}, {"type": "unknown"},
		{"type": "shareLive", "lat": 100, "lon": 0}, {"type": "shareLive", "lat": 0},
		{"type": "shareGym", "place": map[string]any{"id": "node/10", "name": "Зал"}},
		{"type": "shareLive", "lat": 0, "lon": 0, "minutes": 0},
	} {
		socialRequest(t, s, account, action, http.StatusBadRequest)
	}
}

func TestSocialMapInvitationsPresenceAndRevocation(t *testing.T) {
	now := testNow()
	s, _ := setupAccounts(t, func(c *Config) {
		c.Social = c.Repository.(social.Repository)
		c.Now = func() time.Time { return now }
	})
	_, alice, _ := registerAccount(t, s, "map-alice", guest(t, s), 0)
	_, other, _ := registerAccount(t, s, "map-outsider", guest(t, s), 0)
	auth := request(t, s, "POST", "/api/auth/telegram", map[string]any{"initData": signedTelegram(t, 123, now, nil)}, nil)
	bob := accountCookie(t, auth)
	socialRequest(t, s, bob, nil, 200)

	code := socialRequest(t, s, alice, map[string]any{"type": "createCode"}, 200).Code
	if code == "" || socialRequest(t, s, alice, nil, 200).Code != "" {
		t.Fatal("pairing code must be present only in its creation response")
	}
	friend := socialRequest(t, s, bob, map[string]any{"type": "redeemCode", "code": code}, 200)
	if len(friend.Friends) != 1 || friend.Friends[0].Name == "" || friend.Friends[0].Presence != nil {
		t.Fatal("expected one friend and no location after pairing")
	}
	socialRequest(t, s, other, map[string]any{"type": "redeemCode", "code": code}, 404)
	aliceFriends := socialRequest(t, s, alice, nil, 200)
	if len(aliceFriends.Friends) != 1 {
		t.Fatal("pairing must be mutual")
	}
	relation := aliceFriends.Friends[0].ID
	if relation == "" || validPrincipal(relation) {
		t.Fatal("relationship ID must be opaque and distinct from a login principal")
	}
	place := map[string]any{"id": "node/10", "name": "Спортзал", "lat": 59.9, "lon": 30.3}
	socialRequest(t, s, alice, map[string]any{"type": "shareGym", "place": place, "minutes": 10}, 200)
	bobView := socialRequest(t, s, bob, nil, 200)
	if p := bobView.Friends[0].Presence; p == nil || p.Kind != "gym" || p.Lat != 59.9 || p.Lon != 30.3 {
		t.Fatal("friend should see explicitly shared gym")
	}
	if v := socialRequest(t, s, other, nil, 200); len(v.Friends) > 0 || len(v.Invitations) > 0 || v.Presence != nil {
		t.Fatal("unrelated account received data")
	}
	live := socialRequest(t, s, alice, map[string]any{"type": "shareLive", "lat": 54.25, "lon": 25.75, "minutes": 5}, 200)
	if live.Presence == nil || live.Presence.ShareID == "" || socialRequest(t, s, bob, nil, 200).Friends[0].Presence.ShareID != "" {
		t.Fatal("only the owner can receive their active live share ID")
	}
	now = now.Add(time.Minute)
	socialRequest(t, s, alice, map[string]any{"type": "updateLive", "lat": 54.3, "lon": 25.7, "shareId": "old"}, 409)
	next := socialRequest(t, s, alice, map[string]any{"type": "updateLive", "lat": 54.3, "lon": 25.7, "shareId": live.Presence.ShareID}, 200)
	if next.Presence == nil || live.Presence == nil || !next.Presence.ExpiresAt.Equal(live.Presence.ExpiresAt) {
		t.Fatal("a position update must not extend consent")
	}
	now = now.Add(5 * time.Minute)
	if p := socialRequest(t, s, bob, nil, 200).Friends[0].Presence; p != nil {
		t.Fatal("expired location disclosed to a friend")
	}
	socialRequest(t, s, alice, map[string]any{"type": "shareLive", "lat": 0, "lon": 0, "minutes": 1}, 200)
	socialRequest(t, s, alice, map[string]any{"type": "stopSharing"}, 200)
	if p := socialRequest(t, s, bob, nil, 200).Friends[0].Presence; p != nil {
		t.Fatal("explicitly hidden location remained visible")
	}

	inv := socialRequest(t, s, alice, map[string]any{"type": "invite", "friendId": relation, "place": place, "startsAt": now.Add(time.Hour)}, 200)
	if len(inv.Invitations) != 1 || inv.Invitations[0].Status != "pending" || inv.Invitations[0].Incoming {
		t.Fatal("sender should see one outgoing invitation")
	}
	id := inv.Invitations[0].ID
	socialRequest(t, s, other, map[string]any{"type": "acceptInvite", "invitationId": id}, 404)
	socialRequest(t, s, other, map[string]any{"type": "removeFriend", "friendId": relation}, 404)
	socialRequest(t, s, alice, map[string]any{"type": "acceptInvite", "invitationId": id}, 404)
	accepted := socialRequest(t, s, bob, map[string]any{"type": "acceptInvite", "invitationId": id}, 200)
	if len(accepted.Invitations) != 1 || !accepted.Invitations[0].Incoming || accepted.Invitations[0].Status != "accepted" {
		t.Fatal("recipient failed to accept the invitation")
	}
	socialRequest(t, s, alice, map[string]any{"type": "shareGym", "place": place}, 200)
	socialRequest(t, s, alice, map[string]any{"type": "removeFriend", "friendId": relation}, 200)
	for _, cookie := range []*http.Cookie{alice, bob} {
		v := socialRequest(t, s, cookie, nil, 200)
		if len(v.Friends) > 0 || len(v.Invitations) > 0 {
			t.Fatal("revoked relationship or its invitations remained visible")
		}
	}
}
