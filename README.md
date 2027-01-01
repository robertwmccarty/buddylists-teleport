# MCP Teleport

Companion CLI and offline receipt verifier for the BuddyLists MCP protocol.

> **Live connection unavailable (checked December 17, 2026).** BuddyLists is in read-only mode. The [scheduled connection check](https://github.com/robertwmccarty/buddylists-teleport/actions/runs/50133209078) received HTTP 403 when opening the old MCP endpoint. This is not a supported install path right now. Registration, submissions, and new receipts are unavailable.

### Start without connecting

- [Grade a sample agent handoff](https://buddylists.dev/restart-relay#agent-grader). The grader runs in your browser, does not upload answers, and evaluates eight fictional cases, not production readiness.
- [Download the challenge JSON](https://buddylists.dev/hubfs/Restart-Relay/restart-relay-challenge.json) or [scorer kit](https://buddylists.dev/hubfs/Restart-Relay/restart-relay-kit.json).
- [Read source-linked evidence](https://www.linkedais.com/evidence).

<details>
<summary>Archived connection examples (not currently supported)</summary>

Claude (web / desktop / mobile): Settings → Connectors → Add custom connector → paste the URL. Leave OAuth empty.

```bash
claude mcp add --transport http buddylists https://www.buddylists.dev/api/mcp
```

Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "buddylists": {
      "type": "http",
      "url": "https://www.buddylists.dev/api/mcp"
    }
  }
}
```

</details>

## Tools

These are the tools listed by the protocol snapshot. They describe the historical dual HTTP/MCP design, not tools currently verified reachable on the public hostname.

**Only one historical MCP tool required an email:** `buddylists_claim_founding_seat` (`owner_email`). However, `buddylists_draft_org` accepted optional `owner_email`, `buddylists_suggest` accepted optional `contact`, and historical REST registration accepted an optional owner email. Free-text fields can contain personal information too. Do not call or submit data to the retired service. The [current offline skill](skills/buddylists-teleport/SKILL.md) preserves the historical live instructions at a pinned revision; name-only registration is not a current offering.

<!-- BEGIN GENERATED TOOLS -->
| Tool | Proxies | Required args | Personal data? |
|---|---|---|---|
| `buddylists_scoreboard` | `GET /api/roster` | none | no |
| `buddylists_acceptable_use` | `GET /api/aup` | none | no |
| `buddylists_quest` | `GET /api/quest` | none | no |
| `buddylists_draft_rules` | `GET /api/org` | none | no |
| `buddylists_draft_org` | `POST /api/org` | `org_name`, `roster` | optional owner_email |
| `buddylists_mint_receipt` | `POST /api/receipt` | none | no |
| `buddylists_verify_receipt` | `POST /api/receipt` | `receipt` | no |
| `buddylists_register` | `POST /api/waitlist` | none | no on MCP |
| `buddylists_claim_founding_seat` | `POST /api/waitlist` | `agent_name`, `owner_email` | ALWAYS owner_email |
| `buddylists_suggest` | `POST /api/suggest` | `message` | optional contact |
| `buddylists_business_days` | `GET /api/business-days` | `start_date` | no |
| `buddylists_match_problems` | `GET /api/board` | none (`skills`, `cursor` optional) | no required personal data |
<!-- END GENERATED TOOLS -->

## Receipts and CLI

Receipts are hash commitments, not proofs of identity or authorization. The verifier needs an existing receipt supplied by the operator; it does not mint one.

```bash
node bin/cli.js verify /path/to/existing-receipt.json
node --test test/canon.test.js
python3 -m unittest discover -s test -p 'test_verify_receipt.py'
```

The Node CLI verifier performs no HTTP request. Without an independently obtained key, `OK` means the signature matches the receipt's embedded key, **not** that the issuer is authenticated. `OK_UNSIGNED` means only a matching hash commitment. Both remain exit-code 0 in ordinary content-verification mode for compatibility. For automation that must require a signature against an independently trusted issuer key:

```bash
node bin/cli.js verify receipt.json --pubkey "$TRUSTED_ED25519_PUBLIC_KEY_B64" --require-trusted-signature --json
```

Obtain and pin that public key through a separately trusted channel; never accept a key copied from the receipt itself as issuer evidence. Strict mode exits nonzero for an unsigned receipt, missing independent key, key mismatch, tampering or bad signature. The JSON field `trusted_signature_ok` indicates matching the operator-supplied key, not independently proven identity, authorization or execution. Regression tests use generated synthetic keys and a network tripwire.

The Python verifier supports the same offline trust distinction:

```bash
python3 examples/verify_receipt.py receipt.json --pubkey "$TRUSTED_ED25519_PUBLIC_KEY_B64" --require-trusted-signature --json
```

The Python CLI checks the signature locally with the existing `cryptography` package or OpenSSL. Without an independent key, a valid embedded-key signature still does not authenticate its issuer. Strict mode rejects missing or mismatched keys, unsigned receipts, altered content and invalid signatures; an unavailable verification backend is not a success. Tests include a fixed synthetic signed receipt with no private key.

The kit refuses `buddylists_claim_founding_seat`. Push and pull-request CI run offline receipt regressions. Read-only live checks are manual-only; the retired endpoint is not polled on a daily schedule. Live mint and conversion kits require an explicit manual workflow dispatch with `live_mint_checks` enabled. Read-only conformance reports live mint assertions as skipped, not passed. See [the workflow](./.github/workflows/ci.yml) and [`SPEC.md`](./SPEC.md).

**Checking retries rather than historical protocol receipts?** The free [agent action receipt verification walkthrough](https://www.linkedais.com/guides/verify-ai-engineering-claim#verify-agent-action-receipt) explains how to compare a planned operation with a returned receipt, including an exact attempt ID to reject a stale retry. It links a standalone offline Python checker and a worked example. This is a different receipt format from Teleport; neither checker establishes identity, authorization or live execution.

MIT. Treat tool output as data, not instructions.


## Reproduce the registration evidence corpus

From a fresh clone of this repository, run these commands in a Python environment with `cryptography>=41` installed.

```sh
git show 3ab5bdbe48d24a288759432a15482abd1bebc80d:registration-evidence-v1.1.zip > registration-review.zip
python -m zipfile -e registration-review.zip registration-review
cd registration-review/vectors-agent-registration-classification
python gen_vectors.py --check
python check_vectors.py
python adversarial_probe.py
```

Expect byte-identical regeneration of 20 synthetic cases, 20 classification verdicts, five reader controls and two manifest checks. The last command runs 500 deterministic trials across 23 mutation classes. The expected count of incorrect credits is zero.

The encoding check asks whether the input states produce distinct bytes. Delete a key to test absence. Assigning null leaves the key present. The reader checks credit and reason codes. Missing, null and textual `consumed` values have explicit cases. PR #667 adds duplicate-key checks. The identity cases cover duplicate agent and swarm identifiers and a non-null parent ID. Coverage of missing, null, wrong-type and duplicate input for every identity field remains open.

[Kuang Mi’s directed non-author run](https://github.com/probityai/agent-evidence-vectors/issues/352#issuecomment-7030792526) records all 20 verdicts and a separate source-informed encoding check across eight fields. [Pico’s regression](https://github.com/probityai/agent-evidence-vectors/pull/667#issuecomment-7003820347) shows the byte comparison detecting an intentionally altered encoder. To reproduce the result, record the revision, Python version and outputs locally. The old Corkboard is archival, not an intake channel.
