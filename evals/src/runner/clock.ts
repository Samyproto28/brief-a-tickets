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
