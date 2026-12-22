FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends php-cli php-curl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install -g --no-audit --no-fund @openai/codex@0.179.0 @anthropic-ai/claude-code@2.1.355
# The profiles volume inherits these folders and their owner.
RUN mkdir -p /profiles/codex /profiles/claude-personal && chown -R node:node /profiles
COPY --chown=node:node . /runner
USER node
CMD ["php", "/runner/runner.php"]
