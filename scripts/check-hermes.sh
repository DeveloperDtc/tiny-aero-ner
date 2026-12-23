#!/usr/bin/env bash
set -euo pipefail

HERMESC="${HERMESC:-/Users/datacom/Desktop/datacom/LBA/Code/App/node_modules/hermes-compiler/hermesc/osx-bin/hermesc}"

if [[ ! -x "$HERMESC" ]]; then
  echo "ERROR: hermesc not found at $HERMESC"
  exit 1
fi

mkdir -p artifacts

# Bundle src/index.ts to a single ES2020 JS file via tsc or esbuild if available
if command -v npx >/dev/null 2>&1 && [[ -d node_modules/typescript ]]; then
  echo "Transpiling src/ -> artifacts/hermes-check/ ..."
  rm -rf artifacts/hermes-check
  npx tsc --outDir artifacts/hermes-check --rootDir src \
    --target ES2020 --module CommonJS --moduleResolution Node \
    --rewriteRelativeImportExtensions true --skipLibCheck true \
    --strict true --esModuleInterop true \
    src/index.ts src/hybrid.ts src/core.ts src/types.ts src/normalize.ts src/tokenize.ts src/lexicon.ts \
    src/segment.ts src/validate.ts src/parse.ts src/adapters/lba.ts \
    src/parsers/gds.ts src/parsers/table.ts \
    src/detect/dob.ts src/detect/document.ts src/detect/title.ts src/detect/name.ts \
    src/crf/hash.ts src/crf/features.ts src/crf/viterbi.ts src/crf/weights.generated.ts \
    src/neural/types.ts src/neural/char-factors.ts src/neural/ops.ts src/neural/model.ts src/neural/parse-fields.ts src/neural/decode.ts src/neural/weights.generated.ts
  # Compile every emitted JS file individually with hermesc to prove Hermes syntax/regex compatibility
  COUNT=0
  for f in $(find artifacts/hermes-check -name '*.js' | sort); do
    "$HERMESC" -emit-binary -O -out "/tmp/$(basename "$f").hbc" "$f" 2>&1
    rm -f "/tmp/$(basename "$f").hbc"
    COUNT=$((COUNT + 1))
  done
  echo "OK: hermesc compiled $COUNT JS modules with 0 errors."
else
  echo "Skipping tsc emit (install typescript devDependency first)."
  exit 1
fi
