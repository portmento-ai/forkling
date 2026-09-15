FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app

WORKDIR /app
COPY workspace/requirements.runtime.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt \
    && useradd --create-home --uid 10001 workspace
COPY workspace /app/workspace
RUN chmod 0555 /app/workspace/ContainerStart.sh
USER workspace

EXPOSE 8004
CMD ["/app/workspace/ContainerStart.sh"]
