# Remote LumaFlow source synchronization — 2026-10-17

This snapshot exports the code actually present in `D:\LumaFlow` on
`PC-20240909DGOQ`, including the recent Chat, Image, Work, model gateway, and
Windows virtual computer changes. It is based on repository commit `3e28c25`.
The remote checkout still recorded the older base commit `670c429`; its
uncommitted files were collected directly rather than inferred from that commit.

## Source verification

- Verified 3,659 source, asset, configuration-example, license, and existing
  knowledge snapshot files against SHA-256 hashes from the remote machine.
- Included changed tracked backend files under `vendor/lumaflow-core`.
- Confirmed nine intentional remote deletions were already absent in the base
  used for this snapshot.
- Preserved the existing backend configuration template from the repository.
- Kept credentials, private environment files, chat/workspace data, model weights,
  virtual computer disks, runtime directories, logs, and build output outside Git.
- Scanned the staged source for private keys and common provider/GitHub token
  formats; no matches were found. This scan is not a comprehensive security audit.

## Validation of the exported snapshot

- TypeScript: `tsc --noEmit --incremental false` passed.
- Production build: `next build --webpack` passed. The existing Auth0 DPoP
  dynamic-dependency warnings remain visible in the build output.
- Full Vitest run: **582 passed, 23 failed**, across **95 passing and 9 failing
  test files**. Failing cases include UI expectations about Chat assistant/browser
  panels, Image mode behavior, collaboration selection, tool schema mocks, and
  five-second test timeouts. These failures are retained for follow-up; this
  synchronization does not certify a fully passing test suite.

## Remote restart verification

- Restarted the existing production website; `/api/v1/health` returned HTTP 200.
- Loaded the installed Bonsai 27B through the model selector and submitted a real
  Chat request: `17 × 23` returned `391` in approximately **4.92 seconds**.
- Preserved the user's existing composer draft and observed no browser page errors
  during that Bonsai check.
- Left the virtual computer stopped so it consumes resources only when requested.
- The previous temporary cloud Muse endpoint was unavailable at this check.
  Local Muse responded but failed the arithmetic check (`371`), so it is not
  reported as an accuracy pass. No model weights were merged by this export.

Pushing this snapshot to GitHub is separate from deploying a hosted website or
restoring the temporary Kaggle/Cloudflare cloud endpoint.
