# AI Code Review Platform

[简体中文](README.md) · [Quick start](#quick-start) · [Review your own project](#review-your-own-project) · [Deploy](deploy/README.en.md) · [Architecture](#architecture)

A self-hosted code review platform for GitLab. When you open a merge request or push code, Agent Review checks groups of changes in parallel, highlights relevant lines in the diff and suggests fixes.

## Quick start

With Docker and Docker Compose installed, run this command from the repository root. The first build needs internet access.

```sh
docker compose up -d --build --wait
```

Open the [sample review for MR !21](http://localhost:18090/tasks/1) to see the order confirmation issue, the highlighted diff and a suggested fix. Scroll to **Review 流程** (review flow), select **分组审查** (group review), then expand either group to see its plan, initial review and fact check. The interface is in Chinese.

The demo includes five files and two preset findings. It runs locally without an `.env` file, GitLab or model credentials. Run `docker compose down` to stop it. Restarting the backend resets the temporary SQLite database.

[![Sample review showing the five stages, highlighted change and suggested fix](assets/review-example.png)](assets/review-example.png)

## What you can do

- **Review changes in parallel.** Follow group plans, review passes, source locations and fact checks across five stages.
- **Check the evidence.** Add context, run local Codex assessments or flag false positives for future reviews.
- **Reuse project knowledge.** Link team standards to code paths and approve cases for reuse across branches.
- **Automate fixes.** For eligible MRs, run up to three rounds of fixes and reviews. Once critical risks are resolved, the platform opens a fix MR for a human to merge.

## Review your own project

Deploy the platform with MySQL and an Agent Worker using [Docker Compose](deploy/README.en.md#docker-compose) or the [Windows console](deploy/README.en.md#windows-deployment). Then [connect GitLab and a model](deploy/README.en.md#connect-gitlab) and choose which events trigger a review.

## Architecture

FastAPI receives events and stores tasks in MySQL. Workers read the code and call the model. The React dashboard shows progress, findings, and file coverage. Projects can also send review results to DingTalk.

[![GitLab events, parallel Agent Review, feedback, project memory, and automated fixes](assets/architecture-overview.en.png)](assets/architecture-overview.en.png)

## License

Original code is available under the [MIT license](LICENSE). Bundled review rules use Apache-2.0. See the [rules license](backend-python/app/review_rules/assets/LICENSE) and [upstream source](backend-python/app/review_rules/assets/SOURCE).

Offline tokenization uses `cl100k_base.tiktoken`. Its SHA-256 matches the value in [tiktoken 0.12.0](https://github.com/openai/tiktoken/blob/0.12.0/tiktoken_ext/openai_public.py). See the [tiktoken license](backend-python/app/agent_review_spike/TIKTOKEN-LICENSE.txt).

The Codex icon comes from LobeHub and the favicon from Ant Design Icons. See [third-party notices](frontend/public/THIRD_PARTY_NOTICES.txt) for versions and licenses.
