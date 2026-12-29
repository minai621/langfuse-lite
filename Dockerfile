FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
WORKDIR /app
COPY --chown=26002:26002 dist/cli.js dist/THIRD_PARTY_NOTICES.md LICENSE ./
USER 26002:26002
CMD ["node", "cli.js", "serve", "--host", "0.0.0.0", "--port", "3000"]
