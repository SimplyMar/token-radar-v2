# token-radar-v2

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/SimplyMar/token-radar-v2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/SimplyMar/token-radar-v2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Premint Radar** ranks the DeFi protocols that record no token yet by an implied value, and gives each one a costed farm plan.
One model file, `dashboard/model.mjs`, does all of it: `main.ts` runs it to write `board.json`, and the dashboard runs the
same file in the browser on the raw snapshot, refits every term and checks that its rows equal `board.json`.

- **Implied value** = value if a token launches × chance of a token within a year.
  - *Value if a token launches*: TVL × the cap/TVL multiple fitted on the snapshot's traded token families
    (Huber-weighted ridge on log TVL and category; one comp per token family, versioned releases left out).
  - *Launch odds*: a logistic fit of "records a token by this age" on 518 peers (age, size, 7-day growth);
    a protocol of age *a* with none gets (F(a+1) − F(a)) / (1 − F(a)).
  - Each term is kept only if it lowers the held-out miss in both leave-one-out and walk-forward tests;
    a shuffled 7-day-growth placebo must fail, and does.
- **Ranges**: P25–P75 and P10–P90 from held-out misses, checked out of sample; rank ranges from 200 bootstrap refits.
- **Farm plans**: eight steps per protocol, each with its cost and time, sized to the pool and the cheaper of its two
  main chains; a verdict (FARM / MARGINAL / SKIP) nets the modelled drop against gas, funding fees and a risk charge.
- **Accounting**: all 758 snapshot protocols land in exactly one group; the 40 watchlist protocols are all ranked.

No network, no dependencies, no hand-picked names: categories, chains and figures come from the snapshot alone.

## Run it

```sh
mkdir out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
# then serve out/ and open out/dashboard/index.html
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=1fwf62w2&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
