from __future__ import annotations

import contextlib
from typing import Iterator

from db.config import get_database_url


class DatabaseUnavailableError(RuntimeError):
    """Raised when Postgres cannot be reached after retry."""


@contextlib.contextmanager
def get_connection() -> Iterator[object]:
    """Yield a psycopg connection configured for Supabase transaction pooler."""
    dsn = get_database_url()
    if not dsn:
        raise DatabaseUnavailableError("DATABASE_URL is not configured.")
    try:
        import psycopg
        from psycopg.rows import dict_row
    except ImportError as exc:
        raise DatabaseUnavailableError("psycopg is not installed.") from exc

    last_err: Exception | None = None
    for _ in range(2):
        try:
            # prepare_threshold=None disables prepared statements for PgBouncer transaction pooler
            conn = psycopg.connect(dsn, row_factory=dict_row, prepare_threshold=None, connect_timeout=5)
            try:
                yield conn
                conn.commit()
                return
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()
        except psycopg.OperationalError as exc:
            last_err = exc
    raise DatabaseUnavailableError("Database unreachable after retry.") from last_err
