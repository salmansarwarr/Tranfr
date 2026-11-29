# Testnet evidence: full lifecycle

> **Current evidence: the v2.2 run below** (typed-claim refund must be plain
> CKB; binary verified by CI). Every run after it is kept as a historical
> record and no longer describes the deployed contract.

## v2.2 run: plain-refund rule, CI-verified binary, fresh role addresses (current)

Run on CKB testnet (Pudge) on 2026-11-21, after the in-place Type ID upgrade
to the v2.2 binary (`docs/deployment.md`):

| Field | Value |
|---|---|
| `code_hash` (Type ID) | `0x7d7d5a86026e7c65e173db3d8915201d7879612ad4afcb28c7a4ae73288d5080`, `hash_type = type` |
| Cell dep | `0xdcd67ea1d20bd96340a6d11e6082904320ede1f962f947a525df6ab3528ca4be` index `0` |
| Binary data hash | `0xa914eb9630eaf6b0b5668c3b65a17344152a9ea0de6618c45ced556c9e4110dd` |
| Binary sha256 / size | `81c136e999b8b1be072211a0abc3d27072a08c58b15d86bfc63cf08d768c72d6` / 40856 bytes |
| Source | commit `862e200`; the code cell holds GitHub Actions' own artifact from [run 44902774047](https://github.com/salmansarwarr/Tranfr/actions/runs/44902774047) |

**Fresh role addresses.** New owner and recipient keys, generated for this run
and confirmed at 0 CKB beforehand (not the previous run's keys). The first
step funds each with one 200 CKB cell. Driven by `scripts/testnet-lifecycle.ts`
(`start`, then `udt`, then `finish`, sequentially); no retries or resumes.

| Role | Address |
|---|---|
| Owner | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqwgcet8q4989aj04s50dguxd99cv36y76gtpdgdx` |
| Recipient | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsq0d9wqa7fa28wn4l6a5j8t0w4pnuexhqucp04aut` |
| Funder | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqvap25ph43qd3f7yxtgmmqwa343hgj2mpsh6ct9r` |

### Plain lifecycle (`start` + `finish`)

| Step | Tx hash | Block | Epoch | Detail |
|---|---|---|---|---|
| Fund owner and recipient | [`0x21b82fdd…3b1b82c9`](https://pudge.explorer.nervos.org/transaction/0x21b82fdd3c1625fedfb9199e7673b667b7dbe3618f9d3aabcdcac0c93b1b82c9) | 23136502 | 14231+1050/1800 | 200 CKB to each fresh role address |
| Create A | [`0x2d4c16e1…5382a961`](https://pudge.explorer.nervos.org/transaction/0x2d4c16e11d3adce00b4519b59e3ce7893111cce972ea2b622e99c33d5382a961) | 23136505 | 14231+1053/1800 | 200 CKB, deadline 14232+7/12 |
| Create B | [`0x5bb4eb53…5d5c5463`](https://pudge.explorer.nervos.org/transaction/0x5bb4eb53341d0a9c11893b9489d5eaaed62558a9a16b27cef707df765d5c5463) | 23136508 | 14231+1056/1800 | 200 CKB, deadline 14232+117/200 |
| Create C | [`0xfa545c91…c47d87e1`](https://pudge.explorer.nervos.org/transaction/0xfa545c9124dac08352064a457f758393b17333d3e2607d4205b64f24c47d87e1) | 23136511 | 14231+1059/1800 | 200 CKB, deadline 14232+44/75 |
| Renew A (extend) | [`0xe32edb31…8b03cd8a`](https://pudge.explorer.nervos.org/transaction/0xe32edb313fcdb4b1d56e53dc8831fef65b2b360ab3eab047cb8807fb8b03cd8a) | 23136514 | 14231+1062/1800 | deadline 14232+7/12 → 14232+353/600 |
| Owner reclaim C (before deadline) | [`0x51a1b7e4…fd4ca39c`](https://pudge.explorer.nervos.org/transaction/0x51a1b7e4b72a15ca7b9ab6b58a23bb4fa88685eeded8bb7f6371b3a9fd4ca39c) | 23136518 | 14231+1066/1800 | 200 CKB to owner; owner path unconditional |
| Early claim A, via SDK | — | — | — | refused client-side: *"Recovery is not yet eligible: the embedded deadline has not passed"* |
| Early claim A, SDK check bypassed, sent to node | — | — | — | rejected by the node: `Immature(Inputs[0]): the transaction is immature because of the since requirement` |
| Recipient claim A (at/after deadline) | [`0x9b88215d…8c3bf63d`](https://pudge.explorer.nervos.org/transaction/0x9b88215d4a13df26bfba0d3d6088289ddcf83a23403b3a63fcbecb9c8c3bf63d) | 23139238 | 14233+186/1800 | 200 CKB to recipient; `since 0x2002580161003798`; authorized by a recipient-locked input |
| Owner reclaim B (after deadline) | [`0x5723d727…3cc7e2d0`](https://pudge.explorer.nervos.org/transaction/0x5723d727875bc219300a35a57d56ba9db72497ebff03942e8543492c3cc7e2d0) | 23139241 | 14233+189/1800 | 200 CKB to owner; owner can still reclaim after the deadline |

A and B were confirmed no-longer-live immediately after being spent.

### UDT (typed-cell) lifecycle (`udt`)

This is the path the v2.2 change touches: the claim passes because the SDK's
owner refund at the anchor (output 0) is plain CKB, as the lock now requires.

| Step | Tx hash | Block | Epoch | Detail |
|---|---|---|---|---|
| Fund recipient (for the token cell) | [`0x52e0f22a…8679591e`](https://pudge.explorer.nervos.org/transaction/0x52e0f22acd8b42246925f2d873c85a372ffc62d541418535168578778679591e) | 23136522 | 14231+1070/1800 | 300 CKB to recipient |
| Create U (UDT Tranfr cell) | [`0xd0a6a756…90ac546d`](https://pudge.explorer.nervos.org/transaction/0xd0a6a7560849c4caadda9c73cc9fdf03c3c6b5ac091a4c4a7fd61c3f90ac546d) | 23136525 | 14231+1073/1800 | 1,000,000 xUDT, deadline 14232+107/180 |
| Recipient claim U (after deadline) | [`0x635536cd…f3e78d05`](https://pudge.explorer.nervos.org/transaction/0x635536cd2d2e3bb91862dbb7a0d3d93b432a1c41731b44e048182667f3e78d05) | 23139235 | 14233+183/1800 | 200 CKB refunded to owner at the anchor output as plain CKB; 1,000,000 xUDT to recipient; `since 0x2000b4006b003798`; authorized by a recipient-locked input |

U was confirmed no-longer-live immediately after being claimed.

**What this run does not show:** that a typed owner refund is rejected on
chain. The SDK can't build one, so that case is covered by the Rust tests in
`tests/src/tests.rs` against this exact binary, and by
`docs/evidence/cargo-test-typed-refund-before-fix.txt`, which shows the
previous binary accepted it. The `multisig` phase wasn't re-run; its last run
is in the v2.1 section below.

---

## Real MetaMask on the deployed demo

Run on 2026-11-28/29 by a person, by hand, on the deployed demo
(`tranfr-jet.vercel.app`, built from `7f9bb58`), against the v2.2 deployment.
Two **different MetaMask accounts in two Chrome profiles**, one per role,
connected through the demo's CCC connector:

| Role | Wallet | EVM account | CKB address the policy names (Omnilock) |
|---|---|---|---|
| Owner | MetaMask 13.57.0 | `0x544e3a8c5fcae915b842bbdd47f296d8c97a5c3c` | `ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgj238r4rzlet53twzzh0w50u5kmryh5hpuqqh00epl` |
| Recipient | MetaMask 13.58.0 | `0x760479e37863ddeac2d5e79fce009f54384a14df` | `ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjwcz8ncmcv0w74sk4u70uuqyl2suy59xlqqzlgmtc` |

CCC's MetaMask signer reported three CKB addresses for each account (Omnilock,
legacy Omnilock, PW-lock; screenshots 02 and 09), with the Omnilock one
recommended. Each transaction below was read back from the chain: inputs,
outputs and the Tranfr lock's args.

| Step (who clicks) | Tx | Detail |
|---|---|---|
| Fund each wallet's PW-lock address (setup, faucet stand-in) | [`0x6499c797…83e57417`](https://pudge.explorer.nervos.org/transaction/0x6499c797fbc952f05903a9870fc43bffe249c92470519c74c108e05983e57417) | 500 CKB to the owner's PW-lock address, 100 CKB to the recipient's; both Omnilock addresses left as they were |
| Owner: create, 200 CKB, 1-epoch period (MetaMask signs) | [`0xc16ec4b5…85369f92`](https://pudge.explorer.nervos.org/transaction/0xc16ec4b54ca7cf410539a3315315c8f419b72e2d4ee7f89eaf2deb8185369f92) | Tranfr cell: owner = the owner's Omnilock address, recipient = the recipient's Omnilock address, deadline 14275 + 307/450 |
| Owner: renew with a 1-epoch delay (Update policy → Renew; MetaMask signs) | [`0x1a4229e9…8f8413d8`](https://pudge.explorer.nervos.org/transaction/0x1a4229e98d9ee1bf185667e6af21988f7cd60b1e15a0f7b4872e44bf8f8413d8) | spends the cell and an input from the owner's Omnilock address; new deadline 14275 + 157/225 |
| Recipient: track the renewed cell by its tx hash | — | opens on the recipient view; the recipient-funding notice names the recipient's Omnilock address ("Send at least 63 CKB"), and Attempt claim is disabled |
| Recipient: reopen after the deadline (epoch 14275 + 1261/1800), named address still empty | — | **DEADLINE PASSED**; funding notice still shown; **Attempt claim still disabled** (11) |
| Fund the named recipient address (setup) | [`0x63c97960…3b2b6c4c`](https://pudge.explorer.nervos.org/transaction/0x63c97960047bc778228b484f09ee401a62b3cbfba5284091c71322333b2b6c4c) | 100 CKB to the recipient's Omnilock address, which held 0 before |
| Recipient: reload | — | notice gone; "Ready to authorize: the recipient address holds 100 CKB."; **Attempt claim enabled** (12) |
| Recipient: claim after the deadline (MetaMask signs) | [`0x0b9107a9…2fbfe212`](https://pudge.explorer.nervos.org/transaction/0x0b9107a99f58237dd9c3561dfd893ee0c1e8b4936b078e75618274ae2fbfe212) | committed. Input 0 is the renewed Tranfr cell (200 CKB), with since = the deadline (`0x2000e1009d0037c3`, 14275 + 157/225). Input 1 is the 100 CKB cell at the recipient's Omnilock address, which authorizes the claim. Output 0 is 200 CKB and output 1 is 99.99999386 CKB change, both to the recipient's Omnilock address |

**What this run does and doesn't cover.**
- It covers real MetaMask signing on the create, renew and recipient-claim
  paths through the deployed site. On the deployed site it also covers the
  new recipient-funding notice keeping the claim disabled, before and after
  the deadline, until the named address was funded.
- The owner's Omnilock address already held CKB (9,399.99918215 CKB from an
  earlier faucet top-up), and the create transaction spent only that address's
  cells. So this run does **not** exercise the change-to-owner case, where the
  owner address starts empty. That case ran live with test wallets ("Owner
  wallet funded only on another address" below). So the real-MetaMask claim
  went through the new dashboard funding check but **not** through the new
  create flow's change-to-owner path. The test-wallet run "Recipient claim
  gated by the funding notice" below covers both in one cycle.
- No owner reclaim has been signed in real MetaMask. Reclaim has run live
  only with test wallets.
- The claim is a plain-cell claim; no typed (UDT) cell was used with
  MetaMask.

**Confusing in the wallet flow:**
1. MetaMask's signature prompt shows whichever EVM network MetaMask
   happens to be on: **"Network: BNB Chain"** for create and **"Ethereum"**
   for the claim (13), never CKB. It also shows a red **"Request from ⚠
   tranfr-jet.vercel.app"** warning. Its main button reads **"Review alert"**
   until the alert is opened; only then does it show **Confirm** (03, 04).
   A user has to accept a security warning about an unfamiliar site to sign.
2. The prompt shows only **"CKB transaction: 0x…"**, a 32-byte hash: nothing
   about the amount, the recipient or which cell is spent (03, 07, 13). The user
   can't check from MetaMask what they are signing.
3. The dashboard's owner and recipient cards show the 20-byte lock-hash
   prefix (`0xd367861e…921ffc0b`), not a `ckt1…` address, so it can't easily
   be matched to an address the user knows (05, 10).
4. A wallet that is only a recipient still sees the owner-funding notice on
   the create screen ("The address that will own this policy … holds no CKB
   of its own yet"), which is about creating, not claiming (09).
5. The owner's browser still showed the leftover-keys notice from an older
   version of the demo (01).
6. After a successful claim, the dashboard showed no "claimed" state. The
   badge said **LOADING**, and a red error read "No live Tranfr cell at
   0x1a42… (not found or already spent)". Only the activity ledger said
   "Claim committed" (14), so a successful claim looked like a failure.
   **Changed in `c2107d5`:** a claim or reclaim sent from the page now shows
   a CLAIMED/SPENT outcome with its transaction, and a cell spent elsewhere
   shows a neutral "already spent" message. That change is covered by
   mocked-chain e2e tests (`demo/e2e/spent-state.spec.ts`) only; it has
   **not** been re-run with real MetaMask or on testnet.

Screenshots, in `docs/evidence/real-wallet-metamask/`:

| File | Shows |
|---|---|
| `01-owner-connected.png` | Owner connected; the MetaMask account; the wallet row and balance |
| `02-owner-three-addresses.png` | The owner wallet's three CKB addresses, "owns new policies" on the Omnilock one |
| `03-create-signature-prompt-alert.png` | The create signing prompt: BNB Chain network, the site warning, "Review alert" |
| `04-create-signature-prompt-confirm.png` | The same prompt after reviewing the alert: Confirm |
| `05-owner-dashboard-after-create.png` | Owner dashboard after the create committed |
| `06-renew-delay-1.png` | Update policy with a 1-epoch delay |
| `07-renew-signature-prompt.png` | The renew signing prompt |
| `08-recipient-connected-empty.png` | Recipient connected, 0 CKB, the funding hint |
| `09-recipient-three-addresses-funded-pwlock.png` | The recipient wallet's three addresses after funding: 100 CKB on PW-lock only |
| `10-recipient-dashboard-funding-notice.png` | The recipient's dashboard: recipient view, funding notice, claim blocked |
| `11-recipient-deadline-passed-unfunded.png` | After the deadline, named address still empty: DEADLINE PASSED, notice shown, Attempt claim disabled |
| `12-recipient-funded-ready.png` | After funding the named address: "Ready to authorize … holds 100 CKB", Attempt claim enabled |
| `13-claim-signature-prompt.png` | The claim signing prompt (Ethereum network, site warning, CKB transaction hash) |
| `14-after-claim.png` | After the claim, on the build this run used: the ledger says "Claim committed", while the main panel shows the "No live Tranfr cell" error (item 6) |

## Demo click-through with two CCC wallets (current)

The demo UI driven on testnet with Playwright (`demo/e2e/lifecycle.spec.ts`)
on 2026-11-26/27, against the v2.2 deployment above. No keys are generated in
the page: each role is a separate wallet, connected through the demo's real
CCC connector in its own browser context, as two people would use it. The
wallets are EIP-6963 test wallets (`demo/e2e/test-wallet.ts`) that CCC drives
exactly as it drives MetaMask, so both roles are **Omnilock** addresses and
authorize through Omnilock, not `secp256k1_blake160`.

| Role | Wallet address (Omnilock) |
|---|---|
| Owner | `ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgj98g9yxsu84z5apw5qk7yntddgaawdvp0qqjglr86` |
| Recipient | `ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjz7et8av7a06xrhen7hcvjuz8w3e4q0geqqwrm9ul` |

| Step (who clicks) | Tx | Detail |
|---|---|---|
| Fund the owner's wallet (setup, faucet stand-in) | [`0xbb70a2d9…884d3ecc`](https://pudge.explorer.nervos.org/transaction/0xbb70a2d9f269b920cee1c8ef371152131ca717ed5520473c5ffb6ad8884d3ecc) | 1,000 CKB |
| Fund the recipient's wallet (setup) | [`0x05668887…f77928e9`](https://pudge.explorer.nervos.org/transaction/0x0566888751d057dd41fb10594529438f64cd0a4f3db748a05e37169df77928e9) | 200 CKB |
| Owner: create A | [`0x42a6f8cb…aac32631`](https://pudge.explorer.nervos.org/transaction/0x42a6f8cbc54dfd2cef857178d7f7c2323ae7e7da0e1b6eba56d4bc8caac32631) | 200 CKB, recipient = the recipient wallet's address, 1-epoch deadline |
| Owner: create B | [`0xfc8ec4cd…7e9a7062`](https://pudge.explorer.nervos.org/transaction/0xfc8ec4cd424d27cdb6d28336580d1c609820588137feb52154a278ef7e9a7062) | same |
| Owner: create C | [`0x40b889aa…0ba245da`](https://pudge.explorer.nervos.org/transaction/0x40b889aaf9cdf0d45c4ca4df9702a6cd7c026dc4ac47523b43cc4fd20ba245da) | same |
| Recipient: track A by tx hash | — | dashboard opens on the recipient view by itself; **Attempt claim disabled** before the deadline |
| Owner: renew A (Update policy → Renew) | [`0x222bde21…a85854b4`](https://pudge.explorer.nervos.org/transaction/0x222bde217b502aa9069342dceb066dcbde9da324a1e4efe35cc49136a85854b4) | authorized by an Omnilock input from the owner's wallet |
| Owner: reclaim C before its deadline | [`0x8029c630…505b68bd`](https://pudge.explorer.nervos.org/transaction/0x8029c630ee3e9ecb432a22850dbcecb3acb473f0b8005ae52c166fd3505b68bd) | 200 CKB back to the owner's wallet |
| Recipient: claim A after the deadline | [`0xdf945f55…2a54e5d3`](https://pudge.explorer.nervos.org/transaction/0xdf945f5540232f19c04c37e01000f8a68c3afb1e8e2d25d962b551d32a54e5d3) | 200 CKB to the recipient's wallet, re-checked from the chain |
| Owner: reclaim B after the deadline | [`0x3205cbbd…11939b83`](https://pudge.explorer.nervos.org/transaction/0x3205cbbdc5a8f331c74967470b46f4918eeaf159d5bfe799c937269111939b83) | owner can still reclaim after the deadline |

**What went wrong during this run.** The `finish` phase first waited inside
pages opened before the deadline; it hung, and was stopped about 19 hours
later with A and B still unspent. Re-run in freshly opened pages, it
completed in 1.6 minutes (the last two rows). The cause was the test machine,
not the app (`docs/evidence/demo-long-open-page-diagnostic.txt`): the machine
was suspended through the deadline, and when its network dropped, the Vite
dev server's live-reload client reloaded the pages, which put them back on
the create screen, so the dashboard badge the test waited for could never
appear. The deployed site is a static build with no live-reload client, and
the diagnostic shows a running page reconnecting and updating by itself after
5.5 hours of sleep with no network. The same machine-sleep pattern explains
the 2026-11-20 incident. `demo/e2e/lifecycle.spec.ts` now waits for the
deadline from Node and opens the pages afterwards.

The rows above predate the change that makes create send its change to the
owner address (`completeFeeChangeToLock`); that run used `completeFeeBy`, and
its owner wallet was funded on the owner address itself. The run below covers
the new create flow.

### Owner wallet funded only on another address (`owner-funding`)

Run on 2026-11-28 (`PHASE=owner-funding`) with the working tree that adds
change-to-owner, against the same v2.2 deployment. A fresh test wallet was funded
**only on its PW-lock address**, not on the Omnilock address that owns new
policies, so the owner address started with no cells at all. The demo showed
the empty-owner-address notice ("at least 63 CKB": an Omnilock cell is 8 + 32
+ 1 + 22 bytes). Each check below was read back from the chain by the spec.

| Role | Address |
|---|---|
| Owner (recommended, Omnilock) | `ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjlqrsadmuc9jsxtkledrn0xkdpzpkq7qdqqtfnxq7` |
| Same wallet's PW-lock address (the only one funded) | `ckt1qpvvtay34wndv9nckl8hah6fzzcltcqwcrx79apwp2a5lkd07fdxxq0cqu8twlxpv5pjah7tgume4nggsds8srggn4ce3` |

| Step (who clicks) | Tx | Detail |
|---|---|---|
| Fund the PW-lock address only (setup) | [`0x681b7da9…12ec84ad`](https://pudge.explorer.nervos.org/transaction/0x681b7da92f248933d4ac11430af76af07ea3d50471e5102e76ca163b12ec84ad) | 500 CKB; owner-address balance checked to be 0 |
| Owner: create | [`0x6885929c…f865b600`](https://pudge.explorer.nervos.org/transaction/0x6885929c74f897c3ebda6c6ae627263fc012f2b4eae58a0593f17deaf865b600) | 200 CKB policy; every input from the PW-lock address; change cell of 299.99981129 CKB, plain, at the **owner** address (output 1) |
| Owner: renew (Send heartbeat) | [`0xd0471912…7a7b468b`](https://pudge.explorer.nervos.org/transaction/0xd04719124c5bfd82de0defde4726283304c9f9784aeb9e95664b77de7a7b468b) | authorized by an owner-address (Omnilock) input |
| Owner: reclaim | [`0x219d1ef7…c836f0ce`](https://pudge.explorer.nervos.org/transaction/0x219d1ef7ddca8db1890af884c8e8c85c2a827edbbe384392ec31f979c836f0ce) | spends the renewed cell, authorized by an owner-address input |

### Recipient claim gated by the funding notice (`recipient-claim-start` + `recipient-claim-finish`)

Run on 2026-11-28 (create at 17:05 UTC, claim at 21:42 UTC) with the same
working tree, against the same v2.2 deployment. This is the live recipient
claim through the new create flow (change-to-owner) and the new dashboard
check of the recipient's funding. **Both roles were test wallets** (the
EIP-6963 wallet in `demo/e2e/test-wallet.ts`). These were two separate fresh
wallets, each connected in its own browser context, not real MetaMask. Each
wallet was funded only on its PW-lock address, so neither Omnilock address,
the ones the policy names, held anything at the start. Each check below was
read back from the chain or the page by the spec.

| Role | Address |
|---|---|
| Owner (Omnilock, named in the policy) | `ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjvz8evm3048ycq039nrp9mhtw0jrujqs8qq7q7nrz` |
| Owner wallet's PW-lock address (the only one funded) | `ckt1qpvvtay34wndv9nckl8hah6fzzcltcqwcrx79apwp2a5lkd07fdxxqtq37txutafexqrufvccfwa6mnuslysypct4e5xw` |
| Recipient (Omnilock, named in the policy) | `ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjswnu34zzy4j595s702r7dmzc9yj3hgyaqqvg46rt` |
| Recipient wallet's PW-lock address (funded first) | `ckt1qpvvtay34wndv9nckl8hah6fzzcltcqwcrx79apwp2a5lkd07fdxxqvr5lydgs39v4pdy8n6slnwckpfy5d6p8gfvu66d` |

| Step (who clicks) | Tx | Detail |
|---|---|---|
| Fund the owner wallet's PW-lock address only (setup) | [`0xc5f03dfe…d85cbe4b`](https://pudge.explorer.nervos.org/transaction/0xc5f03dfe2e26688be241a5dbac3bb6af07c4457c1300f0d43f0a2409d85cbe4b) | 500 CKB; the owner address is empty and the demo shows the "at least 63 CKB" notice |
| Owner: create A, 1-epoch deadline, naming the recipient's Omnilock address | [`0x93c43139…3c012c7b`](https://pudge.explorer.nervos.org/transaction/0x93c43139947bd35d2bcdc0884f328652e6b85528de520c081d6cd65f3c012c7b) | 200 CKB; deadline epoch 14275 + 1003/1800; change of 299.9998864 CKB, plain, at the owner address (output 1) |
| Fund the recipient wallet's PW-lock address, not the named one (setup) | [`0x559740f6…26386dfd`](https://pudge.explorer.nervos.org/transaction/0x559740f61df124ecbd0c7ace16a24eb5e634f838c0cfc136bda8b3f626386dfd) | 100 CKB |
| Recipient: track A before the deadline | — | funding notice shown, naming the Omnilock address; **Attempt claim disabled** |
| Recipient: reopen A after the deadline (epoch 14275 + 1211/1800) | — | **DEADLINE PASSED**; notice still shown ("Send at least 63 CKB"); **Attempt claim still disabled**, so the gate holds once claiming is allowed |
| Fund the named recipient address (setup) | [`0x8dc7f118…c5165d8e`](https://pudge.explorer.nervos.org/transaction/0x8dc7f1189f420b29ac78e02d204610e0100355691822d7d4c232277ac5165d8e) | 100 CKB |
| Recipient: reload | — | notice gone; "Ready to authorize: the recipient address holds 100 CKB."; **Attempt claim enabled** |
| Recipient: claim A | [`0x430b16a4…a7b3c207`](https://pudge.explorer.nervos.org/transaction/0x430b16a4d683f9a7e784708e33bc32edb4a8638e98c3c68139e079caa7b3c207) | committed; spends A; authorized by an input from the named (Omnilock) address; output 0 is 200 CKB to that address |

Screenshots are in
[`docs/evidence/recipient-claim-test-wallets/`](evidence/recipient-claim-test-wallets/):
`rc-01-owner-address-empty.png`, `rc-02-created.png`,
`rc-03-recipient-before-deadline.png`, `rc-04-deadline-passed-unfunded.png`
(the notice and disabled button after the deadline),
`rc-05-funded-ready.png`, and `rc-06-claimed.png`.

---

## Reproducible-build run: v2.1 source, fresh role addresses (superseded — pre-v2.2 binary)

> Against the binary before the plain-refund rule (`95c71589…`, data hash
> `0xb4171af7…`), which GitHub CI could not reproduce byte-for-byte
> (`docs/evidence/tranfr-lock-reproducible-build-95c71589.txt`). Kept as history.

Run on CKB testnet (Pudge) on 2026-11-21 against the deployment as it was
then (step 2 of "How this cell got here" in `docs/deployment.md`):

| Field | Value |
|---|---|
| `code_hash` (Type ID) | `0x7d7d5a86026e7c65e173db3d8915201d7879612ad4afcb28c7a4ae73288d5080`, `hash_type = type` |
| Cell dep | `0x36a799b1c9fa28841bb45b26822d70e0904d972dd18680c58a8841b2d80a6c06` index `0` |
| Binary data hash | `0xb4171af7b8293e3e702cd0b2df5fac861717011381e2909aa66d3f36c0d25493` |
| Binary sha256 / size | `95c715892d1932c7b7bde737e775bf748494380991de8b5cb1b792ecdc036e8f` / 40848 bytes |

The contract source is unchanged from the v2.1 run below; this binary was
redeployed because v2.1's could not be reproduced from a clean build
(`docs/evidence/tranfr-lock-reproducible-build-95c71589.txt`). This run checks the
redeployed binary end to end.

**Fresh role addresses.** Unlike every earlier run, the owner and recipient
were brand-new keys generated for this run, with a confirmed balance of 0
CKB beforehand. The run's first step funds each with one 200 CKB cell, which
the lock requires because each role must provide an input locked to its own
address. So nothing here depends on cells left over from an earlier run.

| Role | Address |
|---|---|
| Owner | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqdp9spksh2lhmx85fp70n9cgevmpjuydxc5dcs68` |
| Recipient | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqvgy5u50nk0lq77fxsdzkusdhkku8leg0g7esldd` |
| Funder (creates cells; owns the code cell) | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqvap25ph43qd3f7yxtgmmqwa343hgj2mpsh6ct9r` |

Driven by `scripts/testnet-lifecycle.ts`, run as `start`, then `udt`, then
`finish`, sequentially in one session. No retries or resumes were needed.

### Plain lifecycle (`start` + `finish`)

| Step | Tx hash | Block | Epoch | Detail |
|---|---|---|---|---|
| Fund owner and recipient | [`0x310d0527…ce74ed9`](https://pudge.explorer.nervos.org/transaction/0x310d05277958486ad2018838205d938365b1b0d23584b5d46288ece73ce74ed9) | 23129677 | 14227+1425/1800 | 200 CKB to each fresh role address |
| Create A | [`0x8dc8b95c…465c3254`](https://pudge.explorer.nervos.org/transaction/0x8dc8b95c47ba131af43e7866e3d4fa793b14f4a54213f0c084021573465c3254) | 23129680 | 14227+1428/1800 | 200 CKB, deadline 14228+19/24 |
| Create B | [`0xdf539692…ccc88e95`](https://pudge.explorer.nervos.org/transaction/0xdf5396921977abd1a575af960233279a07cc9a3ddb32dcddf8799a66ccc88e95) | 23129684 | 14227+1432/1800 | 200 CKB, deadline 14228+1429/1800 |
| Create C | [`0x55b50bef…fff55d29`](https://pudge.explorer.nervos.org/transaction/0x55b50bef3be6a723aa8e39a768da0c33e2a37fd980ad5d316203eb86fff55d29) | 23129687 | 14227+1435/1800 | 200 CKB, deadline 14228+179/225 |
| Renew A (extend) | [`0x5b7646bd…a296528d`](https://pudge.explorer.nervos.org/transaction/0x5b7646bda56153461b70a8e7f6956bf247f9c8b7b319ceebf9362d30a296528d) | 23129692 | 14227+1440/1800 | deadline 14228+19/24 → 14228+359/450 |
| Owner reclaim C (before deadline) | [`0x5d6e97fd…1c050880fc`](https://pudge.explorer.nervos.org/transaction/0x5d6e97fdfced57f839967bc6e91c825481034c94fe38e9ec75e82c1c050880fc) | 23129696 | 14227+1444/1800 | 200 CKB to owner; owner path unconditional |
| Early claim A, via SDK | — | — | — | refused client-side: *"Recovery is not yet eligible: the embedded deadline has not passed"* |
| Early claim A, SDK check bypassed, sent to node | — | — | — | rejected by the node: `Immature(Inputs[0]): the transaction is immature because of the since requirement` |
| Recipient claim A (at/after deadline) | [`0xbfb0057e…b229d522`](https://pudge.explorer.nervos.org/transaction/0xbfb0057eaf7eee3521da5f7508819d0674f6957324bbcbbd8590f0deb229d522) | 23135140 | 14230+1488/1800 | 200 CKB to recipient; `since 0x2001c20167003794`; authorized by a recipient-locked input |
| Owner reclaim B (after deadline) | [`0xf76483a4…7339df5b8`](https://pudge.explorer.nervos.org/transaction/0xf76483a45cf3dc446165b44d62ef1e119fd9dfd958d04d011841abf7339df5b8) | 23135143 | 14230+1491/1800 | 200 CKB to owner; owner can still reclaim after the deadline |

A and B were confirmed no-longer-live immediately after being spent.

### UDT (typed-cell) lifecycle (`udt`)

| Step | Tx hash | Block | Epoch | Detail |
|---|---|---|---|---|
| Fund recipient (for the token cell) | [`0xa0fd7aeb…be3e82c`](https://pudge.explorer.nervos.org/transaction/0xa0fd7aeb59023a1400e3cac6a700e58be906a9691768877c93ad6ccdfbe3e82c) | 23129701 | 14227+1449/1800 | 300 CKB to recipient |
| Create U (UDT Tranfr cell) | [`0xe53032ef…12ee83f2`](https://pudge.explorer.nervos.org/transaction/0xe53032ef174c25c9cb8ba70f6b8d2eec188b3dd24a9f8b55be7e0b0012ee83f2) | 23129704 | 14227+1452/1800 | 1,000,000 xUDT, deadline 14228+161/200 |
| Recipient claim U (after deadline) | [`0x768b1088…dc1e26ba`](https://pudge.explorer.nervos.org/transaction/0x768b1088803052a36bc18ea4160ba868e0293c40078dc111410a162fdc1e26ba) | 23135135 | 14230+1483/1800 | 200 CKB capacity refunded to owner at the anchor output; 1,000,000 xUDT to recipient; `since 0x2000c800a1003794`; authorized by a recipient-locked input |

U was confirmed no-longer-live immediately after being claimed.

**Not re-run here:** the `multisig` phase (non-`secp256k1_blake160` owner
lock). It was not part of this request. Its last run, against the identical
contract source, is in the v2.1 section below.

---

## v2.1 run: cross-lock-group refund fix, issue #1 (superseded — binary not reproducible)

> Same contract source as the superseded reproducible-build run above (not
> the current v2.2 run, which adds the plain-refund rule), against the earlier
> deployment (`code_hash 0xc1f89f48…`), whose binary couldn't be rebuilt
> byte-for-byte from a clean tree (`docs/deployment.md`). Kept as history.

Run on CKB testnet (Pudge) on 2026-11-18/19 against the deployed v2.1 lock
(`code_hash 0xc1f89f48d3a7ffb3ba31958499ac8b3c8ff376bbaae8017d15420abef2c8fb99`,
`hash_type = type`; see `docs/deployment.md`). This redeploys the same
input-presence-authorization mechanism as the v2 run below, with one fix: the
typed-cell recipient refund is now anchored to a position unique to each
script group (its own first input's transaction-wide index) instead of
summed by scanning every output for an owner-prefix match transaction-wide,
closing the cross-lock-group double-count described in issue #1
(`docs/security-model.md` §4.6). The cross-group invariant itself is
exercised directly against the lock in `tests/src/tests.rs`'s
`two_recipient_groups_sharing_an_owner_cannot_double_count_a_refund`, since
the SDK only ever builds single-group transactions; this testnet run instead
re-verifies that ordinary single-group use (plain, UDT, and a non-`secp256k1`
owner lock) still works unchanged against the fixed binary.

Same keys as the v2 run below. Driven by `scripts/testnet-lifecycle.ts`
(`start`/`finish`/`udt`/`multisig`). The `udt` and `multisig` phases were
first run concurrently in the background; both hit a transient websocket
disconnect / RBF fee conflict from sharing the funder key mid-flight and were
resumed sequentially (the script is resumable: a step's tx hash is recorded
before waiting on it, so a resume just skips completed steps).

### Plain lifecycle (`start` + `finish`)

| Step | Tx hash | Block | Epoch | Detail |
|---|---|---|---|---|
| Create A | [`0x7e93bf49…e994e9963c`](https://pudge.explorer.nervos.org/transaction/0x7e93bf495642983a20c961a8c9e4e20fbca65c01e68fd7fb93a858e994e9963c) | 23105040 | 14214+188/1800 | 200 CKB, deadline 14215+37/360 |
| Create B | [`0xffaad45a…68821373e`](https://pudge.explorer.nervos.org/transaction/0xffaad45a8b9f45d9f576ce19d2984b311dbc43ec876e69b241fdaaf68821373e) | 23105044 | 14214+192/1800 | 200 CKB, deadline 14215+21/200 |
| Create C | [`0x59932385…b7e0a5616`](https://pudge.explorer.nervos.org/transaction/0x59932385d1f59a08c610d5bdfdd8f7c8a95845577d8a36786c2ee37b7e0a5616) | 23105047 | 14214+195/1800 | 200 CKB, deadline 14215+8/75 |
| Renew A (extend) | [`0x246543ea…3102cfb9a`](https://pudge.explorer.nervos.org/transaction/0x246543eab16b476848ac4b89a75759afea0c1fcd49a59e780495ad33102cfb9a) | 23105051 | 14214+199/1800 | deadline 14215+37/360 → 14215+49/450 |
| Owner reclaim C (before deadline) | [`0x27bb43fa…938538fe65`](https://pudge.explorer.nervos.org/transaction/0x27bb43fa28583cf3ab71134284686c5213ec0f00816c0741ef5556938538fe65) | 23105057 | 14214+205/1800 | 200 CKB to owner; owner path unconditional |
| Early claim A, via SDK | — | — | — | refused client-side: *"Recovery is not yet eligible: the embedded deadline has not passed"* |
| Early claim A, SDK check bypassed, sent to node | — | — | — | rejected by the node: `Immature(Inputs[0]): the transaction is immature because of the since requirement` |
| Recipient claim A (at/after deadline) | [`0xc7931e01…42717b4d9`](https://pudge.explorer.nervos.org/transaction/0xc7931e0193fa3c1ecf2a7590179250677f3d9d5e49f729a8ebcbfdf42717b4d9) | 23107555 | 14215+903/1800 | 200 CKB to recipient; `since 0x2001c20031003787`; authorized by a recipient-locked input |
| Owner reclaim B (after deadline) | [`0xe4eead7b…7fa764672`](https://pudge.explorer.nervos.org/transaction/0xe4eead7b223d2fd3269a782f7495445009beb145799ed5b23153cd27fa764672) | 23107558 | 14215+906/1800 | 200 CKB to owner; owner can still reclaim after the deadline |

A and B were confirmed no-longer-live immediately after being spent.

### UDT (typed-cell) lifecycle (`udt`)

This is the exact rule the issue #1 fix changed: the recipient's claim must
refund the cell's whole capacity to the owner via the anchor output (output 0,
matching the Tranfr cell's own input 0), not via any owner-locked output
found by scanning.

| Step | Tx hash | Block | Epoch | Detail |
|---|---|---|---|---|
| Fund recipient (for the token cell) | [`0xed93a78f…714c7959f`](https://pudge.explorer.nervos.org/transaction/0xed93a78f1f69b446eb678932925117129ef1b3250791982ad6c7bab714c7959f) | 23105063 | 14214+211/1800 | 300 CKB to recipient |
| Create U (UDT Tranfr cell) | [`0x70619a6b…25189216`](https://pudge.explorer.nervos.org/transaction/0x70619a6b2dd961fd7ed28326ad0024bfcbd12176c2313da2bca6819b25189216) | 23105066 | 14214+214/1800 | 1,000,000 xUDT, deadline 14215+211/1800 |
| Recipient claim U (after deadline) | [`0x56a85ab4…4e8df090ce`](https://pudge.explorer.nervos.org/transaction/0x56a85ab4a127fb6521371909d787076a3a9a28b5fc44df44a856aa4e8df090ce) | 23107564 | 14215+912/1800 | 200 CKB capacity refunded to owner at the anchor output; 1,000,000 xUDT to recipient; `since 0x20070800d3003787`; authorized by a recipient-locked input |

U was confirmed no-longer-live immediately after being claimed.

### Non-`secp256k1_blake160` owner lock (`multisig`)

| Step | Tx hash | Block | Epoch | Detail |
|---|---|---|---|---|
| Fund the multisig lock | [`0xb37446c6…65aa290e`](https://pudge.explorer.nervos.org/transaction/0xb37446c6c59fa64a421f5a1c15b2ae5de34e3bf45b14025d809bff5365aa290e) | 23107569 | 14215+917/1800 | 150 CKB to the owner's 1-of-1 multisig address |
| Create M (owner = 1-of-1 multisig) | [`0x4edb56d2…afc65b249b`](https://pudge.explorer.nervos.org/transaction/0x4edb56d22be80012086c2657827d1ef5af347abd54b29233925099afc65b249b) | 23107572 | 14215+920/1800 | 200 CKB, deadline 14216+917/1800, `Secp256k1Multisig (1-of-1)` |
| Owner (multisig) reclaim M | [`0x339018d9…b72beb84cdf8`](https://pudge.explorer.nervos.org/transaction/0x339018d9ec616824c31e7e13dc123b7f5e5a1739cf1f4be96816b72beb84cdf8) | 23107575 | 14215+923/1800 | 200 CKB to owner; authorized by an input locked to the 1-of-1 multisig, not `secp256k1_blake160` |

M was confirmed no-longer-live immediately after being reclaimed.

**Takeaway:** every transaction above was accepted by consensus against the
fixed binary, confirming the redeploy preserved every ordinary single-group
behavior (plain, typed-cell refund, delegated non-secp256k1 authorization)
while closing the cross-lock-group double-count. The cross-group scenario
itself — two recipient-path groups sharing an owner, deliberately *not*
buildable by this SDK — is covered on-chain by the Rust integration test
(`tests/src/tests.rs`), not by a testnet transaction, since there is no SDK
call that constructs the vulnerable shape to test against a live node.

---

## v2 run: input-presence authorization, pre-fix (superseded)

> This run was made against the deployment that preceded the issue #1 fix
> above and is kept only as a historical record.

Run on CKB testnet (Pudge) on 2026-11-17/18 against the deployed v2 lock
(`code_hash 0x6a9b9b42c5784f18f10ed0ba924ec9e83dcdbef19bcbd959bae926d6e85799fb`,
`hash_type = type`; see `docs/deployment.md`). Covers the plain lifecycle, the
UDT (typed-cell refund) lifecycle, and — specific to this revision — a full
round trip with the owner role held by a 1-of-1 CKB multisig lock instead of
a plain `secp256k1_blake160` key, as evidence that authorization is genuinely
delegated to whatever lock a role's holder uses (`docs/security-model.md`
§2.4). Driven by `scripts/testnet-lifecycle.ts` (`start`/`finish`/`udt`/`multisig`),
the same SDK calls the demo makes. The `finish` and `udt` phases, each with a
~1-epoch wait for their cells' deadlines, were run concurrently in the
background rather than back-to-back, since neither depends on the other.

Keys (freshly generated for this run):

| Role | Address |
|---|---|
| Funder | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqdm7gujnrfnth52k8s52025ks2m7qw53msgda5lj` |
| Owner | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqvyhy9vlmlrux4np97f73ucy8ulzveph3q90yaau` |
| Recipient | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsq0uapeu3rayg5e8k6m5cufqaae9f3tr8sge7qexw` |

Epochs are shown as `number+index/length`.

### Plain lifecycle (`start` + `finish`)

Three 200 CKB cells were created, each with a 1-epoch deadline: **A**
(extended, then claimed by the recipient), **B** (reclaimed by the owner
after the deadline), **C** (reclaimed by the owner before the deadline).
Unlike v1, the owner's and recipient's builders each needed one of their own
cells present as the authorizing input (`docs/security-model.md` §5.4) — no
signature is verified by the lock itself.

| Step | Tx hash | Block | Epoch | Detail |
|---|---|---|---|---|
| Create A | [`0x7f575e5a…255c14d`](https://pudge.explorer.nervos.org/transaction/0x7f575e5a8cf5ea529f4439f7e261ccaeaeef47046d3cb8b0151b0fbdd255c14d) | 23096204 | 14209+352/1800 | 200 CKB, deadline 14210+349/1800 |
| Create B | [`0x5f797945…1de984ac`](https://pudge.explorer.nervos.org/transaction/0x5f79794584b991cd011d086b1032bdcbedf914dfe4442167cccf84631de984ac) | 23096207 | 14209+355/1800 | 200 CKB, deadline 14210+44/225 |
| Create C | [`0xd602c85d…d9010c14789`](https://pudge.explorer.nervos.org/transaction/0xd602c85da22a13c8fa940bf12783f76248245a96704631bb9acc9d9010c14789) | 23096210 | 14209+358/1800 | 200 CKB, deadline 14210+71/360 |
| Renew A (heartbeat) | [`0x495791ad…af84b7fe38`](https://pudge.explorer.nervos.org/transaction/0x495791adc0c93a293c9a36132b91a125fd9229628447cb93f22a59af84b7fe38) | 23096214 | 14209+362/1800 | deadline 14210+349/1800 → 14210+359/1800; authorized by an owner-locked input |
| Owner reclaim C (before deadline) | [`0x6dc63dfb…80868ec8516e`](https://pudge.explorer.nervos.org/transaction/0x6dc63dfb246fdca08f480e12a8db2fbe2b8ada43e168070b776d80868ec8516e) | 23096218 | 14209+366/1800 | paid to owner; owner path is unconditional, no since check |
| Early claim A, via SDK | — | — | — | refused client-side: *"Recovery is not yet eligible: the embedded deadline has not passed"* |
| Early claim A, SDK check bypassed, sent to node | — | — | — | rejected by the node: `Immature(Inputs[0]): the transaction is immature because of the since requirement` — consensus itself enforces the deadline, independent of the SDK |
| Recipient claim A (after deadline) | [`0x06219744…fce0375cc`](https://pudge.explorer.nervos.org/transaction/0x0621974443fdd4655cc66c08e2577fbfab6fda551e29923b0b7e2c0fce0375cc) | 23099680 | 14211+228/1800 | 200 CKB to recipient; `since 0x2007080167003782`; authorized by a recipient-locked input |
| Owner reclaim B (after deadline) | [`0x7677b4a5…2cb6ec656`](https://pudge.explorer.nervos.org/transaction/0x7677b4a5e1061bdb3ef8e18f785bbbd78b6f98c43bfef54a81dc0bc2cb6ec656) | 23099683 | 14211+231/1800 | 200 CKB to owner; owner can still reclaim after the deadline (§4.1) |

Both A and B were confirmed no-longer-live immediately after being spent.

### UDT (typed-cell) lifecycle (`udt`)

A 200 CKB cell **U** carrying a testnet xUDT (1,000,000 units) was created
with a 1-epoch deadline. The recipient's claim must refund the cell's whole
capacity to the owner and keep the tokens in a separately-funded cell
(`docs/spec.md` §5.1) — the lock itself enforces only the capacity refund.

| Step | Tx hash | Block | Epoch | Detail |
|---|---|---|---|---|
| Fund recipient (for the token cell) | [`0x8ea30edd…3618aaee6cf`](https://pudge.explorer.nervos.org/transaction/0x8ea30edd35941ad9978cb5b56b7a414a17f7d4340791ddc13bd9c3618aaee6cf) | 23096235 | 14209+383/1800 | 300 CKB to recipient |
| Create U (UDT Tranfr cell) | [`0xa944cea3…134fc435e`](https://pudge.explorer.nervos.org/transaction/0xa944cea3fe3d52f70022f0ec4b72bf571075810603b08a6dde40696134fc435e) | 23096239 | 14209+387/1800 | 1,000,000 xUDT, deadline 14210+383/1800 |
| Recipient claim U (after deadline) | [`0x6be28ad5…149b7beb0`](https://pudge.explorer.nervos.org/transaction/0x6be28ad5203995d0372bda607a48a32b14574eb0763921fd035aa29149b7beb0) | 23099685 | 14211+233/1800 | 200 CKB capacity refunded to owner (plain CKB); 1,000,000 xUDT to recipient; `since 0x200708017f003782`; authorized by a recipient-locked input |

U was confirmed no-longer-live immediately after being claimed.

### Non-`secp256k1_blake160` owner lock (`multisig`)

The evidence specific to this revision: the owner role held by a 1-of-1 CKB
multisig lock (`Secp256k1Multisig`), not the default secp256k1 lock, with a
full create → reclaim round trip.

| Step | Tx hash | Block | Epoch | Detail |
|---|---|---|---|---|
| Fund the multisig lock | [`0x715ec3a6…894bdc9dbc`](https://pudge.explorer.nervos.org/transaction/0x715ec3a65a6534e730933925ccd2c68c3e76ee82f48293aa7ab0cd894bdc9dbc) | 23096223 | 14209+371/1800 | 150 CKB to the owner's 1-of-1 multisig address — needed since that address starts with no cells of its own |
| Create M (owner = 1-of-1 multisig) | [`0xe1868bc8…c02bba288`](https://pudge.explorer.nervos.org/transaction/0xe1868bc86aa0a2f545be2571d33550a2427e5455c5ddb0bd0a6755fc02bba288) | 23096226 | 14209+374/1800 | 200 CKB, deadline 14210+371/1800, `owner_lock_hash_prefix` = the multisig lock's prefix |
| Owner (multisig) reclaim M | [`0x48d3cd80…5d292f2aab2`](https://pudge.explorer.nervos.org/transaction/0x48d3cd8096c76574d580b21bdbb74625a8f6bf2ee01f221632e075d292f2aab2) | 23096229 | 14209+377/1800 | 200 CKB to owner; authorized by an input locked to the 1-of-1 multisig, not a `secp256k1_blake160` lock |

M was confirmed no-longer-live immediately after being reclaimed.

**Takeaway:** every transaction above was built by the unmodified SDK
(`ownerSigner`/`recipientSigner` builder params) and accepted by consensus on
the first attempt — no retries, no manual fixes between steps. The multisig
run in particular confirms `docs/security-model.md` §2.4's central claim end
to end: a role's authorization comes from whatever lock its holder actually
uses, not from a fixed signature scheme the contract itself verifies.

---

> **Below this point: superseded (v1, signature-based lock).** Both runs
> recorded here were made against the signature-verifying lock binary
> (`docs/spec.md`'s prior revision: 72-byte args, owner/recipient prove
> themselves by recovering a secp256k1 signature), kept as a historical
> record only.

> **Two runs are recorded here.** The **refund-rule re-run**
> ([bottom of this file](#refund-rule-re-run)) is the current one: it was made
> against the deployed lock binary **with** the typed-cell capacity-refund rule
> (`docs/spec.md` §5.1, `code_hash 0x258d2a85…dd757a`) and covers both a plain
> lifecycle and a UDT cell. The **original run** (next section) predates that
> rule — it was made against the earlier binary (`code_hash 0xffc6b1c1…442bfd`)
> and exercises **plain CKB cells only**, where the rule is a no-op, so it stays
> valid for the plain path and is kept for the demo-UI (Playwright)
> click-through, which the re-run doesn't repeat.

## Original run (pre-refund binary, plain cells)

The complete Tranfr lifecycle, run on CKB testnet (`ckb_testnet`, Pudge) against
the earlier deployed lock (`code_hash 0xffc6b1c122037a97c18878f583ab789ea7f6cf3a1febc1e02e4fd9f36c442bfd`,
`hash_type = type`; see `docs/deployment.md`) on 2026-10-21 and 2026-10-22.

**How it was run.** `scripts/testnet-lifecycle.ts` drives the SDK (`TranfrClient`)
with the same calls the demo makes: `createTranfr` funded by a wallet signer,
`renewTranfr`, `buildOwnerReclaim`, `buildRecoveryClaim`, `getTranfrStatus`.
It was run from a script rather than by clicking through the demo UI, because no
browser was available in the environment used. All three keys were freshly
generated for this run:

| Role | Address |
|---|---|
| Funder (stands in for the demo's connected wallet) | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqf2zlf4pzu757f0dezcz05u2ewufk0qp6g0ckzg3` |
| Owner | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqf4789kln9vk5vvwrnw755jd080cvk4pwc8ke447` |
| Recipient | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqdr8uruh0v587trmsemae0n9nmtkgl8hdcsns3l0` |

Three 200 CKB cells were created, each with a 1-epoch (~4 h) deadline so the
recovery path could be exercised within a day: **A** (extended, then claimed by
the recipient), **B** (reclaimed by the owner after the deadline) and **C**
(reclaimed by the owner before the deadline).

## Transactions

Epochs are shown as `number+index/length`.

| # | Step | Transaction | Block | Chain epoch | Result |
|---|---|---|---|---|---|
| 1 | Create A | [`0x52665afe…2b76`](https://pudge.explorer.nervos.org/transaction/0x52665afe42d50b3f60a169116e39492a98de9e187cb282e44cd1d500d0202b76) | 22,817,768 | 14047+1431/1800 | 200 CKB, deadline 14048+119/150 |
| 2 | Create B | [`0xfec4e0b8…da14`](https://pudge.explorer.nervos.org/transaction/0xfec4e0b8ac6823621f47b28e129a96c2c2b7e2f6b97c5441728241d882d7da14) | 22,817,771 | 14047+1434/1800 | 200 CKB, deadline 14048+159/200 |
| 3 | Create C | [`0x0d1407f5…3986`](https://pudge.explorer.nervos.org/transaction/0x0d1407f5cbf0502ca59cf894a0ef36c7320d9dfb2e900c4948a1a9d1c7653986) | 22,817,774 | 14047+1437/1800 | 200 CKB, deadline 14048+239/300 |
| 4 | **Extend A** (owner renew) | [`0x682aaf70…f0b7`](https://pudge.explorer.nervos.org/transaction/0x682aaf70e6dbac305ec4459237018680518791ca2d4dd4dc28c7a823aa59f0b7) | 22,817,778 | 14047+1441/1800 | Deadline moved later: 14048+119/150 → 14048+719/900 |
| 5 | **Owner reclaims C before its deadline** | [`0x1ae2f886…3386`](https://pudge.explorer.nervos.org/transaction/0x1ae2f8868db552fb03d54a6d3b2c8c3a9d28a02736cef71f98c2b64536b23386) | 22,817,790 | 14047+1453/1800 | Paid to the owner, OWNER-mode witness |
| 6 | Early recipient claim on A, via the SDK | — (not built) | — | ~14047.8 | SDK refused: `Recovery is not yet eligible: the embedded deadline has not passed` |
| 7 | **Early recipient claim on A, sent to the node with the SDK check bypassed** | — (rejected) | — | ~14047.8 | Node rejected: `TransactionFailedToVerify … Immature(Inputs[0]): the transaction is immature because of the since requirement` |
| 8 | **Recipient claims A after its deadline** | [`0x9d500e22…c7a9`](https://pudge.explorer.nervos.org/transaction/0x9d500e226fd041f6f4b3cd1c98546367ce1aad78804a6711d7740a7f7c8ac7a9) | 22,820,455 | 14049+518/1800 | **199.99999236 CKB paid to the recipient**, RECIPIENT-mode witness |
| 9 | **Owner reclaims B after its deadline** | [`0xb2ad5775…a238`](https://pudge.explorer.nervos.org/transaction/0xb2ad5775320e9d647cc39559990bcae5be781538f250d2ff0934bebb3c78a238) | 22,820,458 | 14049+521/1800 | **199.99999644 CKB paid to the owner**, OWNER-mode witness |
| 10 | Status of A and B after spending | — | — | — | `getTranfrStatus` reports `No live Tranfr cell … (not found or already spent)` for both |

## What this shows

- **The owner can always take the funds.** C was reclaimed before its deadline
  (row 5) and B after it (row 9). Both use the OWNER path with no `since` at all.
- **The recipient can't claim early, even bypassing the SDK.** The SDK refuses
  locally (row 6). A claim built anyway, with `since` set to the deadline, is
  rejected by the testnet node itself as `Immature` (row 7). Consensus won't
  admit an input whose `since` is ahead of the chain.
- **The recipient can claim once the deadline passes, and receives the CKB.**
  Row 8 pays the protected capacity, minus a 0.00000764 CKB fee, to the
  recipient's own address. This is the property the Time Lock + Cheque
  composition couldn't provide (see `docs/implementation-plan.md`).
- **The boundary is inclusive, and fractions are compared by value.** The claim's
  input `since` is exactly the deadline, `0x20038402cf0036e0` (absolute,
  epoch-with-fraction, `14048+719/900`). The SDK stores the deadline as a
  reduced fraction (`719/900`), while the chain's epoch has length 1800, so both
  the lock's cross-multiplied comparison and consensus accepted equal values
  written in different denominators.
- **Renewing extends the deadline** (row 4), and **status stops reporting spent
  cells** (row 10).

Independent re-check after the run, read from the chain: the owner's address
holds 399.99999288 CKB (B and C returned) and the recipient's 199.99999236 CKB
(A). The original 600 CKB is accounted for except for fees.

## Not covered by this run

- This script run didn't use the demo UI or a wallet connector; see the
  click-through below, which does.
- The deadlines were 1 epoch, not the 540-epoch (~90 day) default.
- The claim was included about half an epoch after its deadline (block epoch
  14049+518/1800 vs deadline 14048+719/900), because the run polled for
  eligibility before sending, so this doesn't pin down the earliest possible
  inclusion block.

## Demo click-through (Playwright) — superseded: keys generated in the page

> Earlier UI, which generated owner and recipient keys in the browser. The
> current click-through, with two connected wallets, is above.

The same lifecycle was then driven through the demo UI itself with Playwright
(`demo/e2e/lifecycle.spec.ts`, run with `npm run e2e` in `demo/`), headless
Chromium, on 2026-10-22. Every click is in the real demo: **Generate key**,
**Connect wallet**, the **Create** form with **Use 1**, **Renew**, **Reclaim**,
**Claim**. Transaction hashes were read from the demo's own Activity panel.

**Wallet.** A real browser wallet can't be driven headless (JoyID needs a
passkey; MetaMask is an extension needing a seed). The spec injects a test
wallet that speaks the same protocol: it announces itself over EIP-6963 and
answers `eth_requestAccounts`, `eth_accounts` and `personal_sign`, the only
calls CCC's EIP-6963 signer makes, with signing done in Node with a fresh key.
The demo's real CCC connector listed it alongside JoyID, MetaMask, OKX and
UniSat, and CCC's real EVM/Omnilock signer paid for the three cells. Funding the
test wallet's address was setup, standing in for the faucet.

| Role | Address |
|---|---|
| Test wallet (Omnilock, EVM auth) | `ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjdw8hgd60hzzjde9twkg0rjswwwwumhvtqqhtv528` |
| Owner (generated in the UI) | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqgf7gzj4eacwdsda2nljesrwmyu5zsjdpgxxdde7` |
| Recipient (generated in the UI) | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqvchaztztdawyp9wfjktgphw2fpujz6rtqgm20um` |

| # | UI action | Transaction | Result |
|---|---|---|---|
| 0 | Fund the test wallet (setup) | [`0x4e34c99f…6379`](https://pudge.explorer.nervos.org/transaction/0x4e34c99fe2b41453153635d56788e5e161352882bb58202d6940a36fbe096379) | 1,000 CKB to the wallet |
| 1 | Create A (Create form, wallet pays) | [`0x2c4e966c…861d`](https://pudge.explorer.nervos.org/transaction/0x2c4e966c92054c92e92a8c01222627c1d34d63fa92fa4bfa522e18540931861d) | 200 CKB, 1-epoch deadline |
| 2 | Create B | [`0x5a78756d…5c3c`](https://pudge.explorer.nervos.org/transaction/0x5a78756d8ea3f9af5b0bab37bd040686fa04c94b60441ff575a0ba9797aa5c3c) | 200 CKB, deadline 14050+323/600 |
| 3 | Create C | [`0x4c257f4b…d797`](https://pudge.explorer.nervos.org/transaction/0x4c257f4bfed168a0ae42163e2b618f6af32070718ecb835e89dea24f67fad797) | 200 CKB |
| 4 | Claim button on A before the deadline | — | **Disabled** (recipient key loaded, not yet claimable) |
| 5 | **Renew** A | [`0x5ae9b24c…d53d`](https://pudge.explorer.nervos.org/transaction/0x5ae9b24c3a8640035094c3cdb017a1e1e9c72a48742f977b6f719d3e47ecd53d) | New deadline 14050+122/225 |
| 6 | **Reclaim** C before its deadline | [`0xc231442c…24dd`](https://pudge.explorer.nervos.org/transaction/0xc231442c4e86754aa4becdb8e03a954142832a15ae265181eefef08f51f524dd) | Paid back to the owner |
| 7 | After the deadlines: A and B show **Recipient can claim**, Claim enabled | — | App's own status, chain epoch 14053+1273/1800 |
| 8 | **Claim** A (recipient) | [`0x23b66b79…79bb`](https://pudge.explorer.nervos.org/transaction/0x23b66b79b27b243ffef2f7e0112aa70fa2da051ba8cdd03f00be8d37f02f79bb) | **199.99999236 CKB to the recipient** (re-checked from the chain by the spec) |
| 9 | **Reclaim** B after its deadline (owner) | [`0xd058f424…c29c`](https://pudge.explorer.nervos.org/transaction/0xd058f424bd5862967f1db22ec8453c954f2a117c7dd46705c254710a6be6c29c) | Paid back to the owner |
| 10 | Spent cells | — | A and B leave the list; C's card shows "No live Tranfr cell … already spent" |

Screenshots (owner/recipient private keys stay masked):

- [Three cells with live countdowns, Claim disabled](testnet-evidence/demo-01-three-cells.png)
- [After the deadlines: Recipient can claim](testnet-evidence/demo-02-claimable.png)
- [After Claim and Reclaim](testnet-evidence/demo-03-done.png)

**Stranded test funds.** A first attempt failed after creating three cells,
because a locator matched the wrong button ("Claim" also matches "Reclaim").
That version of the spec only saved the browser storage, which held the
generated owner and recipient keys, at the end. So those keys were lost, and
these three 200 CKB testnet cells can never be spent:
[`0xbae7f954…00c5`](https://pudge.explorer.nervos.org/transaction/0xbae7f954e91cb5d5ae12022203ff9b296bb2d04bd6fd164d64e740d925f000c5),
[`0xdfd65967…ee8b`](https://pudge.explorer.nervos.org/transaction/0xdfd65967ebaaf0e4b9b25989b416d41ed7364ffb5aadd7b99b3026192309ee8b),
[`0xf194c0cf…0780`](https://pudge.explorer.nervos.org/transaction/0xf194c0cf6ac6974bfb87c7dc23784757e7d5217d4aeb4c843b025325a7aa0780).
The spec now saves storage straight after generating keys and after every step.
That's the same loss a real user of the demo would face if they lost their
browser storage, which is what the demo's "testnet only" warning is about.

Still not covered: a real wallet (JoyID passkey, MetaMask extension). The
connector and CCC's signer are real; the wallet behind them is a test stand-in.

## Refund-rule re-run

Run against the redeployed lock **with** the typed-cell capacity-refund rule
(`docs/spec.md` §5.1), `code_hash
0x258d2a85b854c9a1ae9824a2c60aa88e32a95d81a9386f734275629918dd757a`,
`hash_type = type`; cell dep
`0xd0e66d4f3c401a949b8baa1f15fd11fcbdb5625542b58ff20b40bfdaac7969a6` (see
`docs/deployment.md`), on 2026-11-07. Driven the same way as the original run,
by `scripts/testnet-lifecycle.ts` over the SDK. Three keys, reused across the
plain and UDT phases:

| Role | Address |
|---|---|
| Funder | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqvap25ph43qd3f7yxtgmmqwa343hgj2mpsh6ct9r` |
| Owner | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqgf4vhemllsat7vy6qjq4zzpndsnfuk4vsueh90a` |
| Recipient | `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqtcvscd6dr9n4e9888flt3raasw59ag3psx4zcta` |

### Plain lifecycle

Three 200 CKB plain cells with 1-epoch deadlines: **A** (extended, then claimed
by the recipient), **B** (reclaimed by the owner after the deadline), **C**
(reclaimed by the owner before the deadline) — the same shape as the original
run, confirming the refund rule is a no-op on plain cells.

| # | Step | Transaction | Block | Chain epoch | Result |
|---|---|---|---|---|---|
| 1 | Create A | [`0xf0464477…529a`](https://pudge.explorer.nervos.org/transaction/0xf0464477b96d62d602e87c9d2f40c06febabed37bc191c622946774e4ede529a) | 22,989,904 | 14147+242/714 | 200 CKB, deadline 14148+239/714 |
| 2 | Create B | [`0xe3c8c7de…805b`](https://pudge.explorer.nervos.org/transaction/0xe3c8c7de81e4b78ea9a494946743f555e291c9ab51ee09403913b95dec11805b) | 22,989,907 | 14147+245/714 | 200 CKB, deadline 14148+121/357 |
| 3 | Create C | [`0x0b363afb…9401`](https://pudge.explorer.nervos.org/transaction/0x0b363afb4bfd3bfc7c3269cc89d4a305f2add9b2194b5281fe671d3c272e9401) | 22,989,910 | 14147+248/714 | 200 CKB, deadline 14148+35/102 |
| 4 | **Extend A** (owner renew) | [`0x8718a3e2…b50b`](https://pudge.explorer.nervos.org/transaction/0x8718a3e2d8108f56b80af2be793883234b282b8b0fdf32a0c87acb67004cb50b) | 22,989,914 | 14147+252/714 | Deadline moved later: 14148+239/714 → 14148+124/357 |
| 5 | **Owner reclaims C before its deadline** | [`0x1b583740…9511`](https://pudge.explorer.nervos.org/transaction/0x1b5837401906d4e6faba6ea70843a4ff3e9fef0f24000bc2f6fa2d3f73179511) | 22,989,917 | 14147+255/714 | Paid to the owner, OWNER-mode witness |
| 6 | Early recipient claim on A, via the SDK | — (not built) | — | ~14147.4 | SDK refused: `Recovery is not yet eligible: the embedded deadline has not passed` |
| 7 | **Early recipient claim on A, sent to the node with the SDK check bypassed** | — (rejected) | — | ~14147.4 | Node rejected: `TransactionFailedToVerify … Immature(Inputs[0]): the transaction is immature because of the since requirement` |
| 8 | **Recipient claims A after its deadline** | [`0x024f847f…1c35`](https://pudge.explorer.nervos.org/transaction/0x024f847fe15b61a6776116515e1642f695729b5773d863091ea7b38624fa1c35) | 22,992,221 | 14149+417/1800 | **199.99999236 CKB paid to the recipient**, input `since` 0x200165007c003744, RECIPIENT-mode witness |
| 9 | **Owner reclaims B after its deadline** | [`0x1f405df1…2ee8`](https://pudge.explorer.nervos.org/transaction/0x1f405df1a832caa4a17370fd4b3b8be1315991c3d0da7fc33563bb9a476b2ee8) | 22,992,224 | 14149+420/1800 | **199.99999644 CKB paid to the owner**, OWNER-mode witness |
| 10 | Status of A and B after spending | — | — | — | `getTranfrStatus` reports `No live Tranfr cell … (not found or already spent)` for both |

### Typed-cell (UDT) lifecycle — the refund rule

The `udt` phase funds the recipient, mints a testnet xUDT (1,000,000 units) into
a 200 CKB Tranfr cell with a 1-epoch deadline, then after the deadline claims it
as the recipient. Before broadcasting, the script asserts the claim's output 0
is the plain owner refund and output 1 is the recipient's own token cell.

| # | Step | Transaction | Block | Chain epoch | Result |
|---|---|---|---|---|---|
| U1 | Fund recipient (for the UDT claim) | [`0x78857880…e8d9`](https://pudge.explorer.nervos.org/transaction/0x7885788046eca61abb81b0a860d16858e142bb22e82062ea70843ffb4ff2e8d9) | 22,992,230 | 14149+426/1800 | 300 CKB to the recipient |
| U2 | Create U (UDT Tranfr cell) | [`0x0abf1f20…eb47`](https://pudge.explorer.nervos.org/transaction/0x0abf1f2054e937830d291ef94b55c89699b66884e00f62ce21a8575ccc58eb47) | 22,992,233 | 14149+429/1800 | 200 CKB cell carrying 1,000,000 xUDT, deadline 14150+71/300 |
| U3 | **Recipient claims U after the deadline** | [`0x5d0ae5b6…4343`](https://pudge.explorer.nervos.org/transaction/0x5d0ae5b6a41bef91ad839ba9309fa1248732edc002b53a3d94e76e4f04874343) | 23,002,419 | 14156+1426/1800 | Cell's 200 CKB capacity **refunded to the owner** as a plain cell (output 0); the 1,000,000 xUDT go to the recipient's token cell (output 1, 142 CKB funded by the recipient); recipient change in output 2. RECIPIENT-mode witness. |

The claim transaction's outputs, read back from the chain, are exactly what the
rule requires:

| Output | Capacity | Type | Data | Lock |
|---|---|---|---|---|
| 0 | 200 CKB | — (plain) | — | **Owner** (`args 0x09ab2f9d…6ab2`) — the refunded capacity |
| 1 | 142 CKB | xUDT | `0x40420f00…` = 1,000,000 | **Recipient** — the tokens |
| 2 | 357.99998306 CKB | — (plain) | — | Recipient — change from the recipient's own funding |

Acceptance for the rule: U3 pays the capacity to the owner (not the recipient)
and delivers the tokens to the recipient — the behaviour the refund rule adds on
top of the plain lifecycle. The plain lifecycle above (rows 1–10) confirms the
rule leaves plain cells unchanged.
