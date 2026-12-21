import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { testingRepo } from '../cli/blackboard.mjs';

test('a wrong path set by hand gives a clear error', () => {
    assert.throws(() => testingRepo({ BB_TESTING_REPO: '/nope' }), /Can't find an up-to-date Blackboard testing repo/);
});

let repo = null;
try { repo = testingRepo(); } catch {}
test('the testing repo has every function this repo uses', { skip: !repo && 'testing repo not on this computer' }, async () => {
    const load = f => import(pathToFileURL(path.join(repo, f)).href);
    const bb = await load('scripts/lib/bb-api.mjs'), chrome = await load('scripts/lib/chrome.mjs');
    for (const f of ['openApi', 'findCourse', 'searchCourses', 'listTerms', 'termCourses', 'gradebookDates']) assert.equal(typeof bb[f], 'function', f);
    assert.equal(typeof chrome.ensureChrome, 'function');
});
