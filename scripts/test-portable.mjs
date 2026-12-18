import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const url = process.env.PORTABLE_TEST_HTML
  ? pathToFileURL(resolve(process.env.PORTABLE_TEST_HTML)).href
  : new URL('../dist-portable/telegram-bot-manager.html', import.meta.url).href;
const html = await readFile(new URL(url), 'utf8');
assert(!/src="(?!data:)/.test(html), 'all scripts and images are embedded');
assert(!/unsafe-inline|unsafe-eval/.test(html), 'CSP only permits hashed scripts/styles');
const token = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const calls = [];
const errors = [];
let commands = [{ command: 'start', description: 'Запуск' }];
const localizedCommands = new Map([
  ['default:ru', [{ command: 'start', description: 'Начать' }]],
  ['all_private_chats:en', [{ command: 'start', description: 'Start privately' }]],
]);
const commandKey = (p) => `${p.scope ? JSON.parse(p.scope).type : 'default'}:${p.language_code ?? ''}`;
const profiles = new Map([['', { name: 'Тестовый бот' }], ['ru', { name: 'Тестовый бот', description: 'Описание' }]]);
let failScan = false;
let botId = 123456789;
let menu = { type: 'commands' };
let webhook = { url: '', has_custom_certificate: false, pending_update_count: 0 };
const handlers = {
  getMe: () => ({ id: botId, first_name: 'Тестовый бот', username: 'test_bot', is_bot: true, can_join_groups: true }),
  getUserProfilePhotos: () => ({ total_count: 0, photos: [] }),
  getMyStarBalance: () => ({ amount: 0 }),
  getWebhookInfo: () => webhook,
  setWebhook: (p) => { webhook = { ...webhook, url: p.url }; return true; },
  deleteWebhook: () => { webhook.url = ''; return true; },
  getMyName: (p) => ({ name: profiles.get(p.language_code ?? '')?.name ?? '' }),
  getMyDescription: (p) => ({ description: profiles.get(p.language_code ?? '')?.description ?? '' }),
  getMyShortDescription: (p) => ({ short_description: profiles.get(p.language_code ?? '')?.short_description ?? '' }),
  setMyName: (p) => { profiles.set(p.language_code ?? '', { ...profiles.get(p.language_code ?? ''), name: p.name }); return true; },
  getMyCommands: (p) => commandKey(p) === 'default:' ? commands : localizedCommands.get(commandKey(p)) ?? [],
  setMyCommands: (p) => { if (commandKey(p) === 'default:') commands = JSON.parse(p.commands); else localizedCommands.set(commandKey(p), JSON.parse(p.commands)); return true; },
  deleteMyCommands: (p) => { localizedCommands.delete(commandKey(p)); return true; },
  getChatMenuButton: () => menu,
  setChatMenuButton: (p) => { menu = JSON.parse(p.menu_button); return true; },
  getMyDefaultAdministratorRights: () => ({ rights: { can_pin_messages: true } }),
  setMyDefaultAdministratorRights: () => true,
  setMySettings: () => true,
};
const launch = { headless: true };
if (process.env.PORTABLE_TEST_CHROMIUM) launch.executablePath = process.env.PORTABLE_TEST_CHROMIUM;
const browser = await chromium.launch(launch);
try {
  const context = await browser.newContext({ locale: 'ru-RU' });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const requests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', (r) => requests.push(r.url()));
  page.on('dialog', (d) => d.accept());
  await page.route('https://api.telegram.org/**', async (route) => {
    const method = new URL(route.request().url()).pathname.split('/').pop();
    const params = Object.fromEntries(new URLSearchParams(route.request().postData() ?? ''));
    calls.push({ method, params });
    assert(handlers[method], `unexpected method ${method}`);
    await route.fulfill({ status: 200, contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(failScan && method === 'getMyCommands' && params.language_code === 'fr'
        ? { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 2 } }
        : { ok: true, result: handlers[method](params) }) });
  });
  await page.goto(url);
  assert.equal(await page.getAttribute('html', 'lang'), 'ru');
  assert.equal(await page.locator('.site-footer, .dropdown, #landing, .hero-text').count(), 0);
  assert.equal(await page.locator('.header-nav button').count(), 1);
  assert.equal(requests.filter((r) => /^https?:/.test(r)).length, 0, 'no network before login');
  await page.fill('#token', 'bad');
  await page.click('#connect-form [type=submit]');
  assert(await page.locator('.field-error').isVisible());
  assert.equal(calls.length, 0);
  await page.click('#theme-toggle');
  const theme = await page.getAttribute('html', 'data-theme');
  await page.reload();
  assert.equal(await page.getAttribute('html', 'data-theme'), theme);
  await mkdir(new URL('../verification/', import.meta.url), { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL('../verification/login.png', import.meta.url)), fullPage: true });
  await page.fill('#token', token);
  await page.click('#connect-form [type=submit]');
  await page.waitForSelector('#webhook-status .stats');
  assert.equal(await page.inputValue('#token'), '');
  assert.equal(await page.evaluate(() => localStorage.getItem('tbm.private.token')), null);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('tbm.private.token')), token);
  await page.fill('#wh-url', 'https://example.com/hook');
  await page.click('#webhook-form [type=submit]');
  await page.waitForFunction(() => document.querySelector('#webhook-status').textContent.includes('https://example.com/hook'));
  await page.click('#tab-profile');
  await page.waitForFunction(() => document.querySelector('#profile-name').value === 'Тестовый бот');
  await page.waitForFunction(() => document.querySelector('#profile-lang-refresh').previousElementSibling.textContent === 'Найдено локализаций: 1');
  assert.deepEqual(await page.locator('#profile-lang option').evaluateAll((items) => items.map((e) => e.value)), ['', 'ru']);
  const profileWrites = calls.filter((c) => c.method === 'setMyName').length;
  await page.click('#profile-lang-add');
  assert(await page.locator('#profile-lang-picker').isVisible());
  assert.equal(await page.locator('#profile-lang-available option[value=ru]').count(), 0);
  await page.selectOption('#profile-lang-available', 'en');
  await page.locator('#profile-lang-picker').getByRole('button', { name: 'Выбрать', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#profile-name').value === '');
  assert.equal(calls.filter((c) => c.method === 'setMyName').length, profileWrites, 'adding language does not write to bot');
  await page.fill('#profile-name', 'English bot');
  await page.click('#profile-form [type=submit]');
  await page.waitForFunction(() => document.querySelector('#profile-lang option[value=en]')?.textContent === 'en — English');
  assert.equal(profiles.get('en').name, 'English bot');
  assert.equal(profiles.get('').name, 'Тестовый бот');
  await page.fill('#profile-name', '');
  await page.click('#profile-form [type=submit]');
  await page.waitForFunction(() => !document.querySelector('#profile-lang option[value=en]') && document.querySelector('#profile-name').value === 'Тестовый бот');
  await page.click('#tab-commands');
  await page.waitForFunction(() => document.querySelector('#cmd-text').value.includes('start'));
  await page.waitForFunction(() => document.querySelector('#cmd-lang-refresh').previousElementSibling.textContent === 'Найдено локализаций: 1');
  assert.deepEqual(await page.locator('#cmd-lang option').evaluateAll((items) => items.map((e) => e.value)), ['', 'ru']);
  await page.fill('#cmd-text', 'start - Запуск\nhelp - Справка');
  await page.click('#commands-form [type=submit]');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('Сохранено 2 команды')));
  assert.equal(commands.length, 2);
  await page.click('#cmd-lang-add');
  await page.selectOption('#cmd-lang-available', 'de');
  await page.locator('#cmd-lang-picker').getByRole('button', { name: 'Выбрать', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#cmd-text').value === '');
  await page.fill('#cmd-text', 'start - Starten');
  await page.click('#commands-form [type=submit]');
  await page.waitForFunction(() => document.querySelector('#cmd-lang option[value=de]')?.textContent === 'de — Deutsch');
  assert.equal(localizedCommands.get('default:de')[0].description, 'Starten');
  assert(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('tbm.private.localizations.v1.')).some((key) => JSON.parse(localStorage.getItem(key)).codes.includes('de'))), 'new languages update persistent cache');
  await page.click('#cmd-delete');
  await page.waitForFunction(() => !document.querySelector('#cmd-lang option[value=de]') && document.querySelector('#cmd-text').value.includes('Запуск'));
  assert(!(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('tbm.private.localizations.v1.')).some((key) => JSON.parse(localStorage.getItem(key)).codes.includes('de')))), 'deletion updates persistent cache');
  await page.selectOption('#cmd-scope', 'all_private_chats');
  await page.waitForFunction(() => document.querySelector('#cmd-lang-refresh').previousElementSibling.textContent === 'Найдено локализаций: 1' && !!document.querySelector('#cmd-lang option[value=en]'));
  assert.deepEqual(await page.locator('#cmd-lang option').evaluateAll((items) => items.map((e) => e.value)), ['', 'en']);
  await page.selectOption('#cmd-scope', 'default');
  await page.waitForFunction(() => !!document.querySelector('#cmd-lang option[value=ru]'));
  failScan = true;
  await page.click('#cmd-lang-refresh');
  await page.waitForFunction(() => document.querySelector('#cmd-lang-refresh').previousElementSibling.textContent.includes('не завершена'));
  assert.equal(await page.locator('#cmd-lang option[value=ru]').count(), 1, 'API errors preserve known languages');
  failScan = false;
  await page.click('#cmd-lang-refresh');
  await page.waitForFunction(() => document.querySelector('#cmd-lang-refresh').previousElementSibling.textContent === 'Найдено локализаций: 1');
  await page.selectOption('#cmd-scope', 'all_group_chats');
  await page.waitForFunction(() => document.querySelector('#cmd-lang-refresh').previousElementSibling.textContent === 'Найдено локализаций: 0');
  await page.selectOption('#cmd-scope', 'default');
  await page.waitForFunction(() => !!document.querySelector('#cmd-lang option[value=ru]'));
  await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll('.toast').forEach((e) => e.remove()); });
  await page.screenshot({ path: fileURLToPath(new URL('../verification/localizations.png', import.meta.url)), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#cmd-lang-add');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'language picker fits mobile');
  await page.screenshot({ path: fileURLToPath(new URL('../verification/localizations-mobile.png', import.meta.url)), fullPage: true });
  await page.locator('#cmd-lang-picker').getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.click('#tab-menu');
  await page.waitForFunction(() => document.querySelector('input[name="menu-type"][value="commands"]').checked);
  for (const tab of ['rights', 'settings', 'dev']) {
    await page.click(`#tab-${tab}`);
    await page.waitForFunction((id) => !document.querySelector(`#panel-${id}`).classList.contains('is-loading'), tab);
  }
  assert(!(await page.locator('#request-log').textContent()).includes(token));
  await page.reload();
  await page.waitForSelector('#app:not([hidden])');
  const callsAfterReload = calls.length;
  for (const tab of ['profile', 'commands']) {
    await page.click(`#tab-${tab}`);
    await page.waitForFunction((id) => !document.querySelector(`#panel-${id}`).classList.contains('is-loading'), tab);
  }
  assert.equal(calls.slice(callsAfterReload).filter((c) => c.params.language_code).length, 0, 'reload uses saved languages without scanning');
  assert.deepEqual(await page.locator('#profile-lang option').evaluateAll((items) => items.map((e) => e.value)), ['', 'ru']);
  assert.deepEqual(await page.locator('#cmd-lang option').evaluateAll((items) => items.map((e) => e.value)), ['', 'ru']);
  const callsBeforeCachedScope = calls.length;
  await page.selectOption('#cmd-scope', 'all_private_chats');
  await page.waitForFunction(() => !!document.querySelector('#cmd-lang option[value=en]'));
  assert.equal(calls.slice(callsBeforeCachedScope).filter((c) => c.params.language_code).length, 0, 'scope cache survives reload');
  const callsBeforeEmptyScope = calls.length;
  await page.selectOption('#cmd-scope', 'all_group_chats');
  await page.waitForFunction(() => document.querySelector('#cmd-lang-refresh').previousElementSibling.textContent === 'Найдено локализаций: 0');
  assert.equal(calls.slice(callsBeforeEmptyScope).filter((c) => c.params.language_code).length, 0, 'empty localization results are cached too');
  await page.click('#tab-webhook');
  await page.waitForSelector('#webhook-status .stats');
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'connected mobile layout');
  await page.screenshot({ path: fileURLToPath(new URL('../verification/app-mobile.png', import.meta.url)), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.click('#disconnect');
  await page.waitForSelector('#connect-form');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('tbm.private.token')), null);
  await page.check('#remember');
  await page.fill('#token', token);
  await page.click('#connect-form [type=submit]');
  await page.waitForSelector('#app:not([hidden])');
  assert.equal(await page.evaluate(() => localStorage.getItem('tbm.private.token')), token);
  const callsBeforeReconnect = calls.length;
  await page.click('#tab-profile');
  await page.waitForFunction(() => !document.querySelector('#panel-profile').classList.contains('is-loading'));
  assert.equal(calls.slice(callsBeforeReconnect).filter((c) => c.params.language_code).length, 0, 'cache survives disconnect and reconnect');
  await page.click('#disconnect');
  await page.waitForSelector('#connect-form');
  assert.equal(await page.evaluate(() => localStorage.getItem('tbm.private.token')), null);
  botId = 987654321;
  await page.fill('#token', token);
  await page.click('#connect-form [type=submit]');
  await page.waitForSelector('#app:not([hidden])');
  const callsBeforeOtherBot = calls.length;
  await page.click('#tab-commands');
  await page.waitForFunction(() => document.querySelector('#cmd-lang-refresh').previousElementSibling.textContent === 'Найдено локализаций: 1');
  assert.equal(calls.slice(callsBeforeOtherBot).filter((c) => c.method === 'getMyCommands' && c.params.language_code).length, 30, 'another bot gets its own first scan');
  assert(!(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('tbm.private.localizations.v1.')).map((key) => key + localStorage.getItem(key)).join(''))).includes(token), 'language cache contains no token');
  await page.click('#disconnect');
  await page.waitForSelector('#connect-form');
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: fileURLToPath(new URL('../verification/login-mobile.png', import.meta.url)), fullPage: true });
  assert(requests.filter((r) => /^https?:/.test(r)).every((r) => r.startsWith('https://api.telegram.org/')));
  assert.deepEqual(errors, [], 'no JS or CSP errors');
  console.log(`Portable E2E passed: file://, Russian UI, no background network, CSP, theme, login, seven tabs, localization discovery/add/save/delete, persistent and empty language caches, bot/scope isolation, reload/reconnect without scans, manual refresh, API error recovery, storage, disconnect, mobile. ${calls.length} mocked API calls.`);
} finally {
  await browser.close();
}
