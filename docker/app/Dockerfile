FROM node:24-alpine AS assets
WORKDIR /app
COPY app/package.json app/package-lock.json ./
RUN npm ci
COPY app/ .
RUN npm run build

FROM php:8.4-fpm-alpine AS base
RUN apk add --no-cache nginx libpq \
 && apk add --no-cache --virtual .build postgresql-dev \
 && docker-php-ext-install pdo_pgsql pcntl \
 && apk del .build
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
WORKDIR /var/www
COPY app/composer.json app/composer.lock ./
RUN composer install --no-dev --no-scripts --no-autoloader
COPY app/ .
COPY skills/ skills/
COPY evals/ evals/
# Shared with the sandbox: the web group may write requests and read results.
RUN mkdir -p /jobs/in /jobs/out && chown -R root:www-data /jobs && chmod -R 2770 /jobs
COPY --from=assets /app/public/build public/build
RUN composer dump-autoload -o && chown -R www-data:www-data storage bootstrap/cache
COPY docker/app/nginx.conf /etc/nginx/http.d/default.conf
# The base image listens on every interface, so any container on a shared network could run PHP.
RUN printf '[www]\nlisten = 127.0.0.1:9000\n' > /usr/local/etc/php-fpm.d/zzz-listen.conf

FROM base AS test
RUN composer install

FROM base AS prod
