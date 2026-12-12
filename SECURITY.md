# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

1. Go to the **Security** tab of this repository.
2. Click **Report a vulnerability**.
3. Include the version or commit, your operating system, the steps to
   reproduce, and the impact you observed.

## Scope

Reports that matter most to this project:

- any way for an agent to step outside a policy or read a secret it was not given;
- any way to alter, forge or remove a record without detection;
- path traversal, symlink escapes, and network filtering that can be bypassed;
- crashes or hangs caused by a crafted policy file.

## Status

This project is in the design stage and ships no executable code yet. This page
will be updated before the first release.
