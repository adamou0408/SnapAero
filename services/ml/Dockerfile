FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --extra surface --no-install-project
COPY src ./src
RUN uv sync --locked --no-dev --extra surface
# Keeps the Overture index between requests. Mount a volume here to keep it between starts.
ENV SNAPAERO_CACHE_DIR=/var/cache/snapaero PATH=/app/.venv/bin:$PATH
RUN mkdir -p $SNAPAERO_CACHE_DIR && chown nobody $SNAPAERO_CACHE_DIR
USER nobody
CMD ["sh", "-c", "exec uvicorn snapaero_ml.app:app --host 0.0.0.0 --port ${PORT:-8000}"]
