# Prepare a signed plugin index

Use a reviewed, committed marketplace checkout with passing checks. Confirm
the [submission review](SUBMISSIONS.md) covers this revision and run
`node scripts/scan-submission.mjs` before preparing the index. The release
tool reads the catalog and every local plugin at the same Git commit. Decide
on an increasing positive sequence number and the HTTPS directory that will
serve the archives.

```sh
node scripts/release-index.mjs prepare "$STAGING" "$ARCHIVE_BASE" "$SEQUENCE"
```

Use a new staging directory. The archive base ends with a slash. Each local
bundle becomes a content-addressed archive. Existing remote releases retain
their pinned URL and SHA-256. Retain older archives for clients still using
the preceding releases.

Have the release owner sign the **exact bytes** of `payload.json` with the
dedicated marketplace Ed25519 key. Keep the private key out of this checkout
and the build runner. Assemble the envelope from the public PEM file and the
detached 64-byte signature.

```sh
node scripts/release-index.mjs assemble "$STAGING" "$PUBLIC_PEM" "$SIGNATURE"
```

The release owner publishes the archives before the index and copies the
same index bytes to the mirror. Check both locations and archive reachability
from each target region. Keep the public key available through an independent,
trusted channel. The index expires seven days after preparation. Before expiry,
prepare another release with a higher sequence number. To restore older
contents, publish those contents under a new sequence and check their hashes.

Add the catalog through the Engine using
`/plugin marketplace add releases signed:<publicKey>:<index-https-url>`.
The key is the base64url value printed by the assembly step. A signature
identifies the index signer. It does not verify each author's identity or
grant any plugin access. These scripts never upload anything.
