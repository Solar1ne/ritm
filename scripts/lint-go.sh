#!/bin/sh
# Check the Go workspace with the same toolchain locally and in CI.
set -eu
cd "$(dirname "$0")/.."

unformatted=$(gofmt -l backend database frontend)
if [ -n "$unformatted" ]; then
    printf 'Run gofmt -w on the following files:\n%s\n' "$unformatted" >&2
    exit 1
fi

set -- ./backend/... ./database/... ./frontend/...
go vet "$@"

exec sh scripts/run-go-linter.sh honnef.co/go/tools/cmd/staticcheck v0.7.0 "$@"
