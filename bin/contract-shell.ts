/*
  Runs the contract suite INSIDE a native shell: builds the hello page and a debug shell,
  launches it with TOSIJS_NATIVE_CONTRACT=1, and reads the report the page hands back
  (`debug.report`, printed by the shell). Exits non-zero on any failed case, on a missing
  report, or on a timeout, so a shell that never reports can't pass.
*/
import { helloApp } from './hello'
import type { App } from './app'

// The hello app as the shells are given it: `staged` is its web build with the config.
export type Hello = App & { staged: string }

// A shell's build command, run in its directory; exits on failure.
export function build(cmd: string[], cwd: string) {
  const result = Bun.spawnSync(cmd, {
    cwd,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1)
}

export async function runShellContract(shell: {
  name: string
  // builds the debug shell for the hello app (its page is built and staged first)
  build: (hello: Hello) => void | Promise<void>
  // the command that launches it and ends when it exits, its stdout being the app's
  launch: (hello: Hello) => string[]
  env?: (hello: Hello) => Record<string, string>
}) {
  const hello = await helloApp()
  await shell.build(hello)

  const app = Bun.spawn(shell.launch(hello), {
    env: {
      ...process.env,
      TOSIJS_NATIVE_CONTRACT: '1',
      ...shell.env?.(hello),
    },
    stdout: 'pipe',
    stderr: 'inherit',
  })
  const timeout = setTimeout(() => app.kill(), 60_000)
  const out = await new Response(app.stdout).text()
  const code = await app.exited
  clearTimeout(timeout)

  const line = out
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('TOSIJS_NATIVE_CONTRACT_REPORT '))
  if (!line) {
    console.error(`🛑 the ${shell.name} shell exited without a contract report`)
    process.exit(1)
  }
  const report = JSON.parse(line.slice('TOSIJS_NATIVE_CONTRACT_REPORT '.length))
  for (const { name, outcome, error } of report) {
    const mark = outcome === 'passed' ? '✓' : outcome === 'skipped' ? '–' : '✗'
    console.log(`${mark} ${name}${error ? `: ${error}` : ''}`)
  }
  const count = (o: string) => report.filter((r: any) => r.outcome === o).length
  console.log(
    `${shell.name}: ${count('passed')} passed, ${count(
      'skipped'
    )} skipped, ${count('failed')} failed`
  )
  process.exit(code === 0 && count('failed') === 0 ? 0 : 1)
}
