from __future__ import annotations

import os
from pathlib import Path
from itertools import batched
import re
import subprocess
from tempfile import TemporaryFile
from threading import Event
from time import monotonic
from typing import Any

from app.agent_review_spike.diff import DiffSection, split_diff_sections
from app.agent_review_spike.workspace import ReviewToolError, validate_review_path


_COMMIT_SHA = re.compile(r"[0-9a-f]{40}|[0-9a-f]{64}")
_MAX_PATCH_BYTES = 8 * 1024 * 1024
_MAX_RESTORED_BYTES = 32 * 1024 * 1024
_GIT_TIMEOUT_SECONDS = 30
MISSING_DIFF_REASONS = frozenset({"AGENT_MR_DIFF_UNAVAILABLE", "AGENT_MR_DIFF_TOO_LARGE"})
_NON_REGULAR_MODE = re.compile(
    r"^(?:(?:old mode|new mode|new file mode|deleted file mode) |index [^\n ]+ )(?:120000|160000)$",
    re.MULTILINE,
)


def validate_mr_diff_section(section: DiffSection, path: str, old_path: str) -> bool:
    aliases = {item for item in (section.old_path, section.new_path) if item is not None}
    header = section.text.partition("\n@@ ")[0]
    return (
        aliases == {old_path, path}
        and (section.new_path or section.old_path) == path
        and (old_path == path or section.old_path == old_path)
        and not _NON_REGULAR_MODE.search(header)
    )


def fixed_repo_git(
    worktree: Path, snapshot: dict[str, Any], workspace_root: Path | None,
) -> tuple[list[str], dict[str, str]] | None:
    git = ["git", "--no-replace-objects", "--literal-pathspecs", "-C", str(worktree),
           "-c", f"safe.directory={worktree}"]
    if workspace_root is not None:
        root = workspace_root.resolve()
        relative = snapshot.get("gitDir")
        git_dir = (root / relative).resolve() if isinstance(relative, str) and not Path(relative).is_absolute() else root
        if git_dir == root or not git_dir.is_relative_to(root) or not git_dir.is_dir():
            return None
        git.extend((f"--git-dir={git_dir}", f"--work-tree={worktree}"))
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith("GIT_")}
    env.update(GIT_NO_LAZY_FETCH="1", GIT_TERMINAL_PROMPT="0", GIT_OPTIONAL_LOCKS="0")
    return git, env


def _read_git_batches(
    git: list[str], env: dict[str, str], snapshot: dict[str, Any], paths: list[str],
    sections: dict[str, DiffSection], missing: dict[str, str], deadline: float, cancel_event: Event | None,
) -> None:
    remaining = _MAX_RESTORED_BYTES
    old_paths = snapshot.get("oldPaths") or {}
    # Keep both aliases in the same pathspec. Bound argv even on long Windows paths.
    for batch in batched(paths, 32):
        timeout = deadline - monotonic()
        if timeout <= 0 or (cancel_event is not None and cancel_event.is_set()):
            break
        allowed = {}
        for path in batch:
            try:
                allowed[validate_review_path(path)] = validate_review_path(old_paths.get(path, path))
            except ReviewToolError:
                continue
        if not allowed:
            continue
        if not remaining:
            missing.update(dict.fromkeys(allowed, "AGENT_MR_DIFF_TOO_LARGE"))
            continue
        pathspecs = dict.fromkeys([*allowed, *allowed.values()])
        with TemporaryFile() as output:
            try:
                subprocess.run(
                    [*git, "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=all",
                     "--src-prefix=a/", "--dst-prefix=b/", "--unified=3", "--find-renames",
                     snapshot["baseSha"], snapshot["headSha"], "--", *pathspecs],
                    stdout=output, stderr=subprocess.DEVNULL, env=env, timeout=timeout, check=True,
                )
            except (OSError, subprocess.SubprocessError):
                continue
            # Index file boundaries on disk. A giant hunk or line must not hide the next file.
            end = output.tell()
            offsets = []
            output.seek(0)
            line_start = True
            while chunk := output.readline(65536):
                if line_start and chunk.startswith(b"diff --git "):
                    offsets.append(output.tell() - len(chunk))
                line_start = chunk.endswith(b"\n")
            for start, stop in zip(offsets, [*offsets[1:], end]):
                if monotonic() >= deadline or (cancel_event is not None and cancel_event.is_set()):
                    return
                size = stop - start
                output.seek(start)
                too_large = size > min(remaining, _MAX_PATCH_BYTES)
                data = output.readline(65536) if too_large else output.read(size)
                try:
                    candidates = split_diff_sections(data.decode("utf-8"))
                except UnicodeDecodeError:
                    continue
                if len(candidates) != 1:
                    continue
                section = candidates[0]
                path = section.new_path or section.old_path
                if path not in allowed or not validate_mr_diff_section(section, path, allowed[path]):
                    continue
                if too_large:
                    missing[path] = "AGENT_MR_DIFF_TOO_LARGE"
                else:
                    sections[path] = section
                    missing.pop(path, None)
                    remaining -= size


def restore_mr_diff_sections(
    worktree: Path,
    snapshot: dict[str, Any],
    paths: list[str],
    sections: dict[str, DiffSection],
    cancel_event: Event | None = None,
    *,
    workspace_root: Path | None = None,
    local_git: bool = False,
) -> tuple[int, dict[str, str]]:
    """Recover missing sections from the exact MR commits in the shared worktree."""
    base = str(snapshot.get("baseSha") or "").lower()
    head = str(snapshot.get("headSha") or "").lower()
    missing = {path: "AGENT_MR_DIFF_UNAVAILABLE" for path in paths if path not in sections}
    restored = 0
    repo = fixed_repo_git(worktree, snapshot, workspace_root)
    if repo is None:
        sections.clear()
        return 0, dict.fromkeys(paths, "AGENT_MR_WORKTREE_MISMATCH")
    git, env = repo
    if _COMMIT_SHA.fullmatch(head) and head.strip("0"):
        try:
            current = subprocess.run(
                [*git, "rev-parse", "--verify", "HEAD"], stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL, env=env, timeout=5, check=True,
            ).stdout.strip().decode("ascii")
        except (OSError, ValueError, subprocess.SubprocessError):
            current = ""
        if current != head:
            sections.clear()
            return 0, dict.fromkeys(paths, "AGENT_MR_WORKTREE_MISMATCH")
    if not missing or not all(_COMMIT_SHA.fullmatch(ref) and ref.strip("0") for ref in (base, head)):
        return restored, missing

    try:
        subprocess.run(
            [*git, "cat-file", "-e", f"{base}^{{commit}}"], stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, env=env, timeout=5, check=True,
        )
    except (OSError, subprocess.SubprocessError):
        return restored, missing

    deadline = monotonic() + _GIT_TIMEOUT_SECONDS
    if local_git:
        _read_git_batches(git, env, snapshot, list(missing), sections, missing, deadline, cancel_event)
        return len(paths) - len(missing), missing
    remaining = _MAX_RESTORED_BYTES
    old_paths = snapshot.get("oldPaths") or {}
    for path in list(missing):
        timeout = deadline - monotonic()
        if (cancel_event is not None and cancel_event.is_set()) or timeout <= 0:
            break
        try:
            old_path = validate_review_path(old_paths.get(path, path))
            validate_review_path(path)
        except ReviewToolError:
            continue
        limit = min(remaining, _MAX_PATCH_BYTES)
        if limit <= 0:
            missing[path] = "AGENT_MR_DIFF_TOO_LARGE"
            continue
        renamed = old_path != path
        pathspecs = [old_path, path] if renamed else [path]
        try:
            with TemporaryFile() as output:
                subprocess.run(
                    [*git, "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=all",
                     "--src-prefix=a/", "--dst-prefix=b/", "--unified=3",
                     "--find-renames" if renamed else "--no-renames", base, head, "--", *pathspecs],
                    stdout=output, stderr=subprocess.DEVNULL, env=env, timeout=timeout, check=True,
                )
                output.seek(0)
                data = output.read(limit + 1)
            if len(data) > limit:
                missing[path] = "AGENT_MR_DIFF_TOO_LARGE"
                continue
            candidates = split_diff_sections(data.decode("utf-8"))
        except (OSError, UnicodeDecodeError, subprocess.SubprocessError):
            continue
        if len(candidates) == 1 and validate_mr_diff_section(candidates[0], path, old_path):
            # Git also returns sections for binary, empty, mode-only and pure rename changes.
            sections[path] = candidates[0]
            del missing[path]
            remaining -= len(data)
            restored += 1
    return restored, missing
