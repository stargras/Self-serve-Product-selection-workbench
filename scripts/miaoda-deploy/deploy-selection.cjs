#!/usr/bin/env node
'use strict';

// No runtime dependencies. This program never changes an existing checkout.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const APP_ID = 'app_17jrh3sqy5f';
const BRANCH = 'sprint/default';
const BASE = 'd11f061512c8d692d789ee6c57787f55a7001787';
const BASE_TREE = '96d82e1932a58cbf688bcb8036f1e92e9de173d7';
const CURRENT_SCHEMA = 5;
const CURRENT_BASE = '01d4e4b8ff72f129be494def8990477b2314b118';
const CURRENT_BASE_TREE = 'c56ed2d43f8848ba9650f67041e49fdfc9271d43';
const PUBLISHED_BASELINES = [
  { sha: '23239a0a6d2e83db0082d8c87e56aacb00bb4a20', tree: 'c91c56d021afdedba1581a8d0c10b6467fffd5a1' },
  { sha: BASE, tree: BASE_TREE },
];
const REVIEWED_EDITOR_CHANGES = [
  { platform_path: 'client/src/pages/selection-workbench/interface.ts', published_blob: '2f40a466c864d87fde9bc3a9aa865c73b13d51c8', source_blob: 'bae68b88aeea43f3bf2788f40ef39572e7678a7e' },
  { platform_path: 'client/src/pages/selection-workbench/wizard-state.ts', published_blob: '56a238042d1a1b04c7c74557ecb93d82d61b8811', source_blob: '8011944ae6a1862330ed29c83205f90b9390c1d8' },
  { platform_path: 'package-lock.json', published_blob: 'aafd84fa2e88f0d476e6e0c91d808ba7d486dd90', source_blob: '885d0cb27b8982cabd9d1a47ce89088529faba33' },
  { platform_path: 'package.json', published_blob: '2e12c963b8f3beb5503be39acf8c8d8e5dacda97', source_blob: '88abd8bf096ef854f9d96ff4daf7a8a447365dc4' },
];
function schemaPolicy(schema) {
  if (schema === 4) return { baseSha: BASE, baseTree: BASE_TREE, publishedBaselines: PUBLISHED_BASELINES, reviewedEditorChanges: REVIEWED_EDITOR_CHANGES };
  if (schema === CURRENT_SCHEMA) return { baseSha: CURRENT_BASE, baseTree: CURRENT_BASE_TREE, publishedBaselines: [{ sha: CURRENT_BASE, tree: CURRENT_BASE_TREE }], reviewedEditorChanges: [] };
  return null;
}
// Replaced with the final manifest's SHA-256 only after the source and checks are frozen.
const MANIFEST_SHA256 = '__MANIFEST_SHA256__';
const MINIMUM_TESTS = 143;
const REASON = '发布今日选品推荐工作台：排行推荐、小盘细筛与单品报告';
const CURRENT_REASON = '修复采集入口、类目选择与推荐大盘自动载入';
// Git stores this harmless alias, not the actual URL returned by credential-init.
const REMOTE_ALIAS = 'https://miaoda.invalid/selection-deploy-origin.git';

class Stop extends Error {
  constructor(message, code = 2) { super(message); this.exitCode = code; }
}
function hash(data, algorithm = 'sha256') { return crypto.createHash(algorithm).update(data).digest('hex'); }
function gitBlob(data) { return hash(Buffer.concat([Buffer.from(`blob ${data.length}\0`), data]), 'sha1'); }
function readJSON(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function shellQuote(value) { return "'" + String(value).replace(/'/g, "'\\''") + "'"; }
function safeHttps(value) {
  if (typeof value !== 'string' || /[\u0000-\u0020\u007f]/.test(value)) return null;
  try { const u = new URL(value); return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password ? value : null; }
  catch { return null; }
}
function redact(value, secrets = []) {
  let text = String(value ?? '');
  for (const secret of secrets.filter(Boolean).sort((a, b) => b.length - a.length)) text = text.split(secret).join('[已隐藏]');
  return text.replace(/https?:\/\/[^\s<>"']+/gi, '[URL已隐藏]')
    .replace(/((?:access[_-]?token|refresh[_-]?token|authorization|password|secret)\s*[:=]\s*)[^\s,;]+/gi, '$1[已隐藏]');
}
function testFailureSummary(stdout, stderr) {
  const lines = String(stdout ?? '').split('\n'), blocks = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*not ok\b/.test(lines[i])) continue;
    let start = i;
    // Node reports a failed test module's import exception in preceding TAP comments.
    while (start > 0 && i - start < 70 && /^\s*(?:#|$)/.test(lines[start - 1])) start--;
    const details = [lines.slice(start, i + 1).join('\n').slice(-6000)];
    for (let j = i + 1; j < lines.length; j++) {
      if (/^\s*(?:\.\.\.|(?:not )?ok\s+\d+|# Subtest:|1\.\.\d+)/.test(lines[j])) break;
      const field = lines[j].match(/^(\s+)(?:error|location|failureType|code|stack|cause|exitCode|signal):/);
      if (!field) continue;
      const fieldLines = [lines[j]], indent = field[1].length;
      while (j + 1 < lines.length && lines[j + 1].trim() && /^\s*/.exec(lines[j + 1])[0].length > indent) fieldLines.push(lines[++j]);
      const text = fieldLines.join('\n');
      details.push(text.length <= 3000 ? text : text.slice(0, 2200) + '\n  …（完整内容见日志）\n' + text.slice(-800));
    }
    blocks.push(details.join('\n'));
  }
  if (!blocks.length) return [stdout, stderr].filter(Boolean).join('\n').slice(-6000);
  return blocks.slice(0, 6).join('\n\n').slice(0, 18000) + (blocks.length > 6 ? `\n另有 ${blocks.length - 6} 个失败条目，见完整日志。` : '');
}
function cliErrorFields(payload) {
  const error = payload?.error;
  if (!error || typeof error !== 'object') return {};
  return Object.fromEntries(['type', 'subtype', 'code', 'message', 'hint'].filter(key => ['string', 'number'].includes(typeof error[key])).map(key => [key, String(error[key]).slice(0, 4000)]));
}
function parseCliFailure(raw) {
  try { return cliErrorFields(JSON.parse(String(raw).trim())); } catch { return {}; }
}
function cliFailureMessage(fields) { return Object.entries(fields).map(([key, value]) => `${key}: ${redact(value)}`).join('\n'); }
function parseJsonEnvelope(text) {
  // Preserve int64 release IDs before JSON.parse rounds them to Number.
  const preserved = String(text).replace(/("release_id"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"');
  let data;
  try { data = JSON.parse(preserved.trim()); } catch { throw new Stop('CLI 未返回完整 JSON；已停止，未输出原始响应。'); }
  if (data?.ok !== true || data.code !== undefined && ![0, '0'].includes(data.code)) {
    const error = new Stop(`CLI 未确认成功。${cliFailureMessage(cliErrorFields(data))}`);
    error.cliError = cliErrorFields(data); throw error;
  }
  return data;
}
function releaseDetails(payload) {
  const data = payload?.data ?? payload;
  const r = data?.release ?? data;
  if (!r || typeof r !== 'object') throw new Stop('发布响应结构无法识别。');
  const id = r.release_id;
  if (id !== undefined && (typeof id !== 'string' || !/^\d+$/.test(id))) throw new Stop('发布 ID 无法无损读取；不得创建另一轮发布。');
  return r;
}
function decideRelease(r, expectedCommit) {
  const status = String(r.status ?? 'unknown');
  if (status === 'finished') {
    if (typeof r.commit_id !== 'string' || r.commit_id.toLowerCase() !== expectedCommit.toLowerCase()) return { kind: 'unverified', status };
    return { kind: 'finished', status, onlineUrl: safeHttps(r.online_url) };
  }
  if (status === 'failed') return { kind: 'failed', status };
  if (r.current_node_info?.current_status === 'PENDING') return { kind: 'approval', status, approvalUrl: safeHttps(r.current_node_info?.result?.approval_url) };
  if (status === 'publishing') return { kind: 'poll', status };
  return { kind: 'stop', status };
}
function parseArgs(argv) {
  const o = { prepareOnly: false, resume: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--prepare-only') o.prepareOnly = true;
    else if (argv[i] === '--resume' && argv[i + 1]) o.resume = argv[++i];
    else if (['--help', '-h'].includes(argv[i])) o.help = true;
    else throw new Stop(`未知参数：${argv[i]}。请使用 --help。`);
  }
  return o;
}
function expectedPlatformHead(state, baseSha = BASE) {
  if (state.baseSha !== baseSha || !/^[a-f0-9]{40}$/.test(state.platformBaseCommit ?? '')) throw new Stop(`当前现场不基于已审核的妙搭版本 ${baseSha}，停止。`);
  if (['cloned', 'prepared', 'verified'].includes(state.phase)) return state.platformBaseCommit;
  if (['committed', 'push_requested', 'pushed'].includes(state.phase) && /^[a-f0-9]{40}$/.test(state.expectedCommit ?? '')) return state.expectedCommit;
  throw new Stop('无法确定当前阶段应有的妙搭提交，停止。');
}
function help() {
  return `选品工作台定向部署（应用 ${APP_ID}）\n\n` +
    '用法：node deploy-selection.cjs [--prepare-only] [--resume <运行目录>]\n\n' +
    '默认：核对妙搭开发分支为已审核基准（或同内容的合并提交），新建隔离副本，迁移清单内文件，\n' +
    '安装锁定依赖（不执行安装脚本）、类型检查、运行清单规定数量的全部测试、构建、提交并推送 sprint/default，\n' +
    '随后创建一次发布，核对同一 release_id 的 finished 和 commit_id。\n' +
    '--prepare-only：只拉取和应用已审核补丁，不安装依赖、不提交、不推送、不发版。\n' +
    '--resume：从已保存现场继续；已有 release_id 时只查询同一发布。\n' +
    '若发布请求结果不明且没有 release_id，将停止，绝不自动重复创建发布。\n' +
    '未知代码差异会导出仅含目标源码与安全元数据的诊断并停止，不自动三方合并。\n' +
    '校验失败、远端并发修改或审批等待都会保留现场并停止。\n' +
    '不会修改用户已有仓库，不会推送 main，不会强推，不会代替审批负责人审批。\n' +
    '需要已登录且可访问目标应用的 lark-cli、Git、npm 和 Node >=22.18。\n' +
    `新包发布理由：${CURRENT_REASON}\n历史 schema 4 包保留理由：${REASON}\n`;
}
function allowedBusinessPath(value) {
  return typeof value === 'string' && !value.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.')) &&
    /^(?:client\/src\/pages\/selection-workbench\/[a-zA-Z0-9_./-]+\.(?:ts|tsx|css)|tests\/(?:collector|selection-rules)\/[a-zA-Z0-9_./-]+\.(?:ts|mjs|cjs))$/.test(value);
}
function allowedPatchPath(value) { return value === 'package-lock.json' || allowedBusinessPath(value); }
function sameRecords(actual, expected, keys, sortKey) {
  const canonical = values => JSON.stringify(values.map(value => Object.fromEntries(keys.map(key => [key, value?.[key]]))).sort((a, b) => String(a[sortKey]).localeCompare(String(b[sortKey]))));
  return Array.isArray(actual) && actual.length === expected.length && canonical(actual) === canonical(expected);
}
function loadBundle(dir, expectedManifestHash = MANIFEST_SHA256) {
  const rawManifest = fs.readFileSync(path.join(dir, 'manifest.json'));
  if (!/^[a-f0-9]{64}$/.test(expectedManifestHash) || hash(rawManifest) !== expectedManifestHash) throw new Stop('部署清单尚未冻结或指纹不匹配，不能执行。');
  const manifest = JSON.parse(rawManifest.toString('utf8'));
  const policy = schemaPolicy(manifest.schema);
  if (!policy || manifest.appId !== APP_ID || manifest.baseSha !== policy.baseSha || manifest.baseTree !== policy.baseTree) throw new Stop('部署包应用或妙搭基准不匹配；请使用新版部署包和新的运行目录。');
  if (!sameRecords(manifest.publishedBaselines, policy.publishedBaselines, ['sha', 'tree'], 'sha') || !sameRecords(manifest.reviewedEditorChanges, policy.reviewedEditorChanges, ['platform_path', 'published_blob', 'source_blob'], 'platform_path')) throw new Stop('已审核发布基线或编辑器变更指纹不匹配。');
  if (!/^[a-f0-9]{40}$/.test(manifest.githubHeadSha ?? '') || !/^[a-f0-9]{64}$/.test(manifest.patchSha256 ?? '') || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.patch$/.test(manifest.patchFile ?? '')) throw new Stop('部署清单包含非法提交或补丁标识。');
  if (!Number.isInteger(manifest.minimumTests) || manifest.minimumTests < MINIMUM_TESTS || manifest.minimumTests > 10000) throw new Stop('部署清单的测试门槛无效。');
  const files = manifest.files;
  if (!Array.isArray(files) || !files.length || files.length > 100 || new Set(files.map(f => f.platform_path)).size !== files.length) throw new Stop('部署包文件范围无效。');
  const patchFile = path.join(dir, manifest.patchFile);
  const patch = fs.readFileSync(patchFile);
  if (hash(patch) !== manifest.patchSha256) throw new Stop('补丁校验失败。');
  for (const f of files) {
    if (!allowedPatchPath(f.platform_path) || f.path !== `application/${f.platform_path}` || !/^[a-f0-9]{40}$/.test(f.head_blob)) throw new Stop('部署清单包含非法路径或指纹。');
    if (f.status === 'modified' ? !/^[a-f0-9]{40}$/.test(f.base_blob ?? '') : f.status !== 'added' || f.base_blob) throw new Stop('不支持的补丁文件操作。');
    const editorChange = manifest.reviewedEditorChanges.find(change => change.platform_path === f.platform_path);
    if (editorChange && (f.status !== 'modified' || f.base_blob !== editorChange.source_blob)) throw new Stop('补丁底稿未使用已审核的编辑器版本。');
  }
  const paths = files.map(f => f.platform_path).sort();
  const sections = patch.toString('utf8').split(/(?=^diff --git )/m).filter(Boolean);
  const patchPaths = sections.map(section => {
    const match = section.match(/^diff --git a\/application\/(\S+) b\/application\/\1\n/);
    if (!match || !paths.includes(match[1]) || /^(?:deleted file mode|old mode|new mode|rename from|rename to|GIT binary patch)/m.test(section)) throw new Stop('补丁段超出已审核业务范围。');
    const addedMode = section.match(/^new file mode ([0-7]{6})$/m);
    if ((files.find(file => file.platform_path === match[1]).status === 'added') !== !!addedMode || addedMode && addedMode[1] !== '100644') throw new Stop('补丁新增文件必须使用普通非执行文件模式 100644。');
    return match[1];
  }).sort();
  if (JSON.stringify(patchPaths) !== JSON.stringify(paths)) throw new Stop('补丁文件与审核清单不一致。');
  return { dir, manifest, manifestSha256: expectedManifestHash, files, paths, patchFile, patch };
}

function runProcess(executable, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd: options.cwd, env: options.env ?? process.env, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    const chunks = { stdout: [], stderr: [] }; let size = 0; let timedOut = false; let killTimer;
    const terminate = () => { child.kill('SIGTERM'); killTimer ??= setTimeout(() => child.kill('SIGKILL'), 5000); };
    const timer = setTimeout(() => { timedOut = true; terminate(); }, options.timeout ?? 120000);
    for (const stream of ['stdout', 'stderr']) child[stream].on('data', chunk => {
      size += chunk.length;
      if (size > 32 * 1024 * 1024) terminate(); else chunks[stream].push(chunk);
    });
    child.on('error', error => { clearTimeout(timer); clearTimeout(killTimer); reject(new Stop(`${executable} 无法启动（${error.code ?? '未知原因'}）。`)); });
    child.on('close', code => {
      clearTimeout(timer); clearTimeout(killTimer);
      resolve({ code: timedOut ? 124 : code ?? 1, stdout: Buffer.concat(chunks.stdout).toString(), stderr: Buffer.concat(chunks.stderr).toString() });
    });
    child.stdin.end(options.input);
  });
}

class Deployment {
  constructor(bundle, options, deps = {}) {
    this.bundle = bundle; this.options = options;
    this.paths = bundle.files.map(f => f.platform_path).sort();
    this.baseSha = bundle.manifest.baseSha;
    this.reason = bundle.manifest.schema === CURRENT_SCHEMA ? CURRENT_REASON : REASON;
    this.runCommand = deps.runCommand ?? runProcess;
    this.sleep = deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
    this.now = deps.now ?? (() => Date.now());
    this.print = deps.log ?? console.log;
    this.secrets = []; this.remoteEnv = {}; this.state = null; this.runDir = null;
  }
  log(message) {
    const safe = redact(message, this.secrets);
    this.print(safe);
    if (this.runDir) fs.appendFileSync(path.join(this.runDir, 'deployment.log'), `${new Date(this.now()).toISOString()} ${safe}\n`, { mode: 0o600 });
  }
  save(changes = {}) {
    Object.assign(this.state, changes, { updatedAt: new Date(this.now()).toISOString() });
    const file = path.join(this.runDir, 'state.json'); const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.state, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(temp, file);
  }
  async command(label, executable, args, options = {}) {
    if (options.captureTestLog && (options.sensitive || executable !== process.execPath || !args.includes('--test'))) throw new Stop('完整诊断日志仅允许非敏感 Node 回归测试命令，禁止用于 CLI 或 Git。');
    this.log(label);
    const pulse = setInterval(() => this.log(`${label}：仍在执行…`), 30000);
    let result;
    try { result = await this.runCommand(executable, args, { cwd: this.repo && fs.existsSync(this.repo) ? this.repo : this.runDir, env: { ...process.env, ...this.remoteEnv, GIT_TERMINAL_PROMPT: '0' }, ...options }); }
    finally { clearInterval(pulse); }
    let diagnosticFile;
    if (options.captureTestLog) {
      if (!this.runDir) throw new Stop('缺少隔离运行目录，无法安全保存测试诊断日志。');
      diagnosticFile = path.join(this.runDir, `application-tests-${this.now()}-${crypto.randomBytes(4).toString('hex')}.log`);
      const output = `Node ${process.versions.node}\nExit ${result.code}\n\nSTDOUT\n${result.stdout ?? ''}\n\nSTDERR\n${result.stderr ?? ''}\n`;
      fs.writeFileSync(diagnosticFile, redact(output, this.secrets), { mode: 0o600, flag: 'wx' });
      this.lastTestLogFile = diagnosticFile;
      this.log(`完整测试日志（已隐藏敏感值）：${diagnosticFile}`);
    }
    if (result.code !== 0) {
      const fields = options.sensitive ? { ...parseCliFailure(result.stdout), ...parseCliFailure(result.stderr) } : {};
      const details = options.sensitive ? cliFailureMessage(fields) : options.captureTestLog ? redact(testFailureSummary(result.stdout, result.stderr), this.secrets) : redact(result.stderr || result.stdout, this.secrets).slice(-6000);
      const error = new Stop(`${label}失败（exit ${result.code}）。${details ? '\n' + details : ''}${diagnosticFile ? `\n完整测试日志：${diagnosticFile}` : ''}`);
      error.commandExitCode = result.code;
      error.cliError = fields;
      if (diagnosticFile) error.diagnosticFile = diagnosticFile;
      error.gitAuthenticationFailure = executable === 'git' && /authentication failed|(?:HTTP|error|returned)[^\n]*(?:401|403)|could not read (?:Username|Password)|credential helper|token[^\n]*expired/i.test(result.stderr || result.stdout);
      throw error;
    }
    if (options.logOutput && !options.sensitive) this.log((result.stdout + '\n' + result.stderr).slice(-24000));
    return result.stdout;
  }
  async cli(command, extra = []) {
    const raw = await this.command(`妙搭 ${command}`, 'lark-cli', ['apps', command, '--as', 'user', '--app-id', APP_ID, ...extra, '--format', 'json'], { sensitive: true, timeout: 120000 });
    return parseJsonEnvelope(raw);
  }
  async credentials() {
    const response = await this.cli('+git-credential-init');
    const data = response.data ?? response;
    if (typeof data.repository_url !== 'string' || !/^https:\/\//.test(data.repository_url)) throw new Stop('凭据响应没有可用 HTTPS 仓库地址。');
    this.secrets.push(data.repository_url);
    try { const u = new URL(data.repository_url); this.secrets.push(u.username, u.password); } catch { throw new Stop('仓库地址无法解析。'); }
    for (const key of ['commit_author_name', 'commit_author_email']) {
      if (typeof data[key] !== 'string' || !data[key].trim() || /[\r\n\0]/.test(data[key])) throw new Stop('凭据响应缺少有效提交身份。');
    }
    // URL rewrite is process-scoped. It is never written to logs/state/.git/config.
    this.remoteEnv = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${data.repository_url}.insteadOf`, GIT_CONFIG_VALUE_0: REMOTE_ALIAS };
    return { name: data.commit_author_name, email: data.commit_author_email };
  }
  async git(args, label = '检查隔离 Git 工作副本', options = {}) {
    try { return await this.command(label, 'git', args, options); }
    catch (error) {
      if (!['clone', 'fetch', 'push', 'ls-remote'].includes(args[0]) || !error.gitAuthenticationFailure) throw error;
      this.log('Git认证失效，重新初始化同一应用凭据后仅重试原Git操作一次。');
      await this.credentials();
      return this.command(label, 'git', args, options);
    }
  }
  async remoteHead() {
    const output = await this.git(['ls-remote', 'origin', `refs/heads/${BRANCH}`], '检查妙搭开发分支最新提交');
    const lines = output.trim().split('\n');
    if (lines.length !== 1 || !/^[a-f0-9]{40}\s+refs\/heads\/sprint\/default$/.test(lines[0])) throw new Stop('无法唯一确定妙搭开发分支提交。');
    return lines[0].split(/\s+/)[0];
  }
  async baselineTree() {
    if (this.reviewedBaseTree) return this.reviewedBaseTree;
    let tree;
    try { tree = (await this.git(['rev-parse', `${this.baseSha}^{tree}`], '核对已审核妙搭基准树')).trim(); }
    catch {
      await this.git(['fetch', '--no-tags', 'origin', this.baseSha], '读取已审核妙搭基准提交');
      tree = (await this.git(['rev-parse', `${this.baseSha}^{tree}`], '核对已审核妙搭基准树')).trim();
    }
    if (!/^[a-f0-9]{40}$/.test(tree) || tree !== this.bundle.manifest.baseTree) throw new Stop('已审核妙搭基准提交与固定内容树不匹配。');
    this.reviewedBaseTree = tree;
    return tree;
  }
  async assertReviewedBaselines() {
    if (this.reviewedBaselinesChecked) return;
    await this.baselineTree();
    for (const baseline of this.bundle.manifest.publishedBaselines) {
      let tree;
      try { tree = (await this.git(['rev-parse', `${baseline.sha}^{tree}`], '核对已审核发布基线对象')).trim(); }
      catch {
        await this.git(['fetch', '--no-tags', 'origin', baseline.sha], '读取固定的已审核发布基线');
        tree = (await this.git(['rev-parse', `${baseline.sha}^{tree}`])).trim();
      }
      if (tree !== baseline.tree) throw new Stop('固定发布基线提交与已审核内容树不匹配。');
      for (const change of this.bundle.manifest.reviewedEditorChanges) {
        const expected = baseline.sha === this.baseSha ? change.source_blob : change.published_blob;
        if ((await this.git(['rev-parse', `${baseline.sha}:${change.platform_path}`])).trim() !== expected) throw new Stop(`已审核编辑器变更的原始指纹不匹配：${change.platform_path}`);
      }
    }
    const previous = this.bundle.manifest.publishedBaselines.find(baseline => baseline.sha !== this.baseSha);
    if (previous) {
      const changed = (await this.git(['diff', '--no-renames', '--name-only', '-z', previous.sha, this.baseSha], '核对完整已审核编辑器变更范围')).split('\0').filter(Boolean).sort();
      const expected = this.bundle.manifest.reviewedEditorChanges.map(change => change.platform_path).sort();
      if (JSON.stringify(changed) !== JSON.stringify(expected)) throw new Stop('两份已审核基线之间存在清单以外的编辑器差异。');
    } else if (this.bundle.manifest.publishedBaselines.length !== 1 || this.bundle.manifest.publishedBaselines[0].sha !== this.baseSha || this.bundle.manifest.reviewedEditorChanges.length) {
      throw new Stop('单一发布基线不能继承额外编辑器变更。');
    }
    this.reviewedBaselinesChecked = true;
  }
  async exportDriftDiagnostic(reason, observedSha) {
    if (!/^[a-f0-9]{40}$/.test(observedSha ?? '')) throw new Stop('无法安全读取发生差异的提交。');
    const tree = (await this.git(['rev-parse', `${observedSha}^{tree}`], '读取差异提交元数据')).trim();
    const parents = (await this.git(['rev-list', '--parents', '-n', '1', observedSha], '读取差异提交父节点')).trim().split(/\s+/).slice(1);
    let changedPaths = null;
    try { changedPaths = (await this.git(['diff', '--no-renames', '--name-only', '-z', this.baseSha, observedSha], '记录差异文件路径')).split('\0').filter(Boolean); } catch { /* Baseline may be unavailable; retain safe observed source. */ }
    // These three files can explain editor changes outside the migration patch.
    // Export them only when changed, without widening any apply/publish scope.
    const supplementalPaths = ['client/src/pages/selection-workbench/wizard-state.ts', 'package.json', 'package-lock.json']
      .filter(p => !this.paths.includes(p) && changedPaths?.includes(p));
    const exportPaths = [...this.paths, ...supplementalPaths];
    const raw = await this.git(['ls-tree', '-r', '-z', observedSha, '--', ...exportPaths], '导出目标及已变更允许清单文件');
    const entries = raw.split('\0').filter(Boolean).map(line => {
      const match = line.match(/^(\d{6}) (\w+) ([a-f0-9]{40})\t([\s\S]+)$/);
      if (!match || !exportPaths.includes(match[4]) || !(this.paths.includes(match[4]) && allowedPatchPath(match[4]) || supplementalPaths.includes(match[4]))) throw new Stop('诊断文件超出目标业务范围。');
      return { mode: match[1], type: match[2], blob: match[3], path: match[4] };
    });
    const files = {};
    for (const entry of entries) {
      if (entry.type === 'blob' && ['100644', '100755'].includes(entry.mode)) {
        files[entry.path] = await this.git(['show', `${observedSha}:${entry.path}`], `读取目标源码 ${entry.path}`);
      }
    }
    const diagnostic = { schema: 1, appId: APP_ID, branch: BRANCH, reason, baseSha: this.baseSha, observedSha, observedTree: tree, parents, changedPaths, targetEntries: entries.filter(e => this.paths.includes(e.path)), supplementalEntries: entries.filter(e => supplementalPaths.includes(e.path)), missingTargets: this.paths.filter(p => !entries.some(e => e.path === p)), missingSupplemental: supplementalPaths.filter(p => !entries.some(e => e.path === p)), files };
    const file = path.join(this.runDir, `platform-diagnostic-${this.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(diagnostic, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    this.save({ diagnosticFile: file, driftReason: reason });
    this.log(`已导出目标源码诊断：${file}。未包含环境文件、Git凭据或远端地址。`);
    return file;
  }
  async stopForDrift(reason, observedSha) {
    const file = await this.exportDriftDiagnostic(reason, observedSha);
    throw new Stop(`${reason}。已停止后续自动修改和发布，请提供诊断文件以核对：${file}`);
  }
  async stopForRemoteDrift(reason) {
    await this.git(['fetch', '--no-tags', 'origin', BRANCH], '只读获取发生变化的妙搭开发分支');
    return this.stopForDrift(reason, (await this.git(['rev-parse', 'FETCH_HEAD'])).trim());
  }
  async assertAcceptedBase(observedSha) {
    if (!/^[a-f0-9]{40}$/.test(observedSha ?? '')) throw new Stop('缺少有效的妙搭基准提交。');
    let baselineTree;
    try { baselineTree = await this.baselineTree(); }
    catch { return this.stopForDrift('无法读取已审核妙搭基准', observedSha); }
    const observedTree = (await this.git(['rev-parse', `${observedSha}^{tree}`], '核对当前妙搭完整源码树')).trim();
    const parents = (await this.git(['rev-list', '--parents', '-n', '1', observedSha], '核对当前提交是否为合并提交')).trim().split(/\s+/).slice(1);
    if (observedSha !== this.baseSha && (observedTree !== baselineTree || parents.length < 2)) return this.stopForDrift('妙搭开发分支存在未审核的版本差异', observedSha);
    if (observedTree !== baselineTree) return this.stopForDrift('妙搭基准内容指纹不一致', observedSha);
    this.save({ acceptedBaseTree: baselineTree, acceptedBaseKind: observedSha === this.baseSha ? 'exact' : 'same-tree-merge' });
  }
  async assertPublicationScope() {
    await this.assertReviewedBaselines();
    const output = (await this.git(['ls-remote', '--heads', 'origin', 'refs/heads/main'], '检查妙搭已发布分支')).trim();
    if (!output) return this.stopForDrift('未找到妙搭已发布快照，无法确认上线范围', (await this.git(['rev-parse', 'HEAD'])).trim());
    if (!/^[a-f0-9]{40}\s+refs\/heads\/main$/.test(output)) throw new Stop('无法确认妙搭 main 发布快照，停止。');
    await this.git(['fetch', '--no-tags', 'origin', 'refs/heads/main:refs/remotes/origin/main'], '读取妙搭当前发布快照');
    const publishedSha = (await this.git(['rev-parse', 'refs/remotes/origin/main'])).trim();
    const publishedTree = (await this.git(['rev-parse', 'refs/remotes/origin/main^{tree}'])).trim();
    const publishedBaseline = this.bundle.manifest.publishedBaselines.find(baseline => baseline.tree === publishedTree);
    if (!publishedBaseline) return this.stopForDrift('妙搭已发布内容已偏离本包固定的审核发布基准', publishedSha);
    const sourceChanges = (await this.git(['diff', '--no-renames', '--name-only', '-z', this.baseSha, 'HEAD'])).split('\0').filter(Boolean);
    const patchByPath = new Map(this.bundle.files.map(file => [file.platform_path, file]));
    const editorByPath = new Map(this.bundle.manifest.reviewedEditorChanges.map(change => [change.platform_path, change]));
    const currentMatches = async (file, blob) => { const entry = await this.treeEntry('HEAD', file); return entry?.blob === blob && entry.mode === await this.expectedFileMode(file); };
    for (const file of sourceChanges) {
      const patch = patchByPath.get(file);
      if (!patch || !await currentMatches(file, patch.head_blob)) return this.stopForDrift(`当前提交相对迁移底稿出现未审核路径、内容或文件模式：${file}`, (await this.git(['rev-parse', 'HEAD'])).trim());
    }
    const files = (await this.git(['diff', '--no-renames', '--name-only', '-z', 'refs/remotes/origin/main', 'HEAD'])).split('\0').filter(Boolean);
    const extra = files.filter(file => !patchByPath.has(file) && !editorByPath.has(file));
    this.save({ platformPublishedCommit: publishedSha, platformPublishedBaseline: publishedBaseline.sha, unpublishedFiles: files });
    if (extra.length) return this.stopForDrift(`妙搭开发分支包含目标范围外未审核改动：${extra.join('、')}`, (await this.git(['rev-parse', 'HEAD'])).trim());
    const finalCommit = ['committed', 'push_requested', 'pushed'].includes(this.state.phase);
    for (const file of new Set([...files, ...editorByPath.keys(), ...(finalCommit ? patchByPath.keys() : [])])) {
      const patch = patchByPath.get(file), editor = editorByPath.get(file);
      const expected = patch && (finalCommit || sourceChanges.includes(file)) ? patch.head_blob : editor?.source_blob ?? patch?.base_blob;
      if (!expected || !await currentMatches(file, expected)) return this.stopForDrift(`待发布文件不符合已审核最终内容或模式：${file}`, (await this.git(['rev-parse', 'HEAD'])).trim());
    }
  }
  initRun() {
    const runs = path.join(this.bundle.dir, 'runs'); fs.mkdirSync(runs, { recursive: true, mode: 0o700 });
    this.bundleLockFile = path.join(runs, '.runner.lock');
    try { this.bundleLockFd = fs.openSync(this.bundleLockFile, 'wx', 0o600); fs.writeFileSync(this.bundleLockFd, String(process.pid)); }
    catch { throw new Stop('本部署包已有运行进程或遗留锁 runs/.runner.lock。请先确认没有其他部署进程；不要同时运行。'); }
    if (this.options.resume) {
      this.runDir = fs.realpathSync(path.resolve(this.options.resume));
      if (path.dirname(this.runDir) !== fs.realpathSync(runs)) throw new Stop('--resume 必须指向本部署包 runs/ 中的隔离运行目录。');
      const candidate = readJSON(path.join(this.runDir, 'state.json'));
      if (candidate.schema !== this.bundle.manifest.schema || candidate.appId !== APP_ID || candidate.baseSha !== this.baseSha || candidate.manifestSha256 !== this.bundle.manifestSha256 || candidate.patchSha256 !== this.bundle.manifest.patchSha256 || candidate.target !== this.bundle.manifest.githubHeadSha) throw new Stop('旧运行现场与新版部署包不匹配。请使用新部署包和新的运行目录，不要继续旧 checkpoint。');
      this.state = candidate;
    } else {
      const existing = fs.readdirSync(runs).map(name => path.join(runs, name)).filter(dir => fs.existsSync(path.join(dir, 'state.json')));
      const obsolete = existing.some(dir => {
        try { const state = readJSON(path.join(dir, 'state.json')); return state.schema !== this.bundle.manifest.schema || state.appId !== APP_ID || state.baseSha !== this.baseSha || state.manifestSha256 !== this.bundle.manifestSha256 || state.patchSha256 !== this.bundle.manifest.patchSha256 || state.target !== this.bundle.manifest.githubHeadSha; }
        catch { return true; }
      });
      if (obsolete) throw new Stop('当前目录包含旧版或不匹配的运行现场。请将新部署包解压到新的独立文件夹再运行，不要继续旧 checkpoint。');
      if (existing.length) throw new Stop(`已有运行现场，防止重复发布，请使用 --resume 指定目录：\n${existing.join('\n')}`);
      this.runDir = fs.mkdtempSync(path.join(runs, 'deploy-')); fs.chmodSync(this.runDir, 0o700);
      this.state = { schema: this.bundle.manifest.schema, appId: APP_ID, baseSha: this.baseSha, target: this.bundle.manifest.githubHeadSha, manifestSha256: this.bundle.manifestSha256, patchSha256: this.bundle.manifest.patchSha256, branch: BRANCH, phase: 'created', createdAt: new Date(this.now()).toISOString() };
      this.save();
    }
    this.repo = path.join(this.runDir, 'repo');
    this.lockFile = path.join(this.runDir, 'run.lock');
    try { this.lockFd = fs.openSync(this.lockFile, 'wx', 0o600); fs.writeFileSync(this.lockFd, String(process.pid)); }
    catch { throw new Stop('运行现场已锁定。请先确认没有另一部署进程；不要同时运行。'); }
    this.log(`隔离运行目录：${this.runDir}`);
  }
  close() {
    if (this.lockFd !== undefined) { fs.closeSync(this.lockFd); fs.unlinkSync(this.lockFile); this.lockFd = undefined; }
    if (this.bundleLockFd !== undefined) { fs.closeSync(this.bundleLockFd); fs.unlinkSync(this.bundleLockFile); this.bundleLockFd = undefined; }
  }
  async treeEntry(ref, file) {
    const raw = await this.git(['ls-tree', '-z', ref, '--', file]);
    if (!raw) return null;
    const match = raw.match(/^(100644|100755) blob ([a-f0-9]{40})\t([^\0]+)\0$/);
    if (!match || match[3] !== file) throw new Stop(`目标文件不是已审核普通文件：${file}`);
    return { mode: match[1], blob: match[2] };
  }
  async expectedFileMode(file) {
    this.sourceModes ??= new Map();
    if (!this.sourceModes.has(file)) {
      const patch = this.bundle.files.find(entry => entry.platform_path === file);
      const mode = patch?.status === 'added' ? '100644' : (await this.treeEntry(this.baseSha, file))?.mode;
      if (!mode) throw new Stop(`缺少目标文件的已审核模式：${file}`);
      this.sourceModes.set(file, mode);
    }
    return this.sourceModes.get(file);
  }
  async assertScope() {
    const staged = await this.git(['diff', '--no-renames', '--cached', '--name-only', '-z']);
    const unstaged = await this.git(['diff', '--no-renames', '--name-only', '-z']);
    const untracked = await this.git(['ls-files', '--others', '--exclude-standard', '-z']);
    const names = [...new Set((staged + unstaged + untracked).split('\0').filter(Boolean))];
    const extra = names.filter(name => !this.paths.includes(name));
    if (extra.length) throw new Stop(`存在补丁范围外的工作区改动，未提交：${extra.join('、')}`);
  }
  recordGuides() {
    const guides = ['AGENTS.md', '.agents/skills/plugin-guide/SKILL.md'].filter(p => fs.existsSync(path.join(this.repo, p)));
    this.save({ guideFiles: guides.map(p => ({ path: p, sha256: hash(fs.readFileSync(path.join(this.repo, p))) })) });
    if (guides.length) this.log(`保留现有工程指引：${guides.join('、')}；本次未新增插件配置。`);
  }
  async assertVerifiedContent(checkCommit = false) {
    if (!Array.isArray(this.state.mergedFiles) || this.state.mergedFiles.length !== this.paths.length) throw new Stop('缺少完整的已验证源码指纹。');
    if (JSON.stringify(this.state.mergedFiles.map(f => f.path).sort()) !== JSON.stringify(this.paths) || this.state.mergedFiles.some(f => this.bundle.files.find(item => item.platform_path === f.path)?.head_blob !== f.blob)) throw new Stop('运行现场的源码指纹与冻结清单不一致。');
    if ((await this.git(['diff', '--no-renames', '--name-only', '--diff-filter=U'])).trim()) throw new Stop('仍有未解决的合并冲突。');
    for (const f of this.state.mergedFiles) {
      if (!this.paths.includes(f.path)) throw new Stop('源码指纹记录包含范围外文件。');
      const file = path.join(this.repo, f.path);
      if (!fs.lstatSync(file).isFile() || gitBlob(fs.readFileSync(file)) !== f.blob) throw new Stop(`文件与已验证源码不一致，停止提交/推送：${f.path}`);
      if (checkCommit) {
        const entry = await this.treeEntry('HEAD', f.path);
        if (entry?.blob !== f.blob || entry.mode !== await this.expectedFileMode(f.path)) throw new Stop(`提交内容或文件模式与已验证源码不一致：${f.path}`);
      }
    }
  }
  async prepare(author) {
    if (this.state.phase === 'created' || this.state.phase === 'app_verified') {
      if (fs.existsSync(this.repo)) throw new Stop('克隆未完成但目标目录已存在；保留现场，请先检查，不自动覆盖。');
      await this.git(['clone', '--single-branch', '--branch', BRANCH, '--no-tags', '--origin', 'origin', REMOTE_ALIAS, this.repo], '克隆妙搭当前开发分支到隔离目录', { cwd: this.runDir, timeout: 300000 });
      const baseHead = (await this.git(['rev-parse', 'HEAD'])).trim();
      this.save({ phase: 'cloned', platformBaseCommit: baseHead });
    }
    await this.assertAcceptedBase(this.state.platformBaseCommit);
    const requiredHead = expectedPlatformHead(this.state, this.baseSha);
    const localHead = (await this.git(['rev-parse', 'HEAD'])).trim();
    if (localHead !== requiredHead) return this.stopForDrift('妙搭工作副本提交已偏离本包审核基准或本轮提交', localHead);
    if ((await this.git(['branch', '--show-current'])).trim() !== BRANCH) throw new Stop('隔离仓库不在 sprint/default，已停止。');
    if ((await this.git(['remote', 'get-url', '--all', 'origin'])).trim() !== REMOTE_ALIAS) {
      // get-url expands insteadOf; inspect stored config without rewriting instead.
      if ((await this.git(['config', '--local', '--get', 'remote.origin.url'])).trim() !== REMOTE_ALIAS) throw new Stop('仓库远端配置与本次运行不匹配。');
    }
    this.recordGuides();
    await this.assertPublicationScope();
    if (this.state.phase !== 'cloned') return;
    if (await this.remoteHead() !== this.state.platformBaseCommit) return this.stopForRemoteDrift('拉取后妙搭开发分支再次变化');
    if ((await this.git(['status', '--porcelain'])).trim()) throw new Stop('合并前工作副本不是干净状态；保留现场，停止。');
    for (const f of this.bundle.files) {
      const file = path.join(this.repo, f.platform_path);
      if (f.status === 'added') {
        if (fs.existsSync(file)) return this.stopForDrift(`目标新增文件已存在：${f.platform_path}`, localHead);
      } else if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || gitBlob(fs.readFileSync(file)) !== f.base_blob) {
        return this.stopForDrift(`目标文件不符合已审核底稿：${f.platform_path}`, localHead);
      }
    }
    await this.git(['apply', '--check', '--index', '-p2', this.bundle.patchFile], '核对补丁可在已审核底稿精确应用');
    await this.git(['config', '--local', 'user.name', author.name]);
    await this.git(['config', '--local', 'user.email', author.email]);
    this.save({ patchStarted: true });
    await this.git(['apply', '--index', '-p2', this.bundle.patchFile], '应用已审核推荐工作台补丁（不进行三方合并）');
    for (const f of this.bundle.files) {
      if (gitBlob(fs.readFileSync(path.join(this.repo, f.platform_path))) !== f.head_blob) throw new Stop(`补丁结果与审核内容不一致：${f.platform_path}`);
    }
    await this.assertScope();
    this.save({ phase: 'prepared', mergedFiles: this.bundle.files.map(f => ({ path: f.platform_path, blob: f.head_blob })) });
  }
  async verify() {
    if (this.state.phase !== 'prepared') return;
    if ((await this.git(['diff', '--no-renames', '--name-only', '--diff-filter=U'])).trim()) throw new Stop('仍有合并冲突。');
    await this.assertScope();
    for (const f of this.state.mergedFiles) if (gitBlob(fs.readFileSync(path.join(this.repo, f.path))) !== f.blob) throw new Stop(`准备后文件已改变，请人工复核：${f.path}`);
    if (!fs.existsSync(path.join(this.repo, 'package-lock.json'))) throw new Stop('妙搭当前工程没有 package-lock.json，不能执行锁定依赖安装。');
    const pkg = readJSON(path.join(this.repo, 'package.json'));
    for (const key of ['type:check', 'build:prod']) if (!pkg.scripts?.[key]) throw new Stop(`当前工程缺少 ${key}，需先确认工程结构。`);
    // The platform retains plugin initialization. Local checks need no lifecycle scripts.
    await this.command('安装当前妙搭工程锁定依赖（不重生成平台配置）', 'npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { timeout: 1800000, logOutput: true });
    await this.assertScope();
    await this.command('执行项目类型检查', 'npm', ['run', 'type:check'], { timeout: 900000, logOutput: true });
    const tests = ['tests/collector', 'tests/selection-rules'].flatMap(dir => fs.readdirSync(path.join(this.repo, dir)).filter(name => /\.test\.(?:mjs|ts)$/.test(name)).map(name => `${dir}/${name}`)).sort();
    if (tests.length < 16) throw new Stop('测试文件不完整，无法执行本次已审核测试。');
    const output = await this.command('运行选品与采集回归测试', process.execPath, ['--import', './tests/collector/register.mjs', '--test', '--test-reporter=tap', ...tests], { timeout: 300000, logOutput: true, captureTestLog: true });
    const count = Number(output.match(/^# tests (\d+)\s*$/m)?.[1]);
    const passed = Number(output.match(/^# pass (\d+)\s*$/m)?.[1]);
    const failed = Number(output.match(/^# fail (\d+)\s*$/m)?.[1]);
    if (!(count >= this.bundle.manifest.minimumTests && passed === count && failed === 0)) throw new Stop(`未确认至少${this.bundle.manifest.minimumTests}项测试全部通过，停止发布。\n完整测试日志：${this.lastTestLogFile}`);
    await this.command('构建当前妙搭工程', 'npm', ['run', 'build:prod'], { timeout: 1800000, logOutput: true });
    await this.assertScope();
    for (const f of this.state.mergedFiles) if (gitBlob(fs.readFileSync(path.join(this.repo, f.path))) !== f.blob) throw new Stop(`安装或构建修改了已合并源码：${f.path}`);
    this.save({ phase: 'verified', tests: { total: count, passed, failed } });
  }
  async commitAndPush() {
    if (this.state.phase === 'verified') {
      if (await this.remoteHead() !== this.state.platformBaseCommit) return this.stopForRemoteDrift('验证期间妙搭开发分支发生变化');
      await this.assertPublicationScope();
      await this.assertScope();
      await this.assertVerifiedContent();
      await this.git(['add', '--', ...this.paths], `仅暂存本次${this.paths.length}个目标文件`);
      const changed = (await this.git(['diff', '--no-renames', '--cached', '--name-only'])).trim();
      const message = this.bundle.manifest.schema === CURRENT_SCHEMA ? `${this.reason} (${this.bundle.manifest.githubHeadSha.slice(0, 7)})` : `feat: deploy recommendation workbench ${this.bundle.manifest.githubHeadSha.slice(0, 7)}`;
      if (changed) await this.git(['commit', '-m', message], '提交已校验的推荐工作台改动', { timeout: 300000, logOutput: true });
      const expectedCommit = (await this.git(['rev-parse', 'HEAD'])).trim();
      const committedPaths = (await this.git(['diff', '--no-renames', '--name-only', this.state.platformBaseCommit, expectedCommit])).trim().split('\n').filter(Boolean);
      if (committedPaths.some(p => !this.paths.includes(p))) throw new Stop('提交中出现范围外文件，停止推送。');
      await this.assertVerifiedContent(true);
      this.save({ phase: 'committed', expectedCommit });
    }
    if (!['committed', 'push_requested'].includes(this.state.phase)) return;
    await this.assertPublicationScope();
    await this.assertVerifiedContent(true);
    if ((await this.git(['rev-parse', 'HEAD'])).trim() !== this.state.expectedCommit || (await this.git(['status', '--porcelain'])).trim()) throw new Stop('待推送现场已变化，停止。');
    const remote = await this.remoteHead();
    if (remote !== this.state.expectedCommit) {
      if (remote !== this.state.platformBaseCommit) return this.stopForRemoteDrift('妙搭开发分支已有其他新提交');
      this.save({ phase: 'push_requested' });
      await this.git(['push', 'origin', `HEAD:refs/heads/${BRANCH}`], '推送到妙搭 sprint/default（非强推）', { timeout: 300000 });
    }
    if (await this.remoteHead() !== this.state.expectedCommit) return this.stopForRemoteDrift('推送后无法确认妙搭开发分支与本次提交一致');
    this.save({ phase: 'pushed' });
  }
  async pollRelease() {
    const id = this.state.releaseId;
    if (typeof id !== 'string' || !/^\d+$/.test(id)) throw new Stop('没有可安全续查的发布 ID；不得自动重建发布。');
    const deadline = this.now() + 5 * 60 * 1000;
    for (;;) {
      const r = releaseDetails(await this.cli('+release-get', ['--release-id', id]));
      if (r.release_id !== undefined && r.release_id !== id) throw new Stop('服务端返回了另一发布 ID，停止。');
      const decision = decideRelease(r, this.state.expectedCommit);
      this.save({ phase: decision.kind === 'finished' ? 'deployed' : 'release_created', releaseStatus: decision.status, releaseCommit: typeof r.commit_id === 'string' ? r.commit_id : null, releaseOutcome: decision.kind });
      if (decision.kind === 'finished') {
        this.log(`部署完成：release_id=${id}，commit=${this.state.expectedCommit}。发布理由：${this.reason}`);
        if (decision.onlineUrl) this.print(`本轮发布访问链接：${decision.onlineUrl}`);
        return;
      }
      if (decision.kind === 'approval') {
        this.log(`发布 ${id} 正在等待审批负责人处理。审批后用 --resume 继续查询同一发布。`);
        if (decision.approvalUrl) this.print(`审批入口（点击前核验域名）：${decision.approvalUrl}`);
        throw new Stop('等待人工审批，未确认部署完成。', 3);
      }
      if (decision.kind === 'failed') {
        if (Array.isArray(r.error_logs)) this.log(r.error_logs.map(e => `${e.step ?? ''}: ${e.error_log ?? ''}`).join('\n').slice(-6000));
        throw new Stop(`发布 ${id} 失败；不会自动创建另一轮发布。`);
      }
      if (decision.kind === 'unverified') throw new Stop(`发布 ${id} 已 finished，但 commit_id 缺失或不匹配，未确认本次代码上线。`);
      if (decision.kind === 'stop') throw new Stop(`发布 ${id} 状态为 ${decision.status}，停止自动轮询；只可续查同一发布。`, 3);
      if (this.now() >= deadline) throw new Stop(`发布 ${id} 仍在进行；本轮轮询已停止，请稍后 --resume。`, 3);
      await this.sleep(20000);
    }
  }
  async publish() {
    if (this.state.releaseId) return this.pollRelease();
    if (this.state.phase === 'release_requested') throw new Stop('上次创建发布的结果不明且没有发布 ID。必须先核对平台发布历史，不能自动重发。');
    if (this.state.phase !== 'pushed') throw new Stop('代码尚未确认推送，禁止发布。');
    if (await this.remoteHead() !== this.state.expectedCommit) return this.stopForRemoteDrift('发布前发现妙搭开发分支变化');
    await this.assertPublicationScope();
    if (await this.remoteHead() !== this.state.expectedCommit) return this.stopForRemoteDrift('核对发布范围后妙搭开发分支再次变化');
    // Durable checkpoint BEFORE the mutating command; timeouts are not retries.
    this.save({ phase: 'release_requested', releaseRequestedAt: new Date(this.now()).toISOString(), releaseReason: this.reason });
    let r;
    try { r = releaseDetails(await this.cli('+release-create', ['--branch', BRANCH, '--apply-reason', this.reason])); }
    catch (error) {
      if (error.commandExitCode === 10 && error.cliError?.subtype === 'confirmation_required') {
        this.save({ phase: 'pushed', cliGate: 'confirmation_required', releaseRequestNotSent: true });
      }
      throw error;
    }
    if (!r.release_id) throw new Stop('发布请求已提交但未返回可识别 ID；保留现场，不自动重发。');
    this.save({ phase: 'release_created', releaseId: r.release_id, releaseStatus: String(r.status ?? 'unknown') });
    return this.pollRelease();
  }
  async run() {
    try {
      this.initRun();
      if (this.state.phase === 'deployed') { this.log(`本运行已成功发布：release_id=${this.state.releaseId}，不重复发布。`); return; }
      if (this.state.phase === 'release_requested' && !this.state.releaseId) throw new Stop('上次创建发布结果不明；先核对平台发布历史，不自动重发。');
      if (this.state.releaseId) {
        if (this.options.prepareOnly) throw new Stop('当前现场已有发布记录；--prepare-only 不再执行任何发布操作。');
        return await this.pollRelease();
      }
      const appResponse = await this.cli('+get');
      const app = appResponse.data?.app ?? appResponse.app;
      if (app?.app_id !== APP_ID || String(app?.app_type).toLowerCase() !== 'full_stack') throw new Stop('应用身份或类型与目标 full_stack 不匹配。');
      if (this.state.phase === 'created') this.save({ phase: 'app_verified' });
      const author = await this.credentials();
      await this.prepare(author);
      if (this.options.prepareOnly) { this.log('仅准备完成：未安装依赖、提交、推送或创建发布。'); return; }
      await this.verify();
      await this.commitAndPush();
      await this.publish();
    } catch (error) {
      if (this.state && this.runDir) {
        this.save({ lastError: redact(error.message, this.secrets) });
        if (this.state.diagnosticFile) this.log('已停止并保留现场。请先提供诊断文件复核差异，不要强制覆盖或重复部署。');
        else this.log(`已停止并保留现场。继续方式：node ${shellQuote(path.join(this.bundle.dir, 'deploy-selection.cjs'))} --resume ${shellQuote(this.runDir)}`);
      }
      throw error;
    } finally { this.close(); }
  }
}

async function main(argv = process.argv.slice(2), deps = {}) {
  const options = parseArgs(argv);
  if (options.help) { (deps.log ?? console.log)(help()); return 0; }
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || major === 22 && minor < 18) throw new Stop('需要 Node >=22.18，以运行现有 TypeScript 测试。');
  const bundle = loadBundle(deps.bundleDir ?? __dirname);
  const deployment = new Deployment(bundle, options, deps);
  await deployment.run();
  return 0;
}

module.exports = { APP_ID, BRANCH, BASE, BASE_TREE, CURRENT_SCHEMA, CURRENT_BASE, CURRENT_BASE_TREE, schemaPolicy, PUBLISHED_BASELINES, REVIEWED_EDITOR_CHANGES, MANIFEST_SHA256, MINIMUM_TESTS, REASON, CURRENT_REASON, REMOTE_ALIAS, Stop, hash, gitBlob, redact, testFailureSummary, safeHttps, parseJsonEnvelope, cliErrorFields, parseCliFailure, releaseDetails, decideRelease, parseArgs, expectedPlatformHead, help, allowedBusinessPath, allowedPatchPath, loadBundle, runProcess, Deployment, main };
if (require.main === module) main().then(code => { process.exitCode = code; }).catch(error => { console.error(`停止：${redact(error.message)}`); process.exitCode = error.exitCode ?? 1; });
