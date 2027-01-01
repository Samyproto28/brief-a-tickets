import { performance } from "node:perf_hooks";

export interface Clock {
  now(): Date;
  monotonicMs(): number;
}

export function createSystemClock(): Clock {
  return {
    now(): Date {
      return new Date();
    },
    monotonicMs(): number {
      return performance.now();
    },
  };
}

const CHECK_CLOCK_FIXED_ISO = "2026-12-31T00:00:00.000Z";
const CHECK_CLOCK_MONOTONIC_STEP_MS = 100;

export function createCheckClock(): Clock {
  let tick = 0;
  const fixedNow = new Date(CHECK_CLOCK_FIXED_ISO);
  return {
    now(): Date {
      return new Date(fixedNow.getTime());
    },
    monotonicMs(): number {
      tick += CHECK_CLOCK_MONOTONIC_STEP_MS;
      return tick;
    },
  };
}
