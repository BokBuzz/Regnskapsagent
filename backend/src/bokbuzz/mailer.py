"""E-post fra Bokbuzz (invitasjoner). Sendes over SMTP med TLS når BOKBUZZ_SMTP_HOST er satt.

Uten oppsett sendes ingenting, og appen viser lenken slik at den kan kopieres. Sending skjer i
forespørselen, med kort tidsavbrudd: lenken lagres aldri i klartekst, heller ikke i jobbkøen."""

from __future__ import annotations

import logging
import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from typing import Protocol

from .config import Settings

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Mail:
    to: str
    subject: str
    text: str


class Mailer(Protocol):
    def send(self, mail: Mail) -> bool: ...


class NoMailer:
    def send(self, mail: Mail) -> bool:
        return False


class MemoryMailer:
    """For tester: tar vare på e-postene i stedet for å sende dem."""

    def __init__(self) -> None:
        self.sent: list[Mail] = []

    def send(self, mail: Mail) -> bool:
        self.sent.append(mail)
        return True


class SmtpMailer:
    def __init__(self, settings: Settings) -> None:
        self.s = settings

    def send(self, mail: Mail) -> bool:
        msg = EmailMessage()
        msg["From"] = self.s.mail_from
        msg["To"] = mail.to
        msg["Subject"] = mail.subject
        msg.set_content(mail.text)
        try:
            with smtplib.SMTP(self.s.smtp_host, self.s.smtp_port, timeout=10) as smtp:
                smtp.starttls(context=ssl.create_default_context())
                if self.s.smtp_user and self.s.smtp_password:
                    smtp.login(self.s.smtp_user, self.s.smtp_password.get_secret_value())
                smtp.send_message(msg)
            return True
        except (OSError, smtplib.SMTPException):
            # Mottakeradressen logges ikke; den er en personopplysning.
            log.exception("E-post kunne ikke sendes")
            return False


def build_mailer(settings: Settings) -> Mailer:
    return SmtpMailer(settings) if settings.smtp_host else NoMailer()


def invitation_mail(*, to: str, inviter: str | None, where: str, role_label: str, link: str, days: int) -> Mail:
    who = inviter or "Noen"
    return Mail(
        to=to,
        subject=f"Invitasjon til {where} i Bokbuzz",
        text=(f"Hei!\n\n{who} har invitert deg til {where} i Bokbuzz som {role_label.lower()}.\n\n"
              f"Åpne lenken for å bli med. Logg inn med denne e-postadressen ({to}):\n{link}\n\n"
              f"Lenken kan brukes én gang og gjelder i {days} dager.\n"
              "Hvis du ikke ventet denne e-posten, kan du se bort fra den.\n\nHilsen Bokbuzz\n"),
    )
