/*
  Runs the contract suite INSIDE the Tauri shell: builds the hello page and a debug shell,
  launches it with TOSIJS_NATIVE_CONTRACT=1, and reads the report the page hands back
  (`debug.report`, printed by the shell). Exits non-zero on any failed case, on a missing
  report, or on a timeout, so a shell that never reports can't pass.
*/
import { buildHello } from './hello'

await buildHello()

const dir = 'shells/tauri'
const build = Bun.spawnSync(['cargo', 'build'], {
  cwd: dir,
  stdout: 'inherit',
  stderr: 'inherit',
})
if (build.exitCode !== 0) process.exit(build.exitCode ?? 1)

const app = Bun.spawn([`${dir}/target/debug/tosijs-native-shell`], {
  env: { ...process.env, TOSIJS_NATIVE_CONTRACT: '1' },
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
  console.error('🛑 the shell exited without a contract report')
  process.exit(1)
}
const report = JSON.parse(line.slice('TOSIJS_NATIVE_CONTRACT_REPORT '.length))
for (const { name, outcome, error } of report) {
  const mark = outcome === 'passed' ? '✓' : outcome === 'skipped' ? '–' : '✗'
  console.log(`${mark} ${name}${error ? `: ${error}` : ''}`)
}
const count = (o: string) => report.filter((r: any) => r.outcome === o).length
console.log(
  `tauri: ${count('passed')} passed, ${count('skipped')} skipped, ${count(
    'failed'
  )} failed`
)
process.exit(code === 0 && count('failed') === 0 ? 0 : 1)
