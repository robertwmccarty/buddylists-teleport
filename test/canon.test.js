'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { rebuildCanonical, sha256Hex, verifyReceipt } = require('../lib/canon');

const issuer = crypto.generateKeyPairSync('ed25519');
const otherIssuer = crypto.generateKeyPairSync('ed25519');
const publicKey = issuer.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const otherKey = otherIssuer.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');

function signedReceipt() {
  const receipt = {
    receipt_type: 'offline-test',
    issued_by: 'https://example.invalid',
    issued_at: '2026-01-01T00:00:00Z',
    agent_name: 'test-agent',
    owner_email_sha256: null,
    note: 'synthetic fixture',
    epoch: 0,
    signed: true,
    public_key_b64: publicKey,
  };
  receipt.canonical = rebuildCanonical(receipt);
  receipt.payload_sha256 = sha256Hex(receipt.canonical);
  receipt.signature = crypto.sign(null, Buffer.from(receipt.canonical), issuer.privateKey).toString('base64');
  return receipt;
}

function verify(receipt) {
  return verifyReceipt(receipt, { expectedPublicKeyB64: publicKey });
}

function uncheckedRejection(receipt, options) {
  const result = verifyReceipt(receipt, options);
  assert.equal(result.hash_ok, true);
  assert.equal(result.verdict, 'BAD_SIGNATURE');
  assert.equal(result.signature_checked, false);
  assert.equal(result.signature_ok, null);
}

test('a valid signature against the expected public key succeeds', () => {
  const result = verify(signedReceipt());
  assert.equal(result.verdict, 'OK');
  assert.equal(result.signature_checked, true);
  assert.equal(result.signature_ok, true);
});

test('the expected public key can verify a receipt without an embedded key', () => {
  const receipt = signedReceipt();
  delete receipt.public_key_b64;
  assert.equal(verify(receipt).verdict, 'OK');
});

test('a signed receipt missing both signature and public key fails closed', () => {
  const receipt = signedReceipt();
  delete receipt.signature;
  delete receipt.public_key_b64;
  uncheckedRejection(receipt);
});

test('a signed receipt missing its signature fails even with the expected key', () => {
  const receipt = signedReceipt();
  delete receipt.signature;
  uncheckedRejection(receipt, { expectedPublicKeyB64: publicKey });
});

test('a signature without any public key cannot pass on its matching payload hash', () => {
  const receipt = signedReceipt();
  delete receipt.public_key_b64;
  uncheckedRejection(receipt);
});

test('an empty signature is also an unchecked rejection', () => {
  uncheckedRejection({ ...signedReceipt(), signature: '' }, { expectedPublicKeyB64: publicKey });
});

test('a bad signature is rejected by Ed25519 verification', () => {
  const receipt = signedReceipt();
  const signature = Buffer.from(receipt.signature, 'base64');
  signature[0] ^= 1;
  receipt.signature = signature.toString('base64');
  const result = verify(receipt);
  assert.equal(result.verdict, 'BAD_SIGNATURE');
  assert.equal(result.signature_checked, true);
  assert.equal(result.signature_ok, false);
});

test('an embedded key cannot replace the expected public key', () => {
  const result = verify({ ...signedReceipt(), public_key_b64: otherKey });
  assert.equal(result.verdict, 'BAD_SIGNATURE');
  assert.equal(result.signature_ok, false);
  assert.match(result.signature_reason, /does not match published key/);
});

test('field tampering keeps its TAMPERED verdict even when a signature is missing', () => {
  const receipt = { ...signedReceipt(), agent_name: 'changed' };
  delete receipt.signature;
  const result = verify(receipt);
  assert.equal(result.verdict, 'TAMPERED');
  assert.equal(result.fields_match, false);
});

test('an unsigned hash commitment remains OK_UNSIGNED', () => {
  const receipt = { ...signedReceipt(), signed: false };
  delete receipt.signature;
  const result = verify(receipt);
  assert.equal(result.verdict, 'OK_UNSIGNED');
  assert.equal(result.signature_checked, false);
  assert.equal(result.signature_ok, null);
});

test('a signature attached to signed:false does not upgrade the commitment', () => {
  const result = verify({ ...signedReceipt(), signed: false });
  assert.equal(result.verdict, 'OK_UNSIGNED');
  assert.equal(result.signature_checked, false);
  assert.equal(result.signature_ok, null);
});

// Exercise the real CLI entry point with a network tripwire, never an endpoint.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const cli = path.resolve(__dirname, '../bin/cli.js');
function cliVerify(receipt, ...args) {
  const child = spawnSync(process.execPath, ['-e', `
    global.fetch = async () => { console.error('UNEXPECTED_NETWORK'); throw new Error('offline test'); };
    process.argv = [process.execPath, ${JSON.stringify(cli)}, 'verify', '--json', ...process.argv.slice(1)];
    require(${JSON.stringify(cli)});
  `, '--', ...args], { input: JSON.stringify(receipt), encoding: 'utf8', timeout: 5000 });
  assert.ifError(child.error);
  assert.doesNotMatch(child.stderr, /UNEXPECTED_NETWORK/);
  return { status: child.status, result: JSON.parse(child.stdout) };
}

test('CLI verifies an embedded-key receipt entirely offline without asserting issuer trust', () => {
  const { status, result } = cliVerify(signedReceipt());
  assert.equal(status, 0);
  assert.equal(result.verdict, 'OK');
  assert.equal(result.trusted_signature_ok, false);
});

test('CLI strict operator-pinned signature succeeds entirely offline', () => {
  const { status, result } = cliVerify(signedReceipt(), '--pubkey', publicKey, '--require-trusted-signature');
  assert.equal(status, 0);
  assert.equal(result.trusted_signature_ok, true);
});

test('CLI strict mode rejects an embedded key without an independent key', () => {
  const { status, result } = cliVerify(signedReceipt(), '--require-trusted-signature');
  assert.equal(status, 1);
  assert.equal(result.trusted_signature_ok, false);
});

test('CLI strict mode rejects an unsigned hash commitment even with an expected key', () => {
  const receipt = { ...signedReceipt(), signed: false };
  delete receipt.signature;
  const { status, result } = cliVerify(receipt, '--pubkey', publicKey, '--require-trusted-signature');
  assert.equal(status, 1);
  assert.equal(result.verdict, 'OK_UNSIGNED');
  assert.equal(result.trusted_signature_ok, false);
});

test('CLI strict mode rejects signing-key mismatch', () => {
  const { status, result } = cliVerify(signedReceipt(), '--pubkey=' + otherKey, '--require-trusted-signature');
  assert.equal(status, 1);
  assert.equal(result.verdict, 'BAD_SIGNATURE');
  assert.equal(result.trusted_signature_ok, false);
});

test('CLI verifies a receipt without an embedded key using the operator-supplied key', () => {
  const receipt = signedReceipt();
  delete receipt.public_key_b64;
  const { status, result } = cliVerify(receipt, '--pubkey', publicKey, '--require-trusted-signature');
  assert.equal(status, 0);
  assert.equal(result.trusted_signature_ok, true);
});

test('CLI retains legacy unsigned commitment verification but never marks signature trust', () => {
  const receipt = { ...signedReceipt(), signed: false };
  delete receipt.signature;
  const { status, result } = cliVerify(receipt);
  assert.equal(status, 0);
  assert.equal(result.verdict, 'OK_UNSIGNED');
  assert.equal(result.trusted_signature_ok, false);
});

test('CLI strict mode rejects tampered canonical fields', () => {
  const { status, result } = cliVerify({ ...signedReceipt(), note: 'changed' },
    '--pubkey', publicKey, '--require-trusted-signature');
  assert.equal(status, 1);
  assert.equal(result.verdict, 'TAMPERED');
  assert.equal(result.trusted_signature_ok, false);
});

test('CLI rejects malformed operator keys without contacting the network', () => {
  const { status, result } = cliVerify(signedReceipt(), '--pubkey', 'not-a-key', '--require-trusted-signature');
  assert.equal(status, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /canonical base64/);
});
