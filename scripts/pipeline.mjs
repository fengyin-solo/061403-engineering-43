#!/usr/bin/env node
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { spawn, spawnSync } from 'child_process'
import http from 'http'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')

const COLORS = {
  reset: '\x1b[0m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  bgRed: '\x1b[41m',
  bgGreen: '\x1b[42m',
  bgYellow: '\x1b[43m',
  bgBlue: '\x1b[44m'
}

function parseArgs(argv) {
  const args = {
    skipLint: false,
    skipRegression: false,
    skipBalance: false,
    skipBuild: false,
    preview: false,
    previewPort: 4173,
    previewTimeout: 15,
    bail: true,
    verbose: false
  }

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i]
    switch (arg) {
      case '--skip-lint': args.skipLint = true; break
      case '--skip-regression': args.skipRegression = true; break
      case '--skip-balance': args.skipBalance = true; break
      case '--skip-build': args.skipBuild = true; break
      case '--no-build': args.skipBuild = true; break
      case '--preview':
      case '--with-preview':
        args.preview = true; break
      case '--preview-port':
        args.previewPort = parseInt(argv[++i], 10) || 4173; break
      case '--no-bail': args.bail = false; break
      case '--verbose': args.verbose = true; break
      case '-h':
      case '--help':
        printHelp(); process.exit(0)
      default:
        if (arg.startsWith('--preview-port=')) {
          args.previewPort = parseInt(arg.split('=')[1], 10) || 4173
        } else {
          console.log(COLORS.yellow + `未知参数: ${arg}` + COLORS.reset)
        }
    }
  }

  return args
}

function printHelp() {
  console.log(`
${COLORS.bold + COLORS.blue}🚀 游戏发布标准化流程 - 使用说明${COLORS.reset}

${COLORS.bold}用法:${COLORS.reset}
  npm run pipeline                # 完整流程：lint→回归→平衡→构建
  npm run pipeline:preview        # 完整流程 + 构建完成后启动预览
  npm run quick-pipeline          # 快速流程：跳过平衡校验，仅 lint→回归→构建
  node scripts/pipeline.mjs [选项]

${COLORS.bold}选项:${COLORS.reset}
  --skip-lint          跳过代码静态检查
  --skip-regression    跳过玩法回归测试
  --skip-balance       跳过游戏平衡校验
  --skip-build         跳过生产构建
  --preview, --with-preview
                       构建完成后启动预览服务器
  --preview-port <端口>
                       预览服务器端口 (默认: 4173)
  --no-bail            某一步失败时不立即中止，继续执行后续步骤
  --verbose            显示子进程的完整输出
  -h, --help           显示此帮助

${COLORS.bold}示例:${COLORS.reset}
  # 跳过平衡校验，快速检查并构建
  npm run pipeline -- --skip-balance

  # 只做平衡校验 + 构建（其他跳过）
  node scripts/pipeline.mjs --skip-lint --skip-regression

  # 完整流程 + 预览，端口 8080
  npm run pipeline:preview -- --preview-port 8080
`)
}

const state = {
  startTime: Date.now(),
  results: [],
  previewProcess: null,
  previewUrl: null
}

function banner(text, color = 'blue', bg = false) {
  const width = 80
  const pad = Math.max(0, Math.floor((width - text.length - 2) / 2))
  const line = '═'.repeat(width)
  const space = ' '.repeat(pad)
  const colorCode = bg ? COLORS['bg' + color.charAt(0).toUpperCase() + color.slice(1)] : COLORS[color]
  console.log('\n' + COLORS.bold + colorCode + line + COLORS.reset)
  console.log(COLORS.bold + colorCode + space + ' ' + text + ' ' + ' '.repeat(width - text.length - pad * 2 - 2) + COLORS.reset)
  console.log(COLORS.bold + colorCode + line + COLORS.reset + '\n')
}

function now() {
  const elapsed = (Date.now() - state.startTime) / 1000
  return `[${elapsed.toFixed(1)}s]`
}

function logStep(msg) {
  console.log(COLORS.dim + now() + COLORS.reset + ' ' + msg)
}

function logSuccess(msg) {
  console.log(COLORS.green + '  ✅ ' + COLORS.reset + msg)
}

function logFail(msg) {
  console.log(COLORS.red + '  ❌ ' + COLORS.reset + msg)
}

function logWarn(msg) {
  console.log(COLORS.yellow + '  ⚠️  ' + COLORS.reset + msg)
}

function logInfo(msg) {
  console.log(COLORS.cyan + '  ℹ️  ' + COLORS.reset + msg)
}

function runScript(scriptPath, stepName, args = {}) {
  return new Promise((resolve) => {
    const fullPath = path.join(projectRoot, scriptPath)
    logStep(COLORS.bold + `执行步骤: ${stepName}` + COLORS.reset + COLORS.dim + ` (${path.basename(scriptPath)})` + COLORS.reset)

    const opts = {
      cwd: projectRoot,
      env: { ...process.env, FORCE_COLOR: '1' },
      stdio: args.verbose ? 'inherit' : ['ignore', 'pipe', 'pipe']
    }

    const child = spawn('node', [fullPath], opts)
    let stdout = ''
    let stderr = ''

    if (!args.verbose) {
      child.stdout.on('data', (d) => {
        stdout += d.toString()
        process.stdout.write(d)
      })
      child.stderr.on('data', (d) => {
        stderr += d.toString()
        process.stderr.write(d)
      })
    }

    child.on('close', (code) => {
      resolve({
        name: stepName,
        script: scriptPath,
        exitCode: code,
        passed: code === 0,
        stdout,
        stderr
      })
    })

    child.on('error', (err) => {
      resolve({
        name: stepName,
        script: scriptPath,
        exitCode: -1,
        passed: false,
        error: err.message,
        stdout,
        stderr
      })
    })
  })
}

function runNpm(scriptName, stepName, args = {}) {
  return new Promise((resolve) => {
    logStep(COLORS.bold + `执行步骤: ${stepName}` + COLORS.reset + COLORS.dim + ` (npm run ${scriptName})` + COLORS.reset)

    const opts = {
      cwd: projectRoot,
      env: { ...process.env, FORCE_COLOR: '1' },
      stdio: args.verbose ? 'inherit' : ['ignore', 'pipe', 'pipe']
    }

    const child = spawn('npm', ['run', scriptName], opts)
    let stdout = ''
    let stderr = ''

    if (!args.verbose) {
      child.stdout.on('data', (d) => {
        stdout += d.toString()
        process.stdout.write(d)
      })
      child.stderr.on('data', (d) => {
        stderr += d.toString()
        process.stderr.write(d)
      })
    }

    child.on('close', (code) => {
      resolve({
        name: stepName,
        script: `npm:${scriptName}`,
        exitCode: code,
        passed: code === 0,
        stdout,
        stderr
      })
    })

    child.on('error', (err) => {
      resolve({
        name: stepName,
        script: `npm:${scriptName}`,
        exitCode: -1,
        passed: false,
        error: err.message,
        stdout,
        stderr
      })
    })
  })
}

async function waitForServer(port, timeoutSec = 15) {
  const startTime = Date.now()
  const url = `http://localhost:${port}`

  while (Date.now() - startTime < timeoutSec * 1000) {
    try {
      await new Promise((resolve, reject) => {
        const req = http.get(url, (res) => {
          if (res.statusCode >= 200 && res.statusCode < 400) resolve()
          else reject(new Error(`HTTP ${res.statusCode}`))
        })
        req.on('error', reject)
        req.setTimeout(1000, () => { req.destroy(); reject(new Error('timeout')) })
      })
      return true
    } catch {
      await new Promise(r => setTimeout(r, 500))
    }
  }
  return false
}

function startPreview(port) {
  return new Promise((resolve) => {
    logStep(COLORS.bold + `启动预览服务器...` + COLORS.reset)

    const child = spawn('npx', ['vite', 'preview', '--port', String(port), '--host'], {
      cwd: projectRoot,
      env: { ...process.env, FORCE_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    })

    state.previewProcess = child
    state.previewUrl = `http://localhost:${port}`

    let output = ''
    let resolved = false

    const onData = (d) => {
      output += d.toString()
      process.stdout.write(d)
      if (!resolved && /Local:\s*http/i.test(output)) {
        resolved = true
        resolve({ started: true, url: state.previewUrl, process: child })
      }
    }

    child.stdout.on('data', onData)
    child.stderr.on('data', onData)

    child.on('close', (code) => {
      if (!resolved) resolve({ started: false, exitCode: code })
    })

    setTimeout(async () => {
      if (!resolved) {
        const ok = await waitForServer(port, 5)
        if (ok && !resolved) {
          resolved = true
          resolve({ started: true, url: state.previewUrl, process: child })
        } else if (!resolved) {
          resolve({ started: false, timeout: true })
        }
      }
    }, 8000)
  })
}

function checkNodeModules() {
  const nmPath = path.join(projectRoot, 'node_modules')
  if (!fs.existsSync(nmPath)) {
    logWarn('node_modules 不存在，尝试安装依赖...')
    const result = spawnSync('npm', ['install'], {
      cwd: projectRoot,
      stdio: 'inherit',
      env: { ...process.env }
    })
    if (result.status !== 0) {
      logFail('依赖安装失败')
      return false
    }
    logSuccess('依赖安装完成')
  }
  return true
}

async function runStep(stepFn, name, opts) {
  const stepStart = Date.now()
  const result = await stepFn()
  const duration = ((Date.now() - stepStart) / 1000).toFixed(1)
  result.duration = duration

  if (result.passed) {
    logSuccess(`${name} 通过 (${duration}s)`)
  } else {
    logFail(`${name} 失败，退出码: ${result.exitCode} (${duration}s)`)
    if (result.error) logInfo(`错误: ${result.error}`)
  }

  state.results.push(result)
  return result.passed
}

function printSummary() {
  const totalSec = ((Date.now() - state.startTime) / 1000).toFixed(1)
  const passed = state.results.filter(r => r.passed).length
  const total = state.results.length
  const failed = total - passed

  banner('📋 流程执行汇总', 'blue')

  console.log(COLORS.bold + `  总耗时: ${totalSec}s` + COLORS.reset)
  console.log(`  步骤: ${COLORS.green}${passed} 通过${COLORS.reset} / ${total} 总计` + (failed > 0 ? ` / ${COLORS.red}${failed} 失败${COLORS.reset}` : ''))
  console.log('')
  console.log(COLORS.dim + '  ' + '─'.repeat(76) + COLORS.reset)
  console.log(COLORS.bold + `  ${'步骤'.padEnd(24)}${'状态'.padEnd(10)}${'耗时'.padEnd(10)}脚本` + COLORS.reset)
  console.log(COLORS.dim + '  ' + '─'.repeat(76) + COLORS.reset)

  for (const r of state.results) {
    const status = r.passed ? COLORS.green + '✅ 通过' + COLORS.reset : COLORS.red + '❌ 失败' + COLORS.reset
    const dur = (r.duration || '0') + 's'
    console.log(`  ${r.name.padEnd(24)}${status.padEnd(30)}${dur.padEnd(10)}${COLORS.dim}${r.script}${COLORS.reset}`)
  }

  console.log(COLORS.dim + '  ' + '─'.repeat(76) + COLORS.reset)
  console.log('')

  if (state.previewUrl && state.previewProcess) {
    console.log(COLORS.cyan + COLORS.bold + `  🌐 预览服务运行中: ${state.previewUrl}` + COLORS.reset)
    console.log(COLORS.dim + `     按 Ctrl+C 停止预览并退出` + COLORS.reset)
    console.log('')
  }

  const allPassed = failed === 0
  if (allPassed) {
    console.log(COLORS.bgGreen + COLORS.white + COLORS.bold +
      '  🎉 发布流程全部通过，可以安全发布！  '.padEnd(80) + COLORS.reset)
  } else {
    console.log(COLORS.bgRed + COLORS.white + COLORS.bold +
      `  ❌ 有 ${failed} 个步骤失败，请修复问题后重试。  `.padEnd(80) + COLORS.reset)
  }
  console.log('')

  return allPassed
}

async function main() {
  const args = parseArgs(process.argv)

  console.log('\n' + COLORS.bold + COLORS.magenta + '╔══════════════════════════════════════════════════════════════════════════════╗' + COLORS.reset)
  console.log(COLORS.bold + COLORS.magenta + '║' + COLORS.reset + COLORS.bold + '               ❄️  雪地生存游戏 - 标准化发布流水线                          ' + COLORS.magenta + '║' + COLORS.reset)
  console.log(COLORS.bold + COLORS.magenta + '╚══════════════════════════════════════════════════════════════════════════════╝' + COLORS.reset)

  if (args.skipLint) logInfo('已跳过: 代码静态检查')
  if (args.skipRegression) logInfo('已跳过: 玩法回归测试')
  if (args.skipBalance) logInfo('已跳过: 游戏平衡校验')
  if (args.skipBuild) logInfo('已跳过: 生产构建')
  if (args.preview) logInfo(`启用预览服务，端口: ${args.previewPort}`)

  if (!checkNodeModules()) {
    logFail('无法继续执行，请手动安装依赖')
    process.exit(1)
  }

  const steps = []

  if (!args.skipLint) {
    steps.push({
      name: '代码静态检查',
      fn: () => runScript('scripts/check-lint.mjs', '代码静态检查', args)
    })
  }

  if (!args.skipRegression) {
    steps.push({
      name: '玩法回归测试',
      fn: () => runScript('scripts/regression-test.mjs', '玩法回归测试', args)
    })
  }

  if (!args.skipBalance) {
    steps.push({
      name: '游戏平衡校验',
      fn: () => runScript('scripts/check-balance.mjs', '游戏平衡校验', args)
    })
  }

  if (!args.skipBuild) {
    steps.push({
      name: '生产构建',
      fn: () => runNpm('build', '生产构建', args)
    })
  }

  if (steps.length === 0) {
    logWarn('所有步骤均被跳过，无事可做')
    process.exit(0)
  }

  let shouldStop = false

  for (let i = 0; i < steps.length; i++) {
    if (shouldStop) {
      logWarn(`已中止后续步骤: ${steps.slice(i).map(s => s.name).join(', ')}`)
      break
    }

    banner(`步骤 ${i + 1}/${steps.length}: ${steps[i].name}`, 'cyan')
    const ok = await runStep(steps[i].fn, steps[i].name, args)

    if (!ok && args.bail) {
      shouldStop = true
      logFail(COLORS.bold + '流程中止（使用 --no-bail 可继续执行）' + COLORS.reset)
    }
  }

  let previewStarted = false
  if (args.preview && !args.skipBuild) {
    const buildOk = state.results.find(r => r.name === '生产构建')
    if (buildOk && buildOk.passed) {
      banner('步骤: 启动预览服务', 'green')
      const preview = await startPreview(args.previewPort)
      if (preview.started) {
        previewStarted = true
        logSuccess(`预览服务就绪: ${preview.url}`)
      } else {
        logFail('预览服务启动失败')
      }
    } else {
      logWarn('构建失败，跳过预览服务启动')
    }
  }

  const allPassed = printSummary()

  process.on('SIGINT', () => {
    console.log('\n')
    logInfo('收到退出信号，正在清理...')
    if (state.previewProcess) {
      state.previewProcess.kill('SIGTERM')
    }
    setTimeout(() => process.exit(0), 500)
  })

  if (previewStarted) {
    logInfo('预览服务运行中，按 Ctrl+C 退出...')
    await new Promise(() => {})
  }

  process.exit(allPassed ? 0 : 1)
}

main().catch(e => {
  console.error(COLORS.red + '流水线执行异常:' + e.message + COLORS.reset)
  console.error(e.stack)
  process.exit(2)
})
