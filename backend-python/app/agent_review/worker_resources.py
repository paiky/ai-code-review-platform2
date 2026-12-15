"""Worker-local Docker cgroup measurements and the bounded process-heartbeat window."""

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys
import time

from pydantic import AwareDatetime, BaseModel, Field, ValidationError


WINDOW_MINUTES = 15
SAMPLE_MAX_AGE_SECONDS = 60


class WorkerResourceSample(BaseModel):
    sampled_at: AwareDatetime = Field(alias="sampledAt")
    interval_seconds: float = Field(alias="intervalSeconds", gt=0, le=SAMPLE_MAX_AGE_SECONDS, allow_inf_nan=False)
    cpu_cores: float = Field(alias="cpuCores", ge=0, le=2**31, allow_inf_nan=False)
    cpu_quota_cores: float | None = Field(default=None, alias="cpuQuotaCores", gt=0, le=2**31, allow_inf_nan=False)
    memory_bytes: int = Field(alias="memoryBytes", ge=0, le=2**63 - 1)
    memory_limit_bytes: int | None = Field(default=None, alias="memoryLimitBytes", gt=0, le=2**63 - 1)


def _container_v1_counters(membership: list[str]) -> tuple[int, float | None, int, int | None]:
    # Docker v1 binds each controller at the container's cgroup root. A host-root
    # mount would expose server-wide usage and must not be counted per Worker.
    owners = {}
    for line in membership:
        _, controllers, group = line.split(":", 2)
        if re.fullmatch(r"/(?:[^/]+/)*(?:[0-9a-f]{64}|docker-[0-9a-f]{64}\.scope)", group):
            owners.update(dict.fromkeys(controllers.split(","), group))
    mounts = {}
    for line in Path("/proc/self/mountinfo").read_text().splitlines():
        mount, fs = line.split(" - ", 1)
        kind, _, options = fs.split()
        if kind != "cgroup":
            continue
        root, target = mount.split()[3:5]
        for controller in ("cpu", "cpuacct", "memory"):
            if controller in options.split(",") and owners.get(controller) == root:
                mounts[controller] = Path(target)
    usage_ns = int((mounts["cpuacct"] / "cpuacct.usage").read_text())
    quota = int((mounts["cpu"] / "cpu.cfs_quota_us").read_text())
    period = int((mounts["cpu"] / "cpu.cfs_period_us").read_text())
    memory = int((mounts["memory"] / "memory.usage_in_bytes").read_text())
    limit = int((mounts["memory"] / "memory.limit_in_bytes").read_text())
    unlimited = sys.maxsize - sys.maxsize % os.sysconf("SC_PAGE_SIZE")
    return usage_ns, None if quota == -1 else quota / period, memory, None if limit >= unlimited else limit


class WorkerResourceSampler:
    def __init__(self):
        self.previous = None

    def sample(self) -> dict | None:
        root = Path("/sys/fs/cgroup")
        try:
            if not Path("/.dockerenv").is_file():
                return None
            membership = Path("/proc/self/cgroup").read_text().splitlines()
            if "0::/" in membership and (root / "cpu.stat").is_file():
                counters = dict(line.split() for line in (root / "cpu.stat").read_text().splitlines())
                usage = int(counters["usage_usec"]) * 1000
                quota, period = (root / "cpu.max").read_text().split()
                cpu_quota = None if quota == "max" else int(quota) / int(period)
                memory = int((root / "memory.current").read_text())
                limit = (root / "memory.max").read_text().strip()
                memory_limit = None if limit == "max" else int(limit)
            else:
                usage, cpu_quota, memory, memory_limit = _container_v1_counters(membership)
            current = time.monotonic()
            previous, self.previous = self.previous, (current, usage)
            if previous is None or usage < previous[1]:
                return None
            interval = current - previous[0]
            if not 0 < interval <= SAMPLE_MAX_AGE_SECONDS:
                return None
            return WorkerResourceSample(
                sampledAt=datetime.now(timezone.utc), intervalSeconds=interval,
                cpuCores=(usage - previous[1]) / (1_000_000_000 * interval),
                cpuQuotaCores=cpu_quota, memoryBytes=memory, memoryLimitBytes=memory_limit,
            ).model_dump(by_alias=True, mode="json")
        except (OSError, ValueError, KeyError, ArithmeticError):
            self.previous = None
            return None


def utc_seconds(value: datetime) -> int:
    return int((value if value.tzinfo else value.replace(tzinfo=timezone.utc)).timestamp())


def valid_sample(value: object, at: int) -> WorkerResourceSample | None:
    if not isinstance(value, dict):
        return None
    try:
        sample = WorkerResourceSample.model_validate(value)
        if -2 <= at - utc_seconds(sample.sampled_at) <= SAMPLE_MAX_AGE_SECONDS:
            return sample
    except (ValidationError, ValueError, OverflowError, OSError):
        pass
    return None


def read_resource_window(raw: str | None) -> dict[int, dict]:
    try:
        rows = json.loads(raw) if raw else []
    except (TypeError, ValueError):
        return {}
    if not isinstance(rows, list):
        return {}
    return {
        row["at"] // 60: row for row in rows[-(WINDOW_MINUTES + 1):]
        if isinstance(row, dict) and type(row.get("at")) is int
    }


def update_resource_window(raw: str | None, value: object, now: datetime) -> str:
    at = utc_seconds(now)
    minute = at // 60
    rows = read_resource_window(raw)
    sample = valid_sample(value, at)
    rows[minute] = {"at": at, "sample": sample.model_dump(by_alias=True, mode="json") if sample else None}
    return json.dumps([row for bucket, row in sorted(rows.items()) if minute - WINDOW_MINUTES <= bucket <= minute],
                      separators=(",", ":"))
