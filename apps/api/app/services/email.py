"""Transactional email over SMTP (works with Gmail, Brevo, Resend, Mailgun, SES...)."""

from __future__ import annotations

import logging
import smtplib
import ssl
from email.message import EmailMessage

from app.core.config import get_settings

logger = logging.getLogger("cdd.email")


def send_password_reset(to: str, token: str) -> None:
    """Runs in a background task: failures are logged, never raised to the client."""
    s = get_settings()
    link = f"{s.web_base_url.rstrip('/')}/reset-password?token={token}"
    msg = EmailMessage()
    msg["Subject"] = "Reset your CodeMix DeepDefender password"
    msg["From"] = s.smtp_from
    msg["To"] = to
    msg.set_content(
        "Someone asked to reset the password for your CodeMix DeepDefender account.\n\n"
        f"Open this link within 30 minutes to choose a new password:\n{link}\n\n"
        "If this wasn't you, ignore this email: your password stays the same."
    )
    try:
        if s.smtp_port == 465:
            server = smtplib.SMTP_SSL(s.smtp_host, s.smtp_port, timeout=15, context=ssl.create_default_context())
        else:
            server = smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15)
        with server:
            if s.smtp_port != 465 and s.smtp_starttls:
                server.starttls(context=ssl.create_default_context())
            if s.smtp_user:
                server.login(s.smtp_user, s.smtp_password or "")
            server.send_message(msg)
        logger.info("Password reset email sent.")
    except (OSError, smtplib.SMTPException) as exc:
        logger.error("Password reset email failed: %s", exc)
