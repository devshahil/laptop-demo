#!/bin/sh

# Push the schema to the database (creates tables if they don't exist)
echo "Running database migrations..."
npx prisma db push --accept-data-loss

# Start the application
echo "Starting the application..."
npm start
