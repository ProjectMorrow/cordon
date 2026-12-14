# Announcing cordon

Drafts for the places where developers look for new tools. Each is written to
be posted once, by a person, from their own account. None has been posted.

## Hacker News (Show HN)

**Title:** Show HN: cordon, a boundary for coding agents that the agent cannot change

**Text:**

I built cordon because the sandbox that comes with a coding agent is enforced by the agent itself. Claude Code's own documentation says its sandbox is off until you turn it on and "isn't a security boundary", because the agent can rerun a command outside it.

cordon applies the limits from outside. You write one policy file that says which folders an agent may write to, which it may never read, which hosts it may reach, and which secrets it may use without seeing them. Then you start any agent inside it: `cordon run -- claude`.

What it does today:

- File and network limits applied by the operating system, so a denied action stays denied.
- When the agent tries to reach a host that is not listed, you approve or refuse it from another terminal, while the agent keeps running.
- Secrets stay on your machine. The agent holds a placeholder, and the real value is added only to requests for the hosts you named.
- Every request that leaves is written down, and every refused action is recorded with its reason.
- When work leaves, cordon records the commits and your own messages. It is not asking the agent to explain itself.

It runs on macOS and Linux, uses Anthropic's open-source Sandbox Runtime underneath, and is Apache 2.0 licensed. On npm as @projectmorrow/cordon.

What it is not: a defence against a deliberately malicious program, and it has not been run inside the boundary on Windows. Refused file operations on macOS do not always reach the log.

Code: https://github.com/ProjectMorrow/cordon
Website: https://projectmorrow.github.io/cordon/

If you use coding agents daily, I would most like to hear what breaks for you.

## Reddit

**Where:** r/programming, r/opensource, and the subreddit for the agent you use (one post each, not the same text everywhere).

**Title:** I built a policy file that limits coding agents from outside the agent

**Text:** the Hacker News text above, shortened by half. Answer every comment the same day.

## X

**Post 1**

Coding agents ship sandboxes that the agent itself can step out of.

cordon applies the limits from outside: one policy file, any agent, every request written down.

https://projectmorrow.github.io/cordon/

**Post 2 (reply, with the npm command)**

npm install -g @projectmorrow/cordon
cordon init
cordon run -- claude

Apache 2.0, macOS and Linux today. Feedback wanted: https://github.com/ProjectMorrow/cordon

## Direct messages

To people who write about coding-agent security, maintain "awesome" lists for AI
tools, or publish newsletters for developers. One short message each: what it
is, one link, and what you would like from them.

Subject: A policy layer for coding agents, open source

Hi NAME,

I made cordon, an open-source tool that limits what a coding agent can reach,
enforced outside the agent rather than by the agent's own prompts. It is at
https://github.com/ProjectMorrow/cordon and on npm as @projectmorrow/cordon.

I am asking because YOUR REASON FOR CHOOSING THEM. Would you be willing to try
it on a real task and tell me what breaks?

Sami
