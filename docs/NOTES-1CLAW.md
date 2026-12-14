# What 1Claw does, and what cordon can take from it

**Written 15 December 2026.** Source: the README and file list of
https://github.com/1clawAI/1claw-cli (version 0.59.9, MIT licence, TypeScript,
7 stars at the time of reading). I read the documentation, not the code, and
nothing here was tried.

## Purpose

1Claw is a **secrets vault for AI agents**. Its aim is that an agent never
holds a real credential. It also handles signing and sending payments, which is
a separate product.

## How it works

| Piece | What it does |
| --- | --- |
| Vault | Stores secrets in the cloud (at `api.1claw.co`), or locally when used offline |
| Agent | Has its own key, a lifetime for that key, a list of vaults it may use, and policies on what it may read or write |
| Policy | Per agent: which secret paths it may use, and with what permissions. Can be enforced with Cedar or OPA, first in "shadow" mode (reports what it would refuse), then in "enforce" |
| Bindings | A named connection to a service (for example "github-api"), with the address, how to authenticate, the credential stored in the vault, and limits on which hosts and paths it may be used for |
| Secret proxy | The agent calls the service through 1Claw. 1Claw adds the real credential and sends the request. The agent only knows **which** binding to use and **where** to send |
| Local proxy | Runs a command or tool with no key on the machine. Each request becomes an execute call to the vault, which adds the binding's credential. A refusal is answered with 403; if the vault cannot be reached, with 502 |
| Per-run token | The local proxy prints a token for that run. The tool must present it in place of its real key; any other key is refused |
| Approvals | Sensitive actions return "awaiting approval" with an id. A person approves in the dashboard or with `approval decide`. Widening an agent's limits can itself need approval |
| Audit | A log of actions per vault, filterable by action, and a list of executions per binding |
| Delegation | An agent may delegate to another agent, with a list of tools, a daily limit, a depth, an expiry, and a mode for whose credentials are used |
| Keeping `.env` away from agents | Writes each agent's own deny rules for `.env`, encrypts the file so a rule that is bypassed still yields ciphertext, and moves the values into the vault |
| Containers | An agent can run in a container that never receives the agent key; the host adds it |

## Why it is built this way

- **The model decides what to call, not what the credential is.** The trust
  boundary is stated as: the model knows which secret to use and where to send
  it, and nothing more.
- **Credentials are resolved at use time, not handed out.** A binding can point
  at a secret that is rotated separately, and the next call uses the new value.
- **Limits are widened only with a person.** Shadow mode lets a new rule run
  without blocking anyone first, and a report shows what it would have refused.
- **Fail closed.** A refused call is answered with an error, not passed on.

## What cordon already does the same way

- A secret named in the policy stays on the host. The agent holds a
  placeholder, and cordon adds the real value only for the named hosts.
- Every request passes through cordon, and every one is written down.
- A host outside the policy waits for a person.

## What cordon should take from it

1. **Bindings in the policy.** A named connection with an address, an
   authentication method, a credential held by cordon, and limits on hosts and
   paths. This is the `connections` piece already planned.
2. **Local proxy mode.** Run a command with no key at all, and have every request
   answered by cordon. cordon already routes all traffic through itself, so
   this is a small step from what it has.
3. **A token per run.** The tool is given a token that only works for that run,
   and anything else it presents is refused.
4. **Approvals that apply to one action,** and approvals needed to widen limits.
5. **Shadow mode for a rule.** Report what a new rule would have refused, before
   enforcing it.
6. **An audit list per connection**, and a list of executions.
7. **Delegate with limits:** tools, daily count, depth, expiry.
8. **The `.env` approach for coding agents:** the agent's own deny rules plus
   encryption, so that a bypassed rule still yields ciphertext.

## Where cordon differs

| | 1Claw | cordon |
| --- | --- | --- |
| Main job | Keep credentials away from agents | Limit what an agent can reach and record what happened |
| Where it runs | A cloud service by default; a local mode exists | Always on the user's machine |
| The boundary around files and programs | Not its focus; a container option exists | Central, applied by the operating system |
| Target user | Teams that run many agents, with paid tiers for some features | A developer on their own machine |

## What to watch

- Its cloud-first design means the vault holds every credential in one place.
  cordon's position is the opposite, and that is a difference worth keeping.
- Its file and program limits are a container option, not the core. cordon
  should not try to add payments or signing.
