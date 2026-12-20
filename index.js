/**
 * dsh-proofkit — ProofKit (delivery with evidence) for DeepSeek Harness.
 *
 * Registers:
 *   1. A concise always-on system prompt section named "proofkit".
 *   2. A skills provider ("dsh-proofkit") serving four bundled skills:
 *      sp-proof, sp-debug, sp-tdd, sp-verify (rank 600, source "bundled").
 *
 * No third-party imports: everything uses Node built-ins and the Cordis
 * services injected at runtime (`skills`, `systemPrompt`).
 */
import { readFile } from 'node:fs/promises'
import { isAbsolute, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'proofkit'
export const inject = ['skills', 'systemPrompt']

const SKILL_NAMES = ['sp-proof', 'sp-debug', 'sp-tdd', 'sp-verify']
const BUNDLED_SKILL_RANK = 600
const PROVIDER_NAME = 'dsh-proofkit'
const SECTION_NAME = 'proofkit'
const SECTION_ORDER = 10300
const DEFAULT_ASSET_ROOT = fileURLToPath(new URL('./assets/', import.meta.url))

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/

const PROOFKIT_PROMPT = `<proofkit>
交付有据（ProofKit）常驻工作规则（配合 sp-proof / sp-debug / sp-tdd / sp-verify 技能）：
1. 验收：非平凡任务动手前先写验收标准（一条能跑的命令或一个能点的场景）、范围与非目标、预算；长任务把「目标 / 已确认事实 / 当前假设 / 下一步 / 已改文件 / verify 状态」写入 todo 或笔记，每 5–8 步刷新。
2. 探针：先最小探针验证关键假设与挂载点，再批量实现；原因不明先列 2–3 条候选根因与证伪方式，复现后再改代码。同一错误第二次出现必须写入 AGENTS.md/记忆/skill，禁止第三次试探。
3. 证据：任务清单的 [x] 只能由可复现证据支撑（命令输出、截图、日志、状态查询、规则校验）；推理、未执行的替代、未做的手工步骤都不算。禁止用 replace_all 批量勾选；答不上“哪个输出证明这条”就保留 [ ] 并注明“未实测：缺口”。自动项与手工项分开记录，最终给出“任务→证据”映射。
4. 上下文：只在已消费的大段输出后压缩；压缩内容用纯文本首行“mNNNNN–mNNNNN 标题”+自包含摘要，禁止 JSON 编码；保留用户目标、路径与行号、签名与错误原文、决策及理由、精确值、开放目标与媒体引用；压缩后用 acp_status 核对块数。大文件先定位再读。
5. 变更：进入 apply 前一次性列出工作区外变更目标（profile、全局配置、storage）并预声明/申请审批；变更前备份到带时间戳归档；E2E 优先使用隔离 profile 并在结束后清理；不手写 profile 清单，不凭猜测修改公共接口。
6. 交付：说“完成”前按 sp-verify 取证；最终回复固定三段：已完成（附 verify 原样输出 + 任务→证据映射）、未完成/未验证（逐项缺口与原因）、风险与后续。用户问“现在能用吗”等即时应答问题，先用已有证据直接回答，不因继续探测而拖延或未答。
</proofkit>`

function resolveAssetRoot(config) {
  const root = config?.assetRoot ?? DEFAULT_ASSET_ROOT
  if (typeof root !== 'string' || !isAbsolute(root)) {
    throw new TypeError('dsh-proofkit: config.assetRoot must be an absolute directory path')
  }
  return root
}

function stripQuotes(value) {
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1)
    }
  }
  return value
}

/**
 * Minimal frontmatter reader for the single-line string fields used by these
 * skills (name, description, whenToUse). Keeps the bundle dependency-free.
 */
function parseSkillDocument(raw, expectedName) {
  const match = FRONTMATTER.exec(raw)
  if (!match) throw new Error('missing YAML frontmatter')

  const fields = {}
  for (const line of match[1].split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    fields[line.slice(0, colon).trim()] = stripQuotes(line.slice(colon + 1).trim())
  }

  if (!fields.name) throw new Error('frontmatter is missing "name"')
  if (fields.name !== expectedName) {
    throw new Error(`frontmatter name "${fields.name}" does not match directory "${expectedName}"`)
  }
  if (!fields.description) throw new Error('frontmatter is missing "description"')

  return {
    name: fields.name,
    description: fields.description,
    whenToUse: fields.whenToUse,
    content: match[2].trimStart(),
  }
}

function missingFile(err) {
  return err?.code === 'ENOENT' || err?.code === 'ENOTDIR'
}

async function loadSkill(skillName, assetRoot, signal) {
  const directory = join(assetRoot, 'skills', skillName)
  const locator = join(directory, 'SKILL.md')
  let raw
  try {
    raw = await readFile(locator, { encoding: 'utf8', signal })
  } catch (err) {
    // A missing SKILL.md is a persistent condition; other read errors may be transient.
    if (missingFile(err)) err.persistent = true
    throw err
  }

  let parsed
  try {
    parsed = parseSkillDocument(raw, skillName)
  } catch (err) {
    err.persistent = true
    throw err
  }

  const candidate = {
    name: parsed.name,
    description: parsed.description,
    ...(parsed.whenToUse ? { whenToUse: parsed.whenToUse } : {}),
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'bundled',
    provider: PROVIDER_NAME,
    resourceBase: { kind: 'directory', path: directory.split(sep).join('/') },
    rank: BUNDLED_SKILL_RANK,
    locator,
  }
  return { candidate, content: parsed.content }
}

function toSkillSummary(candidate) {
  const { rank: _rank, locator: _locator, ...summary } = candidate
  return summary
}

export function apply(ctx, config) {
  const assetRoot = resolveAssetRoot(config)

  const warnings = new Map()
  function reportWarning(key, err) {
    const message = `[proofkit] ${key}: ${err?.message ?? String(err)}`
    if (warnings.get(key) === message) return
    warnings.set(key, message)
    const logger = ctx.logger
    if (logger && typeof logger.warn === 'function') logger.warn(message)
    else console.warn(message)
  }

  ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: SECTION_ORDER,
    text: PROOFKIT_PROMPT,
    interpolate: false,
  })

  ctx.skills.registerProvider((control) => ({
    name: PROVIDER_NAME,

    async list(options) {
      const signal = options?.signal
      const candidates = []
      let complete = true
      for (const skillName of SKILL_NAMES) {
        try {
          const loaded = await loadSkill(skillName, assetRoot, signal)
          candidates.push(loaded.candidate)
        } catch (err) {
          if (err?.name === 'AbortError' || signal?.aborted) throw err
          reportWarning(skillName, err)
          if (!err?.persistent) complete = false
        }
      }
      return { candidates, complete }
    },

    async get(candidate, options) {
      const skillName = candidate?.name
      if (typeof skillName !== 'string' || !SKILL_NAMES.includes(skillName)) {
        throw new Error(`unknown bundled skill "${String(skillName)}"`)
      }
      try {
        const loaded = await loadSkill(skillName, assetRoot, options?.signal)
        return { ...toSkillSummary(loaded.candidate), content: loaded.content }
      } catch (err) {
        if (err?.name === 'AbortError' || !err?.persistent) throw err
        reportWarning(skillName, err)
        control.invalidate()
        return undefined
      }
    },
  }))
}
