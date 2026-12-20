import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
