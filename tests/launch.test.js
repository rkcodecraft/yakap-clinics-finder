import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PLACEHOLDER_ORIGIN,
  SITE_FILES,
  applySiteUrl,
  findProblems,
  parseSiteUrl,
  readCurrentOrigin,
} from '../scripts/set-site-url.js';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const scriptPath = fileURLToPath(new URL('../scripts/set-site-url.js', import.meta.url));
const read = (name) => readFileSync(join(publicDir, name), 'utf8');
const html = read('index.html');

const metaContent = (attribute, key) =>
  new RegExp(`<meta ${attribute}="${key}" content="([^"]*)"`).exec(html)?.[1];

/** Width and height from a PNG's header. */
function pngSize(name) {
  const bytes = readFileSync(join(publicDir, name));
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG', `${name} is not a PNG`);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

/**
 * A scratch copy of the three files that carry the site address, reset to the placeholder
 * so these tests behave the same whether or not you have already run `npm run set-url`.
 */
function scratchCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'yakap-site-'));
  for (const file of SITE_FILES) cpSync(join(publicDir, file), join(dir, file));
  applySiteUrl(dir, PLACEHOLDER_ORIGIN);
  return dir;
}

// ------------------------------------------------------------ title, description, previews

test('the page title is clear and search-friendly', () => {
  assert.match(html, /<title>Find a YAKAP Clinic — PhilHealth Accredited Facilities Directory<\/title>/);
});

test('the meta description fits in a search result', () => {
  const description = metaContent('name', 'description');
  assert.ok(description.length >= 70 && description.length <= 160, `length ${description.length}`);
  assert.match(description, /YAKAP/);
});

test('Open Graph tags are complete', () => {
  assert.equal(metaContent('property', 'og:type'), 'website');
  assert.equal(metaContent('property', 'og:site_name'), 'Find a YAKAP Clinic');
  assert.equal(metaContent('property', 'og:locale'), 'en_PH');
  assert.equal(metaContent('property', 'og:title'), /<title>(.*)<\/title>/.exec(html)[1]);
  assert.ok(metaContent('property', 'og:description').length > 40);
  assert.equal(metaContent('property', 'og:image:type'), 'image/png');
  assert.ok(metaContent('property', 'og:image:alt').length > 20);
});

test('Twitter / X card tags are complete', () => {
  assert.equal(metaContent('name', 'twitter:card'), 'summary_large_image');
  assert.equal(metaContent('name', 'twitter:title'), metaContent('property', 'og:title'));
  assert.equal(metaContent('name', 'twitter:description'), metaContent('property', 'og:description'));
  assert.equal(metaContent('name', 'twitter:image'), metaContent('property', 'og:image'));
  assert.ok(metaContent('name', 'twitter:image:alt').length > 20);
});

test('preview images are absolute https URLs, since Facebook ignores relative ones', () => {
  for (const [attribute, key] of [['property', 'og:url'], ['property', 'og:image'], ['name', 'twitter:image']]) {
    assert.match(metaContent(attribute, key), /^https:\/\/[^/]+\//, key);
  }
  assert.match(metaContent('property', 'og:image'), /\/og-image\.png$/);
});

test('the og-image.png file exists, is exactly 1200x630, and is light enough to load fast', () => {
  assert.deepEqual(pngSize('og-image.png'), [1200, 630]);
  assert.equal(metaContent('property', 'og:image:width'), '1200');
  assert.equal(metaContent('property', 'og:image:height'), '630');
  assert.ok(statSync(join(publicDir, 'og-image.png')).size < 300 * 1024);
});

test('every address (canonical, og:url, images, sitemap, robots) uses the same site', () => {
  const origin = readCurrentOrigin(publicDir);
  const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)[1];
  assert.equal(canonical, `${origin}/`);
  assert.equal(metaContent('property', 'og:url'), `${origin}/`);
  assert.equal(metaContent('property', 'og:image'), `${origin}/og-image.png`);
  assert.equal(metaContent('name', 'twitter:image'), `${origin}/og-image.png`);
  assert.ok(read('sitemap.xml').includes(`<loc>${origin}/</loc>`));
  assert.ok(read('robots.txt').includes(`Sitemap: ${origin}/sitemap.xml`));
});

// ------------------------------------------------------------ icons

test('the favicon is an inline SVG in the app green', () => {
  const href = /<link rel="icon" type="image\/svg\+xml" href="(data:image\/svg\+xml,[^"]+)"/.exec(html)?.[1];
  assert.ok(href, 'inline SVG favicon link is missing');
  const svg = decodeURIComponent(href.replace('data:image/svg+xml,', ''));
  assert.match(svg, /^<svg [^>]*xmlns='http:\/\/www\.w3\.org\/2000\/svg'/);
  assert.ok(svg.includes("fill='#047857'"));
  assert.ok(svg.endsWith('</svg>'));
});

test('the iPhone home-screen icon exists and is 180x180', () => {
  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png">/);
  assert.deepEqual(pngSize('apple-touch-icon.png'), [180, 180]);
});

// ------------------------------------------------------------ 404 page

test('404.html uses the shared styles, links home, and is kept out of search results', () => {
  const page = read('404.html');
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.match(page, /<title>Page not found/);
  for (const css of ['tokens', 'base', 'components']) {
    assert.ok(page.includes(`href="/css/${css}.css"`), `${css}.css should use a root-absolute path`);
  }
  assert.match(page, /<a class="btn btn--call" href="\/">Back to the clinic directory<\/a>/);
});

test('404.html obeys the site security policy: no inline scripts, styles or style attributes', () => {
  const page = read('404.html');
  assert.ok(!/<script/i.test(page));
  assert.ok(!/<style/i.test(page));
  assert.ok(!/\sstyle=/i.test(page));
  assert.ok(!/href="(?!\/|data:)[^"]*\.css"/.test(page), 'relative stylesheet paths break on nested addresses');
});

// ------------------------------------------------------------ robots and sitemap

test('robots.txt allows everything and points to the sitemap', () => {
  const robots = read('robots.txt');
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.match(robots, /^Sitemap: https:\/\/[^/\s]+\/sitemap\.xml$/m);
  assert.ok(!/^Disallow:\s*\S/m.test(robots), 'nothing should be blocked: Google needs data/clinics.json to render the page');
});

test('sitemap.xml lists the single page in valid sitemap format', () => {
  const sitemap = read('sitemap.xml');
  assert.ok(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.match(sitemap, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.equal(sitemap.match(/<loc>/g).length, 1);
  assert.match(sitemap, /<loc>https:\/\/[^/<]+\/<\/loc>/);
});

// ------------------------------------------------------------ the set-url script

test('parseSiteUrl accepts a site address and tidies it up', () => {
  assert.equal(parseSiteUrl('https://yakap-clinics.vercel.app'), 'https://yakap-clinics.vercel.app');
  assert.equal(parseSiteUrl('  https://YAKAP-Clinics.Vercel.app/  '), 'https://yakap-clinics.vercel.app');
});

test('parseSiteUrl rejects addresses that would break previews', () => {
  assert.throws(() => parseSiteUrl('http://yakap.example'), /https/);
  assert.throws(() => parseSiteUrl('https://yakap.example/some/page'), /no path/);
  assert.throws(() => parseSiteUrl('https://yakap.example/?q=1'), /no path/);
  assert.throws(() => parseSiteUrl('not a url'), /not a valid address/);
  assert.throws(() => parseSiteUrl(''), /not a valid address/);
});

test('applySiteUrl replaces the address everywhere and can be run again', () => {
  const dir = scratchCopy();
  const first = applySiteUrl(dir, 'https://yakap-clinics.vercel.app/');
  assert.equal(first.from, PLACEHOLDER_ORIGIN);
  assert.ok(first.replaced['index.html'] >= 4); // canonical, og:url, og:image, twitter:image
  assert.equal(first.replaced['robots.txt'], 1);
  assert.equal(first.replaced['sitemap.xml'], 1);
  for (const file of SITE_FILES) {
    const text = readFileSync(join(dir, file), 'utf8');
    assert.ok(!text.includes(PLACEHOLDER_ORIGIN), `${file} still has the placeholder`);
    assert.ok(text.includes('https://yakap-clinics.vercel.app'), file);
  }
  assert.deepEqual(findProblems(dir), []);

  // later, switch to a custom domain
  const second = applySiteUrl(dir, 'https://findyakap.ph');
  assert.equal(second.from, 'https://yakap-clinics.vercel.app');
  assert.ok(!readFileSync(join(dir, 'index.html'), 'utf8').includes('vercel.app'));
  assert.ok(readFileSync(join(dir, 'sitemap.xml'), 'utf8').includes('<loc>https://findyakap.ph/</loc>'));
});

test('applySiteUrl changes nothing when the address is already set', () => {
  const dir = scratchCopy();
  applySiteUrl(dir, 'https://yakap-clinics.vercel.app');
  const before = SITE_FILES.map((file) => readFileSync(join(dir, file), 'utf8'));
  const again = applySiteUrl(dir, 'https://yakap-clinics.vercel.app');
  assert.equal(again.from, again.to);
  assert.deepEqual(SITE_FILES.map((file) => readFileSync(join(dir, file), 'utf8')), before);
});

test('an invalid address leaves the files untouched', () => {
  const dir = scratchCopy();
  const before = readFileSync(join(dir, 'index.html'), 'utf8');
  assert.throws(() => applySiteUrl(dir, 'http://nope'));
  assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), before);
});

test('findProblems flags the placeholder, and a file that lost the address', () => {
  const dir = scratchCopy();
  assert.match(findProblems(dir)[0], /still the placeholder/);
  applySiteUrl(dir, 'https://yakap-clinics.vercel.app');
  assert.deepEqual(findProblems(dir), []);
});

test('the command line prints a clear message and exit code', () => {
  const check = () => execFileSync(process.execPath, [scriptPath, '--check'], { stdio: 'pipe' });
  if (readCurrentOrigin(publicDir) === PLACEHOLDER_ORIGIN) {
    assert.throws(check, (error) => error.status === 1 && /placeholder/.test(String(error.stderr)));
  } else {
    assert.match(String(check()), /Ready/);
  }
  assert.throws(
    () => execFileSync(process.execPath, [scriptPath], { stdio: 'pipe' }),
    (error) => error.status === 1 && /Usage/.test(String(error.stderr)),
  );
});

test('files referenced from the page exist in public/', () => {
  for (const file of ['og-image.png', 'apple-touch-icon.png', '404.html', 'robots.txt', 'sitemap.xml']) {
    assert.ok(existsSync(join(publicDir, file)), file);
  }
});
