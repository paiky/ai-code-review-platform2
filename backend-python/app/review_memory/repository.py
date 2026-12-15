from sqlalchemy import and_, case, exists, func, literal, or_, select
from sqlalchemy.orm import Session, selectinload, undefer

from app.project_integration.models import Project, ProjectReviewSettings
from app.project_review_policy.models import ProjectReviewPolicy
from app.review_feedback.models import ReviewItemFeedback
from app.review_memory.models import (
    ReviewMemoryBindingEntry,
    ReviewMemoryEntry,
    ReviewMemoryProjectSource,
    ReviewMemorySource,
    ReviewMemoryWriteback,
)
from app.review_memory.schemas import (
    BindingState,
    EntryState,
    LoadMode,
    MemoryBindingQuery,
    MemoryLibraryQuery,
    MemoryProjectsQuery,
    MemorySourceQuery,
    SourceState,
    SourceVisibility,
)


def binding_includes_entry():
    selected = exists(select(ReviewMemoryBindingEntry.entry_id).where(
        ReviewMemoryBindingEntry.binding_id == ReviewMemoryProjectSource.id,
        ReviewMemoryBindingEntry.entry_id == ReviewMemoryEntry.id,
    ))
    return or_(
        and_(ReviewMemoryProjectSource.entry_selection_enabled.is_(True), selected),
        and_(ReviewMemoryProjectSource.entry_selection_enabled.is_(False),
             ReviewMemoryProjectSource.target_type.is_(None), ReviewMemoryEntry.target_type.is_(None)),
    )


def shared_source_conditions() -> list:
    return [
        ReviewMemorySource.visibility == SourceVisibility.SHARED,
        ReviewMemorySource.state == SourceState.PUBLISHED,
        ReviewMemorySource.deleted_at.is_(None),
        ReviewMemorySource.kind.in_(("STANDARD", "ARCHITECTURE")),
        ReviewMemorySource.origin != "FEEDBACK",
        or_(
            ReviewMemorySource.replacement_of_id.is_(None),
            ReviewMemorySource.confirmed_at.is_not(None),
        ),
    ]


def get_project(db: Session, project_id: int, *, lock: bool = False) -> Project | None:
    query = select(Project).where(Project.id == project_id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return db.scalar(query)


def get_source(
    db: Session,
    project_id: int | None,
    source_id: int,
    *,
    lock: bool = False,
) -> ReviewMemorySource | None:
    query = select(ReviewMemorySource).where(ReviewMemorySource.id == source_id)
    if project_id is not None:
        query = query.where(ReviewMemorySource.project_id == project_id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return db.scalar(query)


def get_entry(
    db: Session,
    project_id: int,
    source_id: int,
    entry_id: int,
) -> ReviewMemoryEntry | None:
    return db.scalar(
        select(ReviewMemoryEntry)
        .join(ReviewMemorySource, ReviewMemorySource.id == ReviewMemoryEntry.source_id)
        .where(
            ReviewMemorySource.project_id == project_id,
            ReviewMemorySource.id == source_id,
            ReviewMemoryEntry.id == entry_id,
        )
        .options(undefer(ReviewMemoryEntry.content))
    )


def list_entries(
    db: Session, project_id: int | None, source_id: int, *, lock: bool = False
) -> list[ReviewMemoryEntry]:
    query = (
        select(ReviewMemoryEntry)
        .join(ReviewMemorySource, ReviewMemorySource.id == ReviewMemoryEntry.source_id)
        .where(ReviewMemorySource.project_id == project_id, ReviewMemorySource.id == source_id)
        .options(undefer(ReviewMemoryEntry.content))
        .order_by(ReviewMemoryEntry.ordinal, ReviewMemoryEntry.id)
    )
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return list(db.scalars(query))


def list_sources(
    db: Session,
    project_id: int | None,
    filters: MemorySourceQuery,
) -> tuple[list[ReviewMemorySource], int]:
    if project_id is None:
        conditions = shared_source_conditions()
    elif filters.view == "USED":
        binding_conditions = [
            ReviewMemoryProjectSource.source_id == ReviewMemorySource.id,
            ReviewMemoryProjectSource.project_id == project_id,
            ReviewMemoryProjectSource.state == BindingState.ACTIVE,
        ]
        if filters.target_type is not None:
            binding_conditions.append(
                or_(
                    ReviewMemoryProjectSource.target_type.is_(None),
                    ReviewMemoryProjectSource.target_type == filters.target_type,
                )
            )
        conditions = [
            exists(select(ReviewMemoryProjectSource.id).where(*binding_conditions)),
            ReviewMemorySource.state == SourceState.PUBLISHED,
            ReviewMemorySource.deleted_at.is_(None),
            or_(ReviewMemorySource.project_id == project_id, and_(*shared_source_conditions())),
        ]
    else:
        conditions = [ReviewMemorySource.project_id == project_id]
    if filters.state is not None:
        conditions.append(ReviewMemorySource.state == filters.state)
    else:
        conditions.append(ReviewMemorySource.state != SourceState.DELETED)
    if filters.kind is not None:
        conditions.append(ReviewMemorySource.kind == filters.kind)
    entry_conditions = [ReviewMemoryEntry.source_id == ReviewMemorySource.id]
    if filters.target_type is not None:
        entry_conditions.append(
            or_(
                ReviewMemoryEntry.target_type.is_(None),
                ReviewMemoryEntry.target_type == filters.target_type,
            )
            if filters.view == "USED"
            else ReviewMemoryEntry.target_type == filters.target_type
        )
    if filters.issue_type is not None:
        entry_conditions.append(ReviewMemoryEntry.issue_type == filters.issue_type)
    if filters.target_type is not None or filters.issue_type is not None:
        if project_id is None or filters.view == "USED":
            entry_conditions.append(ReviewMemoryEntry.state == EntryState.ACTIVE)
        conditions.append(exists(select(ReviewMemoryEntry.id).where(*entry_conditions)))
    if filters.keyword:
        conditions.append(
            or_(
                ReviewMemorySource.title.contains(filters.keyword, autoescape=True),
                exists(
                    select(ReviewMemoryEntry.id).where(
                        ReviewMemoryEntry.source_id == ReviewMemorySource.id,
                        or_(
                            ReviewMemoryEntry.state == EntryState.ACTIVE,
                            and_(project_id is not None, filters.view == "OWNED"),
                        ),
                        or_(
                            ReviewMemoryEntry.heading.contains(filters.keyword, autoescape=True),
                            ReviewMemoryEntry.content.contains(filters.keyword, autoescape=True),
                        ),
                    )
                ),
            )
        )
    total = db.scalar(select(func.count()).select_from(ReviewMemorySource).where(*conditions)) or 0
    rows = db.scalars(
        select(ReviewMemorySource)
        .where(*conditions)
        .order_by(ReviewMemorySource.updated_at.desc(), ReviewMemorySource.id.desc())
        .offset((filters.page_no - 1) * filters.page_size)
        .limit(filters.page_size)
    )
    return list(rows), total


def _library_conditions(filters: MemoryLibraryQuery) -> list:
    conditions = [
        ReviewMemorySource.state == filters.state
        if filters.state is not None
        else ReviewMemorySource.state != SourceState.DELETED
    ]
    if filters.asset_scope is not None:
        conditions.append(ReviewMemorySource.project_id.is_(None) if filters.asset_scope == "LIBRARY"
                          else ReviewMemorySource.project_id.is_not(None))
    if filters.category is not None:
        conditions.append(
            ReviewMemorySource.kind.in_(
                ("STANDARD", "ARCHITECTURE")
                if filters.category == "DOCUMENT"
                else ("PITFALL", "INCIDENT")
            )
        )
    if filters.owner_project_id is not None:
        conditions.append(ReviewMemorySource.project_id == filters.owner_project_id)
    if filters.case_origin is not None:
        conditions.append(ReviewMemorySource.origin == filters.case_origin)
    if filters.using_project_id is not None:
        conditions.append(
            exists(
                select(ReviewMemoryProjectSource.id).where(
                    ReviewMemoryProjectSource.source_id == ReviewMemorySource.id,
                    ReviewMemoryProjectSource.project_id == filters.using_project_id,
                    ReviewMemoryProjectSource.state == BindingState.ACTIVE,
                ).correlate(ReviewMemorySource)
            )
        )
    if filters.kind is not None:
        conditions.append(ReviewMemorySource.kind == filters.kind)
    entry_conditions = [ReviewMemoryEntry.source_id == ReviewMemorySource.id]
    if filters.target_type is not None:
        entry_conditions.append(ReviewMemoryEntry.target_type == filters.target_type)
    if filters.issue_type is not None:
        entry_conditions.append(ReviewMemoryEntry.issue_type == filters.issue_type)
    if filters.target_type is not None or filters.issue_type is not None:
        conditions.append(exists(select(ReviewMemoryEntry.id).where(*entry_conditions)))
    if filters.keyword:
        conditions.append(
            or_(
                ReviewMemorySource.title.contains(filters.keyword, autoescape=True),
                exists(
                    select(ReviewMemoryEntry.id).where(
                        ReviewMemoryEntry.source_id == ReviewMemorySource.id,
                        or_(
                            ReviewMemoryEntry.heading.contains(filters.keyword, autoescape=True),
                            ReviewMemoryEntry.content.contains(filters.keyword, autoescape=True),
                        ),
                    )
                ),
            )
        )
    return conditions


def list_library_sources(
    db: Session, filters: MemoryLibraryQuery
) -> tuple[list[ReviewMemorySource], int]:
    conditions = _library_conditions(filters)
    total = db.scalar(select(func.count()).select_from(ReviewMemorySource).where(*conditions)) or 0
    rows = db.scalars(
        select(ReviewMemorySource)
        .where(*conditions)
        .order_by(ReviewMemorySource.updated_at.desc(), ReviewMemorySource.id.desc())
        .offset((filters.page_no - 1) * filters.page_size)
        .limit(filters.page_size)
    )
    return list(rows), total


def library_case_rows(db: Session, filters: MemoryLibraryQuery, *, settings_ready: bool):
    source, binding, entry = ReviewMemorySource, ReviewMemoryProjectSource, ReviewMemoryEntry
    feedback = ReviewItemFeedback
    conditions = _library_conditions(filters)
    enabled = (
        func.coalesce(ProjectReviewSettings.memory_enabled, True) if settings_ready else literal(None)
    )
    # Keep both tables in the inner query for the nested chapter selection predicate.
    has_entries = exists(
        select(entry.id)
        .join(binding, binding.source_id == entry.source_id)
        .where(
            entry.source_id == source.id, binding.project_id == source.project_id,
            entry.state == EntryState.ACTIVE, binding_includes_entry(),
        )
        .correlate(source)
    )
    statement = (
        select(source, Project.name, enabled, binding, feedback, has_entries)
        .select_from(source)
        .outerjoin(Project, Project.id == source.project_id)
        .outerjoin(binding, and_(binding.source_id == source.id, binding.project_id == source.project_id))
        .outerjoin(feedback, and_(
            source.origin == "FEEDBACK", feedback.id == source.source_feedback_id,
            feedback.project_id == source.project_id, feedback.source_type == "AI_FINDING",
        ))
        .where(*conditions)
        .order_by(source.updated_at.desc(), source.id.desc())
    )
    if settings_ready:
        statement = statement.outerjoin(
            ProjectReviewSettings, ProjectReviewSettings.project_id == source.project_id
        )
    if filters.case_effective is not None:
        # The feedback digest uses Python canonicalization. Page only after checking it.
        return db.execute(statement.execution_options(yield_per=200)), None
    total = db.scalar(select(func.count()).select_from(source).where(*conditions)) or 0
    page = statement.offset((filters.page_no - 1) * filters.page_size).limit(filters.page_size)
    return db.execute(page), total


def library_entry_targets(db: Session, source_ids: list[int]) -> dict[int, list[str | None]]:
    if not source_ids:
        return {}
    rows = db.execute(
        select(ReviewMemoryEntry.source_id, ReviewMemoryEntry.target_type)
        .where(ReviewMemoryEntry.source_id.in_(source_ids))
        .group_by(ReviewMemoryEntry.source_id, ReviewMemoryEntry.target_type)
    )
    result = {}
    for source_id, target_type in rows:
        result.setdefault(source_id, []).append(target_type)
    return result


def library_binding_summaries(
    db: Session, source_ids: list[int]
) -> dict[int, tuple[int, list[int]]]:
    if not source_ids:
        return {}
    counts = (
        select(
            ReviewMemoryProjectSource.source_id,
            func.count().label("total"),
        )
        .where(
            ReviewMemoryProjectSource.source_id.in_(source_ids),
            ReviewMemoryProjectSource.state == BindingState.ACTIVE,
        )
        .group_by(ReviewMemoryProjectSource.source_id)
        .subquery()
    )
    # Scalar subqueries keep the three-project preview bounded on MySQL 5.7 too.
    projects = [
        select(ReviewMemoryProjectSource.project_id)
        .where(
            ReviewMemoryProjectSource.source_id == counts.c.source_id,
            ReviewMemoryProjectSource.state == BindingState.ACTIVE,
        )
        .order_by(ReviewMemoryProjectSource.project_id)
        .offset(index)
        .limit(1)
        .scalar_subquery()
        for index in range(3)
    ]
    rows = db.execute(
        select(counts.c.source_id, counts.c.total, *projects).order_by(counts.c.source_id)
    )
    return {
        source_id: (total, [project_id for project_id in project_ids if project_id is not None])
        for source_id, total, *project_ids in rows
    }


def list_memory_projects(
    db: Session, filters: MemoryProjectsQuery, *, settings_ready: bool
) -> tuple[list, int]:
    enabled = (
        func.coalesce(ProjectReviewSettings.memory_enabled, True) if settings_ready else literal(None)
    )
    statement = select(Project.id, Project.name, Project.status, enabled.label("memory_enabled"))
    if settings_ready:
        statement = statement.outerjoin(
            ProjectReviewSettings, ProjectReviewSettings.project_id == Project.id
        )
    if filters.keyword:
        fields = (Project.name, Project.git_project_id, Project.repository_url)
        statement = statement.where(
            or_(*(field.icontains(filters.keyword, autoescape=True) for field in fields))
        )
    if filters.memory_enabled is not None:
        statement = statement.where(enabled == filters.memory_enabled)
    binding = ReviewMemoryProjectSource
    if filters.has_bindings is not None:
        active = exists(
            select(binding.id)
            .where(binding.project_id == Project.id, binding.state == BindingState.ACTIVE)
            .correlate(Project)
        )
        statement = statement.where(active if filters.has_bindings else ~active)
    if filters.source_id is not None:
        statement = statement.outerjoin(
            binding, and_(binding.project_id == Project.id, binding.source_id == filters.source_id)
        )
        if filters.relation == "UNBOUND":
            statement = statement.where(binding.id.is_(None))
        elif filters.relation:
            statement = statement.where(binding.state == filters.relation)
    total = db.scalar(select(func.count()).select_from(statement.subquery())) or 0
    if filters.source_id is not None:
        statement = statement.add_columns(binding).options(selectinload(binding.selected_entries))
        statement = statement.order_by(case((binding.state == BindingState.ACTIVE, 0), else_=1))
    rows = db.execute(
        statement.order_by(Project.id.desc())
        .offset((filters.page_no - 1) * filters.page_size)
        .limit(filters.page_size)
    )
    return list(rows), total


def project_binding_counts(
    db: Session, project_ids: list[int]
) -> dict[int, tuple[int, int, int, int]]:
    if not project_ids:
        return {}
    binding = ReviewMemoryProjectSource
    kind = ReviewMemorySource.kind
    rows = db.execute(
        select(
            binding.project_id,
            func.count(binding.id),
            func.count(case((kind == "STANDARD", 1))),
            func.count(case((kind == "ARCHITECTURE", 1))),
            func.count(case((kind.in_(("PITFALL", "INCIDENT")), 1))),
        )
        .outerjoin(ReviewMemorySource, ReviewMemorySource.id == binding.source_id)
        .where(binding.project_id.in_(project_ids), binding.state == BindingState.ACTIVE)
        .group_by(binding.project_id)
    )
    return {
        pid: (total, standard, architecture, cases)
        for pid, total, standard, architecture, cases in rows
    }


def list_source_projects(
    db: Session, source_id: int, filters: MemoryBindingQuery
) -> tuple[list[ReviewMemoryProjectSource], int]:
    conditions = [
        ReviewMemoryProjectSource.source_id == source_id,
        ReviewMemoryProjectSource.state == filters.state,
    ]
    total = (
        db.scalar(select(func.count()).select_from(ReviewMemoryProjectSource).where(*conditions))
        or 0
    )
    rows = db.scalars(
        select(ReviewMemoryProjectSource)
        .where(*conditions)
        .order_by(ReviewMemoryProjectSource.project_id, ReviewMemoryProjectSource.id)
        .offset((filters.page_no - 1) * filters.page_size)
        .limit(filters.page_size)
    )
    return list(rows), total


def list_project_bindings(
    db: Session, project_id: int, filters: MemoryBindingQuery
) -> tuple[list, int]:
    conditions = [
        ReviewMemoryProjectSource.project_id == project_id,
        ReviewMemoryProjectSource.state == filters.state,
    ]
    total = (
        db.scalar(select(func.count()).select_from(ReviewMemoryProjectSource).where(*conditions))
        or 0
    )
    active_entries = exists(
        select(ReviewMemoryEntry.id).where(
            ReviewMemoryEntry.source_id == ReviewMemoryProjectSource.source_id,
            ReviewMemoryEntry.state == EntryState.ACTIVE,
        )
    )
    rows = db.execute(
        select(ReviewMemoryProjectSource, ReviewMemorySource, active_entries)
        .options(selectinload(ReviewMemoryProjectSource.selected_entries))
        .outerjoin(ReviewMemorySource, ReviewMemorySource.id == ReviewMemoryProjectSource.source_id)
        .where(*conditions)
        .order_by(ReviewMemoryProjectSource.updated_at.desc(), ReviewMemoryProjectSource.id.desc())
        .offset((filters.page_no - 1) * filters.page_size)
        .limit(filters.page_size)
    )
    return list(rows), total


def get_project_source_binding(
    db: Session, project_id: int, source_id: int, *, lock: bool = False
) -> ReviewMemoryProjectSource | None:
    query = select(ReviewMemoryProjectSource).where(
        ReviewMemoryProjectSource.project_id == project_id,
        ReviewMemoryProjectSource.source_id == source_id,
    )
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return db.scalar(query)


def list_source_bindings(
    db: Session, source_id: int, *, lock: bool = False
) -> list[ReviewMemoryProjectSource]:
    query = (
        select(ReviewMemoryProjectSource)
        .where(ReviewMemoryProjectSource.source_id == source_id)
        .order_by(ReviewMemoryProjectSource.project_id, ReviewMemoryProjectSource.id)
    )
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return list(db.scalars(query))


def project_bindings_by_source(
    db: Session, project_id: int, source_ids: list[int]
) -> dict[int, ReviewMemoryProjectSource]:
    return {
        row.source_id: row
        for row in db.scalars(
            select(ReviewMemoryProjectSource).where(
                ReviewMemoryProjectSource.project_id == project_id,
                ReviewMemoryProjectSource.source_id.in_(source_ids),
            )
        )
    }


def list_project_core_entries(
    db: Session,
    project_id: int,
    *,
    lock: bool = False,
) -> list[tuple[ReviewMemorySource, ReviewMemoryEntry, ReviewMemoryProjectSource]]:
    # Keep all targets and path scopes: publication validates their conservative upper bound.
    query = (
        select(ReviewMemorySource, ReviewMemoryEntry, ReviewMemoryProjectSource)
        .join(ReviewMemoryEntry, ReviewMemoryEntry.source_id == ReviewMemorySource.id)
        .join(
            ReviewMemoryProjectSource,
            ReviewMemoryProjectSource.source_id == ReviewMemorySource.id,
        )
        .where(
            ReviewMemoryProjectSource.project_id == project_id,
            ReviewMemoryProjectSource.state == BindingState.ACTIVE,
            or_(ReviewMemorySource.project_id == project_id, and_(*shared_source_conditions())),
            ReviewMemorySource.state == SourceState.PUBLISHED,
            ReviewMemorySource.deleted_at.is_(None),
            ReviewMemoryEntry.state == "ACTIVE",
            ReviewMemoryEntry.load_mode == LoadMode.CORE,
            binding_includes_entry(),
        )
        .options(undefer(ReviewMemoryEntry.content))
        .order_by(ReviewMemorySource.id, ReviewMemoryEntry.ordinal, ReviewMemoryEntry.id)
    )
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return list(db.execute(query).all())


def legacy_policy_ids(db: Session, project_id: int, feedback_id: int | None) -> list[int]:
    if feedback_id is None:
        return []
    return list(
        db.scalars(
            select(ProjectReviewPolicy.id)
            .where(
                ProjectReviewPolicy.project_id == project_id,
                ProjectReviewPolicy.source_feedback_id == feedback_id,
            )
            .order_by(ProjectReviewPolicy.id)
        )
    )


def has_duplicate_upload(db: Session, project_id: int | None, digest: str) -> bool:
    return (
        db.scalar(
            select(ReviewMemorySource.id)
            .where(
                ReviewMemorySource.project_id == project_id,
                ReviewMemorySource.original_sha256 == digest,
                ReviewMemorySource.state != SourceState.DELETED,
            )
            .limit(1)
        )
        is not None
    )


def get_writeback(
    db: Session,
    project_id: int,
    writeback_id: int,
) -> ReviewMemoryWriteback | None:
    return db.scalar(
        select(ReviewMemoryWriteback)
        .join(ReviewItemFeedback, ReviewItemFeedback.id == ReviewMemoryWriteback.feedback_id)
        .where(
            ReviewItemFeedback.project_id == project_id, ReviewMemoryWriteback.id == writeback_id
        )
    )
