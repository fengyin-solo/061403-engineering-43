#!/usr/bin/env node
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')

const CONFIG = {
  SIMULATION_COUNT: 100,
  MAX_DAYS: 30,
  STRATEGIES: ['balanced', 'aggressive', 'conservative'],
  BALANCE_THRESHOLDS: {
    minAvgSurvivalDays: 5,
    maxAvgSurvivalDays: 20,
    minExtinctionRate: 0.05,
    maxExtinctionRate: 0.6,
    minWinRate: 0.01,
    maxWinRate: 0.5
  }
}

const GAME_CONSTANTS = {
  DAY_DURATION: 30,
  NIGHT_DURATION: 20,
  HEAT_CONSUMPTION_RATE: 2,
  BLIZZARD_CHANCE: 0.15,
  INIT_TEMP: 80,
  INIT_HEAT: 50,
  INIT_WOOD: 10,
  INIT_FOOD: 5,
  INIT_HIDE: 0,
  INIT_TOOLS: 0,
  GAME_OVER_TEMP: 20,
  MAX_TEMP: 100,
  OPTIMAL_TEMP: 80,
  DANGER_TEMP: 30
}

class GameSimulator {
  constructor(strategy = 'balanced', seed = Math.random()) {
    this.strategy = strategy
    this.seed = seed
    this.random = this.mulberry32(Math.floor(seed * 1000000))
    this.reset()
  }

  mulberry32(a) {
    return function() {
      a |= 0; a = a + 0x6D2B79F5 | 0
      let t = Math.imul(a ^ a >>> 15, 1 | a)
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
      return ((t ^ t >>> 14) >>> 0) / 4294967296
    }
  }

  reset() {
    this.temperature = GAME_CONSTANTS.INIT_TEMP
    this.heat = GAME_CONSTANTS.INIT_HEAT
    this.wood = GAME_CONSTANTS.INIT_WOOD
    this.food = GAME_CONSTANTS.INIT_FOOD
    this.hide = GAME_CONSTANTS.INIT_HIDE
    this.tools = GAME_CONSTANTS.INIT_TOOLS
    this.isDay = true
    this.dayCount = 1
    this.isBlizzard = false
    this.gameOver = false
    this.gameOverReason = ''
    this.tickCount = 0
    this.dayActions = 0
    this.history = []
    this.actionCounts = { chop: 0, hunt: 0, craft: 0, fire: 0, eat: 0 }
    this.blizzardCount = 0
  }

  saveHistory() {
    this.history.push({
      day: this.dayCount,
      tick: this.tickCount,
      temperature: Math.round(this.temperature),
      heat: Math.round(this.heat),
      wood: this.wood,
      food: this.food,
      hide: this.hide,
      tools: this.tools,
      isDay: this.isDay,
      isBlizzard: this.isBlizzard
    })
  }

  getMultiplier() {
    return this.isBlizzard ? 2 : 1
  }

  consumeHeat() {
    if (this.gameOver) return
    const multiplier = this.getMultiplier()
    const consumption = GAME_CONSTANTS.HEAT_CONSUMPTION_RATE * multiplier

    if (this.heat >= consumption) {
      this.heat -= consumption
      if (this.temperature < GAME_CONSTANTS.OPTIMAL_TEMP) {
        this.temperature = Math.min(GAME_CONSTANTS.OPTIMAL_TEMP, this.temperature + 1)
      }
    } else {
      this.heat = 0
      this.temperature = Math.max(0, this.temperature - consumption)
    }
    this.checkGameOver()
  }

  checkGameOver() {
    if (this.temperature <= GAME_CONSTANTS.GAME_OVER_TEMP) {
      this.gameOver = true
      this.gameOverReason = 'hypothermia'
    }
    if (this.temperature >= GAME_CONSTANTS.MAX_TEMP) {
      this.temperature = GAME_CONSTANTS.MAX_TEMP
    }
  }

  startNight() {
    if (this.random() < GAME_CONSTANTS.BLIZZARD_CHANCE) {
      this.isBlizzard = true
      this.blizzardCount++
    }
  }

  startDay() {
    this.dayCount++
    this.isBlizzard = false
    this.dayActions = 0
  }

  chopWood() {
    if (this.gameOver || !this.isDay) return false
    const multiplier = this.getMultiplier()
    const tempCost = 5 * multiplier
    this.temperature = Math.max(0, this.temperature - tempCost)
    const woodGained = Math.floor(this.random() * 3) + 2
    this.wood += woodGained
    this.dayActions++
    this.actionCounts.chop++
    if (this.random() < GAME_CONSTANTS.BLIZZARD_CHANCE * 0.5) {
      this.isBlizzard = true
      this.blizzardCount++
    }
    this.checkGameOver()
    return true
  }

  hunt() {
    if (this.gameOver || !this.isDay) return false
    const multiplier = this.getMultiplier()
    const tempCost = 8 * multiplier
    this.temperature = Math.max(0, this.temperature - tempCost)
    const huntSuccessRate = 0.3 + this.tools * 0.15
    this.dayActions++
    this.actionCounts.hunt++
    if (this.random() < huntSuccessRate) {
      const foodGained = Math.floor(this.random() * 3) + 2
      const hideGained = Math.floor(this.random() * 2) + 1
      this.food += foodGained
      this.hide += hideGained
    }
    if (this.random() < GAME_CONSTANTS.BLIZZARD_CHANCE * 0.5) {
      this.isBlizzard = true
      this.blizzardCount++
    }
    this.checkGameOver()
    return true
  }

  makeTools() {
    if (this.gameOver || !this.isDay) return false
    if (this.wood < 2 || this.hide < 1) return false
    const multiplier = this.getMultiplier()
    const tempCost = 6 * multiplier
    this.wood -= 2
    this.hide -= 1
    this.tools += 1
    this.temperature = Math.max(0, this.temperature - tempCost)
    this.dayActions++
    this.actionCounts.craft++
    this.checkGameOver()
    return true
  }

  makeFire() {
    if (this.gameOver) return false
    if (this.wood < 3) return false
    this.wood -= 3
    const heatGained = Math.floor(this.random() * 20) + 25
    this.heat = Math.min(100, this.heat + heatGained)
    this.temperature = Math.min(GAME_CONSTANTS.MAX_TEMP, this.temperature + 10)
    this.actionCounts.fire++
    return true
  }

  eatFood() {
    if (this.gameOver || this.food < 1) return false
    this.food -= 1
    const tempGained = Math.floor(this.random() * 10) + 5
    this.temperature = Math.min(GAME_CONSTANTS.MAX_TEMP, this.temperature + tempGained)
    this.actionCounts.eat++
    return true
  }

  chooseActionBalanced() {
    if (this.isDay) {
      if (this.temperature < 45 && this.food > 0) return 'eat'
      if (this.heat < 25 && this.wood >= 3) return 'fire'
      if (this.tools < 2 && this.wood >= 2 && this.hide >= 1) return 'craft'
      if (this.wood < 5) return 'chop'
      if (this.food < 4) return 'hunt'
      if (this.hide < 2 && this.tools > 0) return 'hunt'
      return this.random() < 0.5 ? 'chop' : 'hunt'
    } else {
      if (this.temperature < 50 && this.food > 0) return 'eat'
      if (this.heat < 40 && this.wood >= 3) return 'fire'
      return null
    }
  }

  chooseActionAggressive() {
    if (this.isDay) {
      if (this.temperature < 35 && this.food > 0) return 'eat'
      if (this.heat < 15 && this.wood >= 3) return 'fire'
      if (this.tools < 3 && this.wood >= 2 && this.hide >= 1) return 'craft'
      if (this.hide > 0 && this.wood >= 2 && this.tools < 4) return 'craft'
      if (this.tools >= 1) return 'hunt'
      return 'chop'
    } else {
      if (this.temperature < 40 && this.food > 0) return 'eat'
      if (this.heat < 30 && this.wood >= 3) return 'fire'
      return null
    }
  }

  chooseActionConservative() {
    if (this.isDay) {
      if (this.temperature < 55 && this.food > 0) return 'eat'
      if (this.heat < 50 && this.wood >= 3) return 'fire'
      if (this.tools < 1 && this.wood >= 2 && this.hide >= 1) return 'craft'
      if (this.food < 6) return this.random() < 0.6 ? 'hunt' : 'chop'
      if (this.wood < 8) return 'chop'
      return this.random() < 0.3 ? 'chop' : 'hunt'
    } else {
      if (this.temperature < 60 && this.food > 0) return 'eat'
      if (this.heat < 55 && this.wood >= 3) return 'fire'
      return null
    }
  }

  chooseAction() {
    switch (this.strategy) {
      case 'aggressive': return this.chooseActionAggressive()
      case 'conservative': return this.chooseActionConservative()
      default: return this.chooseActionBalanced()
    }
  }

  executeAction(action) {
    switch (action) {
      case 'chop': return this.chopWood()
      case 'hunt': return this.hunt()
      case 'craft': return this.makeTools()
      case 'fire': return this.makeFire()
      case 'eat': return this.eatFood()
      default: return false
    }
  }

  simulate() {
    this.reset()
    this.saveHistory()

    while (!this.gameOver && this.dayCount <= CONFIG.MAX_DAYS) {
      const cycleTicks = this.isDay ? GAME_CONSTANTS.DAY_DURATION : GAME_CONSTANTS.NIGHT_DURATION

      for (let tick = 0; tick < cycleTicks; tick++) {
        this.tickCount++

        if (tick % 2 === 0) {
          const action = this.chooseAction()
          if (action) this.executeAction(action)
        }

        if (!this.isDay) {
          this.consumeHeat()
        }

        if (tick % 5 === 0) this.saveHistory()

        if (this.gameOver) break
      }

      if (this.gameOver) break

      if (this.isDay) {
        this.isDay = false
        this.startNight()
      } else {
        this.isDay = true
        this.startDay()
      }
      this.saveHistory()
    }

    return {
      survived: !this.gameOver,
      survivalDays: this.dayCount,
      reason: this.gameOverReason,
      finalStats: {
        temperature: Math.round(this.temperature),
        heat: Math.round(this.heat),
        wood: this.wood,
        food: this.food,
        hide: this.hide,
        tools: this.tools
      },
      actionCounts: { ...this.actionCounts },
      blizzardCount: this.blizzardCount,
      history: this.history,
      strategy: this.strategy
    }
  }
}

function analyzeResults(allResults) {
  const analysis = {}

  for (const strategy of CONFIG.STRATEGIES) {
    const results = allResults.filter(r => r.strategy === strategy)
    const survivalDays = results.map(r => r.survivalDays)
    const survived = results.filter(r => r.survived)
    const extincted = results.filter(r => !r.survived)

    const avg = arr => arr.reduce((a, b) => a + b, 0) / arr.length
    const min = arr => Math.min(...arr)
    const max = arr => Math.max(...arr)
    const median = arr => {
      const sorted = [...arr].sort((a, b) => a - b)
      const mid = Math.floor(sorted.length / 2)
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
    }
    const stdDev = arr => {
      const m = avg(arr)
      return Math.sqrt(avg(arr.map(x => (x - m) ** 2)))
    }

    analysis[strategy] = {
      runs: results.length,
      survivalDays: {
        avg: avg(survivalDays).toFixed(2),
        median: median(survivalDays),
        min: min(survivalDays),
        max: max(survivalDays),
        stdDev: stdDev(survivalDays).toFixed(2)
      },
      winRate: (survived.length / results.length * 100).toFixed(1),
      extinctionRate: (extincted.length / results.length * 100).toFixed(1),
      avgBlizzards: avg(results.map(r => r.blizzardCount)).toFixed(2),
      avgActions: {
        chop: Math.round(avg(results.map(r => r.actionCounts.chop))),
        hunt: Math.round(avg(results.map(r => r.actionCounts.hunt))),
        craft: Math.round(avg(results.map(r => r.actionCounts.craft))),
        fire: Math.round(avg(results.map(r => r.actionCounts.fire))),
        eat: Math.round(avg(results.map(r => r.actionCounts.eat)))
      },
      avgFinalStats: {
        temperature: Math.round(avg(results.map(r => r.finalStats.temperature))),
        heat: Math.round(avg(results.map(r => r.finalStats.heat))),
        wood: Math.round(avg(results.map(r => r.finalStats.wood))),
        food: Math.round(avg(results.map(r => r.finalStats.food))),
        tools: Math.round(avg(results.map(r => r.finalStats.tools)))
      }
    }
  }

  const allDays = allResults.map(r => r.survivalDays)
  const allSurvived = allResults.filter(r => r.survived).length
  const avg = arr => arr.reduce((a, b) => a + b, 0) / arr.length

  analysis.overall = {
    totalRuns: allResults.length,
    avgSurvivalDays: avg(allDays).toFixed(2),
    overallWinRate: (allSurvived / allResults.length * 100).toFixed(1)
  }

  return analysis
}

function checkBalance(analysis) {
  const issues = []
  const warnings = []
  const t = CONFIG.BALANCE_THRESHOLDS
  const o = analysis.overall

  if (parseFloat(o.avgSurvivalDays) < t.minAvgSurvivalDays) {
    issues.push(`平均存活天数 ${o.avgSurvivalDays} 低于最低阈值 ${t.minAvgSurvivalDays}，游戏过难`)
  }
  if (parseFloat(o.avgSurvivalDays) > t.maxAvgSurvivalDays) {
    warnings.push(`平均存活天数 ${o.avgSurvivalDays} 高于最高阈值 ${t.maxAvgSurvivalDays}，游戏过易`)
  }

  for (const strategy of CONFIG.STRATEGIES) {
    const s = analysis[strategy]
    const winRate = parseFloat(s.winRate)
    if (winRate < t.minWinRate * 100) {
      warnings.push(`策略「${strategy}」胜率 ${winRate}% 过低`)
    }
    if (winRate > t.maxWinRate * 100) {
      warnings.push(`策略「${strategy}」胜率 ${winRate}% 过高，可能存在最优策略垄断`)
    }
  }

  const winRates = CONFIG.STRATEGIES.map(s => parseFloat(analysis[s].winRate))
  const winRateSpread = Math.max(...winRates) - Math.min(...winRates)
  if (winRateSpread > 35) {
    issues.push(`各策略胜率差距 ${winRateSpread.toFixed(1)}% 过大，策略平衡性不足`)
  } else if (winRateSpread > 20) {
    warnings.push(`各策略胜率差距 ${winRateSpread.toFixed(1)}% 偏大`)
  }

  return { issues, warnings, passed: issues.length === 0 }
}

function printReport(analysis, balanceCheck) {
  console.log('\n' + '='.repeat(80))
  console.log('🎮 游戏平衡校验报告')
  console.log('='.repeat(80))
  console.log(`模拟次数: ${CONFIG.SIMULATION_COUNT} 次 (每策略 ${CONFIG.SIMULATION_COUNT / CONFIG.STRATEGIES.length} 次)`)
  console.log(`最大天数: ${CONFIG.MAX_DAYS} 天`)
  console.log('')

  for (const strategy of CONFIG.STRATEGIES) {
    const s = analysis[strategy]
    console.log(`\n📊 策略: ${strategy}`)
    console.log('-'.repeat(60))
    console.log(`  存活天数: 平均 ${s.survivalDays.avg} | 中位 ${s.survivalDays.median} | 范围 ${s.survivalDays.min}-${s.survivalDays.max} | σ ${s.survivalDays.stdDev}`)
    console.log(`  通关率: ${s.winRate}%  |  死亡率: ${s.extinctionRate}%  |  平均暴风雪: ${s.avgBlizzards}次`)
    console.log(`  平均操作: 🪓${s.avgActions.chop} 🏹${s.avgActions.hunt} 🔨${s.avgActions.craft} 🔥${s.avgActions.fire} 🍖${s.avgActions.eat}`)
    console.log(`  期末资源: 🌡${s.avgFinalStats.temperature} 🔥${s.avgFinalStats.heat} 🪵${s.avgFinalStats.wood} 🍖${s.avgFinalStats.food} 🔧${s.avgFinalStats.tools}`)
  }

  console.log(`\n${'='.repeat(80)}`)
  console.log('📈 总体结果')
  console.log(`${'='.repeat(80)}`)
  console.log(`  总模拟: ${analysis.overall.totalRuns} 次 | 平均存活: ${analysis.overall.avgSurvivalDays} 天 | 总通关率: ${analysis.overall.overallWinRate}%`)

  console.log(`\n${'='.repeat(80)}`)
  console.log('⚖️ 平衡性检查')
  console.log(`${'='.repeat(80)}`)

  if (balanceCheck.warnings.length > 0) {
    console.log('\n⚠️  警告:')
    balanceCheck.warnings.forEach(w => console.log(`  • ${w}`))
  }

  if (balanceCheck.issues.length > 0) {
    console.log('\n❌ 问题:')
    balanceCheck.issues.forEach(i => console.log(`  • ${i}`))
  }

  if (balanceCheck.passed) {
    if (balanceCheck.warnings.length === 0) {
      console.log('\n✅ 平衡性检查通过！')
    } else {
      console.log('\n⚠️  平衡性检查通过（有警告）')
    }
  } else {
    console.log('\n❌ 平衡性检查未通过！')
  }

  console.log('')
}

function main() {
  console.log('🚀 开始游戏平衡自动校验...')

  const gamesPerStrategy = Math.floor(CONFIG.SIMULATION_COUNT / CONFIG.STRATEGIES.length)
  const allResults = []

  for (const strategy of CONFIG.STRATEGIES) {
    for (let i = 0; i < gamesPerStrategy; i++) {
      const sim = new GameSimulator(strategy, Date.now() * 1000 + i)
      allResults.push(sim.simulate())
    }
  }

  const analysis = analyzeResults(allResults)
  const balanceCheck = checkBalance(analysis)

  printReport(analysis, balanceCheck)

  const outputDir = path.join(projectRoot, 'scripts', 'reports')
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true })
  const reportPath = path.join(outputDir, `balance-report-${Date.now()}.json`)
  fs.writeFileSync(reportPath, JSON.stringify({ analysis, balanceCheck, timestamp: Date.now() }, null, 2))
  console.log(`📄 详细报告已保存: ${reportPath}`)

  process.exit(balanceCheck.passed ? 0 : 1)
}

main()
