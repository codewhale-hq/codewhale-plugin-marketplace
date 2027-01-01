---
description: Review one GitHub PR revision or get a brief of checks and open threads
usage: /pr [brief] <number | PR URL | owner/repo#number>
---

$ARGUMENTS

Use `github-workflow:pr-review` in read-only mode. Resolve the base repository
and record the head SHA before reading. For `brief`, report draft state, checks,
open threads and missing evidence without reviewing the diff. Otherwise give
the full review. Recheck the revision before reporting.

Do not post a comment or review, approve, request changes, label, merge or close
anything. If the user later asks to post, follow the skill's separate approval
and revision checks first.

If no target was given, ask which pull request to review. If the GitHub tools
are unavailable or the first call fails authentication, give the recovery step
from the skill and stop.
