package httpapi

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"rhythm/internal/importjobs"
	"rhythm/internal/workoutimport"
)

const importJobsPath = "/api/import/jobs"

type ImportJobs interface {
	EnqueueImport(context.Context, string, importjobs.Input) (importjobs.Job, error)
	ImportJob(context.Context, string, string) (importjobs.Job, error)
	RecentImports(context.Context, string) ([]importjobs.Job, error)
}

func (s *Server) enqueueImport(w http.ResponseWriter, r *http.Request, principal string, input importInput) {
	if (input.Format != string(workoutimport.CSV) && input.Format != string(workoutimport.TCX)) || len(input.Content) == 0 || len(input.Content) > workoutimport.MaxBytes {
		s.fail(w, http.StatusBadRequest, "import_invalid", "Передайте непустой файл CSV или TCX до 1 МиБ.")
		return
	}
	job, err := s.imports.EnqueueImport(r.Context(), principal, importjobs.Input{
		Revision: *input.Revision, RequestID: input.RequestID, Format: input.Format,
		Content: input.Content, CompletePlanned: input.CompletePlanned,
	})
	if err != nil {
		s.failure(w, r, err)
		return
	}
	s.logger.Info("workout import accepted", "job_id", job.ID, "event_id", job.EventID, "status", job.Status)
	w.Header().Set("Location", importJobsPath+"/"+job.ID)
	s.json(w, http.StatusAccepted, job)
}

func (s *Server) readImportJobs(w http.ResponseWriter, r *http.Request) {
	owner, ok := s.authenticated(w, r)
	if !ok {
		return
	}
	if s.imports == nil {
		s.fail(w, http.StatusNotFound, "not_found", "Очередь импорта доступна в режиме PostgreSQL.")
		return
	}
	if r.URL.Path == importJobsPath {
		jobs, err := s.imports.RecentImports(r.Context(), owner)
		if err != nil {
			s.failure(w, r, err)
			return
		}
		if jobs == nil {
			jobs = []importjobs.Job{}
		}
		s.json(w, http.StatusOK, struct {
			Jobs []importjobs.Job `json:"jobs"`
		}{jobs})
		return
	}
	id := strings.TrimPrefix(r.URL.Path, importJobsPath+"/")
	job, err := s.imports.ImportJob(r.Context(), owner, id)
	if errors.Is(err, importjobs.ErrNotFound) {
		s.fail(w, http.StatusNotFound, "not_found", "Задание импорта не найдено.")
		return
	}
	if err != nil {
		s.failure(w, r, err)
		return
	}
	s.json(w, http.StatusOK, job)
}
