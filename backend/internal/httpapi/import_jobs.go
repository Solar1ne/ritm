package httpapi

import (
	"errors"
	"net/http"
	"strings"

	"rhythm/internal/importjobs"
	"rhythm/internal/workoutimport"
)

const importJobsPath = "/api/import/jobs"

type ImportJobs interface {
	workoutimport.JobEnqueuer
	workoutimport.JobReader
}

type importInput struct {
	RequestID       string  `json:"requestId,omitempty"`
	Revision        *uint64 `json:"revision"`
	Format          string  `json:"format"`
	Content         string  `json:"content"`
	CompletePlanned bool    `json:"completePlanned"`
}

func (s *Server) readImportInput(w http.ResponseWriter, r *http.Request) (string, importInput, bool) {
	owner, ok := s.authenticated(w, r)
	var in importInput
	if !ok || !s.decodeLimit(w, r, &in, 2*1024*1024) {
		return "", importInput{}, false
	}
	return owner, in, true
}

func (s *Server) previewImport(w http.ResponseWriter, r *http.Request) {
	owner, in, ok := s.readImportInput(w, r)
	if !ok {
		return
	}
	view, err := s.importQueries.Preview(r.Context(), owner, workoutimport.PreviewInput{
		Format: workoutimport.Format(in.Format), Content: in.Content, CompletePlanned: in.CompletePlanned,
	})
	if err != nil {
		s.importFailure(w, r, err)
		return
	}
	s.json(w, http.StatusOK, view)
}

func (s *Server) submitImport(w http.ResponseWriter, r *http.Request) {
	owner, in, ok := s.readImportInput(w, r)
	if !ok {
		return
	}
	if in.Revision == nil {
		s.fail(w, http.StatusBadRequest, "validation", "Нужно передать revision.")
		return
	}
	result, err := s.importCommands.Submit(r.Context(), owner, importjobs.Input{
		Revision: *in.Revision, RequestID: in.RequestID, Format: in.Format, Content: in.Content,
		CompletePlanned: in.CompletePlanned,
	})
	if err != nil {
		s.importFailure(w, r, err)
		return
	}
	if job := result.Receipt; job != nil {
		s.logger.Info("workout import accepted", "job_id", job.ID, "event_id", job.EventID, "status", job.Status)
		w.Header().Set("Location", importJobsPath+"/"+job.ID)
		s.json(w, http.StatusAccepted, job)
		return
	}
	s.json(w, http.StatusOK, s.state(result.Record, owner))
}

func (s *Server) readImportJobs(w http.ResponseWriter, r *http.Request) {
	owner, ok := s.authenticated(w, r)
	if !ok {
		return
	}
	if r.URL.Path == importJobsPath {
		jobs, err := s.importQueries.Recent(r.Context(), owner)
		if err != nil {
			s.importFailure(w, r, err)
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
	job, err := s.importQueries.Job(r.Context(), owner, id)
	if err != nil {
		s.importFailure(w, r, err)
		return
	}
	s.json(w, http.StatusOK, job)
}

func (s *Server) importFailure(w http.ResponseWriter, r *http.Request, err error) {
	var invalid *workoutimport.InvalidUploadError
	switch {
	case errors.Is(err, workoutimport.ErrInvalidEnvelope):
		s.fail(w, http.StatusBadRequest, "import_invalid", "Передайте непустой файл CSV или TCX до 1 МиБ.")
	case errors.As(err, &invalid):
		s.fail(w, http.StatusBadRequest, "import_invalid", invalid.Error())
	case errors.Is(err, workoutimport.ErrQueueUnavailable):
		s.fail(w, http.StatusNotFound, "not_found", "Очередь импорта доступна в режиме PostgreSQL.")
	case errors.Is(err, importjobs.ErrNotFound):
		s.fail(w, http.StatusNotFound, "not_found", "Задание импорта не найдено.")
	default:
		s.failure(w, r, err)
	}
}
