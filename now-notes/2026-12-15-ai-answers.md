Status: The answer hub now serves a Markdown copy of each post at /answers/<slug>.md and of the index at /answers.md, with the same words in the same order as the page (a test renders the page and compares word by word), linked from each page and listed in llms.txt. The server counts named AI crawler visits by page after the response is built, fire-and-forget; it stays off until its ingest token is set on the host.
Next: After merge and deploy, set the crawler ingest token on the host, then send one request with a test crawler user agent and confirm the count reaches Control Center.
Changed: Markdown copies of the answer hub and AI crawler visit counts, so answer engines can read and cite the hub and the fleet can see which of them do (PR #142).
North Star check (2026-12-15): holds.
