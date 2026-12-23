/**
 * Static package checks for dsh-proofkit.
 * No third-party dependencies: run with `node tools/check-package.mjs`.
 */
import { access, readdir, readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKILL_NAMES = ['sp-proof', 'sp-debug', 'sp-tdd', 'sp-verify']
const MAX_ICON_BYTES = 256 * 1024

const errors = []
let passed = 0

function check(condition, message) {
  if (condition) {
    passed += 1
    return
  }
  errors.push(message)
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

function insideRoot(path) {
  const rel = relative(root, path)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

const manifestPath = join(root, 'package.json')
let manifest
try {
  manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
} catch (err) {
  console.error(`[fail] cannot read/parse package.json: ${err.message}`)
  process.exit(1)
}

check(manifest.name === 'dsh-proofkit', 'package.json name must be "dsh-proofkit"')
check(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifest.version ?? ''), 'package.json version must be semver')
check(manifest.type === 'module', 'package.json type must be "module"')
check(manifest.license === 'MIT', 'package.json license must be MIT')
check(typeof manifest.description === 'string' && manifest.description.length >= 20, 'package.json description is too short')
check(typeof manifest.engines?.dsh === 'string' && manifest.engines.dsh.length > 0, 'package.json engines.dsh is required')
check(isAbsolute(join(root, manifest.main ?? '')) && (await exists(join(root, manifest.main ?? ''))), 'package.json main file must exist')

const exportTargets = Object.entries(manifest.exports ?? {})
check(exportTargets.length > 0, 'package.json exports must not be empty')
for (const [key, target] of exportTargets) {
  check(typeof target === 'string', `exports["${key}"] must be a string`)
  if (typeof target !== 'string') continue
  check(insideRoot(resolve(root, target)), `exports["${key}"] must stay inside the package`)
  if (!target.includes('*') && (await exists(resolve(root, target))) === false) {
    errors.push(`exports["${key}"] target does not exist: ${target}`)
  }
}
check(manifest.exports?.['.'] === `./${String(manifest.main ?? '').replace(/^\.\//, '')}`, 'exports["."] must match main')
check(manifest.exports?.['./package.json'] === './package.json', 'exports must include ./package.json')
check(manifest.exports?.['./cordis.patch.yml'] === './cordis.patch.yml', 'exports must include ./cordis.patch.yml')
check(manifest.exports?.['./icon.svg'] === './icon.svg', 'exports must include ./icon.svg')
check(manifest.exports?.['./locale/*.json'] === './locale/*.json', 'exports must include ./locale/*.json')

const requiredFiles = ['index.js', 'cordis.patch.yml', 'icon.svg', 'locale', 'assets', 'README.md', 'LICENSE']
const files = manifest.files ?? []
for (const entry of requiredFiles) {
  check(files.includes(entry), `package.json files must include "${entry}"`)
  check(await exists(join(root, entry)), `required package entry missing: ${entry}`)
}
check(!files.includes('test') && !files.includes('tools'), 'test/ and tools/ must not be packed')
check(files.some((entry) => entry === 'index.js' || entry === 'lib'), 'files must include the host entry')

check(manifest.dsh?.verifiedAgainst === '0.3.0-rc.2', 'dsh.verifiedAgainst must record the verified DSH version')
check(manifest.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch must point to ./cordis.patch.yml')
check(manifest.dsh?.icon === './icon.svg', 'dsh.icon must point to ./icon.svg')
check(manifest.dsh?.detail === './README.md', 'dsh.detail must point to ./README.md')
check(manifest.scripts?.test === 'node --test test/*.test.js', 'scripts.test must run node:test')
check(manifest.scripts?.check === 'node tools/check-package.mjs', 'scripts.check must run this script')

const patch = await readFile(join(root, 'cordis.patch.yml'), 'utf8')
check(/-?\s*id:\s*proofkit\b/.test(patch), 'cordis.patch.yml must declare id: proofkit')
check(/\bname:\s*dsh-proofkit\b/.test(patch), 'cordis.patch.yml must declare name: dsh-proofkit')

const iconPath = join(root, 'icon.svg')
const iconStats = await stat(iconPath)
const icon = await readFile(iconPath, 'utf8')
check(iconStats.size > 0 && iconStats.size <= MAX_ICON_BYTES, `icon.svg must be <= ${MAX_ICON_BYTES} bytes`)
check(icon.trimStart().startsWith('<svg'), 'icon.svg must be an SVG document')

const localeDir = join(root, 'locale')
const localeFiles = (await readdir(localeDir)).filter((file) => file.endsWith('.json')).sort()
check(localeFiles.includes('zh.json') && localeFiles.includes('en.json'), 'locale must contain zh.json and en.json')
for (const localeFile of localeFiles) {
  let locale
  try {
    locale = JSON.parse(await readFile(join(localeDir, localeFile), 'utf8'))
  } catch (err) {
    errors.push(`locale/${localeFile} is not valid JSON: ${err.message}`)
    continue
  }
  check(typeof locale?.meta?.title === 'string' && locale.meta.title.length > 0, `locale/${localeFile} meta.title is required`)
  check(typeof locale?.meta?.description === 'string' && locale.meta.description.length > 0, `locale/${localeFile} meta.description is required`)
}

const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/
for (const skillName of SKILL_NAMES) {
  const skillPath = join(root, 'assets', 'skills', skillName, 'SKILL.md')
  if (!(await exists(skillPath))) {
    errors.push(`missing bundled skill: assets/skills/${skillName}/SKILL.md`)
    continue
  }
  const raw = await readFile(skillPath, 'utf8')
  check(raw.charCodeAt(0) !== 0xfeff, `skills/${skillName}/SKILL.md must not start with a BOM`)
  const match = frontmatter.exec(raw)
  if (!match) {
    errors.push(`skills/${skillName}/SKILL.md has no YAML frontmatter`)
    continue
  }
  const fields = Object.fromEntries(
    match[1]
      .split(/\r?\n/)
      .map((line) => {
        const colon = line.indexOf(':')
        return colon > 0 ? [line.slice(0, colon).trim(), line.slice(colon + 1).trim()] : null
      })
      .filter(Boolean),
  )
  check(fields.name === skillName, `skills/${skillName}/SKILL.md frontmatter name must be "${skillName}"`)
  check(typeof fields.description === 'string' && fields.description.length >= 10, `skills/${skillName}/SKILL.md description is required`)
  check(match[2].trim().length >= 100, `skills/${skillName}/SKILL.md body is too short`)
  check(!match[2].includes('\uFFFD'), `skills/${skillName}/SKILL.md text contains replacement characters`)
}

for (const template of ['task-card.md', 'handoff.md', 'AGENTS-snippet.md', 'verify-matrix.ps1']) {
  const templatePath = join(root, 'assets', 'skills', 'sp-proof', 'templates', template)
  check(await exists(templatePath), `missing sp-proof template: ${template}`)
}

const entryPath = join(root, manifest.main)
const entrySource = await readFile(entryPath, 'utf8')
const importSpecifiers = [...entrySource.matchAll(/^\s*import\s+(?:[^'"]+?\s+from\s+)?['"]([^'"]+)['"]/gm)].map((match) => match[1])
for (const specifier of importSpecifiers) {
  check(specifier.startsWith('node:') || specifier.startsWith('./') || specifier.startsWith('../'), `host entry must not import third-party packages: ${specifier}`)
}

const entryUrl = pathToFileURL(entryPath).href
const entry = await import(entryUrl)
check(entry.name === 'proofkit', 'host entry must export name = "proofkit"')
check(Array.isArray(entry.inject) && entry.inject.includes('skills') && entry.inject.includes('systemPrompt'), 'host entry must inject skills and systemPrompt')
check(typeof entry.apply === 'function', 'host entry must export apply(ctx, config)')

const license = await readFile(join(root, 'LICENSE'), 'utf8')
check(license.includes('MIT License'), 'LICENSE must contain the MIT license text')
const readme = await readFile(join(root, 'README.md'), 'utf8')
check(readme.includes('dsh plugin'), 'README should document the CLI install path')
check(readme.includes('Add plugin'), 'README should document the desktop plugin page install path')
check(readme.includes('未') && (readme.includes('验证') || readme.includes('限制')), 'README must document what is not verified')
check(readme.includes(`dsh-proofkit-${manifest.version}.tgz`), 'README must reference the current package tarball version')

const legacyPattern = /(process-gates|sp-gates|六门|six[- ]?gate)/i
const legacyFiles = [
  'package.json',
  'index.js',
  'cordis.patch.yml',
  'icon.svg',
  'LICENSE',
  'README.md',
  'locale/zh.json',
  'locale/en.json',
  'assets/skills/sp-proof/SKILL.md',
  'assets/skills/sp-proof/templates/AGENTS-snippet.md',
  'assets/skills/sp-proof/templates/verify-matrix.ps1',
]
for (const relativePath of legacyFiles) {
  const text = await readFile(join(root, relativePath), 'utf8')
  check(!legacyPattern.test(text), `legacy name found in ${relativePath}`)
}
check(!(await exists(join(root, 'assets', 'skills', 'sp-gates'))), 'legacy assets/skills/sp-gates must not exist')

const normalize = (path) => path.split(sep).join('/')
console.log(`root: ${normalize(root)}`)
console.log(`checked: ${passed + errors.length} assertions`)
if (errors.length > 0) {
  for (const message of errors) console.error(`[fail] ${message}`)
  process.exit(1)
}
console.log(`[ok] ${passed}/${passed} checks — package structure OK`)
