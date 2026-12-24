# syntax=docker/dockerfile:1.7
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HOMEBASE_WEB_DIR=/app/web
# The checker uses the ordinary ping command.
RUN apt-get update && apt-get install -y --no-install-recommends iputils-ping && rm -rf /var/lib/apt/lists/* \
  && useradd --create-home --uid 10001 homebase
WORKDIR /app
COPY backend/pyproject.toml backend/constraints.txt backend/alembic.ini LICENSE ./
COPY backend/homebase ./homebase
COPY backend/migrations ./migrations
RUN pip install -c constraints.txt .
COPY web ./web
COPY agent ./agent
COPY deploy/entrypoint.sh /usr/local/bin/homebase-entrypoint
RUN chmod +x /usr/local/bin/homebase-entrypoint
USER homebase
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8090/health',timeout=4).status==200 else 1)"
ENTRYPOINT ["homebase-entrypoint"]
CMD ["web"]
