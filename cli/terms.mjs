#!/usr/bin/env node
// Term calendars (terms/<code>.json).
//
//   node cli/terms.mjs list                  every calendar and its module due dates
//   node cli/terms.mjs show 2027S            one term, module by module
//   node cli/terms.mjs sync [--since 2025]   draft calendars from Blackboard's term dates
//
// sync reads the terms in Blackboard (read-only) and writes a draft file for
// each term that has none yet: start = the Monday of the term's first week,
// modules = whole weeks in the term, due Sunday 11:59 PM ET, last module due
// Friday (the pattern of 2026W and 2027W). Drafts are marked "draft": check
// breaks, holidays and the last-module day before using one. Existing files
// are never overwritten; if Blackboard's dates differ from a file, it says so.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { connect } from './blackboard.mjs';

const require = createRequire(import.meta.url);
const TC = require('../term-calendar.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'terms');
const [cmd = 'list', arg] = process.argv.slice(2);
const flag = k => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : null; };

const load = () => fs.readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')))
  .sort((a, b) => a.start.localeCompare(b.start));
const line = t => { const m = TC.moduleTable(t); return `${t.code.padEnd(6)} ${t.name.padEnd(13)} M1 ${m[0].weekday} ${m[0].date} .. M${m.length} ${m[m.length - 1].weekday} ${m[m.length - 1].date}${t.breaks?.length ? `  breaks: ${t.breaks.map(b => b.weekStart).join(', ')}` : ''}${t.draft ? '  [DRAFT: check it]' : ''}`; };

if (cmd === 'list') {
  for (const t of load()) console.log(line(t));
} else if (cmd === 'show') {
  const t = load().find(x => x.code.toUpperCase() === String(arg).toUpperCase());
  if (!t) { console.log(`No terms/${arg}.json`); process.exit(1); }
  console.log(line(t));
  const errs = TC.checkTerm(t); if (errs.length) console.log('Problems:', errs.join('; '));
  for (const m of TC.moduleTable(t)) console.log(`  Module ${String(m.module).padStart(2)}  ${m.weekday} ${m.date}  ${t.due.time} ET`);
  for (const h of t.holidays || []) console.log(`  Holiday ${h.date} ${h.label}`);
} else if (cmd === 'sync') {
  const since = Number(flag('since') || new Date().getFullYear() - 1);
  let fromBb;
  try {
    const { bb, api } = await connect();
    try { fromBb = await bb.listTerms(api); } finally { await api.close(); }
  } catch (e) { console.log(e.message); process.exit(3); }
  const have = load();
  // Blackboard stores term dates at Pacific midnight; read them as Pacific dates.
  const pDate = iso => TC.toZoned(iso, 'America/Los_Angeles').date;
  let made = 0;
  for (const b of fromBb.filter(x => /^\d{4}[WSFU]$/i.test(x.code || '') && Number(x.code.slice(0, 4)) >= since && x.start && x.end)) {
    const start = pDate(b.start), end = pDate(b.end);
    const monday = TC.addDays(start, -((TC.WD_NAMES.indexOf(TC.weekdayName(start)) + 6) % 7));
    const existing = have.find(t => t.code.toUpperCase() === b.code.toUpperCase());
    if (existing) {
      if (existing.start !== monday || existing.end !== end) console.log(`${b.code}: Blackboard says ${monday} to ${end}, terms/${b.code}.json has ${existing.start} to ${existing.end}. Check which is right.`);
      continue;
    }
    const weeks = Math.round((TC.diffDays(end, monday) + 1) / 7);
    const t = { code: b.code, name: b.name, start: monday, end, modules: Math.min(weeks, 15), timeZone: 'America/New_York',
      due: { weekday: 'Sun', time: '23:59' }, lastModule: { weekday: 'Fri' }, breaks: [], holidays: [],
      draft: true, source: `Draft from Blackboard term ${b.id} (${start} to ${end}, ${weeks} weeks). Check breaks, holidays and the last-module day, then remove "draft".` };
    if (weeks > 15) t.source += ` The term has ${weeks} weeks for 15 modules: add the break week(s).`;
    fs.writeFileSync(path.join(DIR, `${b.code}.json`), JSON.stringify(t, null, 2) + '\n');
    console.log(`made terms/${b.code}.json (draft): ${line(t)}`);
    made++;
  }
  console.log(`${made} draft calendar(s) made. Existing files were left alone.`);
} else {
  console.log('Usage: node cli/terms.mjs list | show <code> | sync [--since 2025]');
}
