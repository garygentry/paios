// Module-customization hooks for the M8 smoke harness (see register-ts.mjs).
//
// `resolve`: map bare `@paios/<pkg>` specifiers to that package's TypeScript
//   source entry, so a spawned node process links the SAME source the offline
//   suite runs — no dependency on the gitignored `dist/` build.
// `load`: transpile `.ts` modules with the installed `typescript` (Node 24's
//   native strip-only mode rejects the parameter-property syntax the packages
//   use). `@deepseek-ai/*` and `cordis` are real node_modules and resolve
//   normally because the harness lives inside the repo tree.
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const packagesRoot = fileURLToPath(new URL('../../packages/', import.meta.url))

export function resolve(specifier, context, nextResolve) {
  const match = /^@paios\/([^/]+)$/.exec(specifier)
  if (match) {
    const url = pathToFileURL(`${packagesRoot}${match[1]}/src/index.ts`).href
    return { url, shortCircuit: true }
  }
  // NodeNext `*.js` specifiers point at TypeScript `*.ts` sources on disk.
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && specifier.endsWith('.js')) {
    const candidate = new URL(specifier.slice(0, -3) + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(candidate))) return { url: candidate.href, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}

export function load(url, context, nextLoad) {
  if (url.endsWith('.ts')) {
    const source = readFileSync(fileURLToPath(url), 'utf8')
    const transpiled = ts.transpileModule(source, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        verbatimModuleSyntax: false,
      },
    })
    return { format: 'module', source: transpiled.outputText, shortCircuit: true }
  }
  return nextLoad(url, context)
}
