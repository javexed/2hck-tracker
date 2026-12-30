# The studio: one Node file and one page, no dependencies.
FROM node:24.24.0-slim
WORKDIR /app
COPY server.mjs index.html ./
RUN mkdir /data && chown node:node /data
ENV NODE_ENV=production PORT=3100 BUILDER_PORT=3101 DATA_FILE=/data/studio.json
USER node
EXPOSE 3100 3101
CMD ["node", "server.mjs"]
