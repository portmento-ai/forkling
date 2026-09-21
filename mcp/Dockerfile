FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app
COPY mcp/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt \
    && useradd --create-home --uid 10002 mcp
COPY mcp /app
COPY shared_settings.py /app/shared_settings.py
COPY packages/correlation /app/packages/correlation
USER mcp

EXPOSE 8001
CMD ["python", "server.py"]
