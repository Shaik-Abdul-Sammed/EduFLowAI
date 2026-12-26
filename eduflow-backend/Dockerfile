FROM node:20-slim

WORKDIR /app

# Install Python 3 + OpenCV/NumPy/SciPy runtime for YuNet + SFace classroom attendance
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-opencv \
    python3-numpy \
    python3-scipy \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Copy package and npmrc configuration
COPY package*.json .npmrc* ./

# Install production dependencies with legacy peer deps resolution
RUN npm ci --legacy-peer-deps --only=production || npm install --legacy-peer-deps --only=production

# Copy source code, CV matcher scripts, SQL schema/migrations, and operational scripts
COPY src ./src
COPY services ./services
COPY scripts ./scripts

# Download and SHA-256 verify YuNet + SFace ONNX weights at image build time
RUN mkdir -p models/cv && python3 scripts/setup-cv-models.py || true

ENV PORT=3000
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/api/health', (r) => {if (r.statusCode !== 200) throw new Error(r.statusCode)})"

CMD ["node", "src/server.js"]
