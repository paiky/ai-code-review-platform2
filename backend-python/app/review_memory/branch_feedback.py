import json
import logging
import re
import subprocess
from datetime import timedelta
from uuid import uuid4

from sqlalchemy import inspect, select

from app.core.json_utils import read_json, utc_now
from app.project_integration.models import GitLabMergeRequestEvent
from app.review_feedback.models import FeedbackLearning, ReviewItemFeedback
from app.review_memory.models import ReviewMemorySource


def source_repo(db, task):
    if task.trigger_type != "GITLAB_MR_WEBHOOK":
        return None
    raw = db.scalar(select(GitLabMergeRequestEvent.raw_payload).where(
        GitLabMergeRequestEvent.task_id == task.id
    ).order_by(GitLabMergeRequestEvent.id.desc()).limit(1))
    attrs = (read_json(raw, {}) or {}).get("object_attributes") or {}
    return str(attrs["source_project_id"]) if attrs.get("source_project_id") else None


def next_daily_assessment(now):
    # Legacy DATETIME stores UTC. 01:00 in Shanghai is 17:00 UTC the previous day.
    cutoff = now.replace(hour=17, minute=0, second=0, microsecond=0)
    return cutoff if now <= cutoff else cutoff + timedelta(days=1)


def record_revision(db, task, feedback, version):
    if not inspect(db.connection()).has_table(FeedbackLearning.__tablename__):
        return
    repo = source_repo(db, task)
    row = db.get(FeedbackLearning, feedback.id, with_for_update=True)
    if row is None:
        row = FeedbackLearning(feedback_id=feedback.id, project_id=task.project_id)
        db.add(row)
    row.execution_id = version.get("executionId")
    row.head_sha = version.get("headSha")
    row.base_sha = version.get("baseSha")
    row.source_branch = task.source_branch
    row.target_branch = task.target_branch
    row.source_repo = repo
    row.revision = uuid4().hex
    row.state = "SCHEDULED" if feedback.feedback_type == "FALSE_POSITIVE" else "SKIPPED"
    row.available_at = next_daily_assessment(utc_now())
    row.assessment_json = None


def select_branch_feedback(db, task, worktree, paths, selected):
    if not worktree or not task.source_branch or not re.fullmatch(r"[a-f0-9]{40}", task.after_sha or ""):
        return []
    repo = source_repo(db, task)
    if not repo:
        return []
    query = select(FeedbackLearning, ReviewItemFeedback).join(
        ReviewItemFeedback, ReviewItemFeedback.id == FeedbackLearning.feedback_id
    ).where(
        FeedbackLearning.project_id == task.project_id, FeedbackLearning.source_repo == repo,
        FeedbackLearning.source_branch == task.source_branch, FeedbackLearning.execution_id.is_not(None),
        ReviewItemFeedback.feedback_type == "FALSE_POSITIVE", ReviewItemFeedback.status.in_(("PENDING", "VALID")),
    )
    if selected:
        query = query.where(~FeedbackLearning.feedback_id.in_(select(ReviewMemorySource.source_feedback_id).where(
            ReviewMemorySource.id.in_([item.source_id for item in selected]), ReviewMemorySource.source_feedback_id.is_not(None)
        )))
    items = []
    ancestors = {}
    for row, feedback in db.execute(query.order_by(ReviewItemFeedback.updated_at.desc(), FeedbackLearning.feedback_id.desc()).limit(100)):
        # Git refs are case-sensitive even on deployments with case-insensitive SQL collations.
        if row.source_branch != task.source_branch:
            continue
        finding = read_json(feedback.item_snapshot_json, {}) or {}
        path = finding.get("filePath")
        if path not in paths or not re.fullmatch(r"[a-f0-9]{40}", row.head_sha or ""):
            continue
        if row.head_sha not in ancestors:
            try:
                ancestors[row.head_sha] = subprocess.run(
                    ["git", "-C", str(worktree), "merge-base", "--is-ancestor", row.head_sha, task.after_sha],
                    capture_output=True, timeout=2,
                ).returncode == 0
            except (OSError, subprocess.TimeoutExpired):
                logging.getLogger(__name__).warning("Branch feedback ancestry unavailable for task %s", task.id)
                break
        if not ancestors[row.head_sha]:
            continue
        if not feedback.reason_text:
            if not task.target_branch or row.target_branch != task.target_branch:
                continue
            try:
                unchanged = subprocess.run(
                    ["git", "--literal-pathspecs", "-C", str(worktree), "diff", "--quiet", "--no-ext-diff",
                     row.head_sha, task.after_sha, "--", path], capture_output=True, timeout=2,
                ).returncode == 0
            except (OSError, subprocess.TimeoutExpired):
                unchanged = False
            if not unchanged:
                continue
        item = dict(feedbackId=row.feedback_id, revision=row.revision, taskId=feedback.task_id,
                    executionId=row.execution_id, headSha=row.head_sha, targetBranch=row.target_branch,
                    path=path, title=feedback.risk_title, line=finding.get("startLine"),
                    evidence=str(finding.get("body") or finding.get("description") or "")[:480],
                    reason=(feedback.reason_text or "")[:600])
        if len(json.dumps([*items, item], ensure_ascii=False).encode()) <= 4800:
            items.append(item)
        if len(items) == 6:
            break
    return items
