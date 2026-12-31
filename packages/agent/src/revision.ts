import type { RunDefinition } from "./definition";
import { type DesignDeps, createDesigns, revisionInstructions } from "./designs";

/** The run that makes a new version of one design after the seller sent it back with a note. */
export function createRevisionRun(deps: DesignDeps): RunDefinition {
  const designs = createDesigns(deps);
  return {
    instructions: revisionInstructions,
    // Three turns for the new version and its check, and up to three for each of the two auto-fixes;
    // the rest is room for mistakes.
    maxTurns: 14,
    firstMessages: designs.revisionBriefing,
    isDone: designs.isDone,
    tools: designs.tools,
  };
}
