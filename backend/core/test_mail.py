from django.conf import settings
from django.core import mail
from django.core.mail import send_mail


def test_email_goes_through_the_configured_backend():
    # pytest-django swaps the SMTP backend for an in-memory one: nothing leaves the test.
    send_mail('Hello', 'Body', None, ['a@example.com'])
    assert len(mail.outbox) == 1
    assert mail.outbox[0].from_email == settings.DEFAULT_FROM_EMAIL


def test_smtp_defaults_point_to_mailpit():
    assert settings.EMAIL_HOST == 'mailpit'
    assert settings.EMAIL_PORT == 1025
    assert settings.EMAIL_USE_TLS is False
