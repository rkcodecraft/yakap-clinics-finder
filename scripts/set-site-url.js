#!/usr/bin/env node
// @ts-check
// Set the site's public address in the three places that need a full URL:
// index.html (canonical + link-preview tags), robots.txt and sitemap.xml.
//
//   npm run set-url -- https://your-site.vercel.app    replace the address
//   npm run check:launch                               fail if it is still the placeholder
//
// The current address is read from index.html's canonical link, so you can run this again
// later (for example when you add a custom domain).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The address shipped in the files until you set your own. ".example" can never be a real site. */
export const PLACEHOLDER_ORIGIN = 'https://yakap-clinics.example';
export const SITE_FILES = ['index.html', 'robots.txt', 'sitemap.xml'];

const CANONICAL = /<link rel="canonical" href="(https?:\/\/[^/"]+)/;

/**
 * @param {string} input
 * @returns {string} Just the origin, e.g. "https://yakap-clinics.vercel.app".
 */
export function parseSiteUrl(input) {
  let url;
  try {
    url = new URL(String(input).trim());
  } catch {
    throw new Error(`"${input}" is not a valid address. Example: https://yakap-clinics.vercel.app`);
  }
  if (url.protocol !== 'https:') {
    throw new Error('Use an https:// address. Facebook and Messenger only fetch secure links.');
  }
  if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    throw new Error('Give just the site address, with no path. Example: https://yakap-clinics.vercel.app');
  }
  return url.origin;
}

/**
 * @param {string} publicDir
 * @returns {string} The origin currently written in index.html's canonical link.
 */
export function readCurrentOrigin(publicDir) {
  const html = readFileSync(join(publicDir, 'index.html'), 'utf8');
  const match = CANONICAL.exec(html);
  if (!match) throw new Error('index.html has no <link rel="canonical"> to read the current address from.');
  return match[1];
}

/**
 * @param {string} publicDir
 * @param {string} input The new site address.
 * @returns {{ from: string, to: string, replaced: Record<string, number> }}
 */
export function applySiteUrl(publicDir, input) {
  const to = parseSiteUrl(input);
  const from = readCurrentOrigin(publicDir);
  /** @type {Record<string, number>} */
  const replaced = {};
  for (const file of SITE_FILES) {
    const path = join(publicDir, file);
    const before = readFileSync(path, 'utf8');
    replaced[file] = before.split(from).length - 1;
    if (from !== to && replaced[file] > 0) writeFileSync(path, before.split(from).join(to));
  }
  return { from, to, replaced };
}

/**
 * Things that would break link previews or search indexing if deployed as they are.
 * @param {string} publicDir
 * @returns {string[]} Empty when the files are ready to launch.
 */
export function findProblems(publicDir) {
  const origin = readCurrentOrigin(publicDir);
  /** @type {string[]} */
  const problems = [];
  if (origin === PLACEHOLDER_ORIGIN) {
    problems.push(`The site address is still the placeholder (${PLACEHOLDER_ORIGIN}). Run: npm run set-url -- https://your-real-site`);
  }
  for (const file of SITE_FILES) {
    if (!readFileSync(join(publicDir, file), 'utf8').includes(origin)) {
      problems.push(`${file} does not use ${origin}`);
    }
  }
  return problems;
}

/**
 * @param {string[]} args
 * @returns {number} Exit code.
 */
function main(args) {
  const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
  const [first] = args;

  if (first === '--check') {
    const problems = findProblems(publicDir);
    if (problems.length === 0) {
      console.log(`Ready: all files use ${readCurrentOrigin(publicDir)}`);
      return 0;
    }
    for (const problem of problems) console.error(`Not ready: ${problem}`);
    return 1;
  }

  if (!first) {
    console.error('Usage: npm run set-url -- https://your-site.vercel.app');
    return 1;
  }

  try {
    const { from, to, replaced } = applySiteUrl(publicDir, first);
    if (from === to) console.log(`Already set to ${to}. Nothing changed.`);
    else console.log(`Replaced ${from} with ${to}`);
    for (const [file, count] of Object.entries(replaced)) console.log(`  ${file}: ${count} place${count === 1 ? '' : 's'}`);
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
