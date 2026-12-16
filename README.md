# Blackboard Date Scheduler

Static page (GitHub Pages) that turns a term schedule into module-by-module due dates for Blackboard assignments and discussions.

- `index.html`: the scheduler. Upload the TDACM schedule (.docx or .pdf), pick a section, and get the class date, due date and discussion reply due date for each module. Export to CSV or copy the table.
- `validator.html`: checks a saved Blackboard page (Ctrl+S) against the schedule and flags date or time mismatches per module.
- `scheduler-core.js`: shared parsing and date logic used by both pages.

## Rules it applies

- Modules run weekly from the first class date to the last class date. Skip weeks are left out, and the module count comes from those dates (you can override it).
- Live TDAC sections are due on the class day, 5 minutes before class starts (class at 4:30 PM means due at 4:25 PM ET).
- Asynchronous sections (no class time) default to Sunday 11:59 PM ET.
- Discussion replies are due on the next module's due date. The last module has no next class, so its reply date is one class week later and is marked with `*`.
- A skip date that doesn't fall on the class day is ignored and flagged as a warning.

## Testing locally

```bash
npm install
python3 -m http.server   # then open http://localhost:8000
```

## Next term's due dates (command line, preview only)

Moves a course section's due dates from the term it was copied from to its new term, and shows a before/after preview. **It only reads Blackboard and never changes a course.** The plan it writes (`out/*.plan.json`) is for a later apply step, which isn't built yet.

Needs Node 22+ and the QA Chrome window from the Blackboard testing repo (`Open QA Chrome.cmd`), signed in to Blackboard. No `npm install`.

Double-click **`Preview Dates.cmd`** and type section IDs (`NC621.91.2027W.SD`) or a term code (`2027S`). It opens the `out` folder when done.

### Term calendars: `terms/<code>.json`

One file per term: first Monday, number of modules, due day and time, last-module day, break weeks and holidays. See the top of `term-calendar.js` for every field.

```bash
node cli/terms.mjs list              # every term and its M1..M15 due dates
node cli/terms.mjs show 2027S        # one term, module by module
node cli/terms.mjs sync              # draft files for new terms from Blackboard's term dates
```

`sync` never overwrites a file. Drafts say `"draft": true`: check break weeks, holidays and the last-module day, then delete that line. `2026W` and `2027W` are checked against real sections. The 2025/2026 S and F drafts match every module item in 2026 Spring and 2026 Fall sections.

### Preview the new dates

```bash
node cli/redate.mjs NC621.91.2027W.SD                       # one section
node cli/redate.mjs --term 2027S                            # every section in a term
node cli/redate.mjs --term 2027S --match "^(NR|BIO)"        # some of them
node cli/redate.mjs NC621.91.2027W.SD --source NC621.91.2026W.SD   # old dates from last term's section
```

For each section it reads the gradebook due dates. It works out the old term (where most dates fall) and the new term (the section's own term). It moves each `Module N` item to module N of the new calendar, keeping its offset (e.g. Monday after a Sunday due day) and its Eastern time. Then it writes:

- `out/<section>_<term>.md`: the preview (old, new, what's in the course now, and the result)
- `out/<section>_<term>.csv`: the same for Excel
- `out/<section>_<term>.plan.json`: only the changes
- `out/<term>_summary.md` (several sections): one line per section

Results: `change` (new date differs from what's there), `already right`, `check` (it couldn't place the item safely, so it left it alone), `keep` (placeholder dates like Final Grade 2030).

Rules:

- An item with no module number takes its module from its date, if that's within a day of a module due day.
- A course that consistently runs a week off the calendar keeps that shift.
- A course whose dates don't follow the calendar at all is marked "own schedule".
- TDAC live sections (`.61T` etc.) are skipped, because their dates follow the class day. Use the scheduler page above for those.
- Discussion second due dates and release dates aren't in the gradebook, so they aren't covered.

Tests: `npm test`. One test replays the NC621 2027W hand move (M1 Sun Jan 17 to M15 Fri Apr 23 2027) from its 2026W dates, exactly.
