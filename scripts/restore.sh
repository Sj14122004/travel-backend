#!/usr/bin/env bash
# Restores a backup: scripts/restore.sh <file>
# Needs RESTORE_MONGO_URL, deliberately not MONGO_URL, so the live database is
# never the target by accident. Existing documents are kept, not replaced.
set -euo pipefail

file="${1:?Usage: scripts/restore.sh <backup file>}"
: "${RESTORE_MONGO_URL:?Set RESTORE_MONGO_URL to the database to restore into}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}"
export BACKUP_PASSPHRASE

(cd "$(dirname "$file")" && sha256sum --check --quiet "$(basename "$file").sha256")

config="$(mktemp)"
trap 'rm -f "$config"' EXIT
printf 'uri: "%s"\n' "$RESTORE_MONGO_URL" >"$config"

openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$file" |
	mongorestore --config="$config" --archive --gzip --quiet --stopOnError
echo "Restored $file"
