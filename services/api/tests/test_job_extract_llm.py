import uuid

from app.providers.base import LLMResult
from app.providers.factory import get_account_llm_provider


class _FakeProvider:
    provider_name = "openai"
    model = "gpt-4o"

    def complete_json(self, **_kwargs):
        return LLMResult(
            data={"company_name": "Northwind Labs", "original_title": "Platform Engineer"},
            provider="openai",
            model="gpt-4o",
            prompt_tokens=10,
            completion_tokens=10,
            estimated_cost_usd=0.0,
        )


def _auth_headers(client):
    registered = client.post(
        "/api/v1/auth/register",
        json={
            "email": "extract-llm@example.com",
            "password": "CandidatePassword!123",
            "full_name": "Extract User",
        },
    )
    assert registered.status_code == 201
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "extract-llm@example.com", "password": "CandidatePassword!123"},
    )
    assert login.status_code == 200
    return (
        {"Authorization": f"Bearer {login.json()['access_token']}"},
        registered.json()["default_account_id"],
    )


def test_unclear_extract_uses_account_llm(client, monkeypatch):
    headers, account_id = _auth_headers(client)
    monkeypatch.setattr(
        "app.services.job_extract_llm.get_account_llm_provider",
        lambda *_args, **_kwargs: _FakeProvider(),
    )
    response = client.post(
        "/api/v1/jobs/extract",
        headers=headers,
        json={
            "account_id": account_id,
            "raw_text": "We are hiring a Platform Engineer to build internal APIs and data services.",
            "page_title": "Job Posting",
            "use_ai_fallback": True,
        },
    )
    assert response.status_code == 200
    extracted = response.json()
    assert extracted["company_name"] == "Northwind Labs"
    assert extracted["original_title"] == "Platform Engineer"
    assert extracted["extraction_method"] == "llm_fallback"


def test_clear_extract_does_not_call_account_llm(client, monkeypatch):
    headers, account_id = _auth_headers(client)

    def _should_not_run(*_args, **_kwargs):
        raise AssertionError("Clear job postings should not call the LLM.")

    monkeypatch.setattr("app.services.job_extract_llm.get_account_llm_provider", _should_not_run)
    response = client.post(
        "/api/v1/jobs/extract",
        headers=headers,
        json={
            "account_id": account_id,
            "url": "https://boards.greenhouse.io/heliosai/jobs/9842",
            "raw_html": """
            <html><head>
              <script type="application/ld+json">
                {
                  "@type": "JobPosting",
                  "title": "Senior AI Platform Engineer",
                  "hiringOrganization": {"name": "Helios AI Systems"},
                  "description": "We are hiring a Senior AI Platform Engineer with 5+ years of experience in Python and FastAPI."
                }
              </script>
            </head><body></body></html>
            """,
            "use_ai_fallback": True,
        },
    )
    assert response.status_code == 200
    extracted = response.json()
    assert extracted["company_name"] == "Helios AI Systems"
    assert extracted["extraction_method"] == "json_ld"


def test_account_llm_provider_falls_back_to_saved_key(monkeypatch):
    monkeypatch.setattr("app.providers.factory.get_account_api_key", lambda _account, provider: "sk-test-key" if provider == "grok" else None)
    monkeypatch.setattr(
        "app.providers.factory.public_connection",
        lambda _account: {"connected": False, "plan_usage_enabled": False, "models": []},
    )
    provider = get_account_llm_provider(
        account_id=uuid.uuid4(),
        preferred_provider="openai",
        preferred_model="gpt-4o",
        allow_dev_fallback=False,
    )
    assert provider.provider_name == "grok"
