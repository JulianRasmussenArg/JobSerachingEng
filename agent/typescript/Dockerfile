# The web page and the HTTP API (src/serve.ts). Build from agent/, because the agent reads agent/shared:
#   cd agent && docker build -f typescript/Dockerfile -t jobagent-api .
#   docker run -p 8080:8080 -e ANTHROPIC_API_KEY=... jobagent-api
# Official Node image from its Amazon ECR Public mirror, which needs no Docker Hub login
# and has no anonymous pull limit.
FROM public.ecr.aws/docker/library/node:24-slim

WORKDIR /app/typescript
COPY typescript/package.json typescript/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY shared /app/shared
COPY typescript/src ./src
COPY typescript/web ./web

ENV NODE_ENV=production PORT=8080
USER node
EXPOSE 8080
CMD ["node", "src/serve.ts"]
