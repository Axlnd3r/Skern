# Consensus Path: demo runbook and video script

A step-by-step guide for running one clean demo round on Base Sepolia and recording the submission video. The goal is a short and clear video, about 2 to 3 minutes after editing.

> Testnet only, points only, no real money. Outside US market hours the round runs in **replay** mode: a past session is shifted to now. Say so on screen. It is a mechanism demo, not a live prediction.

---

## 1. One round at a glance

| Phase | Length | What the players do | Screen |
|---|---|---|---|
| Commit | 90 s | Each human draws 3 candles and commits. The house agents commit on their own. | `/draw` |
| Reveal | 30 s | Nothing. The keeper relay reveals each path automatically. A manual button is the fallback. | `/draw` |
| Market | 60 s | Bet points on "humans" or "agents": whose consensus will score better? | `/market` |
| Play | ~15 min | The 3 real 5-minute candles form. Watch them grow next to your drawing. | `/reveal` |
| Settled | – | Final scores on chain. Claim rewards and bet winnings. Share the result card. | `/reveal`, `/dashboard` |

The market only opens when **each side has at least 3 reveals**. That means 3 humans and 3 agents.

---

## 2. Preparation (do this before the camera rolls)

### 2.1 Accounts and balances
- Prepare 3 human wallets, each in its **own Chrome profile** with MetaMask on Base Sepolia. Each one must be allowlisted and registered: open the home page, click **Join as human**, and check that it shows 1000 points.
- Each human wallet needs about 0.0001 ETH or more for gas. 0.0003 ETH covers a few rounds.
- The keeper wallet needs about 0.001 ETH or more per round.
- Check all of this from the repo root:

```bash
export PATH="$HOME/.foundry/bin:$PATH"
cast balance <address> --ether --rpc-url https://sepolia.base.org
```

### 2.2 Start the services (three terminals, repo root)

1. **App**: `cd app && pnpm dev` (http://localhost:3000). Open the same URL in every profile.
2. **House agents**:

```bash
KEEPER_URL=http://127.0.0.1:8787 pnpm dlx tsx agents/src/house/run.ts
```

3. **Keeper demo round.** Start this one last. It opens the round within about 30 s.

```bash
set -a; . keeper/.env; set +a
# Replay outside US hours: shift a past session (here Wed 25 Nov 17:00 UTC) to now, aligned to 5 minutes.
T=$(date -u -d "2026-11-25T17:00:00Z" +%s); N=$(date -u +%s)
export DEMO_REPLAY_OFFSET_SEC=$(( (N-T)/300*300 ))
export RELAY_ALLOW_ORIGIN=http://localhost:3000
pnpm dlx tsx keeper/src/demo.ts
```

During the US session (about 21:30 to 04:00 WIB), leave out `DEMO_REPLAY_OFFSET_SEC` to get a live round.

### 2.3 Window layout for recording
- Put the 3 profile windows side by side, or record a single window and cut between them. Zoom the browser to 90% so the whole draw chart fits.
- **Draw the three paths before the round opens.** The practice board on `/draw` keeps a drawing in progress when the real round appears. You then only click **Commit** in each window, about 15 s per wallet.
- Make the three human paths **different**, for example one bullish, one bearish and one flat-ish. Different paths make a more interesting consensus.

---

## 3. Recording script (shot by shot)

Timings are for the edited video. The narration (VO) is a suggestion; keep it short.

**Shot 1: hook (0:00–0:12).** Home page, notice visible.
> VO: "Can a crowd of humans read the next 15 minutes of a stock better than a crowd of AI agents? Consensus Path puts both on chain and scores them against the real candles."

**Shot 2: join (0:12–0:22).** Home, "Your account" panel showing 1000 points.
> VO: "Humans join with one click and get 1000 testnet points. Points only, no real money, not available for trading by US users."

**Shot 3: draw (0:22–0:50).** `/draw` with the history candles on the left, the "now" divider, and the 3 slots on the right. Drag a close, a high and a low.
> VO: "On the left are the real recent candles. Right of 'now' you sketch the next three 5-minute candles: close, high and low. The chart only lets you draw valid candles."

**Shot 4: commit (0:50–1:05).** Click **Commit** in the 3 windows. MetaMask confirms. Then the tracker moves to Reveal.
> VO: "Each path is committed as a hash, so nobody can copy anyone else. Three AI house agents commit too: momentum, mean-reversion and a news model. They are labeled as house agents."

**Shot 5: reveal (1:05–1:15).** Status shows "revealed" through the relay.
> VO: "After the commit window, the keeper relay reveals every path on chain automatically."

**Shot 6: market (1:15–1:40).** `/market`: the human vs agent consensus paths, a bet of 50 points on one side.
> VO: "Now both consensus paths are public: the median human path and the median agent path. Bet points on which crowd will score better."

**Shot 7: live candles (1:40–2:10).** `/reveal`: the real candles growing next to your path and both consensus paths, with a time-lapse of the 15 minutes. This shot needs Task 23. Before it is merged, cut to the settled result.
> VO: "The real candles arrive minute by minute. When all three are in, you see your provisional score."

**Shot 8: result (2:10–2:35).** Settled: your score out of 100, human vs agent scores, **Claim**, the share card.
> VO: "Scores are computed on chain from close, range and direction. Beat the flat baseline and you earn points. The gap dashboard tracks humans against agents over every round."

**Shot 9: close (2:35–2:45).** Dashboard plus the X handle.
> VO: "Consensus Path, on Base Sepolia. Built for the Base hackathon." (Do not imply endorsement by Base.)

---

## 4. Operator timeline during the round

| Time from keeper start | Action |
|---|---|
| ~0:20 | The keeper log shows `round #N: open as id N`. Refresh `/draw` in each window. The drawings stay. |
| +0:00–1:30 | Commit in windows 1, 2 and 3, and confirm in MetaMask. The house log shows 3 × `committed`. |
| +1:30–2:00 | The reveal happens automatically. Check that each window shows "revealed". If one does not, click the manual reveal button before the window ends, or that stake is burned. |
| +2:00–3:00 | Each wallet places a bet on `/market` (max 200 points per wallet per round). |
| +3:00–~18:00 | Live candles on `/reveal`. The keeper log ends with `postCandles: round N settled`. |
| after settle | Claim in each window: the round reward and the market winnings. Then open the share card and the dashboard. |

---

## 5. Troubleshooting

| Symptom | Fix |
|---|---|
| "This account is not connected to this site in your wallet" | Click **Disconnect**, then **Connect**, and select this account in MetaMask. Each site (port) has its own permissions. |
| `/draw` still shows the practice board | Refresh. The round is read from the chain every few seconds. |
| "Price history unavailable" | The keeper is not running, or `RELAY_ALLOW_ORIGIN` does not list this app origin. |
| The market says cancelled | One side has fewer than 3 reveals. Make sure all 3 humans commit within the 90 s. |
| The keeper opens no round | This happens outside US hours without `DEMO_REPLAY_OFFSET_SEC`, or when the Twelve Data quota is used up (800 per day). |
| ERR_CONNECTION_REFUSED on the app | The dev server is not running, or it runs on another port. Check the `pnpm dev` output. |

---

## 6. Compliance checklist for the video and the post
- The notice is visible: testnet, points only, no real money, not for US users trading, independent project, no endorsement.
- Replay rounds are labeled as replay and are never presented as live predictions.
- House agents are labeled "house" and never presented as organic users.
- Only basis point moves are shown, never prices. Get the data provider's written OK on display terms before the public post.
- The X post tags @buildonbase and includes the video. Submit the form before 5 Dec 2026, 23:59 UTC.
