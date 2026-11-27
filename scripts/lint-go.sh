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

# Keep developer binaries outside the application modules. A Go toolchain or
# host architecture change gets its own executable, including in cached CI jobs.
staticcheck_version=v0.7.0
tool_dir="$(pwd)/.local/tools/staticcheck/$staticcheck_version/$(go env GOVERSION)-$(go env GOHOSTOS)-$(go env GOHOSTARCH)"
if [ ! -x "$tool_dir/staticcheck" ]; then
    mkdir -p "$tool_dir"
    GOBIN="$tool_dir" go install "honnef.co/go/tools/cmd/staticcheck@$staticcheck_version"
fi
exec "$tool_dir/staticcheck" "$@"
