'use strict';

const { constants, openSync, lstatSync, fstatSync, readSync, closeSync, realpathSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const policy = require('./policy.cjs');
const { requireThat, makeDomain, sha256, initializeLedger, createGatewayPolicy } = policy;

function readPrivateArtifact(directory, { taskId, revision, artifact }, limit) {
  let descriptor;
  let bytes;
  try {
    const taskDirectory = join(directory, taskId.slice(2));
    requireThat(lstatSync(taskDirectory).isDirectory() && realpathSync(taskDirectory) === taskDirectory, 'INVALID_STAGING_NAMESPACE');
    const file = join(taskDirectory, revision + '-' + artifact.slice(2) + '.bin');
    const named = lstatSync(file);
    requireThat(named.isFile() && named.size <= limit, 'INVALID_STAGED_ARTIFACT');
    descriptor = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(descriptor);
    requireThat(opened.isFile() && opened.size <= limit && opened.dev === named.dev && opened.ino === named.ino &&
      opened.size === named.size, 'INVALID_STAGED_ARTIFACT');
    const bounded = Buffer.alloc(limit + 1);
    let consumed = 0;
    while (consumed < bounded.length) {
      const count = readSync(descriptor, bounded, consumed, bounded.length - consumed, null);
      if (count === 0) break;
      consumed += count;
    }
    requireThat(consumed <= limit && consumed === opened.size, 'INVALID_STAGED_ARTIFACT');
    bytes = bounded.subarray(0, consumed);
  } catch {
    throw new Error('STAGED_ARTIFACT_UNAVAILABLE');
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
  requireThat(sha256(bytes) === artifact, 'STAGED_ARTIFACT_COMMITMENT_MISMATCH');
  return bytes;
}

function createHybridGateway(options) {
  const { databasePath, chainId, verifyingContract, gatewayId, stageDir } = options;
  requireThat(typeof databasePath === 'string' && databasePath.length > 0, 'LEDGER_PATH_REQUIRED');
  const directory = realpathSync(stageDir);
  const domain = makeDomain(chainId, verifyingContract, gatewayId);
  const db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    initializeLedger(db, domain);
    return createGatewayPolicy({ ...options, db, domain, transaction,
      readStaged: (cmd, limit) => readPrivateArtifact(directory, cmd, limit), close: () => db.close() });
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = { ...policy, createHybridGateway };
