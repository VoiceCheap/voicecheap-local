"""Legacy transport protocol. No external connections in VoiceCheap Local."""
from __future__ import annotations

import json
import queue
import re
import threading
import time
import uuid
from typing import Callable
from urllib.parse import urlsplit


def valid_url(value: str, *, origin: bool = False) -> bool:
    try:
        parsed = urlsplit(value)
        return bool(
            parsed.scheme in {"http", "https"} and parsed.hostname
            and not parsed.username and not parsed.password
            and not parsed.query and not parsed.fragment
            and (not origin or parsed.path in {"", "/"})
            and parsed.port != 0
            and not any(ord(c) < 33 for c in value)
        )
    except (ValueError, TypeError):
        return False


class SupermetryTransport:
    """Legacy queue compatibility. Local has no HTTP sender or fallback."""

    def __init__(self, destination: dict, should_send: Callable[[], bool], *, on_result=None):
        self.destination = destination
        self.should_send = should_send
        self.on_result = on_result
        self._queue: queue.Queue = queue.Queue(maxsize=64)
        self._stopped = threading.Event()
        self._lock = threading.Lock()
        self._thread = threading.Thread(target=self._run, name="supermetry", daemon=True)
        self._thread.start()

    def capture(self, event: str, properties: dict, profile_id: str | None = None, traits: dict | None = None,
                path: str = "/backend", *, event_id: str | None = None,
                timestamp_ms: int | None = None) -> bool:
        if (not isinstance(event, str) or not event or len(event.encode()) > 300
                or self._stopped.is_set() or not self.should_send()):
            return False
        if not isinstance(path, str) or not re.fullmatch(r"/[a-z0-9_/-]{0,80}", path):
            return False
        if event_id is not None and (not isinstance(event_id, str) or not re.fullmatch(r"[a-f0-9]{32}", event_id)):
            return False
        if timestamp_ms is not None and (type(timestamp_ms) is not int or not 0 < timestamp_ms < 2**53):
            return False
        payload = {
            "v": 1, "id": event_id or uuid.uuid4().hex,
            "ts": timestamp_ms if timestamp_ms is not None else int(time.time() * 1000),
            "site": self.destination["site"], "name": event,
            "url": self.destination["appUrl"].rstrip("/") + path,
            "props": properties,
        }
        if profile_id is not None:
            if not isinstance(profile_id, str) or not re.fullmatch(r"(?:install_[a-f0-9]{32}|account_[a-f0-9]{64})", profile_id):
                return False
            payload["profile_id"] = profile_id
        if event == "identify" and profile_id is None:
            return False
        if traits is not None:
            if event != "identify" or not profile_id or not isinstance(traits, dict):
                return False
            payload["traits"] = {key: value for key, value in traits.items()
                                 if key in {"platform", "app_version", "profile_kind"}
                                 and isinstance(value, str) and len(value) <= 256}
        body = json.dumps(payload, allow_nan=False, separators=(",", ":")).encode()
        if len(body) > 8192:
            return False
        with self._lock:
            if self._stopped.is_set():
                return False
            try:
                self._queue.put_nowait(body)
                return True
            except queue.Full:
                return False

    def _send(self, body: bytes) -> int:
        raise PermissionError("Analytics delivery is disabled in VoiceCheap Local")

    def _run(self) -> None:
        while not self._stopped.is_set():
            try:
                body = self._queue.get(timeout=0.1)
            except queue.Empty:
                continue
            try:
                status = None
                for attempt in range(3):
                    if self._stopped.is_set() or not self.should_send():
                        break
                    try:
                        status = self._send(body)
                        if status != 429 and status < 500:
                            break  # Includes 4xx and redirects; never follow them.
                    except PermissionError:
                        break
                    except Exception:
                        status = None  # Telemetry must never interrupt a feature.
                    if attempt == 2 or self._stopped.wait(0.5 * (2 ** attempt)):
                        break
            finally:
                if self.on_result is not None:
                    try:
                        self.on_result(json.loads(body)["id"], status)
                    except Exception:
                        # Optional result bookkeeping must not terminate delivery
                        # or prevent this transport queue slot from being released.
                        pass
                self._queue.task_done()

    def shutdown(self) -> None:
        self._stopped.set()
        with self._lock:
            while True:
                try:
                    self._queue.get_nowait()
                    self._queue.task_done()
                except queue.Empty:
                    break
