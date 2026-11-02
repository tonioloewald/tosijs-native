/*
  Runs the contract suite INSIDE a native shell: builds the hello page and a debug shell,
  launches it with TOSIJS_NATIVE_CONTRACT=1, and reads the report the page hands back
  (`debug.report`, printed by the shell). Exits non-zero on any failed case, on a missing
  report, or on a timeout, so a shell that never reports can't pass.
*/
import { buildHello } from './hello'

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
  // builds the debug shell (the hello page is built first)
  build: () => void | Promise<void>
  // the command that launches it and ends when it exits, its stdout being the app's
  launch: string[]
  env?: Record<string, string>
}) {
  await buildHello()
  await shell.build()

  const app = Bun.spawn(shell.launch, {
    env: { ...process.env, TOSIJS_NATIVE_CONTRACT: '1', ...shell.env },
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
