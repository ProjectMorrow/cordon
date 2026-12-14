# Announcing cordon: where to post and what to say

**Revised 15 December 2026.** These posts lead with ProjectMorrow and MorrowOS,
and present cordon as the first part we have released as open source. Post
each one once, from your own account. Check the rules shown beside the posting
form before you submit.

Facts used in every post:

- **ProjectMorrow** is the organisation.
- **MorrowOS** is the product we are building: a system in which AI agents run
  with their own purpose, permissions and relationships. It is not released
  yet and its repository is private.
- **cordon** is open source (Apache 2.0): https://github.com/ProjectMorrow/cordon
- **Install:** `npm install -g @projectmorrow/cordon`
- **Runs on** macOS and Linux.

## 1. Hacker News

**Where:** https://news.ycombinator.com/submit

- **Title:** `Show HN: Cordon – limits for coding agents that the agent can't change`
- **URL:** `https://github.com/ProjectMorrow/cordon`

First comment under your own post:

> We're ProjectMorrow, and we're building MorrowOS: a system where AI agents run as members of an organisation, each with its own purpose, permissions and relationships. cordon is the first piece of that work we've released as open source.
>
> The reason it exists: the sandbox that ships with a coding agent is enforced by the agent itself. Claude Code's documentation says its sandbox is off until you turn it on and "isn't a security boundary", because the agent can rerun a command outside it.
>
> cordon applies the limits from outside. One policy file says which folders an agent may write to, which it may never read, which hosts it may reach, and which secrets it may use without seeing them. Then you start any agent inside it: `cordon run -- claude`.
>
> - File and network limits applied by the operating system, so a denied action stays denied.
> - A host that is not listed waits until you approve or refuse it from another terminal.
> - Secrets stay on your machine. The agent holds a placeholder.
> - Every request that leaves is written down, and every refused action is recorded.
> - When work leaves, cordon records the commits and your own messages.
>
> It runs on macOS and Linux, uses Anthropic's open-source Sandbox Runtime underneath, and is Apache 2.0.
>
> What it is not: a defence against a deliberately malicious program. It has not been run inside the boundary on Windows.
>
> If you use coding agents daily, I would most like to hear what breaks for you.

## 2. Reddit

| Forum | Address | How |
| --- | --- | --- |
| r/opensource | https://www.reddit.com/r/opensource/submit | Text post with the text below |
| r/programming | https://www.reddit.com/r/programming/submit | Link post to https://github.com/ProjectMorrow/cordon with no body text |
| The forum for the agent you use, such as r/ClaudeAI | Search for it on Reddit | Text post, plus one sentence naming the agent you ran it with |

**Title:** `We're building an OS where AI agents do the work, and we've open-sourced the part that keeps them in bounds`

> We're a small team called ProjectMorrow. We're building MorrowOS, where AI agents run as members of an organisation: each has a purpose, a set of tools it may use, and rules about what it may do without asking.
>
> The first piece we're releasing as open source is cordon, the part that holds an agent to its limits from outside.
>
> Most coding agents ship a sandbox, but the agent itself enforces it. Claude Code's documentation says its sandbox is off until you turn it on and "isn't a security boundary", because the agent can rerun a command outside it. cordon applies the limits from outside instead:
>
> - One policy file says which folders an agent may write to, which it may never read, which hosts it may reach, and which secrets it may use without seeing them.
> - You start any agent inside it with `cordon run -- claude` (or another agent).
> - A host that is not listed waits until you approve it from another terminal.
> - Secrets stay on your machine. The agent holds a placeholder.
> - Every request that leaves is written down, and every refused action is recorded.
>
> It runs on macOS and Linux and is Apache 2.0. MorrowOS itself is not released yet.
>
> Install: `npm install -g @projectmorrow/cordon`
> Code and a short demo: https://github.com/ProjectMorrow/cordon
>
> If you use coding agents daily, what would you want this to stop?

## 3. X

Post 1 on your profile; 2 and 3 as replies.

**Post 1**

> We're ProjectMorrow. We're building MorrowOS: a place where AI agents run as members of an organisation, with a purpose, permissions and relationships of their own.
>
> Today we're releasing the first piece of it as open source: cordon.
>
> https://github.com/ProjectMorrow/cordon

**Post 2**

> cordon holds a coding agent to limits set from outside the agent.
>
> One policy file. Any agent. A host that isn't listed waits for your approval. Secrets never reach the agent. Every request is written down.
>
> Apache 2.0, macOS and Linux.

**Post 3**

> npm install -g @projectmorrow/cordon
> cordon init
> cordon run -- claude
>
> Early release. Tell us what breaks: https://github.com/ProjectMorrow/cordon/issues

Pin the first post on your profile.

## 4. CodeTriage

**Where:** https://www.codetriage.com/

1. Choose "Sign in with GitHub".
2. Find "Add a repository" or the search box, and enter `ProjectMorrow/cordon`.
3. Subscribe to it. Repeat with `ProjectMorrow/facet-ui`.

Newcomers will be sent the tasks labelled "good first issue".

## 5. awesome-claude-code

**Where:** https://github.com/hesreallyhim/awesome-claude-code/issues/new?template=recommend-resource.yml

**When:** on or after 27 December 2026, unless cordon has 100 stars before then.

- **Resource name:** `cordon`
- **Repository:** `https://github.com/ProjectMorrow/cordon`
- **Category:** Security
- **Description:** `A policy layer for coding agents. One JSON file states which folders an agent may write to, which it may never read, which hosts it may reach, and which secrets it may use without seeing them. Limits are enforced by the operating system through the Sandbox Runtime rather than by the agent's own prompts. Hosts outside the policy wait for a person's approval, every outbound request is logged, and an exit record is written before a push to GitHub.`
