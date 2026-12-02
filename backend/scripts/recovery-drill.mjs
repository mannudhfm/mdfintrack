import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const run = randomBytes(6).toString("hex");
const script = String.raw`
set -eu
[ "$POSTGRES_DB" = mdfintrack_test ] && [ "$POSTGRES_USER" = mdfintrack_test ]
guard="$(psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d mdfintrack_test \
  -c "SELECT current_database() || ':' || current_user || ':' || current_setting('server_version_num')")"
case "$guard" in
  mdfintrack_test:mdfintrack_test:17????) ;;
  *) echo "Unexpected recovery drill database" >&2; exit 1 ;;
esac
source="mdft_drill_src_$1"
target="mdft_drill_dst_$1"
work="$(mktemp -d)"
source_created=no
target_created=no
cleanup() {
  if [ "$target_created" = yes ]; then dropdb -U "$POSTGRES_USER" "$target"; fi
  if [ "$source_created" = yes ]; then dropdb -U "$POSTGRES_USER" "$source"; fi
  rm -f "$work/schema.dump" "$work/recovery.dump"
  rmdir "$work"
}
trap cleanup EXIT
createdb -U "$POSTGRES_USER" --template=template0 "$source"
source_created=yes
createdb -U "$POSTGRES_USER" --template=template0 "$target"
target_created=yes
for scratch in "$source" "$target"; do
  psql -Xq -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$scratch" -c 'DROP SCHEMA public'
done
pg_dump -U "$POSTGRES_USER" -Fc --schema=public --schema-only \
  --no-owner --no-privileges --file="$work/schema.dump" mdfintrack_test
pg_restore -U "$POSTGRES_USER" --single-transaction --no-owner --no-privileges \
  -d "$source" "$work/schema.dump"
psql -Xq -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$source" <<'SQL'
BEGIN;
INSERT INTO workspace (id,name,revision)
VALUES ('00000000-0000-4000-8000-000000000001','Recovery fixture',7);
INSERT INTO account (workspace_id,id,name,kind,opening_balance,opening_date)
VALUES ('00000000-0000-4000-8000-000000000001','drill','Recovery account','bank',50000,'2026-11-01');
INSERT INTO category (workspace_id,id,name,kind)
VALUES ('00000000-0000-4000-8000-000000000001','drill-food','Recovery category','expense');
INSERT INTO ledger_transaction
  (workspace_id,id,kind,amount_in_paise,posting_date,account_id,category_id,classification,merchant,payment_method)
VALUES ('00000000-0000-4000-8000-000000000001','first','expense',12345,'2026-11-30','drill','drill-food','essential','Fixture Grocery','UPI'),
       ('00000000-0000-4000-8000-000000000001','second','expense',6789,'2026-12-01','drill','drill-food','essential','Fixture Market','UPI');
COMMIT;
SQL
fingerprint() {
  psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1" -c \
    "SELECT w.revision || ':' || a.opening_balance || ':' || COUNT(*) || ':' || SUM(t.amount_in_paise) || ':' ||
      MIN(t.posting_date) || ':' || MAX(t.posting_date)
     FROM workspace w JOIN account a ON a.workspace_id=w.id
     JOIN ledger_transaction t ON t.workspace_id=w.id AND t.account_id=a.id
     GROUP BY w.revision,a.opening_balance"
}
before="$(fingerprint "$source")"
started="$(date +%s%3N)"
pg_dump -U "$POSTGRES_USER" -Fc --schema=public --no-owner --no-privileges \
  --file="$work/recovery.dump" "$source"
dump_ms=$(($(date +%s%3N)-started))
started="$(date +%s%3N)"
pg_restore -U "$POSTGRES_USER" --single-transaction --no-owner --no-privileges \
  -d "$target" "$work/recovery.dump"
restore_ms=$(($(date +%s%3N)-started))
after="$(fingerprint "$target")"
[ "$before" = "7:50000:2:19134:2026-11-30:2026-12-01" ]
[ "$before" = "$after" ]
if psql -Xq -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$target" \
  -c "UPDATE ledger_transaction SET amount_in_paise=0 WHERE id='first'" >/dev/null 2>&1; then
  echo "Restored financial constraint was missing" >&2
  exit 1
fi
[ "$(fingerprint "$target")" = "$after" ]
printf 'PostgreSQL recovery drill verified %s\n' "$after"
printf 'Archive bytes %s. Dump ms %s. Restore ms %s.\n' "$(wc -c < "$work/recovery.dump")" "$dump_ms" "$restore_ms"
`;

const result = spawnSync(
  "docker",
  ["compose", "exec", "-T", "postgres-test", "sh", "-s", "--", run],
  {
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    input: script,
    encoding: "utf8",
  },
);
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
