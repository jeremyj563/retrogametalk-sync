import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateRetryAvailability } from '../src/utils/retryActionState.ts';

test('allows retries immediately when idle and login has completed', () => {
  const res = evaluateRetryAvailability({
    activeRun: null,
    hasCompletedLogin: true,
    isDryRun: false,
  });
  assert.equal(res.allowed, true);
  assert.equal(res.willAppendToActiveRun, false);
  assert.equal(res.blockedReason, null);
});

test('allows live retries to append during an active download queue while blocking dry-run retries', () => {
  const activeDownload = { id: 42, triggerType: 'download' as const, dryRun: false };

  const live = evaluateRetryAvailability({
    activeRun: activeDownload,
    hasCompletedLogin: true,
    isDryRun: false,
  });
  assert.equal(live.allowed, true);
  assert.equal(live.willAppendToActiveRun, true);
  assert.equal(live.blockedReason, null);
  assert.equal(live.activeRunLabel, 'Download queue #42');

  const dry = evaluateRetryAvailability({
    activeRun: activeDownload,
    hasCompletedLogin: true,
    isDryRun: true,
  });
  assert.equal(dry.allowed, false);
  assert.equal(dry.willAppendToActiveRun, false);
  assert.match(dry.blockedReason || '', /Download queue #42/);
});

test('allows live retries to append during an active non-dry-run retry run, but blocks during retry dry runs', () => {
  const activeRetry = { id: 19, triggerType: 'retry' as const, dryRun: false };
  const live = evaluateRetryAvailability({
    activeRun: activeRetry,
    hasCompletedLogin: true,
    isDryRun: false,
  });
  assert.equal(live.allowed, true);
  assert.equal(live.willAppendToActiveRun, true);
  assert.equal(live.activeRunLabel, 'Retry run #19');

  const activeDryRetry = { id: 20, triggerType: 'retry' as const, dryRun: true };
  const blocked = evaluateRetryAvailability({
    activeRun: activeDryRetry,
    hasCompletedLogin: true,
    isDryRun: false,
  });
  assert.equal(blocked.allowed, false);
  assert.match(blocked.blockedReason || '', /Retry dry run #20/);
});

test('allows live retries to append during active manual and scheduled sync runs, while blocking dry-run syncs or unverified login', () => {
  const manual = evaluateRetryAvailability({
    activeRun: { id: 121, triggerType: 'manual', dryRun: false },
    hasCompletedLogin: true,
    isDryRun: false,
  });
  assert.equal(manual.allowed, true);
  assert.equal(manual.willAppendToActiveRun, true);
  assert.equal(manual.blockedReason, null);
  assert.equal(manual.activeRunLabel, 'Manual sync #121');

  const scheduled = evaluateRetryAvailability({
    activeRun: { id: 88, triggerType: 'scheduled', dryRun: false },
    hasCompletedLogin: true,
    isDryRun: false,
  });
  assert.equal(scheduled.allowed, true);
  assert.equal(scheduled.willAppendToActiveRun, true);
  assert.equal(scheduled.activeRunLabel, 'Scheduled sync #88');

  const manualDryRun = evaluateRetryAvailability({
    activeRun: { id: 122, triggerType: 'manual', dryRun: true },
    hasCompletedLogin: true,
    isDryRun: false,
  });
  assert.equal(manualDryRun.allowed, false);
  assert.match(manualDryRun.blockedReason || '', /Dry run #122/);

  const unverified = evaluateRetryAvailability({
    activeRun: null,
    hasCompletedLogin: false,
    isDryRun: false,
  });
  assert.equal(unverified.allowed, false);
  assert.match(unverified.blockedReason || '', /System Settings/);
});
