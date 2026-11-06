import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// 使用洛杉矶当地偏移记录真实提交时刻，由时区数据库处理夏令时。
export function losAngelesCommitDate(instant = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    timeZoneName: 'longOffset',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant).map(({ type, value }) => [type, value]))
  const offset = parts.timeZoneName.replace(/^GMT/, '')
  if (!/^[+-]\d{2}:\d{2}$/.test(offset)) throw new Error('无法读取洛杉矶时区偏移。')
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`
}

function main(args) {
  // 时间选项放在文件列表之前，避免路径参数被误解为提交选项。
  const separator = args.indexOf('--')
  const options = separator === -1 ? args : args.slice(0, separator)
  if (options.some(arg => arg === '--date' || arg.startsWith('--date='))) {
    console.error('commit-la 自动设置洛杉矶当前时间，请勿另外传入 --date。')
    return 2
  }
  const timestamp = losAngelesCommitDate()
  const dateOption = `--date=${timestamp}`
  const commitArgs = separator === -1
    ? [...args, dateOption]
    : [...options, dateOption, ...args.slice(separator)]
  const result = spawnSync('git', ['commit', ...commitArgs], {
    stdio: 'inherit',
    // 只影响本次 Git 子进程，不修改系统时区或调用者的环境。
    env: { ...process.env, GIT_AUTHOR_DATE: timestamp, GIT_COMMITTER_DATE: timestamp },
  })
  if (result.error) console.error(`无法启动 Git：${result.error.message}`)
  return result.status ?? 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
