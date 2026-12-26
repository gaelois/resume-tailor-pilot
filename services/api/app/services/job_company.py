from __future__ import annotations

import html
import re
from typing import Any
from urllib.parse import urlparse

from app.services.job_extractor import (
    company_from_description,
    company_mentioned_in,
    is_unreliable_company_name,
)

JOB_FIELD_LABELS = (
    "associated brand",
    "hiring organization",
    "hiring company",
    "legal employer",
    "company name",
    "organization",
    "organisation",
    "employer",
    "company",
    "brand",
)
SKIP_FIELD_VALUES = {
    "yes",
    "no",
    "n/a",
    "na",
    "none",
    "remote",
    "hybrid",
    "onsite",
    "on-site",
    "full time",
    "full-time",
    "part time",
    "part-time",
    "professional",
}
SITE_SCORES = {
    "json_ld": 50,
    "adp_brand": 48,
    "site_adapter": 46,
    "page_brand": 40,
    "logo": 36,
    "page_data": 34,
    "og_site_name": 30,
    "page_title": 25,
    "hostname": 10,
}


def _normalize_label(value: str) -> str:
    return re.sub(r"[:\-–—]+$", "", re.sub(r"\s+", " ", (value or "").strip().lower()))


def _looks_like_sentence(value: str) -> bool:
    cleaned = re.sub(r"\s+", " ", (value or "").strip())
    return "?" in cleaned or (len(cleaned.split()) > 6 and not re.search(r"\b(?:Inc\.?|LLC|Ltd\.?|Corp\.?|Corporation|Company|Co\.?)$", cleaned, flags=re.I))


def _looks_like_rejected_field_value(value: str) -> bool:
    cleaned = re.sub(r"\s+", " ", (value or "").strip())
    if not cleaned or len(cleaned) > 80 or _looks_like_sentence(cleaned):
        return True
    if cleaned.lower() in SKIP_FIELD_VALUES:
        return True
    if re.fullmatch(r"\d+([./-]\d+)*", cleaned):
        return True
    if re.match(r"^(https?://|www\.)", cleaned, flags=re.I):
        return True
    if re.search(r"\b(engineer|developer|manager|director|analyst)\b", cleaned, flags=re.I) and len(cleaned.split()) > 3:
        return True
    return False


def _reliable_value(value: str) -> str:
    cleaned = re.sub(r"^[,:.\-–—]+|[,:.\-–—]+$", "", re.sub(r"\s+", " ", (value or "").strip()))
    if not cleaned or _looks_like_rejected_field_value(cleaned) or is_unreliable_company_name(cleaned):
        return ""
    return cleaned


def _match_field_label(text: str) -> tuple[str, str] | None:
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return None
    lower = cleaned.lower()
    for label in JOB_FIELD_LABELS:
        if lower == label:
            return label, ""
        if lower.startswith(f"{label}:") or lower.startswith(f"{label} -") or lower.startswith(f"{label} –"):
            remainder = re.sub(r"^[:\-–—]\s*", "", cleaned[len(label) :]).strip()
            return label, remainder
        if lower.startswith(f"{label} ") and len(cleaned) <= len(label) + 72:
            return label, cleaned[len(label) :].strip()
    return None


def _add_candidate(
    bucket: list[dict[str, Any]],
    value: str,
    source: str,
    level: str,
    score: int,
) -> None:
    cleaned = _reliable_value(value)
    if not cleaned:
        return
    for item in bucket:
        if item["value"].lower() == cleaned.lower() and item["source"] == source:
            item["score"] = max(item["score"], score)
            return
    bucket.append({"value": cleaned, "source": source, "level": level, "score": score})


def collect_labeled_company_candidates(text: str) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    lines = [re.sub(r"\s+", " ", line).strip() for line in (text or "").splitlines() if line.strip()]
    pairs: list[tuple[str, str]] = []
    for index, line in enumerate(lines):
        matched = _match_field_label(line)
        if not matched:
            continue
        label, remainder = matched
        if remainder:
            pairs.append((label, remainder))
        elif index + 1 < len(lines):
            pairs.append((label, lines[index + 1]))
    for label, value in pairs:
        score = 82 if label == "brand" else 100
        _add_candidate(found, value, f"label:{label}", "job", score)
    return found


def collect_description_company_candidates(text: str) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    _add_candidate(found, company_from_description(text), "description", "job", 90)
    lines = [re.sub(r"\s+", " ", line).strip() for line in (text or "").splitlines() if line.strip()][:12]
    for line in lines:
        at_match = re.match(r"^at\s+(.{2,50}?)(?:[,.]|\s+(?:we(?:['’]re)?|our|the|you)\b)", line, flags=re.I)
        join_match = re.match(r"^(?:why\s+join|join|work\s+at)\s+(.{2,60}?)\??$", line, flags=re.I)
        if at_match:
            _add_candidate(found, at_match.group(1), "description_opening", "job", 92)
        if join_match:
            _add_candidate(found, join_match.group(1), "description_join", "job", 88)
    kept: list[dict[str, Any]] = []
    for candidate in found:
        if candidate["source"] == "description":
            kept.append(candidate)
            continue
        mentions = len(re.findall(rf"\b{re.escape(candidate['value'])}\b", text or "", flags=re.I))
        if mentions >= 2 or company_mentioned_in(candidate["value"], text):
            kept.append(candidate)
    return kept


def collect_site_company_candidates(entries: list[tuple[str | None, str]]) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    for value, source in entries:
        _add_candidate(found, value or "", source, "site", SITE_SCORES.get(source, 20))
    return found


def html_to_lines(raw_html: str | None) -> str:
    text = html.unescape(raw_html or "")
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", text, flags=re.I | re.S)
    text = re.sub(r"<(br|p|div|li|h[1-6]|tr|dt|dd|th|td)[^>]*>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    return "\n".join(re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines())


def og_site_name(raw_html: str | None) -> str:
    match = re.search(
        r'<meta[^>]+property=["\']og:site_name["\'][^>]+content=["\']([^"\']+)["\']',
        raw_html or "",
        flags=re.I,
    )
    if match:
        return html.unescape(match.group(1)).strip()
    match = re.search(
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:site_name["\']',
        raw_html or "",
        flags=re.I,
    )
    return html.unescape(match.group(1)).strip() if match else ""


def _same_company(left: str, right: str) -> bool:
    a = re.sub(r"[^a-z0-9]+", "", (left or "").lower())
    b = re.sub(r"[^a-z0-9]+", "", (right or "").lower())
    if not a or not b:
        return False
    return a == b or a in b or b in a


def _best_candidate(candidates: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not candidates:
        return None
    return sorted(candidates, key=lambda item: (item["score"], len(item["value"])), reverse=True)[0]


def unique_job_level_companies(candidates: list[dict[str, Any]]) -> list[str]:
    names: list[str] = []
    for candidate in candidates:
        if candidate.get("level") != "job":
            continue
        if not any(_same_company(name, candidate["value"]) for name in names):
            names.append(candidate["value"])
    return names


def resolve_collected_company(current: str, candidates: list[dict[str, Any]], description: str) -> str:
    job_candidates = [item for item in candidates if item.get("level") == "job" and _reliable_value(item.get("value", ""))]
    labeled = [item for item in job_candidates if str(item.get("source", "")).startswith("label:")]
    described = [item for item in job_candidates if not str(item.get("source", "")).startswith("label:")]
    labeled_winner = _best_candidate(
        [item for item in labeled if company_mentioned_in(item["value"], description) or item["score"] >= 100]
    )
    description_winner = _best_candidate(described)
    job_winner = labeled_winner or description_winner

    if job_winner:
        if not current or current == "Unknown Company" or is_unreliable_company_name(current):
            return job_winner["value"]
        if _same_company(current, job_winner["value"]):
            return current if len(current) >= len(job_winner["value"]) else job_winner["value"]
        if labeled_winner and company_mentioned_in(labeled_winner["value"], description):
            return labeled_winner["value"]
        if company_mentioned_in(job_winner["value"], description):
            return job_winner["value"]
    return current or (job_winner["value"] if job_winner else "Unknown Company")


def collect_company_candidates(
    *,
    cleaned_description: str,
    raw_html: str | None = None,
    raw_text: str | None = None,
    page_title: str | None = None,
    json_ld_company: str = "",
    current_company: str = "",
    url: str | None = None,
) -> list[dict[str, Any]]:
    page_text = "\n".join(
        part for part in [cleaned_description, raw_text or "", html_to_lines(raw_html)] if part
    )
    parsed_company = ""
    if page_title:
        from app.services.job_extractor import parse_company_and_title

        parsed_company, _ = parse_company_and_title(page_title)
    host_company = ""
    if url:
        host = (urlparse(url).hostname or "").replace("www.", "")
        host_company = host.split(".")[0].replace("-", " ").title() if host else ""
    return [
        *collect_labeled_company_candidates(page_text),
        *collect_description_company_candidates(cleaned_description),
        *collect_description_company_candidates(page_text),
        *collect_site_company_candidates(
            [
                (json_ld_company, "json_ld"),
                (current_company, "site_adapter"),
                (og_site_name(raw_html), "og_site_name"),
                (parsed_company, "page_title"),
                (host_company, "hostname"),
            ]
        ),
    ]


def company_signals_unclear(current: str, candidates: list[dict[str, Any]], description: str) -> bool:
    if not current or current == "Unknown Company" or is_unreliable_company_name(current):
        return True
    job_names = unique_job_level_companies(candidates)
    if len(job_names) >= 2:
        mentioned = [name for name in job_names if company_mentioned_in(name, description)]
        if len(mentioned) >= 2:
            return True
    return False
