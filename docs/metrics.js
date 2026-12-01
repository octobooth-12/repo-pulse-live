// Pure metric helpers shared by the browser dashboard and the Node tests.
export const AGENT_LOGINS = new Set([
  'copilot', 'copilot-swe-agent', 'copilot-pull-request-reviewer',
  'github-actions', 'dependabot', 'renovate',
]);

export function isAgent(user) {
  if (!user) return false;
  const login = String(user.login || '').toLowerCase();
  return user.type === 'Bot' || login.endsWith('[bot]') || AGENT_LOGINS.has(login);
}

export function median(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function formatDuration(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = ms / 3_600_000;
  if (h < 48) return `${h < 10 ? h.toFixed(1) : Math.round(h)}h`;
  return `${(ms / 86_400_000).toFixed(1)}d`;
}

export const numFromUrl = (u) => Number(String(u || '').split('/').pop());

export function commentSplit(comments = []) {
  let agents = 0, humans = 0;
  for (const c of comments) isAgent(c.user) ? agents++ : humans++;
  const total = agents + humans;
  return { agents, humans, total, agentShare: total ? agents / total : 0 };
}

const STEPS = [5, 15, 60, 360, 1440, 10080].map((m) => m * 60_000);

export function commentTimeline(comments = [], now = Date.now(), bucketCount = 12) {
  const times = comments.map((c) => Date.parse(c.created_at)).filter(Number.isFinite);
  const oldest = times.length ? Math.min(...times) : now;
  const span = Math.max(now - oldest, 1);
  const bucketMs = STEPS.find((s) => s * bucketCount >= span) ?? STEPS.at(-1);
  const start = now - bucketMs * bucketCount;
  const buckets = Array.from({ length: bucketCount }, (_, i) => ({ start: start + i * bucketMs, agents: 0, humans: 0 }));
  for (const c of comments) {
    const t = Date.parse(c.created_at);
    if (!(t >= start) || t > now + 60_000) continue;
    const i = Math.min(bucketCount - 1, Math.floor((t - start) / bucketMs));
    buckets[i][isAgent(c.user) ? 'agents' : 'humans']++;
  }
  return { bucketMs, buckets };
}

export function topAuthors(comments = [], limit = 6) {
  const by = new Map();
  for (const c of comments) {
    const login = c.user?.login || 'ghost';
    const e = by.get(login) || { login, agent: isAgent(c.user), count: 0 };
    e.count++;
    by.set(login, e);
  }
  return [...by.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

export function prLifecycle(pulls = [], issueComments = [], reviewComments = [], now = Date.now()) {
  const responses = new Map();
  const add = (n, c) => (responses.get(n) || responses.set(n, []).get(n)).push(c);
  issueComments.forEach((c) => add(numFromUrl(c.issue_url), c));
  reviewComments.forEach((c) => add(numFromUrl(c.pull_request_url), c));

  const items = pulls.map((pr) => {
    const created = Date.parse(pr.created_at);
    const end = pr.merged_at ? Date.parse(pr.merged_at) : pr.closed_at ? Date.parse(pr.closed_at) : now;
    const first = (responses.get(pr.number) || [])
      .filter((c) => c.user?.login !== pr.user?.login)
      .map((c) => Date.parse(c.created_at))
      .filter((t) => t >= created)
      .sort((a, b) => a - b)[0];
    return {
      number: pr.number,
      title: pr.title,
      url: pr.html_url,
      author: pr.user?.login,
      byAgent: isAgent(pr.user),
      state: pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : pr.draft ? 'draft' : 'open',
      createdAt: created,
      cycleMs: end - created,
      firstResponseMs: first != null ? first - created : null,
    };
  });
  const merged = items.filter((i) => i.state === 'merged');
  return {
    items,
    summary: {
      total: items.length,
      open: items.filter((i) => i.state === 'open' || i.state === 'draft').length,
      merged: merged.length,
      agentAuthored: items.filter((i) => i.byAgent).length,
      medianCycleMs: median(merged.map((i) => i.cycleMs)),
      medianFirstResponseMs: median(items.map((i) => i.firstResponseMs).filter((v) => v != null)),
    },
  };
}

const FAIL = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

export function ciHealth(runs = []) {
  const done = runs.filter((r) => r.status === 'completed');
  const passed = done.filter((r) => r.conclusion === 'success').length;
  const failed = done.filter((r) => FAIL.has(r.conclusion)).length;
  const durations = done
    .filter((r) => r.conclusion === 'success' || FAIL.has(r.conclusion))
    .map((r) => Date.parse(r.updated_at) - Date.parse(r.run_started_at || r.created_at));
  const byWorkflow = new Map();
  for (const r of runs) {
    const w = byWorkflow.get(r.name) || { name: r.name, passed: 0, failed: 0, last: r };
    if (r.conclusion === 'success') w.passed++;
    else if (FAIL.has(r.conclusion)) w.failed++;
    byWorkflow.set(r.name, w);
  }
  const successRate = passed + failed ? passed / (passed + failed) : null;
  const status = successRate == null ? 'unknown' : successRate >= 0.9 ? 'healthy' : successRate >= 0.7 ? 'degraded' : 'failing';
  return {
    passed, failed, status, successRate,
    running: runs.filter((r) => r.status !== 'completed').length,
    medianDurationMs: median(durations),
    workflows: [...byWorkflow.values()],
    recent: runs.slice(0, 40).map((r) => ({
      id: r.id, name: r.name, status: r.status, conclusion: r.conclusion,
      url: r.html_url, event: r.event, branch: r.head_branch, createdAt: Date.parse(r.created_at),
    })),
  };
}

const snippet = (s, n = 110) => {
  const t = String(s || '').replace(/[`*_>#\[\]]/g, '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function activityFeed(issues = [], comments = [], reviewComments = [], limit = 25) {
  const ev = [];
  for (const i of issues) {
    ev.push({ id: `i${i.id}`, kind: i.pull_request ? 'pr' : 'issue', actor: i.user?.login, agent: isAgent(i.user),
      text: snippet(i.title), number: i.number, url: i.html_url, at: Date.parse(i.created_at) });
  }
  for (const c of comments) {
    ev.push({ id: `c${c.id}`, kind: 'comment', actor: c.user?.login, agent: isAgent(c.user),
      text: snippet(c.body), number: numFromUrl(c.issue_url), url: c.html_url, at: Date.parse(c.created_at) });
  }
  for (const c of reviewComments) {
    ev.push({ id: `r${c.id}`, kind: 'review', actor: c.user?.login, agent: isAgent(c.user),
      text: snippet(c.body), number: numFromUrl(c.pull_request_url), url: c.html_url, at: Date.parse(c.created_at) });
  }
  return ev.sort((a, b) => b.at - a.at).slice(0, limit);
}
