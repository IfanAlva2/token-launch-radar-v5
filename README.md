# token-launch-radar-v5

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/IfanAlva2/token-launch-radar-v5/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/IfanAlva2/token-launch-radar-v5/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar, version 5: it reads a frozen DefiLlama snapshot, ranks every pre-token protocol by an implied launch value from a model fitted to the snapshot's own live-token protocols and tested held-out twice, and hands in a static dashboard with launch odds from the peers' record, a costed farm plan for each one, and four points of our own — comparable protocols, category heat, a risk discount via dispersion, and expected value — taken from investment banking, market rotation, risk management and decision theory. Two of the four earned their place held-out; two did not, and the dashboard says so.

## The model (radar-5)

The multiple is fitted, not guessed. On the snapshot's 128 live-token protocols:

```
base     = 0.25 x compsLogMedian + 0.75 x categoryLogMedian
log(mcap / TVL) = base + c + b x clamp(logTVL - meanLogTVL, -2, +2)
multiple        = clamp(exp(base + c + b x clamp(logTVL - 17.7095, -2, +2)), 0.05, 1.00)
implied         = round(tvl x multiple x growthMult x maturityMult x diversification)
```

- **compsLogMedian** — the median log(mcap / TVL) of the protocol's five nearest live peers (same category first, then closest by log TVL, then by chain count). Comparable-company analysis, the way bankers value a private company: price it against its nearest peers, not the whole sector. The comps are shown in every row's detail view, slugs and ratios, so the pricing is auditable.
- **categoryLogMedian** — the median log(mcap / TVL) of the live-token protocols in the protocol's own category (at least 3 of them, else the global log median, −1.5019, a ratio of 0.2227). The category effect is large — the median ratio runs from 0.04 (Liquid Staking) to 0.65 (Basis Trading).
- **c = −0.0948, b = −0.3821** — fitted by least squares on the residual log(mcap / TVL) − base against log TVL, on this snapshot's own live set (the dashboard carries the same fitted values, so its recomputation of a row matches the board). Larger protocols trade at a lower multiple of TVL. The deviation is clamped to ±2 in log units, so size alone can never drive a multiple to the floor.
- **growthMult** — a saturating tilt, `1 + 0.50 x g / (|g| + 30)` where `g` is the seven-day TVL change in per cent. An explicit momentum prior, not a fitted term: the validation table shows the change term does not predict the ratio.
- **maturityMult** — `0.70 + 0.30 x age / (age + 365)`, where age is the days since the protocol was first listed. It rewards survival with no token, then flattens.
- **diversification** — 0.96 on one chain, 0.98 on two, 1.00 on three or more.

## The four new points, and what held-out testing said

- **Comparable protocols — KEPT.** The 25/75 blend of the comps median and the category median improves held-out MAE in both directions (1.78 vs 1.83, 1.61 vs 1.66) and R-squared in both directions (−0.10 vs −0.15, +0.15 vs +0.11) against the category-only baseline. The comps alone are noisier (MAE 1.82 in one direction), so they are blended, not used alone. The 50/50 blend is slightly better held-out (MAE 1.76 / 1.56), but it pushes the largest protocols (gauntlet, veda) to the 0.05 multiple floor, because their nearest peers are cross-category giants with structurally low ratios; the 25/75 blend keeps them off the floor while still improving in both directions, so the peers inform the price and the sector anchors it.
- **Category heat — DROPPED from the pricing.** A category's mean seven-day TVL change among its live protocols improves held-out MAE in one direction (1.75 vs 1.78) and worsens it sharply in the other (1.80 vs 1.61). A term that only helps one way is noise. The dashboard still shows a category-heat view, labelled as information only.
- **Risk discount via dispersion — DROPPED as a discount.** A category's interquartile range of log(mcap / TVL) shows no held-out improvement as a pricing term (MAE 1.79 vs 1.78, 1.60 vs 1.61). But it does predict the size of the pricing error — high-dispersion categories carry a larger mean absolute error — so it is kept as the pricing-uncertainty band shown on every row and category. The value is not discounted; the uncertainty is shown.
- **Expected value — a first-class citizen.** The board still ranks by implied value, but the expected value (implied value x launch odds) is a prominent column with its own sort toggle, and the dashboard explains it plainly: a protocol worth $500M with 10% odds is worth less in expectation than one worth $200M with 40% odds.

## Held-out validation

Every term is tested blind twice: the live set is split into two halves by a deterministic hash of the slug, the model is fitted on one half and scored on the other, then the halves swap. A term is kept when removing it makes held-out prediction worse in both directions, judged on MAE (the sample is small — 64 live protocols per half — so R-squared differences of a few hundredths are noise). The noise control is a hash feature that carries no information — it is essentially tied with the fitted model, which is the honest limit of what this small sample can prove. The full validation table is in the dashboard.

## Launch odds

A pre-token protocol's chance of ever launching a token is estimated from the peers' record: among the snapshot's 758 protocols, the share that have a token, by age band and by TVL band. The rate rises with age — 3.4% at 0–6 months, 28.4% at 4+ years — because a launch takes time. Odds are a second signal, never the rank: the board ranks by implied value and shows the odds and the expected value beside it.

## Coverage

Every one of the 758 protocols is accounted for: 197 pre-token launch candidates are ranked on the board (every watchlist slug among them), 144 live protocols with a market cap are set aside as already launched, 272 carry a token record but no market cap in the snapshot, and 145 pre-token protocols are excluded from the launch ranking (bridge, staking receipt, exchange, versioned pool).

## Farm plans

Each protocol gets a seven-step farm plan (eight on more than one chain), costed: about one hour of active time and roughly five gas-paid transactions, against an expected allocation of 0.01% of the expected value. The net value per hour is shown on the plan, and a plan whose net per hour is negative costs more in gas than the allocation is worth.

## Security flags — a disclosure, not a price

The snapshot carries no incident or audit data, so the model cannot know whether a protocol's team has ever lost funds. One protocol on this board is flagged from independent research outside the snapshot:

- **k3-capital (rank 13) — Avoid.** The K3 Capital team's sBOLD vault was drained of ~$3.43M BOLD (99.9% of vault assets) in ~7.5 minutes on 18 Nov 2026, because a public `swap()` left the 1inch router with an unused token approval. A prior ChainSecurity audit did not prevent it, and recovery is incomplete (15% bounty). Treat as Avoid for deposits or exposure until a remediated, re-audited relaunch is verified. Sources: K3 Capital post-mortem (via Crypto Times, 19 Nov 2026); ChainSecurity technical analysis, 19 Nov 2026; Rekt — K3 Capital; Certora blog on the sBOLD exploit.

The flag is shown as a badge on the protocol's row and a full note in its detail view. It does **not** change the protocol's implied value, launch odds, expected value, or rank — the board prices every protocol on snapshot figures alone, and the flag is a separate risk disclosure. The protocol stays on the board because it passes the same test as every other ranked row (pre-token, not wrapped, staked or bridged); removing it would break the board's completeness rule, and hiding the risk would be worse than showing it.

## Running it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Node 22, standard library only. The program runs twice in the grader's sandbox and both runs must be byte-identical: the fit, the split and the odds are all deterministic — no clock, no randomness, no network.
