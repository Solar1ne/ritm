#!/bin/sh
# Keep versioned developer binaries out of the application modules.
set -eu
module=$1
version=$2
shift 2
name=${module##*/}
tool_dir="$(pwd)/.local/tools/$name/$version/$(go env GOVERSION)-$(go env GOHOSTOS)-$(go env GOHOSTARCH)"
if [ ! -x "$tool_dir/$name" ]; then
    mkdir -p "$tool_dir"
    GOBIN="$tool_dir" go install "$module@$version"
fi
exec "$tool_dir/$name" "$@"
