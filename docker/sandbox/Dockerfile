FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends php-cli python3 && rm -rf /var/lib/apt/lists/*
# Group 82 is www-data in the web image, so both sides can use the shared folder.
RUN mkdir -p /jobs/in /jobs/out && chown -R root:82 /jobs && chmod -R 2770 /jobs
COPY . /sandbox
CMD ["php", "/sandbox/sandbox.php"]
