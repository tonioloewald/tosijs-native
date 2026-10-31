/*
  Runs the contract suite INSIDE a native shell: builds the hello page and a debug shell,
  launches it with TOSIJS_NATIVE_CONTRACT=1, and reads the report the page hands back
  (`debug.report`, printed by the shell). Exits non-zero on any failed case, on a missing
  report, or on a timeout, so a shell that never reports can't pass.
*/
import { resolve } from 'node:path'
import { buildHello } from './hello'

export async function runShellContract(shell: {
  name: string
  cwd: string
  build: string[]
  binary: string
  env?: Record<string, string>
}) {
  await buildHello()

  const build = Bun.spawnSync(shell.build, {
    cwd: shell.cwd,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (build.exitCode !== 0) process.exit(build.exitCode ?? 1)

  const app = Bun.spawn([resolve(shell.cwd, shell.binary)], {
    env: { ...process.env, ...shell.env, TOSIJS_NATIVE_CONTRACT: '1' },
    stdout: 'pipe',
    stderr: 'inherit',
  })
  const timeout = setTimeout(() => app.kill(), 60_000)
  const out = await new Response(app.stdout).text()
  const code = await app.exited
  clearTimeout(timeout)

  const line = out
    .split('\n')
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
