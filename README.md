# Blackboard Date Scheduler

Due dates only. Course QA (SQA, TQA, PSQA, Copilot packs) lives in the Blackboard testing repo.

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

Needs Node 22+ and the Blackboard testing repo on the same computer: the Blackboard connection lives there (`scripts/lib/`), so there's one copy to fix. It's found by itself in the usual folders. If yours is somewhere else, put its folder path in `blackboard-testing-path.txt` here. The QA Chrome window opens by itself; sign in to Blackboard there the first time. No `npm install`.

Double-click **`Preview Dates.cmd`** and type section IDs (`NC621.91.2027W.SD`) or a term code (`2027S`). The result opens when it's done.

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
node cli/redate.mjs --term 2027W --saved                    # redo the check from the last reading, without Blackboard
node cli/redate.mjs NC621.91.2027W.SD --source NC621.91.2026W.SD   # old dates from last term's section
```

For each section it reads the gradebook due dates. It works out the old term (where most dates fall) and the new term (the section's own term). It moves each `Module N` item to module N of the new calendar, keeping its offset (e.g. Monday after a Sunday due day) and its Eastern time. Then it writes:

- `out/<section>_<term>.md`: the preview (old, new, what's in the course now, and the result)
- `out/<section>_<term>.csv`: the same for Excel
- `out/<section>_<term>.plan.json`: only the changes
- `out/<term>_summary.md` (several sections): what to check first, then one line per section

A section already in its new term isn't moved, only checked.

### How it decides what to check

Sections of the same course should agree, so every item is compared with the same item in the course's other sections (`review-core.js`):

| Result | Meaning |
|---|---|
| `check` | Look at it: this section differs from most of the others, still has a placeholder like 2035, is missing a date, or is far from its module's week with nothing to compare. Also a COA with a due date. |
| `change` | The new date differs from what's in the course. |
| `already right` / `looks right` | Nothing to do. |
| `sections differ` (note) | No majority, and not far off. Usually a time each instructor sets, like a live exam. |
| `pattern` | Off its module's week, but the same in the other sections, so probably on purpose. |
| `confirmed` | Off its module's week, but listed in `confirmed.json`. |
| `keep`, `no date` | Placeholders like Final Grade 2030, or no due date. |

For a course with one section, add dates you've confirmed to `confirmed.json` so they stop being flagged. If the date moves later, it's flagged again.

A mistake that every section shares (copied from the master shell) shows as `pattern` or `looks right`, so it still needs the normal QA.

Rules:

- An item with no module number takes its module from its date, if that's within a day of a module due day.
- A course that consistently runs a week off the calendar keeps that shift.
- A course whose dates don't follow the calendar at all is marked "own schedule" and gets one line in the summary.
- TDAC live sections (`.61T` etc.) are skipped, because their dates follow the class day. Use the scheduler page above for those.
- Discussion second due dates and release dates aren't in the gradebook, so they aren't covered.

Tests: `npm test`. One test replays the NC621 2027W hand move (M1 Sun Jan 17 to M15 Fri Apr 23 2027) from its 2026W dates, exactly.
