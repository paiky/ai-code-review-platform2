# 部署 AI 代码质量审查平台

[English](README.en.md) · [本地体验](../README.md#快速启动) · [接入 GitLab](#接入-gitlab) · [Windows 图形部署](#windows-图形部署)

审查自己的代码时，使用 Docker Compose 安装完整服务，或从 Windows 图形工具部署到 Linux。两种方式都包含 Agent Worker，使用 MySQL。正式服务默认使用 8090 端口，与根目录的本地演示（18090）独立运行。

## Docker Compose

准备 Docker Engine 和 Docker Compose 插件，首次构建需要联网。以下步骤以内置 MySQL 8.4 为例。使用外部数据库或升级已有实例时，先看[数据库选项](#数据库选项)。

### 1. 准备配置

从仓库根目录执行，本节后续命令均在 `deploy/` 中运行。

```sh
cd deploy
cp .env.example .env
```

编辑从[配置模板](.env.example)复制的 `.env`。为 `MYSQL_ROOT_PASSWORD` 和 `MYSQL_PASSWORD` 设置不同的随机字母数字密码，保留引用应用密码的默认 `DATABASE_URL`。如果只在本机访问，追加 `PUBLIC_HTTP_PORT=127.0.0.1:8090`。

**Windows PowerShell** 可直接生成并写入模型配置加密密钥和 Worker 认证令牌。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ../scripts/init-agent-review-secrets.ps1 -EnvFile .env
```

**Linux 和 macOS** 可用 Python 3 生成这两个值，依次将输出填入 `AGENT_REVIEW_CONFIG_ENCRYPTION_KEY` 和 `AGENT_REVIEW_WORKER_TOKEN`。

```sh
python3 -c 'import base64,secrets; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())'
python3 -c 'import secrets; print(secrets.token_urlsafe(48))'
```

### 2. 初始化空库并启动

以下命令用于**全新空库**。先确认 `DATABASE_URL` 指向本次安装的数据库。V56 和 V73 是受保护迁移，需要显式授权才能完成初始化。

```sh
docker compose --profile local-mysql up -d --wait mysql
docker compose build backend
docker compose run --rm --no-deps backend python -m app.migrate apply --allow-destructive
docker compose run --rm --no-deps backend python -m app.migrate verify
docker compose --profile local-mysql up -d --build --wait
```

打开[健康检查](http://localhost:8090/api/health)，确认 `data.status` 为 `UP`，再打开[任务列表](http://localhost:8090/tasks)。

### 数据库选项

- **外部 MySQL 空库**。填写容器可达的 `DATABASE_URL`，两个内置数据库密码可留空。跳过首行启动 MySQL 的命令，执行构建、迁移和校验，最后运行 `docker compose up -d --build --wait`。
- **已有实例升级**。先备份数据库和现有 `.env`，保留原加密密钥。构建新后端镜像后运行 `docker compose run --rm --no-deps backend python -m app.migrate dry-run`，核对待执行项后再授权迁移并执行 `verify`。V78 将原有 Skill 资料归入团队规范。

<details>
<summary>可选 · 发送模拟 MR 验证 Webhook 接收</summary>

以下命令在 `deploy/` 中执行。[示例事件](../examples/gitlab-mr-webhook.mock.json) 自带 5 个文件的变更内容。

**Linux 和 macOS**

```sh
curl -fsS -X POST http://localhost:8090/api/webhooks/gitlab/merge-request \
  -H 'Content-Type: application/json' -H 'X-Gitlab-Event: Merge Request Hook' \
  --data-binary @../examples/gitlab-mr-webhook.mock.json
```

**Windows PowerShell**

```powershell
$hook = 'http://localhost:8090/api/webhooks/gitlab/merge-request'
$headers = @{ 'X-Gitlab-Event' = 'Merge Request Hook' }
Invoke-RestMethod -Method Post -Uri $hook -Headers $headers -ContentType 'application/json' -InFile '../examples/gitlab-mr-webhook.mock.json'
```

响应中的 `data.taskId` 对应新任务。在[任务列表](http://localhost:8090/tasks)打开 `demo-service` 的 MR `!21`，核对源分支和 5 个变更文件。此时“未触发审查”是尚未配置模型和项目策略时的正常状态。

</details>

<details>
<summary>Windows 源码开发如何配置环境变量？</summary>

本地 PowerShell 开发脚本从 `.local/gitlab.env` 加载参数，可复制 [gitlab.env.example](../examples/gitlab.env.example) 作为起点。正式部署时，Docker Compose 从 `deploy/.env` 加载参数。

</details>

## 接入 GitLab

1. 将平台部署到 GitLab 可访问且有访问控制的地址。使用 Compose 时，在 `deploy/.env` 中调整 `PUBLIC_HTTP_PORT` 或配置反向代理，将 `PLATFORM_BASE_URL` 设为平台的实际访问地址。
2. 在 `deploy/.env` 中设置 `GITLAB_API_ENABLED=true`、`GITLAB_BASE_URL`、`GITLAB_TOKEN` 和 `LOCAL_REPO_CONTEXT_ENABLED=true`。令牌需能读取项目 API 和仓库代码。回到 `deploy/` 运行 `docker compose up -d --wait backend agent-worker frontend`，使配置生效。
3. 在 GitLab 项目中，将 Merge request events 和 Push events 指向同一地址 `<平台地址>/api/webhooks/gitlab/merge-request`。先发送一次事件，让平台识别项目。
4. 在平台的「AI Review 配置」中保存并选用模型连接，在「全局设置」中启用 Agent Review，确认 Worker 在线。在「项目配置」中选择已启用的 Review Profile，开启 MR 或 Push 自动审查。Push 还需满足项目的分支和触发条件。
5. 新建或更新一个 MR，在任务详情中查看分组进度、代码证据和审查结果。

手工接入时，`POST /api/review-tasks/manual` 只保存变更摘要，`POST /api/code-quality-reviews/manual` 直接申请 Agent 审查。

## Windows 图形部署

图形工具可从 Windows 打包镜像，通过 SSH 在 Linux 服务器上检测环境、首次安装、升级或迁移部署目录。构建机需要 Windows PowerShell、Node.js、npm 和使用 Linux 容器的 Docker Desktop。服务器需要 Docker、Compose、Python 3、`flock` 和可用的 SSH 账户。

在仓库根目录打包控制台。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\package-deploy-console.ps1
```

解压 `.local/docker-deploy/` 下的 `deploy-console-win-*.zip`，运行 `Start-Deploy.cmd`。按提示选择包含 `scripts/package-docker-deploy.ps1` 的源码根目录，填写服务器地址、SSH 账户、私钥路径和主机指纹。

<details>
<summary>从源码直接启动控制台</summary>

在仓库根目录执行。首次使用时运行第一行安装 SSH 依赖，之后只需运行第二行。

```powershell
npm.cmd install --prefix .local/docker-deploy/ssh --no-save --no-package-lock ssh2@1.17.0
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File .\scripts\deploy-console.ps1
```

</details>

在可信的服务器控制台上读取 Ed25519 主机公钥指纹。使用其他密钥时，替换为 SSH 服务实际启用的主机公钥文件。

```sh
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256
```

将输出中的 `SHA256:...` 填入工具，先点「仅检测环境」。首次部署时选择「全新安装」，核对部署目录和访问地址后点「开始打包部署」。内置 MySQL 模式会在服务器端生成数据库密码、加密密钥和 Worker 令牌，保存到 `runtime/.env`。外部 MySQL 需另填 `DATABASE_URL`。
