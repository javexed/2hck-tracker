# The builder's sandbox: Node, pnpm, git and Claude Code. Two uses:
#   the agent  - edits files in /work with file tools only (no shell, no web);
#   the gate   - builds and tests /work on a network with only a test database.
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/* \
 && corepack enable && npm install -g @anthropic-ai/claude-code
USER node
# pnpm itself is fetched here, once: the gate has no network to fetch it later. Keep in step with package.json's packageManager.
RUN corepack prepare pnpm@10.12.1 --activate
WORKDIR /work
