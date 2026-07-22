import {
  RUNTIME_BUILTIN_THEME_IDS,
  type RuntimeBuiltinThemeId,
} from "./themes/ids.js";

export function completeDirectedSwitchSequence(
  themeIds: readonly RuntimeBuiltinThemeId[],
): readonly (readonly [RuntimeBuiltinThemeId, RuntimeBuiltinThemeId])[] {
  if (themeIds.length < 2 || new Set(themeIds).size !== themeIds.length) {
    throw new Error("Acceptance requires at least two distinct built-in themes");
  }
  const remaining = new Map(themeIds.map((source) => [
    source,
    themeIds.filter((target) => target !== source),
  ]));
  const stack: RuntimeBuiltinThemeId[] = [themeIds[0]!];
  const circuit: RuntimeBuiltinThemeId[] = [];
  while (stack.length > 0) {
    const source = stack.at(-1)!;
    const targets = remaining.get(source)!;
    const target = targets.shift();
    if (target) stack.push(target);
    else circuit.push(stack.pop()!);
  }
  circuit.reverse();
  return circuit.slice(1).map((target, index) => [circuit[index]!, target] as const);
}

export const ACCEPTANCE_SWITCH_EDGES = completeDirectedSwitchSequence(
  RUNTIME_BUILTIN_THEME_IDS,
);
