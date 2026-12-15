from __future__ import annotations

from collections import Counter
from concurrent.futures import Future, ThreadPoolExecutor, wait
from dataclasses import dataclass
from pathlib import Path
import re
import subprocess
from threading import BoundedSemaphore, Event, Lock
from time import monotonic
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from app.agent_review_spike.diff import DiffSection, owned_diff_sections
from app.agent_review_spike.mr_diff import fixed_repo_git
from app.agent_review_spike.workspace import ReviewToolError, validate_review_path


MAX_CANDIDATES = 50
ANCHOR_WAIT_SECONDS = 0.5
_ANCHOR_WORKERS = 2
_ANCHOR_CAPACITY = 64
_MAX_ANCHOR_BLOB_BYTES = 512 * 1024
_OBJECT_ID = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})")
_HUNK = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")
Side = Literal["OLD", "NEW"]


class AnchorQuote(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    text: str = Field(min_length=1, max_length=600)
    side: Side | None = None

    @model_validator(mode="after")
    def require_text(self) -> AnchorQuote:
        if not self.text.strip():
            raise ValueError("An anchor quote must contain source text")
        return self


class AnchorLocation(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    filePath: str = Field(min_length=1, max_length=1024)
    side: Side
    source: Literal["FIXED_COMMIT"] | None = None
    startLine: int = Field(ge=1, lt=2**31)
    endLine: int = Field(ge=1, lt=2**31)

    @model_validator(mode="after")
    def validate_range(self) -> AnchorLocation:
        if self.endLine < self.startLine:
            raise ValueError("Invalid anchor range")
        return self


class AnchorResult(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    status: Literal["MATCHED", "AMBIGUOUS", "UNMATCHED", "UNAVAILABLE"]
    location: AnchorLocation | None = None
    method: Literal["MODEL_RELOCATED"] | None = None
    reasonCode: Literal[
        "MISSING_DIFF", "INVALID_QUOTE", "INVALID_CANDIDATE", "QUEUE_FULL",
        "TIME_BUDGET", "CANCELLED", "LOCATION_FAILED",
    ] | None = None

    @model_validator(mode="after")
    def validate_result(self) -> AnchorResult:
        if self.method and self.status != "MATCHED":
            raise ValueError("A relocated anchor requires a verified location")
        if (self.status == "MATCHED") != (self.location is not None):
            raise ValueError("Only matched anchors have a location")
        if (self.status == "UNAVAILABLE") != (self.reasonCode is not None):
            raise ValueError("Unavailable anchors require a reason code")
        return self


class AnchorCompletion(AnchorResult):
    findingIndex: int = Field(ge=0, lt=50)
    groupId: int = Field(ge=1, le=250)
    passNo: int = Field(ge=1, le=3)


class RelocationProof(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    original: AnchorQuote
    path: str = Field(min_length=1, max_length=1024)
    side: Side
    text: str = Field(min_length=1, max_length=600)
    before: str = Field(max_length=600)
    after: str = Field(max_length=600)


@dataclass(frozen=True)
class _SideHunk:
    path: str
    side: Side
    start: int
    line_count: int
    text: str


class FindingAnchorIndex:
    """Index each owned patch once on its first lookup, including across passes."""

    def __init__(
        self, sections: dict[str, DiffSection], *, worktree: Path | None = None,
        snapshot: dict[str, Any] | None = None, workspace_root: Path | None = None,
    ) -> None:
        self._sections = sections
        self._locks = {path: Lock() for path in sections}
        self._hunks: dict[str, tuple[_SideHunk, ...]] = {}
        self._snapshot = snapshot or {}
        self._git = fixed_repo_git(worktree, snapshot, workspace_root) if worktree and snapshot else None
        self._blobs: dict[tuple[str, Side], _SideHunk | None] = {}

    def _for_file(self, file_path: str) -> tuple[_SideHunk, ...]:
        lock = self._locks.get(file_path)
        if lock is None:
            return ()
        with lock:
            if file_path not in self._hunks:
                self._hunks[file_path] = _index_patch(self._sections[file_path], file_path)
            return self._hunks[file_path]

    def locate(self, file_path: str, quote: AnchorQuote) -> AnchorResult:
        hunks = self._for_file(file_path)
        needle = quote.text.replace("\r\n", "\n").strip("\n")
        line_count = needle.count("\n") + 1
        needle = f"\n{needle}\n"
        matches: dict[tuple[str, int, int], Side] = {}
        for hunk in hunks:
            if quote.side is not None and quote.side != hunk.side:
                continue
            offset = hunk.text.find(needle)
            while offset >= 0:
                start = hunk.start + hunk.text.count("\n", 0, offset)
                key = (hunk.path, start, start + line_count - 1)
                matches[key] = "NEW" if hunk.side == "NEW" else matches.get(key, "OLD")
                if len(matches) > 1:
                    return AnchorResult(status="AMBIGUOUS")
                offset = hunk.text.find(needle, offset + 1)
        if not matches:
            if quote.side and (blob := self._fixed_file(file_path, quote.side)):
                offset = blob.text.find(needle)
                if offset >= 0:
                    if blob.text.find(needle, offset + 1) >= 0:
                        return AnchorResult(status="AMBIGUOUS")
                    start = blob.text.count("\n", 0, offset) + 1
                    return AnchorResult(status="MATCHED", location=AnchorLocation(
                        filePath=blob.path, side=blob.side, startLine=start, endLine=start + line_count - 1,
                        source="FIXED_COMMIT",
                    ))
                return AnchorResult(status="UNMATCHED")
            return (AnchorResult(status="UNMATCHED") if hunks
                    else AnchorResult(status="UNAVAILABLE", reasonCode="MISSING_DIFF"))
        (path, start, end), side = next(iter(matches.items()))
        return AnchorResult(status="MATCHED", location=AnchorLocation(
            filePath=path, side=side, startLine=start, endLine=end,
        ))

    def contains(self, file_path: str, location: AnchorLocation) -> bool:
        if location.source == "FIXED_COMMIT":
            blob = self._fixed_file(file_path, location.side)
            return bool(blob and blob.path == location.filePath
                        and location.endLine <= blob.line_count)
        return any(
            hunk.path == location.filePath and hunk.side == location.side
            and hunk.start <= location.startLine <= location.endLine < hunk.start + hunk.line_count
            for hunk in self._for_file(file_path)
        )

    def relocation_material(self, path: str, quote: AnchorQuote) -> list[dict]:
        if quote.side is None or len(quote.text.splitlines()) != 1:
            return []
        hunks = [h for h in self._for_file(path) if h.side == quote.side]
        if sum(len(h.text) for h in hunks) > 16_000:
            return []
        return [{"path": h.path, "startLine": h.start, "lines": h.text[1:-1].split("\n")} for h in hunks]

    def verify_relocation(self, finding: dict, proof: RelocationProof) -> AnchorResult | None:
        path = finding["filePath"]
        if proof.side != proof.original.side or not (proof.before.strip() or proof.after.strip()):
            return None
        issue = f"{finding.get('title', '')} {finding.get('body', '')}"
        original = proof.original.text.strip()
        # A unique exact quote elsewhere in the snapshot already belongs to the local path.
        if self.locate(path, proof.original).status not in ("UNMATCHED", "AMBIGUOUS"):
            return None
        matches = []
        for hunk in self.relocation_material(path, proof.original):
            lines = hunk["lines"]
            for i, line in enumerate(lines):
                if not _related_anchor_line(original, line.strip(), issue):
                    continue
                before = lines[i - 1] if i else ""
                after = lines[i + 1] if i + 1 < len(lines) else ""
                matches.append((hunk["path"], hunk["startLine"] + i, line, before, after))
        if len(matches) > 1:
            # Only the finding can disambiguate repeated lines, independently of the model's choice.
            matches = [m for m in matches if any(len(s.strip()) >= 8 and s.strip() in issue for s in m[3:])]
        if len(matches) != 1:
            return None
        actual_path, number, line, before, after = matches[0]
        if (proof.path, proof.text, proof.before, proof.after) != (actual_path, line, before, after):
            return None
        return AnchorResult(status="MATCHED", method="MODEL_RELOCATED", location=AnchorLocation(
            filePath=actual_path, side=proof.side, startLine=number, endLine=number,
        ))

    def _fixed_file(self, file_path: str, side: Side) -> _SideHunk | None:
        if self._git is None or (lock := self._locks.get(file_path)) is None:
            return None
        key = (file_path, side)
        with lock:
            if key not in self._blobs:
                self._blobs[key] = self._read_fixed_file(self._sections[file_path], side)
            return self._blobs[key]

    def _read_fixed_file(self, section: DiffSection, side: Side) -> _SideHunk | None:
        git, env = self._git
        commit = str(self._snapshot.get("baseSha" if side == "OLD" else "headSha") or "").lower()
        path = section.old_path if side == "OLD" else section.new_path
        if not path or not _OBJECT_ID.fullmatch(commit) or not commit.strip("0"):
            return None
        deadline = monotonic() + 0.4
        try:
            validate_review_path(path)
            entry = subprocess.run(
                [*git, "ls-tree", "-lz", f"{commit}^{{commit}}", "--", path],
                capture_output=True, env=env, check=True, timeout=0.4,
            ).stdout.decode("utf-8")
            metadata, separator, name = entry.partition("\t")
            fields = metadata.split()
            if (not separator or name != path + "\0" or len(fields) != 4
                    or fields[0] not in {"100644", "100755"} or fields[1] != "blob"
                    or not _OBJECT_ID.fullmatch(fields[2]) or not 0 < int(fields[3]) <= _MAX_ANCHOR_BLOB_BYTES):
                return None
            remaining = deadline - monotonic()
            if remaining <= 0:
                return None
            data = subprocess.run(
                [*git, "cat-file", "blob", fields[2]], capture_output=True,
                env=env, check=True, timeout=remaining,
            ).stdout
            if len(data) != int(fields[3]) or b"\0" in data:
                return None
            contents = data.decode("utf-8").replace("\r\n", "\n").removesuffix("\n")
        except (OSError, ValueError, ReviewToolError, subprocess.SubprocessError):
            return None
        return _SideHunk(path, side, 1, contents.count("\n") + 1, f"\n{contents}\n")


def _related_anchor_line(original: str, line: str, issue: str) -> bool:
    if not line or len(line) > 600:
        return False
    names = {name for name in re.findall(r"[A-Za-z_]\w*", original)
             if name.upper() not in {"SELECT", "FROM", "AS", "ORDER", "GROUP", "BY", "WHERE", "AND", "OR"}}
    refers_to_line = any(re.search(rf"(?<![A-Za-z0-9_]){re.escape(name)}(?![A-Za-z0-9_])", issue, re.I)
                         for name in names)
    if original == line:
        return refers_to_line
    # Normalize identifier qualifiers only for simple unquoted SQL expressions.
    if (re.fullmatch(r"(?:SELECT|ORDER BY|GROUP BY|WHERE|AND) [\w., *=]+", line, re.I)
            and "." not in original
            and re.sub(r"\b[A-Za-z_]\w*\.(?=[A-Za-z_])", "", line) == original):
        return refers_to_line
    # A model sometimes quotes the expected trailing clause. Require the exact parameterized
    # prefix and independent mention of the missing clause in the submitted finding.
    if not (original.startswith(line + " ") and re.search(r"[#$]\{\w+\}", line)):
        return False
    clause = re.fullmatch(r"\s*(\w{3,})\s+[#$]\{\w+\}", original[len(line):])
    return bool(clause and re.search(r"缺少|缺失|遗漏|忽略|未使用|未应用|没有|只使用|未包含|missing|omit|ignor|unused|only",
                                     issue, re.I) and clause[1].casefold() in issue.casefold())


def _index_patch(section: DiffSection, file_path: str) -> tuple[_SideHunk, ...]:
    old_path = section.old_path
    if old_path is None and section.text.startswith("@@ "):
        old_path = file_path
    lines = section.patch.split("\n")
    headers = [(index, match) for index, line in enumerate(lines) if (match := _HUNK.match(line))]
    if not headers:
        return ()
    hunks = []
    for (index, match), end in zip(headers, [*(index for index, _ in headers[1:]), len(lines)], strict=True):
        old, new = [], []
        for line in lines[index + 1 : end]:
            if line.startswith((" ", "-")):
                old.append(line[1:])
            if line.startswith((" ", "+")):
                new.append(line[1:])
            if not line.startswith((" ", "-", "+", "\\ No newline at end of file")):
                return ()
        if len(old) != int(match[2] or 1) or len(new) != int(match[4] or 1):
            return ()
        old_start, new_start = int(match[1]), int(match[3])
        if (old and not 1 <= old_start <= 2**31 - len(old)
                or new and not 1 <= new_start <= 2**31 - len(new)):
            return ()
        if old and old_path:
            hunks.append(_SideHunk(old_path, "OLD", old_start, len(old), "\n" + "\n".join(old) + "\n"))
        if new and section.new_path:
            hunks.append(_SideHunk(section.new_path, "NEW", new_start, len(new), "\n" + "\n".join(new) + "\n"))
    return tuple(hunks)


def attach_finding_anchors(
    findings: list[dict[str, Any]], value: Any, coverage: list[dict[str, Any]], diff: str,
    *, worktree: Path | None = None, snapshot: dict[str, Any] | None = None, workspace_root: Path | None = None,
    relocation_enabled: bool = False, original_diff_paths: set[str] | None = None,
) -> list[dict[str, Any]]:
    if not isinstance(value, list) or not value or len(value) > 50:
        return findings
    group_paths = {group["groupId"]: set(group["paths"]) for group in coverage}
    paths = {path for group in group_paths.values() for path in group}
    index = FindingAnchorIndex(
        owned_diff_sections(diff, list(paths), unified=True),
        worktree=worktree, snapshot=snapshot, workspace_root=workspace_root,
    )
    indices = Counter(
        item["findingIndex"] for item in value
        if isinstance(item, dict) and type(item.get("findingIndex")) is int
    )
    result = list(findings)
    for item in value:
        try:
            if not isinstance(item, dict):
                continue
            anchor = AnchorCompletion.model_validate({k: v for k, v in item.items() if k != "relocationProof"})
        except ValidationError:
            continue
        number = anchor.findingIndex
        if number >= len(findings) or indices[number] != 1:
            continue
        finding = findings[number]
        if finding["filePath"] not in group_paths.get(anchor.groupId, ()):
            continue
        if anchor.method:
            if not relocation_enabled or (original_diff_paths is not None and finding["filePath"] not in original_diff_paths):
                continue
            try:
                proof = RelocationProof.model_validate(item.get("relocationProof"))
            except ValidationError:
                continue
            verified = index.verify_relocation(finding, proof)
            if not verified or verified.location != anchor.location:
                continue
        if anchor.location and not index.contains(finding["filePath"], anchor.location):
            continue
        result[number] = {**finding, "anchor": anchor.model_dump(
            exclude_none=True, exclude={"findingIndex", "groupId", "passNo"},
        )}
    return result


class AnchorPool:
    def __init__(self, cancelled: Event) -> None:
        self.cancelled = cancelled
        self._executor = ThreadPoolExecutor(max_workers=_ANCHOR_WORKERS, thread_name_prefix="finding-anchor")
        self._capacity = BoundedSemaphore(_ANCHOR_CAPACITY)

    def submit(self, index: FindingAnchorIndex, path: str, quote: AnchorQuote) -> Future[AnchorResult] | None:
        if self.cancelled.is_set() or not self._capacity.acquire(blocking=False):
            return None
        try:
            future = self._executor.submit(index.locate, path, quote)
        except BaseException:
            self._capacity.release()
            raise
        future.add_done_callback(lambda _: self._capacity.release())
        return future

    def await_results(self, futures: set[Future[AnchorResult]], deadline: float) -> None:
        pending = futures
        while pending and not self.cancelled.is_set():
            remaining = deadline - monotonic()
            if remaining <= 0:
                return
            _, pending = wait(pending, timeout=min(remaining, 0.05))

    def close(self) -> None:
        self._executor.shutdown(wait=False, cancel_futures=True)
