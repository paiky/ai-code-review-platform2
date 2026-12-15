# AI 代码质量审查平台

[English](README.en.md) · [快速启动](#快速启动) · [审查自己的项目](#审查自己的项目) · [部署指南](deploy/README.md) · [架构总览](#架构总览)

面向 GitLab 团队的自托管代码审查平台。提交合并请求（MR）或推送代码后，Agent Review 分组并发审查变更，标出风险所在的代码行并给出修复建议。

## 快速启动

安装 Docker 和 Docker Compose，下载源码后在仓库根目录运行以下命令。首次构建需要联网。

```sh
docker compose up -d --build --wait
```

打开[示例任务 MR !21](http://localhost:18090/tasks/1)，查看订单确认逻辑中的风险、代码原文和修复建议。向下滚动到「Review 流程」，点击「分组审查」，再展开任意一组查看组前计划、首审和复核。

演示包含 5 个文件和 2 条预设风险，无需配置 `.env`、GitLab 或模型密钥。运行 `docker compose down` 停止演示。重启后端会重置临时 SQLite 数据库。

[![审查详情中的五阶段流程、代码原文和修复建议](assets/review-example.png)](assets/review-example.png)

## 核心能力

- **分组审查**按上下文预算拆分变更，支持组前计划、多轮审查、原文定位和事实复核。
- **核对与反馈**支持补充证据、用 Codex 在本地核对原提交，以及标记误报。
- **项目记忆**将团队规范关联到代码路径。人工确认的误报案例可供项目内其他分支复用。
- **自动修复**可对符合条件的新 MR 执行最多三轮修复与复审。紧急风险清零后，平台创建修复 MR，交由人工合并。

## 审查自己的项目

通过 [Docker Compose](deploy/README.md#docker-compose) 或 [Windows 图形工具](deploy/README.md#windows-图形部署) 部署包含 MySQL 和 Agent Worker 的完整服务，再[接入 GitLab 和模型](deploy/README.md#接入-gitlab)，选择自动审查的触发条件。

## 架构总览

FastAPI 接收事件并将任务写入 MySQL。Worker 读取代码并调用模型，React 工作台展示进度、结果和文件覆盖情况。项目可按策略将审查结果发送到钉钉。

[![平台架构图，展示 GitLab 入口、Agent 分组审查、误报反馈、项目记忆与自动修复](assets/architecture-overview.png)](assets/architecture-overview.png)

## 许可证

项目原创代码使用 [MIT 许可证](LICENSE)。随包规则资产采用 Apache-2.0，可查阅[资产许可证](backend-python/app/review_rules/assets/LICENSE)和[上游来源](backend-python/app/review_rules/assets/SOURCE)。

离线分词使用同一上游版本收录的 `cl100k_base.tiktoken`，其 SHA-256 与 OpenAI tiktoken 0.12.0 声明的值一致。[上游词表及哈希](https://github.com/openai/tiktoken/blob/0.12.0/tiktoken_ext/openai_public.py) · [tiktoken 许可](backend-python/app/agent_review_spike/TIKTOKEN-LICENSE.txt)

页面中的 Codex 图标来自 LobeHub，站点图标来自 Ant Design Icons。来源、版本和许可全文见[图标署名](frontend/public/THIRD_PARTY_NOTICES.txt)。
