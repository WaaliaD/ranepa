import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const root = resolve(import.meta.dirname, '..');
const lecturesDir = join(root, 'lectures');
const abstractsDir = join(root, 'abstract');
const outputDir = join(root, 'site');
let stylesheetName = 'site.css';

const escapeHtml = (value) => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

function headingId(value) {
  return String(value)
    .replace(/[*_`]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');
}

function inlineMarkdown(text) {
  let result = escapeHtml(text);
  result = result.replace(/\[\[#([^\]|]+)\|([^\]]+)\]\]/g, (_, target, label) => `<a href="#${headingId(target)}">${label}</a>`);
  result = result.replace(/`([^`]+)`/g, '<code>$1</code>');
  result = result.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  result = result.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  result = result.replace(/\[([^\]]+)\]\(([^\s)]+)\)/g, '<a href="$2">$1</a>');
  return result;
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line) {
  return line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
}

/** A compact Markdown renderer for the elements used in the lecture files. */
function markdownToHtml(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }

    if (/^```/.test(line)) {
      const language = line.slice(3).trim();
      const code = [];
      index += 1;
      while (index < lines.length && !/^```/.test(lines[index])) code.push(lines[index++]);
      if (index < lines.length) index += 1;
      html.push(`<pre><code${language ? ` class="language-${escapeHtml(language)}"` : ''}>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      html.push(`<h${level} id="${headingId(heading[2])}">${inlineMarkdown(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      html.push('<hr>');
      index += 1;
      continue;
    }

    if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const headers = splitTableRow(line);
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) rows.push(splitTableRow(lines[index++]));
      html.push(`<div class="table-wrap"><table><thead><tr>${headers.map((cell) => `<th>${inlineMarkdown(cell)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${headers.map((_, cellIndex) => `<td>${inlineMarkdown(row[cellIndex] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }

    const listMatch = line.match(/^\s*([-*+])\s+(.+)$/);
    const orderedMatch = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (listMatch || orderedMatch) {
      const ordered = Boolean(orderedMatch);
      const items = [];
      while (index < lines.length) {
        const match = ordered ? lines[index].match(/^\s*\d+[.)]\s+(.+)$/) : lines[index].match(/^\s*[-*+]\s+(.+)$/);
        if (!match) break;
        items.push(`<li>${inlineMarkdown(match[1])}</li>`);
        index += 1;
      }
      html.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }

    if (line.startsWith('>')) {
      const quote = [];
      while (index < lines.length && lines[index].startsWith('>')) quote.push(lines[index++].replace(/^>\s?/, ''));
      html.push(`<blockquote>${inlineMarkdown(quote.join(' '))}</blockquote>`);
      continue;
    }

    const paragraph = [line.trim()];
    index += 1;
    while (index < lines.length && lines[index].trim() && !/^(#{1,6})\s+|^```|^\s*([-*+])\s+|^\s*\d+[.)]\s+|^>/.test(lines[index])) {
      if (lines[index].includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) break;
      paragraph.push(lines[index].trim());
      index += 1;
    }
    html.push(`<p>${inlineMarkdown(paragraph.join(' '))}</p>`);
  }
  return html.join('\n');
}

function parseDocument(raw, sourceName) {
  const match = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) throw new Error(`${sourceName}: не найден YAML front matter.`);
  const fields = {};
  for (const line of match[1].split('\n')) {
    const field = line.match(/^([\w-]+):\s*["']?(.*?)["']?\s*$/);
    if (field) fields[field[1]] = field[2];
  }
  for (const required of ['date', 'day', 'start', 'end', 'subject']) {
    if (!fields[required]) throw new Error(`${sourceName}: отсутствует обязательное поле «${required}».`);
  }
  return { ...fields, body: match[2] };
}

async function collectDocuments(directory, suffix = '') {
  const names = (await readdir(directory)).filter((name) => name.endsWith('.md')).sort();
  const documents = new Map();
  for (const name of names) {
    const key = basename(name, '.md').replace(suffix, '');
    documents.set(key, { key, name, ...parseDocument(await readFile(join(directory, name), 'utf8'), name) });
  }
  return documents;
}

function formatDate(date) {
  const [year, month, day] = date.split('-');
  return `${day}.${month}.${year}`;
}

function slugFor(subject, sequence) {
  const normalized = subject.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  return `${normalized}-${sequence}`;
}

function pageTemplate({ title, metadata, type, content, counterpartPath }) {
  const counterpartTitle = type === 'abstract' ? 'Полная транскрипция' : 'Конспект';
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${escapeHtml(metadata.subject)} — ${type === 'abstract' ? 'конспект' : 'полная транскрипция'} лекции">
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="../../../assets/${stylesheetName}">
</head>
<body>
  <a class="skip-link" href="#content">К содержанию</a>
  <header class="site-header"><div class="header-inner"><a class="brand" href="../../../index.html">Архив лекций</a><a class="back-link" href="../../../index.html">Ко всем лекциям</a></div></header>
  <main id="content" class="lecture-layout">
    <nav class="view-switch" aria-label="Версия материала">
      <a class="${type === 'abstract' ? 'active' : ''}" ${type === 'abstract' ? 'aria-current="page"' : ''} href="../abstract/index.html">Конспект</a>
      <a class="${type === 'transcript' ? 'active' : ''}" ${type === 'transcript' ? 'aria-current="page"' : ''} href="../transcript/index.html">Полная транскрипция</a>
    </nav>
    <article class="lecture-content">
      <p class="eyebrow">${type === 'abstract' ? 'Конспект' : 'Полная транскрипция'}</p>
      <h1>${escapeHtml(metadata.subject)}</h1>
      <dl class="lecture-meta"><div><dt>Дата</dt><dd>${formatDate(metadata.date)}, ${escapeHtml(metadata.day)}</dd></div><div><dt>Время</dt><dd>${escapeHtml(metadata.start)}–${escapeHtml(metadata.end)}</dd></div><div><dt>Лекция</dt><dd>№ ${metadata.number}</dd></div></dl>
      ${content}
    </article>
    <aside class="bottom-nav"><a href="${counterpartPath}">Открыть: ${counterpartTitle}</a><a href="../../../index.html">Вернуться к списку лекций</a></aside>
  </main>
</body>
</html>`;
}

function indexTemplate(subjects) {
  const tabs = subjects.map((subject, index) => `<button class="subject-tab${index === 0 ? ' active' : ''}" role="tab" id="tab-${subject.slug}" aria-controls="panel-${subject.slug}" aria-selected="${index === 0}" data-tab="${subject.slug}">${escapeHtml(subject.name)} <span>${subject.lectures.length}</span></button>`).join('\n');
  const panels = subjects.map((subject, index) => `<section class="subject-panel" id="panel-${subject.slug}" role="tabpanel" aria-labelledby="tab-${subject.slug}"${index === 0 ? '' : ' hidden'}><h2>${escapeHtml(subject.name)}</h2><ol class="lecture-list">${subject.lectures.map((lecture) => `<li><a href="lectures/${lecture.key}/abstract/index.html"><span class="lecture-number">Лекция № ${lecture.number}</span><span class="lecture-date">${formatDate(lecture.date)} · ${escapeHtml(lecture.day)} · ${escapeHtml(lecture.start)}–${escapeHtml(lecture.end)}</span><span class="lecture-open">Открыть конспект</span></a></li>`).join('')}</ol></section>`).join('\n');
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Конспекты и полные транскрипции лекций.">
  <title>Архив лекций</title>
  <link rel="stylesheet" href="assets/${stylesheetName}">
</head>
<body>
  <header class="hero"><div class="hero-inner"><p class="eyebrow">Учебные материалы</p><h1>Архив лекций</h1><p>Выберите предмет, затем лекцию. По умолчанию открывается конспект; полная транскрипция доступна на странице лекции.</p></div></header>
  <main class="archive"><div class="tabs" role="tablist" aria-label="Предметы">${tabs}</div>${panels}</main>
  <script>
    const tabs = document.querySelectorAll('.subject-tab');
    const panels = document.querySelectorAll('.subject-panel');
    tabs.forEach((tab) => tab.addEventListener('click', () => {
      tabs.forEach((item) => { item.classList.toggle('active', item === tab); item.setAttribute('aria-selected', item === tab); });
      panels.forEach((panel) => { panel.hidden = panel.id !== 'panel-' + tab.dataset.tab; });
    }));
  </script>
</body>
</html>`;
}

async function writePage(path, content) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, 'utf8');
}

const [transcripts, abstracts] = await Promise.all([
  collectDocuments(lecturesDir),
  collectDocuments(abstractsDir, ' конспект'),
]);

const keys = [...transcripts.keys()].sort();
if (keys.length !== abstracts.size || keys.some((key) => !abstracts.has(key))) {
  const missingAbstracts = keys.filter((key) => !abstracts.has(key));
  const missingTranscripts = [...abstracts.keys()].filter((key) => !transcripts.has(key));
  throw new Error(`Не у каждой лекции есть пара. Без конспекта: ${missingAbstracts.join(', ') || '—'}; без транскрипции: ${missingTranscripts.join(', ') || '—'}.`);
}

const lectures = keys.map((key) => {
  const transcript = transcripts.get(key);
  const abstract = abstracts.get(key);
  for (const field of ['date', 'day', 'start', 'end', 'subject']) {
    if (transcript[field] !== abstract[field]) throw new Error(`${key}: поле «${field}» различается в конспекте и транскрипции.`);
  }
  return { key, ...transcript, abstract };
}).sort((a, b) => `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`, 'ru'));

const grouped = new Map();
for (const lecture of lectures) {
  if (!grouped.has(lecture.subject)) grouped.set(lecture.subject, []);
  grouped.get(lecture.subject).push(lecture);
}
const subjects = [...grouped.entries()].map(([name, subjectLectures], subjectIndex) => {
  subjectLectures.forEach((lecture, index) => { lecture.number = index + 1; });
  return { name, slug: slugFor(name, subjectIndex + 1), lectures: subjectLectures };
});

await rm(outputDir, { recursive: true, force: true });
await mkdir(join(outputDir, 'assets'), { recursive: true });
const stylesheet = await readFile(join(root, 'assets', 'site.css'));
stylesheetName = `site.${createHash('sha256').update(stylesheet).digest('hex').slice(0, 10)}.css`;
await writeFile(join(outputDir, 'assets', stylesheetName), stylesheet);
await writePage(join(outputDir, 'index.html'), indexTemplate(subjects));
for (const lecture of lectures) {
  const metadata = { ...lecture, number: lecture.number };
  await writePage(join(outputDir, 'lectures', lecture.key, 'abstract', 'index.html'), pageTemplate({
    title: `${lecture.subject} — конспект — ${formatDate(lecture.date)}`,
    metadata,
    type: 'abstract',
    content: markdownToHtml(lecture.abstract.body.replace(/^\s*#\s+[^\n]+\n+/, '')),
    counterpartPath: '../transcript/index.html',
  }));
  await writePage(join(outputDir, 'lectures', lecture.key, 'transcript', 'index.html'), pageTemplate({
    title: `${lecture.subject} — транскрипция — ${formatDate(lecture.date)}`,
    metadata,
    type: 'transcript',
    content: markdownToHtml(lecture.body.replace(/^\s*#\s+[^\n]+\n+/, '')),
    counterpartPath: '../abstract/index.html',
  }));
}

console.log(`Готово: ${lectures.length} лекций, ${subjects.length} предметов, ${lectures.length * 2 + 1} HTML-файлов в ${outputDir}.`);
