# A walk through cordon

These are real runs on a Mac on 13 December 2026, with the real Claude Code as
the agent. Only private paths are shortened.

## 1. Start the agent inside the boundary

```bash
node dist/cli.js run --policy cordon.json -- claude
```

cordon prints where its session lives and what the policy allows:

```
[cordon] Session folder: ~/.cordon/sessions/2026-12-12T22-49-12-993Z-e877b8e2
[cordon] Policy in force:
          You are running inside cordon.
          Files you may write: ./src.
          Files you may never read: ~/.ssh, ~/.gnupg, ~/.netrc.
          Hosts you may reach: api.anthropic.com, api.github.com.
          Any other host pauses until a person approves it.
```

## 2. What is refused

A command inside the boundary tried four things:

| Attempt | Result |
| --- | --- |
| Read the folder holding SSH keys | `Operation not permitted` |
| Write a file in the home folder | `Operation not permitted` |
| Write a file in the project | Worked |
| Reach a host the policy allows | HTTP 200 |
| Reach a host the policy does not list | Paused, then refused after 4 seconds with no answer |

The last attempt looked like this:

```
[cordon] The agent asked to reach example.com.
          Approve it: cordon approve 055ebbf1-49da-4a2c-9aa4-bba93565b05a
          Refuse it: cordon deny 055ebbf1-49da-4a2c-9aa4-bba93565b05a
```

Every refusal is written to the session's `block-log.jsonl`:

```json
{"at":"2026-12-12T22:51:07.018Z","line":"deny network-outbound example.com:80 (host is not on the allow list)"}
```

## 3. A person widens the boundary while the agent runs

The agent tried to reach a host that was not listed. A person approved it from
another terminal while the agent was still waiting. The connection then went
through, and a second request to the same host went straight through:

```
pending id: 9a7563af-aeb0-4894-9457-a31df643acf6
9a7563af-aeb0-4894-9457-a31df643acf6: approved
first=200
second=200
```

## 4. A secret the agent never sees

The policy gave the agent a token for one host, by the name of an environment
variable on the host. Inside the boundary:

```
agent sees: [fake_value_cdac1bbc-fcc5-4408-bb09-c53a08395dc6]
```

The request it sent to the allowed host carried the real token, added by cordon
on the host:

```
"Authorization": "Bearer sk-live-REALSECRET123"
```

The agent's copy was a placeholder the whole time.

## 5. Claude Code inside the boundary

The real Claude Code was started under cordon and asked to answer with one
word. It answered correctly, and cordon then read the person's exact message
from Claude Code's own session file:

```
PINEAPPLE
[cordon] Exit record 66708a48-6935-4e93-86b7-faffffe2433a covers 1 commit(s).
source: Claude Code session file (1 file)
messages: ['Reply with exactly the word PINEAPPLE and nothing else.']
```

One run of Claude Code asked for 22 hosts that were not listed. cordon now
gives known agents a short default list, and `cordon approve --all` decides
every pending request at once.

## 6. A push that carries its record

A git push to GitHub was made from inside the boundary, using the placeholder
token. The push succeeded and cordon recorded the commit that left:

```
 * [new branch]      HEAD -> cordon-push-test
```

```json
{"at":"2026-12-12T23:12:59.804Z","host":"github.com","commits":["22dafb3020d1738b12feaac34c68931feea9d538"],"recordId":"b23bc16663909244"}
```

The full record is in the session folder, and a short note on the commit points
to it. The test branch was deleted afterwards.

## What this does not show

- No attempt has been made to attack the boundary on purpose.
- Other agents have not been tried.
- Nothing here has been run on Windows inside the boundary.
