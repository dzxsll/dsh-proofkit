import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, inject, name } from '../index.js'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const assetRoot = join(packageRoot, 'assets')
const EXPECTED_SKILLS = ['sp-debug', 'sp-proof', 'sp-tdd', 'sp-verify']

function createHarness(config) {
  const state = { provider: null, control: null, section: null, warnings: [] }
  const ctx = {
    logger: { warn: (message) => state.warnings.push(String(message)) },
    systemPrompt: {
      section: (section) => {
        state.section = section
        return () => {}
      },
    },
    skills: {
      registerProvider: (create) => {
        state.control = {
          invalidations: 0,
          invalidate() {
            this.invalidations += 1
          },
        }
        state.provider = create(state.control)
        return () => {}
      },
    },
  }
  apply(ctx, config)
  return state
}

async function tempAssetRoot(t) {
  const temp = await mkdtemp(join(tmpdir(), 'proofkit-test-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  return temp
}

test('exports bundle identity and injects required services', () => {
  assert.equal(name, 'proofkit')
  assert.deepEqual(inject, ['skills', 'systemPrompt'])
  assert.equal(typeof apply, 'function')
})

test('registers one always-on prompt section with the ProofKit rules', () => {
  const state = createHarness()
  assert.deepEqual(state.section, {
      name: 'proofkit',
    order: 10300,
    text: state.section.text,
    interpolate: false,
  })
  assert.equal(typeof state.section.text, 'string')
  assert.ok(state.section.text.length < 3000, 'prompt section should stay concise')
  for (const keyword of ['1. 验收', '2. 探针', '3. 证据', '4. 上下文', '5. 变更', '6. 交付']) {
    assert.ok(state.section.text.includes(keyword), `prompt should mention ${keyword}`)
  }
  for (const keyword of ['replace_all', '未完成/未验证', '风险与后续', '已完成', '验收标准']) {
    assert.ok(state.section.text.includes(keyword), `prompt should mention ${keyword}`)
  }
  for (const keyword of ['命令失败先分诊', '等待必须小于外层预算', '退出码只认主操作']) {
    assert.ok(state.section.text.includes(keyword), `prompt should mention ${keyword}`)
  }
  assert.ok(state.section.text.includes('<proofkit>'))
  assert.doesNotMatch(state.section.text, /六门|process-gates|sp-gates|six[- ]?gate/i)
})

test('lists four bundled skills with rank 600 and bundled source', async () => {
  const state = createHarness()
  assert.equal(state.provider.name, 'dsh-proofkit')
  const result = await state.provider.list({})
  assert.equal(result.complete, true)
  assert.deepEqual(result.candidates.map((candidate) => candidate.name).sort(), EXPECTED_SKILLS)
  for (const candidate of result.candidates) {
    assert.equal(candidate.rank, 600)
    assert.equal(candidate.source, 'bundled')
    assert.equal(candidate.provider, 'dsh-proofkit')
    assert.deepEqual(candidate.invocation, { modelInvocable: true, userInvocable: true })
    assert.deepEqual(candidate.resourceBase.kind, 'directory')
    assert.ok(candidate.resourceBase.path.endsWith(`/assets/skills/${candidate.name}`))
    assert.ok(candidate.locator.endsWith('SKILL.md'))
    assert.ok(candidate.description.length >= 10)
  }
})

test('get returns skill content without frontmatter and strips candidate-only fields', async () => {
  const state = createHarness()
  const listed = await state.provider.list({})
  for (const candidate of listed.candidates) {
    const skill = await state.provider.get(candidate, {})
    assert.ok(skill, `skill ${candidate.name} should load`)
    assert.equal(skill.name, candidate.name)
    assert.equal(skill.description, candidate.description)
    assert.equal(skill.source, 'bundled')
    assert.equal(skill.rank, undefined)
    assert.equal(skill.locator, undefined)
    assert.ok(skill.content.length > 100)
    assert.doesNotMatch(skill.content, /^---\r?\n/)
    assert.ok(skill.content.startsWith('#'), 'content should start at the markdown heading')
  }

  const proof = listed.candidates.find((candidate) => candidate.name === 'sp-proof')
  const proofSkill = await state.provider.get(proof, {})
  assert.ok(proofSkill.whenToUse && proofSkill.whenToUse.length > 0)
  for (const keyword of ['### 1. 验收', '未验证', 'templates/verify-matrix.ps1', '未实测：缺口']) {
    assert.ok(proofSkill.content.includes(keyword), `sp-proof should mention ${keyword}`)
  }
  assert.doesNotMatch(proofSkill.content, /六门|process-gates|sp-gates|six[- ]?gate/i)
})

test('bundled skills include command failure triage and exit-code semantics', async () => {
  const state = createHarness()
  const listed = await state.provider.list({})
  const byName = new Map(listed.candidates.map((candidate) => [candidate.name, candidate]))
  const load = (name) => state.provider.get(byName.get(name), {})

  const proof = await load('sp-proof')
  for (const keyword of ['命令失败先分诊', '等待必须小于外层', '退出码只认主操作']) {
    assert.ok(proof.content.includes(keyword), `sp-proof should mention ${keyword}`)
  }

  const debug = await load('sp-debug')
  for (const keyword of ['命令失败先分诊', '跨卷硬链接', '跨源重定向']) {
    assert.ok(debug.content.includes(keyword), `sp-debug should mention ${keyword}`)
  }

  const verify = await load('sp-verify')
  for (const keyword of ['退出码只认被测的主操作', 'job_list', '负向检查']) {
    assert.ok(verify.content.includes(keyword), `sp-verify should mention ${keyword}`)
  }
})

test('defines non-trivial triggers and required skill routing', async () => {
  const state = createHarness()
  const prompt = state.section.text
  for (const keyword of ['工具调用≥3', '跨文件', '首个工具调用前', '普通问答/单次读取豁免']) {
    assert.ok(prompt.includes(keyword), `prompt should define non-trivial scope with ${keyword}`)
  }
  for (const keyword of ['非平凡任务开始先加载 sp-proof', '原因不明失败加载 sp-debug', '写码/改行为前加载 sp-tdd', '宣告完成前加载 sp-verify']) {
    assert.ok(prompt.includes(keyword), `prompt should route skill loading with ${keyword}`)
  }
  for (const keyword of ['需求有歧义先查证', '尽早问用户']) {
    assert.ok(prompt.includes(keyword), `prompt should bound ambiguity with ${keyword}`)
  }

  const listed = await state.provider.list({})
  const proof = listed.candidates.find((candidate) => candidate.name === 'sp-proof')
  const skill = await state.provider.get(proof, {})
  for (const keyword of ['## 触发与技能', '首个工具调用前', '普通问答与单次读取豁免', '开始先加载本技能', '尽早向用户确认']) {
    assert.ok(skill.content.includes(keyword), `sp-proof should mirror trigger rules with ${keyword}`)
  }
})

test('requires exact field matching and final-state evidence', async () => {
  const state = createHarness()
  const prompt = state.section.text
  for (const keyword of ['字段/枚举值按完整值精确匹配', '进行中状态不算最终成功']) {
    assert.ok(prompt.includes(keyword), `prompt should require ${keyword}`)
  }

  const listed = await state.provider.list({})
  const byName = new Map(listed.candidates.map((candidate) => [candidate.name, candidate]))
  for (const name of ['sp-proof', 'sp-verify']) {
    const skill = await state.provider.get(byName.get(name), {})
    for (const keyword of ['字段/枚举值按完整值精确匹配', '进行中状态不算最终成功']) {
      assert.ok(skill.content.includes(keyword), `${name} should require ${keyword}`)
    }
  }
})

test('rejects relative assetRoot before registering anything', () => {
  assert.throws(() => createHarness({ assetRoot: 'relative/path' }), /absolute/)
})

test('accepts an absolute assetRoot', async (t) => {
  const temp = await tempAssetRoot(t)
  await cp(join(assetRoot, 'skills'), join(temp, 'skills'), { recursive: true })
  const state = createHarness({ assetRoot: temp })
  const result = await state.provider.list({})
  assert.equal(result.complete, true)
  assert.deepEqual(result.candidates.map((candidate) => candidate.name).sort(), EXPECTED_SKILLS)
})

test('missing skill files are skipped persistently and warned once', async (t) => {
  const temp = await tempAssetRoot(t)
  await cp(join(assetRoot, 'skills', 'sp-proof'), join(temp, 'skills', 'sp-proof'), { recursive: true })
  const state = createHarness({ assetRoot: temp })

  const first = await state.provider.list({})
  assert.equal(first.complete, true)
  assert.deepEqual(first.candidates.map((candidate) => candidate.name), ['sp-proof'])
  assert.equal(state.warnings.length, 3)
  assert.ok(state.warnings.every((message) => message.startsWith('[proofkit] ')))

  const second = await state.provider.list({})
  assert.equal(second.complete, true)
  assert.equal(state.warnings.length, 3, 'identical failures must not be reported twice')
})

test('invalid frontmatter is skipped, and get invalidates on a persistent failure', async (t) => {
  const temp = await tempAssetRoot(t)
  await cp(join(assetRoot, 'skills'), join(temp, 'skills'), { recursive: true })
  await writeFile(join(temp, 'skills', 'sp-debug', 'SKILL.md'), '# no frontmatter here\n', 'utf8')
  const state = createHarness({ assetRoot: temp })

  const listed = await state.provider.list({})
  assert.equal(listed.complete, true)
  assert.equal(listed.candidates.some((candidate) => candidate.name === 'sp-debug'), false)
  assert.ok(state.warnings.some((message) => message.includes('sp-debug')))
  assert.ok(state.warnings.some((message) => message.includes('frontmatter')))

  const proof = listed.candidates.find((candidate) => candidate.name === 'sp-proof')
  await rm(join(temp, 'skills', 'sp-proof', 'SKILL.md'))
  const result = await state.provider.get(proof, {})
  assert.equal(result, undefined)
  assert.equal(state.control.invalidations, 1)
})

test('transient read errors keep the provider incomplete', async (t) => {
  const temp = await tempAssetRoot(t)
  await cp(join(assetRoot, 'skills', 'sp-proof'), join(temp, 'skills', 'sp-proof'), { recursive: true })
  // A directory where SKILL.md is expected makes readFile fail with a non-ENOENT error.
  await mkdir(join(temp, 'skills', 'sp-debug', 'SKILL.md'), { recursive: true })
  const state = createHarness({ assetRoot: temp })

  const result = await state.provider.list({})
  assert.equal(result.complete, false)
  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ['sp-proof'])
  assert.ok(state.warnings.some((message) => message.includes('sp-debug')))
})

test('aborted signals propagate out of list()', async () => {
  const state = createHarness()
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(() => state.provider.list({ signal: controller.signal }), (err) => err?.name === 'AbortError')
})

test('get rejects unknown candidates', async () => {
  const state = createHarness()
  await assert.rejects(() => state.provider.get({ name: 'not-a-skill' }, {}), /unknown bundled skill/)
})

test('defines dynamic budget tiers, checkpoints, and bounded extensions', async () => {
  const state = createHarness()
  const prompt = state.section.text
  for (const keyword of ['动态预算检查', '档位上限']) {
    assert.ok(prompt.includes(keyword), `prompt should mention ${keyword}`)
  }

  const listed = await state.provider.list({})
  const proof = listed.candidates.find((candidate) => candidate.name === 'sp-proof')
  const skill = await state.provider.get(proof, {})
  for (const keyword of [
    '动态预算',
    'L0 快问 3→7 次',
    'L1 常规 12→24 次',
    'L2 复杂 32→64 次',
    'L3 超过 p90',
    '探针 25%',
    '实现 55%',
    '验证 ≥20%',
    '每 5–8 步刷新预算检查点',
    '解锁起始额度的 50%',
    '连续 2 次无新事实',
    '到档位上限先汇报一次',
  ]) {
    assert.ok(skill.content.includes(keyword), `sp-proof should mention ${keyword}`)
  }
})

test('keeps user-invoked explore read-only and reduces repeated confirmations', async () => {
  const state = createHarness()
  for (const keyword of ['授权三态', '用户主动 explore 时不自动实现', '已授权范围内连续完成']) {
    assert.ok(state.section.text.includes(keyword), `prompt should mention ${keyword}`)
  }

  const listed = await state.provider.list({})
  const proof = listed.candidates.find((candidate) => candidate.name === 'sp-proof')
  const skill = await state.provider.get(proof, {})
  for (const keyword of [
    '## 探索与授权',
    '咨询/探索态',
    '执行态',
    '不每步问',
    '用户主动 explore 是用户选择',
    '到预算检查点/档位上限只汇报一次',
  ]) {
    assert.ok(skill.content.includes(keyword), `sp-proof should mention ${keyword}`)
  }
})

test('routes long logs through scripts and bounded summaries', async () => {
  const state = createHarness()
  for (const keyword of ['长日志/大输出不灌上下文', '错误签名聚合', '摘要 ≤40 行或 2–4KB', '重复性分析脚本化，模型只做判断']) {
    assert.ok(state.section.text.includes(keyword), `prompt should mention ${keyword}`)
  }

  const listed = await state.provider.list({})
  const proof = listed.candidates.find((candidate) => candidate.name === 'sp-proof')
  const skill = await state.provider.get(proof, {})
  for (const keyword of [
    '长日志/大输出不整段灌入上下文',
    '错误签名聚合',
    '首末时间',
    '≤40 行或 2–4KB',
    '按 路径:行号 点读',
    '重复性分析',
    '模型只做判断',
  ]) {
    assert.ok(skill.content.includes(keyword), `sp-proof should mention ${keyword}`)
  }
})

test('task card and AGENTS snippet carry budget, authorization, and log fields', async () => {
  const agents = await readFile(join(assetRoot, 'skills', 'sp-proof', 'templates', 'AGENTS-snippet.md'), 'utf8')
  for (const keyword of ['动态预算', '授权三态', '用户主动 explore', '长日志/大输出', '模型只做判断']) {
    assert.ok(agents.includes(keyword), `AGENTS-snippet should mention ${keyword}`)
  }

  const taskCard = await readFile(join(assetRoot, 'skills', 'sp-proof', 'templates', 'task-card.md'), 'utf8')
  for (const keyword of ['授权状态', '预算档位', '阶段分配', '预算检查点', '大日志/大输出']) {
    assert.ok(taskCard.includes(keyword), `task-card should mention ${keyword}`)
  }
})

test('defines four task types, session handoff, and input fallback in prompt and sp-proof', async () => {
  const state = createHarness()
  const prompt = state.section.text
  for (const keyword of [
    '任务分四类（实现/排障/方案/合并）',
    '交接包开场',
    '同任务短跟进',
    '输入兜底',
    '重复消息只处理一次',
    '“检查实现”',
  ]) {
    assert.ok(prompt.includes(keyword), `prompt should mention ${keyword}`)
  }

  const listed = await state.provider.list({})
  const proof = listed.candidates.find((candidate) => candidate.name === 'sp-proof')
  const skill = await state.provider.get(proof, {})
  for (const keyword of [
    '## 任务类型与完成标准',
    '## 会话切换与交接',
    '## 输入兜底',
    '## 本地现场约束',
    '## 仓库最小配置',
    '## 效果指标',
    '已尝试但失败的做法',
    '交接包',
  ]) {
    assert.ok(skill.content.includes(keyword), `sp-proof should mention ${keyword}`)
  }

  const handoff = await readFile(join(assetRoot, 'skills', 'sp-proof', 'templates', 'handoff.md'), 'utf8')
  for (const keyword of [
    '任务类型（实现 / 排障 / 方案 / 合并）',
    '工作区',
    '当前分支',
    '任务记录路径',
    '已确认结论',
    '已尝试但失败的做法',
    '约束与禁止事项',
    '未决问题',
    '下一步',
  ]) {
    assert.ok(handoff.includes(keyword), `handoff template should mention ${keyword}`)
  }
})

test('conditions TDD on testable behavior and keeps a fallback path', async () => {
  const state = createHarness()
  const listed = await state.provider.list({})
  const tdd = await state.provider.get(listed.candidates.find((candidate) => candidate.name === 'sp-tdd'), {})
  for (const keyword of [
    '能自动化验证的行为变更',
    '先有失败测试',
    '遗留代码、合并冲突、恢复编译',
    '特征测试',
    '冒烟验证',
    '任务记录中写明',
    '禁止无验证宣称完成',
    '## 替代路径',
  ]) {
    assert.ok(tdd.content.includes(keyword), `sp-tdd should mention ${keyword}`)
  }
  assert.doesNotMatch(tdd.content, /删掉重来/)
})

test('covers “检查实现” in sp-verify and session fields in templates', async () => {
  const state = createHarness()
  const listed = await state.provider.list({})
  const byName = new Map(listed.candidates.map((candidate) => [candidate.name, candidate]))
  const verify = await state.provider.get(byName.get('sp-verify'), {})
  for (const keyword of ['“检查实现”', '任务记录', '通过项', '缺口']) {
    assert.ok(verify.content.includes(keyword), `sp-verify should mention ${keyword}`)
  }

  const agents = await readFile(join(assetRoot, 'skills', 'sp-proof', 'templates', 'AGENTS-snippet.md'), 'utf8')
  for (const keyword of ['任务与会话', '任务分四类', '交接包', '输入兜底', '仓库最小配置与现场']) {
    assert.ok(agents.includes(keyword), `AGENTS-snippet should mention ${keyword}`)
  }

  const taskCard = await readFile(join(assetRoot, 'skills', 'sp-proof', 'templates', 'task-card.md'), 'utf8')
  for (const keyword of ['任务类型', '工作区 / 当前分支', '任务记录路径', '会话（继续当前 / 新开；交接包路径）']) {
    assert.ok(taskCard.includes(keyword), `task-card should mention ${keyword}`)
  }
})
