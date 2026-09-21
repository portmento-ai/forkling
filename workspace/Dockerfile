FROM node:22.22.3-bookworm-slim AS sdk

WORKDIR /sdk
COPY packages/sdk/package.json packages/sdk/package-lock.json ./
RUN npm ci --ignore-scripts
COPY packages/sdk ./
RUN npm run build

FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app

WORKDIR /app
COPY workspace/requirements.runtime.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt \
    && useradd --create-home --uid 10001 workspace
COPY workspace /app/workspace
COPY shared_settings.py /app/shared_settings.py
COPY packages/correlation /app/packages/correlation
COPY --from=sdk /sdk/package.json /app/packages/sdk/package.json
COPY --from=sdk /sdk/dist /app/packages/sdk/dist
RUN chmod 0555 /app/workspace/ContainerStart.sh
USER workspace

EXPOSE 8004
CMD ["/app/workspace/ContainerStart.sh"]
