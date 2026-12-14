# Announcing cordon: where to post and what to say

**Written 14 December 2026.** Everything below is ready to paste. Post each
one once, from your own account. I have not read each site's rules today, so
check the rules shown next to the posting form before you submit.

Install command everywhere: `npm install -g @projectmorrow/cordon`
Repository: https://github.com/ProjectMorrow/cordon
Website: https://projectmorrow.github.io/cordon/

## 1. Hacker News

**Where:** https://news.ycombinator.com/submit

**How:** post it as a link, not as text only.

- **Title:** `Show HN: Cordon – a policy boundary for coding agents that the agent can't change`
- **URL:** `https://github.com/ProjectMorrow/cordon`

Then add this as the first comment under your own post:

> I built cordon because the sandbox that ships with a coding agent is enforced by the agent itself. Claude Code's documentation says its sandbox is off until you turn it on and "isn't a security boundary", because the agent can rerun a command outside it.
>
> cordon applies the limits from outside. One policy file says which folders an agent may write to, which it may never read, which hosts it may reach, and which secrets it may use without seeing them. Then you start any agent inside it: `cordon run -- claude`.
>
> What it does today:
>
> - File and network limits applied by the operating system, so a denied action stays denied.
> - A host that is not listed waits until you approve or refuse it from another terminal, while the agent keeps running.
> - Secrets stay on your machine. The agent holds a placeholder, and the real value is added only to requests sent to the hosts you named.
> - Every request that leaves is written down, and every refused action is recorded with its reason.
> - When work leaves, cordon records the commits and your own messages. It does not ask the agent to explain itself.
>
> It runs on macOS and Linux, uses Anthropic's open-source Sandbox Runtime underneath, and is Apache 2.0. On npm as @projectmorrow/cordon.
>
> What it is not: a defence against a deliberately malicious program. It has not been run inside the boundary on Windows, and refused file operations on macOS do not always reach the log.
>
> If you use coding agents daily, I would most like to hear what breaks for you.

**Timing:** weekday morning in US time. Answer every comment the same day. Do not repost it.

## 2. Reddit

**Where:** one post in each of these, with the text adjusted as noted. Do not post the identical text in all of them on the same day.

| Forum | Address | Notes |
| --- | --- | --- |
| r/opensource | https://www.reddit.com/r/opensource/submit | General audience; the text below works as is |
| r/programming | https://www.reddit.com/r/programming/submit | Reads as a link post. Use the website as the link and no text in the body |
| The forum for the agent you use, such as r/ClaudeAI | search for it on Reddit first | Add a sentence saying which agent you ran it with |

**Title:** `I built a policy file that limits coding agents from outside the agent (open source)`

**Text:**

> Coding agents come with sandboxes, but the agent itself enforces them. Claude Code's documentation says its sandbox is off until you turn it on and "isn't a security boundary", because the agent can rerun a command outside it.
>
> So I made cordon. It applies the limits from outside:
>
> - One policy file says which folders an agent may write to, which it may never read, which hosts it may reach, and which secrets it may use without seeing them.
> - You start any agent inside it with `cordon run -- claude` (or another agent).
> - A host that is not listed waits until you approve it from another terminal.
> - Secrets stay on your machine. The agent holds a placeholder.
> - Every request that leaves is written down, and every refused action is recorded.
> - When work leaves, cordon records the commits and your own messages.
>
> It runs on macOS and Linux, uses Anthropic's open-source Sandbox Runtime underneath, and is Apache 2.0.
>
> Limits: it is a safety net against mistakes, not a defence against a deliberately malicious program. It has not been run inside the boundary on Windows.
>
> Install: `npm install -g @projectmorrow/cordon`
> Code and a short demo: https://github.com/ProjectMorrow/cordon
>
> If you use coding agents daily, what would you want this to stop?

## 3. X

**Where:** on your own profile, as one post with a reply thread. Posting the whole text in one long post is fine; the thread is optional.

**Post 1**

> Coding agents ship sandboxes that the agent itself can step out of.
>
> I built cordon: limits enforced from outside the agent. One policy file, any agent, every request written down.
>
> https://projectmorrow.github.io/cordon/

**Post 2 (reply)**

> What it does:
> - file and network limits applied by the operating system
> - a host that is not listed waits for your approval
> - secrets stay on your machine; the agent holds a placeholder
> - a record of commits and your messages when work leaves
>
> Apache 2.0, macOS and Linux.
> https://github.com/ProjectMorrow/cordon

**Post 3 (reply)**

> npm install -g @projectmorrow/cordon
> cordon init
> cordon run -- claude
>
> Early release. If you use coding agents daily, I want to know what breaks: https://github.com/ProjectMorrow/cordon/issues

**Extras that help:** pin the first post on your profile, and reply to it from the ProjectMorrow account if you have one.

## 4. CodeTriage

**Where:** https://www.codetriage.com/

CodeTriage sends people a daily email with one open issue from a project they chose. I have not used the site, so the exact button names may differ.

1. Choose "Sign in with GitHub".
2. Find "Add a repository" or the search box, and enter `ProjectMorrow/cordon`.
3. Mark yourself as a subscriber to the repository.
4. Repeat with `ProjectMorrow/facet-ui`.

The small tasks labelled "good first issue" in the cordon repository are what newcomers will be sent.

## 5. awesome-claude-code

**Where:** https://github.com/hesreallyhim/awesome-claude-code/issues/new?template=recommend-resource.yml

**When:** on or after 27 December 2026, unless cordon has 100 stars before then.

**Form answers:**

- **Resource name:** `cordon`
- **Repository:** `https://github.com/ProjectMorrow/cordon`
- **Category:** Security
- **Description:** `A policy layer for coding agents. One JSON file states which folders an agent may write to, which it may never read, which hosts it may reach, and which secrets it may use without seeing them. Limits are enforced by the operating system through the Sandbox Runtime rather than by the agent's own prompts. Hosts outside the policy wait for a person's approval, every outbound request is logged, and an exit record is written before a push to GitHub.`
