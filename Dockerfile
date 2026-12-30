# EvalGate: build, test, evaluate, serve. No network at runtime, no API keys.
FROM node:22-alpine AS base
WORKDIR /app

# Install dependencies first (there are none beyond the Node standard library,
# but this keeps the layer cache honest if that changes).
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund || true

COPY src ./src
COPY test ./test
COPY data ./data
COPY public ./public
COPY scripts ./scripts
COPY README.md ./

# Fail the image build if the statistics break.
RUN npm test

# Precompute the evaluation results that the demo page reads.
RUN npm run eval

EXPOSE 8080
CMD ["node", "scripts/serve.mjs"]
