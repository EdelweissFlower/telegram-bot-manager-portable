// Single-file, Russian-only edition. Upstream web build stays available separately.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build as bundle } from 'esbuild';
import { render } from './build.mjs';
import { BOT_API_VERSION } from '../src/assets/js/data.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = join(root, 'dist-portable');
// HTML parsing normalizes CRLF to LF before CSP hashes are checked.
const read = async (path) => (await readFile(join(root, path), 'utf8')).replace(/\r\n?/g, '\n');
const hash = (s) => `sha256-${createHash('sha256').update(s).digest('base64')}`;
const t = JSON.parse((await read('src/i18n/ru.json')).replaceAll('{botApiVersion}', BOT_API_VERSION));
t.app.errors.network = 'Ошибка сети: не удалось получить ответ от выбранного сервера Bot API. Проверьте адрес, подключение и настройки CORS на сервере. Для локального HTML браузер отправляет Origin: null.';
// Remove only marketing/help around the original connection form and bot controls.
let template = await read('src/templates/index.html');
template = template.replace(/    <div class="hero-text">[\s\S]*?<\/div>\s*/, '');
template = template.replace(/<div class="landing" id="landing">[\s\S]*?(?=<div class="toast-region")/, '');
template = template.replace('start - Start the bot&#10;help - Show help&#10;settings - Open settings', 'start - Запустить бота&#10;help - Помощь&#10;settings - Настройки');
const content = render(template, { t, page: { i18nJson: JSON.stringify(t.app).replace(/</g, '\\u003c') } });

const result = await bundle({
  entryPoints: [join(root, 'src/assets/js/main.js')],
  bundle: true, write: false, format: 'iife', platform: 'browser', target: ['chrome110', 'firefox115'],
  minify: true, legalComments: 'inline',
  plugins: [{ name: 'portable', setup(build) {
    build.onLoad({ filter: /[\\/]main\.js$/ }, async (args) => {
      let code = (await readFile(args.path, 'utf8')).replace(/\r\n?/g, '\n');
      code = "import { initLocalizations } from './localizations.js';\n" + code;
      code = code.replace(/function initLanguageSelects\(\) \{[\s\S]*?\n\}/, 'function initLanguageSelects() { initLocalizations(app); }');
      code = code.replace("  $('#landing').hidden = true;", "  $('#token').value = '';");
      code = code.replace(/const LANGUAGE_SUGGESTIONS = \[[\s\S]*?\];/, '');
      code = code.replace(/function initLanguageSuggestion\(\) \{[\s\S]*?\n\}\n/, '');
      code = code.replace('  initLanguageSuggestion();', '');
      return { contents: code, loader: 'js' };
    });
    build.onLoad({ filter: /[\\/]tabs[\\/](commands|profile)\.js$/ }, async (args) => {
      let code = (await readFile(args.path, 'utf8')).replace(/\r\n?/g, '\n');
      if (args.path.endsWith('commands.js')) {
        code = code.replace("  $('#cmd-text').value = formatCommands(commands);\n  validateText();", "  $('#cmd-text').value = formatCommands(commands);\n  validateText();\n  app.localizations?.refresh('commands', target);");
      } else {
        code = code.replace('  for (const field of FIELDS) setValue($(`#${field.input}`), original[field.key]);', "  for (const field of FIELDS) setValue($(`#${field.input}`), original[field.key]);\n  app.localizations?.refresh('profile', {});");
      }
      return { contents: code, loader: 'js' };
    });
    build.onLoad({ filter: /[\\/]storage\.js$/ }, async (args) => ({
      contents: (await readFile(args.path, 'utf8')).replace("const PREFIX = 'tbm.'", "const PREFIX = 'tbm.private.'"), loader: 'js',
    }));
  } }],
});
const appScript = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const themeScript = (await read('src/assets/js/theme.js')).trim().replaceAll('tbm.theme', 'tbm.private.theme');
const css = (await read('src/assets/css/app.css')) + `
.hero-grid { grid-template-columns: minmax(0, 560px); justify-content: center; }
.localization-control { display: flex; flex-wrap: wrap; gap: 6px; width: 100%; min-width: 0; }
.localization-control > select { flex: 1; min-width: 120px; width: auto; }
.localization-picker { display: flex; flex-wrap: wrap; gap: 6px; width: 100%; }
.localization-picker select { flex: 1; min-width: 120px; width: auto; }
.localization-status { flex-basis: 100%; max-width: 100%; overflow-wrap: anywhere; }
.panel-head .field.inline { flex-wrap: wrap; max-width: 100%; }
`;
const icon = `data:image/svg+xml;base64,${Buffer.from(await read('src/assets/img/favicon.svg')).toString('base64')}`;
const themeButton = (await read('src/templates/layout.html')).match(/      <button type="button" class="icon-btn" id="theme-toggle"[\s\S]*?<\/button>/)[0];
const license = await read('LICENSE');
const csp = `default-src 'none'; script-src '${hash(themeScript)}' '${hash(appScript)}'; style-src '${hash(css)}'; img-src data: blob: https: http://localhost:* http://127.0.0.1:*; connect-src https: http://localhost:* http://127.0.0.1:*; base-uri 'none'; form-action 'none'; object-src 'none'; worker-src 'none'; frame-src 'none'`;
const html = `<!doctype html>
<!-- Personal portable edition of https://github.com/f1devbin/telegram-bot-manager
${license.replaceAll('--', '—')} -->
<html lang="ru"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex, nofollow">
<title>Telegram Bot Manager — личная версия</title>
<link rel="icon" href="${icon}">
<style>${css}</style>
<script>${themeScript}</script>
</head><body class="page-home">
<a class="skip-link" href="#main">${t.ui.skip}</a>
<header class="site-header"><div class="container header-row">
<a class="brand" href="#main"><img src="${icon}" width="32" height="32" alt=""><span>Telegram Bot Manager</span></a>
<nav class="header-nav" aria-label="${t.ui.mainNav}">${render(themeButton, { t })}</nav>
</div></header>
<main id="main">${content}</main>
<script>${appScript}</script>
</body></html>
`;
await mkdir(out, { recursive: true });
await writeFile(join(out, 'telegram-bot-manager.html'), html);
await copyFile(join(root, 'LICENSE'), join(out, 'LICENSE.txt'));
await copyFile(join(root, 'PORTABLE.ru.md'), join(out, 'ПРОЧТИ МЕНЯ.txt'));
await writeFile(join(out, 'Запустить.cmd'), '@echo off\r\nstart "" "%~dp0telegram-bot-manager.html"\r\n');
console.log(`Portable HTML: ${Buffer.byteLength(html)} bytes → ${out}`);

