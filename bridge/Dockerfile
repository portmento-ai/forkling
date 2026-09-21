FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app
COPY bridge/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt \
    && useradd --create-home --uid 10003 bridge
COPY bridge /app/bridge
COPY shared_settings.py /app/shared_settings.py
COPY packages/correlation /app/packages/correlation
RUN mkdir /data \
    && chown bridge:bridge /data
USER bridge

EXPOSE 8010
CMD ["uvicorn", "bridge.main:app", "--host", "0.0.0.0", "--port", "8010"]
