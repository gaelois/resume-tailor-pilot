from __future__ import annotations

import logging
import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.auth.dependencies import require_account_membership
from app.core.config import get_settings
from app.core.exceptions import AppError
from app.models import User
from app.providers.factory import get_account_llm_provider
from app.services.job_company import collect_company_candidates, company_signals_unclear
from app.services.job_extractor import (
    compute_jd_content_hash,
    is_unreliable_company_name,
    normalize_job_title,
)

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """You extract the hiring company and job title from a job posting.
Return JSON with keys company_name and original_title.
Prefer the operating employer or brand named on the job over a parent career-site or holding-company name.
Use only names that appear in the posting evidence.
Do not invent a company or title."""


def refine_extracted_job_with_llm(
    extracted: dict[str, Any],
    *,
    db: Session,
    user: User,
    account_id: uuid.UUID | None,
    raw_html: str | None,
    raw_text: str | None,
    page_title: str | None,
    url: str | None,
    extra_candidates: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    if account_id is None:
        return extracted

    candidates = extra_candidates or collect_company_candidates(
        cleaned_description=str(extracted.get("cleaned_description") or ""),
        raw_html=raw_html,
        raw_text=raw_text,
        page_title=page_title,
        json_ld_company=str(extracted.get("company_name") or "") if extracted.get("extraction_method") == "json_ld" else "",
        current_company=str(extracted.get("company_name") or ""),
        url=url,
    )
    title = str(extracted.get("original_title") or "").strip()
    unclear = company_signals_unclear(
        str(extracted.get("company_name") or ""),
        candidates,
        str(extracted.get("cleaned_description") or ""),
    ) or title.lower() in {"", "job posting"}
    if not unclear:
        return extracted

    account, _membership = require_account_membership(db, user, account_id)
    settings = get_settings()
    account_ai = (account.settings_json or {}).get("ai", {})
    try:
        llm = get_account_llm_provider(
            account.id,
            preferred_provider=account_ai.get("llm_provider") or settings.llm_provider,
            preferred_model=account_ai.get("llm_model") or settings.llm_model,
            allow_dev_fallback=settings.app_env == "test" or settings.llm_provider == "dev_test",
        )
        description = str(extracted.get("cleaned_description") or raw_text or "")[:6000]
        candidate_lines = "\n".join(
            f"- {item.get('value')} ({item.get('source')}, {item.get('level')})"
            for item in candidates[:20]
            if item.get("value")
        )
        result = llm.complete_json(
            system_prompt=SYSTEM_PROMPT,
            user_prompt=(
                f"Page title: {page_title or extracted.get('original_title') or ''}\n"
                f"Current company guess: {extracted.get('company_name')}\n"
                f"Current title guess: {extracted.get('original_title')}\n"
                f"Company candidates:\n{candidate_lines or '- none'}\n\n"
                f"Job description:\n{description}"
            ),
            stage_name="job_extraction",
            context_payload={
                "company_name": extracted.get("company_name"),
                "original_title": extracted.get("original_title"),
                "job_description": description,
                "company_candidates": candidates,
            },
        )
    except AppError:
        logger.info("Skipping LLM job extraction fallback because no provider is configured.")
        return extracted
    except Exception:
        logger.exception("LLM job extraction fallback failed.")
        return extracted

    data = result.data if isinstance(result.data, dict) else {}
    company = str(data.get("company_name") or "").strip()
    title = str(data.get("original_title") or "").strip()
    if company and not is_unreliable_company_name(company):
        extracted["company_name"] = company
    if title:
        extracted["original_title"] = title[:260]
        extracted["normalized_title"] = normalize_job_title(extracted["original_title"])
    extracted["extraction_method"] = "llm_fallback"
    extracted["extraction_confidence"] = max(float(extracted.get("extraction_confidence") or 0.0), 0.8)
    extracted["content_hash"] = compute_jd_content_hash(
        extracted["company_name"],
        extracted["normalized_title"],
        extracted["cleaned_description"],
    )
    return extracted
