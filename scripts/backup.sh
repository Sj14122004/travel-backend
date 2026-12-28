#!/usr/bin/env bash
# Makes one encrypted backup, and uploads it if BACKUP_S3_BUCKET is set.
# Only reads from the database. Needs MONGO_URL and BACKUP_PASSPHRASE.
set -euo pipefail

: "${MONGO_URL:?Set MONGO_URL}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}"
export BACKUP_PASSPHRASE
db="${MONGO_DB_NAME:-tripunite}"
dir="${BACKUP_DIR:-backups}"
file="$dir/$db-$(date -u +%Y%m%dT%H%M%SZ).archive.gz.enc"

umask 077
mkdir -p "$dir"
config="$(mktemp)"
trap 'rm -f "$config" "$file.part"' EXIT
# A config file keeps the password out of the process list.
printf 'uri: "%s"\n' "$MONGO_URL" >"$config"

mongodump --config="$config" --db="$db" --archive --gzip --quiet |
	openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE >"$file.part"
mv "$file.part" "$file"
(cd "$dir" && sha256sum "$(basename "$file")" >"$(basename "$file").sha256")

if [ -n "${BACKUP_S3_BUCKET:-}" ]; then
	for item in "$file" "$file.sha256"; do
		aws s3 cp "$item" "s3://$BACKUP_S3_BUCKET/$(basename "$item")" --only-show-errors \
			${BACKUP_S3_ENDPOINT:+--endpoint-url "$BACKUP_S3_ENDPOINT"}
	done
fi
echo "$file"
