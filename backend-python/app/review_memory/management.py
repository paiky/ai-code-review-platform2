"""Read-only management views; they do not grant eligibility for Review or sharing."""

from contextlib import contextmanager

from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.review_memory import repository
from app.review_memory.feedback import valid_case_feedback
from app.review_memory.schemas import (
    BindingState,
    MemoryBindingQuery,
    MemoryCaseUsage,
    MemoryLibraryPage,
    MemoryLibraryQuery,
    MemoryLibrarySource,
    MemoryProjectBinding,
    MemoryProjectBindingsPage,
    MemoryProjectRow,
    MemoryProjectsPage,
    MemoryProjectsQuery,
    MemorySourceProjectsPage,
)
from app.review_memory.service import _binding_summary, _is_shared, _source_summary, require_project
from app.review_memory.service import _source_detail, _string_list, get_project_source
from app.review_memory.settings import settings_schema_ready


def get_source(db: Session, source_id: int):
    source = repository.get_source(db, None, source_id)
    if source is None:
        raise AppError("RESOURCE_NOT_FOUND", "Memory source not found", 404)
    if source.project_id is not None:
        return get_project_source(db, source.project_id, source_id)
    if source.kind not in {"STANDARD", "ARCHITECTURE"} or source.origin == "FEEDBACK":
        raise AppError("MEMORY_DATA_INVALID", "Project cases require a real project", 409)
    return _source_detail(db, source, None, management=True)


def get_original(db: Session, source_id: int) -> tuple[str, bytes]:
    get_source(db, source_id)
    source = repository.get_source(db, None, source_id)
    if source.original_filename is None or source.original_bytes is None:
        raise AppError("RESOURCE_NOT_FOUND", "Memory source has no original file", 404)
    return source.original_filename, source.original_bytes


@contextmanager
def _reader(db: Session):
    bind = db.get_bind()
    if bind.dialect.name in {"mysql", "mariadb"}:
        bind = bind.execution_options(isolation_level="REPEATABLE READ")
    with Session(bind=bind, autoflush=False) as reader:
        yield reader


def _case_status(row) -> str:
    source, project_name, enabled, binding, feedback, has_entries = row
    if source.state in ("DELETED", "DRAFT"):
        return source.state
    if source.deleted_at is not None:
        return "DELETED"
    if project_name is None:
        return "PROJECT_MISSING"
    if source.origin == "FEEDBACK" and not valid_case_feedback(source, source.project_id, feedback):
        return "FEEDBACK_STALE"
    if source.state != "PUBLISHED":
        return "DISABLED"
    if enabled is None:
        return "SETTINGS_PENDING"
    if not enabled:
        return "MEMORY_DISABLED"
    if binding is None:
        return "UNBOUND"
    if binding.state != BindingState.ACTIVE:
        return "REMOVED"
    return "EFFECTIVE" if has_entries else "NO_ENTRIES"


def _case_page(reader: Session, query: MemoryLibraryQuery):
    rows, total = repository.library_case_rows(
        reader, query, settings_ready=settings_schema_ready(reader)
    )
    start = (query.page_no - 1) * query.page_size
    matched = 0
    sources = []
    usage = {}
    for row in rows:
        status = _case_status(row)
        if query.case_effective is not None:
            if (status == "EFFECTIVE") != query.case_effective:
                continue
            matched += 1
            if not start < matched <= start + query.page_size:
                continue
        source, project_name, _, binding, feedback, _ = row
        sources.append(source)
        usage[source.id] = MemoryCaseUsage(
            status=status,
            project_name=project_name,
            task_id=feedback.task_id if feedback is not None else None,
            binding_paths=_string_list(binding.path_globs_json) if binding is not None else [],
        )
    return sources, matched if total is None else total, usage


def list_library(db: Session, query: MemoryLibraryQuery) -> MemoryLibraryPage:
    query = MemoryLibraryQuery.model_validate(query.model_dump())
    with _reader(db) as reader:
        usage = {}
        if query.category == "CASE":
            sources, total, usage = _case_page(reader, query)
        else:
            sources, total = repository.list_library_sources(reader, query)
        summaries = repository.library_binding_summaries(reader, [source.id for source in sources])
        targets = repository.library_entry_targets(reader, [source.id for source in sources])
        items = []
        for source in sources:
            count, project_ids = summaries.get(source.id, (0, []))
            source_targets = targets.get(source.id, [])
            items.append(
                MemoryLibrarySource(
                    **_source_summary(source, can_manage=True).model_dump(),
                    case_usage=usage.get(source.id),
                    active_binding_count=count,
                    using_project_ids=project_ids,
                    using_projects_truncated=count > len(project_ids),
                    target_types=sorted(target for target in source_targets if target is not None),
                    has_unrestricted_target=None in source_targets,
                    has_entries=bool(source_targets),
                )
            )
        return MemoryLibraryPage(
            items=items, total=total, page_no=query.page_no, page_size=query.page_size
        )


def list_memory_projects(db: Session, query: MemoryProjectsQuery) -> MemoryProjectsPage:
    with _reader(db) as reader:
        if query.source_id is not None and repository.get_source(reader, None, query.source_id) is None:
            raise AppError("RESOURCE_NOT_FOUND", "Memory source not found", 404)
        rows, total = repository.list_memory_projects(
            reader, query, settings_ready=settings_schema_ready(reader)
        )
        counts = repository.project_binding_counts(reader, [row.id for row in rows])
        items = []
        for row in rows:
            active, standards, architecture, cases = counts.get(row.id, (0, 0, 0, 0))
            binding = row.ReviewMemoryProjectSource if query.source_id is not None else None
            items.append(
                MemoryProjectRow(
                    project_id=row.id,
                    project_name=row.name,
                    project_status=row.status,
                    memory_enabled=row.memory_enabled,
                    active_binding_count=active,
                    standard_count=standards,
                    architecture_count=architecture,
                    case_count=cases,
                    binding=_binding_summary(binding) if binding is not None else None,
                )
            )
        return MemoryProjectsPage(
            items=items, total=total, page_no=query.page_no, page_size=query.page_size
        )


def list_source_projects(
    db: Session, source_id: int, query: MemoryBindingQuery
) -> MemorySourceProjectsPage:
    query = MemoryBindingQuery.model_validate(query.model_dump())
    with _reader(db) as reader:
        source = repository.get_source(reader, None, source_id)
        if source is None:
            raise AppError("RESOURCE_NOT_FOUND", "Memory source not found", 404)
        bindings, total = repository.list_source_projects(reader, source_id, query)
        return MemorySourceProjectsPage(
            source_id=source.id,
            source_version=source.version,
            items=[_binding_summary(binding) for binding in bindings],
            total=total,
            page_no=query.page_no,
            page_size=query.page_size,
        )


def list_project_bindings(
    db: Session, project_id: int, query: MemoryBindingQuery
) -> MemoryProjectBindingsPage:
    query = MemoryBindingQuery.model_validate(query.model_dump())
    with _reader(db) as reader:
        require_project(reader, project_id)
        rows, total = repository.list_project_bindings(reader, project_id, query)
        items = []
        for binding, source, has_active_entries in rows:
            owner = source is not None and source.project_id == project_id
            items.append(
                MemoryProjectBinding(
                    source_id=binding.source_id,
                    binding=_binding_summary(binding),
                    source=_source_summary(source, binding, owner) if source is not None else None,
                    source_missing=source is None,
                    has_active_entries=source is not None and bool(has_active_entries),
                    can_read_source=source is not None
                    and (owner or binding.state == BindingState.ACTIVE and _is_shared(source)),
                )
            )
        return MemoryProjectBindingsPage(
            project_id=project_id,
            items=items,
            total=total,
            page_no=query.page_no,
            page_size=query.page_size,
        )
