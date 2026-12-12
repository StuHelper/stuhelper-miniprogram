import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** Both dist suites must see the manifest before Vitest collects their cases. */
export function setup() {
  if (!existsSync(new URL('../dist/vendor/sdk/runtime.js', import.meta.url))) {
    execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build.mjs', import.meta.url))])
  }
}
