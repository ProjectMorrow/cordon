# How cordon works

**Revised 16 December 2026.** This describes the whole system in one place:
what a session looks like, how it is secured, what is written down, and which
parts exist today.

Each statement is marked in one of two ways:

- **Done** — built and tried.
- **Not yet** — part of the design, not built.

## The picture

```
you ──► cordon run -- claude
          │
          ├──► the agent starts inside a boundary
          │      Every program the agent starts is inside it too.
          │
          ├──► boundary    limits from the policy, applied by the operating system
          ├──► gate         every network request passes through cordon first
          ├──► secrets      real values stay on the host; the agent holds placeholders
          ├──► approvals    a host outside the policy waits for a person
          └──► records      traffic log, block log, exit record
```

## 1. The sandbox

**Question: is it a sandbox, with everything the agent does kept inside?**

Yes. `cordon run` starts the agent inside limits set by the operating system,
and every program the agent starts inherits the same limits.

| What is limited | How | State |
| --- | --- | --- |
| Writing files | Only to the folders named in the policy | Done |
| Reading files | Fifteen common credential stores are closed by default, plus any folder the policy names | Done |
| Reaching the network | All traffic goes through cordon, so only listed hosts can be reached | Done |
| Changing its own settings | The agent cannot change its settings, hooks or add-ons | Done |

The engine underneath is Anthropic's open-source Sandbox Runtime. cordon
writes the policy into the form the engine understands and starts the agent
with it. **Done**

Not covered by the boundary: programs the agent asks another program to run
for it outside the boundary, and add-ons that are already installed and run
outside it. **Known gap**

## 2. Who holds the credentials

**Question: does the agent receive dummy tokens, with cordon holding the real
ones?**

For secrets named in the policy, yes.

1. The policy names a secret by the name of a variable on the host.
2. Inside the boundary that variable holds a placeholder, for example
   `fake_value_…`.
3. The agent sends a request carrying the placeholder.
4. cordon swaps in the real value just before the request goes out, and only
   for the hosts named in the policy.

**Done.** Tried with a real token: the agent printed the placeholder, and the
request that reached the host carried the real value.

| Part | State |
| --- | --- |
| Placeholder inside, real value added by cordon for named hosts | Done |
| Placeholders handed out for tools the agent connects to, such as MCP servers | **Not yet.** Connections are set up in the agent's own configuration, with its own stored credentials. cordon allows the hosts they talk to, but does not hold or swap their credentials |
| One-time tokens: cordon issues a token that works once, or for one purpose | **Not yet** |
| Each connection (GitHub, an MCP server, a database) registered in the policy and given its own stored secret | **Not yet.** This is the next large piece |

## 3. Approvals while the agent runs

When the agent tries to reach a host the policy does not list, cordon pauses
the connection and writes a request. You decide from another terminal:

```
cordon requests
cordon approve <id>
cordon approve --all
cordon deny <id>
```

A host you approve is remembered for later sessions, and cordon says so. Hosts
from the connections already set up in the agent are allowed without asking.
**Done**

**Done for pushes:** with `"require": ["push"]` under `approvals`, every push to
a recorded git host waits until a person allows or refuses it, in the same way
as a new host.

**Not yet:** approval for a folder, a tool, or an action other than a push.
Today a folder can only be added by editing the policy and starting again.

## 4. What cordon writes down

**Question: does cordon know about every call, every edit and everything that
left the sandbox?**

Partly.

| Record | What it holds | State |
| --- | --- | --- |
| Traffic log | Every request that leaves: method, host, path, and the answer it received | Done |
| Block log | Every refused network connection, with the reason | Done |
| Block log, file operations | Refused file reads and writes | **Partly.** Refused on macOS do not always reach the log |
| Tool calls the agent makes with its own tools | Which tool, with what arguments | **Not yet.** cordon sees the network requests behind them, not the agent's own view of the call |
| Every file edit | Which file changed and how | **Not yet.** cordon records commits, not individual edits |
| Exit record | Commits made in the session, your own messages, the number of refused actions | Done |
| Your messages | Read from Claude Code's own session file | Done for Claude Code; **not yet** for other agents |

Two things are left out of the traffic log on purpose: the part of the address
after `?`, and the request headers. Both can carry secrets.

## 5. The session snapshot

**Question: after a session, can I ask cordon what happened?**

Yes. `cordon snapshot` prints one report of the latest session, or of a session
folder you name. It is plain text, so it can be pasted into a pull request:

- what was asked: your own messages;
- the commits made;
- every host contacted, with the number of requests and how many were refused;
- the requests for hosts outside the policy, and how each was decided;
- the refused actions;
- how many exit records were written before pushes.

**Done.** Nothing in the report comes from the agent's own account of itself:
cordon assembles it from what it recorded.

**Not yet:** the report does not say what the agent did with its own tools, or
which files it edited, because cordon does not record those yet.

## 6. Giving the record to GitHub

A short note is added to each commit made in a session, pointing at the exit
record. A push to GitHub is let through only after cordon has written a record
for the commits in it. **Done** Tried with a real push to GitHub: the push
waited for a person, went through after approval, and its record listed the
pushed commit, including one made before the session started.

**Done, by hand:** `cordon attach <pull request>` posts a session's record as
a comment on a pull request. It shows the record first and asks before posting,
because the comment carries your messages to anyone who can see the pull
request. Your home folder is written as `~` in it. It is posted under your own
GitHub login.

**Not yet:** doing this for every pull request without being asked. The notes are on your machine too, until `git push origin
refs/notes/cordon` is run; GitHub's website does not show notes.

## 7. The configuration file

One file, `cordon.json`, in the project folder. `cordon init` creates a starting
one and `cordon check` shows what it allows.

| Section | Controls | State |
| --- | --- | --- |
| `files` | Folders the agent may write to, and folders it may never read | Done |
| `network` | Hosts allowed without asking, hosts always refused, what happens for any other host, the traffic log, remembered approvals | Done |
| `secrets` | Secrets the agent uses without seeing, and the hosts they may go to | Done |
| `approvals` | How long a request waits for a person | Done |
| `exits` | Which git hosts have pushes recorded first | Done |
| `connections` | Named services whose credential cordon holds. Each has an address, the way the credential is sent, the name of a variable on the host holding it, and the paths it may be used for | Done |

**Not yet** in the file: named connections with their own credentials,
one-time tokens, limits on time or spending, approvals for folders and actions,
and a way to share one policy across several projects.

## How far along it is

| Area | Roughly how complete |
| --- | --- |
| Sandbox: files and network | Working for everyday use |
| Secrets as placeholders | Working for secrets named in the policy |
| Approvals for hosts | Working |
| Records of traffic and commits | Working, with the gaps listed above |
| Credentials for every connection named in the policy | Working |
| A tool that insists on its own key file or its own variable, pointed at cordon's local proxy (`cordon proxy`) | Working, without the sandbox's file and program limits |
| A token per run | Working; one-use or timed tokens not started |
| Approvals for folders, tools and single actions | Not started |
| One session snapshot | Working (`cordon snapshot`) |
| Record sent to GitHub with a pull request | Not started |
| Windows inside the boundary | Not tried |

## 8. Every connection through cordon

**Partly done.** A connection named in the policy works like this:

1. `cordon.json` names the service, its address, and a variable on the host that
   holds the credential.
2. At the start of a session cordon creates one token and hands it to the agent
   in the `CORDON_TOKEN` variable. The agent never receives the credential.
3. The agent calls the service with that token in place of a credential, or with
   no credential at all.
4. cordon adds the real credential just before the request goes out, and only
   for requests to that address. It refuses a request that carries a credential
   the agent brought itself.

Tried with the real GitHub API: with the token, the call succeeded; with a made-up
key, cordon refused it; with nothing, cordon added the credential.

For a tool that reads a key from its own file or its own variable, `cordon proxy`
gives the tool a local address and a token instead:

```
cordon proxy github -- <command>
```

The command gets the local address in the variables named under
`addressVariables` (and in `CORDON_PROXY_URL`), and the token in the variable
named under `tokenVariable` (and in `CORDON_TOKEN`). Each request to that address
is forwarded to the service with the credential added. **Done.** Tried against
the real GitHub API: the call with the token succeeded, and a call with a key of
the tool's own was refused.

**Known limit:** a command started with `cordon proxy` does not run inside the
file and program limits of the sandbox. It has no credential, but it can reach
files like any other program of yours.

**Not yet:** a token that works once only, or for a set time.

The aim remains that the agent never holds a credential of any kind.

**What each connection was used for.** `cordon connections` reads the session's
traffic log and shows, for each connection in the policy, how many requests
were sent, how many cordon refused, over what time, and which paths were used.

| Kind of connection | Today | Planned |
| --- | --- | --- |
| A secret named in the policy | Placeholder inside, real value added by cordon | Unchanged |
| A connection named in `cordon.json` (any service reached over HTTP, a tool server included) | **Done.** cordon holds the credential. The agent gets one token per run and presents it in place of the credential. cordon adds the real value only for requests to that connection's address. A request carrying a credential of the agent's own is refused |
| A token per run | **Done.** One token per session, presented in place of every credential. Not yet: one use only, or a set lifetime |
| A database or other service | Not handled | Same as a tool server |

**A rule that is not enforced yet.** Hosts listed under `network.shadowDeny`
would be refused if they were in `network.deny`. They are not refused. Each
request to one is written down, and `cordon shadow` reports how many the rule
would have refused, and to which paths. This adds no access: a host in
`shadowDeny` still needs to be allowed or approved like any other.

## 9. Planned: approvals for more than hosts

**Not yet.** A request would wait for a person when the agent:

- reaches a host outside the policy, which works today;
- wants to write to a folder outside the policy;
- wants to use a tool the policy marks as needing approval;
- is about to send something out, such as a push or an upload.

An approval applies to the exact action shown. Approving one action does not
carry over to a changed one.

## 10. Planned: skills and add-ons are checked before use

**Not yet.** Skills, plugins and other add-ons that arrive for the agent would
pass through cordon first. cordon would:

1. List what the add-on contains, file by file.
2. Show what it asks to do and which hosts and tools it names.
3. Remove hidden text, such as instructions formatted to be invisible or placed
   where a person would not read them.
4. Flag content that tries to change the agent's instructions, and refuse it.
5. Keep a copy of the checked version, so a later run uses the same one.

## Open questions

1. **Connections.** Should every connection the agent uses be registered in
   `cordon.json`, so that cordon holds each credential and the agent only ever
   sees placeholders? This is the largest piece of work.
2. **One-time tokens.** Should a token work once only, for a set time, or for
   one named purpose?
3. **Approvals.** What else should wait for a person, apart from a new host?
4. **Snapshot.** What should the one-page report of a session contain?
5. **GitHub.** What should a pull request show about how the change was made?
