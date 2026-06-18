FROM node:20-alpine AS builder

WORKDIR /app

# Install dependencies needed for SQLite and Prisma
RUN apk add --no-cache openssl

# Copy package files
COPY package*.json ./
COPY prisma ./prisma/

# Install dependencies (including devDependencies for build)
RUN npm ci

# Generate Prisma Client
RUN npx prisma generate

# Copy the rest of the application code
COPY . .

# Build the application (Vite + ESBuild)
RUN npm run build

# Stage 2: Production Image
FROM node:20-alpine

WORKDIR /app

# Install required dependencies for Prisma
RUN apk add --no-cache openssl

# Copy package files and install only production dependencies
COPY package*.json ./
RUN npm ci --omit=dev

# Copy Prisma schema and generate client
COPY prisma ./prisma/
RUN npx prisma generate

# Copy the built output from the builder stage
COPY --from=builder /app/dist ./dist

# Create a directory for the persistent SQLite database
RUN mkdir -p /app/data && chown -R node:node /app/data

# Expose the application port
EXPOSE 3000

# Set environment variables
ENV NODE_ENV=production
ENV PORT=3000
# Important: Point the database URL to the persistent mounted volume
ENV DATABASE_URL="file:/app/data/prod.db"

# Copy start script
COPY start.sh ./
RUN chmod +x start.sh

# Switch to non-root user for security
# USER node (Removed to allow prisma db push to create the DB file easily if permissions get messy, or we can keep it and chown the data dir properly, which we did)

# Start the application
CMD ["./start.sh"]
