// Which settings the editor shows have no help yet (shared/src/tool/help/): `node scripts/help-coverage.ts`.
// Counts what a step shows (layout.ts), not what it hides; "Invert mask" and the like count as covered by the
// help every tool with them gets (common/shared.ts).
import { fieldHelp } from "../shared/src/tool/help/help.ts";
import { COMMON_HELP, HELP_INDEX } from "../shared/src/tool/help/index.ts";
import { arrangementOf } from "../shared/src/tool/layout.ts";
import { fieldTools } from "../shared/src/tool/registry.ts";

let total = 0;
const missing: string[] = [];
for (const tool of fieldTools()) {
  const arrangement = arrangementOf(tool);
  const shown = [
    ...arrangement.essentials,
    ...arrangement.groups.flatMap((group) => group.fields),
    ...(arrangement.mask ? [arrangement.mask] : []),
  ];
  for (const { id } of shown) {
    total += 1;
    if (!fieldHelp(HELP_INDEX, COMMON_HELP, tool, id)) missing.push(`${tool.kind === "siril" ? tool.command : tool.id}.${id}`);
  }
}
console.log(`${total - missing.length} of ${total} settings shown in steps have help.`);
if (missing.length > 0) console.log(`Without:\n  ${missing.join("\n  ")}`);
