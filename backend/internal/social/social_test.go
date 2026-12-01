package social_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"rhythm/internal/social"
)

func TestConsentBoundsAndPlaceCoordinates(t *testing.T) {
	g := social.NewGraph()
	now := time.Now().UTC()
	badPlace := social.Place{ID: "node/1", Name: "", Lat: 90, Lon: 10}
	lat, lon := 45.12, 0.0
	for _, a := range []social.Action{
		{Type: "shareGym", Place: &badPlace}, {Type: "shareLive"}, {Type: "shareLive", Lat: &lat, Lon: &lon, Minutes: 61},
		{Type: "shareGym", Place: &social.Place{ID: "URL/12", Name: "Y", Lat: 0, Lon: 0}}, {Type: "shareLive", Lat: &lat, Lon: &lon, Minutes: -1},
	} {
		if _, err := g.Apply("a", "", a, now); !errors.Is(err, social.ErrInvalid) {
			t.Fatalf("%+v: %v", a, err)
		}
	}
	var p social.Place
	for _, body := range []string{`{"id":"node/1","name":"Y","lat":0}`, `{"id":"node/1","name":"Y","lon":0}`, `{"id":"node/1","name":"Y","lon":null,"lat":0}`, `{"name":"Y","lon":0,"lat":0,"owner":"a"}`} {
		if json.Unmarshal([]byte(body), &p) == nil {
			t.Fatal("incomplete or unexpected place accepted")
		}
	}
	if err := json.Unmarshal([]byte(`{"id":"node/1","name":"Y","lat":0,"lon":0}`), &p); err != nil {
		t.Fatal(err)
	}
	if _, err := g.Apply("a", "", social.Action{Type: "shareGym", Place: &p}, now); err != nil {
		t.Fatal(err)
	}
	p.Name = "caller mutation"
	if g.View("a", now).Presence.Place.Name != "Y" {
		t.Fatal("retained caller's place")
	}
	if g.View("a", now.Add(2*time.Hour)).Presence != nil {
		t.Fatal("gym expiry")
	}
	if _, err := g.Apply("a", "", social.Action{Type: "shareLive", Lat: &lat, Lon: &lon}, now); err != nil {
		t.Fatal(err)
	}
	if g.View("a", now.Add(time.Hour)).Presence != nil {
		t.Fatal("live expiry")
	}
}

func TestFriendCapAndCodeRotation(t *testing.T) {
	g := social.NewGraph()
	now := time.Now().UTC()
	first, err := g.Apply("a", "", social.Action{Type: "createCode"}, now)
	if err != nil {
		t.Fatal(err)
	}
	second, err := g.Apply("a", "", social.Action{Type: "createCode"}, now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = g.Apply("b", "", social.Action{Type: "redeemCode", Code: first.PlainCode}, now); !errors.Is(err, social.ErrNotFound) {
		t.Fatal("rotated code still works")
	}
	for i := range 50 {
		id := fmt.Sprintf("%02d", i)
		g.Links[id] = social.Link{ID: id, Left: "a", Right: "b" + id}
	}
	if _, err = g.Apply("c", "", social.Action{Type: "redeemCode", Code: strings.ToLower(second.PlainCode)}, now); !errors.Is(err, social.ErrCapacity) {
		t.Fatalf("over capacity %v", err)
	}
	if g.Codes["a"].Digest == "" {
		t.Fatal("failed attempt consumed a valid code")
	}
}

func TestAcceptedMeetingWithdrawal(t *testing.T) {
	now := time.Now().UTC()
	for _, tc := range []struct {
		owner, command, want string
		early                bool
		err                  error
	}{
		{"a", "cancelInvite", "cancelled", true, nil},
		{"b", "declineInvite", "declined", true, nil},
		{"a", "declineInvite", "accepted", true, social.ErrNotFound},
		{"b", "cancelInvite", "accepted", true, social.ErrNotFound},
		{"b", "declineInvite", "accepted", false, social.ErrNotFound},
	} {
		t.Run(tc.owner+" "+tc.command+fmt.Sprint(tc.early), func(t *testing.T) {
			g := social.NewGraph()
			g.Links["pair"] = social.Link{ID: "pair", Left: "a", Right: "b"}
			g.Meetings["meeting"] = social.Meeting{ID: "meeting", FriendID: "pair", Sender: "a", StartsAt: now, Status: "accepted"}
			at := now
			if tc.early {
				at = at.Add(-time.Minute)
			}
			_, err := g.Apply(tc.owner, "", social.Action{Type: tc.command, InvitationID: "meeting"}, at)
			if !errors.Is(err, tc.err) || g.Meetings["meeting"].Status != tc.want {
				t.Fatalf("status=%s err=%v", g.Meetings["meeting"].Status, err)
			}
			if tc.early {
				for _, owner := range []string{"a", "b"} {
					if g.View(owner, at).Invitations[0].Status != tc.want {
						t.Fatal("different meeting status for participant", owner)
					}
				}
			}
		})
	}
}
