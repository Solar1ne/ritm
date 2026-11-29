package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"rhythm/internal/importjobs"
)

type importQueueStub struct {
	owner string
	input importjobs.Input
	job   importjobs.Job
}

func (q *importQueueStub) EnqueueImport(_ context.Context, principal string, input importjobs.Input) (importjobs.Job, error) {
	q.owner, q.input = principal, input
	return q.job, nil
}

func (q *importQueueStub) ImportJob(_ context.Context, principal, id string) (importjobs.Job, error) {
	if principal != q.owner || id != q.job.ID {
		return importjobs.Job{}, importjobs.ErrNotFound
	}
	return q.job, nil
}

func (q *importQueueStub) RecentImports(_ context.Context, principal string) ([]importjobs.Job, error) {
	if q.owner != principal {
		return nil, nil
	}
	return []importjobs.Job{q.job}, nil
}

func TestQueuedImportReceiptsAreScopedAndNeverContainUploads(t *testing.T) {
	q := &importQueueStub{job: importjobs.Job{ID: "aabbcc", EventID: "cceeff", Status: "pending"}}
	s, _ := setup(t, "", func(c *Config) { c.ImportJobs = q })
	cookie := guest(t, s)
	st := saveProfile(t, s, cookie, 0)
	if st.ImportMode != "queued" {
		t.Fatalf("importMode=%q", st.ImportMode)
	}
	// The actual parse belongs to the worker. Even malformed text gets a
	// durable receipt; normal clients can use the existing preview first.
	content := "PRIVATE UPLOAD"
	body := map[string]any{"revision": st.Revision, "format": "csv", "content": content, "requestId": "private-retry-key"}
	response := request(t, s, http.MethodPost, "/api/import", body, cookie)
	if response.Code != http.StatusAccepted || response.Header().Get("Location") != importJobsPath+"/aabbcc" {
		t.Fatalf("accept status %d, location %q", response.Code, response.Header().Get("Location"))
	}
	if q.input.RequestID != "private-retry-key" || q.input.Content != content || q.input.Revision != st.Revision || q.owner == "" {
		t.Fatal("enqueue lost request data")
	}
	if strings.Contains(response.Body.String(), "PRIVATE") || strings.Contains(response.Body.String(), "private-retry-key") {
		t.Fatal("receipt leaked upload or retry key")
	}
	status := request(t, s, "GET", response.Header().Get("Location"), nil, cookie)
	var receipt importjobs.Job
	if status.Code != http.StatusOK || json.Unmarshal(status.Body.Bytes(), &receipt) != nil || receipt != q.job {
		t.Fatalf("unexpected receipt %s", status.Body.String())
	}
	other := guest(t, s)
	if r := request(t, s, "GET", importJobsPath+"/aabbcc", nil, other); r.Code != http.StatusNotFound {
		t.Fatalf("foreign owner got %d", r.Code)
	}
	for _, tc := range []struct {
		cookie *http.Cookie
		want   int
	}{{cookie, 1}, {other, 0}} {
		r := request(t, s, "GET", importJobsPath, nil, tc.cookie)
		var recent struct{ Jobs []importjobs.Job }
		if r.Code != http.StatusOK || json.Unmarshal(r.Body.Bytes(), &recent) != nil || len(recent.Jobs) != tc.want {
			t.Fatalf("wrong recent imports %s", r.Body.String())
		}
	}
	if r := request(t, s, "GET", importJobsPath+"/aabbcc", nil, nil); r.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status %d", r.Code)
	}
	current := requireState(t, request(t, s, "GET", "/api/state", nil, cookie), 200)
	if current.Revision != st.Revision || len(current.Workouts) != 0 {
		t.Fatal("enqueue changed diary")
	}
}

func TestQueuedImportRejectsUnsupportedOrOversizeUploadsBeforeEnqueue(t *testing.T) {
	q := &importQueueStub{}
	s, _ := setup(t, "", func(c *Config) { c.ImportJobs = q })
	cookie := guest(t, s)
	for _, tc := range []struct{ format, content string }{
		{"csv", ""}, {"fit", "abc"}, {"csv", strings.Repeat("x", (1<<20)+1)},
	} {
		r := request(t, s, "POST", "/api/import", map[string]any{"revision": 0, "format": tc.format, "content": tc.content}, cookie)
		if r.Code != http.StatusBadRequest || q.owner != "" {
			t.Fatalf("validation %d, enqueue called=%v", r.Code, q.owner != "")
		}
	}
}
