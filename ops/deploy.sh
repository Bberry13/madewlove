#!/usr/bin/env bash
# Публикация новой версии madewlove.ru одной командой.
#
#   bash /root/madewlove/ops/deploy.sh [ветка]        (по умолчанию ветка seo/recovery-nov2026)
#
# Как это устроено:
#   1. Новая версия скачивается и собирается ОТДЕЛЬНО, рядом с работающим сайтом.
#   2. Новая версия запускается на запасном порту и проверяется (все страницы, редиректы, приём заявок).
#   3. Только если всё прошло, работающий сайт подменяется новой версией (занимает несколько секунд).
#   4. После подмены проверка повторяется. Если что-то не так, прежняя версия возвращается автоматически.
# Работающий сайт до пункта 3 не затрагивается. База данных не меняется.
set -Eeuo pipefail

root=${MADEWLOVE_ROOT:-/root}          # менять только для проверки скрипта на тестовом стенде
project=$root/madewlove
repo=${MADEWLOVE_REPO:-https://github.com/Bberry13/madewlove.git}
branch=${1:-seo/recovery-nov2026}
pm2_name=madewlove
live_port=3000
preview_port=33092
stamp=$(date +%Y%m%d-%H%M%S)
candidate=$root/madewlove-candidate-$stamp
client_backup=$project/client/dist-before-$stamp
server_backup=$project/server/dist-before-$stamp
preview_pid=""
swapped=0

step() { printf '\n[%s] %s\n' "$1" "$2"; }

# Ждёт, пока адрес начнёт отвечать (до 30 секунд), без шума в выводе.
wait_for() {
  for _ in $(seq 1 30); do
    if curl --fail --silent --max-time 3 "$1" -o /dev/null; then return 0; fi
    sleep 1
  done
  echo "Адрес не отвечает: $1"
  return 1
}

exec 9>"$root/madewlove-deploy.lock"
flock -n 9 || { echo 'Другая публикация уже идёт. Подождите и запустите ещё раз.'; exit 1; }

stop_preview() {
  if [ -n "$preview_pid" ] && kill -0 "$preview_pid" 2>/dev/null; then
    kill "$preview_pid" 2>/dev/null || true
    wait "$preview_pid" 2>/dev/null || true
  fi
  preview_pid=""
}

rollback() {
  trap - ERR
  set +e
  stop_preview
  if [ "$swapped" = 1 ]; then
    echo
    echo 'ОШИБКА после подмены. Возвращаю прежнюю версию сайта.'
    if [ -d "$server_backup" ]; then
      [ -e "$project/server/dist" ] && mv "$project/server/dist" "$project/server/dist-failed-$stamp"
      mv "$server_backup" "$project/server/dist"
    fi
    if [ -d "$client_backup" ]; then
      [ -e "$project/client/dist" ] && mv "$project/client/dist" "$project/client/dist-failed-$stamp"
      mv "$client_backup" "$project/client/dist"
    fi
    PORT=$live_port CLIENT_DIST_PATH="$project/client/dist" pm2 restart "$pm2_name" --update-env
    pm2 save
    rm -f "$root/madewlove-last-backup.env"
    echo 'Прежняя версия возвращена. Покажите вывод этого скрипта тому, кто помогает с сайтом.'
  else
    echo
    echo 'ОШИБКА до подмены. Работающий сайт не изменён.'
    echo "Подробности: $candidate (журнал запасного запуска: $candidate/preview.log)"
  fi
  exit 1
}
trap rollback ERR
trap stop_preview EXIT

step 1/8 'Проверяю, что на сервере есть всё нужное'
for tool in node npm git pm2 curl flock cmp; do
  command -v "$tool" >/dev/null || { echo "Не найдена программа: $tool"; exit 1; }
done
test -d "$project/client/dist"
test -d "$project/server/dist"
pm2 describe "$pm2_name" >/dev/null
echo "Node $(node -v), npm $(npm -v)"

step 2/8 "Скачиваю ветку $branch"
rm -rf "$root"/madewlove-candidate-*   # остатки прежних неудачных запусков
git clone --quiet --depth 1 --branch "$branch" "$repo" "$candidate"
git -C "$candidate" log -1 --format='Версия: %h %s'
for env_file in .env .env.production .env.local .env.production.local; do
  if [ -f "$project/client/$env_file" ]; then cp "$project/client/$env_file" "$candidate/client/$env_file"; fi
done

step 3/8 'Собираю сайт (клиент)'
(
  trap - ERR
  cd "$candidate/client"
  if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
  npm run build
)
test -s "$candidate/client/dist/index.html"
test -s "$candidate/client/dist/price/birth/index.html"
test -s "$candidate/client/dist/sitemap.xml"

step 4/8 'Собираю сервер'
(
  trap - ERR
  cd "$candidate/server"
  if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
  npm run build
)
test -s "$candidate/server/dist/src/app.js"
# Работающий сервер использует папку node_modules, которая лежит рядом с ним. Если набор пакетов
# изменился, подмена без их обновления сломала бы сайт, поэтому в таком случае останавливаемся.
if ! cmp -s "$project/server/package-lock.json" "$candidate/server/package-lock.json"; then
  echo 'СТОП: список пакетов сервера изменился. Подмена без обновления пакетов небезопасна.'
  echo 'Работающий сайт не изменён. Покажите это сообщение тому, кто помогает с сайтом.'
  exit 1
fi

step 5/8 "Запускаю новую версию на порту $preview_port и проверяю"
(
  trap - ERR
  cd "$project/server"   # отсюда сервер читает настоящий файл .env (почта, база данных)
  PORT=$preview_port CLIENT_DIST_PATH="$candidate/client/dist" \
    nohup node "$candidate/server/dist/src/app.js" >"$candidate/preview.log" 2>&1 &
  echo $! >"$candidate/preview.pid"
)
preview_pid=$(cat "$candidate/preview.pid")
wait_for "http://127.0.0.1:$preview_port/"
node "$candidate/ops/check-site.mjs" "http://127.0.0.1:$preview_port"
stop_preview

step 6/8 'Сохраняю старую версию и подменяю на новую'
# Старые файлы с хэшами в именах оставляем: у тех, кто сейчас держит сайт открытым, они ещё нужны.
cp -an "$project/client/dist/assets/." "$candidate/client/dist/assets/" 2>/dev/null || true
swapped=1
printf 'client_backup=%s\nserver_backup=%s\n' "$client_backup" "$server_backup" >"$root/madewlove-last-backup.env"
cp "$candidate/ops/rollback.sh" "$root/madewlove-rollback.sh"
mv "$project/client/dist" "$client_backup"
mv "$candidate/client/dist" "$project/client/dist"
mv "$project/server/dist" "$server_backup"
mv "$candidate/server/dist" "$project/server/dist"
PORT=$live_port CLIENT_DIST_PATH="$project/client/dist" pm2 restart "$pm2_name" --update-env
wait_for "http://127.0.0.1:$live_port/"

step 7/8 'Проверяю работающий сайт'
node "$candidate/ops/check-site.mjs" "http://127.0.0.1:$live_port"
pm2 save >/dev/null
swapped=0
trap - ERR

step 8/8 'Привожу папку проекта в соответствие с опубликованной версией'
if git -C "$project" diff --quiet && git -C "$project" diff --cached --quiet; then
  git -C "$project" fetch --quiet origin "$branch" &&
    git -C "$project" checkout --quiet -B "$branch" FETCH_HEAD &&
    echo "Папка проекта переключена на $branch" ||
    echo 'Не удалось переключить папку проекта (на работу сайта это не влияет).'
else
  echo 'В папке проекта есть ручные правки, поэтому я её не трогал (на работу сайта это не влияет).'
fi
rm -rf "$candidate"

echo
echo 'ГОТОВО: новая версия сайта опубликована.'
echo "Резервные копии прежней версии: $client_backup и $server_backup"
echo 'Если нужно вернуться назад: bash /root/madewlove-rollback.sh'
echo
echo 'Проверка настроек почты для заявок (значения не показываю):'
for key in SMTP_USER SMTP_PASS SMTP_ADMIN TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID; do
  if grep -Eq "^[[:space:]]*$key[[:space:]]*=[[:space:]]*[^[:space:]]" "$project/server/.env" 2>/dev/null; then
    echo "  $key: задан"
  else
    echo "  $key: НЕ задан"
  fi
done
if grep -Rqs -E 'location[[:space:]]+=?[[:space:]]*/(ckb|vipiski)' /etc/nginx/sites-enabled /etc/nginx/conf.d 2>/dev/null; then
  echo
  echo 'ВНИМАНИЕ: в настройках nginx есть собственные редиректы для /ckb или /vipiski.'
  echo 'Они перехватывают запрос раньше сайта и ведут на главную. Их нужно убрать (см. SEO_DEPLOY.md).'
fi
