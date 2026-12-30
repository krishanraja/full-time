# 10 - Support

- **Status:** Current
- **Owner:** Support and product
- **Purpose:** Provide plain, accurate user answers, first-line diagnosis, and escalation paths.
- **Last reviewed:** 2026-12-22

## Tone

Be warm, brief, and specific. Use words a ten-year-old can understand. Say **AI Pundit** everywhere. Do not defend a bad output, hide behind the beta, or explain internal machinery before answering the question.

Answer from the product inbox, krish@fulltime.fm, and sign as **Full Time**. Do not promise a release date (December 2026 was the target and will be missed; no new date is set), fix time, coverage expansion, refund, deletion completion, paid plan, or daily show without the owner and evidence needed to deliver it.

## Canonical answers

### What is Full Time?

Full Time takes one set of checked football facts and gives it to six AI Pundits. Each has its own voice and argument. The available recordings vary by match.

### Did AI make this?

Yes. AI writes each show from checked structured match data, and the voice is synthetic. Full Time does not use broadcast audio or copy a living pundit. Important claims may include a **Show me why** card with the match fact underneath and a note about what the data cannot prove.

### Where is today's show?

Check the date and name above the player. Today offers a released match and identifies the AI Pundit you can hear. When no show is ready, use **Check again**. A connection problem has its own retry. It never relabels an old show as today.

### Why did I get an older show?

That date is the day of the match. There may have been no game, a delay getting the facts or a recording still under review. We can check the day for you. If a link names a match we no longer have, you can open the latest show separately.

Support should check [the intake and review receipts](./06-ops.md#match-intake-and-recovery) before giving a reason. Treat a stale date presented as current as a P1.

### Can I choose another AI Pundit?

Yes. All six are free. On Today tap an available cover for this match. Dimmed covers have no show for it. If a switch fails, your old show stays ready and you can retry. Settings lets you choose a preferred AI Pundit even if there is no recording for the current match.

### Why did the show start again after I switched?

Each AI Pundit makes a separate show. A new edition starts at the beginning. This device can remember your place in one unfinished daily show for up to seven days. Look for **Resume**. Previews and short starts do not save a place.

### Why does each AI Pundit look different today?

Each AI Pundit has an illustrated cover drawn from match details. The design stays the same for that edition. It does not depict a real person.

### What does Show me why do?

It shows the claim, the checked match fact behind it, and what that fact cannot prove. Those cards come from sealed match evidence and approved claims, not a new AI answer made when you tap.

### Why does the AI Pundit say the data cannot answer something?

That is deliberate. Match data can show recorded events and numbers. It cannot always show intent, positioning, confidence, effort, or what happened in the dressing room.

### What is How did they do?

It shows an AI Pundit’s original call and the result. Today no longer links to it. The revised direct page only shows settled calls it can check against a finished match. A result can be unavailable while it is checked. Do not quote an overall accuracy score.

### Is this for betting?

No. Full Time is football commentary, not betting advice. Public forecast scores remain hidden until the approved testing gate passes.

### Which leagues are available?

Premier League only. Teams says when clubs are missing or the list comes from last season. Older follows from other leagues stay saved but do not count.

### What is You're on?

It is a football phone-in on your own phone. Record fifteen seconds about your club, name three mates and send them the video. The host tells you what the league table shows; the host does not decide who is right. Your recording and the names stay on your device, and Full Time never hears them. To add a mate's answer, open their reply on your phone and add it yourself.

### What does following a team change?

Everyone gets the same match. Following saves your choice on this device as a guest. Sign in and follow the club to keep that choice with your account. Signing in leaves the choices already saved there alone.

### Is Full Time free?

All six AI Pundits are free during the beta. New subscriptions are paused and no card is needed.

### How do I send feedback?

Email krish@fulltime.fm, or tap **Send feedback** in Settings. It opens an email with three short questions already in it. We read every one.

### I already subscribed. How do I cancel?

Open Settings and choose **Manage billing** on the account linked to your subscription. If the link is missing or fails, retry the account check and contact support. Never send card details or a sign-in link.

### Why will the audio not play?

Choose **Retry** once. If the player is still loading, use the audio link or **Read show** when available. If the recording has been withdrawn, choose an available show and press Play. For help, send the match, AI Pundit, device, browser, exact message and time. Leave out sign-in links, tokens and private audio links.

### Can I install it?

Yes, as a web app. On iPhone or iPad, use Share then Add to Home Screen. On supported Android browsers, use Install app from the browser menu.

### Why are notifications unavailable?

Morning notifications are not switched on yet. They stay off until new shows arrive reliably.

### I want my account or data deleted.

Record the authenticated email and send the request to the privacy owner. Never ask for a password or token. Confirm receipt, not completion time.

## First-line diagnosis

| Report                          | Check first                                          | Escalate with                                   |
| ------------------------------- | ---------------------------------------------------- | ----------------------------------------------- |
| Blank or broken page            | Path only, device, browser, reload, redacted screenshot | Timestamp and safe request ID               |
| Email link failed               | Successful tab, sign-in status, retry with fresh link | Browser, time, error without the link or tokens |
| Older recording withdrawn       | Fresh public request and foreground refresh          | Day, edition, time and last confirmed status    |
| Audio unavailable               | Edition, network, browser policy                     | Variant ID, AI Pundit, page, exact message      |
| Wrong fact                      | Match, exact sentence, proof card, transcript        | Evidence pack and variant ID                    |
| Unsupported why claim           | Claim, proof boundary, available evidence            | Claim ID, evidence refs, variant ID             |
| Wrong pronunciation             | Name, timestamp, expected pronunciation              | Variant ID and lexicon entry                    |
| Wrong AI Pundit played          | Selected choice, displayed label, shared query       | Saved state, URL, variant ID                    |
| Failed AI Pundit switch         | Playing or paused, requested AI Pundit, retry result | Old and requested variant IDs, media error      |
| Stale show labelled current     | Coverage date, fallback label, local timezone        | Screenshot and URL                              |
| Team or league promise mismatch | Exact response and saved follows                     | Team or league IDs and route output             |
| Settled-record dispute          | Original rule and recorded outcome                   | Prediction ID and cited data                    |
| Billing issue                   | Existing subscriber or blocked new checkout          | User ID and Stripe customer ID, never card data |

## Severity

- **P0:** data exposure, unauthorized charge, widespread outage, or harmful content actively publishing. Pause the affected system and alert founder, engineering, legal, and operations.
- **P1:** wrong fact, wrong voice, public unsupported claim, broken current edition, incorrect fallback, or settled-record integrity failure. Quarantine and respond the same day.
- **P2:** isolated playback, switching, auth, preference, generated avatar, pronunciation, or accessibility defect. Reproduce with evidence.
- **P3:** feature, team, league, copy, or AI Pundit feedback. Record for product review.

A tester's report of a wrong score, name, or fact is P1, whatever its tone: the December release bar counts every one ([`22-vision-and-beta.md`](./22-vision-and-beta.md)). Record answers to the three beta questions for the same bar.

## Escalation

- Editorial, factual, proof, humour, or imitation issue: [`05-content-safety.md`](./05-content-safety.md)
- Playback, schedule, deployment, or publication: [`06-ops.md`](./06-ops.md)
- Privacy, deletion, takedown, or billing law: [`11-legal.md`](./11-legal.md)
- Partnership or press: [`08-sales.md`](./08-sales.md)
- Marketing claim: [`07-marketing.md`](./07-marketing.md) and [`21-go-to-market-agent.md`](./21-go-to-market-agent.md)
- Product request or known gap: [`12-roadmap.md`](./12-roadmap.md)

Preserve the user's words, IDs, time, surface, and exact product state. Never paste secrets or raw provider payloads into a ticket.
