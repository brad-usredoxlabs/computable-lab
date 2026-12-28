# computable-lab Server Dockerfile
#
# Build from the repository root with docker build -f server/Dockerfile .
# Includes git for clone/push operations.

# ============================================
# Stage 1: Build
# ============================================
FROM node:20-alpine AS builder

WORKDIR /app/server

# Install build dependencies
RUN apk add --no-cache python3 make g++

# Copy package files
COPY server/package.json server/package-lock.json ./

# Install all dependencies (including devDependencies for build)
RUN npm ci

# Copy source code
COPY server/tsconfig.json ./
COPY server/src/ ./src/
COPY server/component-files.* ./
COPY server/scripts/generate-component-handlers.mjs ./scripts/
COPY components/ /app/components/
COPY config/agent/ /app/config/agent/

# Build TypeScript
RUN npm run build

# ============================================
# Stage 2: Production
# ============================================
FROM node:20-alpine AS production

WORKDIR /app/server

# Install git for repository operations
RUN apk add --no-cache git curl

# Configure git for commits
RUN git config --global user.email "computable-lab@localhost" && \
    git config --global user.name "computable-lab"

# Copy package files
COPY server/package.json server/package-lock.json ./

# Install production dependencies only
RUN npm ci --production && npm cache clean --force

# Copy built application
COPY --from=builder /app/server/dist ./dist
COPY server/component-files.mjs ./

# Copy schemas (bundled with server)
COPY schema/ /app/schema/
COPY records/seed/ /app/records/seed/
COPY config/ /app/config/
COPY components/ /app/components/
RUN ln -s ../schema schema && ln -s ../config config

# Create workspace directory
RUN mkdir -p /tmp/cl-workspaces && chmod 700 /tmp/cl-workspaces

# Create non-root user for security
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001 -G nodejs && \
    chown -R nodejs:nodejs /app /tmp/cl-workspaces

USER nodejs

# Environment variables
ENV NODE_ENV=production
ENV APP_BASE_PATH=/app
ENV CONFIG_PATH=/app/config.yaml
ENV PORT=3001

# Expose port
EXPOSE 3001

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD curl -f http://localhost:3001/health || exit 1

# Start server
CMD ["node", "dist/server.js"]
