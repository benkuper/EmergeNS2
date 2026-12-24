#!/bin/bash
set -euo pipefail
if [[ ${1:-} != --no-build ]]; then
  docker build -t emergens-solvers services/solvers
fi
docker run --rm --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=32m \
 --memory=256m --cpus=1 --pids-limit=16 --cap-drop=ALL --security-opt=no-new-privileges \
 -v "$PWD/fixtures:/fixtures:ro" -v "$PWD/services/solvers:/tests:ro" \
 --entrypoint python3 emergens-solvers -B /tests/test_provider.py
bash scripts/solver.sh < fixtures/polynomial-request.json | python3 -c 'import json,sys; assert json.load(sys.stdin)["roots"][0]["point"] == 1.5'
bash scripts/solver.sh < fixtures/discover-request.json | python3 -c 'import json,sys; r=json.load(sys.stdin); assert r["completeUnderBounds"] and r["cores"][0]["witness"] == {"r1":3,"r2":2}'
