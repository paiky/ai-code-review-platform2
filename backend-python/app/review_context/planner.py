from __future__ import annotations

from collections import Counter
from typing import Any, Callable


PlannerExtractor = Callable[[list[dict[str, Any]]], list[dict[str, Any]]]

LANGUAGE_BY_SUFFIX = {
    "java": "JAVA",
    "kt": "KOTLIN",
    "kts": "KOTLIN",
    "py": "PYTHON",
    "js": "JAVASCRIPT",
    "jsx": "JAVASCRIPT",
    "ts": "TYPESCRIPT",
    "tsx": "TYPESCRIPT",
    "vue": "VUE",
    "swift": "SWIFT",
    "m": "OBJECTIVE_C",
    "mm": "OBJECTIVE_CPP",
    "dart": "DART",
    "sql": "SQL",
    "xml": "XML",
    "json": "JSON",
    "yml": "YAML",
    "yaml": "YAML",
    "properties": "PROPERTIES",
    "toml": "TOML",
    "ini": "INI",
    "conf": "CONFIG",
    "gradle": "GRADLE",
    "css": "CSS",
    "scss": "SCSS",
    "less": "LESS",
    "html": "HTML",
    "htm": "HTML",
    "sh": "SHELL",
    "bash": "SHELL",
    "md": "MARKDOWN",
}

GENERIC_SUPPORTED_LANGUAGES = {"JAVA", "SQL", "XML", "JSON", "YAML", "PROPERTIES"}


def build_planner_baseline(
    files: list[dict[str, Any]],
    target_type: str | None,
    generic_extractor: PlannerExtractor,
) -> dict[str, Any]:
    language_counts = Counter(detect_language(str(file.get("path") or "")) for file in files)
    unknown_count = int(language_counts.pop("UNKNOWN", 0))
    detected_languages = sorted(language_counts)
    unsupported_language_counts = [
        {"language": language, "count": int(count)}
        for language, count in sorted(language_counts.items())
        if language not in GENERIC_SUPPORTED_LANGUAGES
    ]
    return {
        "targetType": target_type,
        "detectedLanguages": detected_languages,
        "extractorVersions": ["generic-v1"],
        "coverageSummary": {
            "coverageMode": "GENERIC_ONLY",
            "changedFileCount": len(files),
            "recognizedFileCount": len(files) - unknown_count,
            "unrecognizedFileCount": unknown_count,
            "unsupportedLanguageCounts": unsupported_language_counts,
        },
        "signals": generic_extractor(files),
    }


def detect_language(file_path: str) -> str:
    normalized = str(file_path or "").replace("\\", "/").lower()
    filename = normalized.rsplit("/", 1)[-1]
    if filename == "podfile":
        return "RUBY"
    if filename in {"package.json", "tsconfig.json"}:
        return "JSON"
    suffix = filename.rsplit(".", 1)[-1] if "." in filename else ""
    return LANGUAGE_BY_SUFFIX.get(suffix, "UNKNOWN")
