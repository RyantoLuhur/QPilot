from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Any

from api.errors import ApiError


def hash_ip(ip: str | None) -> str:
    return hashlib.sha256((ip or "unknown").encode("utf-8")).hexdigest()[:16]


def check_rate_limit(
    conn: Any,
    key: str,
    limit: int,
    window_seconds: int,
) -> int:
    now = datetime.now(timezone.utc)
    epoch = int(now.timestamp())
    bucket_epoch = epoch - (epoch % window_seconds)
    window_start = datetime.fromtimestamp(bucket_epoch, tz=timezone.utc)

    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO rate_limits (key, window_start, count)
            VALUES (%s, %s, 1)
            ON CONFLICT (key, window_start)
            DO UPDATE SET count = rate_limits.count + 1
            RETURNING count
            """,
            (key, window_start),
        )
        row = cur.fetchone()
        count = int(row["count"]) if row else 1

    if count > limit:
        retry_after = max(1, (bucket_epoch + window_seconds) - epoch)
        raise ApiError(
            status_code=429,
            code="rate_limited",
            message="Too many requests. Please slow down.",
            retry_after_seconds=retry_after,
        )
    return count
