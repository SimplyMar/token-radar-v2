// model.mjs: the radar's only model. main.ts runs it to write board.json; the page runs the same file on the
// raw snapshot in data.js, refits every term and recomputes every row. No protocol is special-cased: the one
// name list is the house's exchange rule, and the assumed plan inputs (gas, risk, drop share) are stated below.

export const VERSION = 'premint-1';
export const HORIZON = 1; // launch odds: chance of a token within this many years
const SEED = 20261114;

// == 1. accounting: each of the snapshot's protocols lands in exactly one group
const EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const VERSIONED = /\s(v\d+(\.\d+)*|\d+\.\d+)$/i;
const WRAPPED = /\b(wrapped|staked|staking)\b/i;
const BRIDGES = ['Bridge', 'Canonical Bridge'];
const STAKED = ['Liquid Staking', 'Liquid Restaking', 'Restaked BTC'];
export const GROUPS = {
  watch: ['Ranked · watchlist', true], offlist: ['Ranked · off-list, above floor', true], early: ['Ranked · early, below floor', true],
  trades: ['Token trades · priced comp', false], recorded: ['Token recorded · no market cap', false],
  exchange: ['Out · exchange', false], bridge: ['Out · bridge', false], staking: ['Out · liquid staking', false], versioned: ['Out · versioned or wrapped', false],
};
export const hasToken = (p) => p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
export function groupOf(p, watch, floor) {
  if (watch.has(p.slug)) return 'watch';
  if (hasToken(p)) return p.mcap_usd > 0 ? 'trades' : 'recorded';
  if (p.category === 'CEX' || EXCHANGE.test(p.name)) return 'exchange';
  if (BRIDGES.includes(p.category)) return 'bridge';
  if (STAKED.includes(p.category)) return 'staking';
  if (VERSIONED.test(p.name) || WRAPPED.test(p.name)) return 'versioned';
  return p.tvl_usd >= floor ? 'offlist' : 'early';
}

// == 1b. families: a protocol filed under a parent may already be covered by the family's token
const head = (n) => n.toLowerCase().split(/[^a-z0-9]+/)[0];
/** The snapshot's own families (names sharing a first word of 4+ letters): how often a family records a token
 *  (pParent), and how often a family with one records a second, separate token (pSecond). */
export function familyOdds(protocols) {
  const fam = new Map();
  for (const p of protocols) { const w = head(p.name); if (w.length < 4) continue; if (!fam.has(w)) fam.set(w, []); fam.get(w).push(p); }
  const multi = [...fam.values()].filter((m) => m.length > 1), tokened = multi.filter((m) => m.some(hasToken));
  const distinct = (m) => new Set(m.filter(hasToken).map((p) => p.gecko_id ?? p.symbol)).size;
  return { fam, families: multi.length, pParent: tokened.length / multi.length, pSecond: tokened.filter((m) => distinct(m) > 1).length / tokened.length };
}
/** The family factor on a ranked row: a sibling that records a token leaves only the chance of a second token;
 *  an off-list row (the house list drops protocols DefiLlama files under a parent) gets the expected share. */
export function kinFactor(p, group, fo) {
  const sib = (fo.fam.get(head(p.name)) ?? []).filter((q) => q.slug !== p.slug && hasToken(q));
  if (sib.length) return { kin: fo.pSecond, why: `${sib[0].name} already records ${sib[0].symbol ?? sib[0].gecko_id}` };
  const own = p.chains.find((c) => head(c) === head(p.name)); // named after its own chain: that chain's gas token trades
  if (own) return { kin: fo.pSecond, why: `${own}'s own product; the chain's gas token trades` };
  if (group === 'offlist') return { kin: 1 - fo.pParent + fo.pParent * fo.pSecond, why: 'filed under a parent' };
  return { kin: 1, why: '' };
}

// == 2. features: TVL, 7-day growth, age with no token, reach
export function ageYears(asOf, listed) {
  if (!listed) return null;
  return Math.max(0, (Date.parse(asOf) - Date.parse(listed)) / 864e5 / 365.25);
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // code-unit order: the same in Node and every browser
export function features(p, asOf, ageFill) {
  const age = ageYears(asOf, p.listed_at);
  return {
    size: Math.log10(Math.max(p.tvl_usd, 1)) - 8, // log10 TVL around $100M
    growth: clamp(p.change_7d ?? 0, -50, 100) / 100,
    age: Math.log((age ?? ageFill) + 0.25), // log years listed with no token
    reach: Math.log(Math.max(1, p.chains.length)),
    ageKnown: age !== null,
    years: age,
  };
}

// == 3. small linear algebra: ridge and logistic fits
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c || M[r][c] === 0) continue;
      const f = M[r][c] / d;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}
/** Weighted ridge: minimises sum w(y - x.b)^2 + sum pen_j b_j^2. */
function ridge(X, y, pen, w) {
  const k = pen.length, A = Array.from({ length: k }, () => new Array(k).fill(0)), b = new Array(k).fill(0);
  X.forEach((x, i) => {
    const wi = w ? w[i] : 1;
    for (let j = 0; j < k; j++) {
      if (x[j] === 0) continue;
      b[j] += wi * x[j] * y[i];
      for (let m = 0; m < k; m++) A[j][m] += wi * x[j] * x[m];
    }
  });
  pen.forEach((v, j) => { A[j][j] += v; });
  return solve(A, b);
}
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
/** Logistic regression by iteratively reweighted least squares, lightly ridged. */
function logistic(X, y, pen) {
  let beta = new Array(pen.length).fill(0);
  for (let it = 0; it < 25; it++) {
    const w = [], z = [];
    X.forEach((x, i) => {
      const eta = dot(x, beta), p = clamp(sigmoid(eta), 1e-6, 1 - 1e-6), v = p * (1 - p);
      w.push(v); z.push(eta + (y[i] - p) / v);
    });
    const next = ridge(X, z, pen, w);
    const step = Math.max(...next.map((v, j) => Math.abs(v - beta[j])));
    beta = next;
    if (step < 1e-9) break;
  }
  return beta;
}
const median = (a) => quantile(a, 0.5);
export function quantile(arr, q) {
  const s = [...arr].sort((a, b) => a - b), at = (s.length - 1) * q, lo = Math.floor(at);
  return s.length ? s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (at - lo) : NaN;
}
function rng(seed) { // mulberry32: the same draws in Node and the browser
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// == 4. design: which terms a fit uses
export const NUMERIC = ['size', 'growth', 'age', 'reach']; // a fit's coefficients follow this order after the intercept
export const TERM_LABEL = { size: '(log10 TVL − 8)', growth: '7-day growth', age: 'ln(years listed)', reach: 'ln(chains)' };
function design(terms, cats) {
  const idx = new Map(cats.map((c, i) => [c, i]));
  const useCat = terms.includes('category');
  const nums = NUMERIC.filter((t) => terms.includes(t));
  const width = 1 + nums.length + (useCat ? cats.length : 0);
  const row = (r) => {
    const x = new Array(width).fill(0);
    x[0] = 1;
    nums.forEach((t, j) => { x[1 + j] = r.f[t]; });
    if (useCat && idx.has(r.cat)) x[1 + nums.length + idx.get(r.cat)] = 1;
    return x;
  };
  const pen = (lambda) => Array.from({ length: width }, (_, j) => (j === 0 ? 0 : j <= nums.length ? 0.01 : lambda));
  return { row, pen };
}
const catsOf = (rows) => [...new Set(rows.map((r) => r.cat))].sort();

// == 5. value if a token launches: log(market cap / TVL) fitted on the traded tokens
// y = log10(mcap / TVL). The flat baseline is one multiple for all; each term is tried in order and kept
// only if it lowers the typical held-out miss in BOTH tests: leave-one-out, and walk-forward (tokens listed
// earlier price the ones listed later).
export const LAMBDA = 8; // category effects shrink toward the base as if each had 8 extra average comps
export const HUBER = 0.5; // a comp more than 10^0.5 (x3.2) off the curve is down-weighted, so one odd cap cannot bend it
function fitValue(rows, terms) {
  const cats = catsOf(rows), d = design(terms, cats), X = rows.map(d.row), y = rows.map((r) => r.y);
  let w = rows.map(() => 1), beta;
  for (let it = 0; it < 8; it++) {
    beta = ridge(X, y, d.pen(LAMBDA), w);
    w = X.map((x, i) => Math.min(1, HUBER / Math.max(1e-9, Math.abs(y[i] - dot(x, beta)))));
  }
  const f = (r) => dot(d.row(r), beta);
  f.beta = beta; // shown on the page: intercept first, then the kept numeric terms
  return f;
}
function looResiduals(rows, terms) {
  return rows.map((r, i) => r.y - fitValue(rows.filter((_, j) => j !== i), terms)(r));
}
function walkResiduals(rows, terms, folds = 4) {
  const order = [...rows].sort((a, b) => cmp(a.t, b.t) || cmp(a.slug, b.slug));
  const out = [], size = Math.ceil(order.length / (folds + 1));
  for (let k = 1; k <= folds; k++) {
    const train = order.slice(0, k * size), test = order.slice(k * size, (k + 1) * size);
    if (!test.length) break;
    const f = fitValue(train, terms);
    for (const r of test) out.push(r.y - f(r));
  }
  return out;
}
const miss = (res) => 10 ** median(res.map(Math.abs)); // typical held-out miss as a factor (x2.5 = off by 2.5x)
export const VALUE_TERMS = ['size', 'category', 'growth', 'age', 'reach'];
export function selectValue(comps) {
  let kept = [], base = { loo: miss(looResiduals(comps, kept)), wf: miss(walkResiduals(comps, kept)) };
  const steps = [{ term: 'flat multiple', loo: base.loo, wf: base.wf, kept: true }];
  for (const term of VALUE_TERMS) {
    const trial = [...kept, term];
    const s = { loo: miss(looResiduals(comps, trial)), wf: miss(walkResiduals(comps, trial)) };
    const keep = s.loo < base.loo && s.wf < base.wf;
    steps.push({ term, loo: s.loo, wf: s.wf, kept: keep });
    if (keep) { kept = trial; base = s; }
  }
  // placebo: a shuffled 7-day growth must NOT pass; if it did, the test would be too loose to trust
  const r = rng(SEED + 1), shuffled = comps.map((c) => c.f.growth);
  for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
  const fake = comps.map((c, i) => ({ ...c, f: { ...c.f, growth: shuffled[i] } }));
  const trial = [...kept.filter((t) => t !== 'growth'), 'growth'];
  const placebo = { term: 'placebo: shuffled 7-day growth', loo: miss(looResiduals(fake, trial)), wf: miss(walkResiduals(fake, trial)) };
  placebo.kept = placebo.loo < base.loo && placebo.wf < base.wf;
  return { kept, steps, placebo, loo: base.loo, wf: base.wf, flat: steps[0] };
}

// == 6. launch odds from the peers' record
// Among protocols of the same kind, the share that records a token rises with how long they have run.
// F(age) = P(token recorded by this age | size, growth) is fitted by logistic regression on every peer with
// a known listing date; a protocol that has run `a` years with none gets the chance of one in the next year:
//   odds = (F(a + 1) - F(a)) / (1 - F(a))
export const ODDS_TERMS = ['age', 'size', 'growth', 'reach', 'category'];
function fitOdds(rows, terms) {
  const d = design(terms, catsOf(rows));
  const beta = logistic(rows.map(d.row), rows.map((r) => r.y), d.pen(2)); // category log-odds shrunk toward the base
  return { beta, terms, F: (r) => sigmoid(dot(d.row(r), beta)) };
}
const brier = (rows, f) => rows.reduce((s, r) => s + (f(r) - r.y) ** 2, 0) / rows.length;
function kfoldBrier(rows, terms, k = 10) {
  let s = 0;
  for (let i = 0; i < k; i++) {
    const test = rows.filter((_, j) => j % k === i), train = rows.filter((_, j) => j % k !== i);
    s += brier(test, fitOdds(train, terms).F) * test.length;
  }
  return s / rows.length;
}
function walkBrier(rows, terms) { // fit on the older 60%, score the newer 40%
  const order = [...rows].sort((a, b) => cmp(a.t, b.t) || cmp(a.slug, b.slug)), cut = Math.floor(order.length * 0.6);
  return brier(order.slice(cut), fitOdds(order.slice(0, cut), terms).F);
}
export function selectOdds(peers) {
  let kept = [], base = { cv: kfoldBrier(peers, kept), wf: walkBrier(peers, kept) };
  const steps = [{ term: 'base rate of peers', cv: base.cv, wf: base.wf, kept: true }];
  for (const term of ODDS_TERMS) {
    const trial = [...kept, term], s = { cv: kfoldBrier(peers, trial), wf: walkBrier(peers, trial) };
    const keep = s.cv < base.cv && s.wf < base.wf;
    steps.push({ term, ...s, kept: keep });
    if (keep) { kept = trial; base = s; }
  }
  if (!kept.includes('age')) kept.unshift('age'); // the conditional odds need F to move with age
  return { model: fitOdds(peers, kept), kept, steps, cv: base.cv, wf: base.wf, baseRate: peers.reduce((s, r) => s + r.y, 0) / peers.length };
}
export function launchOdds(model, r) {
  const yrs = r.f.years ?? r.ageFill;
  const at = (y) => model.F({ ...r, f: { ...r.f, age: Math.log(y + 0.25) } });
  const now = at(yrs), later = at(yrs + HORIZON);
  return { now, later, odds: clamp((later - now) / (1 - now), 0.01, 0.99) };
}

// == 7. farm economics and the costed plan
// a chain's typical cost per transaction and its gas token (public chain facts, not protocol names)
const GAS = {
  Ethereum: [1.5, 'ETH'], Bitcoin: [2, 'BTC'], Tron: [1, 'TRX'], Binance: [0.08, 'BNB'], Solana: [0.01, 'SOL'], 'Hyperliquid L1': [0, 'HYPE'], Polygon: [0.02, 'POL'],
  Avalanche: [0.05, 'AVAX'], Sui: [0.01, 'SUI'], Aptos: [0.01, 'APT'], TON: [0.03, 'TON'], Near: [0.01, 'NEAR'], Cardano: [0.2, 'ADA'], Ripple: [0.01, 'XRP'],
  Stellar: [0.01, 'XLM'], Plasma: [0.01, 'XPL'], Monad: [0.02, 'MON'], Sonic: [0.01, 'S'], Berachain: [0.02, 'BERA'], Mantle: [0.02, 'MNT'], Bittensor: [0.01, 'TAO'],
  Base: [0.03, 'ETH'], Arbitrum: [0.05, 'ETH'], Optimism: [0.03, 'ETH'], Linea: [0.05, 'ETH'], Scroll: [0.05, 'ETH'], Ink: [0.03, 'ETH'], Unichain: [0.03, 'ETH'],
};
const NO_USDC = ['Bitcoin', 'Bittensor', 'Doge', 'Litecoin']; // chains where the farm is funded in the native asset
/** Where to farm: the cheaper of the two chains DefiLlama lists first (it lists a protocol's chains by TVL). */
export function cheapestChain(chains) {
  const at = (c, i) => { const [gas, token] = GAS[c] ?? [0.05, `${c}'s gas token`]; return { chain: c, gas, token, asset: NO_USDC.includes(c) ? GAS[c]?.[1] ?? c : 'USDC', i }; };
  return (chains.length ? chains.slice(0, 2) : ['Ethereum']).map(at).sort((a, b) => a.gas - b.gas || a.i - b.i)[0];
}
const KINDS = [
  [/lend|cdp|collateral|credit/i, 'lend'], [/dex|liquidity manager/i, 'pool'], [/curator|allocator|yield|basis|farm|index|leveraged|vault/i, 'vault'],
  [/rwa/i, 'rwa'], [/stable|reserve|synthetic/i, 'mint'], [/deriv|perp|option|prediction/i, 'trade'], [/stak|restak|btc|chain/i, 'stake'], [/bridge/i, 'bridge'],
];
export const kindOf = (cat) => (KINDS.find(([re]) => re.test(cat ?? '')) ?? [0, 'deposit'])[1];
export const PLAN = { weeks: 12, dropShare: 0.07, hourValue: 25 };
// extra expected loss a year, by kind of product, of parking the deposit here rather than in a blue-chip venue
// that pays the same base yield: DeFi loses roughly 1-2% of TVL a year to exploits, more where risks stack
// (vaults on vaults, leverage, bridges). The base yield itself is left out on both sides.
export const RISK_RATE = { lend: 0.0075, pool: 0.01, vault: 0.0125, rwa: 0.005, mint: 0.01, trade: 0.015, stake: 0.0075, bridge: 0.02, deposit: 0.01 };
export const planSize = (tvl) => clamp(Math.round((tvl * 0.001) / 500) * 500, 1000, 10000); // $10K, never over 0.1% of the pool
export function economics(row, deposit = row.plan, dropShare = PLAN.dropShare) {
  const { gas } = row.venue, W = PLAN.weeks;
  const txs = 3 + W + 2, fund = gas >= 1 ? 3 : 1;
  const fees = txs * gas + fund;
  const drop = row.implied * dropShare * (deposit / row.tvl);
  const risk = deposit * RISK_RATE[row.kind] * (W / 52);
  const hours = (65 + 7 * W) / 60; // the plan's own step times: 65 min once, 5 min a week to touch, 2 to check the exit rule
  const net = drop - fees - risk;
  const verdict = net <= 0 ? 'SKIP' : net >= hours * PLAN.hourValue ? 'FARM' : 'MARGINAL';
  const breakEven = (fees + risk) / (row.implied * (deposit / row.tvl)); // drop share where the farm pays for itself
  return { deposit, dropShare, txs, fees, fund, drop, risk, hours, net, perHour: net / hours, verdict, breakEven };
}
const usd = (v) => (v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `$${Math.round(v / 1e3)}K` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : v >= 100 ? `$${Math.round(v)}` : `$${v.toFixed(2)}`);
export { usd };
const ACT = {
  lend: ['Supply USDC to its main lending market', 'Borrow 20% of the supplied value in a second stablecoin and leave it in the wallet, so the account shows both sides; keep the health factor above 3'],
  pool: ['Add a two-sided stablecoin pool position (or the deepest pair it lists)', 'Make one swap a week through its router so the wallet shows trading as well as liquidity'],
  vault: ['Deposit USDC into its largest stablecoin vault', 'Post the vault receipt where the protocol lists a points boost (a lending market or a pool), never looping it more than once'],
  rwa: ['Subscribe to its tokenised fund or treasury product (this may ask for KYC; skip the farm if it does and you will not pass it)', 'Hold the fund token where it is accepted as collateral, or simply hold it; do not borrow against it'],
  mint: ['Mint its stable or synthetic asset against USDC', 'Stake or deposit the minted asset in the protocol\'s own savings or stability module'],
  trade: ['Deposit USDC as margin and open one small delta-neutral position (or one small market position)', 'Trade about 5x the deposit in volume over the plan, in small fills, closing each the same day'],
  stake: ['Stake through its main staking or restaking flow', 'Delegate or deposit the receipt token where the protocol lists a boost'],
  bridge: ['Bridge USDC through it to its busiest destination chain', 'Bridge back once every two weeks so the route shows repeated use'],
  deposit: ['Deposit USDC into its main product', 'Use a second feature it offers (a vote, a referral-free boost or a second market) once'],
};
const RISK = {
  lend: 'liquidation and bad-debt risk on the borrowed side', pool: 'impermanent loss and pool exploits', vault: 'stacked strategy risk: every protocol beneath the vault can fail',
  rwa: 'issuer, custody and redemption-gate risk', mint: 'de-peg risk on the minted asset', trade: 'liquidation and funding costs', stake: 'slashing and withdrawal queues',
  bridge: 'bridge exploits, the largest loss class in DeFi', deposit: 'smart-contract risk',
};
/** The farm plan: seven steps, each with what it costs and how long it takes, from the row's own record. */
export function farmPlan(row, e = economics(row)) {
  const { chain, gas, token, asset } = row.venue, W = PLAN.weeks, D = usd(e.deposit), [core, deepen] = ACT[row.kind].map((s) => s.replaceAll('USDC', asset));
  const exitAt = row.tvl * 0.75, gasBuy = Math.max(2, Math.ceil((W + 5) * gas * 1.5));
  const g = (n) => (n * gas < 0.01 ? 'under $0.01' : `$${(n * gas).toFixed(2)}`);
  return [
    { tag: 'Setup', text: `Make a fresh wallet used only for this farm and withdraw about $${gasBuy} of ${token} to it on ${chain}, the cheaper of the two chains holding most of ${row.name}'s TVL (about ${g(1)} a transaction; ${W + 5} planned). Open the app only from defillama.com/protocol/${row.slug} and match its contracts with the docs.`, cost: `$${e.fund} withdrawal fee`, time: '15 min' },
    { tag: 'Fund', text: `Move ${D} of ${asset} to ${chain} straight from an exchange that supports it, or through a large bridge. ${D} is the plan size, ${(100 * e.deposit / row.tvl).toPrecision(2)}% of its ${usd(row.tvl)} TVL, so the pool share it earns is that small too.`, cost: `$${e.fund} transfer fee`, time: '10 min hands-on, 2-20 min to arrive' },
    { tag: 'Core', text: `${core} on ${row.name}. Start with $100, check the position shows up, then add the rest of the ${D}.`, cost: `${g(2)} gas (approve + deposit)`, time: '15 min' },
    { tag: 'Deepen', text: `${deepen}.`, cost: `${g(1)} gas`, time: '10 min' },
    { tag: 'Cadence', text: `Touch the position once a week for ${W} weeks (a top-up, a claim or a vote) so the wallet shows steady use, not one deposit.`, cost: `${g(W)} gas over ${W} weeks`, time: `5 min a week, ${W * 5} min in all` },
    { tag: 'Exit rule', text: `Each week check TVL on DefiLlama; withdraw if it prints below ${usd(exitAt)} (25% under today's ${usd(row.tvl)}), if withdrawals pause, or if the team says a token snapshot has been taken.`, cost: `${g(2)} gas to exit`, time: `2 min a week (${W * 2} min) + 10 min to exit` },
    { tag: 'Tally', text: `Expected drop ${usd(e.drop)} (implied value ${usd(row.implied)} x ${(e.dropShare * 100).toFixed(1)}% to farmers x your pool share) against ${usd(e.fees)} fees and a ${usd(e.risk)} risk charge (${(RISK_RATE[row.kind] * 100).toFixed(2)}% a year of the deposit for ${RISK[row.kind]}): net ${e.net < 0 ? '-' : ''}${usd(Math.abs(e.net))}, ${e.verdict}. It pays for itself above a ${(e.breakEven * 100).toFixed(2)}% drop share.`, cost: 'free', time: '5 min' },
  ];
}
export const stepText = (s) => `${s.tag}: ${s.text} Cost: ${s.cost}. Time: ${s.time}.`;

// == 8. the radar: everything the board and the page show
export function buildRadar(snap, { boot = 200 } = {}) {
  const watch = new Set(snap.watchlist), asOf = snap.as_of;
  const all = snap.protocols.map((p) => ({ p, group: groupOf(p, watch, snap.floor_usd) }));
  const ageFill = median(all.map(({ p }) => ageYears(asOf, p.listed_at)).filter((a) => a !== null));
  const mk = ({ p, group }) => ({ slug: p.slug, p, group, cat: p.category ?? 'Uncategorised', f: features(p, asOf, ageFill), t: p.listed_at ?? '0000', ageFill });
  const rowsAll = all.map(mk);
  const counts = Object.fromEntries(Object.keys(GROUPS).map((g) => [g, rowsAll.filter((r) => r.group === g).length]));

  // value model on the traded tokens, one comp per token family: Aave V2 and Aave V3 share one market cap,
  // so their TVL is summed and the cap counted once (exchange tokens are left out: their cap is not DeFi TVL)
  const families = new Map();
  for (const r of rowsAll) {
    if (!hasToken(r.p) || r.p.category === 'CEX' || EXCHANGE.test(r.p.name)) continue;
    const key = r.p.gecko_id ?? r.p.symbol;
    if (!families.has(key)) families.set(key, []);
    families.get(key).push(r);
  }
  // A family led by a versioned release ("Aave V2") carries its parent's whole cap on part of the TVL: left out.
  const comps = [...families.values()].filter((m) => m.some((r) => r.p.mcap_usd > 0)).map((m) => {
    const lead = m.reduce((a, b) => (b.p.tvl_usd > a.p.tvl_usd ? b : a)), tvl = m.reduce((s, r) => s + r.p.tvl_usd, 0);
    if (VERSIONED.test(lead.p.name)) return null;
    const listed = m.map((r) => r.p.listed_at).filter(Boolean).sort()[0] ?? null;
    const p = { ...lead.p, name: lead.p.name.replace(VERSIONED, ''), tvl_usd: tvl, mcap_usd: Math.max(...m.map((r) => r.p.mcap_usd ?? 0)), listed_at: listed,
      change_7d: m.reduce((s, r) => s + (r.p.change_7d ?? 0) * r.p.tvl_usd, 0) / tvl, chains: [...new Set(m.flatMap((r) => r.p.chains))] };
    return { slug: lead.slug, p, group: 'trades', cat: lead.cat, members: m.length, f: features(p, asOf, ageFill), t: listed ?? '0000', y: Math.log10(p.mcap_usd / tvl) };
  }).filter(Boolean).sort((a, b) => cmp(a.slug, b.slug));
  const value = selectValue(comps);
  const fit = fitValue(comps, value.kept);
  const looRes = looResiduals(comps, value.kept);

  // launch odds on every peer of the same kinds (ranked, trades, recorded) with a known listing date
  const peers = rowsAll.filter((r) => ['watch', 'offlist', 'early', 'trades', 'recorded'].includes(r.group) && r.f.ageKnown).map((r) => ({ ...r, y: hasToken(r.p) ? 1 : 0 }));
  const odds = selectOdds(peers);

  // the ranked rows
  const fo = familyOdds(snap.protocols);
  const price = (r) => {
    const ifLaunch = r.p.tvl_usd * 10 ** fit(r), o = launchOdds(odds.model, r), k = kinFactor(r.p, r.group, fo);
    return { ifLaunch, odds: o.odds, F: [o.now, o.later], ...k, implied: Math.max(1, Math.round(ifLaunch * o.odds * k.kin)) };
  };
  const ranked = rowsAll.filter((r) => GROUPS[r.group][1]).map((r, i) => ({ r, i, ...price(r) }));

  // bootstrap: refit the value model on resampled comps, for each row's range and rank range
  const draw = rng(SEED), boots = ranked.map(() => []);
  for (let b = 0; b < boot; b++) {
    const sample = comps.map(() => comps[Math.floor(draw() * comps.length)]);
    const fb = fitValue(sample, value.kept);
    ranked.forEach((x, i) => boots[i].push(x.r.p.tvl_usd * 10 ** fb(x.r) * x.odds * x.kin));
  }
  const rankAt = boots[0]?.map((_, b) => { const order = ranked.map((_, i) => i).sort((i, j) => boots[j][b] - boots[i][b]); const at = new Array(order.length); order.forEach((i, k) => { at[i] = k + 1; }); return at; }) ?? [];
  const resQ = [0.1, 0.25, 0.75, 0.9].map((q) => 10 ** quantile(looRes, q));

  ranked.sort((a, b) => b.implied - a.implied || cmp(a.r.slug, b.r.slug));
  const rows = ranked.map((x, k) => {
    const i = x.i, p = x.r.p, rr = rankAt.map((at) => at[i]); // x.i: the row's index before the sort
    const row = {
      rank: k + 1, slug: p.slug, name: p.name, group: x.r.group, category: x.r.cat, chains: p.chains, tvl: p.tvl_usd, change7d: p.change_7d,
      years: x.r.f.years, ageKnown: x.r.f.ageKnown, ifLaunch: x.ifLaunch, odds: x.odds, F: x.F, kin: x.kin, kinWhy: x.why, implied: x.implied,
      range: { p10: x.implied * resQ[0], p25: x.implied * resQ[1], p75: x.implied * resQ[2], p90: x.implied * resQ[3] },
      rankRange: rr.length ? [Math.round(quantile(rr, 0.1)), Math.round(quantile(rr, 0.9))] : [k + 1, k + 1],
      kind: kindOf(p.category), venue: cheapestChain(p.chains), plan: planSize(p.tvl_usd),
    };
    row.econ = economics(row);
    row.steps = farmPlan(row, row.econ);
    return row;
  });
  return { asOf, source: snap.source, floor: snap.floor_usd, total: snap.protocols.length, counts, watchSize: watch.size, value, valueFit: fit, looRes, resQ, odds, comps, peers, rows, ageFill, boot, family: { families: fo.families, pParent: fo.pParent, pSecond: fo.pSecond }, honesty: rangeHonesty(comps, value.kept) };
}

/** Is the printed range honest? The range comes from leave-one-out misses; newer tokens priced walk-forward test it. */
function rangeHonesty(comps, terms) {
  const loo = looResiduals(comps, terms), wf = walkResiduals(comps, terms);
  const inside = (lo, hi) => wf.filter((v) => v >= quantile(loo, lo) && v <= quantile(loo, hi)).length / wf.length;
  return { wfMid: inside(0.25, 0.75), wfWide: inside(0.1, 0.9), within3: wf.filter((v) => Math.abs(v) <= Math.log10(3)).length / wf.length, n: wf.length };
}

/** board.json's rows: the gate's five fields plus the model's own columns. */
export function boardRows(radar) {
  return radar.rows.map((r) => ({
    rank: r.rank, slug: r.slug, name: r.name, implied_value_usd: r.implied,
    farm_steps: r.steps.map(stepText),
    tier: r.group, category: r.category, chains: r.chains, tvl_usd: r.tvl, change_7d: r.change7d, years_no_token: r.years === null ? null : +r.years.toFixed(2),
    value_if_launch_usd: Math.round(r.ifLaunch), launch_odds_12m: +r.odds.toFixed(4), family_factor: +r.kin.toFixed(4), range_p25_p75: [Math.round(r.range.p25), Math.round(r.range.p75)],
    verdict: r.econ.verdict, plan_deposit_usd: r.plan, net_usd: Math.round(r.econ.net), net_per_hour_usd: +r.econ.perHour.toFixed(2),
  }));
}
/** A short digest the page checks its own recomputation against. */
export function digest(rows) {
  let h = 2166136261;
  for (const r of rows) for (const ch of `${r.rank}|${r.slug}|${r.implied_value_usd};`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
