import path from "node:path";
import { repoRootPath } from "@brief-a-tickets/api/eval";

function evalsPath(...segments: readonly string[]): string {
  return path.join(repoRootPath(), "evals", ...segments);
}

export function evalsRootPath(): string {
  return evalsPath();
}

export function briefsDirPath(): string {
  return evalsPath("briefs");
}

export function promptInjectionDirPath(): string {
  return evalsPath("prompt-injection");
}

export function fixturesDirPath(): string {
  return evalsPath("fixtures");
}

export function reportsDirPath(): string {
  return evalsPath("reports");
}

export function holdoutManifestPath(): string {
  return evalsPath("holdout.manifest.json");
}
