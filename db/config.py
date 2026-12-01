from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import yaml

ROOT_DIR = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT_DIR / "config.yaml"


@lru_cache(maxsize=1)
def load_config() -> dict[str, Any]:
    with CONFIG_PATH.open("r", encoding="utf-8") as fh:
        data = yaml.safe_load(fh) or {}
    if os.getenv("WATCH_MODE"):
        data["watch_mode"] = os.environ["WATCH_MODE"].strip().lower()
    return data


def get_timezone() -> ZoneInfo:
    return ZoneInfo(load_config().get("timezone", "Asia/Kuala_Lumpur"))


def is_demo_mode() -> bool:
    return os.getenv("DEMO_MODE", "true").strip().lower() in {"1", "true", "yes", "on"}


def is_shared_demo_queue() -> bool:
    return os.getenv("DEMO_SHARED_QUEUE", "true").strip().lower() not in {"0", "false", "no", "off"}


def get_database_url() -> str | None:
    return os.getenv("DATABASE_URL") or None


def get_token_pepper() -> str:
    return os.getenv("TOKEN_PEPPER", "dev-insecure-pepper-change-in-prod")


def get_staff_access_code() -> str:
    return os.getenv("STAFF_ACCESS_CODE", "DEMO-STAFF")


def get_tick_token() -> str:
    return os.getenv("TICK_TOKEN", "")
