import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../docs/metrics.js';

const u = (login, type = 'User') => ({ login, type });
const T0 = Date.parse('2026-12-01T10:00:00Z');
const iso = (mins) => new Date(T0 + mins * 60_000).toISOString();

test('isAgent detects bots, [bot] suffixes and known agent logins', () => {
  assert.equal(M.isAgent(u('github-actions[bot]', 'Bot')), true);
  assert.equal(M.isAgent(u('Copilot')), true);
  assert.equal(M.isAgent(u('renovate[bot]')), true);
  assert.equal(M.isAgent(u('octocat')), false);
  assert.equal(M.isAgent(null), false);
});

test('commentSplit and timeline count agents vs humans', () => {
  const comments = [
    { user: u('octocat'), created_at: iso(0) },
    { user: u('github-actions[bot]', 'Bot'), created_at: iso(1) },
    { user: u('Copilot', 'Bot'), created_at: iso(30) },
  ];
  assert.deepEqual(M.commentSplit(comments), { agents: 2, humans: 1, total: 3, agentShare: 2 / 3 });
  const tl = M.commentTimeline(comments, T0 + 40 * 60_000, 12);
  assert.equal(tl.bucketMs, 5 * 60_000);
  const sum = tl.buckets.reduce((a, b) => ({ agents: a.agents + b.agents, humans: a.humans + b.humans }), { agents: 0, humans: 0 });
  assert.deepEqual(sum, { agents: 2, humans: 1 });
});

test('prLifecycle measures cycle time and first non-author response', () => {
  const pulls = [
    { number: 1, title: 'a', user: u('octocat'), state: 'closed', created_at: iso(0), merged_at: iso(60), closed_at: iso(60) },
    { number: 2, title: 'b', user: u('Copilot', 'Bot'), state: 'open', created_at: iso(0), merged_at: null, closed_at: null },
  ];
  const comments = [
    { issue_url: 'https://api.github.com/repos/o/r/issues/1', user: u('octocat'), created_at: iso(5) },
    { issue_url: 'https://api.github.com/repos/o/r/issues/1', user: u('hubot'), created_at: iso(10) },
  ];
  const review = [{ pull_request_url: 'https://api.github.com/repos/o/r/pulls/2', user: u('octocat'), created_at: iso(20) }];
  const { items, summary } = M.prLifecycle(pulls, comments, review, T0 + 90 * 60_000);
  assert.equal(items[0].state, 'merged');
  assert.equal(items[0].cycleMs, 60 * 60_000);
  assert.equal(items[0].firstResponseMs, 10 * 60_000);
  assert.equal(items[1].cycleMs, 90 * 60_000);
  assert.equal(items[1].firstResponseMs, 20 * 60_000);
  assert.equal(summary.medianCycleMs, 60 * 60_000);
  assert.equal(summary.agentAuthored, 1);
  assert.equal(summary.open, 1);
});

test('ciHealth ignores skipped runs and grades success rate', () => {
  const run = (conclusion, status = 'completed') => ({ name: 'CI', status, conclusion, created_at: iso(0), run_started_at: iso(0), updated_at: iso(2) });
  const ci = M.ciHealth([run('success'), run('success'), run('failure'), run('skipped'), run(null, 'in_progress')]);
  assert.equal(ci.passed, 2);
  assert.equal(ci.failed, 1);
  assert.equal(ci.running, 1);
  assert.equal(ci.status, 'failing');
  assert.equal(ci.medianDurationMs, 2 * 60_000);
  assert.equal(M.ciHealth([]).status, 'unknown');
});

test('activityFeed merges issues and comments newest first', () => {
  const feed = M.activityFeed(
    [{ id: 1, number: 7, title: 'Hello **world**', user: u('octocat'), created_at: iso(0), html_url: 'x' }],
    [{ id: 2, issue_url: '.../issues/7', body: 'hi', user: u('github-actions[bot]', 'Bot'), created_at: iso(1), html_url: 'y' }],
  );
  assert.deepEqual(feed.map((e) => [e.kind, e.agent, e.number]), [['comment', true, 7], ['issue', false, 7]]);
  assert.equal(feed[1].text, 'Hello world');
});

test('formatDuration is human friendly', () => {
  assert.equal(M.formatDuration(null), '—');
  assert.equal(M.formatDuration(45_000), '45s');
  assert.equal(M.formatDuration(5 * 60_000), '5m');
  assert.equal(M.formatDuration(3 * 3_600_000), '3.0h');
  assert.equal(M.formatDuration(3 * 86_400_000), '3.0d');
});
