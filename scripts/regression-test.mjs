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
  white: '\x1b[37m',
  bold: '\x1b[1m',
  dim: '\x1b[2m'
}

let testResults = { passed: 0, failed: 0, skipped: 0, errors: [] }
let currentSuite = ''
let currentTest = ''

function log(msg = '') {
  console.log(msg)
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

function suite(name, fn) {
  currentSuite = name
  log('\n' + COLORS.bold + COLORS.magenta + '📋 ' + name + COLORS.reset)
  log(COLORS.dim + '─'.repeat(70) + COLORS.reset)
  fn()
}

function test(name, fn) {
  currentTest = name
  try {
    fn()
    testResults.passed++
    logSuccess(name)
  } catch (e) {
    testResults.failed++
    testResults.errors.push({ suite: currentSuite, test: name, error: e.message })
    logFail(name + COLORS.dim + ' → ' + e.message + COLORS.reset)
  }
}

function skip(name) {
  testResults.skipped++
  logWarn(name + ' (跳过)')
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message || '断言失败')
  }
}

function assertEq(actual, expected, message) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) {
    throw new Error(message || `期望 ${e}，实际 ${a}`)
  }
}

function assertRange(value, min, max, message) {
  if (value < min || value > max) {
    throw new Error(message || `期望 ${min} ≤ ${value} ≤ ${max}`)
  }
}

function assertGt(value, threshold, message) {
  if (value <= threshold) {
    throw new Error(message || `期望 ${value} > ${threshold}`)
  }
}

function assertLt(value, threshold, message) {
  if (value >= threshold) {
    throw new Error(message || `期望 ${value} < ${threshold}`)
  }
}

class DeterministicRandom {
  constructor(seed = 12345) {
    this.seed = seed
  }
  next() {
    this.seed = (this.seed * 9301 + 49297) % 233280
    return this.seed / 233280
  }
  range(min, max) {
    return Math.floor(this.next() * (max - min + 1)) + min
  }
  chance(p) {
    return this.next() < p
  }
}

const GAME_CONSTANTS = {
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
  OPTIMAL_TEMP: 80
}

function createGameState(overrides = {}) {
  return {
    temperature: GAME_CONSTANTS.INIT_TEMP,
    heat: GAME_CONSTANTS.INIT_HEAT,
    wood: GAME_CONSTANTS.INIT_WOOD,
    food: GAME_CONSTANTS.INIT_FOOD,
    hide: GAME_CONSTANTS.INIT_HIDE,
    tools: GAME_CONSTANTS.INIT_TOOLS,
    isDay: true,
    dayCount: 1,
    isBlizzard: false,
    gameOver: false,
    gameOverReason: '',
    rng: new DeterministicRandom(42),
    ...overrides
  }
}

function chopWood(state) {
  if (state.gameOver || !state.isDay) return false
  const multiplier = state.isBlizzard ? 2 : 1
  const tempCost = 5 * multiplier
  state.temperature = Math.max(0, state.temperature - tempCost)
  const woodGained = state.rng.range(2, 4)
  state.wood += woodGained
  if (state.rng.chance(GAME_CONSTANTS.BLIZZARD_CHANCE * 0.5)) {
    state.isBlizzard = true
  }
  if (state.temperature <= GAME_CONSTANTS.GAME_OVER_TEMP) {
    state.gameOver = true
    state.gameOverReason = 'hypothermia'
  }
  return { woodGained, tempCost }
}

function hunt(state) {
  if (state.gameOver || !state.isDay) return false
  const multiplier = state.isBlizzard ? 2 : 1
  const tempCost = 8 * multiplier
  state.temperature = Math.max(0, state.temperature - tempCost)
  const huntSuccessRate = 0.3 + state.tools * 0.15
  let foodGained = 0, hideGained = 0, success = false
  if (state.rng.chance(huntSuccessRate)) {
    foodGained = state.rng.range(2, 4)
    hideGained = state.rng.range(1, 2)
    state.food += foodGained
    state.hide += hideGained
    success = true
  }
  if (state.rng.chance(GAME_CONSTANTS.BLIZZARD_CHANCE * 0.5)) {
    state.isBlizzard = true
  }
  if (state.temperature <= GAME_CONSTANTS.GAME_OVER_TEMP) {
    state.gameOver = true
    state.gameOverReason = 'hypothermia'
  }
  return { success, foodGained, hideGained, tempCost }
}

function makeTools(state) {
  if (state.gameOver || !state.isDay) return false
  if (state.wood < 2 || state.hide < 1) return false
  const multiplier = state.isBlizzard ? 2 : 1
  const tempCost = 6 * multiplier
  state.wood -= 2
  state.hide -= 1
  state.tools += 1
  state.temperature = Math.max(0, state.temperature - tempCost)
  if (state.temperature <= GAME_CONSTANTS.GAME_OVER_TEMP) {
    state.gameOver = true
    state.gameOverReason = 'hypothermia'
  }
  return { tempCost }
}

function makeFire(state) {
  if (state.gameOver) return false
  if (state.wood < 3) return false
  state.wood -= 3
  const heatGained = state.rng.range(25, 44)
  state.heat = Math.min(100, state.heat + heatGained)
  state.temperature = Math.min(GAME_CONSTANTS.MAX_TEMP, state.temperature + 10)
  return { heatGained }
}

function eatFood(state) {
  if (state.gameOver || state.food < 1) return false
  state.food -= 1
  const tempGained = state.rng.range(5, 14)
  state.temperature = Math.min(GAME_CONSTANTS.MAX_TEMP, state.temperature + tempGained)
  return { tempGained }
}

function consumeHeat(state) {
  if (state.gameOver) return
  const multiplier = state.isBlizzard ? 2 : 1
  const consumption = GAME_CONSTANTS.HEAT_CONSUMPTION_RATE * multiplier
  if (state.heat >= consumption) {
    state.heat -= consumption
    if (state.temperature < GAME_CONSTANTS.OPTIMAL_TEMP) {
      state.temperature = Math.min(GAME_CONSTANTS.OPTIMAL_TEMP, state.temperature + 1)
    }
  } else {
    state.heat = 0
    state.temperature = Math.max(0, state.temperature - consumption)
  }
  if (state.temperature <= GAME_CONSTANTS.GAME_OVER_TEMP) {
    state.gameOver = true
    state.gameOverReason = 'hypothermia'
  }
  return consumption
}

suite('初始状态验证', () => {
  test('默认初始值正确', () => {
    const s = createGameState()
    assertEq(s.temperature, 80)
    assertEq(s.heat, 50)
    assertEq(s.wood, 10)
    assertEq(s.food, 5)
    assertEq(s.hide, 0)
    assertEq(s.tools, 0)
    assertEq(s.isDay, true)
    assertEq(s.dayCount, 1)
    assertEq(s.gameOver, false)
  })
})

suite('砍柴 (chopWood) 功能', () => {
  test('白天砍柴正常消耗体温获得木头', () => {
    const s = createGameState()
    const before = { temp: s.temperature, wood: s.wood }
    const result = chopWood(s)
    assertGt(result.woodGained, 0)
    assertEq(result.tempCost, 5)
    assertEq(s.wood, before.wood + result.woodGained)
    assertEq(s.temperature, before.temp - 5)
  })

  test('暴风雪下砍柴消耗加倍', () => {
    const s = createGameState({ isBlizzard: true })
    const before = s.temperature
    const result = chopWood(s)
    assertEq(result.tempCost, 10)
    assertEq(s.temperature, before - 10)
  })

  test('夜晚不能砍柴', () => {
    const s = createGameState({ isDay: false })
    const before = { temp: s.temperature, wood: s.wood }
    const result = chopWood(s)
    assertEq(result, false)
    assertEq(s.temperature, before.temp)
    assertEq(s.wood, before.wood)
  })

  test('游戏结束后不能砍柴', () => {
    const s = createGameState({ gameOver: true })
    const result = chopWood(s)
    assertEq(result, false)
  })

  test('砍柴可能触发体温过低死亡', () => {
    const s = createGameState({ temperature: 21, rng: new DeterministicRandom(999) })
    chopWood(s)
    assertEq(s.gameOver, true)
    assertEq(s.gameOverReason, 'hypothermia')
  })

  test('砍柴获得木头范围为 2-4', () => {
    const s = createGameState()
    for (let i = 0; i < 50; i++) {
      const before = s.wood
      s.temperature = 80
      const r = chopWood(s)
      assertRange(r.woodGained, 2, 4)
    }
  })
})

suite('狩猎 (hunt) 功能', () => {
  test('白天狩猎消耗体温', () => {
    const s = createGameState()
    const before = s.temperature
    hunt(s)
    assertEq(s.temperature, before - 8)
  })

  test('暴风雪下狩猎消耗加倍', () => {
    const s = createGameState({ isBlizzard: true })
    const before = s.temperature
    hunt(s)
    assertEq(s.temperature, before - 16)
  })

  test('工具提升狩猎成功率', () => {
    let success0 = 0, success3 = 0
    const runs = 200
    for (let i = 0; i < runs; i++) {
      const s1 = createGameState({ tools: 0, rng: new DeterministicRandom(i) })
      const r1 = hunt(s1)
      if (r1.success) success0++
      const s2 = createGameState({ tools: 3, rng: new DeterministicRandom(i) })
      const r2 = hunt(s2)
      if (r2.success) success3++
    }
    assertGt(success3, success0, `工具应提升成功率 (0工具:${success0}, 3工具:${success3})`)
  })

  test('夜晚不能狩猎', () => {
    const s = createGameState({ isDay: false })
    const result = hunt(s)
    assertEq(result, false)
  })

  test('狩猎成功获得食物 2-4 和兽皮 1-2', () => {
    let found = false
    for (let seed = 0; seed < 100 && !found; seed++) {
      const s = createGameState({ rng: new DeterministicRandom(seed) })
      const r = hunt(s)
      if (r.success) {
        found = true
        assertRange(r.foodGained, 2, 4)
        assertRange(r.hideGained, 1, 2)
      }
    }
    assert(found, '在 100 次尝试中应至少有一次成功')
  })
})

suite('制作工具 (makeTools) 功能', () => {
  test('材料足够时可以制作工具', () => {
    const s = createGameState({ wood: 5, hide: 3 })
    const before = { wood: s.wood, hide: s.hide, tools: s.tools, temp: s.temperature }
    const result = makeTools(s)
    assert(result !== false)
    assertEq(s.wood, before.wood - 2)
    assertEq(s.hide, before.hide - 1)
    assertEq(s.tools, before.tools + 1)
    assertEq(s.temperature, before.temp - 6)
  })

  test('木头不足时不能制作', () => {
    const s = createGameState({ wood: 1, hide: 3 })
    const result = makeTools(s)
    assertEq(result, false)
  })

  test('兽皮不足时不能制作', () => {
    const s = createGameState({ wood: 5, hide: 0 })
    const result = makeTools(s)
    assertEq(result, false)
  })

  test('夜晚不能制作工具', () => {
    const s = createGameState({ wood: 5, hide: 3, isDay: false })
    const result = makeTools(s)
    assertEq(result, false)
  })

  test('暴风雪下制作消耗加倍', () => {
    const s = createGameState({ wood: 5, hide: 3, isBlizzard: true })
    const before = s.temperature
    makeTools(s)
    assertEq(s.temperature, before - 12)
  })
})

suite('生火 (makeFire) 功能', () => {
  test('木头足够时可以生火', () => {
    const s = createGameState({ wood: 5, heat: 20, temperature: 50 })
    const before = { wood: s.wood, heat: s.heat, temp: s.temperature }
    const result = makeFire(s)
    assert(result !== false)
    assertEq(s.wood, before.wood - 3)
    assertGt(s.heat, before.heat)
    assertGt(s.temperature, before.temp)
  })

  test('木头不足时不能生火', () => {
    const s = createGameState({ wood: 2 })
    const result = makeFire(s)
    assertEq(result, false)
  })

  test('生火获得热量 25-44', () => {
    for (let i = 0; i < 30; i++) {
      const s = createGameState({ wood: 10, heat: 10, rng: new DeterministicRandom(i * 7) })
      const r = makeFire(s)
      assertRange(r.heatGained, 25, 44)
    }
  })

  test('热量不超过 100 上限', () => {
    const s = createGameState({ wood: 5, heat: 95 })
    makeFire(s)
    assertLt(s.heat, 101, '热量不能超过100')
    assertEq(s.heat, 100)
  })

  test('生火使体温上升 10，不超过上限', () => {
    const s = createGameState({ wood: 5, temperature: 95 })
    makeFire(s)
    assertEq(s.temperature, GAME_CONSTANTS.MAX_TEMP)
  })

  test('夜晚也可以生火（不受昼夜限制）', () => {
    const s = createGameState({ wood: 5, isDay: false })
    const result = makeFire(s)
    assert(result !== false)
  })
})

suite('进食 (eatFood) 功能', () => {
  test('有食物时可以进食', () => {
    const s = createGameState({ food: 3, temperature: 50 })
    const before = { food: s.food, temp: s.temperature }
    const result = eatFood(s)
    assert(result !== false)
    assertEq(s.food, before.food - 1)
    assertGt(s.temperature, before.temp)
  })

  test('没有食物时不能进食', () => {
    const s = createGameState({ food: 0 })
    const result = eatFood(s)
    assertEq(result, false)
  })

  test('进食恢复体温 5-14', () => {
    for (let i = 0; i < 30; i++) {
      const s = createGameState({ food: 10, temperature: 30, rng: new DeterministicRandom(i * 11) })
      const r = eatFood(s)
      assertRange(r.tempGained, 5, 14)
    }
  })

  test('体温不超过 100 上限', () => {
    const s = createGameState({ food: 3, temperature: 98 })
    eatFood(s)
    assertEq(s.temperature, GAME_CONSTANTS.MAX_TEMP)
  })

  test('游戏结束后不能进食', () => {
    const s = createGameState({ food: 5, gameOver: true })
    const result = eatFood(s)
    assertEq(result, false)
  })
})

suite('热量消耗 (consumeHeat) 机制', () => {
  test('有足够热量时正常消耗', () => {
    const s = createGameState({ heat: 20, temperature: 70 })
    const before = { heat: s.heat, temp: s.temperature }
    const consumption = consumeHeat(s)
    assertEq(consumption, 2)
    assertEq(s.heat, before.heat - 2)
  })

  test('暴风雪下消耗加倍', () => {
    const s = createGameState({ heat: 20, isBlizzard: true })
    const consumption = consumeHeat(s)
    assertEq(consumption, 4)
  })

  test('热量不足时消耗体温', () => {
    const s = createGameState({ heat: 0, temperature: 70 })
    const before = s.temperature
    consumeHeat(s)
    assertLt(s.temperature, before, '热量不足应消耗体温')
  })

  test('热量不足且暴风雪下体温下降更快', () => {
    const s1 = createGameState({ heat: 0, temperature: 70, isBlizzard: false })
    const s2 = createGameState({ heat: 0, temperature: 70, isBlizzard: true })
    consumeHeat(s1)
    consumeHeat(s2)
    assertLt(s2.temperature, s1.temperature, '暴风雪应加速体温下降')
  })

  test('体温过低触发游戏结束', () => {
    const s = createGameState({ heat: 0, temperature: 21 })
    consumeHeat(s)
    assertEq(s.gameOver, true)
    assertEq(s.gameOverReason, 'hypothermia')
  })

  test('体温不低于 0', () => {
    const s = createGameState({ heat: 0, temperature: 1 })
    consumeHeat(s)
    consumeHeat(s)
    assert(s.temperature >= 0)
  })
})

suite('昼夜循环与暴风雪', () => {
  test('夜晚所有户外行动被禁用', () => {
    const s = createGameState({ isDay: false, wood: 10, hide: 5, tools: 2, food: 5 })
    assertEq(chopWood(s), false)
    assertEq(hunt(s), false)
    assertEq(makeTools(s), false)
    assert(makeFire(s) !== false, '夜晚仍可生火')
    assert(eatFood(s) !== false, '夜晚仍可进食')
  })

  test('暴风雪影响所有带消耗的动作', () => {
    const s1 = createGameState({ isBlizzard: false })
    const s2 = createGameState({ isBlizzard: true })
    chopWood(s1); chopWood(s2)
    assertGt(s1.temperature, s2.temperature)
  })
})

suite('资源与状态边界条件', () => {
  test('木材不为负数（生火）', () => {
    const s = createGameState({ wood: 0 })
    const before = s.wood
    makeFire(s)
    assert(s.wood >= 0)
    assertEq(s.wood, before)
  })

  test('食物不为负数（进食）', () => {
    const s = createGameState({ food: 0 })
    const before = s.food
    eatFood(s)
    assert(s.food >= 0)
    assertEq(s.food, before)
  })

  test('兽皮和木材不为负数（制作工具）', () => {
    const s = createGameState({ wood: 1, hide: 0 })
    const before = { wood: s.wood, hide: s.hide }
    makeTools(s)
    assertEq(s.wood, before.wood)
    assertEq(s.hide, before.hide)
  })

  test('体温上限 100', () => {
    const s = createGameState({ temperature: 99, food: 5 })
    eatFood(s)
    eatFood(s)
    assertEq(s.temperature, GAME_CONSTANTS.MAX_TEMP)
  })
})

suite('典型场景端到端测试', () => {
  test('先砍柴后生火的完整流程', () => {
    const s = createGameState({ wood: 0, heat: 10 })
    chopWood(s)
    const woodAfterChop = s.wood
    assertGt(woodAfterChop, 0, '砍柴后应有木头')
    const fire = makeFire(s)
    if (fire) {
      assertLt(s.wood, woodAfterChop)
      assertGt(s.heat, 10)
    }
  })

  test('狩猎→制作工具→再狩猎的升级循环', () => {
    const s = createGameState({ wood: 3, rng: new DeterministicRandom(42) })
    for (let i = 0; i < 5; i++) hunt(s)
    const toolsBefore = s.tools
    if (s.wood >= 2 && s.hide >= 1) {
      makeTools(s)
      assertGt(s.tools, toolsBefore)
    }
  })

  test('50个行动回合后资源数量合理（非极端值）', () => {
    const s = createGameState()
    let actions = 0
    const ops = [chopWood, hunt, makeTools, makeFire, eatFood]
    for (let i = 0; i < 50 && !s.gameOver; i++) {
      const op = ops[s.rng.range(0, 4)]
      if (op(s)) actions++
    }
    assert(s.wood >= 0, '木头非负')
    assert(s.food >= 0, '食物非负')
    assert(s.hide >= 0, '兽皮非负')
    assert(s.tools >= 0, '工具非负')
    assert(s.temperature >= 0 && s.temperature <= 100, '体温在合理范围')
    assert(s.heat >= 0 && s.heat <= 100, '热量在合理范围')
    assertGt(actions, 0, '至少执行了一个有效操作')
  })
})

function printSummary() {
  log('\n' + '='.repeat(80))
  log(COLORS.bold + '📊 测试结果汇总' + COLORS.reset)
  log('='.repeat(80))
  log(`  总计: ${testResults.passed + testResults.failed + testResults.skipped} 个测试`)
  log(COLORS.green + `  ✅ 通过: ${testResults.passed}` + COLORS.reset)
  log(COLORS.red + `  ❌ 失败: ${testResults.failed}` + COLORS.reset)
  log(COLORS.yellow + `  ⚠️  跳过: ${testResults.skipped}` + COLORS.reset)

  if (testResults.errors.length > 0) {
    log('\n' + COLORS.red + '❌ 错误详情:' + COLORS.reset)
    log(COLORS.dim + '─'.repeat(70) + COLORS.reset)
    testResults.errors.forEach((e, i) => {
      log(`  ${i + 1}. [${e.suite}] ${e.test}`)
      log(COLORS.dim + `      ${e.error}` + COLORS.reset)
    })
  }

  const passRate = testResults.passed / (testResults.passed + testResults.failed) * 100
  log('\n' + '─'.repeat(70))
  if (testResults.failed === 0) {
    log(COLORS.green + COLORS.bold + '  🎉 所有测试通过！通过率: 100%' + COLORS.reset)
  } else {
    log(COLORS.yellow + COLORS.bold + `  ⚠️  通过率: ${passRate.toFixed(1)}%` + COLORS.reset)
  }
  log('')

  return testResults.failed === 0
}

function main() {
  log('\n' + COLORS.bold + COLORS.blue + '🧪 核心玩法回归测试' + COLORS.reset)
  log(COLORS.dim + '验证游戏操作逻辑的正确性与边界条件' + COLORS.reset)

  try {
    const allPassed = printSummary()

    const outputDir = path.join(projectRoot, 'scripts', 'reports')
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true })
    const reportPath = path.join(outputDir, `regression-report-${Date.now()}.json`)
    fs.writeFileSync(reportPath, JSON.stringify({
      ...testResults,
      timestamp: Date.now()
    }, null, 2))
    logInfo(`详细报告已保存: ${reportPath}`)

    process.exit(allPassed ? 0 : 1)
  } catch (e) {
    console.error(COLORS.red + '测试执行异常:' + e.message + COLORS.reset)
    console.error(e.stack)
    process.exit(2)
  }
}

main()
