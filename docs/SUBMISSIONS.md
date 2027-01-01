# Review a marketplace submission

Open a pull request with the plugin ID, publisher, version, release notes,
license, user demand, vendor ties, first task, capabilities, data destinations,
tests run and any untested platforms. Include the exact source revision for a
remote archive. Leave credentials and customer data out of the submission.

## What the pull request checks

The submission job runs the base revision's scanner on the Git objects of
the proposed merge. It reports the two commit IDs, the numeric account ID
of the pull request author, changes to the publisher register, removed IDs
and the review tier for each changed package. Its digest covers the catalog
row and tracked package entries. An archive SHA-256 is a separate value.

- Local packages need a matching name, version and author in `plugin.json`,
  a README and license. Keep the installable package under 5 MiB.
- Use canonical HTTPS URLs and lowercase SHA-256 pins for remote releases.
  The scanner reads metadata only. Review the archive and its provenance
  separately before approving it.
- The scan rejects links, submodules, private paths, opaque binaries, LFS
  pointers, installation scripts and common credential patterns in package
  files. PNG checks cover signatures only. Manual review still needs to
  examine code, dependency changes, hooks, network use and permissions.
- The job installs no dependencies and runs no submitted scripts. The
  existing runtime matrix runs on pushes to main or manual runs on main.
  A passing scan leaves runtime and platform qualification open.

To reproduce a check, use fresh, separate checkouts of the trusted base and
the proposed merge. Take the exact revisions and author ID from the pull
request event. Local arguments alone cannot establish publisher identity.

```sh
node review/scripts/scan-submission.mjs candidate "$BASE_SHA" "$CANDIDATE_SHA" "$SUBMITTER_ID"
```

For a single committed checkout run `node scripts/scan-submission.mjs`.
It inventories HEAD and awards no tier. Uncommitted changes are outside
both checks.

## Publisher review

The register in `publishers.json` starts empty. **Community** is the default.
**Verified** means that the pull request opener's GitHub account ID, publisher
name and exact plugin ID all match an unexpired review in the trusted base.
Check the actual diff and contributors even when the opener matches.

For a new publisher, first establish control of both the account and the
project through an independent maintainer review. Record public evidence
in a marketplace pull request without posting private documents. In a
separate register-only change, add an object to the `publishers` array.

| Field | Required evidence |
| --- | --- |
| `githubAccountId` | Immutable numeric account ID as a decimal string |
| `name` | Exact reviewed author name shown in the catalog |
| `plugins` | Explicit plugin IDs, each assigned to one account |
| `review` | Full HTTPS URL of the evidence pull request in this repository |
| `expiresAt` | Agreed expiry as Unix seconds |

Remove or renew entries in a register-only pull request. An expired or
unmatched entry yields community status. Review links are checked for
format offline. The reviewer must confirm their contents and approval.

Hunter reviews outside submissions individually before integration.
Inspect any workflow changes before trusting a CI result. Require owner
review on protected branches. On first adoption the base lacks the scanner,
so the owner must review the bootstrap change directly. Never substitute
the proposed script for a missing trusted base. No tier permits merging,
running code or granting permissions. The [release index](RELEASE_INDEX.md)
continues to identify its signer independently and carries no new badges.
