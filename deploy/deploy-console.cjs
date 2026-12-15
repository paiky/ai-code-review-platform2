const fs = require('node:fs');
const path = require('node:path');
const { isIP } = require('node:net');
const { randomUUID } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { connect, runRemote, shellQuote, uploadPackage } = require('./remote-deploy-client.cjs');

const remoteProgram = fs.readFileSync(path.join(__dirname, 'console-runtime.py'), 'utf8').replace(/\r\n/g, '\n');
const gib = n => (n / 1024 ** 3).toFixed(2) + ' GiB';

function inspectArgs(p) {
  if (!isIP(p.Server)) throw Error('服务器 IP 无效');
  if (!p.User?.trim()) throw Error('请填写 SSH 用户名');
  for (const [n, max, label] of [[p.Port, 65535, 'SSH 端口'], [p.Workers, 100, 'Worker 副本数']]) {
    if (!Number.isInteger(n) || n < 1 || n > max) throw Error(label + ' 超出有效范围');
  }
  if (!p.DeployRoot?.startsWith('/') || p.DeployRoot === '/' || /[\r\n\0]/.test(p.DeployRoot)) throw Error('请填写 Linux 部署根目录');
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(p.HostKeyFingerprint)) throw Error('请填写可信的 SHA256 服务器指纹');
  fs.accessSync(p.PrivateKeyPath, fs.constants.R_OK);
  if (!fs.statSync(p.PrivateKeyPath).isFile()) throw Error('请选择 SSH 私钥文件');
}

function docker(...args) {
  return execFileSync('docker', args, { encoding: 'utf8', windowsHide: true, timeout: 30000 }).trim();
}

function build(repo, version, includeMysqlImage) {
  return new Promise((resolve, reject) => {
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(repo, 'scripts/package-docker-deploy.ps1'), '-Version', version];
    if (includeMysqlImage) args.push('-IncludeMysqlImage');
    const child = spawn('powershell.exe', args,
    { cwd: repo, windowsHide: true, stdio: 'inherit', env: { ...process.env, NO_PAUSE: '1' } });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(Error('镜像构建失败，请查看打包日志')));
  });
}

async function remote(client, operation, options, capture = false) {
  return runRemote(client, 'python3 -u -c ' + shellQuote(remoteProgram),
    { input: JSON.stringify({ ...options, operation }), capture });
}

async function main() {
  const p = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
  const repo = path.resolve(p.ProjectRoot || path.dirname(__dirname));
  const packageRoot = path.join(repo, '.local', 'docker-deploy');
  console.log('本地检测 · Node.js ' + process.version);
  inspectArgs(p);
  const engine = docker('info', '--format', '{{.OSType}} {{.ServerVersion}}');
  if (!engine.startsWith('linux ')) throw Error('请将 Docker 切换到 Linux 容器模式');
  console.log('本地 Docker CLI / Engine · ' + engine);
  const portableRuntime = path.join(__dirname, '../runtime');
  const defaultSsh = fs.existsSync(path.join(portableRuntime, 'node.exe'))
    ? path.join(portableRuntime, 'node_modules/ssh2') : path.join(packageRoot, 'ssh/node_modules/ssh2');
  const ssh = p.Ssh2ModulePath || defaultSsh;
  if (!fs.existsSync(ssh)) {
    throw Error(p.Ssh2ModulePath ? '指定的 ssh2 模块目录不存在：' + ssh
      : '未找到 ssh2。请填写高级选项中的模块目录，或在仓库根目录执行 npm.cmd install --prefix .local/docker-deploy/ssh --no-save --no-package-lock ssh2@1.17.0');
  }
  const { Client } = require(path.resolve(ssh));
  console.log('ssh2 模块 · ' + path.resolve(ssh) + '；本机私钥可读');
  const connection = { host: p.Server, port: p.Port, username: p.User, fingerprint: p.HostKeyFingerprint,
    privateKeyPath: p.PrivateKeyPath };
  const request = { root: p.DeployRoot, source: p.SourceRoot, fresh: p.Fresh, builtinMysql: p.BuiltinMysql,
    workers: p.Workers,
    publicPort: p.PublicPort, publicUrl: p.PublicUrl || ('http://' + (isIP(p.Server) === 6 ? '[' + p.Server + ']' : p.Server) + ':' + p.PublicPort) };
  const d = new Date();
  const version = [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()]
    .map(v => String(v).padStart(2, '0')).join('');
  if (p.Action === 'deploy') request.version = version;
  const client = new Client();
  try {
    await connect(client, connection);
    console.log('远程 SSH 连接与主机指纹通过');
    const plan = JSON.parse(await remote(client, 'inspect', request, true));
    console.log('远程 Docker ' + plan.engine + ' / Compose ' + plan.compose);
    console.log('部署包目录 ' + plan.root + ' · ' + plan.targetDisk.mount + ' 剩余 ' + gib(plan.targetDisk.free));
    console.log('Docker 数据目录 ' + plan.dockerDir + ' · ' + plan.dockerDisk.mount + ' 剩余 ' + gib(plan.dockerDisk.free));
    for (const w of Object.values(plan.workspaces)) {
      console.log(w.path + ' · ' + gib(w.bytes) + ' · ' + w.disk.mount + ' 剩余 ' + gib(w.disk.free));
    }
    const description = { install: '未检测到已有部署，需选择「全新安装」', migrate: '迁移已有部署', upgrade: '升级已有部署' };
    console.log('检测结果 · ' + description[plan.action] + '\n' + (plan.source ? plan.source + ' → ' : '') + plan.root + '/runtime');
    if (p.Action === 'check') return;
    if (p.Action !== 'deploy') throw Error('未知操作');
    if (p.Fresh && plan.action !== 'install') throw Error('检测到已有部署，请核对来源并取消「全新安装」');
    if (plan.action === 'install') {
      if (!p.Fresh || (!p.BuiltinMysql && !p.DatabaseUrl)) {
        throw Error('请指定旧部署根目录，或选中全新安装并填写数据库连接');
      }
      if (!p.BuiltinMysql) request.database = p.DatabaseUrl;
      await remote(client, 'validate-install', request);
    }
    const packageDir = path.join(packageRoot, version);
    fs.mkdirSync(packageRoot, { recursive: true });
    fs.mkdirSync(packageDir); // Reserve the timestamp before another local build can use it.
    console.log('构建并导出镜像 · 版本 ' + version);
    await build(repo, version, p.BuiltinMysql);
    const images = ['backend', 'frontend', 'agent-worker', 'agent-egress'].map(s => 'ai-code-review-' + s + ':' + version);
    if (p.BuiltinMysql) images.push('mysql:8.4');
    const sizes = docker('image', 'inspect', '--format', '{{.Size}}', ...images).split(/\s+/);
    Object.assign(request, { plan, version, uploadId: randomUUID(), imageBytes: sizes.reduce((a,n) => a + Number(n), 0),
      packageBytes: fs.readdirSync(packageDir).reduce((n, f) => n + fs.statSync(path.join(packageDir, f)).size, 0) });
    await remote(client, 'stage', request);
    const upload = plan.root + '/.upload-' + version + '-' + request.uploadId;
    console.log('SFTP 上传 · ' + upload);
    await uploadPackage(client, { packageDir, version }, upload, { existingDirectory: true });
    console.log('准备运行环境并部署 · ' + version);
    await remote(client, 'apply', request);
    console.log('部署完成 · ' + version + ' · ' + plan.root + '/runtime');
  } finally {
    client.end();
  }
}

main().catch(error => { console.log('失败 · ' + error.message); process.exitCode = 1; });
