#!/bin/bash
set -euo pipefail
# One request on stdin. The image is selected by the operator at build time.
exec docker run --rm -i --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=32m \
  --memory=256m --cpus=1 --pids-limit=16 --cap-drop=ALL --security-opt=no-new-privileges \
  --ulimit cpu=20:20 --ulimit fsize=8388608:8388608 emergens-solvers
