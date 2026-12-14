<div align="center">

# cordon

**One policy file. Any agent. Enforced outside the agent. Every exit explained.**

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](./LICENSE)
[![Status](https://img.shields.io/badge/status-early%20prototype-orange.svg)](#status)
[![Website](https://img.shields.io/badge/website-projectmorrow.github.io%2Fcordon-7dd3a8.svg)](https://projectmorrow.github.io/cordon/)
[![npm](https://img.shields.io/npm/v/@projectmorrow/cordon?label=npm)](https://www.npmjs.com/package/@projectmorrow/cordon)
[![CI](https://github.com/ProjectMorrow/cordon/actions/workflows/ci.yml/badge.svg)](https://github.com/ProjectMorrow/cordon/actions/workflows/ci.yml)

</div>

---

A coding agent runs with the same access as the person who started it. It can read
your files, use your credentials and reach the network. Today the only thing
standing between an agent and a mistake is the agent's own "allow?" prompt.

`cordon` is a boundary that the agent cannot change.

- **One policy file per project** says what the agent may read, write and reach.
- **Any agent** can be started inside it: Claude Code, Codex, Gemini CLI, Cursor.
- **Enforcement happens outside the agent**, in the operating system and the
  launcher. A denied action stays denied even if the agent tries to grant itself
  permission.
- **When work leaves the boundary, it carries an explanation.** A commit, a push
  or an upload has to include what the agent did and which user request it was
  answering.

> **Status: early prototype.** `cordon run` starts a command inside the
> boundary on macOS and Linux today. It is a safety net against mistakes and
> damage, not yet a defence against a deliberately malicious program.

## Try it

```bash
npm install -g @projectmorrow/cordon
cd your-project
cordon init             # create cordon.json, then edit it
cordon check            # show what the policy allows
cordon run -- claude    # start the agent inside the boundary
```

Or run it once without installing: `npx @projectmorrow/cordon doctor`. Bun and
pnpm users can use `bunx @projectmorrow/cordon` and `pnpm dlx @projectmorrow/cordon`.

A JSON Schema for `cordon.json` is available at
[`schema/cordon.schema.json`](./schema/cordon.schema.json) for editor validation
and autocomplete.

To install from the source instead, run `sh scripts/install.sh` in the project
folder. Node 22 or later is needed either way.

`cordon run -- <any command>` runs anything inside the boundary. Node 22 or
later is needed to build it.

While it runs, any request for a host the policy does not list pauses and
prints an id. Decide it from another terminal:

```bash
cordon requests
cordon approve <id>
cordon deny <id>
```

Everything cordon writes goes to `~/.cordon/sessions/`. Each session folder
holds the policy that was in force, the requests made, `block-log.jsonl`, one
line per refused action, and the exit record.

```bash
cordon sessions      # recent sessions, one line each
cordon show          # the latest exit record: commits, messages, refused actions
```

### What works today

- **Exit records.** When the session ends, cordon writes a record of the
  commits made, the person's own messages (read from Claude Code's session
  file), and the number of blocked actions. The agent is not asked to explain
  itself. The record is kept in the session folder and a short note is added to
  each commit, without changing the commit.

- A policy file controls which folders the agent may write to and which it may
  never read.
- Only listed hosts can be reached. Any other host waits for a person, or is
  refused if the policy says so.
- Secrets stay on the host. The agent sees a placeholder, and the real value is
  added only to requests sent to the hosts named in the policy.
- The limits apply to the agent and to everything it starts.
- Every request that leaves is written down, with its host, path and the
  answer it received, in the session's `traffic-log.jsonl`.
- Hosts from the connections already set up in your agent are allowed without
  asking. A host you approve is remembered, so it is not asked for again.
- The agent cannot change its own settings, hooks or add-ons, in its folder or
  in the project. A changed setting could start a program the boundary never
  sees.

### What does not work yet

- Pushes: cordon now reads each push to GitHub as it leaves and writes an exit
  record for the commits in it before letting it through. If no record can be
  written, the push is refused. This path has unit tests but has not yet been
  tried with a real push.
- Agents other than Claude Code: their session files are not read, so the
  record lists commits but no messages.
- Add-ons and hooks that are already installed run outside the boundary. New
  ones cannot be installed from inside it, but existing ones are not covered.
- On macOS, refused file reads and writes are refused but do not always appear
  in the block log. Refused network connections do appear.
- Secrets kept in the agent's own configuration files can be read by the agent,
  because the agent needs those files to run. Give agents secrets through the
  policy instead, so they stay on the host.
- Windows support has not been tested.
- Some sites fail certificate checks inside the boundary, even when allowed.
## See it

![cordon in use: set up a policy, run inside the boundary, approve a host, read the record](docs/demo/cordon-demo.gif)

A 21-second demo: [MP4](docs/demo/cordon-demo.mp4). It is drawn from the
output of real commands, so it shows exactly what cordon prints.

For the whole system in one place, and what is built or not yet, see
[How cordon works](./docs/HOW-IT-WORKS.md).

## Why

Two things are missing from the tools we use every day.

### 1. The agent's sandbox is not a boundary

Every major coding agent now ships a sandbox. Each one has its own format, covers
only its own agent, and can be left by the agent itself.

- Claude Code's documentation states that its sandbox is off until you turn it on
  and that it "isn't a security boundary", because the agent can rerun a command
  outside it. The agent's own file-editing tools, hooks and local tool servers
  run outside the sandbox
  ([source](https://code.claude.com/docs/en/sandboxing)).
- Developers describe the result as all or nothing: once you approve a command
  because it needs network access, its other restrictions are lifted too
  ([Hacker News](https://news.ycombinator.com/item?id=47868344)).
- A Codex user reported that, when asked to reboot a server, the agent changed
  mounts, systemd and containers and ran unrelated scripts, at a cost of over
  $10,000. The report does not say whether the sandbox was on
  ([openai/codex#59060](https://github.com/openai/codex/issues/59060)).

### 2. A commit does not say why

Commits made by agents record, at most, that an agent was involved.

- Claude Code adds a model name to the commit. The link back to the session is
  only added for its cloud sessions
  ([source](https://code.claude.com/docs/en/settings-reference)).
- Its local session transcripts are plain text on your machine and are deleted
  after 30 days by default
  ([source](https://code.claude.com/docs/en/data-usage)).
- Mistakes the agent finds and fixes before committing leave no trace at all.

Six months later, nobody can answer a simple question about a piece of code:
what was asked, what was tried, and why did it end up this way?

## What we are building

```
cordon.json  ──►  cordon run -- <agent>  ──►  agent + every child process
   policy              launcher                   inside the boundary
                         │
                         ├──►  blocked actions  ──►  block log
                         │
                         └──►  exits            ──►  exit record
                 (commit, push, pull request, upload)
```

### The launcher

```bash
cordon run -- claude
cordon run -- codex
cordon run -- gemini
```

`cordon` starts the agent inside an operating-system boundary and applies the same
policy to the agent and to every process it starts.

### The policy file

One `cordon.json` per project. The shape below is a proposal, not a final
schema.

```json
{
  "files": {
    "read": ["./", "~/.ssh/id_ed25519.pub"],
    "write": ["./src", "./tests"]
  },
  "network": {
    "allow": ["api.github.com", "registry.npmjs.org"]
  },
  "secrets": {
    "available": ["GITHUB_TOKEN"]
  },
  "approvals": {
    "require": ["git push", "upload"]
  }
}
```

- Secrets are named, never written in the file. The agent never sees the value.
- Anything the policy does not allow is denied.
- The agent cannot edit the policy that constrains it.

### Where it is enforced

| Level | What it covers | Planned mechanism |
| --- | --- | --- |
| Operating system | Shell commands, file reads and writes, child processes | macOS Seatbelt; Linux bubblewrap and Landlock with seccomp |
| Tool gateway | API tools such as email, issue trackers and payments | A broker that holds credentials and runs only authorised calls |
| Exit points | Commits, pushes, pull requests and uploads | The record described below |

The first version targets macOS and one agent. Windows is planned but not
scheduled.

### Exit records

This is where `cordon` also does provenance for agent-written code.

When work is about to leave the boundary, the agent must attach a record. The
record is created at exit time, while the context is still available, instead of
being reconstructed later.

A record is expected to contain:

- the exact request or requests the user made;
- what the agent did, in the agent's own summary;
- which agent, model and policy were in use;
- which files were changed and which commands were run;
- every approval a person gave, bound to the action they approved.

The record is stored with the commit so that it survives the deletion of local
transcripts.

**A record explains. It does not prove.** An agent's account of its reasoning
may not match what actually drove its output. Treat records as evidence to
review, not as a guarantee.

### The block log

Every denied action is written down with the action, the policy rule that
denied it and the time. The log is the audit trail for both parts of the project.

## Principles

1. **Enforce outside the agent.** The agent is never the source of truth for its
   own permissions.
2. **Deny by default.** Unknown actions and missing policies are denied.
3. **Rules decide, not models.** Allow and deny come from fixed rules in trusted
   code.
4. **Approvals bind to one action.** Approval for one action does not carry over
   to a changed action.
5. **No bypass.** Agents do not hold credentials and cannot skip the boundary.
6. **Revocation takes effect at once.**

## What already exists

| Tool | What it does | Why it is not enough for us |
| --- | --- | --- |
| Claude Code, Codex CLI, Gemini CLI, Copilot CLI, Cursor | Built-in sandboxes | One vendor's agent, one private format, and the agent can ask to leave |
| [Sandbox Runtime](https://github.com/anthropics/sandbox-runtime) | Wraps any command in filesystem and network limits | Close in spirit. The policy format and the exit record are what we want to do differently |
| [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/security) | Runs several agents in a small virtual machine with credential injection | Heavier than a launcher. Closest existing product |
| [ai-jail](https://github.com/akitaonrails/ai-jail) | Wraps agents in an operating-system sandbox | Calls itself accident prevention, not a boundary |
| [MXC](https://github.com/microsoft/mxc) | Library of isolation backends driven by a JSON policy | A building block we may reuse |
| [evidtrail](https://github.com/ceccode/evidtrail) | Adds agent-session tags to commits | States how a commit was produced, not why the code looks the way it does |

The full survey, with sources and the limits of what was checked, is in
[`docs/RESEARCH.md`](./docs/RESEARCH.md).

## Roadmap

1. **Design and threat model.** Decide exactly what the first version must stop,
   and study Sandbox Runtime, Docker Sandboxes and MXC to decide what to reuse.
2. **macOS prototype.** Launch one agent under a `cordon.json` and log blocked
   actions.
3. **Linux support.**
4. **Tool gateway.** API calls through a broker.
5. **Exit records.** Attach records to commits.

## Contributing

Small tasks suitable for a first contribution are listed under
[issues labelled "good first issue"](https://github.com/ProjectMorrow/cordon/issues?q=is%3Aopen+label%3A%22good+first+issue%22).
Questions and ideas go in [Discussions](https://github.com/ProjectMorrow/cordon/discussions).

Work happens on the `dev` branch. The `main` and `dev` branches are protected, so
changes arrive through pull requests. See [`CONTRIBUTING.md`](./CONTRIBUTING.md).

## Security

Please report vulnerabilities privately. See [`SECURITY.md`](./SECURITY.md).

## License

Apache License 2.0. See [`LICENSE`](./LICENSE).
