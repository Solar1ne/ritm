package social

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Archive contains only established relationships and scheduled meetings.
// Location samples and entry codes do not survive a file-to-PostgreSQL cutover.
type Archive struct {
	Links    map[string]Link
	Meetings map[string]Meeting
}

var linkIDFormat = regexp.MustCompile(`^f_[A-Z2-7]{26}$`)
var inviteIDFormat = regexp.MustCompile(`^i_[A-Z2-7]{26}$`)

func (a *Archive) Validate(hasOwner func(string) bool) error {
	if a == nil {
		return nil
	}
	pairs := make(map[[2]string]bool, len(a.Links))
	counts := map[string]int{}
	for key, l := range a.Links {
		pair := [2]string{l.Left, l.Right}
		if key != l.ID || !linkIDFormat.MatchString(key) || l.Left >= l.Right || pairs[pair] || !hasOwner(l.Left) || !hasOwner(l.Right) {
			return ErrInvalid
		}
		for _, name := range []string{l.LeftName, l.RightName} {
			if strings.TrimSpace(name) == "" || utf8.RuneCountInString(name) > 160 || strings.IndexFunc(name, unicode.IsControl) >= 0 {
				return ErrInvalid
			}
		}
		pairs[pair] = true
		counts[l.Left]++
		counts[l.Right]++
		if counts[l.Left] > maxFriends || counts[l.Right] > maxFriends {
			return ErrCapacity
		}
	}
	for key, m := range a.Meetings {
		l, ok := a.Links[m.FriendID]
		if key != m.ID || !inviteIDFormat.MatchString(key) || !ok || (m.Sender != l.Left && m.Sender != l.Right) || m.StartsAt.IsZero() {
			return ErrInvalid
		}
		if _, err := validatedPlace(&m.Place); err != nil {
			return err
		}
		switch m.Status {
		case "accepted", "pending", "declined", "cancelled":
		default:
			return ErrInvalid
		}
	}
	return nil
}
