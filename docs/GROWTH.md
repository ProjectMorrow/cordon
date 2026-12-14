# Bringing people to cordon and facet-ui

**Written 14 December 2026.** This is the plan for getting users, contributors
and stars for our two open-source projects. It sets out what is known to work,
where that comes from, and what we are doing about each point.

## What we are starting from

| | cordon | facet-ui |
| --- | --- | --- |
| Repository | github.com/ProjectMorrow/cordon | github.com/ProjectMorrow/facet-ui |
| On npm | `@projectmorrow/cordon` 0.1.0 | `@projectmorrow/facet-ui`, held for approval |
| Website | projectmorrow.github.io/cordon | projectmorrow.github.io/facet-ui/demo |
| Stars | 1 | 0 |
| Outside contributors | 1 (one merged pull request) | 0 |

## What the sources say

The main source is GitHub's own guide for open-source projects, "Building
welcoming communities" (https://opensource.guide/building-community/). The
points below come from it unless another source is named.

### 1. Make the first five minutes work

People decide quickly. Documentation that is incomplete or confusing was the
most common problem reported in GitHub's survey of open-source users.

- A README that gets someone to a working result fast.
- Clear code examples.
- A short list of what does not work yet.

**Our state:** both READMEs have a quick start. Neither has a picture or a
short recording of the tool in use.

### 2. Offer small, clearly marked tasks

Issues labelled "good first issue" are shown by GitHub in several places and
bring in new contributors. A first contribution that goes well is what turns a
user into a repeat contributor.

**Our state:** cordon has six such issues and one was picked up within a day.
facet-ui has none.

### 3. Answer quickly

A Mozilla study cited in the guide found that contributors whose code was
reviewed within 48 hours were much more likely to come back.

**Our state:** the first outside contribution was answered and merged the same
day.

### 4. Write things down in public

Roadmaps, decisions and the reasons for them belong in the open, where people
can join in early. Large changes should be visible as work in progress rather
than arriving finished.

**Our state:** research notes and a walkthrough are public. The roadmap is a
short list inside the README.

### 5. Give people a place to talk

Without a public channel, questions arrive as private messages and the same
answers are given again and again. GitHub has a Discussions area for this.

**Our state:** Discussions is switched off on both repositories.

### 6. Share credit

A list of contributors, thanks in release notes and public credit keep people
involved. The guide also recommends putting a project under an organisation,
which we have done.

**Our state:** no contributor list or release notes yet.

### 7. Announce where the right people are

Launch posts on Hacker News and elsewhere are how many open-source projects
first get attention. Hacker News favours a plain description, a link to the
code and a technical explanation over marketing language.

**Our state:** nothing has been announced anywhere.

### 8. Be clear about stars

Stars are a side effect of people finding a project useful, not a goal that
can be pursued directly. Buying or faking them breaks the rules of GitHub and
npm, and people notice. What earns stars is the same work that earns users: a
clear README, a fast first success, and being mentioned where developers
already look, such as Hacker News, Reddit, newsletters, and "awesome" lists.

## What we are doing

| # | Step | Where | State |
| --- | --- | --- | --- |
| 1 | Badges at the top of each README: npm version, build status, website | both | Done |
| 2 | Turn on Discussions | both | Done |
| 3 | An organisation profile that introduces ProjectMorrow and lists both projects | GitHub organisation | Done |
| 4 | Release notes on GitHub that thank contributors by name | cordon | Done |
| 5 | Announcement drafts for Hacker News, Reddit and X | `docs/announcements/` | Drafted, not posted |
| 6 | Small tasks open for newcomers | facet-ui | To do |
| 7 | A short recording of cordon in use: a host asks for approval, it is approved, the record is shown | cordon | Done (`docs/demo/`) |
| 8 | Add cordon to "awesome" lists for AI coding agents and agent security | elsewhere | Two pull requests are open, on awesome-llm-security and awesome-ai-security-tools. awesome-claude-code accepts entries only from a person through its web form and only for projects at least 14 days old or with 100 stars |
| 9 | Ask for feedback from people who use coding agents daily | elsewhere | To do |
| 10 | Offer help in existing public discussions about sandboxing agents | elsewhere | To do |

## What success looks like

These are the measures to watch, in order of importance:

1. Installs from npm per week.
2. Issues and pull requests from people who are not the maintainers.
3. How many first-time contributors make a second contribution.
4. Stars.

## What we will not do

- Buy stars or use extra accounts to inflate them.
- Post the same announcement repeatedly in the same place.
- Overstate what the tools do today.
