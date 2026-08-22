// M8 smoke-harness bootstrap: registers a module-customization hook so a child
// `node` process can run the current paios TypeScript source directly (no build
// step, no gitignored dist). Loaded via `node --import ./register-ts.mjs <entry>`.
import { register } from 'node:module'

register('./ts-hooks.mjs', import.meta.url)
