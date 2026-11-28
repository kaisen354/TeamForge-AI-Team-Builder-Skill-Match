# TeamForge AI

> **Team Builder + Skill Match, with a bounded, explainable AI concierge.** A hybrid mobile app (Expo native shell + web pages in a WebView) that helps students find the right teammates, match skills to projects, and form teams with an AI agent. The agent recommends and drafts. **The user approves every action before anything happens.**

Built for the **Microland Hackathon**, *Hybrid Mobile App* challenge (Problem Statement 1).

| | |
|---|---|
| **Architecture plan** | [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md): agent graph, migrations, API, phases P0–P11 |
| **How the parts connect** | [docs/INTEGRATION.md](docs/INTEGRATION.md): bridge messages, routes, DB contract |
| **Try the app** | [Expo Go link](#-try-the-mobile-app), no setup needed |

---

## Contents

1. [What it does](#-what-it-does)
2. [High-level design](#-high-level-design)
3. [User flow](#-user-flow)
4. [The agent](#-the-agent-bounded-and-explainable)
5. [Approval: the only way side effects happen](#-approval-the-only-way-side-effects-happen)
6. [Data model](#-data-model)
7. [Events and the follow-up agent](#-events-and-the-follow-up-agent)
8. [AI provider layer](#-ai-provider-layer)
9. [Security](#-security)
10. [Performance and scalability](#-performance-and-scalability)
11. [Tech stack and trade-offs](#-tech-stack-and-trade-offs)
12. [Repository layout](#-repository-layout)
13. [Run it](#-run-it)
14. [Team rules](#-team-rules)

---

## 💡 What it does

Students struggle to find the right teammates for hackathons and projects. Skills, availability and interests are scattered across chats and spreadsheets. TeamForge AI brings them together.

| Brief requirement | How TeamForge covers it |
|---|---|
| Native: profile, theme, biometrics, offline, push, QR | Native Profile and Team tabs, light/dark theme, biometric unlock and approval, offline cache, Expo push, QR join |
| Web: workflows, forms, search, dashboards | Concierge runs and approvals, invites, project and profile forms, project search with filters, user dashboard and Agent Ops |
| Agentic AI, bounded | Goal + context → **task 1:** recommend a team (3 options) → **task 2:** draft and propose invites. Shows the *why*, waits for approval |
| Voice input | On-device speech recognition on the phone → the goal box fills and sends |
| Backend + DB | API with LLM tool calling + Supabase (Postgres, pgvector, Auth, RLS, Realtime) |

Example: *"Build my team for a fintech hack (need React + backend + pitch)"* → three team options, each member with a score and cited reasons such as *React 5/5 [E3] · free 9 h/week when you are [E7] · past fintech project [E9]* → drafted invites → **Approve / Edit / Reject**.

---

## 🏗 High-level design

```mermaid
flowchart LR
  subgraph Phone["📱 Expo shell (apps/mobile)"]
    NAT["Native screens<br/>login · unlock · profile · team · QR"]
    MIC["On-device speech"]
    PUSHR["Push notifications"]
    WV["WebView<br/>/feed · /concierge · /invites"]
  end

  subgraph Server["☁️ App server"]
    PAGES["Web pages<br/>(apps/web)"]
    API["API routes"]
    RUN["Agent runner<br/>graph + leases"]
    EXE["Executor<br/>(only door to side effects)"]
    EVP["Event processor<br/>+ follow-up agent"]
    AIL["lib/ai<br/>provider layer"]
  end

  subgraph Supa["🗄 Supabase"]
    DB[("Postgres<br/>pgvector · RLS")]
    AUTH["Auth<br/>email OTP"]
    RT["Realtime"]
    CRON["pg_cron"]
    NET["pg_net"]
  end

  LLM["LLMs<br/>Gemini · Groq · OpenAI · Anthropic<br/>OpenAI-compatible · none"]
  EXPO["Expo Push<br/>FCM / APNs"]

  NAT <-->|"bridge messages"| WV
  MIC -->|"VOICE_RESULT"| WV
  WV --> PAGES
  PAGES -->|"Bearer JWT"| API
  API --> RUN
  API --> EXE
  RUN --> AIL
  EVP --> AIL
  AIL --> LLM
  RUN -->|"runs, steps, pending actions"| DB
  EXE -->|"execute_action RPC"| DB
  NAT -->|"anon key + user JWT (RLS)"| DB
  NAT --> AUTH
  DB -->|"triggers write agent_events"| NET
  NET -->|"x-events-secret"| EVP
  CRON -->|"expire invites, sweep events"| DB
  RT -->|"live timeline"| PAGES
  EXE --> EXPO
  EVP --> EXPO
  EXPO --> PUSHR
```

### Components

| Component | Responsibility | Talks to |
|---|---|---|
| **Expo shell** | Sign-in, biometric unlock and approval, native Profile/Team tabs, QR scanner, push, offline cache, mic. Hosts the web pages in a WebView and owns the session (the page gets only an in-memory access token) | Web pages (bridge), Supabase (RLS reads), Expo Push |
| **Web pages** | Feed, concierge, invites, dashboard, profile editor, Agent Ops. Mobile-first; hide their own chrome inside the shell | API (Bearer JWT), Supabase Realtime |
| **API** | Validates JWTs, rate limits, starts and resumes agent runs, batch approve, match, events endpoint | Agent runner, executor, Supabase |
| **Agent runner** | Ten-node graph with interrupts; state saved in Postgres after every node; a lease prevents double execution | `lib/ai`, Supabase (service role) |
| **Executor** | Claims approved actions and calls the transactional, idempotent `execute_action` RPC | Supabase, Expo Push |
| **Event processor** | Drains the `agent_events` outbox: pushes, follow-up agent | `lib/ai`, Supabase, Expo Push |
| **`lib/ai`** | The only place that calls a model: provider chain, timeouts, cooldowns, structured output, embeddings, speech, vision | LLM providers |
| **Supabase** | Postgres + pgvector + RLS + Auth + Realtime; `pg_net` and `pg_cron` drive events and expiry | — |

### Contract between the parts

All shared types live in `packages/shared` (bridge messages, API shapes, DB rows), and every change is additive so mobile keeps compiling.

| Direction | Messages |
|---|---|
| Native → web | `AUTH` (access token), `LOCK`, `UNLOCKED`, `SIGNED_OUT`, `THEME`, `NAVIGATE`, `VOICE_RESULT`, `TEAM_JOINED`, `NETWORK`, `BIOMETRIC_RESULT` |
| Web → native | `READY`, `ACTIVITY`, `HAPTIC`, `ACTION_APPROVED`, `SHOW_TEAM`, `OPEN_QR_SCAN`, `OPEN_PROFILE`, `CONFIRM_BIOMETRIC`, `LOGOUT` |

---

## 🧭 User flow

![TeamForge AI user flow: from idea to a team, in 10 steps](docs/images/user-flow.png)

**What the user always sees:** why each person was suggested (evidence ids you can tap), which provider answered (*Gemini · 1.2 s*, *fallback: Groq*, *offline mode*), and every action as a card that does nothing until approved.

---

## 🤖 The agent: bounded and explainable

**The LLM writes language; code decides.** Planning, explanations, drafts and refinement use a model. Matching, scoring and team composition are deterministic, so they're testable and explainable. Every node has a non-LLM fallback, so the whole flow also works with `LLM_PROVIDER=none`.

| Property | How it's enforced |
|---|---|
| Takes a goal + context | Typed or spoken goal plus the requester's skills, availability, project, team and past runs |
| Uses app tools | `suggest_role_split`, `search_candidates` + `score_match`, `compose_team`, `draft_intro_message`, `propose_action` |
| Does 1–2 tasks | Recommend a team; draft and propose invites (+ create the team) |
| Shows the why | Score breakdown, reason chips, and explanations where every sentence cites `[E#]` evidence built from database rows. A verifier drops any sentence that cites missing evidence or the wrong person |
| Never acts alone | Agent code may write only `agent_runs`, `agent_steps` and **pending** `agent_actions` |
| Bounded | ≤ 20 steps and 45 s per run segment · 1 clarifying question · 3 swaps · 2 automatic follow-ups per role · 5 runs/min and 50/day per user |
| Survives serverless | State in Postgres after every node, lease on the run, async runs (the request returns at once; the page follows on Realtime) |

### Matching and scoring

```
candidate score (per role) = 0.5·skillFit + 0.3·availabilityFit + 0.2·historyFit − 0.1·inviteLoad
option score               = 0.35·coverage + 0.2·strength + 0.25·availabilityOverlap
                           + 0.15·semantic − 0.05·redundancy − 0.05·inviteLoad
```

- **skillFit:** best level among the role's skills, plus a bonus for extra matching skills.
- **availabilityFit:** hours that overlap with the requester's free time.
- **historyFit:** pgvector similarity (when embeddings exist) plus past projects in the same domain.
- **inviteLoad:** demotes people who already have many pending invites.

Options are labelled **Best overall**, **Most available** and **Strongest skills**, and list any uncovered roles as gaps.

---

## ✅ Approval: the only way side effects happen

```mermaid
sequenceDiagram
  participant W as Web page (in WebView)
  participant N as Native shell
  participant A as POST /api/agent/runs/:id/approve
  participant DB as Postgres
  participant X as Expo Push
  W->>N: CONFIRM_BIOMETRIC {requestId, reason}
  N-->>W: BIOMETRIC_RESULT {requestId, ok, method}
  W->>A: {actionIds, edits, confirmation}
  A->>A: verify JWT · validate edits · guard messages
  A->>DB: claim pending → approved (conditional update)
  A->>DB: rpc execute_action(create_team)
  A->>DB: rpc execute_action(send_invite) × n
  A-->>W: {results, teamId}
  A->>X: after(): push each invitee
  W->>N: ACTION_APPROVED, then SHOW_TEAM {teamId}
```

- **One door:** `agent_actions` → approve route → `execute_action` RPC, which only the service role can call.
- **Exactly once:** the claim is a conditional update, the RPC locks the row, and replaying an approve returns the stored result.
- **Lifecycle enforced in the database:** a trigger allows only `pending → approved | rejected | expired | superseded` and `approved → executed | failed`, and freezes the payload once approved.
- **Edits happen before approval:** messages and roles can be edited only while the action is still pending.

---

## 🗄 Data model

Core tables: `users`, `skills`, `user_skills`, `availability`, `projects`, `teams`, `team_members`, `invites`, `messages`, `push_tokens`. Agent tables: `agent_runs` (one per goal), `agent_steps` (the timeline) and `agent_actions` (proposals waiting for approval). `agent_events`, `eval_runs` and `eval_results` stand alone. Embeddings are `vector(1536)` with HNSW indexes; each row records the model that produced it, so vectors from different models are never compared.

---

## 🔔 Events and the follow-up agent

Database triggers write `agent_events` (invite created, member joined, invite declined or expired); `pg_net` calls the events endpoint and `pg_cron` sweeps and retries. The outbox is a Postgres table with retries and exponential backoff, so a network problem never blocks the user's write. Pending actions and invites expire on a schedule. The follow-up agent is idempotent, stops when the team is full, and still needs the requester's approval.

---

## 🧠 AI provider layer

All model calls go through `lib/ai` (enforced with ESLint import rules). Switching providers is an env change.

| Config | When | Settings |
|---|---|---|
| **A: default and demo** | Development and the live demo | Gemini primary, Groq fallback, Gemini embeddings, Groq speech-to-text |
| **B: speed** | Groq paid tier available | Groq primary, Gemini fallback |
| **C: no keys** | Offline, rate-limited, keys lost on stage | `LLM_PROVIDER=none`: matching, options, cited explanations and invite templates all still work |
| **D: other credits** | OpenAI or Anthropic credits available | Set `LLM_PROVIDER` and the model IDs |

The chain is **primary → fallback → deterministic code**. After a 429, 5xx or timeout, a provider cools down for 30 s. Output schemas stay flat (no unions or optionals), so one schema is valid on every provider. `/api/health` reports which keys are present as booleans only, and `npm run check:models` / `npm run ai:smoke` verify model IDs before a demo. A full run costs about 6K tokens across 3 model calls.

---

## 🔐 Security

| Layer | Control |
|---|---|
| **Data access** | RLS on every table; column grants hide `push_token`, `embedding` and `moderation`; `agent_actions` is read-only for clients |
| **Side effects** | Service-role-only RPCs, one executor, status-transition trigger, idempotent execution |
| **Keys** | Service-role and LLM keys only on the server, never in the web or mobile app; the WebView gets an in-memory access token, never the refresh token |
| **Prompt injection** | Untrusted text (goals, bios, messages) is sanitized and goes only inside `<goal>` / `<untrusted>` tags, never into instructions; flagged bios are excluded from prompts; a high injection score switches that run to the deterministic planner |
| **Output** | Drafted and edited messages can't contain URLs, emails, phone numbers or other user ids, and are ≤ 400 characters |
| **Abuse** | Per-user rate limits (5 runs/min, 50/day) → 429 |
| **Confirmation** | Approval records `approved_via` (`biometric`, `tap` or `web`) |
| **Events** | The events endpoint needs a shared secret, compared in constant time |

---

## ⚡ Performance and scalability

- **Performance:** the LLM is used only for language (about 3 calls per run); matching runs in SQL and plain TypeScript; the fast model handles explanations and drafts; runs are async with a live timeline over Realtime; HNSW vector index; offline cache on the phone; p50/p95 latency per node in Agent Ops.
- **Scalability:** stateless functions; run state in Postgres with leases so any instance can resume a run; an event outbox with retries instead of in-memory queues; a provider fallback chain with cooldowns; read paths are paged RPCs; pgvector with HNSW scales to 100K+ profiles.

---

## 🧰 Tech stack and trade-offs

| Layer | Choice | Trade-off | Upgrade path |
|---|---|---|---|
| **Mobile shell** | Expo SDK 58 (React Native) | The managed workflow limits some native modules, but it's far faster to build | `expo prebuild` for custom native code |
| **Web layer** | React pages in a WebView, Tailwind v4 | No SEO and some WebView latency, but one codebase for web and phone | Make the busiest screens fully native |
| **Agent runtime** | LangGraph (`@langchain/langgraph`) state graphs: the concierge (`agent/graph.ts`) and the follow-up agent (`agent/followup.ts`) | One more dependency, in exchange for typed shared state, conditional edges and a graph you can print (`GET /api/agent/graph`) | Checkpointer and interrupts for human-in-the-loop resumes |
| **LLM access** | Vercel AI SDK v7, multi-provider | One more abstraction, in exchange for swapping providers by env | Per-node provider choice from Agent Ops evals |
| **Database & auth** | Supabase (Postgres, pgvector, Auth, RLS, Realtime, pg_cron, pg_net) | Vendor and free-tier limits, in exchange for speed | Plain Postgres: moves to Cloud SQL / RDS without a rewrite |
| **Events** | Postgres outbox + pg_net + pg_cron | Not a dedicated queue, but transactional with the data | Move to a queue service at scale |
| **Native features** | `expo-local-authentication`, `expo-notifications`, `expo-camera`, on-device speech, persisted TanStack Query | Expo Go can't receive remote push (needs a dev build) | Direct FCM at scale |

> **Implementation status.** The plan targets Next.js route handlers on Vercel (see [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md)). The working version today runs the same contracts on an Express API (`apps/api`) and a React + Vite web app (`apps/web`): matching, the concierge with pending actions, approve/reject, invites, QR join and push are live. The full graph (options, swaps, citations), events and follow-up agent, refine, and Agent Ops are delivered phase by phase (P0–P11).

---

## 📁 Repository layout

| Path | What |
|---|---|
| `apps/mobile` | Expo native shell: login, biometrics, WebView tabs, QR, push, offline. Demo mode runs without a backend. See its README |
| `apps/web` | Web pages shown in the WebView (`/feed`, `/concierge`, `/teams`, `/profile`) and in a normal browser |
| `apps/api` | API: matching, concierge agent, approve/reject, invites, QR join, push; PowerShell test scripts |
| `packages/shared` | Contracts: bridge messages, API shapes, DB row types, web bridge helper, push helper |
| `supabase/migrations` | Schema, RLS, grants, RPCs (`0001`–`0004` applied; later ones per the plan) |
| `docs/INTEGRATION.md` | **How the parts connect: read this before wiring anything** |
| `IMPLEMENTATION_PLAN.md` | The full agentic architecture, phases and owners |

---

## ▶️ Run it

### 📲 Try the mobile app

No setup needed: install **Expo Go** (Play Store / App Store, SDK 58) and open this link in it:

```
exp://u.expo.dev/4d27f846-777a-4bad-af73-c5276305c5c2?runtime-version=exposdk:58.0.0&channel-name=preview
```

- **Android:** Expo Go → *Enter URL manually* → paste the link. **iPhone:** scan a QR of the link with the Camera app.
- It always opens the latest published version and works without anyone's laptop running.
- It runs in **demo mode**: any email, any 6-digit code. Discover and Concierge show "Web app not connected" until the web app is deployed.

### Run everything locally

1. Fill `apps/api/.env`, `apps/web/.env` and `apps/mobile/.env` from their `.env.example` files.
2. Apply the database: `npx supabase db push --remote`, then `cd apps/api && npm run seed`.
3. Start the API (`apps/api`) and the web app (`apps/web`) with `npm run dev`, then open http://localhost:5173.
4. For the phone, put the laptop on the same Wi-Fi or hotspot and run `powershell -ExecutionPolicy Bypass -File .\start-dev.ps1`. It starts the API, web and Expo, and points the app at the laptop.

Details for each part are in [apps/mobile/README.md](apps/mobile/README.md), [apps/web/README.md](apps/web/README.md) and [apps/api/README.md](apps/api/README.md).

---

## 🤝 Team rules

- **Change contracts only in `packages/shared`**, additively, and update `docs/INTEGRATION.md` in the same pull request.
- **Never put secret keys in the mobile or web app.** The Supabase service-role key and LLM keys live on the server only. The apps get the Supabase anon key.
- **The AI agent only proposes actions** (`agent_actions` rows with status `pending`). Only the approve endpoint executes them.
- **All model calls go through the AI provider layer**, never a provider SDK directly.
- **Keep demo mode working** (`apps/mobile/lib/api/mock.ts`). It's the fallback for demos when the backend is down.
- **Work on a branch and open a pull request** into `main`. The team lead reviews and merges.
- **Database changes go in a new file** under `supabase/migrations/`; never edit an applied migration.
