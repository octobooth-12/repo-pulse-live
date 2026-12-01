import * as M from './metrics.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = (t) => (Number.isFinite(t) ? `${M.formatDuration(Date.now() - t)} ago` : '');

let cfg = { apiBase: 'https://api.github.com', repo: 'octobooth-12/repo-pulse-live', pollMs: 60_000, mode: 'static' };
try {
  const r = await fetch('config.json', { cache: 'no-store' });
  if (r.ok) cfg = { ...cfg, ...(await r.json()), mode: 'live' };
} catch { /* static hosting (GitHub Pages) */ }
const qs = new URLSearchParams(location.search);
if (qs.get('repo')) cfg.repo = qs.get('repo');
if (qs.get('poll')) cfg.pollMs = Math.max(3000, Number(qs.get('poll')) * 1000);

const repoUrl = `https://github.com/${cfg.repo}`;
const newIssueUrl = `${repoUrl}/issues/new?template=hello.yml`;
$('#repoLink').textContent = cfg.repo;
$('#repoLink').href = repoUrl;
$('#newIssue').href = newIssueUrl;
$('#qr').src = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=0&data=${encodeURIComponent(newIssueUrl)}`;
$('#qr').onerror = () => { $('#qr').style.display = 'none'; };
$('#mode').textContent = cfg.mode === 'live' ? `live proxy · every ${cfg.pollMs / 1000}s` : `static · every ${cfg.pollMs / 1000}s`;

const seen = new Set();
let firstLoad = true;
let lastOk = 0;

async function gh(path) {
  const r = await fetch(cfg.apiBase + path, { headers: { accept: 'application/vnd.github+json' } });
  if (!r.ok) {
    const left = r.headers.get('x-ratelimit-remaining');
    throw new Error(left === '0' ? 'GitHub API rate limit reached — run `npm start` locally for authenticated live mode.' : `GitHub API ${r.status} for ${path}`);
  }
  return r.json();
}

async function load() {
  const R = `/repos/${cfg.repo}`;
  const [issues, comments, reviewComments, pulls, runs] = await Promise.all([
    gh(`${R}/issues?state=all&per_page=100&sort=created&direction=desc`),
    gh(`${R}/issues/comments?per_page=100&sort=created&direction=desc`),
    gh(`${R}/pulls/comments?per_page=100&sort=created&direction=desc`),
    gh(`${R}/pulls?state=all&per_page=50&sort=created&direction=desc`),
    gh(`${R}/actions/runs?per_page=60`).then((d) => d.workflow_runs || []),
  ]);
  return { issues, comments, reviewComments, pulls, runs };
}

function kpi(label, value, sub) {
  return `<div class="kpi"><div class="label">${esc(label)}</div><div class="value">${esc(value)}</div><div class="sub">${sub}</div></div>`;
}

function donut(a, h) {
  const total = a + h, r = 52, C = 2 * Math.PI * r, aLen = total ? (C * a) / total : 0;
  return `<svg viewBox="0 0 140 140" class="donut" role="img" aria-label="${a} agent and ${h} human comments">
    <circle cx="70" cy="70" r="${r}" class="d-h" style="${total ? '' : 'stroke:#30363d'}"/>
    <circle cx="70" cy="70" r="${r}" class="d-a" stroke-dasharray="${aLen} ${C - aLen}" transform="rotate(-90 70 70)"/>
    <text x="70" y="70" class="d-big">${total ? Math.round((100 * a) / total) : 0}%</text>
    <text x="70" y="90" class="d-small">agents</text></svg>`;
}

function timeline({ bucketMs, buckets }) {
  const W = 360, H = 110, gap = 4, bw = W / buckets.length - gap;
  const max = Math.max(1, ...buckets.map((b) => b.agents + b.humans));
  const bars = buckets.map((b, i) => {
    const x = i * (bw + gap), ha = (b.agents / max) * H, hh = (b.humans / max) * H;
    return `<rect x="${x}" y="${H - hh}" width="${bw}" height="${hh}" rx="2" fill="var(--human)"><title>${b.humans} human</title></rect>
      <rect x="${x}" y="${H - hh - ha}" width="${bw}" height="${ha}" rx="2" fill="var(--agent)"><title>${b.agents} agent</title></rect>`;
  }).join('');
  const span = M.formatDuration(bucketMs * buckets.length);
  return `<svg viewBox="0 0 ${W} ${H + 18}" preserveAspectRatio="none">${bars}
    <text x="0" y="${H + 14}" fill="var(--muted)" font-size="11">${span} ago</text>
    <text x="${W}" y="${H + 14}" fill="var(--muted)" font-size="11" text-anchor="end">now · ${M.formatDuration(bucketMs)} buckets</text></svg>`;
}

const ICON = { issue: '🟢', pr: '🔀', comment: '💬', review: '🔍' };
const VERB = { issue: 'opened issue', pr: 'opened PR', comment: 'commented on', review: 'reviewed' };
const who = (login, agent) => `<b>@${esc(login)}</b><span class="tag ${agent ? 'agent' : 'human'}">${agent ? 'AGENT' : 'HUMAN'}</span>`;

function toast(e) {
  const el = document.createElement('div');
  el.className = `toast ${e.agent ? 'agent' : ''}`;
  el.textContent = `${e.agent ? '🤖' : '🎉'} @${e.actor} ${VERB[e.kind]} #${e.number}`;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 6000);
}

function render(d) {
  const now = Date.now();
  const allComments = [...d.comments, ...d.reviewComments];
  const split = M.commentSplit(allComments);
  const pr = M.prLifecycle(d.pulls, d.comments, d.reviewComments, now);
  const ci = M.ciHealth(d.runs);
  const realIssues = d.issues.filter((i) => !i.pull_request);
  const openIssues = realIssues.filter((i) => i.state === 'open').length;
  const lastHour = realIssues.filter((i) => now - Date.parse(i.created_at) < 3_600_000).length;

  $('#kpis').innerHTML = [
    kpi('Agent share of comments', `${Math.round(split.agentShare * 100)}%`, `<span class="tag agent">${split.agents} agents</span> <span class="tag human">${split.humans} humans</span>`),
    kpi('Open issues', openIssues, `+${lastHour} in the last hour · ${realIssues.length} total`),
    kpi('Median PR cycle time', M.formatDuration(pr.summary.medianCycleMs), `first response ${M.formatDuration(pr.summary.medianFirstResponseMs)} · ${pr.summary.merged} merged · ${pr.summary.open} open`),
    kpi('CI success rate', ci.successRate == null ? '—' : `${Math.round(ci.successRate * 100)}%`, `${ci.passed} passed · ${ci.failed} failed · ${ci.running} running`),
  ].join('');

  $('#donut').innerHTML = donut(split.agents, split.humans);
  $('#timeline').innerHTML = timeline(M.commentTimeline(allComments, now));
  $('#authors').innerHTML = M.topAuthors(allComments).map((a) => `<li>@${esc(a.login)} <span class="tag ${a.agent ? 'agent' : 'human'}">${a.count}</span></li>`).join('') || '<li class="empty">No comments yet</li>';

  const feed = M.activityFeed(d.issues, d.comments, d.reviewComments, 30);
  $('#feedCount').textContent = `${feed.length} latest events`;
  $('#feed').innerHTML = feed.map((e) => {
    const fresh = !firstLoad && !seen.has(e.id);
    if (fresh) toast(e);
    return `<li class="${fresh ? 'fresh' : ''}"><span class="ico">${e.agent ? '🤖' : ICON[e.kind]}</span>
      <span class="txt">${who(e.actor, e.agent)} ${VERB[e.kind]} <a href="${esc(e.url)}" target="_blank" rel="noopener">#${e.number}</a><div>${esc(e.text)}</div></span>
      <span class="meta">${ago(e.at)}</span></li>`;
  }).join('') || '<li class="empty">Waiting for the first issue…</li>';
  feed.forEach((e) => seen.add(e.id));

  const maxCycle = Math.max(1, ...pr.items.map((p) => p.cycleMs));
  $('#prs').innerHTML = pr.items.slice(0, 8).map((p) => {
    const w = Math.max(2, (p.cycleMs / maxCycle) * 100);
    const color = p.state === 'merged' ? 'var(--agent)' : p.state === 'closed' ? 'var(--bad)' : 'var(--ok)';
    const tick = p.firstResponseMs != null ? `<b style="left:${(p.firstResponseMs / maxCycle) * 100}%" title="first response ${M.formatDuration(p.firstResponseMs)}"></b>` : '';
    return `<div class="pr"><span class="t"><a href="${esc(p.url)}" target="_blank" rel="noopener">#${p.number}</a> ${esc(p.title)} ${p.byAgent ? '<span class="tag agent">AGENT</span>' : ''}</span>
      <span class="st ${p.state}">${p.state} · ${M.formatDuration(p.cycleMs)}</span>
      <div class="bar"><i style="width:${w}%;background:${color}"></i>${tick}</div></div>`;
  }).join('') || '<div class="empty">No pull requests yet</div>';

  $('#ciBadge').innerHTML = `<span class="badge b-${ci.status}">${ci.status}</span>`;
  $('#runs').innerHTML = ci.recent.map((r) => {
    const cls = r.status !== 'completed' ? 'running' : ['success', 'failure', 'timed_out', 'startup_failure'].includes(r.conclusion) ? r.conclusion : 'other';
    return `<a class="c-${cls}" href="${esc(r.url)}" target="_blank" rel="noopener" title="${esc(r.name)} · ${esc(r.conclusion || r.status)} · ${esc(r.event)} · ${ago(r.createdAt)}"></a>`;
  }).join('') || '<div class="empty" style="grid-column:1/-1">No workflow runs yet</div>';
  $('#workflows').innerHTML = `<tr><th>Workflow</th><th>Pass</th><th>Fail</th><th>Last run</th></tr>` + ci.workflows.map((w) =>
    `<tr><td>${esc(w.name)}</td><td style="color:var(--ok)">${w.passed}</td><td style="color:var(--bad)">${w.failed}</td><td>${esc(w.last.conclusion || w.last.status)} · ${ago(Date.parse(w.last.created_at))}</td></tr>`).join('') +
    `<tr><td colspan="4" class="sub">Median run duration: ${M.formatDuration(ci.medianDurationMs)}</td></tr>`;
  firstLoad = false;
}

async function tick() {
  try {
    render(await load());
    lastOk = Date.now();
    $('#banner').style.display = 'none';
    $('#dot').classList.remove('err');
  } catch (err) {
    $('#banner').textContent = err.message;
    $('#banner').style.display = 'block';
    $('#dot').classList.add('err');
  }
  setTimeout(tick, cfg.pollMs);
}

setInterval(() => { $('#liveText').textContent = lastOk ? `updated ${ago(lastOk)}` : 'connecting…'; }, 1000);
tick();
