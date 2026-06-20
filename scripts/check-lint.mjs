#!/usr/bin/env node
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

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
  dim: '\x1b[2m'
}

const issues = []
const warnings = []
const infos = []

function addIssue(severity, file, line, message, code = '') {
  const entry = { file: path.relative(projectRoot, file), line, message, code }
  if (severity === 'error') issues.push(entry)
  else if (severity === 'warning') warnings.push(entry)
  else infos.push(entry)
}

function walkDir(dir, ext = ['.js', '.vue', '.mjs']) {
  const results = []
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue
    const full = path.join(dir, e.name)
    if (e.isDirectory()) results.push(...walkDir(full, ext))
    else if (ext.some(x => e.name.endsWith(x))) results.push(full)
  }
  return results
}

function readFile(file) {
  return fs.readFileSync(file, 'utf8').split('\n')
}

function checkSyntaxJS(file) {
  const rawContent = fs.readFileSync(file, 'utf8')
  let content = rawContent

  content = content
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?\s*$/gm, '/* import removed */')
    .replace(/^\s*import\s+\(\s*['"][^'"]+['"]\s*\)[^;]*;?/gm, '/* dynamic import removed */')
    .replace(/^\s*import\s+['"][^'"]+['"];?/gm, '/* side-effect import removed */')
    .replace(/^\s*export\s+(default\s+)?/gm, '')

  try {
    new Function('"use strict";\n' + content)
  } catch (e) {
    const match = e.message.match(/line\s+(\d+)|:(\d+):(\d+)/)
    let line = 1
    if (match) line = parseInt(match[1] || match[2], 10) || 1
    addIssue('error', file, line, `语法错误: ${e.message.split('\n')[0]}`)
  }
}

function checkRulesJS(file, lines) {
  let inComment = false
  let funcDepth = 0
  const funcStarts = []

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const line = raw.trim()
    const lineNum = i + 1

    const mlStart = raw.indexOf('/*')
    const mlEnd = raw.indexOf('*/')
    if (mlStart !== -1 && (mlEnd === -1 || mlEnd < mlStart)) inComment = true
    if (mlEnd !== -1 && (mlStart === -1 || mlStart < mlEnd)) inComment = false
    if (inComment) continue
    const noComment = line.replace(/\/\/.*$/, '').replace(/\/\*[\s\S]*?\*\//g, '')

    if (!noComment) continue

    if (/(\b(temperature|heat|wood|food|hide|tools|dayCount)\b)\s*=\s*(?!Math\.)[1-9]\d{4,}/.test(noComment)) {
      addIssue('warning', file, lineNum, '游戏状态变量可能被赋予了异常大的常量值', line)
    }

    if (/(\b(temperature|heat)\b)\s*([+\-*/])=\s*(10[1-9]|[1-9]\d{2,})/.test(noComment)) {
      addIssue('warning', file, lineNum, '温度/热量的增量可能超过上限 100', line)
    }

    if (/Math\.random\(\)\s*[<>]=\s*(1(\.0+)?|0\.(9\d|99))/.test(noComment)) {
      addIssue('warning', file, lineNum, '概率阈值过高，此条件几乎不会触发', line)
    }

    if (/Math\.random\(\)\s*[<>]=\s*0[^.]/.test(noComment)) {
      addIssue('warning', file, lineNum, '概率阈值为 0，此条件永远不会触发', line)
    }

    if (/setInterval|setTimeout/.test(noComment) && !/clearInterval|clearTimeout/.test(contentSummary(lines, i, 20))) {
      addIssue('info', file, lineNum, '计时器应确保有对应的清理逻辑', line)
    }

    if (noComment.includes('localStorage.') && /getItem|setItem|removeItem/.test(noComment)) {
      if (!/\stry\s*\{|\bcatch\s*\(/.test(contentSummary(lines, Math.max(0, i - 3), 6))) {
        addIssue('warning', file, lineNum, 'localStorage 操作建议用 try-catch 包裹', line)
      }
    }

    if (/JSON\.parse\s*\(/.test(noComment)) {
      if (!/\stry\s*\{|\bcatch\s*\(/.test(contentSummary(lines, Math.max(0, i - 3), 6))) {
        addIssue('error', file, lineNum, 'JSON.parse 必须用 try-catch 包裹', line)
      }
    }

    if (/console\.log\s*\(/.test(noComment)) {
      addIssue('info', file, lineNum, '生产代码建议移除 console.log 或替换为日志系统', line)
    }

    if (/^function\s+\w+|^\s*(const|let|var)\s+\w+\s*=\s*(async\s+)?\(?\s*\)?\s*=>\s*\{/.test(noComment)) {
      funcStarts.push({ name: line, line: lineNum })
      funcDepth++
    }
    if (/^\s*\}\)?\s*;?\s*$/.test(noComment) && funcDepth > 0) {
      funcDepth--
    }
  }

  const braceOpen = (lines.join('\n').match(/\{/g) || []).length
  const braceClose = (lines.join('\n').match(/\}/g) || []).length
  if (Math.abs(braceOpen - braceClose) > 2) {
    addIssue('error', file, 1, `大括号不匹配 (开 ${braceOpen}, 闭 ${braceClose})`)
  }

  const parenOpen = (lines.join('\n').match(/\(/g) || []).length
  const parenClose = (lines.join('\n').match(/\)/g) || []).length
  if (Math.abs(parenOpen - parenClose) > 1) {
    addIssue('error', file, 1, `圆括号不匹配 (开 ${parenOpen}, 闭 ${parenClose})`)
  }

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].length > 200) {
      addIssue('info', file, i + 1, `行过长 (${lines[i].length} 字符，建议 ≤ 200)`)
    }
  }
}

function contentSummary(lines, start, count) {
  return lines.slice(start, start + count).join('\n')
}

function checkRulesVue(file, lines) {
  const content = lines.join('\n')

  const scriptMatch = content.match(/<script[\s\S]*?>([\s\S]*?)<\/script>/)
  if (scriptMatch) {
    const scriptLines = scriptMatch[1].split('\n')
    const scriptOffset = content.substring(0, scriptMatch.index).split('\n').length + 1
    const adjusted = []
    for (let i = 0; i < scriptLines.length; i++) {
      adjusted[i] = scriptLines[i]
    }
    checkRulesJS(file, adjusted)
    for (const list of [issues, warnings, infos]) {
      for (const entry of list) {
        if (entry.file === path.relative(projectRoot, file) && entry.line <= adjusted.length) {
          entry.line = entry.line + scriptOffset - 1
        }
      }
    }
  }

  const tplMatch = content.match(/<template[\s\S]*?>([\s\S]*?)<\/template>/)
  if (tplMatch) {
    const tpl = tplMatch[1]
    if (/v-for=/.test(tpl) && !/:key=/.test(tpl)) {
      const line = content.substring(0, tplMatch.index + tpl.indexOf('v-for')).split('\n').length
      addIssue('error', file, line, 'v-for 缺少 :key 绑定')
    }
  }

  const styleMatch = content.match(/<style[\s\S]*?>([\s\S]*?)<\/style>/)
  if (styleMatch && !/<style[^>]*scoped/.test(content.substring(0, content.indexOf('<style') + 50))) {
    addIssue('warning', file, 1, 'style 建议添加 scoped 属性以避免样式污染')
  }
}

function checkPackageJson() {
  const pkgPath = path.join(projectRoot, 'package.json')
  if (!fs.existsSync(pkgPath)) {
    addIssue('error', pkgPath, 1, 'package.json 不存在')
    return
  }

  const content = fs.readFileSync(pkgPath, 'utf8')
  try {
    const pkg = JSON.parse(content)

    if (!pkg.scripts || !pkg.scripts.build) {
      addIssue('error', pkgPath, 1, '缺少 build 脚本')
    }
    if (!pkg.scripts || !pkg.scripts.dev) {
      addIssue('warning', pkgPath, 1, '缺少 dev 脚本')
    }
    if (!pkg.name) addIssue('warning', pkgPath, 1, 'package.json 缺少 name 字段')
    if (!pkg.version) addIssue('warning', pkgPath, 1, 'package.json 缺少 version 字段')

    if (pkg.dependencies) {
      for (const [name, version] of Object.entries(pkg.dependencies)) {
        if (version === '*' || version === 'latest') {
          addIssue('warning', pkgPath, 1, `依赖 ${name} 版本未锁定 (${version})，可能导致不可重复构建`)
        }
      }
    }
    if (pkg.devDependencies) {
      for (const [name, version] of Object.entries(pkg.devDependencies)) {
        if (version === '*' || version === 'latest') {
          addIssue('warning', pkgPath, 1, `开发依赖 ${name} 版本未锁定`)
        }
      }
    }
  } catch (e) {
    addIssue('error', pkgPath, 1, `package.json 解析失败: ${e.message}`)
  }
}

function checkViteConfig() {
  const vitePath = path.join(projectRoot, 'vite.config.js')
  if (!fs.existsSync(vitePath)) {
    addIssue('warning', vitePath, 1, 'vite.config.js 不存在，使用默认配置')
    return
  }

  const content = fs.readFileSync(vitePath, 'utf8')
  if (!/base\s*:/.test(content)) {
    addIssue('info', vitePath, 1, '未设置 base 路径，部署到子路径时可能出现资源 404')
  }
  if (!/build\s*:/.test(content)) {
    addIssue('info', vitePath, 1, '未设置 build 选项（sourcemap、target 等）')
  }
}

function checkIndexHtml() {
  const htmlPath = path.join(projectRoot, 'index.html')
  if (!fs.existsSync(htmlPath)) {
    addIssue('error', htmlPath, 1, 'index.html 不存在')
    return
  }

  const content = fs.readFileSync(htmlPath, 'utf8')
  if (!/<title>/.test(content)) addIssue('warning', htmlPath, 1, '缺少 <title> 标签')
  if (!/viewport/.test(content)) addIssue('warning', htmlPath, 1, '缺少 viewport meta 标签，移动端适配可能有问题')
  if (!/<html[^>]*lang=/.test(content)) addIssue('info', htmlPath, 1, '建议为 <html> 设置 lang 属性')
}

function checkRequiredFiles() {
  const required = [
    'src/main.js',
    'src/App.vue',
    'src/composables/useGame.js'
  ]
  for (const f of required) {
    if (!fs.existsSync(path.join(projectRoot, f))) {
      addIssue('error', path.join(projectRoot, f), 1, `核心文件缺失: ${f}`)
    }
  }
}

function checkGameConstants() {
  const gamePath = path.join(projectRoot, 'src/composables/useGame.js')
  if (!fs.existsSync(gamePath)) return
  const content = fs.readFileSync(gamePath, 'utf8')

  const constantPatterns = {
    DAY_DURATION: '昼夜循环中白天时长',
    NIGHT_DURATION: '昼夜循环中夜晚时长',
    HEAT_CONSUMPTION_RATE: '夜晚热量消耗速率',
    BLIZZARD_CHANCE: '暴风雪触发概率'
  }

  for (const [name, desc] of Object.entries(constantPatterns)) {
    if (!new RegExp(`\\b${name}\\b`).test(content)) {
      addIssue('warning', gamePath, 1, `未找到常量 ${name} (${desc})，建议提取为可配置常量`)
    }
  }

  const magicNums = content.match(/(?<![.\w])(30000|20000)(?![.\w])/g)
  if (magicNums) {
    addIssue('info', gamePath, 1, `发现硬编码的时间数值: ${[...new Set(magicNums)].join(', ')}，已提取为常量则可忽略`)
  }
}

function printResults() {
  const total = issues.length + warnings.length + infos.length
  console.log('\n' + '='.repeat(80))
  console.log(COLORS.bold + '🔍 代码静态检查结果' + COLORS.reset)
  console.log('='.repeat(80))
  console.log(`  总计发现 ${total} 个问题`)
  console.log('')

  if (issues.length > 0) {
    console.log(COLORS.red + COLORS.bold + '❌ 错误 (' + issues.length + '):' + COLORS.reset)
    console.log(COLORS.dim + '─'.repeat(70) + COLORS.reset)
    issues.forEach(i => {
      console.log(COLORS.red + `  [${i.file}:${i.line}] ` + COLORS.reset + i.message)
      if (i.code) console.log(COLORS.dim + `      → ${i.code.trim().slice(0, 80)}` + COLORS.reset)
    })
    console.log('')
  }

  if (warnings.length > 0) {
    console.log(COLORS.yellow + COLORS.bold + '⚠️  警告 (' + warnings.length + '):' + COLORS.reset)
    console.log(COLORS.dim + '─'.repeat(70) + COLORS.reset)
    warnings.forEach(w => {
      console.log(COLORS.yellow + `  [${w.file}:${w.line}] ` + COLORS.reset + w.message)
      if (w.code) console.log(COLORS.dim + `      → ${w.code.trim().slice(0, 80)}` + COLORS.reset)
    })
    console.log('')
  }

  if (infos.length > 0) {
    console.log(COLORS.cyan + COLORS.bold + 'ℹ️  建议 (' + infos.length + '):' + COLORS.reset)
    console.log(COLORS.dim + '─'.repeat(70) + COLORS.reset)
    infos.forEach(i => {
      console.log(COLORS.cyan + `  [${i.file}:${i.line}] ` + COLORS.reset + i.message)
      if (i.code) console.log(COLORS.dim + `      → ${i.code.trim().slice(0, 80)}` + COLORS.reset)
    })
    console.log('')
  }

  const passed = issues.length === 0
  console.log('─'.repeat(70))
  if (passed) {
    if (warnings.length === 0) {
      console.log(COLORS.green + COLORS.bold + '✅ 静态检查通过！无错误无警告' + COLORS.reset)
    } else {
      console.log(COLORS.green + COLORS.bold + `✅ 静态检查通过（${warnings.length} 个警告，${infos.length} 条建议）` + COLORS.reset)
    }
  } else {
    console.log(COLORS.red + COLORS.bold + `❌ 静态检查未通过：${issues.length} 个错误` + COLORS.reset)
  }
  console.log('')

  return passed
}

function main() {
  console.log('\n' + COLORS.bold + COLORS.blue + '🔍 代码静态检查' + COLORS.reset)
  console.log(COLORS.dim + '语法校验 + 项目规则 + 关键文件检查' + COLORS.reset)

  checkPackageJson()
  checkViteConfig()
  checkIndexHtml()
  checkRequiredFiles()
  checkGameConstants()

  const files = walkDir(path.join(projectRoot, 'src'))
  for (const file of files) {
    const lines = readFile(file)
    if (file.endsWith('.js') || file.endsWith('.mjs')) {
      checkSyntaxJS(file)
      checkRulesJS(file, lines)
    } else if (file.endsWith('.vue')) {
      checkRulesVue(file, lines)
    }
  }

  const allPassed = printResults()

  const outputDir = path.join(projectRoot, 'scripts', 'reports')
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true })
  const reportPath = path.join(outputDir, `lint-report-${Date.now()}.json`)
  fs.writeFileSync(reportPath, JSON.stringify({
    timestamp: Date.now(),
    errors: issues,
    warnings: warnings,
    suggestions: infos,
    passed: allPassed
  }, null, 2))
  console.log(COLORS.cyan + '  ℹ️  详细报告已保存: ' + reportPath + COLORS.reset)

  process.exit(allPassed ? 0 : 1)
}

main()
