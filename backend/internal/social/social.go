// Package social governs mutual links, private location sharing and gym invitations.
package social

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/hex"
	"errors"
	"math"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

var (
	ErrInvalid  = errors.New("invalid social action")
	ErrNotFound = errors.New("social item not found")
	ErrConflict = errors.New("social action conflicts with current state")
	ErrCapacity = errors.New("social capacity reached")
	placeID     = regexp.MustCompile(`^(node|way|relation)/[1-9][0-9]{0,17}$`)
	codeFormat  = regexp.MustCompile(`^[A-Z2-7]{20}$`)
)

const maxFriends = 50
const maxInvites = 30

type Repository interface {
	SocialState(context.Context, string, time.Time) (State, error)
	SocialAction(context.Context, string, Action, time.Time) (State, error)
	PruneSocial(context.Context, time.Time) error
}

type Place struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	Lat  float64 `json:"lat"`
	Lon  float64 `json:"lon"`
}

type Presence struct {
	ShareID   string    `json:"shareId,omitempty"`
	Kind      string    `json:"kind"`
	Lat       float64   `json:"lat"`
	Lon       float64   `json:"lon"`
	Place     *Place    `json:"place,omitempty"`
	UpdatedAt time.Time `json:"updatedAt"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type Friend struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Presence *Presence `json:"presence,omitempty"`
}

type Invitation struct {
	ID       string    `json:"id"`
	FriendID string    `json:"friendId"`
	Incoming bool      `json:"incoming"`
	Place    Place     `json:"place"`
	StartsAt time.Time `json:"startsAt"`
	Status   string    `json:"status"`
}

type State struct {
	Friends       []Friend     `json:"friends"`
	Invitations   []Invitation `json:"invitations"`
	Presence      *Presence    `json:"presence,omitempty"`
	Code          string       `json:"code,omitempty"`
	CodeExpiresAt *time.Time   `json:"codeExpiresAt,omitempty"`
}

type Action struct {
	ShareID      string    `json:"shareId,omitempty"`
	Type         string    `json:"type"`
	Code         string    `json:"code,omitempty"`
	FriendID     string    `json:"friendId,omitempty"`
	InvitationID string    `json:"invitationId,omitempty"`
	Place        *Place    `json:"place,omitempty"`
	Lat          *float64  `json:"lat,omitempty"`
	Lon          *float64  `json:"lon,omitempty"`
	Minutes      int       `json:"minutes,omitempty"`
	StartsAt     time.Time `json:"startsAt,omitempty"`
}

// Graph is a transaction-local working set. PostgreSQL loads the actor's links,
// counterpart of a submitted code, and associated open invitations and shares.
type Graph struct {
	Codes    map[string]Code
	Links    map[string]Link
	Meetings map[string]Meeting
	Shares   map[string]Presence `json:"-"`
}

type Code struct {
	Digest, Name string
	ExpiresAt    time.Time
}
type Link struct{ ID, Left, Right, LeftName, RightName string }
type Meeting struct {
	ID, FriendID, Sender string
	Place                Place
	StartsAt             time.Time
	Status               string
}

func NewGraph() Graph {
	return Graph{Codes: map[string]Code{}, Links: map[string]Link{}, Meetings: map[string]Meeting{}, Shares: map[string]Presence{}}
}

func (l Link) Other(owner string) (string, string, bool) {
	switch owner {
	case l.Left:
		return l.Right, l.RightName, true
	case l.Right:
		return l.Left, l.LeftName, true
	default:
		return "", "", false
	}
}

func (g *Graph) visible(owner string, now time.Time) *Presence {
	p, ok := g.Shares[owner]
	if !ok || !p.ExpiresAt.After(now) {
		return nil
	}
	if p.Place != nil {
		place := *p.Place
		p.Place = &place
	}
	return &p
}

func (g *Graph) View(owner string, now time.Time) State {
	s := State{Friends: []Friend{}, Invitations: []Invitation{}, Presence: g.visible(owner, now)}
	for _, l := range g.Links {
		if other, name, ok := l.Other(owner); ok {
			presence := g.visible(other, now)
			if presence != nil {
				presence.ShareID = ""
			}
			s.Friends = append(s.Friends, Friend{ID: l.ID, Name: name, Presence: presence})
		}
	}
	for _, m := range g.Meetings {
		l, exists := g.Links[m.FriendID]
		if _, _, ok := l.Other(owner); exists && ok && m.StartsAt.After(now) {
			s.Invitations = append(s.Invitations, Invitation{ID: m.ID, FriendID: m.FriendID, Incoming: m.Sender != owner, Place: m.Place, StartsAt: m.StartsAt, Status: m.Status})
		}
	}
	sort.Slice(s.Friends, func(i, j int) bool {
		a, b := s.Friends[i], s.Friends[j]
		if a.Name == b.Name {
			return a.ID < b.ID
		}
		return a.Name < b.Name
	})
	sort.Slice(s.Invitations, func(i, j int) bool {
		a, b := s.Invitations[i], s.Invitations[j]
		if a.StartsAt.Equal(b.StartsAt) {
			return a.ID < b.ID
		}
		return a.StartsAt.Before(b.StartsAt)
	})
	return s
}

// Prune drops expired values even when there have been no further actions.
func (g *Graph) Prune(now time.Time) (graphChanged, sharesChanged bool) {
	for k, c := range g.Codes {
		if !c.ExpiresAt.After(now) {
			delete(g.Codes, k)
			graphChanged = true
		}
	}
	for k, m := range g.Meetings {
		if !m.StartsAt.After(now) {
			delete(g.Meetings, k)
			graphChanged = true
		}
	}
	for k, p := range g.Shares {
		if !p.ExpiresAt.After(now) {
			delete(g.Shares, k)
			sharesChanged = true
		}
	}
	return graphChanged, sharesChanged
}

func token(bytes int) (string, error) {
	b := make([]byte, bytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b), nil
}

func CodeDigest(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	if !codeFormat.MatchString(s) {
		return ""
	}
	digest := sha256.Sum256([]byte(s))
	return hex.EncodeToString(digest[:])
}

func nameOrDefault(name string) string {
	if name = strings.TrimSpace(name); name != "" {
		return name
	}
	return "Участник Ритма"
}

func coordinates(lat, lon float64) bool {
	return !math.IsNaN(lat) && !math.IsNaN(lon) && math.Abs(lat) <= 90 && math.Abs(lon) <= 180
}

func validatedPlace(p *Place) (Place, error) {
	if p == nil || !placeID.MatchString(p.ID) || !coordinates(p.Lat, p.Lon) {
		return Place{}, ErrInvalid
	}
	v := *p
	v.Name = strings.TrimSpace(v.Name)
	if v.Name == "" || utf8.RuneCountInString(v.Name) > 160 || strings.IndexFunc(v.Name, unicode.IsControl) >= 0 {
		return Place{}, ErrInvalid
	}
	return v, nil
}

// Change names only the entries touched by this command. Raw invitation codes
// belong solely in the immediate response; the repository persists their digest.
type Change struct{ CodeOwner, LinkID, MeetingID, ShareOwner, PlainCode string }

func (g *Graph) Apply(owner, name string, a Action, now time.Time) (Change, error) {
	now = now.UTC()
	switch a.Type {
	case "createCode":
		raw, err := token(12)
		if err != nil {
			return Change{}, err
		}
		g.Codes[owner] = Code{Digest: CodeDigest(raw), Name: nameOrDefault(name), ExpiresAt: now.Add(30 * time.Minute)}
		return Change{CodeOwner: owner, PlainCode: raw}, nil
	case "redeemCode":
		return g.redeem(owner, name, a.Code, now)
	case "removeFriend":
		l, exists := g.Links[a.FriendID]
		if _, _, ok := l.Other(owner); !exists || !ok {
			return Change{}, ErrNotFound
		}
		delete(g.Links, l.ID)
		for k, m := range g.Meetings {
			if m.FriendID == l.ID {
				delete(g.Meetings, k)
			}
		}
		return Change{LinkID: l.ID}, nil
	case "shareGym", "shareLive", "updateLive":
		p, err := g.presence(owner, a, now)
		if err != nil {
			return Change{}, err
		}
		g.Shares[owner] = p
		return Change{ShareOwner: owner}, nil
	case "stopSharing":
		delete(g.Shares, owner)
		return Change{ShareOwner: owner}, nil
	case "invite":
		return g.invite(owner, a, now)
	case "acceptInvite", "declineInvite", "cancelInvite":
		return g.respond(owner, a, now)
	default:
		return Change{}, ErrInvalid
	}
}

func (g *Graph) Result(owner string, now time.Time, c Change) State {
	s := g.View(owner, now)
	if c.PlainCode != "" {
		s.Code = c.PlainCode
		until := g.Codes[owner].ExpiresAt
		s.CodeExpiresAt = &until
	}
	return s
}

func (g *Graph) redeem(owner, name, raw string, now time.Time) (Change, error) {
	digest := CodeDigest(raw)
	if digest == "" {
		return Change{}, ErrNotFound
	}
	var peer string
	for k, code := range g.Codes {
		if code.Digest == digest && code.ExpiresAt.After(now) {
			peer = k
			break
		}
	}
	if peer == "" {
		return Change{}, ErrNotFound
	}
	if peer == owner {
		return Change{}, ErrConflict
	}
	ownCount, peerCount := 0, 0
	for _, l := range g.Links {
		if other, _, ok := l.Other(owner); ok {
			ownCount++
			if other == peer {
				return Change{}, ErrConflict
			}
		}
		if _, _, ok := l.Other(peer); ok {
			peerCount++
		}
	}
	if ownCount >= maxFriends || peerCount >= maxFriends {
		return Change{}, ErrCapacity
	}
	id, err := token(16)
	if err != nil {
		return Change{}, err
	}
	l := Link{ID: "f_" + id, Left: owner, LeftName: nameOrDefault(name), Right: peer, RightName: g.Codes[peer].Name}
	if l.Left > l.Right {
		l.Left, l.Right = l.Right, l.Left
		l.LeftName, l.RightName = l.RightName, l.LeftName
	}
	g.Links[l.ID] = l
	delete(g.Codes, peer)
	return Change{CodeOwner: peer, LinkID: l.ID}, nil
}

func (g *Graph) presence(owner string, a Action, now time.Time) (Presence, error) {
	limit := 60
	p := Presence{Kind: "live", UpdatedAt: now}
	if a.Type == "shareGym" {
		place, err := validatedPlace(a.Place)
		if err != nil {
			return Presence{}, err
		}
		p.Kind, p.Place, p.Lat, p.Lon = "gym", &place, place.Lat, place.Lon
		limit = 120
	} else {
		if a.Lat == nil || a.Lon == nil || !coordinates(*a.Lat, *a.Lon) {
			return Presence{}, ErrInvalid
		}
		p.Lat, p.Lon = math.Round(*a.Lat*1e4)/1e4, math.Round(*a.Lon*1e4)/1e4
	}
	if a.Type == "updateLive" {
		prev := g.visible(owner, now)
		if prev == nil || prev.Kind != "live" || a.ShareID == "" || a.ShareID != prev.ShareID {
			return Presence{}, ErrConflict
		}
		if a.Minutes != 0 {
			return Presence{}, ErrInvalid
		}
		p.ExpiresAt = prev.ExpiresAt
		p.ShareID = prev.ShareID
		return p, nil
	}
	mins := a.Minutes
	if mins == 0 {
		mins = limit
	}
	if mins < 1 || mins > limit {
		return Presence{}, ErrInvalid
	}
	p.ExpiresAt = now.Add(time.Duration(mins) * time.Minute)
	if p.Kind == "live" {
		id, err := token(16)
		if err != nil {
			return Presence{}, err
		}
		p.ShareID = id
	}
	return p, nil
}

func (g *Graph) invite(owner string, a Action, now time.Time) (Change, error) {
	link, exists := g.Links[a.FriendID]
	if _, _, ok := link.Other(owner); !exists || !ok {
		return Change{}, ErrNotFound
	}
	p, err := validatedPlace(a.Place)
	if err != nil {
		return Change{}, err
	}
	start := a.StartsAt.UTC().Truncate(time.Second)
	if !start.After(now) || start.After(now.Add(30*24*time.Hour)) {
		return Change{}, ErrInvalid
	}
	count := 0
	for _, m := range g.Meetings {
		if !m.StartsAt.After(now) {
			continue
		}
		if m.FriendID == link.ID && m.Place.ID == p.ID && m.StartsAt.Equal(start) && m.Sender == owner && (m.Status == "pending" || m.Status == "accepted") {
			return Change{}, nil
		}
		if m.Sender == owner {
			count++
		}
	}
	if count >= maxInvites {
		return Change{}, ErrCapacity
	}
	id, err := token(16)
	if err != nil {
		return Change{}, err
	}
	m := Meeting{ID: "i_" + id, FriendID: link.ID, Sender: owner, Place: p, StartsAt: start, Status: "pending"}
	g.Meetings[m.ID] = m
	return Change{MeetingID: m.ID}, nil
}

func (g *Graph) respond(owner string, a Action, now time.Time) (Change, error) {
	m, ok := g.Meetings[a.InvitationID]
	l, exists := g.Links[m.FriendID]
	if _, _, friend := l.Other(owner); !ok || !exists || !friend || !m.StartsAt.After(now) {
		return Change{}, ErrNotFound
	}
	next := map[string]string{"acceptInvite": "accepted", "declineInvite": "declined", "cancelInvite": "cancelled"}[a.Type]
	if (a.Type == "cancelInvite") != (m.Sender == owner) {
		return Change{}, ErrNotFound
	}
	if m.Status == next {
		return Change{}, nil
	}
	if m.Status != "pending" && m.Status != "accepted" {
		return Change{}, ErrConflict
	}
	m.Status = next
	g.Meetings[m.ID] = m
	return Change{MeetingID: m.ID}, nil
}
