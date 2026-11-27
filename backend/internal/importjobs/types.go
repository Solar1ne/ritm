// Package importjobs defines the durable workout import command and its public receipt.
package importjobs

import "errors"

var (
	ErrNotFound   = errors.New("import job not found")
	ErrStaleOwner = errors.New("stale_owner")
)

type Input struct {
	Revision        uint64
	Format          string
	Content         string
	CompletePlanned bool
	RequestID       string
}

type Job struct {
	ID           string `json:"jobId"`
	EventID      string `json:"eventId"`
	Status       string `json:"status"`
	Attempt      int    `json:"attempt"`
	ProcessCount int    `json:"processCount"`
	Imported     int    `json:"imported"`
	Duplicates   int    `json:"duplicates"`
	ErrorCode    string `json:"errorCode,omitempty"`
	WorkerID     string `json:"workerId,omitempty"`
}

// Claim is worker-private. Neither the upload nor the ownership token belongs in the API or logs.
type Claim struct {
	Job
	Token           string
	Format          string
	Content         string
	CompletePlanned bool
}
