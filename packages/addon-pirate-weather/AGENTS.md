# AGENTS.md — addon-pirate-weather

One `weather-forecast-source` per account (`integration-instances` record). The hub's
`weather-forecast` addon owns the choice, the cache, the interval and the back-off
([`docs/architecture/weather-forecast.md`](../../docs/architecture/weather-forecast.md)); this package
only translates one service.

- The key travels in the `apikey` header and the URL carries the word `header` in its place. Never
  put it in the URL.
- `-999` is the service's "missing": it is `null`, never a number.
- Accumulations are centimetres, intensities millimetres per hour, visibility kilometres under
  `units=si`.

## Skills for this package

<!-- dominevo-skills-pointer:begin — written by `npx tsx scripts/skills/gen-skill-pointers.ts`; edit the generator, not this block -->
Follow the skill; do not reconstruct the procedure (any agent can open the file):

- A new or changed addon or manifest entry; `dominevo deploy` → `dominevo-addon` (`.claude/skills/dominevo-addon/SKILL.md`)
<!-- dominevo-skills-pointer:end -->
