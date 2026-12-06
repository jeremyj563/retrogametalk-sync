import assert from 'node:assert/strict';
import test from 'node:test';
import {
  shouldCatalogIndexerYieldToActiveRun,
  shouldStartAutoCatalogIndexOnConsoleChange,
} from '../src/shared/catalogIndexerPlan.ts';

test('background catalog indexer runs concurrently during idle, download queues, retry queues, and sync file downloads', () => {
  assert.equal(
    shouldCatalogIndexerYieldToActiveRun({
      activeRun: null,
      activeRunDiscoveryInProgress: false,
    }),
    false,
  );

  // Download Queue running in parallel — indexer must NOT block
  assert.equal(
    shouldCatalogIndexerYieldToActiveRun({
      activeRun: { triggerType: 'download', mode: 'full' },
      activeRunDiscoveryInProgress: false,
    }),
    false,
  );
  // Even if discovery flag were erroneously true on a download/retry queue, never yield
  assert.equal(
    shouldCatalogIndexerYieldToActiveRun({
      activeRun: { triggerType: 'download', mode: 'full' },
      activeRunDiscoveryInProgress: true,
    }),
    false,
  );
  assert.equal(
    shouldCatalogIndexerYieldToActiveRun({
      activeRun: { triggerType: 'retry', mode: 'full' },
      activeRunDiscoveryInProgress: false,
    }),
    false,
  );

  // Full Sync Phase 2 (actively downloading files, not running WP REST discovery)
  assert.equal(
    shouldCatalogIndexerYieldToActiveRun({
      activeRun: { triggerType: 'manual', mode: 'full' },
      activeRunDiscoveryInProgress: false,
    }),
    false,
  );
  assert.equal(
    shouldCatalogIndexerYieldToActiveRun({
      activeRun: { triggerType: 'scheduled', mode: 'incremental' },
      activeRunDiscoveryInProgress: false,
    }),
    false,
  );
});

test('background catalog indexer yields only while a Full or Incremental Sync is actively running catalog discovery', () => {
  assert.equal(
    shouldCatalogIndexerYieldToActiveRun({
      activeRun: { triggerType: 'manual', mode: 'full' },
      activeRunDiscoveryInProgress: true,
    }),
    true,
  );
  assert.equal(
    shouldCatalogIndexerYieldToActiveRun({
      activeRun: { triggerType: 'scheduled', mode: 'incremental' },
      activeRunDiscoveryInProgress: true,
    }),
    true,
  );
  assert.equal(
    shouldCatalogIndexerYieldToActiveRun({
      activeRun: { triggerType: 'manual', mode: 'dry_run' },
      activeRunDiscoveryInProgress: true,
    }),
    true,
  );
});

test('adding new consoles in Sync Rules auto-starts background indexing during downloads and idle, yielding only during active sync discovery', () => {
  assert.equal(
    shouldStartAutoCatalogIndexOnConsoleChange({
      activeRun: null,
      activeRunDiscoveryInProgress: false,
    }),
    true,
  );
  assert.equal(
    shouldStartAutoCatalogIndexOnConsoleChange({
      activeRun: { triggerType: 'download', mode: 'full' },
      activeRunDiscoveryInProgress: false,
    }),
    true,
  );
  assert.equal(
    shouldStartAutoCatalogIndexOnConsoleChange({
      activeRun: { triggerType: 'retry', mode: 'full' },
      activeRunDiscoveryInProgress: false,
    }),
    true,
  );
  assert.equal(
    shouldStartAutoCatalogIndexOnConsoleChange({
      activeRun: { triggerType: 'manual', mode: 'full' },
      activeRunDiscoveryInProgress: false,
    }),
    true,
  );
  assert.equal(
    shouldStartAutoCatalogIndexOnConsoleChange({
      activeRun: { triggerType: 'manual', mode: 'full' },
      activeRunDiscoveryInProgress: true,
    }),
    false,
  );
});
