// Проверка работающей (или новой, ещё не опубликованной) версии сайта.
// Использование: node ops/check-site.mjs http://127.0.0.1:3000
// Ничего не меняет на сайте и не отправляет настоящих заявок.
import { readFile } from 'node:fs/promises';

const base = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const pages = JSON.parse(
  await readFile(new URL('../client/src/shared/seo/pages.json', import.meta.url), 'utf8'),
);
const escape = value =>
  value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

const get = (url, options = {}) => fetch(base + url, { redirect: 'manual', ...options });

// 1. Все страницы из списка: 200, свой title и canonical, видимый роботу заголовок.
for (const [url, page] of Object.entries(pages)) {
  const response = await get(url);
  check(response.status === 200, `${url}: код ${response.status}, ожидался 200`);
  const html = await response.text();
  check(html.includes('rel="canonical" href="https://madewlove.ru' + url + '"'), `${url}: нет своего canonical`);
  check(html.includes('<title>' + escape(page.title) + '</title>'), `${url}: title не совпадает с pages.json`);
  check(/<h1>[^<]+<\/h1>/.test(html), `${url}: в HTML нет заголовка h1 для роботов`);
  check((html.match(/id="root"/g) || []).length === 1, `${url}: должен быть ровно один id="root"`);
}

// 2. Страница родов: текст есть, цен нет.
{
  const html = await (await get('/price/birth')).text();
  check(html.includes('Фотограф на роды в Москве'), '/price/birth: нет заголовка «Фотограф на роды в Москве»');
  check(html.includes('ГКБ № 67'), '/price/birth: нет списка роддомов');
  check(!/₽|руб\./.test(html), '/price/birth: в тексте страницы родов не должно быть цен');
}

// 3. Старые адреса ведут на подходящие страницы кодом 301.
const redirects = {
  '/ckb': '/price/extracts/ckb',
  '/roddomckbprice': '/price/extracts/ckb',
  '/roddomlapinoprice': '/price/extracts/lapino',
  '/vipiski': '/price/extracts',
  '/birthprice': '/price/birth',
  '/pregantprice': '/price/pregnancy',
  '/price/baptism': '/price/christening',
  '/portfolio/baptism': '/portfolio/christening',
};
for (const [from, to] of Object.entries(redirects)) {
  const response = await get(from);
  check(response.status === 301, `${from}: код ${response.status}, ожидался 301`);
  check(response.headers.get('location') === to, `${from}: ведёт на ${response.headers.get('location')}, ожидалось ${to}`);
}
{
  const response = await get('/ckb?utm_source=flyer');
  check(response.headers.get('location') === '/price/extracts/ckb?utm_source=flyer', '/ckb: параметры метки должны сохраняться');
}

// 4. Несуществующая страница — 404, иконка, sitemap, robots.
check((await get('/seo-check-missing-page')).status === 404, 'несуществующая страница должна отдавать 404');
{
  const icon = await get('/favicon.png');
  check(icon.status === 200 && (icon.headers.get('content-type') || '').startsWith('image/png'), '/favicon.png недоступен');
  const sitemap = await get('/sitemap.xml');
  const text = await sitemap.text();
  check(sitemap.status === 200, '/sitemap.xml недоступен');
  check((text.match(/<loc>/g) || []).length === Object.keys(pages).length, 'в sitemap.xml не все страницы');
  check(!text.includes('baptism'), 'в sitemap.xml остались адреса baptism');
  const robots = await get('/robots.txt');
  const robotsText = await robots.text();
  check(robots.status === 200, '/robots.txt недоступен');
  check(!/^Disallow:\s*\/\s*$/m.test(robotsText), 'robots.txt закрывает весь сайт от индексации');
  check(/Sitemap:\s*https:\/\/madewlove\.ru\/sitemap\.xml/i.test(robotsText), 'в robots.txt нет адреса sitemap');
}

// 5. Приём заявок живой: пустая заявка отклоняется с понятным кодом 400 (ничего не отправляется).
{
  const response = await get('/api/recording', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  check(response.status === 400, `/api/recording с пустой заявкой: код ${response.status}, ожидался 400`);
}

if (failures.length) {
  console.error('ПРОВЕРКА НЕ ПРОЙДЕНА:');
  for (const message of failures) console.error(' - ' + message);
  process.exit(1);
}
console.log('CHECK_OK: ' + Object.keys(pages).length + ' страниц, редиректы, 404, sitemap, robots, приём заявок');
