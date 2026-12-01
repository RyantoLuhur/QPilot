from __future__ import annotations

import json
import os
from datetime import datetime
from typing import Any


def dispatch(
    conn: Any,
    session_id: str,
    notif_type: str,
    text: str,
    reason: str,
    mode: str,
    dedupe_key: str,
    queue_time: datetime,
) -> str | None:
    """Insert in-app notification first (source of truth), then send Web Push if subscribed."""
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO notifications (session_id, type, text, reason, mode, dedupe_key, queue_time)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (session_id, dedupe_key) DO NOTHING
            RETURNING id
            """,
            (session_id, notif_type, text, reason, mode, dedupe_key, queue_time),
        )
        row = cur.fetchone()
        if row is None:
            return None
        notif_id = str(row["id"])

        cur.execute(
            "SELECT id, endpoint, p256dh, auth, failure_count FROM push_subscriptions WHERE session_id = %s",
            (session_id,),
        )
        subs = list(cur.fetchall())

    if not subs:
        with conn.cursor() as cur:
            cur.execute("UPDATE notifications SET push_status = 'no_subscription' WHERE id = %s", (notif_id,))
        return notif_id

    vapid_private = os.getenv("VAPID_PRIVATE_KEY")
    vapid_subject = os.getenv("VAPID_SUBJECT", "mailto:team@queuepilot.local")
    if not vapid_private:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE notifications SET push_status = 'failed', last_error = 'vapid_not_configured' WHERE id = %s",
                (notif_id,),
            )
        return notif_id

    payload = json.dumps(
        {
            "title": "QueuePilot",
            "body": text,
            "tag": f"{session_id}-{notif_type}",
            "data": {"notification_id": notif_id, "url": "/student"},
        }
    )

    any_sent = False
    last_err: str | None = None
    attempts = 0
    for sub in subs:
        sub_info = {
            "endpoint": sub["endpoint"],
            "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]},
        }
        sent, err, gone = _send_web_push(sub_info, payload, vapid_private, vapid_subject)
        attempts += 1
        if gone:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM push_subscriptions WHERE id = %s", (sub["id"],))
        elif sent:
            any_sent = True
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE push_subscriptions SET last_success_at = now(), failure_count = 0 WHERE id = %s",
                    (sub["id"],),
                )
        else:
            last_err = err
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE push_subscriptions SET failure_count = failure_count + 1 WHERE id = %s",
                    (sub["id"],),
                )

    status = "sent" if any_sent else "failed"
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE notifications SET push_status = %s, push_attempts = %s, last_error = %s WHERE id = %s",
            (status, attempts, last_err, notif_id),
        )
    return notif_id


def _send_web_push(
    subscription_info: dict[str, Any],
    payload: str,
    vapid_private: str,
    vapid_subject: str,
) -> tuple[bool, str | None, bool]:
    try:
        from pywebpush import WebPushException, webpush
    except ImportError:
        return False, "pywebpush_not_installed", False

    for _ in range(2):
        try:
            webpush(
                subscription_info=subscription_info,
                data=payload,
                vapid_private_key=vapid_private,
                vapid_claims={"sub": vapid_subject},
                ttl=120,
                timeout=5,
            )
            return True, None, False
        except WebPushException as exc:
            resp = getattr(exc, "response", None)
            code = getattr(resp, "status_code", None)
            if code in (404, 410):
                return False, f"gone_{code}", True
            err_msg = str(exc)
        except Exception as exc:  # pragma: no cover
            err_msg = str(exc)
    return False, err_msg, False
