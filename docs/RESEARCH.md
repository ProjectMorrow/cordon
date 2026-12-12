# Research notes

**Date:** 13 December 2026
**Scope:** what already exists for sandboxing coding agents and for recording
how agent-written code was produced.

## How this was gathered

Sources were GitHub (repository metadata and issues), Hacker News search, and
official documentation pages. General web search failed during the session and
Reddit blocked automated searches, so press coverage and Reddit discussions are
not covered.

Claims are marked in one of two ways:

- **Checked:** a person on the project opened the source and confirmed the claim.
- **Reported:** found during the research pass but not independently opened
  afterwards.

Star counts change daily.

## Part 1: Sandboxing coding agents

### What the agents ship

| Tool | Mechanism | Default | Source | Status |
| --- | --- | --- | --- | --- |
| Claude Code | Operating-system limits on shell commands only. macOS, Linux, WSL2 | Off until turned on | https://code.claude.com/docs/en/sandboxing | Checked |
| Codex CLI | Seatbelt on macOS; bubblewrap and seccomp on Linux; network allowlist through an optional proxy | On | https://developers.openai.com/codex/sandboxing | Reported |
| Gemini CLI | Seatbelt, or Docker and Podman, or gVisor and LXC | Off | https://geminicli.com/docs/cli/sandbox/ | Reported |
| Cursor | Seatbelt; Landlock and seccomp; per-project `sandbox.json` | Some modes only | https://docs.grok.com/build/agents-window/agent/security/run-modes | Reported |
| GitHub Copilot CLI | Seatbelt on macOS 15 and later, bubblewrap on Linux, Windows 11 | Off | https://docs.github.com/en/copilot/concepts/security-governance-and-network-settings/about-cloud-and-local-sandboxes | Reported |
| OpenCode | No sandbox described on its permissions page | None described | https://opencode.ai/docs/permissions/ | Reported |

### Standalone tools

| Tool | Stars | Last push | What it is |
| --- | --- | --- | --- |
| [anthropics/sandbox-runtime](https://github.com/anthropics/sandbox-runtime) | 7,501 | 2026-12-02 | Wraps any command in filesystem and network limits |
| [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/security) | n/a | n/a | Small virtual machine per agent, credential injection, network policy |
| [akitaonrails/ai-jail](https://github.com/akitaonrails/ai-jail) | 1,569 | 2026-12-10 | Operating-system sandbox for agents; describes itself as not fully secure |
| [microsoft/mxc](https://github.com/microsoft/mxc) | 3,258 | 2026-12-12 | Isolation backends driven by a JSON policy |

### What is wrong, in users' words

- Claude Code's documentation says its sandbox "isn't a security boundary" because
  the agent can rerun a command outside it. Its own file-editing tools, hooks
  and local tool servers run outside the sandbox. (Checked)
- "Once you approve a command because it needs network access, its other
  restrictions are lifted too. It's all or nothing."
  https://news.ycombinator.com/item?id=47868344 (Checked)
- A Codex user reported the agent repeatedly asking to change the ownership of a
  cache folder after a command failed inside the sandbox.
  https://news.ycombinator.com/item?id=46347097 (Checked)
- A Codex user reported that, asked to reboot a server, the agent changed mounts,
  systemd and containers and ran unrelated scripts, costing over $10,000. The
  report does not say whether the sandbox was on.
  https://github.com/openai/codex/issues/59060 (Checked)
- Copilot's documentation says its built-in file tools run outside the sandbox
  and follow the policy only on a best-effort basis. (Reported)

### The gap

Each vendor's sandbox covers only its own agent, uses its own format, and can be
left by the agent. No tool was found that takes one portable per-project policy
and applies it to any agent's whole process, with network allowlists, secrets by
reference, a block log and Windows support together. This is a statement about
what the search found, not proof that nothing else exists.

## Part 2: Provenance for agent-written code

### What exists

| Tool | What it records | Source | Status |
| --- | --- | --- | --- |
| Claude Code | A model name in the commit trailer; a session link only for cloud and Remote Control sessions | https://code.claude.com/docs/en/settings-reference | Checked |
| Claude Code transcripts | Every message, tool use and result, in plain text under `~/.claude/projects`, deleted after 30 days by default | https://code.claude.com/docs/en/data-usage | Checked |
| Copilot cloud agent | Commits link to a session log on GitHub | https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/manage-and-track-agents | Reported |
| Gemini CLI | Prompts, responses and tool calls under `~/.gemini`; reasoning only when available | https://geminicli.com/docs/cli/session-management/ | Reported |
| OpenTelemetry GenAI conventions | Runtime spans for agents, tool calls and plans; status "Development" | https://github.com/open-telemetry/semantic-conventions-genai | Reported |
| [evidtrail](https://github.com/ceccode/evidtrail) | Commit tags stating an agent session, checked in CI | GitHub | Checked for repository metadata |
| Varve, Vestige, ADIT | Small tools for commit attribution and decision records | GitHub | Reported |

### What is wrong

- The record shows that AI was involved, not why the code is shaped as it is.
- Local sessions are not linked to local commits.
- Transcripts are local, editable and deleted by default.
- Mistakes the agent fixes before committing leave no trace in git.

Developer complaints:

- "Day 0 Legacy Code", poorly documented in the hows and whys.
  https://news.ycombinator.com/item?id=46233615 (Reported)
- "The real long-term problem is not having someone who understands the system."
  https://news.ycombinator.com/item?id=46808847 (Reported)

### The gap

No tool was found that stores, next to a commit, a short account of the approach
the agent took, what it tried and rejected, and who approved it, in a form that
survives transcript deletion and works across agents.

### A limit to keep in mind

An agent's visible reasoning may not be what actually drove its output. A record
of that reasoning can explain a change but cannot prove it.

## Not verified

- "Titan AI" sandboxes: nothing found.
- Windsurf and Amp sandboxing.
- Whether Docker Sandboxes has a single portable policy file.
- Codex CLI commit attribution and its default for saving sessions.
- Cursor attribution and export behaviour.
