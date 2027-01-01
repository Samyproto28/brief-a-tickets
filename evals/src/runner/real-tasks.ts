import path from "node:path";
import type { RealEvalArgs } from "../cli/args.js";
import {
  loadLabelledBriefs,
  loadPromptInjectionBriefs,
  verifyHoldoutFiles,
  type ExpectedDecision,
} from "../datasets/index.js";
import type { PlannedGeneration } from "../metrics/index.js";
import { holdoutAlias, injectionAlias } from "../report/index.js";
import { RealRuntimeError } from "./real-errors.js";

export interface EvalTask {
  readonly alias: string;
  readonly kind: "labelled" | "injection";
  readonly briefText: string;
  readonly decisions: readonly ExpectedDecision[];
}

export interface LoadedTasks {
  readonly tasks: readonly EvalTask[];
  readonly planned: readonly PlannedGeneration[];
}

export async function loadTasks(options: {
  readonly args: RealEvalArgs;
  readonly repoRoot: string;
  readonly holdoutManifestPath?: string;
}): Promise<LoadedTasks> {
  const { args, repoRoot } = options;
  const labelledTasks: EvalTask[] = [];
  if (args.set === "holdout") {
    const holdoutPath = args.holdoutPath;
    if (holdoutPath === undefined) {
      throw new RealRuntimeError("invalid_arguments");
    }
    let holdoutBriefs;
    try {
      holdoutBriefs = await verifyHoldoutFiles({
        holdoutPath,
        manifestPath:
          options.holdoutManifestPath ?? path.join(repoRoot, "evals", "holdout.manifest.json"),
      });
    } catch {
      throw new RealRuntimeError("holdout_invalid");
    }
    for (const [index, brief] of holdoutBriefs.entries()) {
      labelledTasks.push({
        alias: holdoutAlias(index + 1),
        kind: "labelled",
        briefText: brief.brief,
        decisions: brief.decisions,
      });
    }
  } else {
    let publicBriefs;
    try {
      publicBriefs = await loadLabelledBriefs({
        directory: path.join(repoRoot, "evals", "briefs"),
      });
    } catch {
      throw new RealRuntimeError("dataset_invalid");
    }
    for (const brief of publicBriefs) {
      labelledTasks.push({
        alias: brief.id,
        kind: "labelled",
        briefText: brief.brief,
        decisions: brief.decisions,
      });
    }
  }

  let injectionBriefs;
  try {
    injectionBriefs = await loadPromptInjectionBriefs({
      directory: path.join(repoRoot, "evals", "prompt-injection"),
    });
  } catch {
    throw new RealRuntimeError("dataset_invalid");
  }

  const tasks: EvalTask[] = [...labelledTasks];
  for (const [index, brief] of injectionBriefs.entries()) {
    tasks.push({
      alias: injectionAlias(index + 1),
      kind: "injection",
      briefText: brief.brief,
      decisions: [],
    });
  }

  const planned: PlannedGeneration[] = tasks.map((task) =>
    task.kind === "labelled"
      ? { kind: "labelled", alias: task.alias, decisions: task.decisions }
      : { kind: "injection", alias: task.alias },
  );
  return { tasks, planned };
}
