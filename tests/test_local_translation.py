"""Dubbing through the local engine, with no server, models or network."""

import asyncio
import json

import httpx
import pytest

from api.routers import dub_translate as route
from schemas.requests import TranslateRequest
from services import llm_providers, llm_skills, local_translation, settings_store, translation_engines


_LOCAL = {"modelfile": "# generated\n\nFROM /models/blobs/sha256-" + "a" * 64 + "\nTEMPLATE example"}


def _reply(line):
    return httpx.Response(
        200,
        json={
            "done": True,
            "done_reason": "stop",
            "message": {"role": "assistant", "content": json.dumps({"translation": line})},
        },
    )


def _request(**kwargs):
    defaults = {
        "provider": "ollama-local",
        "source_lang": "en",
        "target_lang": "fr",
        "segments": [{"id": "line", "text": "Short line."}],
    }
    return TranslateRequest.model_validate({**defaults, **kwargs})


@pytest.fixture
def ollama(monkeypatch):
    """Intercept the real HTTP client at transport level, including redirects."""
    for key in ("OLLAMA_BASE_URL", "OLLAMA_MODEL", "OMNIVOICE_LLM_BACKEND", "TRANSLATE_PROVIDER"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("TRANSLATE_BASE_URL", "https://unrelated.invalid")
    monkeypatch.setenv("HTTP_PROXY", "http://proxy.invalid")

    def forbidden(*args, **kwargs):
        pytest.fail("unrelated provider, secret, or secondary pass used")

    monkeypatch.setattr(llm_providers, "resolve_api_key", forbidden)
    monkeypatch.setattr(llm_skills, "resolve_skill_client", forbidden)
    monkeypatch.setattr(route, "_maybe_cinematic", forbidden)
    monkeypatch.setattr(route, "_apply_condense_pass", forbidden)
    settings = {
        "llm.base_url.ollama": "http://localhost:11434/v1",
        "llm.model.ollama": "small:latest",
    }
    monkeypatch.setattr(settings_store, "get_text", settings.get)
    calls = []
    responses = [httpx.Response(200, json=_LOCAL)]

    def handle(request):
        assert request.method == "POST"
        assert request.url.host in ("127.0.0.1", "::1")
        assert not request.url.query
        assert not {"authorization", "proxy-authorization", "cookie"} & set(request.headers)
        calls.append((request.url.path, json.loads(request.content)))
        response = responses.pop(0)
        if isinstance(response, BaseException):
            raise response
        return response

    client = httpx.AsyncClient

    def offline(**kwargs):
        assert kwargs["trust_env"] is False
        assert kwargs["follow_redirects"] is False
        return client(transport=httpx.MockTransport(handle), **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", offline)
    return calls, responses


def test_offline_picker_uses_saved_connector_without_probing(ollama, monkeypatch):
    from api.routers import engines

    calls, _ = ollama
    saved = {}
    monkeypatch.setattr(engines.prefs, "get", saved.get)
    monkeypatch.setattr(engines.prefs, "set_", saved.__setitem__)
    monkeypatch.setattr(translation_engines, "_llm_configured", lambda: (False, None))
    selected = engines.select_translation_engine(engines.TranslationSelection(engine_id="ollama-local"))
    assert selected == {"active": "ollama-local"}
    assert saved == {"translation_backend": "ollama-local"}
    inventory = engines.list_translation_engines()
    assert inventory["active"] == "ollama-local"
    listed = [e for e in inventory["engines"] if e["id"] == "ollama-local"]
    assert len(listed) == 1
    metadata = listed[0]
    assert metadata["display_name"] == "Ollama (Local, Contextual)"
    assert metadata["installed"] and metadata["configured"] and metadata["ready"]
    assert metadata["category"] == "offline" and metadata["needs_key"] is False
    assert metadata["pip_package"] is None and metadata["install_command"] is None
    assert metadata["availability_reason"] is None
    assert "small:latest" not in str(metadata) and "localhost" not in str(metadata)
    entry = translation_engines.get_engine("ollama-local")
    assert entry is not None
    assert entry["category"] == "offline" and entry["builtin"] and not entry["needs_key"]
    assert translation_engines.install_command(entry) is None
    assert translation_engines.is_ready("ollama-local")
    config = local_translation.local_config()
    assert config and config.origin == "http://127.0.0.1:11434"
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://[::1]:11435/v1/")
    config = local_translation.local_config()
    assert config and config.origin == "http://[::1]:11435"
    assert not calls


@pytest.mark.asyncio
async def test_no_implicit_online_provider(ollama, monkeypatch):
    from core import prefs

    calls, _ = ollama
    monkeypatch.setattr(
        prefs, "get", lambda key, default=None: "deepl" if key == "translation_backend" else default
    )
    result = await route.dub_translate(_request(provider=None))
    assert result.status_code == 400
    assert not calls


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "key,value",
    [
        ("OLLAMA_BASE_URL", "http://192.168.1.1:11434/v1"),
        ("OLLAMA_BASE_URL", "https://127.0.0.1:11434/v1"),
        ("OLLAMA_BASE_URL", "http://localhost.invalid:11434/v1"),
        ("OLLAMA_BASE_URL", "http://localhost:11434@other.invalid/v1"),
        ("OLLAMA_BASE_URL", "http://localhost:11434/v1?foo=bar"),
        ("OLLAMA_BASE_URL", "http://localhost:11434/v1#foo"),
        ("OLLAMA_BASE_URL", "http://localhost:11434/proxy/v1"),
        ("OLLAMA_BASE_URL", "http://localhost:65536/v1"),
        ("OLLAMA_MODEL", "large:cloud"),
        ("OLLAMA_MODEL", "large:70B-CLOUD"),
        ("OLLAMA_MODEL", "model@remote.invalid"),
        ("OMNIVOICE_LLM_BACKEND", "off"),
    ],
)
async def test_invalid_configuration_prevents_all_io(ollama, monkeypatch, key, value):
    calls, _ = ollama
    monkeypatch.setenv(key, value)
    assert not translation_engines.is_ready("ollama-local")
    result = await route.dub_translate(_request())
    assert result.status_code == 409 and value.encode() not in result.body
    assert calls == []


@pytest.mark.asyncio
async def test_no_agent_or_disabled_skill(ollama, monkeypatch):
    calls, _ = ollama
    assert (await route.dub_translate(_request(quality="agent"))).status_code == 400
    monkeypatch.setattr(llm_skills, "is_enabled", lambda _: False)
    assert (await route.dub_translate(_request())).status_code == 409
    assert not calls


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "show",
    [
        httpx.Response(200, json={**_LOCAL, "remote_host": "https://remote.invalid"}),
        httpx.Response(200, json={**_LOCAL, "remote_model": "remote"}),
        httpx.Response(200, json={"modelfile": "FROM remote:latest"}),
        httpx.Response(200, json={"modelfile": "FROM remote\nTEMPLATE\n" + _LOCAL["modelfile"]}),
        httpx.Response(200, json={}),
        httpx.Response(307, headers={"location": "https://remote.invalid"}),
        httpx.Response(404, text="sensitive"),
        httpx.ConnectError("sensitive"),
    ],
)
async def test_model_check_never_sends_dialogue_on_failure(ollama, show):
    calls, responses = ollama
    responses[0] = show
    result = await route.dub_translate(_request())
    assert result.status_code == 409 and b"sensitive" not in result.body
    assert calls == [("/api/show", {"model": "small:latest"})]


@pytest.mark.asyncio
async def test_dub_uses_only_adjacent_lines_terms_and_soft_budget(ollama, monkeypatch):
    from core import prefs

    calls, responses = ollama
    monkeypatch.setattr(
        prefs, "get", lambda key, default=None: "ollama-local" if key == "translation_backend" else default
    )
    responses.extend(map(_reply, ["Non.", "Elle est ici.", "C'est la rive.", "Oui."]))
    segments: list[dict] = [
        {"id": key, "text": text, "start": i, "end": i + 1}
        for i, (key, text) in enumerate(
            [
                ("z", "Unrelated."),
                ("b", "She's here."),
                ("10", "It's the bank."),
                ("2", "Yes."),
            ]
        )
    ]
    segments[2].update(direction="gently", slot_seconds=0.25)
    request = _request(
        provider=None,
        segments=segments,
        target_lang="fr",
        dialect="fr-CA",
        quality="autofit",
        auto_glossary=True,
        reflect=True,
        condense=True,
        translation_instructions="Informal",
        glossary=[{"source": "Bank", "target": "rive"}, {"source": "unrelated", "target": "absent"}],
    )
    result = await route.dub_translate(request)
    assert [path for path, _ in calls] == ["/api/show"] + ["/api/chat"] * 4
    payload = calls[3][1]
    assert payload["model"] == "small:latest" and payload["stream"] is False
    data = json.loads(payload["messages"][1]["content"])
    assert data["before"] == "She's here." and data["after"] == "Yes."
    assert data["current"] == "It's the bank." and "Unrelated." not in str(payload)
    assert data["glossary"] == [{"source": "Bank", "target": "rive"}]
    assert data["seconds"] == 0.25 and data["approximate_characters"] == 4
    assert data["style"] == "Informal" and data["delivery"] == "gently"
    assert data["target_language"] == "French" and data["dialect"] and result["dialect_applied"]
    assert result["quality_used"] == "fast"
    rows = result["translated"]
    assert [r["id"] for r in rows] == ["z", "b", "10", "2"]
    assert rows[2]["text"] == "C'est la rive." and rows[2]["rate_ratio"] > 1
    assert "plan" in rows[2] and "suggested_text" not in rows[2]["plan"]
    assert rows[1]["rate_ratio"] == round(len(rows[1]["text"]) / 15, 3)


@pytest.mark.asyncio
async def test_portuguese_variant_and_overrun_keep_the_complete_line(ollama):
    calls, responses = ollama
    line = "A reunião vai começar daqui a cinco minutos."
    responses.append(_reply(line))
    result = await route.dub_translate(
        _request(
            target_lang="pt-PT",
            segments=[{"id": "p", "text": "The meeting starts in five minutes.", "start": 0, "end": 0.3}],
        )
    )
    data = json.loads(calls[1][1]["messages"][1]["content"])
    assert data["target_language"] == "Portuguese" and data["dialect"] == route.dialect_clause("pt-PT")
    assert result["dialect_applied"] and result["dialect"] == "pt-PT"
    row = result["translated"][0]
    assert row["text"] == line and row["plan"]["status"] == "impossible"


@pytest.mark.asyncio
async def test_mixed_targets_blank_lines_and_invalid_time(ollama):
    calls, responses = ollama
    responses.extend([_reply("你好"), _reply("Bonjour")])
    request = _request(
        segments=[
            {
                "id": "1",
                "text": "Hello",
                "start": 2,
                "end": 4,
                "target_lang": "zh",
                "slot_seconds": float("nan"),
            },
            {"id": "2", "text": " "},
            {"id": "3", "text": "Hi", "start": 2, "end": 1, "slot_seconds": float("inf")},
        ]
    )
    result = await route.dub_translate(request)
    first, last = [json.loads(call["messages"][1]["content"]) for _, call in calls[1:]]
    assert first["target_language"] == "Chinese (Simplified)" and first["approximate_characters"] == 12
    assert "seconds" not in last and "approximate_characters" not in last
    assert result["translated"] == [
        {"id": "1", "text": "你好", "rate_ratio": 0.167},
        {"id": "2", "text": " "},
        {"id": "3", "text": "Bonjour"},
    ]
    json.dumps(result, allow_nan=False)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "response",
    [
        _reply(""),
        _reply(42),
        _reply("Wrong script"),
        _reply("あ" * 500),
        httpx.Response(200, text="sensitive"),
        httpx.Response(200, json={"done": True, "message": {"content": "not JSON"}}),
        httpx.Response(
            200,
            json={"done": True, "done_reason": "length", "message": {"content": '{"translation":"はい"}'}},
        ),
    ],
)
async def test_bad_output_preserves_source_and_next_line(ollama, response):
    _, responses = ollama
    responses.extend([response, _reply("次へ")])
    result = await route.dub_translate(
        _request(
            target_lang="ja",
            segments=[{"id": "a", "text": "Yes."}, {"id": "b", "text": "Next."}],
        )
    )
    first, second = result["translated"]
    assert first["text"] == "Yes." and first["error"] and "sensitive" not in first["error"]
    assert second == {"id": "b", "text": "次へ"}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "failure",
    [
        httpx.ReadTimeout("sensitive"),
        httpx.Response(307, headers={"location": "https://remote.invalid"}),
    ],
)
async def test_transport_failure_stops_and_keeps_good_rows(ollama, failure):
    calls, responses = ollama
    responses.extend([_reply("Oui"), failure])
    result = await route.dub_translate(
        _request(quality="cinematic", segments=[{"id": str(i), "text": "Yes"} for i in range(3)])
    )
    assert len(calls) == 3 and "sensitive" not in str(result)
    good, failed, pending = result["translated"]
    assert good == {"id": "0", "text": "Oui"}
    for row in (failed, pending):
        assert row["error"] and row["text"] == "Yes"


@pytest.mark.asyncio
async def test_cancel_stops_before_next_segment(ollama):
    calls, responses = ollama
    responses.append(asyncio.CancelledError())
    with pytest.raises(asyncio.CancelledError):
        await route.dub_translate(_request(segments=[{"id": str(i), "text": "Hi"} for i in range(3)]))
    assert len(calls) == 2
