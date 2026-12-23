<p align="center">
  <a href="https://projectmorrow.github.io/cordon/"><img src="docs/img/banner.svg" alt="cordon: a boundary your agent can't change. One policy file. Any agent. Enforced outside the agent. Every exit explained." width="100%"></a>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-3b82f6?style=flat-square" alt="License: Apache 2.0"></a>
  <a href="https://www.npmjs.com/package/@projectmorrow/cordon"><img src="https://img.shields.io/npm/v/@projectmorrow/cordon?style=flat-square&color=3b82f6&label=npm" alt="npm"></a>
  <a href="https://github.com/ProjectMorrow/cordon/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/ProjectMorrow/cordon/ci.yml?style=flat-square&label=CI" alt="CI"></a>
  <a href="#what-does-not-work-yet"><img src="https://img.shields.io/badge/status-early%20prototype-ffc94d?style=flat-square" alt="Status: early prototype"></a>
  <a href="https://github.com/ProjectMorrow/cordon/stargazers"><img src="https://img.shields.io/github/stars/ProjectMorrow/cordon?style=flat-square&color=6aa8ff" alt="GitHub stars"></a>
</p>

<p align="center">
  <b><a href="https://projectmorrow.github.io/cordon/">Website</a></b> ·
  <a href="#put-a-boundary-around-your-agent">Get started</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#every-setting">Reference</a> ·
  <a href="#contribute">Contribute</a>
</p>

<p align="center"><sub>Works with the agent you already use: <b>Claude Code</b> · <b>Codex</b> · <b>Gemini CLI</b> · <b>Cursor CLI</b> · <b>any command</b></sub></p>

---

An AI agent runs with your access. It can read your files, use your credentials
and reach the internet. Today the only thing between an agent and a costly
mistake is the agent's own "allow?" prompt, and the agent can step around it.

**cordon is a boundary the agent cannot change.** One policy file per project
says what the agent may read, write and reach. The operating system enforces it
around the agent and everything it starts. The agent sees only the project it
was opened in, your credentials are locked, secrets never reach the agent, the
agent can't touch its own policy, and everything that leaves is written down.

<p align="center">
  <img src="docs/img/contain.svg" alt="The same agent and the same five commands, without cordon and with cordon. Without: the SSH key is read and .env is uploaded, nothing is recorded. With: both are refused, an unknown host waits for approval, the GitHub token is added by cordon, and all five actions are recorded." width="100%">
</p>

## Put a boundary around your agent

Node 22 or later, on macOS or Linux.

```bash
npm install -g @projectmorrow/cordon
cd your-project
cordon init && cordon run -- claude     # or: codex · gemini · any command
```

Not sure your machine can run it? `npx @projectmorrow/cordon doctor`.

When the agent reaches for a host the policy doesn't list, it pauses and prints
an id. Decide from another terminal with `cordon approve <id>` or
`cordon deny <id>`. Afterwards, `cordon show` prints what happened.

![cordon in use: set up a policy, run inside the boundary, approve a host, read the record](docs/demo/cordon-demo.gif)

<sub>The demo is drawn from the output of real commands. See the full [walkthrough of real runs](docs/WALKTHROUGH.md).</sub>

## How it works

<p align="center">
  <img src="docs/img/hub.svg" alt="cordon at the centre of files, network, secrets, approvals, logs and exits." width="100%">
</p>

<p align="center">
  <img src="docs/img/features.svg" alt="Locked by default, secrets it never sees, asks before new hosts, every exit explained." width="100%">
</p>

### Only the project is visible

By default the agent can read **only the folder it was opened in**, its own
settings folder and the toolchains it runs on (node, npm, python, cargo, git…).
The rest of your home folder (Documents, Desktop, other projects) is hidden by
the operating system. Writes are limited to the project, or the folders you
list in `files.write`.

Need another folder? Add it to `files.read`. Want the old behaviour? Set
`"readScope": "anywhere"`. `cordon check -- <agent>` lists exactly what will be
readable before you start.

### Locked by default

Even inside a folder you open with `files.read`, cordon refuses reads of the
places credentials usually live:

`~/.ssh` · `~/.aws` · `~/.azure` · `~/.gcp` · `~/.config/gcloud` · `~/.kube` ·
`~/.docker/config.json` · `~/.git-credentials` · `~/.config/gh` ·
`~/.local/share/gh` · `~/.npmrc` · `~/.pypirc` · `~/.gnupg` · `~/.netrc` ·
`~/.password-store`

Every `.env` and `.env.*` file is closed to the agent too. To use yours, run
`cordon env names` to see the variables by name, or `cordon env run -- <command>`
to start a program with them loaded.

Add your own with `files.denyRead`. Writes are limited to the project folder,
or the folders you list in `files.write`. The agent's own settings, hooks and
add-ons are read-only too, so it can't start a program the boundary never sees.

### The policy guards itself

The agent can never write `cordon.json` or anything in `~/.cordon` (where
requests, approvals and pins live), even when the whole project is writable. So
it can't loosen its next run or approve its own requests. And if the policy
changes between runs, for any reason, `cordon run` shows you exactly what
changed and asks before starting:

```
[cordon] ./cordon.json changed since it last ran (2026-12-14T21:04:11Z):
          -     "allow": ["api.github.com"]
          +     "allow": ["*"]
[cordon] Run with the changed policy? [y/N]
```

Scripts and CI pass `--accept-policy` after reviewing the change.

### Secrets it never sees

<p align="center">
  <img src="docs/img/secrets.svg" alt="The agent holds a placeholder. The cordon proxy adds the real token only for hosts named in the policy." width="100%">
</p>

Secrets are named in the policy, never written in it. Inside the boundary the
agent sees a placeholder. The real value is added on your machine, only to
requests for the hosts you named. A leaked environment, log or prompt leaks
nothing.

When a session or `cordon proxy` command starts, cordon reads each named
value once, keeps it in memory, and removes it from cordon's own environment
before starting the sandbox engine or the command. The shell you launched
cordon from still holds the value, and removing it from cordon's environment
cannot rewrite the environment cordon was started with, which a privileged
process may still be able to inspect on some systems. Other secret sources,
so the value never has to sit in your shell, are still to come
([#82](https://github.com/ProjectMorrow/cordon/issues/82)).

For a service you name under `connections`, the agent holds no placeholder
either. It gets one token for the run, in `CORDON_TOKEN`, and sends that in
place of the credential. cordon adds the real value on the way out, and refuses
a request that carries a key of the agent's own.

A tool that insists on reading its own key file or variable can be started with
`cordon proxy <connection> -- <command>`. It is given a local address and the
token instead, and cordon adds the credential as each request passes through.

### Asks before new hosts

<p align="center">
  <img src="docs/img/approvals.svg" alt="The agent reaches for api.stripe.com, which is not in the policy. The call pauses until a person approves or denies it, and is refused after five minutes." width="100%">
</p>

A host that isn't listed pauses until a person decides. No answer in five
minutes means no. Hosts in `network.deny` are refused even if someone approves.
Approved hosts are remembered, so you're asked once.

To see what a `deny` rule would do before you turn it on, list its hosts under
`network.shadowDeny`. Nothing is refused, and `cordon shadow` shows what would
have been.

With `"require": ["push"]` under `approvals`, every push waits for a person in
the same way.

### Every exit explained

<p align="center">
  <img src="docs/img/exit-record.svg" alt="On git push, cordon writes an exit record for the commits before the push is let through." width="100%">
</p>

Every request that leaves and every refused action is logged. When the agent
pushes, cordon writes a record of what you asked, the commits, what was refused
and what you approved, and attaches a short note to each commit. The agent is
never asked to explain itself; the record is built from what actually happened.

| File in `~/.cordon/sessions/<id>/` | What it holds |
| --- | --- |
| `policy.json` | The policy that was in force |
| `traffic-log.jsonl` | Every request that left: host, path, the answer it got |
| `block-log.jsonl` | Every refused action and the rule that refused it |
| `requests/` | Every host the agent asked to reach, and what a person decided |
| `exit-record.json` | The commits made and your own messages |

## Why

<p align="center">
  <img src="docs/img/machine-vs-boundary.svg" alt="A machine per agent compared with a boundary per agent on a shared host." width="100%">
</p>

- **An agent's own sandbox isn't a boundary.** Claude Code's documentation says
  its sandbox is off until you turn it on and "isn't a security boundary",
  because the agent can rerun a command outside it
  ([source](https://code.claude.com/docs/en/sandboxing)).
- **Every vendor has its own, for its own agent only.** Nothing covers the next
  agent you install, or the scripts it starts.
- **Nobody can say why the code looks the way it does.** Commits record that an
  agent was involved, not what was asked or what it did on the way.
- **A machine per agent doesn't scale.** The usual fix is a VM or container per
  user. For a product with a million users, that's a million machines. cordon
  contains an agent the way an operating system contains a process.

cordon comes out of [ProjectMorrow](https://github.com/ProjectMorrow), where we
build MorrowOS, a system that runs many AI agents for many people at once.
Containing agents without a machine each is the problem we had to solve there.
We're solving it in the open, because a boundary everyone relies on should
belong to no agent's vendor.

## Every setting

```json
{
  "version": 1,
  "files": { "write": ["./src", "./test"], "denyRead": ["~/work/clients"] },
  "network": { "allow": ["api.github.com", "registry.npmjs.org"], "deny": ["pastebin.com"], "unlisted": "ask" },
  "secrets": { "GITHUB_TOKEN": { "env": "GITHUB_TOKEN", "injectTo": ["api.github.com"] } },
  "connections": { "github": { "baseUrl": "https://api.github.com", "secret": "GITHUB_TOKEN" } },
  "approvals": { "timeoutSeconds": 300, "require": ["push"] }
}
```

| Setting | Default | What it does |
| --- | --- | --- |
| `files.write` | `[]` | Folders the agent may write to. Empty means only the project folder. |
| `files.readScope` | `"project"` | `project`: only the project, the agent's own folders and its toolchains can be read. `anywhere`: everything except the credential locations. |
| `files.read` | `[]` | Extra folders the agent may read when `readScope` is `project`. |
| `files.denyRead` | `[]` | Extra folders the agent may never read, on top of the credential stores locked by default. |
| `network.allow` | `[]` | Hosts the agent may reach without asking. |
| `network.deny` | `[]` | Hosts that are always refused, even if a person approves. |
| `network.shadowDeny` | `[]` | Hosts that would be refused if they were in `network.deny`. They are not refused; `cordon shadow` reports what the rule would have refused. |
| `network.unlisted` | `"ask"` | `ask` pauses an unknown host until a person decides; `deny` refuses it at once. |
| `network.allowConfiguredAgentHosts` | `true` | Allow the hosts of connections already set up in the agent, such as its tool servers. |
| `network.logTraffic` | `true` | Write one line for every request that leaves, allowed or refused. |
| `network.rememberApprovals` | `true` | Remember a host once approved, so it isn't asked for again. |
| `secrets.<NAME>.env` | required | The environment variable on the host that holds the real value. |
| `secrets.<NAME>.injectTo` | `[]` | The only hosts the real value is ever sent to. |
| `exits.recordPushesTo` | `["github.com"]` | Git hosts whose pushes get an exit record before they are let through. |
| `approvals.timeoutSeconds` | `300` | How long a request waits for a person before it is refused. |
| `approvals.require` | `[]` | Actions that always wait for a person. `push`: a push is sent only after it is approved. |
| `connections.<NAME>.baseUrl` | required | The address of a service whose credential cordon holds. |
| `connections.<NAME>.secret` | required | The variable on the host that holds that credential. |
| `connections.<NAME>.auth` | `"bearer"` | How the credential is sent: `bearer` or a named header. |
| `connections.<NAME>.allowedPaths` | `[]` | The only paths the connection may be used for. Empty means any. |
| `connections.<NAME>.addressVariables` | `[]` | Variables `cordon proxy` sets to the connection's local address. |
| `connections.<NAME>.tokenVariable` | – | The variable `cordon proxy` sets to the token for the run. |

A [JSON Schema](./schema/cordon.schema.json) gives your editor validation and
autocomplete. Anything the policy doesn't allow is denied.

### Every command

| Command | What it does |
| --- | --- |
| `cordon doctor` | Checks that this machine can run the boundary. |
| `cordon init` | Writes a starting `cordon.json`. |
| `cordon check [file] [-- <agent>]` | Shows, in plain words, what the policy allows, including every folder the agent will be able to read. |
| `cordon run [--policy <file>] [--accept-policy] -- <command>` | Starts the command inside the boundary. Asks first if the policy changed since its last run. |
| `cordon requests` | Lists hosts waiting for a decision. |
| `cordon approve <id>` / `cordon deny <id>` | Decides one request. `--all` decides every pending one. |
| `cordon sessions` | Lists recent sessions, one line each. |
| `cordon show [session]` | Shows an exit record: commits, your messages, refused actions. |
| `cordon attach <pull request> [session]` | Posts a session's record as a comment on a pull request, after showing it and asking. |
| `cordon shadow [session]` | What hosts in `network.shadowDeny` would have been refused, had the rule been on. |
| `cordon connections [session]` | What each connection was used for: requests sent, refused, paths. |
| `cordon snapshot [session]` | One page on a session: what was asked, what happened. |
| `cordon proxy <connection> -- <command>` | Runs a tool against a connection through a local address. It gets a token, never the credential. |
| `cordon env names` | Lists the variables in the project's `.env` by name only. |
| `cordon env run -- <command>` | Runs a program with the project's `.env` loaded. For you, not for an agent. |

When a session starts, cordon also tells the agent its limits in plain words,
so it can explain a refusal instead of retrying blindly.

## What works today

| | |
| --- | --- |
| ✅ | Only the project folder is visible; the rest of the home folder is hidden |
| ✅ | Credential stores and `.env` files locked by default; writes only where the policy says |
| ✅ | The agent can't change its policy or `~/.cordon`; a changed policy is shown before it runs |
| ✅ | Only listed hosts reachable; others wait for a person, or are refused |
| ✅ | Secrets stay on the host; the agent sees a placeholder |
| ✅ | Limits apply to the agent and everything it starts |
| ✅ | Every outgoing request logged; every refusal logged with its rule |
| ✅ | The agent can't change its own settings, hooks or add-ons |
| ✅ | Exit records with commits and your messages (Claude Code) |
| ✅ | Hosts from the agent's existing connections allowed; approvals remembered |
| ✅ | Connections named in the policy: the agent holds a token, never the credential |
| ✅ | `.env` files closed to the agent; `cordon proxy` for tools that want their own key |

<p align="center">
  <img src="docs/img/stack.svg" alt="The cordon stack: agents, tool gateway (planned), cordon core, records, enforcement engine, host OS." width="100%">
</p>

**Under the hood.** cordon's policy, network proxy, secret placeholders,
approvals, logs and exit records are cordon's own code. Third-party packages
and their licences are listed in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## What does not work yet

We'd rather you hear it here than find it in production.

- **It is a safety net, not yet a defence against a deliberately malicious program.**
- Pushes to GitHub get an exit record before they leave, and can wait for a
  person first. Tried with a real push. The note on each commit stays on your
  machine unless you also push `refs/notes/cordon`; GitHub's website does not
  show notes, so someone reading a pull request does not see the record yet.
- Agents other than Claude Code: the record lists commits but not your
  messages, because their session files aren't read yet.
- Hooks and add-ons installed before cordon run outside the boundary.
- A tool installed somewhere in the home folder that cordon doesn't know won't
  start until you add its folder to `files.read`. `cordon check -- <agent>`
  shows what is open.
- On macOS, refused file operations are refused but don't always appear in the
  block log. Refused network connections do.
- Secrets kept in the agent's own configuration files can be read by the agent,
  which needs those files to run. Give secrets through the policy instead.
- A secret named in the policy still comes from your shell's environment.
  cordon removes it from its own environment for the session, but your shell
  keeps it and the environment cordon was started with cannot be rewritten.
- Some sites fail certificate checks inside the boundary, even when allowed.
- Windows hasn't been tested.

## Roadmap

1. **Our own enforcement engine,** shipped as a single program, with refused
   file operations always logged
   ([#64](https://github.com/ProjectMorrow/cordon/issues/64),
   [#63](https://github.com/ProjectMorrow/cordon/issues/63)).
2. **Tool gateway.** Agents reach MCP servers and APIs through cordon, which
   holds the real credentials and hands the agent a token in place of them.
   Done for services named in the policy and for tools started through
   `cordon proxy`. Still to build: a token that works for one call only, and
   credentials for tool servers the agent configures on its own ([#51](https://github.com/ProjectMorrow/cordon/issues/51),
   [#52](https://github.com/ProjectMorrow/cordon/issues/52),
   [#54](https://github.com/ProjectMorrow/cordon/issues/54)).
3. **Session snapshots.** One file per session: what you asked, every tool call
   and edit, and what left, ready to attach to a pull request
   ([#55](https://github.com/ProjectMorrow/cordon/issues/55),
   [#57](https://github.com/ProjectMorrow/cordon/issues/57)).
4. **Exit records for every agent:** Codex, Gemini CLI and others.
5. **Server mode.** Many boundaries on one host, each with its own policy and
   records: agents contained like processes, so they scale like software.
6. **Windows.**

Design notes and the survey of existing tools are in
[`docs/RESEARCH.md`](./docs/RESEARCH.md).

## Principles

1. **Enforce outside the agent.** The agent is never the source of truth for its own permissions.
2. **Deny by default.** Unknown actions and missing policies are denied.
3. **Rules decide, not models.** Allow and deny come from fixed rules in trusted code.
4. **Approvals bind to one action.** Approval for one action doesn't carry over to a changed one.
5. **No bypass.** Agents don't hold credentials and can't skip the boundary.
6. **Owned by no agent's vendor.** An independent, open boundary, so it can contain whichever agent you run next.

## How it compares

| Tool | What it does | How cordon differs |
| --- | --- | --- |
| Built-in sandboxes (Claude Code, Codex, Gemini CLI, Cursor) | Limits for one vendor's agent | One policy for any agent; the agent can't ask its way out |
| [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/security) | Runs agents in a small VM with credential injection | No VM per agent; a launcher on the machine you already use |
| [ai-jail](https://github.com/akitaonrails/ai-jail) | OS sandbox for agents | Adds policy-as-code, approvals and records |

## Contribute

Every open issue is listed live, with filters, on the
**[website](https://projectmorrow.github.io/cordon/#issues)**. On GitHub:
[good first issues](https://github.com/ProjectMorrow/cordon/issues?q=is%3Aopen+label%3A%22good+first+issue%22) ·
[help wanted](https://github.com/ProjectMorrow/cordon/issues?q=is%3Aopen+label%3A%22help+wanted%22) ·
[security](https://github.com/ProjectMorrow/cordon/issues?q=is%3Aopen+label%3Asecurity) ·
[design](https://github.com/ProjectMorrow/cordon/issues?q=is%3Aopen+label%3Adesign)

The most useful things right now:

- **Run it on your setup** and open an issue with what broke.
- **Try to get out.** If you find a way past the boundary, report it privately
  (see [SECURITY.md](./SECURITY.md)). That's the most valuable contribution there is.
- **Pick up a good first issue.**
- **Help build the engine** on the roadmap above.

Work happens on the `dev` branch through pull requests; see
[CONTRIBUTING.md](./CONTRIBUTING.md). Questions and ideas go to
[Discussions](https://github.com/ProjectMorrow/cordon/discussions).

<p align="center"><b>If cordon is useful to you, a ⭐ helps other developers find it.</b></p>

## License

Apache License 2.0. See [LICENSE](./LICENSE).
