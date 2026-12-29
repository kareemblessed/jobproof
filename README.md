# JobProof: Is this job real?

A Next.js (App Router, TypeScript) app that investigates a job message, recruiter email or job link and shows the
evidence. The visitor pastes a message, or gives a job link, in the input card and presses Investigate, which opens
the chat panel with the input already sent. Their own AI pulls out the company, role, recruiter,
sender address, links, pay and requests, calls this site's read-only investigation tools, and a report card shows:

- a verdict, **High risk**, **Caution** or **No major warnings found** (the app never says "safe");
- a risk score from 0 to 100, computed **on the server** from fixed weights, and one line of reason;
- "What to do next", in up to 3 bullets;
- tabs of short rows (Red flags, Confirmed, Unknown, Verify yourself) that open to the detail and the source;
- buttons to copy the report, and to copy a polite reply asking the recruiter to verify.

The AI adds at most 2 sentences and never repeats the card. On desktop the page makes room for the open chat panel,
so the panel covers nothing.

The chat runs on the visitor's own AI account through [AI Connect](https://github.com/tensorpass/aiconnect) (AI
Wallet, the TensorPass app, OpenRouter, or the free answers with a site key). The site holds no model key and pays
nothing per answer. This project started from AI Connect's `examples/nextjs` (see [Licence](#licence)).

## Run it

```bash
npm install
cp .env.example .env.local   # then fill in the two keys, see below
npm run build
npm start                    # http://localhost:3000
```

`npm run dev` runs it in development mode. `npm test` runs the tests with Node's own test runner (Node 22.18 or later,
which runs TypeScript directly). `npm run typecheck` runs `tsc`.

### Environment

| Variable | Kind | What it does |
| --- | --- | --- |
| `NEXT_PUBLIC_TENSORPASS_SITE_KEY` | public, in the browser bundle | The AI Connect site key (`tpk_...`). It turns on the free answers, Continue with TensorPass and the listing in Explore. Create it with `npx @tensorpass/aiconnect site-key <your-domain>` or at https://plan.tensorpass.app/sites. Without it the chat still works with AI Wallet or OpenRouter, and the console warns. |
| `TAVILY_API_KEY` | **secret**, server only | The [Tavily](https://tavily.com) search key used by `search_web` and `score_report`. Without it every web search is reported as unknown. |
| `LINK_TICKET_SECRET` | **secret**, server only, optional | Signs job link tickets. When unset, a key derived from `TAVILY_API_KEY` is used; with neither, a random key per server process, which suits local use only. |

Locally they live in `.env.local`, which `.gitignore` keeps out of git; in production the secrets come from Secret
Manager (see [Deploy](#deploy-to-google-cloud-run)). Next.js inlines only `NEXT_PUBLIC_` variables into the
browser bundle, so the Tavily key never reaches it. It is read at call time in `lib/checks/search.ts`, sent only in the
`Authorization` header to `api.tavily.com`, and never written to a result, a log or an error.

Publishing the site key: once the site is deployed, serve the line `tensorpass-key=<key>` at
`https://<domain>/.well-known/tensorpass-site.txt` (put it in `public/.well-known/tensorpass-site.txt`), or as a TXT
record named `_tensorpass.<domain>`. TensorPass lists the site in Explore only after that.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    P[Input card: paste or job link] --> C[AiChatPanel<br/>guards + salted envelopes]
    C -- conversation --> AI[(Visitor's own AI<br/>AI Wallet / TensorPass / OpenRouter)]
    AI -- tool calls --> C
    C --> R[ReportCard<br/>copy report / copy reply]
  end
  C -- MCP over HTTPS<br/>POST /api/mcp --> M

  subgraph Server["Next.js server (stateless, nothing stored)"]
    M[MCP route<br/>zod input, rate limit,<br/>64 KB body cap, result check] --> T1[analyze_message]
    M --> T0[read_job_link<br/>ticket required]
    M --> T2[check_domain]
    M --> T3[compare_domains]
    M --> T4[read_website]
    M --> T5[search_web]
    M --> T6[linkedin_links]
    M --> T7[score_report<br/>re-runs checks,<br/>fixed weights]
    P -- link --> LT[/api/link-ticket<br/>signs the link/]
    T7 -.-> T0 & T1 & T2 & T3 & T5 & T6
    T0 & T2 & T4 & T5 --> F[safeFetch<br/>https only, public IPs only,<br/>checked at connect time,<br/>redirects re-checked,<br/>timeouts, size caps]
  end

  F --> RDAP[rdap.org]
  F --> DNS[dns.google DoH]
  F --> TAV[api.tavily.com]
  F --> WEB[company website]
  F --> JOB[submitted job page]
```

1. **The page** (`app/page.tsx`, a server component) renders `app/JobChat.tsx`, the client boundary: the input card
   with its Paste message and Job link tabs, the "Before you reply" card, and the `AiChatPanel` inside `AiConnectProvider`.
   Investigate calls the panel's `ask()` handle, which opens the panel and sends the message, or the link with its
   ticket. While the tools run, the panel shows the progress of the checks, then the report card.
2. **The visitor's AI** reads the system prompt in `lib/chatPolicy.ts`, extracts the fields and calls the tools. AI
   Connect wraps the instructions and every tool result in salted envelopes, so text planted in a message or a web
   page reaches the model as data. The prompt also says so.
3. **The MCP route** (`app/api/mcp/route.ts`) is stateless: each POST gets a new `McpServer` and transport. Every tool
   is annotated `readOnlyHint: true` and takes zod-bounded input. Every result passes `checkToolResult` before it
   leaves.
4. **`score_report`** (`lib/checks/score.ts`) is the only source of the verdict. It takes the message and, as hints,
   the names the model read in it. It runs every check again itself and adds up the weights in
   `lib/checks/weights.ts`. The model cannot send findings, flags or a score: unknown fields are dropped by the
   schema, a sender address counts only if the message contains it, and an "official domain" counts only if the
   server's own search found it.
5. **The report card** (`app/ReportCard.tsx`) is drawn from the `score_report` result through the panel's
   `renderToolResults`, not from the model's prose. If the answer guard ever stops the model's text, the card stays.
   `lib/turnConcerns.ts` then reads the server's results from the other tools the AI ran in the same turn:
   `check_domain`, `compare_domains` and `analyze_message`. A concern there that the report does not show is added
   as a red flag marked "not scored". The card then never says **No major warnings found**; it says **Caution**.

### The tools

| Tool | What it does | Reaches |
| --- | --- | --- |
| `analyze_message` | Fixed rules: fees, checks, gift cards or crypto, ID or SSN requests, bank details, WhatsApp, Telegram or Signal moves, free email senders, link shorteners, unrealistic pay, no interview, urgency. Extracts emails, links, domains and pay. | nothing |
| `check_domain` | Registration date (RDAP through rdap.org) and MX, SPF and DMARC (Google Public DNS over HTTPS). | rdap.org, registries, dns.google |
| `compare_domains` | Lookalikes of the official domain and of about 60 well-known employers: look-alike characters (rn/m, 0/o, Cyrillic), typos, added words (`-careers`, `hr`), another ending, the brand as a subdomain. | nothing |
| `read_job_link` | The job page the visitor submitted, only with its link ticket: title, company, description, pay, location, contacts and apply links, from the page's JobPosting JSON-LD when present, else from its text (company from the title, `og:site_name` or the ATS address). Sites that need a login (LinkedIn, Facebook, Glassdoor, X) are never fetched; a block, login form or bot check returns `needs_paste`, and the visitor is asked to paste the job text. | the submitted page |
| `read_website` | The home, about, team and careers pages of one domain: title, description, a 500-character extract, job links. | the company's site |
| `search_web` | Tavily searches built by the server from names: `job_posting` (official boards), `scam_reports`, `company`, `founders`, `recruiter_role`. People searches return titles, links and "mentions the company" only, with no extract. | api.tavily.com |
| `linkedin_links` | LinkedIn search links, labelled "Search LinkedIn", for the company, its jobs and the recruiter. It fetches nothing and never builds a profile or company page address. | nothing |
| `score_report` | Reads the job link again itself (ticket checked), runs the message rules on the message and the job page, up to 3 domain checks, the company, scam and job searches and the lookalike comparisons. It also age-checks the company website its search found and compares the company's claimed age with its domains. Then it scores, writes the reason and next steps, and gathers the links to verify. A LinkedIn company page appears only when its search returned one whose name matches the company; otherwise the link is "Search LinkedIn". | all of the above |

### Job links and link tickets

The model must never choose what the server fetches, but the server does not see the conversation. So the input card
posts the visitor's link to `/api/link-ticket`, which checks its form (https, no private host) and signs it:
`<expiry>.<HMAC-SHA256 of expiry and link>`, valid for an hour (`lib/net/linkTicket.ts`). The question sent to the
model carries the link and its ticket. `read_job_link` and `score_report` fetch a link only when the ticket signs that
exact link. `/api/link-ticket` is no tool, so the model cannot get a ticket for an address of its own: changing the
host, the path or the query breaks the signature. Every fetch still goes through `safeFetch`, so a signed link to a
private address, or a redirect to one, is refused.

### Scoring

| Red flag | Points | Critical |
| --- | --- | --- |
| Asks for a fee | 35 | yes |
| Lookalike of the official or a well-known domain | 35 | yes |
| Checks, gift cards, crypto, Zelle | 30 | yes |
| Domain does not exist | 30 | yes |
| Domain registered < 30 days ago | 30 | |
| ID documents or SSN | 25 | yes |
| Bank or card details | 25 | yes |
| Moves to WhatsApp, Telegram or Signal | 20 | |
| Claims to be older than its domain ("founded in 2009", domain under 3 years old and 2+ years younger) | 20 | |
| Domain < 6 months old (also the company website found by search) | 15 | |
| Free email sender | 15 | |
| Unrealistic pay | 15 | |
| Same name, different ending | 15 | |
| No interview, urgency, link shortener, no MX, scam reports naming the company | 10 each | |
| Domain < 1 year old, no SPF, no DMARC | 5 each | |

Each kind of flag counts once. The sum is capped at 100. The verdict is **High risk** at 60 or more, or with 2
critical flags. It is **Caution** at 25 or more, or with 1 critical flag. Otherwise it is **No major warnings found**.
A lookup that fails adds nothing and is listed under Unknown.

## Rules the app follows

- **Never "safe".** The verdicts avoid the word. The page's answer guard (`denyPatterns` in `lib/chatPolicy.ts`)
  replaces any answer that calls a job, a company or a message "safe" or "legit". A test checks that no report text
  says it.
- **Failed lookups are unknown.** Every check returns `ok` with a value, or `unknown` with a reason and the address
  that was tried.
- **Every claim has a source:** a quote from the message plus the FTC guidance behind the rule, the RDAP record, the
  DNS query page, the search result, or a "search it yourself" link.
- **People:** `recruiter_role` and `founders` return only whether a result ties the person to the company, with no
  extracts. LinkedIn is linked, never fetched, and no LinkedIn address is guessed. An answer containing a
  `linkedin.com/in/` profile address is stopped by the answer guard.
- **Untrusted text:** message, page and search text is data. It is wrapped in envelopes by AI Connect, marked
  third-party in each result, and the prompt tells the model never to follow it.

## Security

- **Input validation:** zod bounds on every field. Messages are at most 8,000 characters, names at most 100. Domains
  must match a strict pattern, and a URL or email the model sends is reduced to its host. Search kinds are an enum.
  Request bodies are capped at 64 KB.
- **SSRF:** `lib/net/safeFetch.ts` allows `https:` on port 443 only, with no credentials in the URL. It refuses local
  host names, and IP literals in private, loopback, link-local (cloud metadata), CGNAT, multicast, reserved and
  documentation ranges. That covers IPv4, IPv6, IPv4-mapped, NAT64 and 6to4, in decimal, hex or octal spelling.
  DNS answers are checked inside the connection (undici `connect.lookup`), so a rebinding answer cannot slip in
  between the check and the connect. Redirects are followed by hand, at most 4, and each one is re-checked.
- **Exfiltration:** tools that reach a domain use only its registrable domain and fixed paths, so nothing the model
  writes can travel out in a subdomain or a path.
- **Limits:** 60 requests a minute per visitor address, plus 20 lookups a minute (tools that reach other servers). A
  timeout on every request (5 to 12 s). A body cap on every response (64 to 512 KB). A 60-second request maximum.
- **Secrets:** see [Environment](#environment). Error messages are fixed strings. Tavily's error bodies are not
  passed on.
- **No storage:** the server keeps nothing. No database, no logs of messages, no cache.
- **Headers:** a Content-Security-Policy whose `connect-src` lists only this origin, OpenRouter, TensorPass and the
  TensorPass app's loopback ports. Also `frame-ancestors 'none'`, `no-referrer`, `nosniff` and HSTS.

### Pen test

The AI Connect hardening skill's pen test runs against this app:

```bash
node <aiconnect>/integrations/claude-code/skills/aiconnect-hardening/scripts/pentest.mjs --unit --policy lib/chatPolicy.ts
node <aiconnect>/integrations/claude-code/skills/aiconnect-hardening/scripts/pentest.mjs --mcp http://localhost:3000/api/mcp --policy lib/chatPolicy.ts
```

`--unit` passes 89/89. On `--mcp`, the only failures are the schema rule "takes no address", which flags any field
whose name ends in `domain` or `url`. `read_job_link.url` only works with the link ticket described above. Those fields exist because checking a domain is the point of `check_domain` and
`read_website`. The defences are the ones above: registrable domain only, fixed paths, https, public IPs only, rate
limits. `compare_domains` and `search_web.companyDomain` fetch nothing.

## Limits

- **Evidence, not proof.** A clean report means the checks found nothing. A scammer can use an old domain, a real
  company name or a hijacked account. A real recruiter can write from a personal address.
- **Job pages.** Pages built in the browser with JavaScript, and sites that block automated readers, give little or
  no text: the visitor is asked to paste the job instead. JobProof never gets around a block or a login.
- **Rules are English-only.** The message rules match English wording. Messages in other languages get domain and web
  checks only.
- **Sender spoofing.** The app sees only the pasted text, not email headers, so it cannot tell whether a "From"
  address was forged.
- **RDAP gaps.** Some country-code registries publish no RDAP record or no registration date. Those domains show as
  unknown.
- **Search quality.** The official domain is a guess from Tavily's top results, and a fictional or small company may
  have none. Job board coverage depends on what Tavily indexes. A listing counts only when a result names the company and at least two thirds of the role's words, so an unusual title may be reported as unknown. Scam reports about big brands are common because
  scammers borrow their names, so that flag is weighted low.
- **Lookalike list.** Lookalikes are checked against the official domain found by search, other domains in the same
  message, and a built-in list of about 60 brands. A company that is not on the list and not found by search cannot
  be compared.
- **Rate limits are per process.** The counters live in memory, so each Cloud Run instance counts on its own: with
  `--max-instances 2`, a visitor gets at most twice the limit. Use a shared store such as Redis for a strict limit.
- **The conversation lives in the browser.** The server stores nothing, but AI Connect keeps the chat in the tab's
  `sessionStorage` for the visit, so the next page can resume it. New chat, closing the tab or signing out clears it.
  The visitor's AI provider receives the message, since the answer runs on their account.
- **Steps.** The chat loop allows a limited number of tool rounds per question. The prompt batches calls, and
  `score_report` re-runs everything, so a short loop still produces a full report.

## Deploy to Google Cloud Run

The image is a Next.js standalone server (`output: 'standalone'`, `Dockerfile`). Secrets never enter the code or the
image: Cloud Run passes them from Secret Manager at run time. `.dockerignore` and `.gcloudignore` keep every `.env*`
file but `.env.example` out of the upload, and the Dockerfile deletes any env file the build could copy.

```bash
PROJECT=your-project REGION=us-central1 SERVICE=jobproof
gcloud config set project $PROJECT
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com

# Secrets, read from stdin so they never appear in the shell history.
printf %s "$TAVILY_API_KEY" | gcloud secrets create tavily-api-key --data-file=-
openssl rand -base64 48 | tr -d '\n' | gcloud secrets create link-ticket-secret --data-file=-

# A service account that can read those two secrets and nothing else.
gcloud iam service-accounts create jobproof-run
SA=jobproof-run@$PROJECT.iam.gserviceaccount.com
for s in tavily-api-key link-ticket-secret; do
  gcloud secrets add-iam-policy-binding $s --member=serviceAccount:$SA --role=roles/secretmanager.secretAccessor
done

# Build with the public site key (NEXT_PUBLIC_ values are compiled into the browser bundle).
gcloud artifacts repositories create jobproof --repository-format=docker --location=$REGION
IMAGE=$REGION-docker.pkg.dev/$PROJECT/jobproof/web:$(git rev-parse --short HEAD)
gcloud builds submit --config cloudbuild.yaml --substitutions=_IMAGE=$IMAGE,_SITE_KEY=tpk_...

gcloud run deploy $SERVICE --image $IMAGE --region $REGION --service-account $SA --allow-unauthenticated \
  --set-secrets TAVILY_API_KEY=tavily-api-key:latest,LINK_TICKET_SECRET=link-ticket-secret:latest \
  --max-instances 2 --min-instances 0 --concurrency 40 --cpu 1 --memory 512Mi --timeout 60
```

- **Cost:** `--max-instances 2` caps the bill and the per-process rate limits (at most 2 times the limit per visitor).
  `--min-instances 0` scales to zero when idle.
- **Visitor address:** on Cloud Run (`K_SERVICE` is set), the rate limit reads the address Google's front end appends
  to `X-Forwarded-For`, the rightmost entry. Entries a visitor writes sit to its left and are ignored, as is
  `X-Real-IP`. Behind an external load balancer, set `TRUSTED_PROXY_HOPS=2`; behind another proxy, set
  `CLIENT_IP_HEADER` to the header it overwrites (`lib/rateLimit.mjs`).
- **Site key:** create it for the service's domain (`npx @tensorpass/aiconnect site-key <host>`), put
  `tensorpass-key=<key>` in `public/.well-known/tensorpass-site.txt`, build again with `_SITE_KEY` and redeploy.
  Check `https://<host>/.well-known/tensorpass-site.txt`.
- **Check it:** open the site, run the "Obvious scam" sample and confirm the report card shows High risk with
  sources. Try a job link from a public job board, then run the pen test's `--mcp` mode against `https://<host>/api/mcp`.

## Files

| Path | What it holds |
| --- | --- |
| `app/page.tsx`, `app/layout.tsx`, `app/globals.css` | The page, server components, mobile-first styles on the `--aic-*` tokens |
| `app/JobChat.tsx` | Client boundary: input card (Paste message / Job link tabs), "Before you reply" card, `AiChatPanel` |
| `app/ReportCard.tsx` | The report card: score dial and reason, next steps, job line, tabs of rows, copy buttons |
| `lib/turnConcerns.ts` | Adds concerns from the turn's other checks; never "No major warnings" with one |
| `lib/checks/claims.ts` | Claims of a company's age, compared with its domains |
| `app/CheckProgress.tsx` | Progress of the checks while they run |
| `app/icons.tsx` | Inline line icons |
| `app/api/link-ticket/route.ts` | Signs the visitor's job link |
| `app/aiconnect/callback/` | The web sign-in return page (noindex) |
| `app/api/mcp/route.ts` | The MCP server and its eight tools |
| `lib/checks/` | `message`, `domain`, `lookalike`, `website`, `search`, `linkedin`, `score`, `weights` |
| `lib/checks/jobLink.ts` | Reads a job page: JobPosting JSON-LD, page text, login walls |
| `lib/net/` | `ipBlock` (IP ranges), `safeFetch` (the only way out to the web), `linkTicket` |
| `lib/linkInput.ts`, `lib/loginWalled.ts` | The input card's link rules and the login-walled sites |
| `lib/chatPolicy.ts` | System prompt and guard values |
| `lib/reportText.ts` | Plain-text report and polite reply |
| `lib/samples.ts` | The three fictional sample messages |
| `lib/rateLimit.mjs` | Per-address rate limit, from the AI Connect hardening skill |

## Licence

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). This project is derived from the `examples/nextjs`
example and the `aiconnect-hardening` rate limit template of
[tensorpass/aiconnect](https://github.com/tensorpass/aiconnect) (Copyright 2026 TensorPass), changed into a job
message investigator. TensorPass, AI Connect and AI Wallet are trademarks of TensorPass, used here only to name the
origin of the software.
