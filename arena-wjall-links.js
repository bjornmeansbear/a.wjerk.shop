#!/usr/bin/env node
/**
 * arena-wjall-links.js — add a "watch this channel as a slideshow" link to the
 * description of each of your Are.na channels, pointing at Wjall
 * (wjall.wjerk.shop), which plays a channel as a full-screen slideshow.
 *
 * Which channels: ones you own (not group channels), that anyone can see
 * (public or closed; Wjall reads Are.na as a guest, so it can't open private
 * ones), with at least MIN blocks (10 unless you pass --min).
 *
 * The link goes on its own line at the end of the description. Whatever you
 * wrote stays as it is. A channel that already has the current link is
 * skipped, and one with an older form of it (no autoplay) gets it replaced, so
 * running this again only touches channels that are new or out of date.
 *
 * Usage (run by hand, like arena-sync.js; never from build.sh):
 *   node arena-wjall-links.js                  dry run: list what would change
 *   node arena-wjall-links.js --apply          add the link
 *   node arena-wjall-links.js --min 20         a different block cutoff
 *   node arena-wjall-links.js --remove         dry run of taking the links out
 *   node arena-wjall-links.js --remove --apply take them out again
 *
 * Needs ARENA_ACCESS_TOKEN in .env (see lib.js).
 */

import { ARENA_API, arenaToken } from './lib.js';

const ME = 'bjornmeansbear';
const APPLY = process.argv.includes('--apply');
const REMOVE = process.argv.includes('--remove');
const minArg = process.argv.indexOf('--min');
const MIN = minArg > -1 ? Number(process.argv[minArg + 1]) : 10;

// Plays on its own: a new slide every 4 seconds, one at a time (pair=0).
const link = (slug) => `[Watch this channel as a slideshow](https://wjall.wjerk.shop/play?channel=${slug}&advance=timer&seconds=4&pair=0)`;
// Matches the line this script adds, old or current form, for --remove and
// for updating an old link to the current one.
const LINE = /\n*\[Watch this channel as a slideshow\]\(https:\/\/wjall\.wjerk\.shop\/play\?channel=[^)]+\)\s*$/;

const headers = {
  Authorization: `Bearer ${arenaToken()}`,
  'User-Agent': 'a.wjerk.shop arena-wjall-links.js', // Cloudflare rejects requests without one
  'Content-Type': 'application/json',
};

async function call(method, path, body) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${ARENA_API}${path}`, { method, headers, body: body && JSON.stringify(body) });
    if (res.status === 429 && attempt < 5) {
      // Too many requests: wait and try again, a little longer each time.
      await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }
}

async function myChannels() {
  const all = [];
  for (let page = 1; page; ) {
    const body = await call('GET', `/search?query=*&type=Channel&scope=my&per=100&page=${page}`);
    all.push(...body.data);
    page = body.meta?.next_page ?? null;
  }
  return all;
}

const channels = await myChannels();
const todo = [];
for (const c of channels) {
  const desc = c.description?.markdown ?? '';
  const has = LINE.test(desc);
  if (REMOVE) {
    if (has) todo.push({ c, next: desc.replace(LINE, '').trimEnd() || null });
    continue;
  }
  const mine = c.owner?.type === 'User' && c.owner?.slug === ME;
  const visible = c.visibility === 'public' || c.visibility === 'closed';
  const big = (c.counts?.contents ?? 0) >= MIN;
  if (!mine || !visible || !big) continue;
  if (has) {
    const fresh = `${desc.replace(LINE, '').trimEnd()}\n\n${link(c.slug)}`.trimStart();
    if (fresh !== desc) todo.push({ c, next: fresh });
    continue;
  }
  todo.push({ c, next: (desc.trimEnd() ? `${desc.trimEnd()}\n\n` : '') + link(c.slug) });
}

console.log(`${channels.length} channels. ${REMOVE ? 'Links to take out' : `To link or update (yours, public or closed, ${MIN}+ blocks)`}: ${todo.length}`);
for (const { c } of todo) console.log(`  ${String(c.counts?.contents ?? 0).padStart(4)}  ${c.visibility.padEnd(6)}  ${c.slug}`);

if (!APPLY) {
  console.log('\nDry run. Nothing changed. Add --apply to do it.');
} else {
  let n = 0;
  for (const { c, next } of todo) {
    await call('PUT', `/channels/${c.id}`, { description: next });
    n++;
    await new Promise((r) => setTimeout(r, 300)); // stay well under Are.na's rate limit
  }
  console.log(`\n${REMOVE ? 'Removed the link from' : 'Linked'} ${n} channels.`);
}
