FROM nginx:1.27-alpine

RUN apk add --no-cache aws-cli bash
COPY nginx/ecs.conf /etc/nginx/conf.d/default.conf
COPY nginx/entrypoint.sh /entrypoint.sh
RUN chmod 0555 /entrypoint.sh \
    && mkdir -p /srv/apps \
    && chown -R nginx:nginx /srv/apps

EXPOSE 8080
ENTRYPOINT ["/entrypoint.sh"]
