#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .build/previews
sources=()
for file in Sources/Manta/*.swift Sources/Manta/*/*.swift; do
  [[ "$file" == */MantaApp.swift ]] || sources+=("$file")
done
swiftc -D MANTA_PREVIEW -j 4 -parse-as-library -swift-version 5 -target "$(uname -m)-apple-macosx15.0" \
  "${sources[@]}" scripts/Preview.swift scripts/WorkdayPreview.swift scripts/ProfilePreview.swift -o .build/previews/preview
.build/previews/preview "$@"
