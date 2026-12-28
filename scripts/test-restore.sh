#!/usr/bin/env bash
# Proves a backup can be restored: loads it into an empty database and counts
# the documents. scripts/test-restore.sh <file>
set -euo pipefail

file="${1:?Usage: scripts/test-restore.sh <backup file>}"
: "${RESTORE_MONGO_URL:?Set RESTORE_MONGO_URL to an empty throwaway database}"
db="${MONGO_DB_NAME:-tripunite}"

count() {
	mongosh "$RESTORE_MONGO_URL" --quiet --eval "
		const d = db.getSiblingDB('$db');
		print(d.getCollectionNames().reduce((n, c) => n + d[c].countDocuments(), 0))"
}

[ "$(count)" = "0" ] || { echo "Refusing: the target database is not empty" >&2; exit 1; }
bash "$(dirname "$0")/restore.sh" "$file"
restored="$(count)"
[ "$restored" -gt 0 ] || { echo "FAILED: the backup restored no documents" >&2; exit 1; }
echo "OK: $restored documents restored"
