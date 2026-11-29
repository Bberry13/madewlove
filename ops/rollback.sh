#!/usr/bin/env bash
# Возврат к версии сайта, которая работала до последней публикации (ops/deploy.sh).
#   bash /root/madewlove-rollback.sh
set -Eeuo pipefail

root=${MADEWLOVE_ROOT:-/root}
project=$root/madewlove
pm2_name=madewlove
live_port=3000
stamp=$(date +%Y%m%d-%H%M%S)

test -f "$root/madewlove-last-backup.env" || { echo 'Нет сведений о прежней версии: возвращаться некуда.'; exit 1; }
# shellcheck disable=SC1091
. "$root/madewlove-last-backup.env"
test -d "$client_backup" && test -d "$server_backup" || { echo 'Папки прежней версии не найдены.'; exit 1; }

mv "$project/client/dist" "$project/client/dist-rolled-back-$stamp"
mv "$client_backup" "$project/client/dist"
mv "$project/server/dist" "$project/server/dist-rolled-back-$stamp"
mv "$server_backup" "$project/server/dist"
rm -f "$root/madewlove-last-backup.env"

PORT=$live_port CLIENT_DIST_PATH="$project/client/dist" pm2 restart "$pm2_name" --update-env
pm2 save >/dev/null
for _ in $(seq 1 30); do
  if curl --fail --silent --max-time 3 "http://127.0.0.1:$live_port/" -o /dev/null; then break; fi
  sleep 1
done
curl --fail --silent --show-error --max-time 3 "http://127.0.0.1:$live_port/" -o /dev/null
echo 'Прежняя версия сайта возвращена.'
