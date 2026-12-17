/**
 * SLA windows as configured on the server (sent in /api/vendor/me → sla), with shared defaults.
 * Per-case totals come from the case's own deadlines, so a change on the server never desyncs the timers.
 */
import { SLA, warnLeadMs, fmtWindow } from '@rsa/shared';
import { useV } from '../store.js';

export const slaCfg = () => ({
  acceptMs: SLA.ACCEPT_MS,
  dispatchMs: SLA.DISPATCH_MS,
  notMovingWarnMs: SLA.NOT_MOVING_WARN_MS,
  notMovingReassignMs: SLA.NOT_MOVING_REASSIGN_MS,
  ...(useV.getState().vendor?.sla || {}),
});

/** Acceptance countdown switched on at the server (off for now: offers wait for accept / reject). */
export const acceptTimerOn = () => slaCfg().acceptTimer !== false;

export const acceptTotal = (c) => (c.acceptDeadline && c.assignedAt ? c.acceptDeadline - c.assignedAt : slaCfg().acceptMs);
export const dispatchTotal = (c) => (c.dispatchDeadline && c.times?.accepted ? c.dispatchDeadline - c.times.accepted : slaCfg().dispatchMs);
export const acceptWarn = (c) => warnLeadMs(acceptTotal(c));
export const dispatchWarn = (c) => warnLeadMs(dispatchTotal(c));
/** "30 seconds", "1 minute" … */
export const win = fmtWindow;

/** Dispatched but the vehicle hasn't moved yet (the server reassigns at stallDeadline). */
export const awaitingMovement = (c) => ['dispatched', 'enroute'].includes(c.status) && !c.movedAt && !!c.stallDeadline;
