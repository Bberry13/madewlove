import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const client = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(client, 'dist');
const pages = JSON.parse(await readFile(path.join(client, 'src/shared/seo/pages.json'), 'utf8'));
// Короткие тексты страниц для роботов, которые не запускают JavaScript (часть поисковых и нейросетевых).
const snapshots = JSON.parse(await readFile(path.join(client, 'src/shared/seo/snapshots.json'), 'utf8'));
const template = await readFile(path.join(dist, 'index.html'), 'utf8');
const origin = 'https://madewlove.ru';
const escape = value => value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Generate page-specific HTML heads for both static hosting and Express.
export function renderHead(template, pathname, page) {
  const url = origin + pathname;
  return template
    .replace(/<title>[\s\S]*?<\/title>/, '<title>' + escape(page.title) + '</title>')
    .replace(/(<meta\s+name="description"\s+content=")[^"]*("\s*\/?>)/, (_,a,b) => a + escape(page.description) + b)
    .replace(/(<link\s+rel="canonical"\s+href=")[^"]*("\s*\/?>)/, (_,a,b) => a + url + b)
    .replace(/(<meta\s+property="og:title"\s+content=")[^"]*("\s*\/?>)/, (_,a,b) => a + escape(page.title) + b)
    .replace(/(<meta\s+property="og:description"\s+content=")[^"]*("\s*\/?>)/, (_,a,b) => a + escape(page.description) + b)
    .replace(/(<meta\s+property="og:url"\s+content=")[^"]*("\s*\/?>)/, (_,a,b) => a + url + b);
}

const navLinks = [
  ['/price/pregnancy', 'Фотосессия беременности'],
  ['/price/birth', 'Фотограф на роды'],
  ['/price/extracts', 'Выписка из роддома'],
  ['/price/newborn', 'Съёмка новорождённых (ньюборн)'],
  ['/price/christening', 'Крещение'],
  ['/price/family', 'Семейная фотосессия'],
  ['/price/one-year', 'Годовасие'],
  ['/price/photo-books', 'Фотокниги'],
  ['/portfolio', 'Портфолио'],
  ['/reviews', 'Отзывы'],
  ['/contacts', 'Контакты'],
];

// Текст внутри #root. Когда запускается React, он заменяет это содержимое страницей сайта,
// так что посетитель видит обычный дизайн, а робот без JavaScript получает заголовок и текст.
// Стили встроены, чтобы блок выглядел аккуратно ещё до загрузки основных стилей.
export function renderSnapshot(pathname, page) {
  const snap = snapshots[pathname] || {};
  const h1 = snap.h1 || page.label || page.title;
  const paragraphs = snap.p && snap.p.length ? snap.p : [page.description];
  const parts = ['<h1>' + escape(h1) + '</h1>'];
  for (const text of paragraphs) parts.push('<p>' + escape(text) + '</p>');
  if (snap.list && snap.list.length) {
    parts.push('<ul>' + snap.list.map(item => '<li>' + escape(item) + '</li>').join('') + '</ul>');
  }
  if (snap.faq && snap.faq.length) {
    parts.push('<h2>Вопросы и ответы</h2>');
    for (const [question, answer] of snap.faq) {
      parts.push('<h3>' + escape(question) + '</h3><p>' + escape(answer) + '</p>');
    }
  }
  parts.push('<p>Телефон: <a href="tel:+79163108899">8 (916) 310-88-99</a>. Москва и Московская область.</p>');
  parts.push('<nav aria-label="Разделы сайта"><a href="/">Главная</a>' + navLinks
    .map(([href, label]) => ' · <a href="' + href + '">' + escape(label) + '</a>').join('') + '</nav>');
  const style = 'max-width:960px;margin:0 auto;padding:32px 20px;color:#EDE5DD;background:#2b251f;'
    + 'font-family:Montserrat,system-ui,Arial,sans-serif;line-height:1.6;min-height:100vh';
  return '<main style="' + style + '">' + parts.join('') + '</main>';
}

const ROOT = '<div id="root"></div>';

export function renderPage(template, pathname, page) {
  const html = renderHead(template, pathname, page);
  if (!html.includes(ROOT)) {
    console.warn('В index.html не найден ' + ROOT + ': текст для роботов не добавлен (' + pathname + ').');
    return html;
  }
  return html.replace(ROOT, () => '<div id="root">' + renderSnapshot(pathname, page) + '</div>');
}

for (const [pathname,page] of Object.entries(pages)) {
  const folder = pathname === '/' ? dist : path.join(dist,pathname.slice(1));
  await mkdir(folder,{recursive:true});
  await writeFile(path.join(folder,'index.html'),renderPage(template,pathname,page));
}
const urls = Object.keys(pages).map(url => '  <url><loc>'+origin+url+'</loc></url>').join('\n');
const sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+urls+'\n</urlset>\n';
await writeFile(path.join(dist,'sitemap.xml'),sitemap);
await writeFile(path.join(client,'public/sitemap.xml'),sitemap);
const notFound = renderHead(template, '/404', {title:'Страница не найдена | Made With Love',description:'Запрошенная страница не найдена.'})
  .replace('</head>','<meta name="robots" content="noindex, follow" /></head>');
await writeFile(path.join(dist,'404.html'),notFound);
console.log('Generated SEO HTML and sitemap for '+Object.keys(pages).length+' pages.');
