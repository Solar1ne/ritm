package main

import (
	"crypto/rand"
	"errors"
	"flag"
	"io"
	"strings"
	"time"

	"rhythm/config"
)

type options struct {
	role, workerID     string
	once, crash, wait  bool
	delay, lease, poll time.Duration
}

func parseOptions(args []string, output io.Writer, defaults config.WorkerConfig) (options, error) {
	var o options
	fs := flag.NewFlagSet("workout-worker", flag.ContinueOnError)
	fs.SetOutput(output)
	fs.StringVar(&o.role, "role", defaults.Role, "run relay, worker, or both")
	fs.StringVar(&o.workerID, "worker-id", "", "identifier shown in job history (default: generated per process)")
	fs.DurationVar(&o.poll, "poll", defaults.Poll, "interval while the queue is empty")
	fs.DurationVar(&o.lease, "lease", defaults.Lease, "duration of each processing claim")
	fs.BoolVar(&o.once, "once", false, "perform one iteration and exit (also exits on an empty queue)")
	fs.BoolVar(&o.crash, "crash-after-claim", false, "exit with status 75 after a committed claim; requires --once")
	fs.BoolVar(&o.wait, "wait-after-claim", false, "wait for SIGUSR1 after claiming; requires --once")
	fs.DurationVar(&o.delay, "delay-after-claim", 0, "pause after claim before processing; requires --once")
	if err := fs.Parse(args); err != nil {
		return o, err
	}
	switch {
	case fs.NArg() > 0:
		return o, errors.New("unexpected positional arguments")
	case o.role != "both" && o.role != "relay" && o.role != "worker":
		return o, errors.New("--role must be relay, worker or both")
	case o.lease < time.Millisecond || o.lease > 24*time.Hour:
		return o, errors.New("--lease must be between 1ms and 24h")
	case o.poll < time.Millisecond || o.poll > time.Minute:
		return o, errors.New("--poll must be between 1ms and 1m")
	case o.delay < 0:
		return o, errors.New("--delay-after-claim cannot be negative")
	case (o.crash && (o.delay > 0 || o.wait)) || (o.wait && o.delay > 0):
		return o, errors.New("use one failure mode at a time")
	case (o.crash || o.wait || o.delay > 0) && (!o.once || o.role == "relay"):
		return o, errors.New("failure simulation requires --once and a role that processes jobs")
	}
	if o.workerID == "" {
		o.workerID = "worker-" + rand.Text()
	}
	if len(o.workerID) > 64 || strings.IndexFunc(o.workerID, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-')
	}) >= 0 {
		return o, errors.New("--worker-id must be 1-64 letters, digits, hyphens or underscores")
	}
	return o, nil
}
