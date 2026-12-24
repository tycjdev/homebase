from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All configuration comes from environment variables prefixed HOMEBASE_."""

    model_config = SettingsConfigDict(env_prefix="HOMEBASE_", env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://postgres@localhost:5432/homebase"
    base_url: str = "http://localhost:8090"
    session_days: int = 14
    demo_mode: bool = False
    demo_timezone: str = "America/New_York"
    log_level: str = "INFO"
    log_json: bool = True
    web_dir: str | None = None

    # Outgoing email. Without a host, messages are kept in Settings > Alerts instead of being sent.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str = "homebase@localhost"
    smtp_starttls: bool = True

    # Azure, read-only. All four are needed to turn it on.
    azure_tenant_id: str | None = None
    azure_client_id: str | None = None
    azure_client_secret: str | None = None
    azure_subscriptions: str = ""  # one or more subscription ids, separated by commas

    # How long a problem must last before the email goes out. Gives the real cause time to show up.
    alert_after_seconds: int = 90

    @property
    def cookie_secure(self) -> bool:
        return self.base_url.startswith("https://")

    @property
    def subscription_ids(self) -> list[str]:
        return [s.strip() for s in self.azure_subscriptions.split(",") if s.strip()]

    @property
    def azure_on(self) -> bool:
        return bool(self.azure_tenant_id and self.azure_client_id and self.azure_client_secret and self.subscription_ids)


@lru_cache
def get_settings() -> Settings:
    return Settings()
