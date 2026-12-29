# JobProof on Cloud Run: a Next.js standalone server. Secrets are not part of the image: Cloud Run passes
# TAVILY_API_KEY and LINK_TICKET_SECRET from Secret Manager at run time. The TensorPass site key is
# public and is compiled into the browser bundle, so it is a build argument.

FROM node:24-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG NEXT_PUBLIC_TENSORPASS_SITE_KEY=""
ENV NEXT_PUBLIC_TENSORPASS_SITE_KEY=$NEXT_PUBLIC_TENSORPASS_SITE_KEY
RUN rm -f .env .env.local .env.production .env.production.local \
 && npm run build \
 && rm -f .next/standalone/.env .next/standalone/.env.*

FROM node:24-slim AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=8080
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 8080
CMD ["node", "server.js"]
