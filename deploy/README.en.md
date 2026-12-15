# Deploy AI Code Review Platform

[简体中文](README.md) · [Local demo](../README.en.md#quick-start) · [Connect GitLab](#connect-gitlab) · [Windows deployment](#windows-deployment)

For reviews of your own code, install the full stack with Docker Compose or use the Windows console to deploy to Linux. Both options include an Agent Worker and use MySQL. The full stack listens on port 8090 by default. The repository root runs a separate demo on port 18090.

## Docker Compose

Install Docker Engine and the Docker Compose plugin. The first build downloads images and dependencies. These steps use the bundled MySQL 8.4 instance. If you already have a database or are upgrading, read [Database options](#database-options) first.

### 1. Configure the services

Start at the repository root. Run the other commands in this section from `deploy/`.

```sh
cd deploy
cp .env.example .env
```

Edit the copy of the [environment template](.env.example) named `.env`. Set `MYSQL_ROOT_PASSWORD` and `MYSQL_PASSWORD` to different random alphanumeric passwords. The default `DATABASE_URL` references the application password. For local use, add `PUBLIC_HTTP_PORT=127.0.0.1:8090` to bind the web port to loopback.

**Windows PowerShell** can generate the model configuration encryption key and worker token and write both to the file.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ../scripts/init-agent-review-secrets.ps1 -EnvFile .env
```

**Linux and macOS** users can generate the values with Python 3. Paste the first output into `AGENT_REVIEW_CONFIG_ENCRYPTION_KEY` and the second into `AGENT_REVIEW_WORKER_TOKEN`.

```sh
python3 -c 'import base64,secrets; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())'
python3 -c 'import secrets; print(secrets.token_urlsafe(48))'
```

### 2. Initialize an empty database and start the stack

Use these commands for a **new, empty database**. Check that `DATABASE_URL` points to the intended database. Protected migrations V56 and V73 require explicit authorization to finish setup.

```sh
docker compose --profile local-mysql up -d --wait mysql
docker compose build backend
docker compose run --rm --no-deps backend python -m app.migrate apply --allow-destructive
docker compose run --rm --no-deps backend python -m app.migrate verify
docker compose --profile local-mysql up -d --build --wait
```

Open the [health endpoint](http://localhost:8090/api/health) and check that `data.status` is `UP`. Then open the [task list](http://localhost:8090/tasks).

### Database options

- **Empty external MySQL database.** Set `DATABASE_URL` to a connection string reachable from the containers. The two built-in MySQL passwords can remain blank. Skip the first command, run the build, migration and verification commands, then start the stack with `docker compose up -d --build --wait`.
- **Existing installation.** Back up the database and the existing `.env` file. Keep the current encryption key. Build the new backend image, run `docker compose run --rm --no-deps backend python -m app.migrate dry-run` and review pending changes before authorizing migrations. Run `verify` afterward. V78 moves legacy Skill documents into team standards.

<details>
<summary>Optional · Check webhook delivery with a sample MR</summary>

From `deploy/`, run the command for your shell. The [sample event](../examples/gitlab-mr-webhook.mock.json) includes changes to five files.

**Linux and macOS**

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

Find `data.taskId` in the response. Open MR `!21` for `demo-service` in the [task list](http://localhost:8090/tasks) and check the source branch and five changed files. Before you configure a model and project policy, the review status can read “未触发审查” (review not triggered).

</details>

<details>
<summary>Where do I set environment variables for Windows development?</summary>

The PowerShell development scripts read `.local/gitlab.env`. Start with [gitlab.env.example](../examples/gitlab.env.example). For a full deployment, Docker Compose reads `deploy/.env`.

</details>

## Connect GitLab

1. Give GitLab access to the platform through an access-controlled URL. For Compose, adjust `PUBLIC_HTTP_PORT` in `deploy/.env` or configure a reverse proxy. Set `PLATFORM_BASE_URL` to the platform URL.
2. In `deploy/.env`, set `GITLAB_API_ENABLED=true`, `GITLAB_BASE_URL`, `GITLAB_TOKEN` and `LOCAL_REPO_CONTEXT_ENABLED=true`. The token needs read access to the project API and repository. Run `docker compose up -d --wait backend agent-worker frontend` from `deploy/` to apply the settings.
3. In the GitLab project, route both Merge request events and Push events to `<platform-url>/api/webhooks/gitlab/merge-request`. Send an event so the platform can identify the project.
4. Save and select a model connection under **AI Review 配置** (AI Review settings). Enable Agent Review under **全局设置** (global settings) and check that a worker is online. Under **项目配置** (project settings), select an enabled Review Profile and turn on automatic reviews for MRs or pushes. Pushes must also meet the project's branch and trigger criteria.
5. Open or update an MR. Check the review groups, evidence, and results in the task view.

For manual submissions, `POST /api/review-tasks/manual` records a change summary. Use `POST /api/code-quality-reviews/manual` to request an Agent Review directly.

## Windows deployment

The Windows console packages Docker images and connects to a Linux server over SSH. It supports environment checks, fresh installs, upgrades, and moving an installation. The build machine needs Windows PowerShell, Node.js, npm, and Docker Desktop in Linux container mode. The server needs Docker, Compose, Python 3, `flock`, and an SSH account.

Package the console from the repository root.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\package-deploy-console.ps1
```

Extract `deploy-console-win-*.zip` from `.local/docker-deploy/` and run `Start-Deploy.cmd`. When prompted, choose the source directory containing `scripts/package-docker-deploy.ps1`. Enter the server address, SSH account, private key path, and host key fingerprint.

<details>
<summary>Launch the console from source</summary>

Run these commands at the repository root. The first installs the SSH dependency once. For subsequent launches, run the second command.

```powershell
npm.cmd install --prefix .local/docker-deploy/ssh --no-save --no-package-lock ssh2@1.17.0
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File .\scripts\deploy-console.ps1
```

</details>

Read the Ed25519 fingerprint from a trusted server console. For another key type, substitute the active SSH host public key file.

```sh
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256
```

Paste the `SHA256:...` value into the console and select **仅检测环境** (check environment). For a fresh installation, select **全新安装**, check the deployment directory and URL, then select **开始打包部署** (package and deploy). With bundled MySQL, the server generates the database passwords, encryption key, and worker token in `runtime/.env`. For external MySQL, supply `DATABASE_URL`.
