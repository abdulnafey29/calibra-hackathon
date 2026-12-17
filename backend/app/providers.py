"""Provider boundaries. No HTTP requests at startup or during status inspection."""
import asyncio
import hashlib
import json
import os
from urllib.parse import urlsplit

from sqlalchemy import Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


class Retention(Base):
    __tablename__ = "memory_retention"
    destination: Mapped[str] = mapped_column(String, primary_key=True)
    document: Mapped[str] = mapped_column(String, primary_key=True)
    version: Mapped[str] = mapped_column(String)
    state: Mapped[str] = mapped_column(String)
    attempts: Mapped[int] = mapped_column(Integer, default=0)


def canonical(obj):
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


class ProviderFailure(Exception):
    pass


class HindsightGateway:
    def __init__(self):
        self.key = os.getenv("HINDSIGHT_API_KEY", "").strip()
        self.url = os.getenv("HINDSIGHT_BASE_URL", "").strip().rstrip("/")
        self.bank = os.getenv("HINDSIGHT_BANK_ID", "").strip()
        self.destination = digest(canonical([self.url, self.bank]))
        self.status = "unverified" if self.key and self.bank and self.url else "unconfigured"
        try:
            uri = urlsplit(self.url)
            self.valid_url = bool(uri.hostname and uri.scheme == "https" and
                                  not (uri.username or uri.password or uri.query or uri.fragment))
        except ValueError:
            self.valid_url = False
        if self.status == "unverified" and not self.valid_url:
            self.status = "unavailable"

    def call(self, method, **kwargs):
        if self.status == "unconfigured":
            raise ProviderFailure("Hindsight needs a key, HTTPS endpoint and explicit bank ID.")
        if not self.valid_url:
            raise ProviderFailure("Hindsight configuration requires an HTTPS endpoint.")
        try:
            result = asyncio.run(self._request(method, kwargs))
        except Exception:
            self.status = "degraded"
            raise ProviderFailure("Hindsight request failed or timed out. Local records remain available.") from None
        self.status = "connected"
        return result

    async def _request(self, method, kwargs):
        from hindsight_client import Hindsight

        timeout = 20 if method == "retain_batch" else 6
        client = Hindsight(base_url=self.url, api_key=self.key, timeout=timeout, max_attempts=1)
        try:
            call = getattr(client, "a" + method)(bank_id=self.bank, **kwargs)
            return await asyncio.wait_for(call, timeout=timeout + 1)
        finally:
            await client.aclose()


gateway = HindsightGateway()
