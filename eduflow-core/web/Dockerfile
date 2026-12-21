FROM node:20-alpine

WORKDIR /app/frontend

# Copy package manifests
COPY package*.json ./

# Install dependencies needed for Vite build
RUN npm ci

# Copy application source & build config
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY index.html vite.config.js ./

ARG VITE_API_BASE_URL=http://localhost:3000/api
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

# Build frontend
RUN npm run build

# Production stage
FROM node:20-alpine

WORKDIR /app

RUN npm install -g serve

COPY --from=0 /app/frontend/dist ./dist

EXPOSE 3000

CMD ["serve", "-s", "dist", "-l", "3000", "--cors"]
