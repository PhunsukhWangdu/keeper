#!/bin/sh
# Optional post-commit / CI example. Capture evidence only. No model and no merge policy.
if [ -z "$KEEPER_CLI" ]; then
  printf '%s\n' 'Set KEEPER_CLI to the absolute path of dist/cli.js' >&2
  exit 2
fi
if [ "$#" -eq 0 ]; then set -- HEAD^ HEAD; fi
node "$KEEPER_CLI" review --repo "$PWD" --base "$1" --head "$2" --mode daily --format json
