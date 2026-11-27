// page.mjs: the dashboard. It imports the same model.mjs main.ts ran, refits it on the raw snapshot in
// data.js, and checks its own rows against the values main.ts wrote to board.json before showing them.
import { buildRadar, boardRows, digest, economics, farmPlan, features, GROUPS, NUMERIC, PLAN, RISK_RATE, HORIZON, TERM_LABEL, VERSION, usd } from './model.mjs';

const input = window.RADAR_INPUT;
const R = buildRadar(input.snapshot);
const rows = R.rows;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const pct = (v, d = 0) => `${(v * 100).toFixed(d)}%`;
const x2 = (v) => `×${v >= 0.1 ? v.toFixed(2) : v.toPrecision(2)}`;
const signed = (v) => `${v < 0 ? '−' : '+'}${usd(Math.abs(v))}`;
const ageText = (r) => (r.ageKnown ? (r.years < 1 ? `${Math.round(r.years * 365)} d` : `${r.years.toFixed(1)} yr`) : 'unknown');
const TIER = { watch: 'Watchlist', offlist: 'Off-list', early: 'Early' };
const bySlug = new Map(input.snapshot.protocols.map((p) => [p.slug, p]));
const proto = (r) => bySlug.get(r.slug);
const card = (k, big, sub) => `<div class="kpi"><div class="k">${k}</div><div class="big">${big}</div><div class="sub">${sub}</div></div>`;
const mini = (head, body) => `<table class="mini"><tr>${head.map((h) => `<th${h.startsWith('#') ? ' class="num"' : ''}>${h.replace('#', '')}</th>`).join('')}</tr>${body}</table>`;

// == the integrity strip: this page's recomputation against board.json
function checkAgainstBoard() {
  const written = new Map(input.values.map(([slug, v], i) => [slug, { v, rank: i + 1 }]));
  const same = rows.filter((r) => written.get(r.slug)?.v === r.implied && written.get(r.slug)?.rank === r.rank).length;
  const seal = digest(boardRows(R));
  const covered = input.snapshot.watchlist.filter((s) => rows.some((r) => r.slug === s)).length;
  const accounted = Object.values(R.counts).reduce((a, b) => a + b, 0);
  return [
    [same === rows.length && written.size === rows.length, `this table = board.json: ${same}/${rows.length} rows recomputed here`],
    [seal === input.digest, `digest ${seal} = main.ts ${input.digest}`],
    [rows.every((r, i) => i === 0 || r.implied <= rows[i - 1].implied), `ranks 1–${rows.length}, values never rise`],
    [covered === R.watchSize, `watchlist ${covered}/${R.watchSize} ranked`],
    [accounted === R.total, `${accounted}/${R.total} protocols accounted`],
    [!R.value.placebo.kept, 'placebo term rejected'],
  ];
}
const checks = checkAgainstBoard();
const checkStrip = () => `<section class="checks">${checks.map(([ok, t]) => `<span class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${esc(t)}</span>`).join('')}</section>`;

// == state, kept in the address so every view can be linked
const S = { tab: 'board', tier: 'all', verdict: 'all', cat: '', chain: '', q: '', sort: 'rank', dir: 1, dep: 'plan', share: PLAN.dropShare, sum: 'show', p: '' };
const DEFAULTS = { ...S };
function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  for (const k of Object.keys(S)) S[k] = h.has(k) ? (typeof DEFAULTS[k] === 'number' ? Number(h.get(k)) : h.get(k)) : k === 'p' ? '' : S[k];
}
function writeHash() {
  const h = new URLSearchParams();
  for (const [k, v] of Object.entries(S)) if (v !== DEFAULTS[k]) h.set(k, v);
  history.replaceState(null, '', `#${h}`);
}
const econ = (r) => economics(r, S.dep === 'plan' ? r.plan : Number(S.dep), S.share);

// == the value model as text
const valueTerms = () => NUMERIC.filter((t) => R.value.kept.includes(t)).map((t, j) => ({ t, b: R.valueFit.beta[1 + j] }));
/** The fitted formula; given a row, its own term values and category effect are written in. */
function formulaText(r) {
  const b0 = R.valueFit.beta[0], f = r && features(proto(r), R.asOf, R.ageFill);
  let fixed = b0;
  const parts = valueTerms().map(({ t, b }) => { if (f) fixed += b * f[t]; return `${b < 0 ? '−' : '+'} ${Math.abs(b).toFixed(3)} × ${f ? f[t].toFixed(2) : TERM_LABEL[t]}`; });
  const cat = !R.value.kept.includes('category') ? '' : f ? ` ${Math.log10(r.ifLaunch / r.tvl) - fixed < 0 ? '−' : '+'} ${Math.abs(Math.log10(r.ifLaunch / r.tvl) - fixed).toFixed(3)} (${esc(r.category)} effect)` : ' + category effect';
  return `log10(cap / TVL) = ${b0.toFixed(3)} ${parts.join(' ')}${cat}`;
}
const multipleAt = (tvl) => 10 ** (R.valueFit.beta[0] + valueTerms().reduce((s, { t, b }) => s + (t === 'size' ? b * (Math.log10(tvl) - 8) : 0), 0));

// == summary, accounting and evidence
function kpis() {
  const v = R.value, o = R.odds, h = R.honesty, counts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
  rows.forEach((r) => { counts[econ(r).verdict]++; });
  return `<section class="kpis">
    ${card('Ranked, no token recorded', `${rows.length}`, `${R.counts.watch} watchlist · ${R.counts.offlist} off-list · ${R.counts.early} early (&lt; ${usd(R.floor)})`)}
    ${card('Value miss, held out', `${x2(v.wf)} <small>vs ${x2(v.flat.wf)} flat</small>`, `walk-forward; leave-one-out ${x2(v.loo)} vs ${x2(v.flat.loo)}, on ${R.comps.length} traded token families`)}
    ${card('Is the range honest?', `${pct(h.wfMid)} · ${pct(h.wfWide)}`, 'newer caps inside P25–P75 · P10–P90 (stated 50% · 80%), walk-forward')}
    ${card('Launch odds vs base rate', `${o.wf.toFixed(3)} <small>vs ${o.steps[0].wf.toFixed(3)}</small>`, `Brier, walk-forward on ${R.peers.length} peers; 10-fold ${o.cv.toFixed(3)}`)}
    ${card('Worth farming', `${counts.FARM} <small>of ${rows.length}</small>`, `${counts.MARGINAL} marginal · ${counts.SKIP} skip, net of fees and risk`)}
  </section>
  <p class="formula"><b>Implied value</b> = value if a token launches (TVL × the multiple the snapshot's ${R.comps.length} traded token families fit for its size${R.value.kept.includes('category') ? ' and category' : ''}) × the chance of a token within ${HORIZON} year, from the peers' record by no-token age, TVL, 7-day growth and category × a family factor. Each fitted term is kept only if two held-out tests agree. Family factor, counted not fitted: of the snapshot's ${R.family.families} name families, ${pct(R.family.pParent)} record a token and ${pct(R.family.pSecond)} of those a second one, so a row whose sibling or own chain has a token keeps ×${R.family.pSecond.toFixed(2)}, an off-list row (filed under a parent) ×${(1 - R.family.pParent + R.family.pParent * R.family.pSecond).toFixed(2)}.</p>`;
}
function accounting() {
  const g = Object.keys(GROUPS);
  return `<section class="panel"><h2>Protocol accounting <small>all ${R.total} snapshot protocols, each in exactly one group</small></h2><div class="bar">${g.map((k) => `<i class="g-${k}" style="flex:${R.counts[k]}"></i>`).join('')}</div>
  <div class="legend">${g.map((k) => `<span><i class="g-${k}"></i>${esc(GROUPS[k][0])} <b>${R.counts[k]}</b>${k === 'trades' ? ` (${R.comps.length} token families)` : ''}</span>`).join('')}</div></section>`;
}
function plot(xr, yr) {
  const W = 360, H = 200, X = (v) => 32 + ((v - xr[0]) / (xr[1] - xr[0])) * (W - 40), Y = (v) => H - 20 - ((v - yr[0]) / (yr[1] - yr[0])) * (H - 30);
  return { X, Y, svg: (body, ticks) => `<svg viewBox="0 0 ${W} ${H}" class="curve">${ticks}${body}</svg>` };
}
function sizeCurveSvg() {
  const { X, Y, svg } = plot([5.5, 10.5], [4.5, 11]);
  const dots = (list, x, y, cls) => list.map((d) => `<circle cx="${X(x(d)).toFixed(1)}" cy="${Y(y(d)).toFixed(1)}" r="2.4" class="${cls}"/>`).join('');
  const ticks = [6, 7, 8, 9, 10].map((v) => `<text x="${X(v) - 12}" y="196">$10^${v}</text>`).join('') + [5, 7, 9, 11].map((v) => `<text x="2" y="${Y(v) + 3}">10^${v}</text>`).join('');
  return svg(dots(R.comps, (c) => Math.log10(c.p.tvl_usd), (c) => Math.log10(c.p.mcap_usd), 'dot-c') + dots(rows, (r) => Math.log10(r.tvl), (r) => Math.log10(r.ifLaunch), 'dot-r'), ticks)
    + '<div class="legend small"><span><i class="dot-c"></i>traded families: TVL vs market cap</span><span><i class="dot-r"></i>ranked rows: value if a token launches</span></div>';
}
/** The peers' record by age for a median-size, flat-growth protocol: F(age) and the 1-year launch odds it implies. */
function oddsCurveSvg() {
  const { X, Y, svg } = plot([0, 5], [0, 1]), F = (a) => R.odds.model.F({ f: { size: 0, growth: 0, reach: 0, age: Math.log(a + 0.25) } });
  const path = (fn) => Array.from({ length: 51 }, (_, i) => i / 10).map((a, i) => `${i ? 'L' : 'M'}${X(a).toFixed(1)},${Y(fn(a)).toFixed(1)}`).join('');
  const ticks = [0, 1, 2, 3, 4, 5].map((v) => `<text x="${X(v) - 4}" y="196">${v}y</text>`).join('') + [0, 0.5, 1].map((v) => `<text x="2" y="${Y(v) + 3}">${pct(v)}</text>`).join('');
  return svg(`<path d="${path(F)}" class="ln-f"/><path d="${path((a) => (F(a + HORIZON) - F(a)) / (1 - F(a)))}" class="ln-o"/>`, ticks)
    + '<div class="legend small"><span><i class="dot-c"></i>F(age): peers with a token by that age</span><span><i class="dot-r"></i>odds of one in the next year, none so far</span></div>';
}
function evidence() {
  const v = R.value, o = R.odds, h = R.honesty;
  const status = (s, i, base) => `<td class="${i === 0 ? '' : s.kept ? 'kept' : 'drop'}">${i === 0 ? base : s.kept ? 'kept' : s.placebo ? 'rejected, as it must be' : 'tested, not kept'}</td>`;
  const vt = [...v.steps, { ...v.placebo, placebo: true }].map((s, i) => `<tr><td>${i ? '+ ' : ''}${esc(s.term)}</td><td>${x2(s.loo)}</td><td>${x2(s.wf)}</td>${status(s, i, 'baseline')}</tr>`).join('');
  const ot = o.steps.map((s, i) => `<tr><td>${i ? '+ ' : ''}${esc(s.term)}</td><td>${s.cv.toFixed(3)}</td><td>${s.wf.toFixed(3)}</td>${status(s, i, `base ${pct(o.baseRate)}`)}</tr>`).join('');
  return `<section class="panel"><h2>Out-of-sample evidence <small>a term stays only if it lowers the held-out miss in both tests</small></h2><div class="cols3">
   <div><h3>Value if a token launches <small>typical miss, ${R.comps.length} token families</small></h3>${mini(['term', 'leave-one-out', 'walk-forward', ''], vt)}
    <p class="note">${formulaText()}, Huber-weighted, categories shrunk by 8 pseudo-comps. At the base, a $1B protocol prices at ${x2(multipleAt(1e9))} its TVL, $100M at ${x2(multipleAt(1e8))}, $10M at ${x2(multipleAt(1e7))}: smaller ones trade richer. One comp per token family; a family led by a versioned release is left out.</p></div>
   <div><h3>Launch odds <small>Brier score, ${R.peers.length} peers with a listing date</small></h3>${mini(['term', '10-fold', 'walk-forward', ''], ot)}
    ${oddsCurveSvg()}<p class="note">A protocol at age a with no token gets (F(a+1) − F(a)) / (1 − F(a)). Fast 7-day growth marks young protocols, which record a token less often, so it lowers the odds.</p></div>
   <div><h3>Size curve <small>log10 market cap against log10 TVL</small></h3>${sizeCurveSvg()}
    ${mini(['printed range holds?', `${h.n} newer tokens`], `<tr><td>inside P25–P75, stated 50%</td><td>${pct(h.wfMid)}</td></tr><tr><td>inside P10–P90, stated 80%</td><td>${pct(h.wfWide)}</td></tr><tr><td>within 3× of the model</td><td>${pct(h.within3)}</td></tr>`)}</div>
  </div></section>`;
}
/** The traded side, kept apart from the board: the market's own caps, which the value model is fitted on. */
function tradedTable() {
  const body = [...R.comps].sort((a, b) => b.p.tvl_usd - a.p.tvl_usd).slice(0, 16).map((c) => { const m = 10 ** R.valueFit(c); return `<tr><td>${esc(c.p.name)} <small>${esc(c.p.symbol ?? '')}${c.members > 1 ? ` · ${c.members} listings` : ''}</small></td><td>${esc(c.cat)}</td><td class="num">${usd(c.p.tvl_usd)}</td><td class="num">${usd(c.p.mcap_usd)}</td><td class="num">${x2(c.p.mcap_usd / c.p.tvl_usd)}</td><td class="num">${x2((c.p.mcap_usd / c.p.tvl_usd) / m)}</td></tr>`; }).join('');
  return `<section class="panel"><h2>Token already trades <small>never ranked: the market prices them (16 largest of ${R.comps.length})</small></h2>${mini(['token family', 'category', '#TVL', '#market cap', '#cap / TVL', '#real ÷ model'], body)}</section>`;
}

// == the board
const SORTS = { rank: (r) => r.rank, name: (r) => r.name.toLowerCase(), tvl: (r) => r.tvl, change7d: (r) => r.change7d ?? -1e9, years: (r) => r.years ?? R.ageFill, odds: (r) => r.odds, ifLaunch: (r) => r.ifLaunch, implied: (r) => r.implied, net: (r) => econ(r).net, perHour: (r) => econ(r).perHour };
function visibleRows() {
  const q = S.q.trim().toLowerCase(), key = SORTS[S.sort] ?? SORTS.rank;
  return rows.filter((r) => (S.tier === 'all' || r.group === S.tier) && (S.verdict === 'all' || econ(r).verdict === S.verdict) && (!S.cat || r.category === S.cat) && (!S.chain || r.chains.includes(S.chain)) && (!q || `${r.name} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q)))
    .sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : a.rank - b.rank) * S.dir; });
}
function controls() {
  const chip = (k, v, label, n) => `<button class="chip${S[k] === v ? ' on' : ''}" data-k="${k}" data-v="${v}">${label}${n === undefined ? '' : ` <b>${n}</b>`}</button>`;
  const vn = (v) => rows.filter((r) => econ(r).verdict === v).length, cc = {};
  rows.forEach((r) => r.chains.forEach((c) => { cc[c] = (cc[c] ?? 0) + 1; }));
  const sel = (k, opts, all) => `<select data-k="${k}"><option value="">${all}</option>${opts.map((o) => `<option${S[k] === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  const pick = (k, opts) => `<select data-k="${k}">${opts.map(([v, l]) => `<option value="${v}"${String(S[k]) === String(v) ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  return `<section class="controls">
   <div class="group">${chip('tier', 'all', 'All', rows.length)}${chip('tier', 'watch', 'Watchlist', R.counts.watch)}${chip('tier', 'offlist', 'Off-list', R.counts.offlist)}${chip('tier', 'early', 'Early', R.counts.early)}</div>
   <div class="group">${chip('verdict', 'all', 'Any verdict')}${chip('verdict', 'FARM', 'Farm', vn('FARM'))}${chip('verdict', 'MARGINAL', 'Marginal', vn('MARGINAL'))}${chip('verdict', 'SKIP', 'Skip', vn('SKIP'))}</div>
   <label>Deposit ${pick('dep', [['plan', 'plan size'], ['1000', '$1K'], ['10000', '$10K'], ['50000', '$50K']])}</label>
   <label>Drop share ${pick('share', [[0.035, '3.5%'], [0.07, '7.0%'], [0.14, '14.0%']])}</label>
   <div class="group grow"><input data-k="q" placeholder="Search name, chain, category" value="${esc(S.q)}">${sel('cat', [...new Set(rows.map((r) => r.category))].sort(), 'All categories')}${sel('chain', Object.keys(cc).sort((a, b) => cc[b] - cc[a] || a.localeCompare(b)).slice(0, 40), 'All chains')}<button class="chip" data-reset>Reset</button><button class="chip" data-export="csv">CSV</button><button class="chip" data-export="json">JSON</button><button class="chip" data-k="sum" data-v="${S.sum === 'hide' ? 'show' : 'hide'}">${S.sum === 'hide' ? 'Show summary' : 'Hide summary'}</button></div>
  </section>`;
}
function table(list) {
  const th = (k, label, cls = '') => `<th class="${cls}${S.sort === k ? ' sorted' : ''}" data-sort="${k}">${label}${S.sort === k ? (S.dir > 0 ? ' ↑' : ' ↓') : ''}</th>`;
  const top = Math.log10(rows[0].range.p75 * 1.5), bottom = Math.log10(rows[rows.length - 1].range.p25 / 1.5), L = (v) => ((Math.log10(v) - bottom) / (top - bottom)) * 100;
  const body = list.map((r) => {
    const e = econ(r);
    return `<tr data-p="${esc(r.slug)}"><td class="num rank">${r.rank}<small>${r.rankRange[0]}–${r.rankRange[1]}</small></td>
     <td><a href="#p=${encodeURIComponent(r.slug)}" class="pname">${esc(r.name)}</a> <span class="tag t-${r.group}">${TIER[r.group]}</span>${r.kin < 1 ? ` <span class="tag kin" title="${esc(r.kinWhy)}">family ×${r.kin.toFixed(2)}</span>` : ''}<small class="sub">${esc(r.category)} · ${esc(r.chains[0] ?? '—')}${r.chains.length > 1 ? ` +${r.chains.length - 1}` : ''}</small></td>
     <td class="num">${usd(r.tvl)}</td><td class="num ${(r.change7d ?? 0) < 0 ? 'neg' : 'pos'}">${r.change7d === null ? '—' : `${r.change7d > 0 ? '+' : ''}${r.change7d.toFixed(1)}%`}</td><td class="num">${ageText(r)}</td>
     <td class="num"><span class="odds"><i style="width:${pct(r.odds)}"></i></span>${pct(r.odds)}</td><td class="num">${usd(r.ifLaunch)}</td>
     <td class="num implied"><b>${usd(r.implied)}</b><span class="rng"><i style="left:${L(r.range.p25).toFixed(1)}%;width:${(L(r.range.p75) - L(r.range.p25)).toFixed(1)}%"></i><em style="left:${L(r.implied).toFixed(1)}%"></em></span><small>${usd(r.range.p25)}–${usd(r.range.p75)}</small></td>
     <td><span class="v v-${e.verdict}">${e.verdict}</span> <b class="${e.net < 0 ? 'neg' : 'pos'}">${signed(e.net)}</b><small class="sub">${usd(e.deposit)} in · ${usd(e.fees + e.risk)} fees+risk</small></td>
     <td class="num ${e.perHour < 0 ? 'neg' : ''}">${signed(e.perHour)}</td></tr>`;
  }).join('');
  return `<section class="panel tablewrap"><div class="tablehead"><span>${list.length} of ${rows.length} rows · ${usd(list.reduce((s, r) => s + r.tvl, 0))} TVL · ${usd(list.reduce((s, r) => s + r.implied, 0))} implied</span><span>click a column to sort, a row to open its plan</span></div>
  <table class="board"><thead><tr>${th('rank', '# · range', 'num')}${th('name', 'Protocol')}${th('tvl', 'TVL', 'num')}${th('change7d', '7d', 'num')}${th('years', 'No-token age', 'num')}${th('odds', `Odds ${HORIZON}y`, 'num')}${th('ifLaunch', 'If it launches', 'num')}${th('implied', 'Implied value · P25–P75', 'num')}${th('net', 'Verdict · net')}${th('perHour', 'Net / hour', 'num')}</tr></thead><tbody>${body || '<tr><td colspan="10" class="empty">No protocol matches these filters.</td></tr>'}</tbody></table></section>`;
}

/** Where to start: the best net per hour at the chosen deposit and drop share. Big rows pay little per dollar: their drop splits over a huge TVL. */
function bestFarms() {
  const top = rows.map((r) => ({ r, e: econ(r) })).filter((x) => x.e.verdict === 'FARM').sort((a, b) => b.e.perHour - a.e.perHour).slice(0, 5);
  return `<p class="start"><b>Start here</b> ${top.map(({ r, e }) => `<a href="#p=${encodeURIComponent(r.slug)}">${esc(r.name)}</a> <small>#${r.rank} · ${signed(e.net)} · ${signed(e.perHour)}/h</small>`).join(' · ') || 'no FARM row at these settings'} <small>— the top rows pay little per dollar: a drop is split over their whole TVL.</small></p>`;
}
/** The visible rows as CSV or JSON, made in the page (no network). */
function download(kind) {
  const list = visibleRows().map((r) => { const e = econ(r); return { rank: r.rank, slug: r.slug, name: r.name, tier: r.group, category: r.category, tvl_usd: r.tvl, implied_value_usd: r.implied, value_if_launch_usd: Math.round(r.ifLaunch), odds_1y: +r.odds.toFixed(4), family_factor: +r.kin.toFixed(4), verdict: e.verdict, deposit_usd: e.deposit, net_usd: Math.round(e.net) }; });
  const cell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
  const body = kind === 'json' ? JSON.stringify(list, null, 1) : [Object.keys(list[0] ?? {}).join(','), ...list.map((o) => Object.values(o).map(cell).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: kind === 'json' ? 'application/json' : 'text/csv' }));
  a.download = `premint-radar-${R.asOf}.${kind}`;
  a.click();
}

// == the detail view
function nearestPeers(r) {
  const lt = Math.log10(r.tvl);
  return [...R.comps].sort((a, b) => (a.cat === r.category ? 0 : 1) - (b.cat === r.category ? 0 : 1) || Math.abs(Math.log10(a.p.tvl_usd) - lt) - Math.abs(Math.log10(b.p.tvl_usd) - lt)).slice(0, 7)
    .map((c) => { const real = c.p.mcap_usd / c.p.tvl_usd; return `<tr><td>${esc(c.p.name)} <small>${esc(c.p.symbol ?? '')}</small></td><td>${esc(c.cat)}</td><td class="num">${usd(c.p.tvl_usd)}</td><td class="num">${usd(c.p.mcap_usd)}</td><td class="num">${x2(real)}</td><td class="num">${x2(real / 10 ** R.valueFit(c))}</td></tr>`; }).join('');
}
function detail(r) {
  const e = econ(r), steps = farmPlan(r, e), w = input.values[r.rank - 1], same = w && w[0] === r.slug && w[1] === r.implied;
  const grid = [0.035, 0.07, 0.14].map((s) => `<tr><th>${pct(s, 1)}</th>${[1000, 3000, r.plan, 30000].map((d) => { const x = economics(r, d, s); return `<td class="cell v-${x.verdict}${d === e.deposit && s === e.dropShare ? ' here' : ''}">${signed(x.net)}</td>`; }).join('')}</tr>`).join('');
  const line = (label, sub, val, cls = '') => `<div class="line ${cls}"><div><b>${label}</b><small>${sub}</small></div><span>${val}</span></div>`;
  const fig = (k, v, cls = '') => `<div><small>${k}</small><b class="${cls}">${v}</b></div>`;
  return `<nav class="crumb"><a href="#">← Board</a> / ${esc(r.name)}</nav>
  <div class="cols2">
   <section class="panel"><div class="eyebrow">#${r.rank} of ${rows.length} by implied value · rank ${r.rankRange[0]}–${r.rankRange[1]} across ${R.boot} bootstrap refits</div><h2 class="pn">${esc(r.name)}</h2>
    <div class="tags"><span class="tag t-${r.group}">${TIER[r.group]}</span><span class="v v-${e.verdict}">${e.verdict}</span><span class="tag">${esc(r.category)}</span>${r.chains.slice(0, 5).map((c) => `<span class="tag">${esc(c)}</span>`).join('')}</div>
    <div class="figs">${fig('TVL', usd(r.tvl))}${fig('7-day change', r.change7d === null ? '—' : `${r.change7d.toFixed(1)}%`, (r.change7d ?? 0) < 0 ? 'neg' : 'pos')}${fig('Listed since', esc(proto(r).listed_at ?? 'unknown'))}${fig('No-token age', ageText(r))}</div></section>
   <section class="panel"><div class="eyebrow">Implied value · a model estimate, not a forecast</div><div class="huge">$${r.implied.toLocaleString('en-US')}</div>
    <div class="figs">${fig('If a token launches', usd(r.ifLaunch))}${fig(`Odds within ${HORIZON}y`, pct(r.odds))}${fig('P25–P75', `${usd(r.range.p25)}–${usd(r.range.p75)}`)}${fig('P10–P90', `${usd(r.range.p10)}–${usd(r.range.p90)}`)}</div>
    <p class="${same ? 'okline' : 'badline'}">${same ? '✓ Recomputed in this browser: equals board.json row' : '✗ differs from board.json row'} ${r.rank}. DefiLlama records no token for it, which is not proof it has none.</p></section>
  </div>
  <div class="cols2"><div>
    <section class="panel"><h2>How the figure is made</h2>
     ${line('TVL', `DefiLlama, ${R.asOf}`, usd(r.tvl))}
     ${line('× fitted multiple', `${formulaText(r)}; fitted on ${R.comps.length} token families, held-out miss ${x2(R.value.loo)} LOO, ${x2(R.value.wf)} walk-forward`, x2(r.ifLaunch / r.tvl))}
     ${line('= value if a token launches', "the traded families' price for this much TVL", usd(r.ifLaunch), 'sum')}
     ${line(`× launch odds within ${HORIZON} year`, `peers of its size and 7-day growth record a token by ${ageText(r)} in ${pct(r.F[0])} of cases, a year later in ${pct(r.F[1])}: (${pct(r.F[1])} − ${pct(r.F[0])}) / (100% − ${pct(r.F[0])})${r.ageKnown ? '' : '; age unknown, the median age is used'}`, pct(r.odds))}
     ${line('× family factor', r.kin < 1 ? `${esc(r.kinWhy)}: only a second, separate token would be new` : 'no sibling, parent or own chain records a token in the snapshot', x2(r.kin))}
     ${line('= implied value', `P25–P75 from held-out misses ${usd(r.range.p25)}–${usd(r.range.p75)}`, usd(r.implied), 'sum total')}
     <p class="note">Tested and not used in the value model: ${R.value.steps.slice(1).filter((s) => !s.kept).map((s) => `${s.term} (${x2(s.loo)}, ${x2(s.wf)})`).join(', ') || 'none'}. Age, size and 7-day growth act through the odds.</p></section>
    <section class="panel"><h2>Nearest traded peers <small>same category first, then closest TVL</small></h2>${mini(['token', 'category', '#TVL', '#market cap', '#cap / TVL', '#real ÷ model'], nearestPeers(r))}</section>   </div><div>
    <section class="panel"><h2>Farm verdict <span class="v v-${e.verdict}">${e.verdict}</span> <small>${usd(e.deposit)} deposit · ${pct(e.dropShare, 1)} drop share · ${PLAN.weeks} weeks</small></h2>
     <p class="verdict-line">${e.verdict}: ${usd(e.deposit)} for ${PLAN.weeks} weeks earns a modelled drop of ${usd(e.drop)} against ${usd(e.fees)} of fees and a ${usd(e.risk)} risk charge, for ${e.hours.toFixed(1)} hours of work: net ${signed(e.net)}, ${signed(e.perHour)} an hour. FARM needs $${PLAN.hourValue} an hour; SKIP means the costs exceed the drop.</p>
     <div class="figs six">${fig('At risk', usd(e.deposit))}${fig(`Fees, ${e.txs} tx`, usd(e.fees))}${fig('Risk charge', usd(e.risk))}${fig('Modelled drop', usd(e.drop))}${fig('Net', signed(e.net), e.net < 0 ? 'neg' : 'pos')}${fig('Break-even share', pct(e.breakEven, 2))}</div>
     <table class="grid"><tr><th>share × deposit</th><th>$1K</th><th>$3K</th><th>plan ${usd(r.plan)}</th><th>$30K</th></tr>${grid}</table>
     <p class="note">Drop = implied value × drop share × deposit ÷ TVL. Fees: ${e.txs} transactions on ${esc(r.venue.chain)} at about $${r.venue.gas.toFixed(2)}, plus $${e.fund} to fund. Risk charge: ${pct(RISK_RATE[r.kind], 2)} a year of the deposit, the extra expected loss of a ${r.kind} product.</p></section>
    <section class="panel"><h2>Farm plan · ${steps.length} steps <small>cost and time at a ${usd(e.deposit)} deposit</small></h2><ol class="steps">${steps.map((s, i) => `<li><span class="n">${i + 1}</span><div><b>${s.tag}</b> ${esc(s.text)}<div class="chips"><span class="cost">COST ${esc(s.cost)}</span><span class="time">TIME ${esc(s.time)}</span></div></div></li>`).join('')}</ol></section>
  </div></div>`;
}

// == render and events
function render() {
  readHash();
  const tab = (t, label) => `<button class="tab${S.tab === t && !S.p ? ' on' : ''}" data-k="tab" data-v="${t}">${label}</button>`;
  $('meta').innerHTML = `DefiLlama snapshot <b>${esc(R.asOf)}</b> · model <b>${VERSION}</b>, refitted in this browser<br>${R.total} protocols read · no network · no hand-picked names`;
  const r = S.p && rows.find((x) => x.slug === S.p);
  const body = r ? detail(r) : S.tab === 'model' ? `${kpis()}${checkStrip()}${accounting()}${evidence()}${tradedTable()}` : `${S.sum === 'hide' ? '' : kpis()}${checkStrip()}${bestFarms()}${controls()}${table(visibleRows())}`;
  $('app').innerHTML = `<nav class="tabs">${tab('board', `Board · ${rows.length} ranked`)}${tab('model', 'Model &amp; evidence')}</nav>${body}`;
  window.scrollTo(0, 0);
}
document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-k],[data-sort],[data-reset],[data-export],tr[data-p]');
  if (!t || t.tagName === 'SELECT' || t.tagName === 'INPUT') return;
  if (t.dataset.export) return download(t.dataset.export);
  if (t.dataset.reset !== undefined) Object.assign(S, { tier: 'all', verdict: 'all', cat: '', chain: '', q: '', sort: 'rank', dir: 1 });
  else if (t.dataset.sort) { S.dir = S.sort === t.dataset.sort ? -S.dir : ['rank', 'name'].includes(t.dataset.sort) ? 1 : -1; S.sort = t.dataset.sort; }
  else if (t.dataset.p) { if (ev.target.closest('a')) return; S.p = t.dataset.p; }
  else { S[t.dataset.k] = t.dataset.v; if (t.dataset.k === 'tab') S.p = ''; }
  writeHash(); render();
});
document.addEventListener('change', (ev) => {
  const k = ev.target.dataset?.k;
  if (k) { S[k] = k === 'share' ? Number(ev.target.value) : ev.target.value; writeHash(); render(); }
});
document.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.dataset?.k === 'q') { S.q = ev.target.value; writeHash(); render(); } });
window.addEventListener('hashchange', render);
render();
window.__shotReady = true;
