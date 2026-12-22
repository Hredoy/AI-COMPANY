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
COPY --from=assets /app/public/build public/build
RUN composer dump-autoload -o && chown -R www-data:www-data storage bootstrap/cache
COPY docker/app/nginx.conf /etc/nginx/http.d/default.conf

FROM base AS test
RUN composer install

FROM base AS prod
